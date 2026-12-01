import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server-env", () => ({ serverEnv: { CRON_SECRET: "test-cron-secret-123456" } }));
vi.mock("@/lib/firebase-admin", () => ({ adminMessaging: () => null }));
vi.mock("@/lib/site-url", () => ({ getSiteUrl: () => "https://mhungry.example" }));

const sendLinePush = vi.fn<(to: string, text: string) => Promise<{ sent: true }>>(async () => ({ sent: true }));
vi.mock("@/lib/line/messaging", () => ({
  isLineMessagingConfigured: () => true,
  sendLinePush: (to: string, text: string) => sendLinePush(to, text),
}));

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};
const insertedKeys = new Set<string>();
const updates: { table: string; values: Row }[] = [];

/** Minimal chainable stand-in for the Supabase query builder used by the route. */
function query(table: string) {
  let mode: "select" | "upsert" | "update" = "select";
  let payload: Row[] = [];
  const filters: ((row: Row) => boolean)[] = [];
  const builder = {
    select: () => builder,
    eq: (col: string, value: unknown) => (filters.push((r) => r[col] === value), builder),
    in: (col: string, values: unknown[]) => (filters.push((r) => values.includes(r[col])), builder),
    gte: () => builder,
    lte: () => builder,
    order: () => builder,
    range: () => builder,
    upsert: (rows: Row[]) => ((mode = "upsert"), (payload = rows), builder),
    update: (values: Row) => ((mode = "update"), updates.push({ table, values }), builder),
    then: (resolve: (value: { data: unknown; error: null }) => void) => {
      if (mode === "upsert") {
        // Emulates ON CONFLICT DO NOTHING RETURNING: only new rows come back.
        const fresh = payload.filter((row) => {
          const key = `${row.inventory_item_id}:${row.reminder_days}:${row.scheduled_for}`;
          if (insertedKeys.has(key)) return false;
          insertedKeys.add(key);
          return true;
        });
        return resolve({ data: fresh.map((row, i) => ({ id: `n-${insertedKeys.size}-${i}`, ...row })), error: null });
      }
      if (mode === "update") return resolve({ data: null, error: null });
      return resolve({ data: (db[table] ?? []).filter((row) => filters.every((f) => f(row))), error: null });
    },
  };
  return builder;
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: query }) }));

const LINE_A = "U" + "a".repeat(32);
const LINE_B = "U" + "b".repeat(32);

function isoDay(offset: number) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

function cronRequest(secret = "test-cron-secret-123456") {
  return new Request("https://mhungry.example/api/cron/expiration-reminders", {
    headers: { authorization: `Bearer ${secret}` },
  });
}

beforeEach(() => {
  sendLinePush.mockClear();
  insertedKeys.clear();
  updates.length = 0;
  db.inventory_items = [
    { id: "milk", user_id: "alice", status: "available", name: "Milk", expiration_date: isoDay(0) },
    { id: "eggs", user_id: "alice", status: "available", name: "Eggs", expiration_date: isoDay(1) },
    { id: "tofu", user_id: "alice", status: "available", name: "Tofu", expiration_date: isoDay(3) },
    { id: "ham", user_id: "alice", status: "available", name: "Ham", expiration_date: isoDay(5) }, // not a reminder day
    { id: "natto", user_id: "bob", status: "available", name: "納豆", expiration_date: isoDay(1) },
    { id: "rice", user_id: "carol", status: "available", name: "Rice", expiration_date: isoDay(0) }, // LINE not enabled
  ];
  db.user_settings = [
    { user_id: "alice", reminder_days: [0, 1, 3], push_enabled: false },
    { user_id: "bob", reminder_days: [0, 1, 3], push_enabled: false },
    { user_id: "carol", reminder_days: [0, 1, 3], push_enabled: false },
  ];
  db.profiles = [
    { id: "alice", language: "en" },
    { id: "bob", language: "ja" },
    { id: "carol", language: "en" },
  ];
  db.line_connections = [
    { user_id: "alice", line_user_id: LINE_A, messaging_enabled: true, friend_status: "friend" },
    { user_id: "bob", line_user_id: LINE_B, messaging_enabled: true, friend_status: "friend" },
    { user_id: "carol", line_user_id: "U" + "c".repeat(32), messaging_enabled: false, friend_status: "friend" },
  ];
});

describe("expiration reminder cron", () => {
  it("rejects requests without the cron secret", async () => {
    const { GET } = await import("./route");
    const response = await GET(cronRequest("wrong-secret-wrong-secret"));
    expect(response.status).toBe(401);
    expect(sendLinePush).not.toHaveBeenCalled();
  });

  it("sends one LINE digest per user in the user's language", async () => {
    const { GET } = await import("./route");
    const body = await (await GET(cronRequest())).json();

    expect(body).toMatchObject({ ok: true, created: 5, lineSent: 2, lineFailed: 0 });
    expect(sendLinePush).toHaveBeenCalledTimes(2);

    const [toAlice, aliceText] = sendLinePush.mock.calls.find(([to]) => to === LINE_A)!;
    expect(toAlice).toBe(LINE_A);
    expect(aliceText).toContain("[mHungry] 3 items expiring soon");
    expect(aliceText).toContain("• Milk — today");
    expect(aliceText).not.toContain("Ham");

    const [, bobText] = sendLinePush.mock.calls.find(([to]) => to === LINE_B)!;
    expect(bobText).toContain("【mHungry】期限が近い食品があります（1件）");
    expect(bobText).toContain("・納豆 — 明日");
    expect(bobText).toContain("https://mhungry.example/inventory/natto");
  });

  it("stores localized in-app notifications and marks LINE deliveries as sent", async () => {
    const { GET } = await import("./route");
    await GET(cronRequest());
    const sent = updates.filter((u) => u.table === "notifications" && u.values.delivery_status === "sent");
    expect(sent).toHaveLength(2);
    expect(updates.some((u) => u.table === "line_connections" && u.values.last_delivery_at)).toBe(true);
  });

  it("does not re-send when the cron runs twice on the same day", async () => {
    const { GET } = await import("./route");
    await GET(cronRequest());
    sendLinePush.mockClear();
    const body = await (await GET(cronRequest())).json();
    expect(body).toMatchObject({ created: 0, lineSent: 0 });
    expect(sendLinePush).not.toHaveBeenCalled();
  });

  it("keeps in-app notifications and reports failure when LINE is down", async () => {
    sendLinePush.mockRejectedValueOnce(new Error("LINE Messaging API request failed (500)"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("./route");
    const body = await (await GET(cronRequest())).json();
    expect(body).toMatchObject({ created: 5, lineSent: 1, lineFailed: 1 });
    expect(updates.some((u) => u.table === "notifications" && u.values.delivery_status === "failed")).toBe(true);
  });
});
