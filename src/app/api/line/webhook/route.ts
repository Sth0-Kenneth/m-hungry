import { NextResponse } from "next/server";
import { z } from "zod";
import { execute, newId, queryOne, transaction } from "@/lib/db";
import { lineUserIdSchema } from "@/lib/line/identity";
import { hashLinkCode, parseLinkCode } from "@/lib/line/link-code";
import { getLineProfile, replyLineMessage } from "@/lib/line/messaging";
import { verifyLineWebhookSignature } from "@/lib/line/signature";
import { isDatabaseConfigured, serverEnv } from "@/lib/server-env";

const webhookSchema = z.object({
  events: z.array(z.object({
    type: z.string(),
    replyToken: z.string().max(200).optional(),
    source: z.object({ type: z.string().optional(), userId: lineUserIdSchema.optional() }).passthrough(),
    message: z.object({ type: z.string(), text: z.string().max(5_000).optional() }).passthrough().optional(),
  }).passthrough()).max(100),
}).passthrough();

const REPLY = {
  linked: "✅ mHungry: LINE is linked. Expiration reminders will arrive here.\nLINE連携が完了しました。期限通知がここに届きます。",
  invalid: "mHungry: This link code is invalid or expired. Get a new code from Settings.\n連携コードが無効か期限切れです。設定画面から新しいコードを発行してください。",
} as const;

async function reply(replyToken: string | undefined, text: string) {
  if (!replyToken) return;
  await replyLineMessage(replyToken, text).catch((error) => {
    console.error("LINE reply failed", error instanceof Error ? error.message : "unknown");
  });
}

/** Links the sender to the mHungry user who generated the code. */
async function linkWithCode(lineUserId: string, code: string) {
  const owner = await queryOne<{ user_id: string }>(
    "SELECT user_id FROM line_link_codes WHERE code_hash = ? AND expires_at > UTC_TIMESTAMP(3)",
    [hashLinkCode(code)],
  );
  if (!owner) return false;
  const profile = await getLineProfile(lineUserId);
  await transaction(async (db) => {
    // Codes are single-use. A LINE account can be linked to one mHungry user,
    // so an earlier link for either side is replaced.
    await execute("DELETE FROM line_link_codes WHERE user_id = ?", [owner.user_id], db);
    await execute("DELETE FROM line_connections WHERE user_id = ? OR line_user_id = ?", [owner.user_id, lineUserId], db);
    await execute(
      `INSERT INTO line_connections (id, user_id, line_user_id, display_name, picture_url, messaging_enabled, friend_status)
       VALUES (?, ?, ?, ?, ?, 1, 'friend')`,
      [newId(), owner.user_id, lineUserId, profile?.displayName ?? null, profile?.pictureUrl ?? null],
      db,
    );
  });
  return true;
}

export async function POST(request: Request) {
  const channelSecret = serverEnv.LINE_MESSAGING_CHANNEL_SECRET;
  if (!channelSecret) return NextResponse.json({ error: "LINE webhook is not configured." }, { status: 503 });
  const rawBody = await request.text();
  if (!verifyLineWebhookSignature(rawBody, request.headers.get("x-line-signature"), channelSecret)) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 401 });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid webhook payload." }, { status: 400 });
  }
  const parsed = webhookSchema.safeParse(payload);
  if (!parsed.success) return NextResponse.json({ error: "Invalid webhook payload." }, { status: 400 });
  if (!isDatabaseConfigured) return NextResponse.json({ error: "Database is not configured." }, { status: 503 });

  for (const event of parsed.data.events) {
    const lineUserId = event.source.userId;
    if (!lineUserId) continue;

    if (event.type === "follow" || event.type === "unfollow") {
      const blocked = event.type === "unfollow";
      await execute(
        `UPDATE line_connections
            SET friend_status = ?, messaging_enabled = IF(?, 0, messaging_enabled), updated_at = UTC_TIMESTAMP(3)
          WHERE line_user_id = ?`,
        [blocked ? "blocked" : "friend", blocked, lineUserId],
      );
      continue;
    }

    // Only 1:1 chats with the Official Account can link an account.
    if (event.type === "message" && event.source.type === "user" && event.message?.type === "text") {
      const code = parseLinkCode(event.message.text ?? "");
      if (!code) continue;
      const linked = await linkWithCode(lineUserId, code);
      await reply(event.replyToken, linked ? REPLY.linked : REPLY.invalid);
    }
  }
  return NextResponse.json({ ok: true });
}
