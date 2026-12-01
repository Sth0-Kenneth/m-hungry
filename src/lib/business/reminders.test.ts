import { describe, expect, it } from "vitest";
import {
  buildItemReminder,
  buildLineDigest,
  daysUntil,
  LINE_DIGEST_MAX_ITEMS,
  reminderLocale,
} from "./reminders";

const SITE = "https://mhungry.example";
const today = new Date("2026-12-01T00:00:00Z");

describe("reminder dates", () => {
  it("counts whole days from UTC midnight", () => {
    expect(daysUntil("2026-12-01", today)).toBe(0);
    expect(daysUntil("2026-12-02", today)).toBe(1);
    expect(daysUntil("2026-12-08", today)).toBe(7);
  });
});

describe("reminder locale", () => {
  it("uses the profile language and falls back to English", () => {
    expect(reminderLocale("ja")).toBe("ja");
    expect(reminderLocale("en")).toBe("en");
    expect(reminderLocale(null)).toBe("en");
    expect(reminderLocale("fr")).toBe("en");
  });
});

describe("item reminder text", () => {
  it("localizes English titles", () => {
    expect(buildItemReminder("Milk", 0, "en").title).toBe("Milk expires today");
    expect(buildItemReminder("Milk", 1, "en").title).toBe("Milk expires tomorrow");
    expect(buildItemReminder("Milk", 3, "en").title).toBe("Milk expires in 3 days");
  });

  it("localizes Japanese titles and body", () => {
    expect(buildItemReminder("牛乳", 0, "ja").title).toBe("牛乳の期限は今日です");
    expect(buildItemReminder("牛乳", 1, "ja").title).toBe("牛乳の期限は明日です");
    const reminder = buildItemReminder("牛乳", 3, "ja");
    expect(reminder.title).toBe("牛乳の期限まであと3日です");
    expect(reminder.message).toContain("におい・見た目・保存状態");
  });
});

describe("LINE digest", () => {
  it("returns nothing when no items are due", () => {
    expect(buildLineDigest([], "en", SITE)).toBeNull();
  });

  it("combines all due items into one message, soonest first", () => {
    const text = buildLineDigest(
      [
        { id: "c", name: "Tofu", days: 3 },
        { id: "a", name: "Milk", days: 0 },
        { id: "b", name: "Eggs", days: 1 },
      ],
      "en",
      SITE,
    )!;
    expect(text.split("\n")).toEqual([
      "[mHungry] 3 items expiring soon",
      "• Milk — today",
      "• Eggs — tomorrow",
      "• Tofu — in 3 days",
      "",
      "Check its smell, appearance, and storage conditions before eating.",
      `${SITE}/dashboard`,
    ]);
  });

  it("writes Japanese digests", () => {
    const text = buildLineDigest(
      [
        { id: "a", name: "牛乳", days: 0 },
        { id: "b", name: "豆腐", days: 3 },
      ],
      "ja",
      SITE,
    )!;
    expect(text).toContain("【mHungry】期限が近い食品があります（2件）");
    expect(text).toContain("・牛乳 — 今日");
    expect(text).toContain("・豆腐 — あと3日");
    expect(text).not.toMatch(/expir/i);
  });

  it("links a single item directly to its inventory page", () => {
    const text = buildLineDigest([{ id: "item-1", name: "Milk", days: 1 }], "en", SITE)!;
    expect(text.startsWith("[mHungry] 1 item expiring soon")).toBe(true);
    expect(text.endsWith(`${SITE}/inventory/item-1`)).toBe(true);
  });

  it("caps the list and summarises the rest", () => {
    const items = Array.from({ length: LINE_DIGEST_MAX_ITEMS + 4 }, (_, i) => ({ id: `${i}`, name: `Item ${i}`, days: 1 }));
    const en = buildLineDigest(items, "en", SITE)!;
    expect(en.split("\n").filter((l) => l.startsWith("• "))).toHaveLength(LINE_DIGEST_MAX_ITEMS);
    expect(en).toContain("…and 4 more");
    expect(buildLineDigest(items, "ja", SITE)).toContain("ほか4件");
  });

  it("keeps user-entered names on one line and bounded", () => {
    const text = buildLineDigest([{ id: "x", name: `Evil\nname ${"a".repeat(200)}`, days: 0 }], "en", SITE)!;
    const line = text.split("\n")[1];
    expect(line.startsWith("• Evil name ")).toBe(true);
    expect(line.length).toBeLessThan(80);
    expect(text.length).toBeLessThanOrEqual(5_000);
  });
});
