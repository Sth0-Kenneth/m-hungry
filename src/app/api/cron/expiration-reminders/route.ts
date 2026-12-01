import { NextResponse } from "next/server";
import { isDatabaseConfigured, serverEnv } from "@/lib/server-env";
import { adminMessaging } from "@/lib/firebase-admin";
import { getSiteUrl } from "@/lib/site-url";
import { isLineMessagingConfigured, sendLinePush } from "@/lib/line/messaging";
import { secureEquals } from "@/lib/secure-compare";
import { execute, newId, query } from "@/lib/db";
import {
  buildItemReminder,
  buildLineDigest,
  daysUntil,
  reminderLocale,
  type ReminderItem,
} from "@/lib/business/reminders";

const PAGE_SIZE = 1000;
const USER_CHUNK = 200;

type DueItem = { id: string; user_id: string; name: string; expiration_date: string };
type Settings = { user_id: string; reminder_days: number[] | null; push_enabled: boolean };
type Profile = { id: string; language: string | null };
type LineConnection = { user_id: string; line_user_id: string; messaging_enabled: boolean; friend_status: string };

function chunks<T>(values: T[], size: number) {
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size));
  return out;
}

async function run(request: Request) {
  if (!serverEnv.CRON_SECRET || !secureEquals(request.headers.get("authorization"), `Bearer ${serverEnv.CRON_SECRET}`)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isDatabaseConfigured) {
    return NextResponse.json({ error: "Server database credentials are not configured" }, { status: 503 });
  }

  // Reminder days are counted in UTC dates. Run the job at 00:00 UTC
  // (09:00 JST) so the UTC date is also the Japanese date.
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const last = new Date(today);
  last.setUTCDate(last.getUTCDate() + 7);

  const items: DueItem[] = [];
  try {
    for (let from = 0; ; from += PAGE_SIZE) {
      const page = await query<DueItem>(
        `SELECT id, user_id, name, expiration_date FROM inventory_items
          WHERE status = 'available' AND expiration_date BETWEEN ? AND ?
          ORDER BY id LIMIT ? OFFSET ?`,
        [today.toISOString().slice(0, 10), last.toISOString().slice(0, 10), PAGE_SIZE, from],
      );
      items.push(...page);
      if (page.length < PAGE_SIZE) break;
    }
  } catch {
    return NextResponse.json({ error: "Reminder query failed" }, { status: 500 });
  }

  const itemsByUser = new Map<string, DueItem[]>();
  for (const item of items) {
    const list = itemsByUser.get(item.user_id) ?? [];
    list.push(item);
    itemsByUser.set(item.user_id, list);
  }

  // Load per-user settings in bulk instead of three queries per item.
  const settingsByUser = new Map<string, Settings>();
  const languageByUser = new Map<string, string | null>();
  const lineByUser = new Map<string, LineConnection>();
  const lineConfigured = isLineMessagingConfigured();
  try {
    for (const userIds of chunks([...itemsByUser.keys()], USER_CHUNK)) {
      const [settings, profiles, lines] = await Promise.all([
        query<Settings>("SELECT user_id, reminder_days, push_enabled FROM user_settings WHERE user_id IN (?)", [userIds]),
        query<Profile>("SELECT id, language FROM profiles WHERE id IN (?)", [userIds]),
        lineConfigured
          ? query<LineConnection>(
              "SELECT user_id, line_user_id, messaging_enabled, friend_status FROM line_connections WHERE user_id IN (?)",
              [userIds],
            )
          : Promise.resolve([] as LineConnection[]),
      ]);
      for (const row of settings) settingsByUser.set(row.user_id, row);
      for (const row of profiles) languageByUser.set(row.id, row.language);
      for (const row of lines) lineByUser.set(row.user_id, row);
    }
  } catch {
    return NextResponse.json({ error: "Reminder settings query failed" }, { status: 500 });
  }

  let created = 0;
  let pushSent = 0;
  let lineSent = 0;
  let lineFailed = 0;
  const messaging = adminMessaging();
  const siteUrl = getSiteUrl();

  for (const [userId, userItems] of itemsByUser) {
    const settings = settingsByUser.get(userId);
    if (!settings) continue;
    const reminderDays = settings.reminder_days ?? [];
    const due = userItems
      .map((item) => ({ ...item, days: daysUntil(item.expiration_date, today) }))
      .filter((item) => reminderDays.includes(item.days));
    if (due.length === 0) continue;

    const locale = reminderLocale(languageByUser.get(userId));
    const line = lineByUser.get(userId);
    const canSendFcm = Boolean(settings.push_enabled && messaging);
    const canSendLine = Boolean(line?.messaging_enabled && line.friend_status === "friend");

    // INSERT IGNORE against the (item, reminder day, run date) unique key: a
    // row is only created the first time, so a re-run on the same day never
    // re-sends reminders that were already created.
    const inserted: { id: string; inventory_item_id: string }[] = [];
    for (const item of due) {
      const { title, message } = buildItemReminder(item.name, item.days, locale);
      const id = newId();
      const rows = await execute(
        `INSERT IGNORE INTO notifications
           (id, user_id, inventory_item_id, notification_type, title, message, scheduled_for, reminder_days, delivery_status)
         VALUES (?, ?, ?, 'expiration', ?, ?, ?, ?, ?)`,
        [id, userId, item.id, title, message, today, item.days, canSendFcm || canSendLine ? "pending" : "in_app"],
      ).catch(() => 0);
      if (rows === 1) inserted.push({ id, inventory_item_id: item.id });
    }
    if (!inserted.length) continue;
    created += inserted.length;
    if (!canSendFcm && !canSendLine) continue;

    const fresh = due.filter((item) => inserted.some((row) => row.inventory_item_id === item.id));
    const delivered = new Set<string>();

    if (canSendFcm && messaging) {
      const subscriptions = await query<{ id: string; token: string }>(
        "SELECT id, token FROM notification_subscriptions WHERE user_id = ? AND enabled = 1",
        [userId],
      ).catch(() => []);
      const disabled = new Set<string>();
      for (const item of fresh) {
        const { title, message } = buildItemReminder(item.name, item.days, locale);
        for (const subscription of subscriptions) {
          if (disabled.has(subscription.id)) continue;
          try {
            await messaging.send({
              token: subscription.token,
              notification: { title, body: message },
              webpush: { fcmOptions: { link: `${siteUrl}/dashboard` } },
            });
            pushSent += 1;
            delivered.add(item.id);
          } catch {
            disabled.add(subscription.id);
            await execute("UPDATE notification_subscriptions SET enabled = 0 WHERE id = ?", [subscription.id]).catch(() => 0);
          }
        }
      }
    }

    if (canSendLine && line) {
      const digestItems: ReminderItem[] = fresh.map(({ id, name, days }) => ({ id, name, days }));
      const text = buildLineDigest(digestItems, locale, siteUrl);
      try {
        const result = text ? await sendLinePush(line.line_user_id, text) : { sent: false };
        if (result.sent) {
          lineSent += 1;
          for (const item of fresh) delivered.add(item.id);
          await execute("UPDATE line_connections SET last_delivery_at = UTC_TIMESTAMP(3) WHERE user_id = ?", [userId]).catch(() => 0);
        }
      } catch (caught) {
        // Keep the in-app notifications even if LINE is unavailable.
        lineFailed += 1;
        console.error("LINE reminder failed", caught instanceof Error ? caught.message : "unknown");
      }
    }

    const sentIds = inserted.filter((row) => delivered.has(row.inventory_item_id)).map((row) => row.id);
    const failedIds = inserted.filter((row) => !delivered.has(row.inventory_item_id)).map((row) => row.id);
    if (sentIds.length) {
      await execute(
        "UPDATE notifications SET sent_at = UTC_TIMESTAMP(3), delivery_status = 'sent' WHERE id IN (?)",
        [sentIds],
      ).catch(() => 0);
    }
    if (failedIds.length) {
      await execute("UPDATE notifications SET delivery_status = 'failed' WHERE id IN (?)", [failedIds]).catch(() => 0);
    }
  }

  return NextResponse.json({ ok: true, created, pushSent, lineSent, lineFailed });
}

export const POST = run;
export const GET = run;
