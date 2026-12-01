# Running mHungry locally with MySQL

This branch (`local-mysql`) runs the whole app on your own computer with **MySQL** instead of Supabase. No cloud services are needed: AI runs in mock mode by default, and LINE and web push are optional.

## What's different from the Supabase version

| Supabase version (`main`) | Local MySQL version (`local-mysql`) |
| --- | --- |
| Supabase Postgres + 8 migrations | One MySQL schema: `mysql/schema.sql` |
| Supabase Auth (email confirmation, LINE Login) | Email + password with server sessions. No confirmation email, no LINE Login |
| Row Level Security | Every query filters by `user_id` (enforced by `src/lib/business/security.test.ts`) |
| Supabase Storage buckets | Image files on disk in `storage/` (git-ignored) |
| Postgres functions (`confirm_receipt`, `adjust_inventory_quantity`, `record_recipe_usage`, `consume_rate_limit`) | TypeScript transactions in `src/lib/data/inventory-ops.ts` and `src/lib/rate-limit.ts` |
| Vercel Cron | `pnpm reminders` (run by hand or with Task Scheduler) |
| LINE linked via LINE Login | LINE linked by sending a one-time code to the Official Account |

## Requirements

- Node.js 20.6 or later, with pnpm (`corepack pnpm …` works if `pnpm` isn't on your PATH)
- MySQL **8.0.13 or later** (9.x works), **or** Docker

## 1. Get a MySQL database

### Option A: MySQL already installed (e.g. MySQL 9.4 on port 3306)

Open **MySQL Workbench**, connect as `root`, and run (choose your own password):

```sql
CREATE DATABASE IF NOT EXISTS mhungry CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'mhungry'@'localhost' IDENTIFIED BY 'choose-a-password';
GRANT ALL PRIVILEGES ON mhungry.* TO 'mhungry'@'localhost';
```

Your `DATABASE_URL` will be:

```
mysql://mhungry:choose-a-password@127.0.0.1:3306/mhungry
```

If the password contains special characters such as `@`, `:` or `/`, URL-encode them (for example, `@` becomes `%40`).

### Option B: Docker

```bash
docker compose up -d
```

This starts MySQL 8.4 on port **3307** (so it won't clash with a native MySQL on 3306) and applies the schema automatically. Your `DATABASE_URL` is:

```
mysql://mhungry:mhungry@127.0.0.1:3307/mhungry
```

`docker compose down -v` deletes the database so you can start over.

## 2. Configure

```bash
cp .env.example .env.local
```

Edit `.env.local`:

```dotenv
DATABASE_URL=mysql://mhungry:choose-a-password@127.0.0.1:3306/mhungry
USE_MOCK_AI=true          # no Gemini key needed
CRON_SECRET=any-random-string-of-16+-chars
```

Everything else is optional.

## 3. Create the tables

```bash
pnpm install
pnpm db:init
```

Expected output: `Schema applied to "mhungry" on 127.0.0.1:3306 (15 tables).` You can safely run it again: existing tables are left alone. Docker users can skip this step.

## 4. Run

```bash
pnpm dev
```

Open http://localhost:3000, click **Create account**, and you're signed in straight away.

## Daily expiration reminders

The reminder job used to be a Vercel Cron. Locally, run it with:

```bash
pnpm reminders
```

The app (`pnpm dev` or `pnpm start`) must be running at the time. It prints something like `200 {"ok":true,"created":2,...}`. Running it twice on the same day sends nothing new.

Reminder days are counted in **UTC** dates, so the best time to run it is 09:00 JST (00:00 UTC). To run it automatically on Windows:

1. Open **Task Scheduler → Create Basic Task**, set it to Daily at 09:00.
2. Action: **Start a program**
   - Program: `cmd.exe`
   - Arguments: `/c corepack pnpm reminders`
   - Start in: the project folder

In-app notifications appear under **Settings**. For LINE delivery, see [LINE_REMINDER_SETUP.md](LINE_REMINDER_SETUP.md).

## Where things are stored

| Data | Location |
| --- | --- |
| All app data | MySQL database `mhungry` |
| Receipt / food photos | `storage/receipts/<userId>/…` and `storage/food-images/<userId>/…` (change with `STORAGE_DIR`) |
| Login sessions | `sessions` table (only a SHA-256 of each token) plus an httpOnly cookie, valid 30 days |

Back up both the database (`mysqldump mhungry > backup.sql`) and the `storage/` folder.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Login page says the database is not configured | `DATABASE_URL` is missing from `.env.local`. Restart `pnpm dev` after editing it. |
| `ECONNREFUSED 127.0.0.1:3306` | MySQL isn't running. Start the `MySQL94` service (Services app), or run `docker compose up -d` and use port 3307. |
| `ER_ACCESS_DENIED_ERROR` | Wrong user or password in `DATABASE_URL`, or the `GRANT` wasn't run. |
| `ER_NO_SUCH_TABLE` | Run `pnpm db:init`. |
| `pnpm: command not found` | Use `corepack pnpm …`, or run `corepack enable` once. |
| Image upload fails | The app needs write access to `STORAGE_DIR` (default `./storage`). |

## Validation

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```
