import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticated } from "@/lib/api";
import { execute, queryOne } from "@/lib/db";

const input = z.object({ enabled: z.boolean() });

export async function POST(request: Request) {
  const auth = await authenticated("line-preferences", 10);
  if ("response" in auth) return auth.response;
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid LINE preference." }, { status: 400 });

  const connection = await queryOne<{ friend_status: string }>(
    "SELECT friend_status FROM line_connections WHERE user_id = ?",
    [auth.user.id],
  ).catch(() => null);
  if (!connection) return NextResponse.json({ error: "Connect a LINE account first." }, { status: 409 });
  if (parsed.data.enabled && connection.friend_status !== "friend") {
    return NextResponse.json({ error: "Add the linked LINE Official Account as a friend before enabling messages." }, { status: 409 });
  }

  try {
    await execute(
      "UPDATE line_connections SET messaging_enabled = ?, updated_at = UTC_TIMESTAMP(3) WHERE user_id = ?",
      [parsed.data.enabled, auth.user.id],
    );
  } catch {
    return NextResponse.json({ error: "LINE preferences could not be saved." }, { status: 500 });
  }
  return NextResponse.json({ ok: true, enabled: parsed.data.enabled });
}
