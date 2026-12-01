import "server-only";

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { sharedRateLimit } from "@/lib/rate-limit";
import { serverEnv } from "@/lib/server-env";
import { imageDataUrl, type Bucket } from "@/lib/storage";

/**
 * Applies the per-minute limit for one endpoint and, for AI endpoints, the
 * per-user daily AI quota shared by every AI feature (protects the Gemini bill).
 */
export async function consumeRequestLimits(
  userId: string,
  limitKey: string,
  limit: number,
  ai = false,
): Promise<"ok" | "minute" | "daily"> {
  if (!(await sharedRateLimit(limitKey, userId, limit, 60))) return "minute";
  if (ai && !(await sharedRateLimit("ai-daily", userId, serverEnv.AI_DAILY_LIMIT, 86_400))) return "daily";
  return "ok";
}

export async function authenticated(limitKey: string, limit = 10, options: { ai?: boolean } = {}) {
  const user = await getCurrentUser();
  if (!user) return { response: NextResponse.json({ error: "Authentication required" }, { status: 401 }) } as const;
  const limited = await consumeRequestLimits(user.id, limitKey, limit, options.ai);
  if (limited === "minute") return { response: NextResponse.json({ error: "Too many requests. Try again shortly." }, { status: 429 }) } as const;
  if (limited === "daily") return { response: NextResponse.json({ error: "Daily AI limit reached. Try again tomorrow." }, { status: 429 }) } as const;
  return { user } as const;
}

/** The user's stored image as a data: URL for the AI client. */
export async function userImageUrl(bucket: Bucket, path: string, userId: string) {
  return imageDataUrl(bucket, path, userId);
}

export function externalFailure(message: string, status = 502) {
  return NextResponse.json({ error: message }, { status });
}
