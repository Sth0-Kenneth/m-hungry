# LINE Reminder Setup Manual (local MySQL version)

This guide enables **LINE expiration reminders** for the local MySQL build (`local-mysql` branch). For the Supabase/Vercel version, see this file on the `main` branch.

LINE is optional. Without it, reminders still appear as in-app notifications.

> First get the app running with MySQL: see [LOCAL_MYSQL_SETUP.md](LOCAL_MYSQL_SETUP.md).

---

## 1. How it works

```
User: Settings → "Get a link code"  ─────────▶  MH-7K2P9QXA (valid 15 min)
User: sends MH-7K2P9QXA to the Official Account in LINE
LINE ──(signed webhook)──▶ /api/line/webhook  → matches the code
                                               → saves the sender's LINE user ID (line_connections)
                                               → replies "LINE is linked"
pnpm reminders (daily) ──▶ /api/cron/expiration-reminders
                                               → ONE LINE digest per user per day
```

The local build has no LINE Login. Instead, sending the one-time code from LINE proves the user owns both accounts. The webhook learns the LINE user ID from the message itself.

A user receives LINE reminders only when **all** of these are true:

| Condition | Where it is set |
| --- | --- |
| `LINE_MESSAGING_CHANNEL_ACCESS_TOKEN` is set | `.env.local` |
| The user linked LINE by sending their code | Settings → **Get a link code** |
| The user hasn't blocked the Official Account | Blocking sets `friend_status = 'blocked'` |
| LINE messages are enabled (on by default after linking) | Settings → **Enable / Disable LINE messages** |
| An item expires on one of the user's reminder days (default 0, 1, 3 days before) | Settings → **Expiration reminders** |

---

## 2. Prerequisites

- The app running locally with MySQL (`pnpm dev`)
- A LINE account with access to [LINE Official Account Manager](https://manager.line.biz/) and the [LINE Developers Console](https://developers.line.biz/console/)
- A tunnel that gives your local app a public **HTTPS** URL, because LINE cannot reach `localhost`. For example:
  - [ngrok](https://ngrok.com/): `ngrok http 3000`
  - Cloudflare Tunnel: `cloudflared tunnel --url http://localhost:3000`

---

## 3. Create the Official Account and Messaging API channel

You need **only a Messaging API channel**. The LINE Login channel and Supabase provider setup from the `main` branch are not used here.

1. In **LINE Official Account Manager**, create an Official Account (e.g. `mHungry`).
2. In the OA's **Settings → Messaging API**, click **Enable Messaging API** and choose or create a provider.
3. In the **LINE Developers Console**, open the new Messaging API channel:
   - **Basic settings → Channel secret** → copy it into `LINE_MESSAGING_CHANNEL_SECRET`.
   - **Messaging API → Channel access token (long-lived)** → click **Issue**, then copy it into `LINE_MESSAGING_CHANNEL_ACCESS_TOKEN`.
   - **Messaging API → Bot basic ID / QR code** → copy the add-friend URL (e.g. `https://lin.ee/xxxxxxx`) into `NEXT_PUBLIC_LINE_OFFICIAL_ACCOUNT_URL`.
4. In LINE Official Account Manager → **Response settings**:
   - **Webhooks: On**
   - **Auto-response messages: Off** (otherwise LINE also sends a generic reply to the link code)

---

## 4. Environment variables

Add to `.env.local`:

```dotenv
NEXT_PUBLIC_LINE_ENABLED=true
NEXT_PUBLIC_LINE_OFFICIAL_ACCOUNT_URL=https://lin.ee/your-add-friend-id
LINE_MESSAGING_CHANNEL_ACCESS_TOKEN=your-long-lived-channel-access-token
LINE_MESSAGING_CHANNEL_SECRET=your-channel-secret

CRON_SECRET=any-random-string-of-16+-chars
# The link at the bottom of each LINE message. Use your tunnel URL if you
# want it to open from a phone; localhost only works on this computer.
NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

Restart `pnpm dev` afterwards: `NEXT_PUBLIC_*` values are read at startup.

Never put the channel token, channel secret or `CRON_SECRET` in a `NEXT_PUBLIC_` variable.

---

## 5. Connect the webhook

1. Start the app (`pnpm dev`) and the tunnel (`ngrok http 3000`). Copy the HTTPS forwarding URL, e.g. `https://abc123.ngrok-free.app`.
2. LINE Developers Console → Messaging API channel → **Messaging API** tab:
   - **Webhook URL**: `https://abc123.ngrok-free.app/api/line/webhook`
   - Turn **Use webhook** on.
   - Click **Verify** → it should say **Success**.

The free ngrok URL changes each time you restart ngrok. When it does, update the webhook URL in the console.

The webhook only accepts requests whose `x-line-signature` matches `LINE_MESSAGING_CHANNEL_SECRET`. It handles:

| Event | Effect |
| --- | --- |
| Text message containing a valid link code | Links that LINE account to the code's owner, enables messages, replies "linked" |
| Text message with an invalid or expired code | Replies "invalid or expired" |
| `unfollow` (user blocked the OA) | `friend_status = 'blocked'`, messages disabled |
| `follow` (user unblocked) | `friend_status = 'friend'` (messages stay as they were) |

Other messages are ignored.

---

## 6. Link a user (in the app)

1. Sign in to mHungry → **Settings → LINE notifications**.
2. Click **Add Official Account** and add it as a friend in LINE.
3. Click **Get a link code**. A code like `MH-7K2P9QXA` appears.
4. In LINE, send that code to the Official Account within 15 minutes. Lowercase and spaces are fine.
5. LINE replies *"✅ mHungry: LINE is linked…"*, and the Settings page switches to the linked state within a few seconds.
6. Click **Send test message** → you should receive *"mHungry LINE notifications are connected successfully."*

Each code works only once. Getting a new code invalidates the previous one. **Unlink LINE** in Settings removes the connection.

---

## 7. Send the daily reminders

Add an item that expires today or tomorrow, then run:

```bash
pnpm reminders
```

Expected output:

```
200 {"ok":true,"created":1,"pushSent":0,"lineSent":1,"lineFailed":0}
```

Run it again and `created`/`lineSent` are `0`: reminders are never re-sent on the same day. To run it every day automatically, see the Task Scheduler steps in [LOCAL_MYSQL_SETUP.md](LOCAL_MYSQL_SETUP.md#daily-expiration-reminders).

Each user gets **one** LINE message per day listing up to 10 items, then "…and N more". This keeps you inside the Official Account's free monthly message quota. The text follows the user's language (English or Japanese).

Example (Japanese profile):

```
【mHungry】期限が近い食品があります（2件）
・牛乳 — 今日
・卵 — あと3日

食べる前に、におい・見た目・保存状態を確認してください。
http://localhost:3000/dashboard
```

Check the stored state in MySQL Workbench:

```sql
SELECT u.email, l.display_name, l.friend_status, l.messaging_enabled, l.last_delivery_at
FROM line_connections l JOIN users u ON u.id = l.user_id;
```

---

## 8. Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| No LINE section in Settings | `NEXT_PUBLIC_LINE_ENABLED` isn't `true`, or `pnpm dev` wasn't restarted. |
| Webhook **Verify** fails | The tunnel isn't running or the URL changed (update it in the console). A 401 means `LINE_MESSAGING_CHANNEL_SECRET` is wrong; a 503 means it or `DATABASE_URL` is missing. |
| Sending the code gets no reply | Webhooks are off in OA Manager, the webhook URL is stale, or `LINE_MESSAGING_CHANNEL_ACCESS_TOKEN` is missing (replies need it). Check the `pnpm dev` console. |
| Reply says the code is invalid or expired | It's older than 15 minutes, was already used, or a newer code replaced it. Get a new code. |
| Generic auto-reply alongside the link reply | Turn off **Auto-response messages** in OA Manager. |
| Enable/Test buttons are greyed out | The user blocked the OA. Unblock it in LINE (this sends `follow`), then reload Settings. |
| Test message fails (502) | The channel access token is invalid or was reissued. |
| `pnpm reminders` returns 401 | `CRON_SECRET` is missing, shorter than 16 characters, or different from what the server loaded. Restart `pnpm dev`. |
| `pnpm reminders` can't connect | The app isn't running, or `NEXT_PUBLIC_SITE_URL` points somewhere else. |
| `lineSent: 0` | No items match today's reminder days, messages are disabled, or reminders were already sent today. |
| `lineFailed` > 0 | Check the console for `LINE reminder failed (status)`. A `429` means the monthly message quota is used up. In-app notifications are still created. |

---

## 9. Related code

| File | Purpose |
| --- | --- |
| `src/app/api/line/link-code/route.ts` | Issue a link code (POST) / unlink (DELETE) |
| `src/lib/line/link-code.ts` | Code format, parsing and hashing |
| `src/app/api/line/webhook/route.ts` | Signed webhook: link codes, follow/unfollow |
| `src/app/api/line/preferences/route.ts` | Enable/disable LINE messages |
| `src/app/api/line/test/route.ts` | Test message |
| `src/lib/line/messaging.ts` | Push, reply and profile API calls |
| `src/app/api/cron/expiration-reminders/route.ts` | Daily reminder job |
| `src/lib/business/reminders.ts` | Message text and LINE digest builder |
| `src/components/line-settings.tsx` | Settings UI |
| `mysql/schema.sql` | `line_connections` and `line_link_codes` tables |
| `scripts/run-reminders.mjs` | `pnpm reminders` |
