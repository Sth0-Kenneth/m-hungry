import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const schema = readFileSync(resolve(root, "mysql/schema.sql"), "utf8");

/** Tables whose rows belong to one user. Without RLS, every query must scope them. */
const OWNED = [
  "inventory_items", "usage_logs", "recipes", "receipts", "purchases", "purchase_items",
  "notifications", "notification_subscriptions", "user_settings", "line_connections", "profiles",
];

/**
 * Server-side jobs that intentionally work across users or address rows by a
 * server-generated key (cron reminders, the signed LINE webhook, sessions).
 */
const CROSS_USER_FILES = new Set([
  "src/app/api/cron/expiration-reminders/route.ts",
  "src/app/api/line/webhook/route.ts",
  "src/lib/auth.ts",
]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** SQL string literals ("..." or `...`) that start with a DML keyword. */
function sqlStatements(source: string) {
  const literals = source.match(/`(?:[^`\\]|\\.)*`|"(?:[^"\\\n]|\\.)*"/g) ?? [];
  return literals
    .map((literal) => literal.slice(1, -1).replace(/\s+/g, " ").trim())
    .filter((sql) => /^(SELECT|UPDATE|DELETE|INSERT)\b/i.test(sql));
}

describe("user data isolation (replaces Supabase RLS)", () => {
  const files = sourceFiles(resolve(root, "src"));
  const statements = files.flatMap((file) =>
    sqlStatements(readFileSync(file, "utf8")).map((sql) => ({ file: relative(root, file).replaceAll("\\", "/"), sql })),
  );

  it("finds the app's SQL", () => {
    expect(statements.length).toBeGreaterThan(40);
  });

  it("scopes every read, update and delete of user-owned tables to the signed-in user", () => {
    const unscoped = statements.filter(({ file, sql }) => {
      if (CROSS_USER_FILES.has(file) || /^INSERT/i.test(sql)) return false;
      const touched = OWNED.filter((table) => new RegExp(`\\b(FROM|UPDATE|JOIN)\\s+${table}\\b`, "i").test(sql));
      if (!touched.length) return false;
      // profiles is keyed by the user id itself.
      const scoped = /\buser_id\s*=\s*\?/i.test(sql) || (touched.every((t) => t === "profiles") && /\bid\s*=\s*\?/i.test(sql));
      return !scoped;
    });
    expect(unscoped).toEqual([]);
  });

  it("stores only hashes of session tokens and LINE link codes", () => {
    expect(schema).toMatch(/CREATE TABLE IF NOT EXISTS sessions \(\s*id\s+CHAR\(64\)/);
    expect(schema).toContain("code_hash  CHAR(64)");
    expect(readFileSync(resolve(root, "src/lib/auth.ts"), "utf8")).toContain('createHash("sha256")');
  });

  it("keeps one reminder per item, reminder day and run date", () => {
    expect(schema).toContain("UNIQUE KEY notifications_reminder_slot_key (inventory_item_id, reminder_days, scheduled_for)");
  });

  it("cascades user deletion to every owned table", () => {
    for (const table of OWNED.filter((t) => t !== "profiles")) {
      expect(schema, table).toMatch(new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\([\\s\\S]*?FOREIGN KEY \\(user_id\\) REFERENCES users \\(id\\) ON DELETE CASCADE`));
    }
  });

  it("keeps uploaded images inside the user's own folder", () => {
    const storage = readFileSync(resolve(root, "src/lib/storage.ts"), "utf8");
    expect(storage).toContain("objectPath.startsWith(`${userId}/`)");
    expect(storage).toContain("resolved.startsWith(bucketRoot + path.sep)");
  });
});
