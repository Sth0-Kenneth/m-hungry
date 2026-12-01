import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { execute, queryOne } from "@/lib/db";
import { isDatabaseConfigured } from "@/lib/server-env";

/**
 * Simple local email/password sessions (replaces Supabase Auth).
 *
 * The browser holds a random 256-bit token in an httpOnly cookie; the database
 * stores only its SHA-256 hash in `sessions`.
 */

export const SESSION_COOKIE = "mhungry_session";
const SESSION_DAYS = 30;

export type AppUser = { id: string; email: string; display_name: string | null };

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function isHttps() {
  const forwarded = (await headers()).get("x-forwarded-proto");
  return forwarded ? forwarded.split(",")[0].trim() === "https" : process.env.NODE_ENV === "production";
}

/** Creates a session row and sets the cookie. Call only from a Server Action or Route Handler. */
export async function startSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await execute("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)", [hashToken(token), userId, expires]);
  // Opportunistic cleanup so expired rows don't pile up.
  await execute("DELETE FROM sessions WHERE expires_at < UTC_TIMESTAMP(3)").catch(() => undefined);
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: await isHttps(),
    path: "/",
    expires,
  });
}

/** Deletes the current session. Call only from a Server Action or Route Handler. */
export async function endSession() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) await execute("DELETE FROM sessions WHERE id = ?", [hashToken(token)]).catch(() => undefined);
  store.delete(SESSION_COOKIE);
}

/** The signed-in user, or null. Safe to call from Server Components. */
export async function getCurrentUser(): Promise<AppUser | null> {
  if (!isDatabaseConfigured) return null;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token || token.length > 100) return null;
  return queryOne<AppUser>(
    `SELECT u.id, u.email, p.display_name
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN profiles p ON p.id = u.id
      WHERE s.id = ? AND s.expires_at > UTC_TIMESTAMP(3)`,
    [hashToken(token)],
  );
}

export async function requireUser() {
  if (!isDatabaseConfigured) redirect("/login?setup=1");
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return { user };
}

// Keeps signed-in users off /login and /register (e.g. via the Back button),
// where re-submitting would silently replace or switch the current session.
export async function redirectIfSignedIn() {
  if (await getCurrentUser()) redirect("/dashboard");
}
