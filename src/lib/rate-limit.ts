import type { Db } from "@/lib/db";

const hits = new Map<string, { count: number; reset: number }>();

/**
 * In-memory limiter. Used for login attempts and as a fallback when the
 * database limiter is unavailable.
 */
export function rateLimit(key: string, limit = 10, windowMs = 60_000) {
  const now = Date.now();
  if (hits.size > 10_000) {
    for (const [storedKey, entry] of hits) if (entry.reset < now) hits.delete(storedKey);
  }
  const found = hits.get(key);
  if (!found || found.reset < now) {
    hits.set(key, { count: 1, reset: now + windowMs });
    return true;
  }
  if (found.count >= limit) return false;
  found.count++;
  return true;
}

const BUCKET = /^[a-z0-9-]{1,40}$/;

/**
 * Increments the counter for (bucket, window, user) in MySQL and returns the
 * hit count for the current window (replaces the consume_rate_limit RPC).
 */
export async function consumeRateLimit(db: Db, bucket: string, userId: string, windowSeconds: number, now = Date.now()) {
  if (!BUCKET.test(bucket) || windowSeconds < 1 || windowSeconds > 86_400) throw new Error("invalid rate limit request");
  const key = `${bucket}:${windowSeconds}:${userId}`;
  const windowStart = new Date(Math.floor(now / 1000 / windowSeconds) * windowSeconds * 1000);
  // LAST_INSERT_ID(expr) makes the new count readable from this same statement.
  const [result] = (await db.query(
    `INSERT INTO rate_limits (bucket_key, window_start, hits) VALUES (?, ?, 1)
     ON DUPLICATE KEY UPDATE hits = LAST_INSERT_ID(hits + 1)`,
    [key, windowStart],
  )) as unknown as [{ insertId: number; affectedRows: number }];
  // affectedRows is 1 for a fresh insert (count 1) and 2 for an update.
  const count = result.affectedRows === 1 ? 1 : Number(result.insertId);
  await db.query("DELETE FROM rate_limits WHERE bucket_key = ? AND window_start < ?", [key, windowStart]);
  return count;
}

/** Rate limit shared by every server process, keyed by the signed-in user's id. */
export async function sharedRateLimit(
  bucket: string,
  userId: string,
  limit: number,
  windowSeconds: number,
  db?: Db,
) {
  try {
    const executor = db ?? (await import("@/lib/db")).pool();
    return (await consumeRateLimit(executor, bucket, userId, windowSeconds)) <= limit;
  } catch (error) {
    console.error("Shared rate limit unavailable; using in-memory fallback", (error as { code?: string }).code ?? "error");
    return rateLimit(`${bucket}:${windowSeconds}:${userId}`, limit, windowSeconds * 1000);
  }
}
