# Bonus code lane — how it works and what is proven

## Reality check first

| Piece | Where it runs | Proven? |
|---|---|---|
| Code discovery | server (`lib/source-collector.js`) | **yes** — live feed, 495 rows/poll, 25 available stored |
| Available/gone state | server | **yes** — from the feed's per-platform status field |
| Claim queue, 10/day cap, value ordering | server | **yes** — queue capped at 10, jobs sorted by value |
| Result recording | server | **yes** — states persisted, `claimedToday` increments |
| Validation by GraphQL | browser only | no — Stake 403s every server-side request (verified: node fetch with full browser headers → 403 Cloudflare) |
| Claim execution | browser tab (`sc-code-claimer.user.js`) | implemented, not yet observed on a live drop |

Server-side GraphQL is not coming back: the block is Cloudflare TLS fingerprinting, so the tab
does the claiming exactly like the site itself would.

## No-relay mode (manual claim)

The cloud service can discover and list available codes without a browser relay. Use the authenticated
`GET /api/codes/available?platform=stake.us&limit=50` endpoint (or `stake.com`) to retrieve
currently available codes. Open Stake's official site, go to **Offers**, and enter a code yourself.
This mode does not log in, redeem codes, obtain browser challenges, or make private claim requests.
It is useful when no relay device is online, but it is not unattended automatic claiming.

## Accounts

Accounts link themselves: the relay POSTs its token to `/api/accounts/connect` once and appears
in the panel, no key or URL to type. Each row carries its own auto toggle, daily counter and
last-seen stamp. With auto on, the server tops the account up to the 10/day cap every 45 s,
highest value first — nothing to press. Claims are scoped to the token that asks for them, so
several accounts can share one panel.

## Flow

1. `lib/source-collector.js` polls StakeStats for both platforms, public Telegram previews for the configured Stake.com, Stake.us, and CodeStats channels, the public CodeStats.gg site, and any configured public RSS/Atom feeds. Polling defaults to `DISCOVERY_SEC=60` (minimum 30 seconds). Each source has an independent status row; social sources without a configured public feed remain marked WAITING. StakeStats rows carry `code`, `value`, `wager`, `tag`, `droppedAt` and per-platform availability status.
2. Rows are upserted into `codes`, unique on `(platform, code)`. `Available` → `available`,
   `Unavailable` → `gone`. A sweeper marks `available` rows `gone` when unseen for 12 minutes.
3. `POST /api/codes/queue {account, platform, minValue}` queues codes by descending value, skipping
   anything already queued/claimed/already/gone. The queue is a backlog, not proof that claims have
   happened; the server also checks the account's remaining daily allowance when serving jobs.
4. The tab polls `GET /api/codes/due?token=...`. The API counts claims by their result timestamp
   (`updated_at`, UTC date) and returns no more than the remaining allowance (10 per account/day).
   For each returned job, the tab mints a Turnstile token, POSTs
   `claimBonusCode(code, turnstileToken)` through the page's own `fetch` (so cookies, clearance
   and TLS are the browser's), then reports the outcome to `POST /api/codes/result`.
5. Outcomes: `claimed`, `already`, `gone`, `ineligible`, `failed`, `retry`. `retry` rows stay
   queued; everything else drops out. Codes tried are parked 20 minutes client-side.

## Mutations, in the order tried

1. `redeemBonusCode(code, turnstileToken) { id code reward { amount currency } }` — returns the
   issued reward, so a success is provable from the payload rather than assumed.
2. `claimBonusCode(code, turnstileToken) { id }` — only tried when 1 answers "unknown field".
3. The on-page redeem form — only when both mutations come back with an unrecognised error.

Never tried first: `claimConditionBonusCode`, because it demands a `currency` enum member. That
mystery is now solved for stake.us anyway — the live client sends `currency: "sweeps"` on
`claimFaucet`. Keep that value if the enum path is ever needed; it is not the same as `sc`.

## Turnstile

A pool of up to three tokens is minted in the background with a 4-minute TTL and refilled every
30 s, so a claim at drop time does not wait on Cloudflare. One-shot minting is only the fallback
when the pool is empty.

## Why `claimBonusCode` and not `claimConditionBonusCode`

`claimConditionBonusCode` needs a `currency` enum member, which varies per build and cannot be
introspected (introspection is off). `claimBonusCode(code, turnstileToken)` takes no currency —
the current live client uses it. When the GQL call returns an unrecognised error the relay also
submits the on-page redeem form, which supplies the currency itself.

## API

All `/api/codes/*` routes require `X-Sync-Key` when `SYNC_API_KEY` is set.

| Route | Purpose |
|---|---|
| `GET /health` | liveness |
| `POST /api/accounts/connect` | `{platform, token, label}` — relay self-link |
| `GET /api/accounts` | accounts with today's counts |
| `PATCH /api/accounts/:id` | `{enabled, auto, minValue}` |
| `DELETE /api/accounts/:id` | unlink |
| `GET /api/codes/available?platform=&limit=` | no-relay list of currently available codes for manual redemption |
| `GET /api/codes/status` | discovery counters, claim tallies, daily cap |
| `POST /api/codes/queue` | `{account, platform, minValue}` → `{queued, remaining}` |
| `GET /api/codes/due?limit=` | jobs awaiting a tab |
| `POST /api/codes/result` | `{id, state, detail}` |
| `GET /api/codes/history?limit=` | recent claims for the dashboard |
| `GET /api/codes/today?account=` | `{claimedToday, cap}` |

## Installing the relay

1. Tampermonkey → Create a new script → replace everything with `sc-code-claimer.user.js`.
2. Open `stake.us`, log in, leave the tab open.
3. Nothing to configure — the token captures itself from the page's own GraphQL requests and the
   account links to the panel automatically. Only set the panel URL if it is not on port 3080.
4. Press **relay**. It claims two codes at a time, 5–8 s apart, on a 75–100 s timer.

## Known limits

- Discovery is third-party-fed; a stakestats outage empties the feed (the panel shows the error
  string, not a silent zero).
- Wager requirements are held but not enforced locally — an ineligible account reports
  `ineligible` per code.
- Stake caps claims at 10/day per account, UTC midnight. The API now limits each account's due-job
  responses to the remaining allowance. Keep one relay tab active per account: simultaneous tabs
  can race before either reports a successful claim.
- Shuffle has no code lane yet.
