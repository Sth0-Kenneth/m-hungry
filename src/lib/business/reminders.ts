import { isLocale, type Locale } from "@/lib/i18n/dictionaries";

export function reminderKey(itemId: string, days: number, date: string) {
  return `${itemId}:${days}:${date}`;
}

const DAY_MS = 86_400_000;
/** LINE allows 5,000 characters per text message; keep a margin. */
const LINE_TEXT_LIMIT = 4_900;
/** Items listed individually in one LINE digest before "and N more". */
export const LINE_DIGEST_MAX_ITEMS = 10;
const ITEM_NAME_MAX = 60;

export type ReminderItem = { id: string; name: string; days: number };

/** Profiles default to "en"; anything unknown falls back to English. */
export function reminderLocale(language: unknown): Locale {
  return isLocale(language) ? language : "en";
}

/** Whole days from `today` (UTC midnight) to a `YYYY-MM-DD` expiration date. */
export function daysUntil(expirationDate: string, today: Date) {
  const expiry = Date.parse(`${expirationDate}T00:00:00Z`);
  return Math.round((expiry - today.getTime()) / DAY_MS);
}

/** User-entered names go into a chat message: one line, bounded length. */
function cleanName(name: string) {
  const singleLine = name.replace(/\s+/g, " ").trim();
  return singleLine.length > ITEM_NAME_MAX ? `${singleLine.slice(0, ITEM_NAME_MAX - 1)}…` : singleLine;
}

function relativeDay(days: number, locale: Locale) {
  if (locale === "ja") return days === 0 ? "今日" : days === 1 ? "明日" : `あと${days}日`;
  return days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
}

const SAFETY_NOTE: Record<Locale, string> = {
  en: "Check its smell, appearance, and storage conditions before eating.",
  ja: "食べる前に、におい・見た目・保存状態を確認してください。",
};

/** Title and body for a single item's in-app notification and web push. */
export function buildItemReminder(name: string, days: number, locale: Locale) {
  const item = cleanName(name);
  if (locale === "ja") {
    const title = days === 0 ? `${item}の期限は今日です` : days === 1 ? `${item}の期限は明日です` : `${item}の期限まであと${days}日です`;
    return { title, message: `早めに使い切りましょう。${SAFETY_NOTE.ja}` };
  }
  return {
    title: `${item} expires ${relativeDay(days, "en")}`,
    message: `Use ${item} soon. ${SAFETY_NOTE.en}`,
  };
}

/**
 * One LINE message covering every item due for a reminder today, so a user
 * receives a single push per day instead of one per item. This keeps the
 * Official Account inside its monthly free message quota.
 */
export function buildLineDigest(items: ReminderItem[], locale: Locale, siteUrl: string) {
  if (items.length === 0) return null;
  const sorted = [...items].sort((a, b) => a.days - b.days || a.name.localeCompare(b.name));
  const shown = sorted.slice(0, LINE_DIGEST_MAX_ITEMS);
  const hidden = sorted.length - shown.length;

  const header = locale === "ja"
    ? `【mHungry】期限が近い食品があります（${sorted.length}件）`
    : `[mHungry] ${sorted.length} ${sorted.length === 1 ? "item" : "items"} expiring soon`;
  const bullet = locale === "ja" ? "・" : "• ";
  const lines = shown.map((item) => `${bullet}${cleanName(item.name)} — ${relativeDay(item.days, locale)}`);
  if (hidden > 0) lines.push(locale === "ja" ? `ほか${hidden}件` : `…and ${hidden} more`);

  const link = sorted.length === 1 ? `${siteUrl}/inventory/${sorted[0].id}` : `${siteUrl}/dashboard`;
  const text = [header, ...lines, "", SAFETY_NOTE[locale], link].join("\n");
  return text.length > LINE_TEXT_LIMIT ? `${text.slice(0, LINE_TEXT_LIMIT - link.length - 2)}…\n${link}` : text;
}
