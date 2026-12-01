import { NextResponse } from "next/server";
import { authenticated } from "@/lib/api";
import { execute } from "@/lib/db";
import { generateLinkCode, hashLinkCode, LINK_CODE_TTL_MINUTES } from "@/lib/line/link-code";

/** Issues a fresh one-time code for linking LINE (replaces any earlier code). */
export async function POST() {
  const auth = await authenticated("line-link-code", 5);
  if ("response" in auth) return auth.response;
  const code = generateLinkCode();
  const expiresAt = new Date(Date.now() + LINK_CODE_TTL_MINUTES * 60_000);
  try {
    await execute(
      `INSERT INTO line_link_codes (user_id, code_hash, expires_at) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE code_hash = VALUES(code_hash), expires_at = VALUES(expires_at), created_at = UTC_TIMESTAMP(3)`,
      [auth.user.id, hashLinkCode(code), expiresAt],
    );
  } catch (error) {
    console.error("LINE link code failed", (error as { code?: string }).code ?? "unknown");
    return NextResponse.json({ error: "A link code could not be created." }, { status: 500 });
  }
  return NextResponse.json({ code, expiresAt: expiresAt.toISOString() }, { headers: { "Cache-Control": "private, no-store" } });
}

/** Unlinks LINE from this account. */
export async function DELETE() {
  const auth = await authenticated("line-unlink", 5);
  if ("response" in auth) return auth.response;
  await execute("DELETE FROM line_connections WHERE user_id = ?", [auth.user.id]);
  await execute("DELETE FROM line_link_codes WHERE user_id = ?", [auth.user.id]);
  return NextResponse.json({ ok: true });
}
