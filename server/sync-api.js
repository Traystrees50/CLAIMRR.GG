import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { getAllCooldowns, upsertCooldown, insertLog } from '../db/database.js';

const app = express();
const PORT = Number(process.env.PORT || 3080);
const SYNC_API_KEY = process.env.SYNC_API_KEY || '';
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL || '';

app.use(cors());
app.use(express.json());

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

app.listen(PORT, () => {
  console.log(`[SYNC-API] Listening on http://0.0.0.0:${PORT}`);
});
