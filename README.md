# Smokerz Sektion — 10-Site Daily Bonus & Reload Auto-Claimer

Automated daily bonus & VIP reload claimer covering **Stake.us, Shuffle.us, MyPrize.us, Rainbet.us, Rainbet.com, Crown Coins Casino, Modo.us, Pulsz, LoneStar, and RealPrize**.

Supports two execution modes that can run independently or synced together via SQLite + HTTP API:
1. **Tampermonkey Userscript (`userscript/sc-auto-claimer.user.js`):** 1-click install for external/community users with an in-HUD `⚙` settings drawer (no code editing required).
2. **24/7 Hosted Playwright Worker (`worker/claimer-worker.js`):** Headless Chromium worker with persistent profile cookies, randomized jitter, token interception, pluggable Turnstile/hCaptcha/reCAPTCHA solving, SQLite WAL storage, and a `discord.js` v14 `/daily-status` command.

---

## Bonus code lane (new)

A second lane claims Stake bonus codes discovered from a public feed: server-side discovery,
queue and 10/day cap, browser-side claim execution because Stake blocks server-side GraphQL.

- Read `docs/CODES.md` — it states exactly what is proven and what is not.
- Relay script: `sc-code-claimer.user.js`.
- Extra env: `DISCOVERY_SEC` (default 60). `MAX_CLAIMS_PER_DAY` is 10, fixed by Stake.

## Option A: External Users (1-Click Tampermonkey Setup)
1. Install the free **Tampermonkey** browser extension (Chrome, Brave, Edge, Firefox, or Kiwi Browser on Android).
2. Open the raw userscript link (`https://raw.githubusercontent.com/Traystrees50/sc-daily-claimer/main/userscript/sc-auto-claimer.user.js`) and click **Install**.
3. Log into your sites normally. Click the **⚙** icon on the bottom-right HUD to toggle active sites, add your personal Discord webhook, or export CSV/JSON claim logs.

---

## Option B: Self-Hosting the 24/7 Playwright Worker & Discord Bot
1. Open `.env` (already pre-populated with your `CLIENT_ID=1580072533011464335` and a generated `SYNC_API_KEY`) and add your `DISCORD_WEBHOOK_URL`, `DISCORD_TOKEN`, and `GUILD_ID`.
2. **Windows 1-Click Start:** Double-click `start-claimer.bat`. On first run it installs dependencies, opens Chromium (`npm run login`) so you can sign into all 10 sites once, and then starts the Sync API, 24/7 Worker, and Discord Bot.
3. **Register Slash Command:** Run `npm run deploy-commands` once to register `/daily-status` in your Discord server.
4. **Optional Tampermonkey <-> Worker Sync:** In your browser's Tampermonkey HUD (`⚙`), paste `http://localhost:3080` (or your Fly.io URL) into **Cloud Sync API URL** and copy `SYNC_API_KEY` from `.env` into **Cloud Sync API Key**.

---

## Fly.io 24/7 Cloud Deployment
```bash
fly launch --no-deploy
fly volumes create claimer_data --size 1
fly secrets set SYNC_API_KEY="your_key" DISCORD_WEBHOOK_URL="your_webhook" DISCORD_TOKEN="your_token" GUILD_ID="your_guild"
fly deploy
```
