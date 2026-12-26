import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAllCooldowns, upsertCooldown, insertLog, claimedToday, dueClaims, setClaimResult, recentClaims, claimStats } from '../db/database.js';
import { startDiscovery, discoveryStats, queueForAccount, MAX_CLAIMS_PER_DAY } from '../lib/discovery.js';

const app = express();
const PORT = Number(process.env.PORT || 3080);
const SYNC_API_KEY = process.env.SYNC_API_KEY || '';
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL || '';

app.use(cors());
app.use(express.json());

// dashboard is static and lives beside the server
const DASH_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dashboard');
app.use(express.static(DASH_DIR));
app.get('/', (_req, res) => res.sendFile(path.join(DASH_DIR, 'index.html')));

function requireSyncKey(req, res, next) {
  if (!SYNC_API_KEY) return next();
  const provided = req.header('X-Sync-Key');
  if (provided !== SYNC_API_KEY) {
    return res.status(401).json({ error: 'Invalid or missing X-Sync-Key header' });
  }
  next();
}

async function postWebhook(title, description, color = 0x10b981) {
  if (!DISCORD_WEBHOOK_URL) return;
  await fetch(DISCORD_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      embeds: [{ title, description, color, timestamp: new Date().toISOString() }],
    }),
  }).catch(() => {});
}

// ---- bonus code lane ----
app.get('/api/codes/status', (_req, res) => {
  res.json({ discovery: discoveryStats(), claims: claimStats(), cap: MAX_CLAIMS_PER_DAY });
});

app.post('/api/codes/queue', requireSyncKey, (req, res) => {
  const { account, platform = 'stake.us', minValue = 0 } = req.body || {};
  if (!account) return res.status(400).json({ error: 'account required' });
  const out = queueForAccount(account, platform, Number(minValue) || 0);
  res.json(out);
});

app.get('/api/codes/due', requireSyncKey, (req, res) => {
  res.json({ jobs: dueClaims(Number(req.query.limit) || 5) });
});

app.post('/api/codes/result', requireSyncKey, (req, res) => {
  const { id, state, detail } = req.body || {};
  const allowed = new Set(['claimed', 'already', 'gone', 'ineligible', 'failed', 'retry']);
  if (!id || !allowed.has(state)) return res.status(400).json({ error: 'id and valid state required' });
  setClaimResult(Number(id), state, detail);
  res.json({ ok: true });
});

app.get('/api/codes/history', requireSyncKey, (req, res) => {
  res.json({ rows: recentClaims(Number(req.query.limit) || 40) });
});

app.get('/api/codes/today', requireSyncKey, (req, res) => {
  const account = req.query.account;
  res.json({ claimedToday: account ? claimedToday(String(account)) : null, cap: MAX_CLAIMS_PER_DAY });
});

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'smokerz-daily-claimer-sync', time: new Date().toISOString() });
});

app.get('/api/cooldowns', requireSyncKey, (_req, res) => {
  res.json({ cooldowns: getAllCooldowns() });
});

app.post('/api/sync-claim', requireSyncKey, async (req, res) => {
  const { site_key, next_claim_at, status, detail, source = 'userscript' } = req.body || {};
  if (!site_key || !next_claim_at || !status) {
    return res.status(400).json({ error: 'site_key, next_claim_at, and status are required' });
  }

  upsertCooldown(site_key, Number(next_claim_at), status, source);
  insertLog(site_key, status, detail || '', source);

  if (status === 'CLAIMED') {
    await postWebhook(`✅ [${source}] ${site_key} Claimed`, detail || 'Synced claim recorded.', 0x10b981);
  } else if (status === 'CAPTCHA' || status === 'NO_AUTH') {
    await postWebhook(`⚠️ [${source}] ${site_key}: ${status}`, detail || 'Attention needed.', 0xf59e0b);
  }

  res.json({ ok: true, cooldowns: getAllCooldowns() });
});

startDiscovery(Number(process.env.DISCOVERY_SEC || 60) * 1000);

app.listen(PORT, () => {
  console.log(`[SYNC-API] Listening on http://0.0.0.0:${PORT}`);
});
