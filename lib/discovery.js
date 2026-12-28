// Continuous discovery from the public stakestats feed.
// Verified live: GET https://stakestats.net/api/codes?platform=stakeus returns
// [{code,status:{US:'Available'},value,wager,tag,droppedAt}] with real drops.
import { upsertCode, expireStaleCodes, availableCodes, queueClaim, claimedToday, listAccounts } from '../db/database.js';

const FEED = 'https://stakestats.net/api/codes?platform=';
const PLATFORMS = [
  { key: 'stakeus', field: 'US', platform: 'stake.us' },
  { key: 'stakecom', field: 'COM', platform: 'stake.com' },
];

export const MAX_CLAIMS_PER_DAY = 10;

let timer = null;
let autoQueueTimer = null;
let sweeper = null;
const stats = { polls: 0, inserted: 0, seen: 0, lastPoll: null, lastError: null };

async function pollOnce() {
  for (const p of PLATFORMS) {
    try {
      const res = await fetch(FEED + p.key, {
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; smokerz-claimer/1.0)' },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error('feed ' + res.status);
      const list = await res.json();
      let inserted = 0;
      for (const row of Array.isArray(list) ? list : []) {
        if (!row || !row.code) continue;
        const st = (row.status || {})[p.field];
        // Available -> available, Unavailable -> gone, anything else -> unknown (still stored)
        const state = st === 'Available' ? 'available' : st === 'Unavailable' ? 'gone' : 'unknown';
        upsertCode({
          platform: p.platform,
          code: String(row.code).trim().toLowerCase(),
          value: row.value != null ? Number(row.value) : null,
          wager: row.wager != null ? Number(row.wager) : null,
          tag: row.tag || null,
          state,
          dropped_at: row.droppedAt || null,
        });
        if (state === 'available') inserted++;
      }
      stats.inserted += inserted;
      stats.seen = Array.isArray(list) ? list.length : 0;
      stats.polls++;
      stats.lastPoll = new Date().toISOString();
      stats.lastError = null;
    } catch (err) {
      stats.lastError = String(err.message || err);
    }
  }
}

// Keep every enabled account topped up to the daily cap, highest value first.
export function autoQueue() {
  let total = 0;
  for (const a of listAccounts()) {
    if (!a.enabled || !a.auto) continue;
    total += queueForAccount(a.token, a.platform, a.min_value || 0).queued || 0;
  }
  return total;
}

export function startDiscovery(intervalMs = 60000) {
  if (timer) return;
  pollOnce();
  timer = setInterval(pollOnce, intervalMs);
  autoQueue();
  autoQueueTimer = setInterval(autoQueue, 45000);
  sweeper = setInterval(() => {
    const n = expireStaleCodes();
    if (n) stats.expired = (stats.expired || 0) + n;
  }, 60000);
}

export function stopDiscovery() {
  clearInterval(timer);
  clearInterval(autoQueueTimer);
  clearInterval(sweeper);
  timer = null;
  autoQueueTimer = null;
  sweeper = null;
}

export function discoveryStats() {
  return { ...stats, running: !!timer };
}

// Queue every available code above the value floor until the account hits the daily cap.
export function queueForAccount(account, platform, minValue = 0) {
  const remaining = MAX_CLAIMS_PER_DAY - claimedToday(account);
  if (remaining <= 0) return { queued: 0, reason: 'daily cap reached' };
  let queued = 0;
  for (const c of availableCodes(platform, account, remaining)) {
    if (c.value != null && c.value < minValue) continue;
    queueClaim(account, platform, c.id);
    queued++;
  }
  return { queued, remaining: remaining - queued };
}
