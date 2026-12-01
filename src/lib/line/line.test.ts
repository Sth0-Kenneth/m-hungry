import { describe, expect, it } from "vitest";
import { lineUserIdSchema } from "./identity";
import { generateLinkCode, hashLinkCode, LINK_CODE_PATTERN, parseLinkCode } from "./link-code";
import { verifyLineWebhookSignature } from "./signature";

describe("LINE integration", () => {
  it("validates LINE user IDs", () => {
    expect(lineUserIdSchema.safeParse("U8e742f61d673b39c7fff3cecb7536ef0").success).toBe(true);
    expect(lineUserIdSchema.safeParse("user-123").success).toBe(false);
  });

  it("verifies LINE webhook signatures against the untouched request body", () => {
    const body = '{"destination":"U8e742f61d673b39c7fff3cecb7536ef0","events":[]}';
    const secret = "8c570fa6dd201bb328f1c1eac23a96d8";
    const signature = "GhRKmvmHys4Pi8DxkF4+EayaH0OqtJtaZxgTD9fMDLs=";
    expect(verifyLineWebhookSignature(body, signature, secret)).toBe(true);
    expect(verifyLineWebhookSignature(`${body} `, signature, secret)).toBe(false);
  });
});

describe("LINE link codes", () => {
  it("generates readable, well-formed codes", () => {
    const codes = new Set(Array.from({ length: 200 }, generateLinkCode));
    expect(codes.size).toBe(200);
    for (const code of codes) {
      expect(code).toMatch(LINK_CODE_PATTERN);
      expect(code.slice(3)).not.toMatch(/[01ILO]/);
    }
  });

  it("accepts codes typed loosely in LINE", () => {
    expect(parseLinkCode("MH-7K2P9QXA")).toBe("MH-7K2P9QXA");
    expect(parseLinkCode("  mh-7k2p 9qxa \n")).toBe("MH-7K2P9QXA");
    expect(parseLinkCode("MH7K2P9QXA")).toBe("MH-7K2P9QXA");
  });

  it("ignores ordinary chat messages", () => {
    expect(parseLinkCode("hello")).toBeNull();
    expect(parseLinkCode("MH-1234")).toBeNull();
    expect(parseLinkCode("MH-ABCDEFGO")).toBeNull(); // O is not in the alphabet
  });

  it("stores only a hash of the code", () => {
    expect(hashLinkCode("MH-7K2P9QXA")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashLinkCode("MH-7K2P9QXA")).not.toContain("7K2P9QXA");
  });
});
