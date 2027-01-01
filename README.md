# LEAKED.GG Cloud Claimer (CLAIMRR.GG)

## 13-platform network

The existing **LEAKED.GG#0534** bot monitors these platforms through dedicated adapters:

1. Stake.com
2. Shuffle.com
3. Rainbet.com
4. Winna.com
5. Thrill.com
6. Qzino
7. Gamba.com
8. Razed.com
9. Stake.us
10. Shuffle.us
11. Rainbet.us
12. Degen
13. Goated

Test announcements are restricted to Discord channel `1575316639820554270`. Production announcements require `ANNOUNCE_CHANNEL_ID`; the existing Discord webhook remains unchanged.

A local claimer for Stake bonus codes. Codes are discovered on the server from a public feed, queued against a hard 10-per-account-per-day limit, and claimed from your own logged-in browser tab — because Stake blocks every server-side GraphQL call with Cloudflare.

Nothing here is simulated. Discovery, queueing, the daily cap and result recording all run for real and are covered below. Claim execution happens in your tab, which is the only place that has a valid session, a Turnstile token and the right TLS fingerprint.

---

## Multi-source discovery

The discovery collector keeps the existing StakeStats feed and adds public Telegram previews for the official Stake.com channels (main, Daily Drops, Live Challenges, High Rollers), Stake.us (main and Daily Drops), and CodeStats.gg's public Telegram channel (@codestats2). It also reads the public CodeStats.gg live site. Public Telegram previews are read from `t.me/s/<channel>`; no Telegram login, personal session, bot token, or private-channel access is used.

Configured public Telegram sources:
- Stake.com: [main](https://t.me/StakeCasino), [Daily Drops](https://t.me/StakecomDailyDrops), [Live Challenges](https://t.me/Stakelivechallenges), [High Rollers](https://t.me/stakecomhighrollers).
- Stake.us: [main](https://t.me/StakeSocial), [Daily Drops](https://t.me/StakeUSDailyDrops).
- CodeStats.gg: [@codestats2](https://t.me/codestats2) and [live site](https://codestats.gg/).

The dashboard's **Discovery sources** panel shows each source's latest success, errors, and code count. A failed source is reported as an error rather than silently counted as a successful empty response. Codes are normalized and deduplicated by platform + code in the existing database. Source attribution is updated when a code is seen again.

### Public social feeds and OCR

X and Instagram do not provide a stable anonymous public feed interface for this server. To include those posts, configure accessible public RSS/Atom bridge URLs in `SOCIAL_FEED_URLS` as comma-separated `name=https://...` entries (for example `x=https://...`). The dashboard shows these sources as WAITING until configured. The collector does not bypass login walls, platform rate limits, or anti-bot checks.

Telegram image OCR is optional. Install `tesseract.js` with `npm install tesseract.js`, set `OCR_ENABLED=true`, and restart the service. The collector only downloads public image media up to 5 MB and attempts OCR locally; unsupported video, oversized media, failed OCR, or hidden/private content is not treated as successfully scanned. The source health panel reports errors. OCR is best-effort and may miss stylized or low-resolution codes.

Polling defaults to every 60 seconds (minimum 30 seconds). Respect source terms and back off on HTTP errors. This collector only discovers and lists codes; it does not make server-side Stake redemption requests. The existing browser relay and claim workflow are unchanged.

## No-relay option

The cloud discovery service can run without a browser relay and expose available codes through
`GET /api/codes/available?platform=stake.us&limit=50` (or `stake.com`). Sign in to the dashboard
or use the configured sync key, then open Stake's official **Offers** page and redeem a code
manually. This is a notification/listing path only: it does not perform unattended claims or
bypass Stake's browser security checks. The existing relay remains optional and unchanged.

## What you get

- **Panel** at `http://localhost:3080` — Leaked.GG branded: key card, automation toggles, minimum value, linked accounts, claim history, live codes.
- **Discovery** every 60 s from `stakestats.net`, storing `available` / `gone` per platform with value and wager.
- **Queue** that fills each enabled account to the daily cap, highest value first, never re-claiming a code it has already tried.
- **Relay userscript** that mints Cloudflare Turnstile tokens in a pool and fires `redeemBonusCode` (falling back to `claimBonusCode`) through the page's own `fetch`.
- **Outcomes in plain words** — `Success`, `already redeemed`, `fully claimed`, `expired`, `invalid code`, `7d wager req`, `rate limited`.
- **Also present, unchanged:** the old daily/VIP-reload lane (`worker/`, `sc-auto-claimer.user.js`) for the ten casinos.

---

## Requirements

- Windows 10/11 (the panel is served by the same process that does discovery).
- **Node.js 20 or newer** — https://nodejs.org. The sqlite driver ships prebuilt binaries for Node 20–26; older versions will try to compile.
- Chrome, Edge or Brave with **Tampermonkey** (or Violentmonkey).
- A logged-in stake.us account. The relay works only while that tab is open and logged in.

---

## Install

1. Get the folder onto disk, e.g. `C:\claimrr`.
2. Open a terminal **in that folder**:
   ```
   cd /d C:\claimrr
   ```
3. Install dependencies:
   ```
   npm install
   ```
4. Create the config file:
   ```
   copy .env.example .env
   ```
5. For local use, leave `HOST=127.0.0.1` and `SYNC_API_KEY` empty. For cloud use, set `HOST=0.0.0.0` and configure a strong `SYNC_API_KEY` in the host's secret manager before starting.
6. Start it:
   ```
   node server/sync-api.js
   ```
   Expect `[SYNC-API] Listening on http://127.0.0.1:3080`. The API binds to loopback by default. For cloud hosting, set `HOST=0.0.0.0` and a strong `SYNC_API_KEY`.
7. Open the dashboard. For local loopback setup, create your username and PIN normally. For the first remote/cloud setup, enter the existing `SYNC_API_KEY` in the sync-key field along with your username and PIN; the key is used only for that request and is not saved by the dashboard. After setup, the signed-in dashboard session is accepted. Keep the key configured in the host secret manager for relay/API clients.

---

## Link an account

**Automatic (normal):**

1. Tampermonkey → *Create a new script* → Ctrl+A → paste all of `sc-code-claimer.user.js` → Ctrl+S.
2. Open `https://stake.us` and log in. Leave the tab open.
3. A box appears bottom-right. The token fills itself from the tab's own requests; the account links to the panel within seconds and starts working.
4. If the token does not appear, press **grab**. If that stays empty: F12 → Network → filter `graphql` → any request → Request Headers → copy `x-access-token` into the box, then press **relay**.

**Manual:** paste a token into the key card on the panel and press **Save**.

More tabs = more accounts. Each links separately and is counted separately.

---

## Daily limits, honestly

- Stake allows **10 claims per account per day**, resetting at UTC midnight. The queue never exceeds it; the panel shows `x/10` per account.
- Codes carry wager requirements. An account that has not wagered enough gets `7d wager req` and the code is finished for that account — nothing can force it through.
- Both mutations are tried before any form filling. Claim outcomes come from Stake's own error text, translated into the words above.
- Turnstile tokens live 4 minutes and are kept in a pool of 3, so a claim at drop time does not wait.

---

## Running it 24/7

`node server/sync-api.js` keeps discovering and queueing while the terminal is open. Closing the terminal stops all of it; the tab then has nothing to pull.

- Keep the machine awake and the stake.us tab open.
- Restart after a reboot: the account and history survive in `data/claimer.db`.
- `start-all.js` starts the panel plus the old daily worker together if you want both lanes (`node start-all.js`).

---

## Configuration (`.env`)

| Key | Meaning |
|---|---|
| `PORT` | Panel port, default 3080 |
| `SYNC_API_KEY` | Required when `HOST` is not loopback; use a strong random value |
| `CLAIMER_DB_PATH` | SQLite file, default `./data/claimer.db` |
| `DISCOVERY_SEC` | Feed poll interval, default 60 |
| `PROXY_URL` | Optional real proxy for the Playwright worker (not the panel URL) |
| `DISCORD_WEBHOOK_URL` | Optional webhook for the daily worker's notifications |
| `TEST_CHANNEL_ID` | Isolated bot test channel, default `1575316639820554270` |
| `ANNOUNCE_CHANNEL_ID` | Optional production announcement channel; test announcements never use this setting |

---

## Data and backup

Everything is one SQLite file: `data/claimer.db` (WAL mode). Accounts, codes, queue and history are in there. Copy `data/` to back it up; delete it to start clean. `.env` and `data/` are gitignored.

---

## Files

```
server/sync-api.js          panel + API + discovery boot
lib/source-collector.js    multi-source polling, source health, auto queue, daily cap
lib/discovery.js            legacy StakeStats discovery module (retained)
db/database.js              schema, prepared statements
dashboard/index.html        the panel
sc-code-claimer.user.js     relay userscript (code lane)
sc-auto-claimer.user.js     older daily/reload userscript
worker/claimer-worker.js    Playwright daily/reload worker
docs/CODES.md               how the code lane works, proven vs unproven
```

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `Cannot GET /` | old copy without the dashboard | pull the latest, restart |
| Remote API returns `401` | Remote requests need a valid `X-Sync-Key` or signed-in dashboard session | Configure the key in the client/host environment and sign in |
| Badge `api unreachable` | server not running | `node server/sync-api.js` |
| Codes list empty for minutes | feed throttling or no drops | check for `feed error` on the panel |
| Relay logs `no account token yet` | tab not logged in, or capture blocked | log in, press **grab**, or paste the token |
| `7d wager req` on everything | account's wagering is too low for those codes | play/wager more, or claim lower-value codes |
| `rate limited` | too many attempts, per account *and* IP | let it sit a few minutes |

---

## Known limits

- Discovery depends on a third-party feed (`stakestats.net`); an outage empties the panel rather than inventing codes.
- Claim execution needs a live logged-in tab. There is no headless path that survives Cloudflare today.
- Shuffle has no code lane yet — same for the other nine casinos, which stay on the daily/reload lane.
- `VIP reload`, `Daily $1` and `Auto-vault` toggles store their state but are not yet driven by the code engine.
- The dashboard supports a local loopback setup by default. Cloud deployments must set `HOST=0.0.0.0` and a strong `SYNC_API_KEY`; do not expose the service without it.
- The existing `.env` configuration is preserved unchanged by this maintenance branch. No tokens, API keys, webhook URLs or credentials are automatically reset, replaced or revoked. If this repository is public, credentials committed to it may be exposed; review access and rotate only when you explicitly choose to do so.

---

## Credits

Daily/reload lane and utilities: original CLAIMRR.GG work. Code lane, panel and relay built on the schema discovered from the leaked 8.6.7 and 5.5.0 clients: `redeemBonusCode`/`claimBonusCode` with a `currency` member (`sweeps` on .us), Turnstile sitekey `0x4AAAAAAAGD4gMGOTFnvupz`.
