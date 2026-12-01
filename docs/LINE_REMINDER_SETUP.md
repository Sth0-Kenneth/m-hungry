# LINE Reminder Setup Manual

This guide walks through enabling **LINE expiration reminders** in mHungry: from creating the LINE channels, to configuring Supabase and Vercel, to verifying that a user receives the daily reminder in LINE.

LINE integration is optional. Until it is configured, the LINE UI stays hidden and reminders fall back to in-app notifications (and web push, if Firebase is configured).

---

## 1. How it works

```
LINE Login channel ──(OIDC via Supabase "custom:line")──▶ user links LINE to their mHungry account
                                                            │
                                                            ▼
                                          /api/line/sync  → saves row in line_connections
                                                            │
LINE Official Account ──(follow / unfollow webhook)──▶ /api/line/webhook → updates friend_status
                                                            │
Vercel Cron (00:00 UTC = 09:00 JST) ──▶ /api/cron/expiration-reminders
                                          → finds items expiring per user's reminder days
                                          → sends ONE LINE digest message per user per day
```

A user receives LINE reminders only when **all** of these are true:

| Condition | Where it is set |
| --- | --- |
| LINE Messaging API is configured on the server | `LINE_MESSAGING_CHANNEL_ACCESS_TOKEN` env var |
| The user has linked their LINE account | Settings → **Link LINE account** |
| The user is a friend of the Official Account (`friend_status = 'friend'`) | Adding the OA as a friend |
| The user turned LINE messages on (`messaging_enabled = true`) | Settings → **Enable LINE messages** |
| An item expires on one of the user's reminder days (default: 0, 1, 3 days before) | Settings → **Expiration reminders** |

---

## 2. Prerequisites

- A LINE account with access to [LINE Developers Console](https://developers.line.biz/console/) and [LINE Official Account Manager](https://manager.line.biz/)
- Access to the project's **Supabase** dashboard (and the Supabase CLI via `pnpm dlx supabase@latest`)
- Access to the **Vercel** project (environment variables and cron)
- The production domain of the app, e.g. `https://your-domain.example`

---

## 3. Create the LINE channels

> **Important:** The LINE Login channel and the Messaging API channel **must belong to the same LINE provider**. LINE user IDs are scoped per provider; if they differ, the cron will push to an ID the Messaging API does not recognise and delivery will fail.

### 3.1 Create a provider

1. Open LINE Developers Console → **Create a new provider** (e.g. `mHungry`).

### 3.2 Create the Messaging API channel (Official Account)

1. In LINE Official Account Manager, create an Official Account (e.g. `mHungry`).
2. In the OA's **Settings → Messaging API**, click **Enable Messaging API** and choose the provider from step 3.1.
   (New Messaging API channels are created this way, from the Official Account, rather than directly in the Developers Console.)
3. Back in LINE Developers Console, open the new **Messaging API** channel:
   - **Basic settings → Channel secret** → copy it. This is `LINE_MESSAGING_CHANNEL_SECRET`.
   - **Messaging API → Channel access token (long-lived)** → click **Issue** and copy it. This is `LINE_MESSAGING_CHANNEL_ACCESS_TOKEN`.
   - **Messaging API → Bot basic ID / QR code** → note the add-friend URL (e.g. `https://lin.ee/xxxxxxx`). This is `NEXT_PUBLIC_LINE_OFFICIAL_ACCOUNT_URL`.
4. (Recommended) In LINE Official Account Manager → **Response settings**, turn **Auto-response messages** off so users don't get a generic auto-reply. Leave **Webhooks** on.

### 3.3 Create the LINE Login channel

1. In the same provider, **Create a new channel → LINE Login**.
   - App type: **Web app**
2. **Basic settings**:
   - Copy **Channel ID** and **Channel secret** (used in Supabase, step 4).
   - **Linked LINE Official Account** → select the OA from step 3.2.
     This is what lets the login screen offer “Add friend” (the app sends `bot_prompt=normal`) and lets the app read the friendship status.
3. Leave the channel in **Developing** mode while testing (only channel admins/testers can log in), then **Publish** it for real users.

---

## 4. Configure Supabase

### 4.1 Add LINE as a custom OIDC provider

Supabase Dashboard → **Authentication → Providers → New Provider** → **Auto-discovery (OIDC)**:

| Field | Value |
| --- | --- |
| Identifier | `custom:line` (must match exactly — the code uses this name) |
| Issuer | `https://access.line.me` |
| Client ID | LINE Login **Channel ID** |
| Client secret | LINE Login **Channel secret** |
| Scopes | `openid profile` |
| Email optional | **Enabled** (unless LINE has approved your channel for the `email` scope) |

After saving, Supabase shows a read-only **Callback URL**. Copy it.

### 4.2 Register the callback URL in LINE

LINE Developers Console → LINE Login channel → **LINE Login** tab → **Callback URL** → paste the Supabase callback URL. Keep **PKCE** enabled.

### 4.3 Allow manual identity linking

Supabase Dashboard → **Authentication → Settings** → enable **Manual linking**.

Existing email users link LINE from **Settings → Link LINE account** instead of signing up with LINE again, which avoids duplicate accounts.

### 4.4 Redirect URLs

Make sure **Authentication → URL Configuration** allows your site's `/auth/confirm` URL (e.g. `https://your-domain.example/**` and `http://localhost:3000/**` for local development). The LINE button redirects to `/auth/confirm?next=/dashboard&line=1`.

### 4.5 Apply database migrations

The `line_connections` table and its RLS policies are created by `supabase/migrations/20261007043623_line_integration.sql`. Apply all pending migrations:

```bash
pnpm dlx supabase@latest db push
```

---

## 5. Environment variables

Set these **locally (`.env.local`) and in Vercel** (Project → Settings → Environment Variables):

```dotenv
# Shows the LINE login / link UI
NEXT_PUBLIC_LINE_LOGIN_ENABLED=true
# Add-friend URL of the Official Account (step 3.2)
NEXT_PUBLIC_LINE_OFFICIAL_ACCOUNT_URL=https://lin.ee/your-add-friend-id

# Messaging API channel (server-only — never prefix with NEXT_PUBLIC_)
LINE_MESSAGING_CHANNEL_ACCESS_TOKEN=your-long-lived-channel-access-token
LINE_MESSAGING_CHANNEL_SECRET=your-messaging-channel-secret

# Protects the cron endpoint; at least 16 characters
CRON_SECRET=generate-a-long-random-string

# Required by the webhook, sync, and cron routes (server-side DB writes)
SUPABASE_SERVICE_ROLE_KEY=...   # or SUPABASE_SECRET_KEY
NEXT_PUBLIC_SITE_URL=https://your-domain.example
```

Generate a `CRON_SECRET`, for example:

```bash
openssl rand -hex 32
```

Notes:

- `NEXT_PUBLIC_*` values are baked in at build time, so **redeploy** after changing them.
- `NEXT_PUBLIC_SITE_URL` is used for the link at the bottom of each LINE message.
- Never expose the LINE channel token/secret, `CRON_SECRET`, or the Supabase service-role key with a `NEXT_PUBLIC_` prefix.

---

## 6. Configure the webhook

LINE Developers Console → Messaging API channel → **Messaging API** tab:

1. **Webhook URL**: `https://your-domain.example/api/line/webhook`
2. Turn **Use webhook** on.
3. Click **Verify** → it should report **Success**.

The webhook verifies the `x-line-signature` header with `LINE_MESSAGING_CHANNEL_SECRET` and handles only:

- `follow` → sets `friend_status = 'friend'`
- `unfollow` (user blocked the OA) → sets `friend_status = 'blocked'` and `messaging_enabled = false`

Events are matched by LINE user ID, so they only update users who have already linked LINE in mHungry.

---

## 7. Daily cron

The schedule lives in `vercel.json`:

```json
{ "crons": [{ "path": "/api/cron/expiration-reminders", "schedule": "0 0 * * *" }] }
```

- Runs daily at **00:00 UTC = 09:00 JST**.
- Vercel automatically sends `Authorization: Bearer $CRON_SECRET`; requests without it get `401`.
- On the Vercel Hobby plan, cron timing may drift within the hour.
- Cron jobs run on **production** deployments only.

What a run does:

1. Finds `available` inventory items expiring within the next 7 days.
2. Keeps the items whose days-until-expiry match the user's `reminder_days` (default `{0,1,3}`; options in the UI are 0, 1, 3, 7).
3. Creates in-app notifications (deduplicated per item/day, so **re-running the cron on the same day never re-sends**).
4. Sends **one LINE digest per user per day** (up to 10 items listed, then “…and N more”) to stay within the Official Account's free monthly message quota.
5. Writes the message in the user's saved language (`profiles.language`, English or Japanese).

Example message (Japanese profile):

```
【mHungry】期限が近い食品があります（2件）
・牛乳 — 今日
・卵 — あと3日

食べる前に、におい・見た目・保存状態を確認してください。
https://your-domain.example/dashboard
```

---

## 8. Deploy and verify

1. **Redeploy** the app on Vercel after setting the env vars.
2. Sign in to mHungry (email or **Continue with LINE**).
3. Go to **Settings → LINE notifications**:
   1. Click **Link LINE account** (email users) and approve on the LINE consent screen. Tick **Add friend** if it is offered.
   2. If the card says *“Add the Official Account before enabling messages”*, click **Add Official Account** and add it as a friend.
   3. Click **Enable LINE messages**.
   4. Click **Send test message** → you should get *“mHungry LINE notifications are connected successfully.”* in LINE.
4. In **Settings → Expiration reminders**, confirm at least one reminder day is checked.
5. Add an inventory item that expires today or tomorrow.
6. Trigger the cron manually instead of waiting until 09:00 JST:

   ```bash
   curl -H "Authorization: Bearer $CRON_SECRET" https://your-domain.example/api/cron/expiration-reminders
   ```

   A successful response looks like:

   ```json
   { "ok": true, "created": 1, "pushSent": 0, "lineSent": 1, "lineFailed": 0 }
   ```

   Run it again and `created`/`lineSent` should be `0` — that's the same-day duplicate protection working.

To check the stored state, run in the Supabase SQL editor:

```sql
select user_id, display_name, friend_status, messaging_enabled, last_delivery_at
from public.line_connections;
```

---

## 9. Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| No LINE section in Settings / no LINE button | `NEXT_PUBLIC_LINE_LOGIN_ENABLED` is not `true`, or the app wasn't redeployed after setting it. |
| “LINE sign-in could not start” | Supabase provider identifier is not exactly `custom:line`, or the provider is disabled. |
| LINE shows a callback/redirect error | The Supabase callback URL is missing from the LINE Login channel, or `/auth/confirm` is not in Supabase's allowed redirect URLs. |
| Linking fails for an email user | **Manual linking** is not enabled in Supabase Auth settings. |
| Only some people can log in with LINE | The LINE Login channel is still in **Developing** mode — publish it or add testers. |
| Enable / Test buttons are greyed out | `friend_status` isn't `friend`. Add the OA as a friend. If the user was already a friend before linking and the status didn't update, block and unblock the OA in LINE (this sends a fresh `follow` event), then reload Settings. |
| Webhook **Verify** fails | Wrong URL, `LINE_MESSAGING_CHANNEL_SECRET` not set (503) or wrong (401), or the service-role key is missing (503). |
| Test message returns “LINE Messaging API is not configured” | `LINE_MESSAGING_CHANNEL_ACCESS_TOKEN` is missing on the server. |
| Test message fails (502) | Token invalid/revoked, or the Login and Messaging channels are under **different providers** (user ID mismatch). |
| Cron returns `401` | `CRON_SECRET` missing, under 16 chars, or the `Authorization` header doesn't match. |
| Cron returns `ok` but `lineSent: 0` | No items match the user's reminder days today, LINE messages are disabled, the user isn't a friend, or reminders were already sent today. |
| `lineFailed` > 0 | Check Vercel runtime logs for `LINE reminder failed (status)`. `429` means the monthly message quota is used up. In-app notifications are still created. |

---

## 10. Related code

| File | Purpose |
| --- | --- |
| `src/app/api/cron/expiration-reminders/route.ts` | Daily reminder job |
| `src/lib/business/reminders.ts` | Message text and LINE digest builder |
| `src/lib/line/messaging.ts` | LINE push API client |
| `src/app/api/line/webhook/route.ts` | Follow/unfollow webhook |
| `src/app/api/line/sync/route.ts` | Saves the linked LINE identity and friendship status |
| `src/app/api/line/preferences/route.ts` | Enable/disable LINE messages |
| `src/app/api/line/test/route.ts` | Test message |
| `src/components/line-settings.tsx` | Settings UI |
| `supabase/migrations/20261007043623_line_integration.sql` | `line_connections` table and RLS |
| `vercel.json` | Cron schedule |
