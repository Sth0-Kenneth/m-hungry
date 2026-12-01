import { describe, expect, it, vi } from "vitest";
import { consumeRateLimit, rateLimit, sharedRateLimit } from "./rate-limit";

/** Fake MySQL that emulates INSERT ... ON DUPLICATE KEY UPDATE hits = LAST_INSERT_ID(hits + 1). */
function fakeDb() {
  const rows = new Map<string, number>();
  const calls: { sql: string; params: unknown[] }[] = [];
  return {
    rows,
    calls,
    query: vi.fn(async (sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      if (sql.startsWith("INSERT")) {
        const key = `${params[0]}|${(params[1] as Date).toISOString()}`;
        const current = rows.get(key);
        rows.set(key, (current ?? 0) + 1);
        return [current === undefined ? { affectedRows: 1, insertId: 0 } : { affectedRows: 2, insertId: current + 1 }];
      }
      return [{ affectedRows: 0, insertId: 0 }];
    }),
  };
}

describe("consumeRateLimit", () => {
  it("counts hits per user and window", async () => {
    const db = fakeDb();
    const now = Date.parse("2026-12-01T10:00:30Z");
    expect(await consumeRateLimit(db as never, "recipes", "user-1", 60, now)).toBe(1);
    expect(await consumeRateLimit(db as never, "recipes", "user-1", 60, now)).toBe(2);
    expect(await consumeRateLimit(db as never, "recipes", "user-2", 60, now)).toBe(1);
    // Next window starts again at 1.
    expect(await consumeRateLimit(db as never, "recipes", "user-1", 60, now + 60_000)).toBe(1);
  });

  it("keys counters by bucket, window and the caller's id", async () => {
    const db = fakeDb();
    await consumeRateLimit(db as never, "recipes", "user-1", 60, Date.parse("2026-12-01T10:00:30Z"));
    expect(db.calls[0].params[0]).toBe("recipes:60:user-1");
    expect((db.calls[0].params[1] as Date).toISOString()).toBe("2026-12-01T10:00:00.000Z");
    expect(db.calls[1].sql).toContain("DELETE FROM rate_limits");
  });

  it("rejects malformed buckets and windows", async () => {
    const db = fakeDb();
    await expect(consumeRateLimit(db as never, "Bad Bucket!", "u", 60)).rejects.toThrow();
    await expect(consumeRateLimit(db as never, "ok", "u", 0)).rejects.toThrow();
    await expect(consumeRateLimit(db as never, "ok", "u", 86_401)).rejects.toThrow();
  });
});

describe("sharedRateLimit", () => {
  it("allows requests up to the limit using the database counter", async () => {
    const db = fakeDb();
    expect(await sharedRateLimit("limit-test", "user-1", 2, 60, db as never)).toBe(true);
    expect(await sharedRateLimit("limit-test", "user-1", 2, 60, db as never)).toBe(true);
    expect(await sharedRateLimit("limit-test", "user-1", 2, 60, db as never)).toBe(false);
  });

  it("falls back to the in-memory limiter when the database fails", async () => {
    const db = { query: vi.fn().mockRejectedValue(Object.assign(new Error("down"), { code: "ECONNREFUSED" })) };
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await sharedRateLimit("fallback-test", "user-2", 1, 60, db as never)).toBe(true);
    expect(await sharedRateLimit("fallback-test", "user-2", 1, 60, db as never)).toBe(false);
    error.mockRestore();
  });
});

describe("rateLimit", () => {
  it("blocks after the limit within the window", () => {
    expect(rateLimit("memory-test", 1, 60_000)).toBe(true);
    expect(rateLimit("memory-test", 1, 60_000)).toBe(false);
  });
});
