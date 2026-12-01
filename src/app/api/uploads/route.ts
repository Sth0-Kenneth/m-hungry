import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticated } from "@/lib/api";
import { MAX_IMAGE_UPLOAD_BYTES } from "@/lib/image-upload";
import { BUCKETS, deleteImage, saveImage } from "@/lib/storage";

const bucketSchema = z.enum(BUCKETS);

/** Upload one image (multipart: `bucket`, `file`). Returns its storage path. */
export async function POST(request: Request) {
  const auth = await authenticated("upload", 20);
  if ("response" in auth) return auth.response;
  if (Number(request.headers.get("content-length") ?? 0) > MAX_IMAGE_UPLOAD_BYTES + 64 * 1024) {
    return NextResponse.json({ error: "The selected image is larger than 15 MB." }, { status: 413 });
  }
  const form = await request.formData().catch(() => null);
  const bucket = bucketSchema.safeParse(form?.get("bucket"));
  const file = form?.get("file");
  if (!bucket.success || !(file instanceof File)) {
    return NextResponse.json({ error: "Invalid upload." }, { status: 400 });
  }
  try {
    const path = await saveImage(bucket.data, auth.user.id, file);
    return NextResponse.json({ path });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Upload failed." }, { status: 400 });
  }
}

/** Remove an image the user uploaded (e.g. after a failed receipt scan). */
export async function DELETE(request: Request) {
  const auth = await authenticated("upload-delete", 20);
  if ("response" in auth) return auth.response;
  const parsed = z.object({ bucket: bucketSchema, path: z.string().max(500) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  try {
    await deleteImage(parsed.data.bucket, parsed.data.path, auth.user.id);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Invalid image path." }, { status: 400 });
  }
}
