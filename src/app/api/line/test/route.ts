import { NextResponse } from "next/server";
import { authenticated } from "@/lib/api";
import { execute, queryOne } from "@/lib/db";
import { sendLinePush } from "@/lib/line/messaging";

export async function POST() {
  const auth = await authenticated("line-test", 3);
  if ("response" in auth) return auth.response;
  const data = await queryOne<{ line_user_id: string; friend_status: string }>(
    "SELECT line_user_id, friend_status FROM line_connections WHERE user_id = ?",
    [auth.user.id],
  ).catch(() => null);
  if (!data) return NextResponse.json({ error: "Connect a LINE account first." }, { status: 409 });
  if (data.friend_status !== "friend") return NextResponse.json({ error: "Add the LINE Official Account as a friend first." }, { status: 409 });

  try {
    const result = await sendLinePush(data.line_user_id, "mHungry LINE notifications are connected successfully.");
    if (!result.sent) return NextResponse.json({ error: "LINE Messaging API is not configured." }, { status: 503 });
    await execute(
      "UPDATE line_connections SET last_delivery_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3) WHERE user_id = ?",
      [auth.user.id],
    );
    return NextResponse.json({ ok: true });
  } catch (caught) {
    console.error("LINE test message failed", caught instanceof Error ? caught.message : "unknown");
    return NextResponse.json({ error: "LINE test message could not be delivered." }, { status: 502 });
  }
}
