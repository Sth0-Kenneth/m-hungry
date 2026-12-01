import "server-only";

import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { imageStoragePath, imageUploadDetails, type SupportedImageMimeType } from "@/lib/image-upload";
import { serverEnv } from "@/lib/server-env";

/**
 * Local-disk image storage (replaces Supabase Storage).
 * Files live at <STORAGE_DIR>/<bucket>/<userId>/<yyyy>/<mm>/<uuid>.<ext>.
 * They are never served publicly; the server reads them only for AI calls.
 */

export const BUCKETS = ["receipts", "food-images"] as const;
export type Bucket = (typeof BUCKETS)[number];

const MIME_BY_EXTENSION: Record<string, SupportedImageMimeType> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
};

// <userId>/<yyyy>/<mm>/<uuid>.<ext> — no "..", no absolute paths.
const OBJECT_PATH = /^[0-9a-f-]{36}\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.(jpg|png|webp|heic|heif)$/;

function root() {
  // Runtime-configured directory; keep Turbopack from tracing the whole project into the build.
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), serverEnv.STORAGE_DIR);
}

/** Resolves a stored object path, refusing anything outside the user's own folder. */
function resolveObject(bucket: Bucket, objectPath: string, userId: string) {
  if (!BUCKETS.includes(bucket)) throw new Error("Invalid bucket");
  if (!OBJECT_PATH.test(objectPath) || !objectPath.startsWith(`${userId}/`)) throw new Error("Invalid image path");
  const bucketRoot = path.join(/*turbopackIgnore: true*/ root(), bucket);
  const resolved = path.resolve(/*turbopackIgnore: true*/ bucketRoot, objectPath);
  if (!resolved.startsWith(bucketRoot + path.sep)) throw new Error("Invalid image path");
  return resolved;
}

/** Checks the file's leading bytes, so a renamed non-image is rejected. */
function looksLikeImage(bytes: Buffer, contentType: SupportedImageMimeType) {
  switch (contentType) {
    case "image/jpeg":
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case "image/png":
      return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case "image/webp":
      return bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP";
    case "image/heic":
    case "image/heif":
      return bytes.subarray(4, 8).toString("latin1") === "ftyp";
  }
}

export async function saveImage(bucket: Bucket, userId: string, file: File) {
  const { contentType, extension } = imageUploadDetails(file);
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!looksLikeImage(bytes, contentType)) throw new Error("The file is not a valid image.");
  const objectPath = imageStoragePath(userId, extension);
  const target = resolveObject(bucket, objectPath, userId);
  await mkdir(path.dirname(/*turbopackIgnore: true*/ target), { recursive: true });
  await writeFile(target, bytes, { flag: "wx" });
  return objectPath;
}

export async function deleteImage(bucket: Bucket, objectPath: string, userId: string) {
  await rm(resolveObject(bucket, objectPath, userId), { force: true });
}

export async function imageExists(bucket: Bucket, objectPath: string, userId: string) {
  try {
    await access(resolveObject(bucket, objectPath, userId));
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns the image as a data: URL. The AI client fetches image URLs, and
 * Node's fetch() reads data: URLs directly, so no public file URL is needed.
 */
export async function imageDataUrl(bucket: Bucket, objectPath: string, userId: string) {
  const file = resolveObject(bucket, objectPath, userId);
  const extension = objectPath.slice(objectPath.lastIndexOf(".") + 1);
  const bytes = await readFile(file).catch(() => {
    throw new Error("Image not found");
  });
  return `data:${MIME_BY_EXTENSION[extension]};base64,${bytes.toString("base64")}`;
}
