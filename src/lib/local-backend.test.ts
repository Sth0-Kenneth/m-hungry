import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const storageDir = await mkdtemp(join(tmpdir(), "mhungry-storage-"));
vi.mock("@/lib/server-env", () => ({ serverEnv: { STORAGE_DIR: storageDir, DATABASE_URL: undefined } }));

const { hashPassword, verifyPassword } = await import("./password");
const { castField } = await import("./db");
const { deleteImage, imageDataUrl, imageExists, saveImage } = await import("./storage");

const USER = "0f8fad5b-d9cb-469f-a165-70867728950e";
const OTHER = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001", "hex");

afterAll(() => rm(storageDir, { recursive: true, force: true }));

describe("password hashing", () => {
  it("verifies the right password and rejects others", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
    expect(await verifyPassword("wrong password", hash)).toBe(false);
    expect(await verifyPassword("anything", "not-a-hash")).toBe(false);
  });

  it("salts every hash", async () => {
    expect(await hashPassword("same")).not.toBe(await hashPassword("same"));
  });
});

describe("MySQL value casting", () => {
  const field = (type: string, value: string | null, length = 0) => ({ type, length, string: () => value });
  const next = () => "default";

  it("returns DATETIME values as ISO-8601 UTC strings", () => {
    expect(castField(field("DATETIME", "2026-12-01 09:30:00.123"), next)).toBe("2026-12-01T09:30:00.123Z");
    expect(castField(field("DATETIME", null), next)).toBeNull();
  });

  it("returns TINYINT(1) as booleans", () => {
    expect(castField(field("TINY", "1", 1), next)).toBe(true);
    expect(castField(field("TINY", "0", 1), next)).toBe(false);
  });

  it("leaves other types to the driver", () => {
    expect(castField(field("NEWDECIMAL", "1.500"), next)).toBe("default");
  });
});

describe("local image storage", () => {
  let path = "";
  beforeAll(async () => {
    path = await saveImage("food-images", USER, new File([PNG], "food.png", { type: "image/png" }));
  });

  it("stores images under the user's folder", async () => {
    expect(path.startsWith(`${USER}/`)).toBe(true);
    expect(await readdir(join(storageDir, "food-images", USER), { recursive: true })).not.toHaveLength(0);
    expect(await imageExists("food-images", path, USER)).toBe(true);
  });

  it("returns images as data URLs for the AI client", async () => {
    expect(await imageDataUrl("food-images", path, USER)).toBe(`data:image/png;base64,${PNG.toString("base64")}`);
  });

  it("refuses other users' paths and traversal attempts", async () => {
    await expect(imageDataUrl("food-images", path, OTHER)).rejects.toThrow("Invalid image path");
    await expect(imageDataUrl("food-images", `${USER}/../../etc/passwd`, USER)).rejects.toThrow("Invalid image path");
    expect(await imageExists("food-images", path.replace(USER, OTHER), OTHER)).toBe(false);
  });

  it("rejects files that aren't really images", async () => {
    const fake = new File([Buffer.from("<script>alert(1)</script>")], "x.png", { type: "image/png" });
    await expect(saveImage("food-images", USER, fake)).rejects.toThrow("not a valid image");
  });

  it("deletes images", async () => {
    await deleteImage("food-images", path, USER);
    expect(await imageExists("food-images", path, USER)).toBe(false);
  });
});
