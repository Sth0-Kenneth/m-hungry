// Runs the daily expiration-reminder job against the local dev server.
// Usage:  pnpm reminders          (the app must be running: pnpm dev)
// Schedule it with Windows Task Scheduler / cron to run daily at 09:00 JST.
import { resolve } from "node:path";

try {
  process.loadEnvFile(resolve(process.cwd(), ".env.local"));
} catch {
  // Fine if the variables are already in the environment.
}

const secret = process.env.CRON_SECRET;
const site = (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/+$/, "");
if (!secret || secret.length < 16) {
  console.error("Set CRON_SECRET (16+ characters) in .env.local.");
  process.exit(1);
}

try {
  const response = await fetch(`${site}/api/cron/expiration-reminders`, {
    headers: { Authorization: `Bearer ${secret}` },
  });
  const body = await response.text();
  console.log(`${response.status} ${body}`);
  if (!response.ok) process.exitCode = 1;
} catch (error) {
  console.error(`Could not reach ${site}. Is the app running (pnpm dev)? ${error.message}`);
  process.exitCode = 1;
}
