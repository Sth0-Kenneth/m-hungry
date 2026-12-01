import { NextResponse } from "next/server";
import { serverEnv } from "@/lib/server-env";
import { adminMessaging } from "@/lib/firebase-admin";
import { getSiteUrl } from "@/lib/site-url";
import { isLineMessagingConfigured, sendLinePush } from "@/lib/line/messaging";
import { secureEquals } from "@/lib/secure-compare";
import { createAdminClient } from "@/lib/supabase/admin";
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
  const supabase = createAdminClient();
  if (!supabase) {
    return NextResponse.json({ error: "Server database credentials are not configured" }, { status: 503 });
  }

  // The cron runs at 00:00 UTC (09:00 JST), so the UTC date is also the JST date.
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const last = new Date(today);
  last.setUTCDate(last.getUTCDate() + 7);
  const todayIso = today.toISOString();

  const items: DueItem[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("inventory_items")
      .select("id,user_id,name,expiration_date")
      .eq("status", "available")
      .gte("expiration_date", todayIso.slice(0, 10))
      .lte("expiration_date", last.toISOString().slice(0, 10))
      .order("id")
      .range(from, from + PAGE_SIZE - 1);
    if (error) return NextResponse.json({ error: "Reminder query failed" }, { status: 500 });
    items.push(...(data as DueItem[]));
    if (data.length < PAGE_SIZE) break;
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
  for (const userIds of chunks([...itemsByUser.keys()], USER_CHUNK)) {
    const [settings, profiles, lines] = await Promise.all([
      supabase.from("user_settings").select("user_id,reminder_days,push_enabled").in("user_id", userIds),
      supabase.from("profiles").select("id,language").in("id", userIds),
      lineConfigured
        ? supabase
            .from("line_connections")
            .select("user_id,line_user_id,messaging_enabled,friend_status")
            .in("user_id", userIds)
        : Promise.resolve({ data: [] as LineConnection[], error: null }),
    ]);
    if (settings.error || profiles.error || lines.error) {
      return NextResponse.json({ error: "Reminder settings query failed" }, { status: 500 });
    }
    for (const row of settings.data as Settings[]) settingsByUser.set(row.user_id, row);
    for (const row of profiles.data as Profile[]) languageByUser.set(row.id, row.language);
    for (const row of (lines.data ?? []) as LineConnection[]) lineByUser.set(row.user_id, row);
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
    const texts = new Map(due.map((item) => [item.id, buildItemReminder(item.name, item.days, locale)]));

    // ignoreDuplicates returns only rows inserted now, so a re-run on the same
    // day never re-sends reminders that were already created.
    const { data: inserted, error: insertError } = await supabase
      .from("notifications")
      .upsert(
        due.map((item) => ({
          user_id: userId,
          inventory_item_id: item.id,
          notification_type: "expiration",
          title: texts.get(item.id)!.title,
          message: texts.get(item.id)!.message,
          scheduled_for: todayIso,
          reminder_days: item.days,
          delivery_status: canSendFcm || canSendLine ? "pending" : "in_app",
        })),
        { onConflict: "inventory_item_id,reminder_days,scheduled_for", ignoreDuplicates: true },
      )
      .select("id,inventory_item_id");
    if (insertError || !inserted?.length) continue;
    created += inserted.length;
    if (!canSendFcm && !canSendLine) continue;

    const fresh = due.filter((item) => inserted.some((row) => row.inventory_item_id === item.id));
    const delivered = new Set<string>();

    if (canSendFcm && messaging) {
      const { data: subscriptions } = await supabase
        .from("notification_subscriptions")
        .select("id,token")
        .eq("user_id", userId)
        .eq("enabled", true);
      const disabled = new Set<string>();
      for (const item of fresh) {
        const { title, message } = texts.get(item.id)!;
        for (const subscription of subscriptions ?? []) {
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
            await supabase.from("notification_subscriptions").update({ enabled: false }).eq("id", subscription.id);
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
          await supabase
            .from("line_connections")
            .update({ last_delivery_at: new Date().toISOString() })
            .eq("user_id", userId);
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
      await supabase
        .from("notifications")
        .update({ sent_at: new Date().toISOString(), delivery_status: "sent" })
        .in("id", sentIds);
    }
    if (failedIds.length) {
      await supabase.from("notifications").update({ delivery_status: "failed" }).in("id", failedIds);
    }
  }

  return NextResponse.json({ ok: true, created, pushSent, lineSent, lineFailed });
}

export const POST = run;
export const GET = run;
