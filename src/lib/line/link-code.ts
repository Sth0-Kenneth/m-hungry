import { createHash, randomInt } from "node:crypto";

/**
 * One-time codes that link a mHungry account to a LINE account (the local
 * build has no LINE Login). The user sends the code to the Official Account;
 * the webhook then knows both the mHungry user and the sender's LINE user ID.
 */

// No 0/O or 1/I/L, so codes are easy to read and type on a phone.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const LINK_CODE_TTL_MINUTES = 15;
export const LINK_CODE_PATTERN = /^MH-[2-9A-HJKMNP-Z]{8}$/;

export function generateLinkCode() {
  let body = "";
  for (let i = 0; i < 8; i += 1) body += ALPHABET[randomInt(ALPHABET.length)];
  return `MH-${body}`;
}

/** Normalises what the user typed in LINE ("mh-7k2p 9qxa" → "MH-7K2P9QXA"); null if it isn't a code. */
export function parseLinkCode(text: string) {
  const compact = text.trim().toUpperCase().replace(/\s+/g, "");
  const code = compact.startsWith("MH-") ? compact : compact.startsWith("MH") ? `MH-${compact.slice(2)}` : compact;
  return LINK_CODE_PATTERN.test(code) ? code : null;
}

export function hashLinkCode(code: string) {
  return createHash("sha256").update(code).digest("hex");
}
