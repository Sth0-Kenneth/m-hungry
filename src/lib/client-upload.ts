"use client";
import { imageUploadDetails } from "@/lib/image-upload";

type Bucket = "receipts" | "food-images";

/** Uploads an image to the local storage API and returns its storage path. */
export async function uploadImage(bucket: Bucket, file: File) {
  imageUploadDetails(file); // fail fast on type/size before uploading
  const body = new FormData();
  body.set("bucket", bucket);
  body.set("file", file);
  const response = await fetch("/api/uploads", { method: "POST", body });
  if (response.status === 401) throw new Error("Your session expired. Please log in again.");
  const result = (await response.json().catch(() => ({}))) as { path?: string; error?: string };
  if (!response.ok || !result.path) throw new Error(result.error || "Image upload failed.");
  return { path: result.path };
}

export function uploadFoodImage(file: File) {
  return uploadImage("food-images", file);
}

export async function deleteUploadedImage(bucket: Bucket, path: string) {
  await fetch("/api/uploads", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bucket, path }),
  }).catch(() => undefined);
}
