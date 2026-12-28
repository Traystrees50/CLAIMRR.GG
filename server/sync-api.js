import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAllCooldowns, upsertCooldown, insertLog, claimedToday, dueClaims, setClaimResult, recentClaims, claimStats, listAvailableCodes } from '../db/database.js';
import { startDiscovery, discoveryStats, queueForAccount, MAX_CLAIMS_PER_DAY } from '../lib/source-collector.js';
import crypto from 'node:crypto';
import cookieParser from 'cookie-parser';
import { getSettings, setSettings, newSession, hasSession, dropSession, saveMeta, upsertAccount, listAccounts, accountByToken, setAccount, removeAccount, setAccountState, todayFor } from '../db/database.js';

const app = express();
const PORT = Number(process.env.PORT || 3080);
const HOST = process.env.HOST || '127.0.0.1';
const SYNC_API_KEY = process.env.SYNC_API_KEY || '';
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL || '';

const isLoopbackHost = ['127.0.0.1', '::1', 'localhost'].includes(HOST);
if (!isLoopbackHost && !SYNC_API_KEY) {
  throw new Error('SYNC_API_KEY is required when HOST is not loopback. Set a strong key before exposing the sync API.');
}

app.use(cors());
app.use(express.json());
app.use(cookieParser());

const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const COOKIE = 'lk_sess';

function authState() {
  const s = getSettings();
  return { configured: !!(s.user && s.pinHash), user: s.user || null };
}

app.get('/api/auth/status', (req, res) => {
  const st = authState();
  const ip = (req.ip || '').replace('::ffff:', '');
  const local = ip === '127.0.0.1' || ip === '::1';
  const ok = st.configured && (hasSession(req.cookies[COOKIE]) || local);
  res.json({ ...st, signedIn: ok, user: ok ? st.user : null });
});

app.post('/api/auth/setup', (req, res) => {
  const ip = (req.ip || '').replace('::ffff:', '');
  const local = ip === '127.0.0.1' || ip === '::1';
  if (!local && (!SYNC_API_KEY || req.header('X-Sync-Key') !== SYNC_API_KEY)) {
    return res.status(401).json({ error: 'sync key required for first-time remote setup' });
  }
  const st = authState();
  const { user, pin } = req.body || {};
  if (st.configured) return res.status(409).json({ error: 'already configured' });
  if (!user || !pin || String(pin).length < 4) return res.status(400).json({ error: 'user and 4+ digit pin required' });
  setSettings({ user: String(user).trim(), pinHash: sha(pin) });
  const id = crypto.randomBytes(24).toString('hex');
  newSession(id);
  res.cookie(COOKIE, id, { httpOnly: true, sameSite: 'lax', maxAge: 30 * 864e5 });
  res.json({ ok: true, user: String(user).trim() });
});

app.post('/api/auth/login', (req, res) => {
  const st = authState();
  if (!st.configured) return res.status(409).json({ error: 'not configured' });
  const { user, pin } = req.body || {};
  if (String(user || '').trim().toLowerCase() !== String(st.user).toLowerCase() || sha(pin) !== getSettings().pinHash) {
    return res.status(401).json({ error: 'wrong user or pin' });
  }
  const id = crypto.randomBytes(24).toString('hex');
  newSession(id);
  res.cookie(COOKIE, id, { httpOnly: true, sameSite: 'lax', maxAge: 30 * 864e5 });
  res.json({ ok: true, user: st.user });
});

app.post('/api/auth/logout', (req, res) => {
  const id = req.cookies[COOKIE];
  if (id) dropSession(id);
  res.clearCookie(COOKIE);
  res.json({ ok: true });
});

app.post('/api/auth/pin', (req, res) => {
  if (!authState().configured) return res.status(409).json({ error: 'not configured' });
  if (!hasSession(req.cookies[COOKIE])) return res.status(401).json({ error: 'sign in required' });
  const { pin } = req.body || {};
  if (!pin || String(pin).length < 4) return res.status(400).json({ error: '4+ digits' });
  setSettings({ pinHash: sha(pin) });
  res.json({ ok: true });
});

// dashboard is static and lives beside the server
const DASH_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dashboard');
app.use(express.static(DASH_DIR));
app.get('/', (_req, res) => res.sendFile(path.join(DASH_DIR, 'index.html')));

function requireSyncKey(req, res, next) {
  if (!SYNC_API_KEY) return next();
  // The API binds to loopback by default; public binds require a configured key at startup.
  const ip = (req.ip || '').replace('::ffff:', '');
  if (ip === '127.0.0.1' || ip === '::1') return next();
  // A signed-in dashboard session is also trusted; non-browser clients still need the sync key.
  if (hasSession(req.cookies[COOKIE])) return next();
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
// panel auth: localhost is trusted, remote callers need a session
app.use('/api', (req, res, next) => {
  const st = authState();
  if (!st.configured) return next();
  const ip = (req.ip || '').replace('::ffff:', '');
  if (ip === '127.0.0.1' || ip === '::1') return next();
  if (hasSession(req.cookies[COOKIE])) return next();
  if (req.header('x-sync-key') && req.header('x-sync-key') === SYNC_API_KEY) return next();
  res.status(401).json({ error: 'sign in required' });
});

// ---- accounts: the relay links itself by posting its token once ----
app.post('/api/accounts/connect', requireSyncKey, (req, res) => {
  const { platform = 'stake.us', label = null, token } = req.body || {};
  if (!token) return res.status(400).json({ error: 'token required' });
  const row = upsertAccount(platform, label, token);
  res.json({ id: row.id, platform: row.platform, label: row.label, enabled: !!row.enabled, auto: !!row.auto, minValue: row.min_value });
});

app.get('/api/accounts', requireSyncKey, (_req, res) => {
  res.json({
    accounts: listAccounts().map((a) => ({
      id: a.id, platform: a.platform, label: a.label, enabled: !!a.enabled, auto: !!a.auto,
      minValue: a.min_value, state: a.state, detail: a.detail, lastSeen: a.last_seen,
      username: a.username, vipLevel: a.vip_level, vipProgress: a.vip_progress, balance: a.balance,
      meta: a.meta ? JSON.parse(a.meta) : null,
      today: todayFor(a.token),
    })),
  });
});

app.patch('/api/accounts/:id', requireSyncKey, (req, res) => {
  const a = listAccounts().find((x) => String(x.id) === req.params.id);
  if (!a) return res.status(404).json({ error: 'no such account' });
  const { enabled, auto, minValue } = req.body || {};
  setAccount(a.id, enabled ?? !!a.enabled, auto ?? !!a.auto, minValue ?? a.min_value);
  res.json({ ok: true });
});

app.delete('/api/accounts/:id', requireSyncKey, (req, res) => {
  removeAccount(Number(req.params.id));
  res.json({ ok: true });
});

app.get('/api/settings', requireSyncKey, (_req, res) => {
  res.json(Object.assign({ vipReload: true, dailyBonus: true, autoVault: false, minValue: 0 }, getSettings()));
});

app.patch('/api/settings', requireSyncKey, (req, res) => {
  const allowed = ['vipReload', 'dailyBonus', 'autoVault', 'minValue'];
  const patch = {};
  for (const k of allowed) if (k in (req.body || {})) patch[k] = req.body[k];
  setSettings(patch);
  res.json({ ok: true });
});

app.post('/api/accounts/state', requireSyncKey, (req, res) => {
  const { token, state, detail } = req.body || {};
  if (!token || !state) return res.status(400).json({ error: 'token and state required' });
  const acc = accountByToken(String(token));
  if (!acc) return res.status(404).json({ error: 'unknown account' });
  setAccountState(acc.id, state, detail);
  res.json({ ok: true });
});

app.post('/api/accounts/meta', requireSyncKey, (req, res) => {
  const { token, username, vipLevel, progress, balance, detail } = req.body || {};
  if (!token) return res.status(400).json({ error: 'token required' });
  saveMeta(String(token), { username, vipLevel, progress, balance, detail: detail && typeof detail === 'object' ? detail : {} });
  res.json({ ok: true });
});

app.get('/api/actions', requireSyncKey, (req, res) => {
  const st = getSettings();
  const on = (k, dflt) => (st[k] === undefined ? dflt : st[k] === 'true' || st[k] === true);
  res.json({ vipReload: on('vipReload', true), dailyBonus: on('dailyBonus', true), autoVault: on('autoVault', false) });
});

// give the userscript a clean install URL
app.get('/sc-code-claimer.user.js', (_req, res) => {
  res.type('text/javascript').sendFile(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sc-code-claimer.user.js'));
});

// No-relay mode: expose discovered codes for manual redemption in Stake's own Offers page.
app.get('/api/codes/available', requireSyncKey, (req, res) => {
  const requestedPlatform = req.query.platform ? String(req.query.platform).toLowerCase() : null;
  const allowedPlatforms = new Set(['stake.us', 'stake.com']);
  if (requestedPlatform && !allowedPlatforms.has(requestedPlatform)) {
    return res.status(400).json({ error: 'platform must be stake.us or stake.com' });
  }
  const limit = Math.max(1, Math.min(Number(req.query.limit) || 50, 100));
  res.json({
    mode: 'manual-no-relay',
    claimMethod: 'Open Stake, visit Offers, and enter the code there. No automated claim is performed by this endpoint.',
    codes: listAvailableCodes(requestedPlatform, limit),
  });
});

app.get('/api/codes/sources', requireSyncKey, (_req, res) => {\n  res.json({ sources: discoveryStats().sources || [] });\n});\n\napp.get('/api/codes/status', (_req, res) => {
  res.json({ discovery: discoveryStats(), claims: claimStats(), cap: MAX_CLAIMS_PER_DAY });
});

app.post('/api/codes/queue', requireSyncKey, (req, res) => {
  const { account, platform = 'stake.us', minValue = 0 } = req.body || {};
  if (!account) return res.status(400).json({ error: 'account required' });
  const out = queueForAccount(account, platform, Number(minValue) || 0);
  res.json(out);
});

app.get('/api/codes/due', requireSyncKey, (req, res) => {
  const token = req.query.token;
  const requestedLimit = Math.max(1, Math.min(Number(req.query.limit) || 2, MAX_CLAIMS_PER_DAY));
  if (token) {
    const accountToken = String(token);
    const acc = accountByToken(accountToken);
    if (!acc) return res.status(404).json({ error: 'account not linked', jobs: [] });
    if (!acc.enabled) return res.json({ jobs: [], disabled: true });
    setAccountState(acc.id, 'linked', null);
    const remaining = Math.max(0, MAX_CLAIMS_PER_DAY - claimedToday(accountToken));
    if (remaining === 0) return res.json({ jobs: [], dailyCapReached: true, remaining: 0, cap: MAX_CLAIMS_PER_DAY });
    const jobs = dueClaims(Math.min(requestedLimit, remaining), accountToken);
    return res.json({ jobs, dailyCapReached: false, remaining: Math.max(0, remaining - jobs.length), cap: MAX_CLAIMS_PER_DAY });
  }
  res.json({ jobs: dueClaims(requestedLimit, null) });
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

// queue is capped per account inside queueForAccount; auto top-up runs on a timer
startDiscovery(Number(process.env.DISCOVERY_SEC || 60) * 1000);

app.listen(PORT, HOST, () => {
  console.log(`[SYNC-API] Listening on http://${HOST}:${PORT}`);
});
