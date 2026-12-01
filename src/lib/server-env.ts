import "server-only";
import { z } from "zod";

const serverSchema = z.object({
  GEMINI_API_KEY: z.string().min(1).optional(),
  GEMINI_MODEL: z.string().min(1).default("gemini-2.5-flash"),
  // mysql://user:password@host:3306/database
  DATABASE_URL: z.string().regex(/^mysql:\/\//, "DATABASE_URL must start with mysql://").optional(),
  // Where uploaded receipt/food images are written. Relative paths resolve from the project root.
  STORAGE_DIR: z.string().min(1).default("storage"),
  CRON_SECRET: z.string().min(16).optional(),
  FIREBASE_ADMIN_PROJECT_ID: z.string().min(1).optional(),
  FIREBASE_ADMIN_CLIENT_EMAIL: z.string().email().optional(),
  FIREBASE_ADMIN_PRIVATE_KEY: z.string().min(1).optional(),
  LINE_MESSAGING_CHANNEL_ACCESS_TOKEN: z.string().min(1).optional(),
  LINE_MESSAGING_CHANNEL_SECRET: z.string().min(1).optional(),
  USE_MOCK_AI: z.enum(["true", "false"]).default("true"),
  AI_DAILY_LIMIT: z.coerce.number().int().min(1).max(10_000).default(100),
});

export const serverEnv = serverSchema.parse({
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GEMINI_MODEL: process.env.GEMINI_MODEL,
  DATABASE_URL: process.env.DATABASE_URL,
  STORAGE_DIR: process.env.STORAGE_DIR,
  CRON_SECRET: process.env.CRON_SECRET,
  FIREBASE_ADMIN_PROJECT_ID: process.env.FIREBASE_ADMIN_PROJECT_ID,
  FIREBASE_ADMIN_CLIENT_EMAIL: process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
  FIREBASE_ADMIN_PRIVATE_KEY: process.env.FIREBASE_ADMIN_PRIVATE_KEY,
  LINE_MESSAGING_CHANNEL_ACCESS_TOKEN: process.env.LINE_MESSAGING_CHANNEL_ACCESS_TOKEN,
  LINE_MESSAGING_CHANNEL_SECRET: process.env.LINE_MESSAGING_CHANNEL_SECRET,
  USE_MOCK_AI: process.env.USE_MOCK_AI,
  AI_DAILY_LIMIT: process.env.AI_DAILY_LIMIT,
});

export const isDatabaseConfigured = Boolean(serverEnv.DATABASE_URL);
