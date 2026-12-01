"use server";

import { redirect } from "next/navigation";
import { endSession, startSession } from "@/lib/auth";
import { execute, newId, queryOne, transaction } from "@/lib/db";
import { getI18n } from "@/lib/i18n/server";
import { dummyPasswordHash, hashPassword, verifyPassword } from "@/lib/password";
import { rateLimit } from "@/lib/rate-limit";
import { isDatabaseConfigured } from "@/lib/server-env";

export type AuthState = { error?: string; success?: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function login(_: AuthState, form: FormData): Promise<AuthState> {
  const { t, locale } = await getI18n();
  if (!isDatabaseConfigured) return { error: t("auth.notConfigured") };
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  if (!EMAIL.test(email) || email.length > 320 || password.length < 6 || password.length > 200) {
    return { error: t("auth.invalidLogin") };
  }
  // Slows down password guessing against a single account.
  if (!rateLimit(`login:${email}`, 10, 15 * 60_000)) return { error: t("auth.loginFailed") };

  const user = await queryOne<{ id: string; password_hash: string }>(
    "SELECT id, password_hash FROM users WHERE email = ?",
    [email],
  );
  const valid = await verifyPassword(password, user?.password_hash ?? (await dummyPasswordHash()));
  if (!user || !valid) return { error: t("auth.loginFailed") };

  await startSession(user.id);
  await execute("UPDATE profiles SET language = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?", [locale, user.id]);
  redirect("/dashboard");
}

export async function register(_: AuthState, form: FormData): Promise<AuthState> {
  const { t, locale } = await getI18n();
  if (!isDatabaseConfigured) return { error: t("auth.notConfigured") };
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const displayName = String(form.get("displayName") ?? "").trim().slice(0, 200);
  if (!displayName) return { error: t("auth.enterName") };
  if (!EMAIL.test(email) || email.length > 320 || password.length < 8 || password.length > 200) {
    return { error: t("auth.invalidRegister") };
  }

  const passwordHash = await hashPassword(password);
  const userId = newId();
  try {
    // Replaces Supabase's handle_new_user trigger: profile + settings rows are
    // created together with the user.
    await transaction(async (db) => {
      await execute("INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)", [userId, email, passwordHash], db);
      await execute("INSERT INTO profiles (id, display_name, language) VALUES (?, ?, ?)", [userId, displayName, locale], db);
      await execute("INSERT INTO user_settings (id, user_id) VALUES (?, ?)", [newId(), userId], db);
    });
  } catch (error) {
    if ((error as { code?: string }).code === "ER_DUP_ENTRY") return { error: t("auth.registerFailed") };
    console.error("Registration failed", (error as { code?: string }).code ?? "unknown");
    return { error: t("auth.registerFailed") };
  }

  await startSession(userId);
  redirect("/dashboard");
}

export async function logout() {
  await endSession();
  redirect("/");
}
