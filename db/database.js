import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const DB_PATH = process.env.CLAIMER_DB_PATH || path.resolve('./data/claimer.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');

db.exec(`
  CREATE TABLE IF NOT EXISTS cooldowns (
    site_key TEXT PRIMARY KEY,
    next_claim_at INTEGER NOT NULL,
    last_status TEXT,
    source TEXT DEFAULT 'worker',
    updated_at TEXT
  );

  CREATE TABLE IF NOT EXISTS claim_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    site_key TEXT NOT NULL,
    status TEXT NOT NULL,
    detail TEXT,
    source TEXT DEFAULT 'worker',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS auth_tokens (
    site_key TEXT PRIMARY KEY,
    header_name TEXT NOT NULL,
    token_value TEXT NOT NULL,
    updated_at TEXT
  );
`);

const stmtGetAll = db.prepare('SELECT site_key, next_claim_at, last_status, source, updated_at FROM cooldowns');
const stmtUpsertCooldown = db.prepare(`
  INSERT INTO cooldowns (site_key, next_claim_at, last_status, source, updated_at)
  VALUES (@site_key, @next_claim_at, @last_status, @source, @updated_at)
  ON CONFLICT(site_key) DO UPDATE SET
    next_claim_at = excluded.next_claim_at,
    last_status = excluded.last_status,
    source = excluded.source,
    updated_at = excluded.updated_at
`);
const stmtInsertLog = db.prepare(`
  INSERT INTO claim_logs (site_key, status, detail, source)
  VALUES (@site_key, @status, @detail, @source)
`);
const stmtUpsertToken = db.prepare(`
  INSERT INTO auth_tokens (site_key, header_name, token_value, updated_at)
  VALUES (@site_key, @header_name, @token_value, @updated_at)
  ON CONFLICT(site_key) DO UPDATE SET
    header_name = excluded.header_name,
    token_value = excluded.token_value,
    updated_at = excluded.updated_at
`);
const stmtGetToken = db.prepare('SELECT header_name, token_value, updated_at FROM auth_tokens WHERE site_key = ?');

export function getAllCooldowns() {
  const rows = stmtGetAll.all();
  const map = {};
  for (const r of rows) {
    map[r.site_key] = r;
  }
  return map;
}

export function upsertCooldown(siteKey, nextClaimAt, lastStatus, source = 'worker') {
  stmtUpsertCooldown.run({
    site_key: siteKey,
    next_claim_at: nextClaimAt,
    last_status: lastStatus,
    source,
    updated_at: new Date().toISOString(),
  });
}

export function insertLog(siteKey, status, detail, source = 'worker') {
  stmtInsertLog.run({
    site_key: siteKey,
    status,
    detail,
    source,
  });
}

export function saveAuthToken(siteKey, headerName, tokenValue) {
  stmtUpsertToken.run({
    site_key: siteKey,
    header_name: headerName,
    token_value: tokenValue,
    updated_at: new Date().toISOString(),
  });
}

export function getAuthToken(siteKey) {
  return stmtGetToken.get(siteKey) || null;
}


db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    platform TEXT NOT NULL,
    code TEXT NOT NULL,
    value REAL,
    wager REAL,
    tag TEXT,
    source TEXT,
    state TEXT NOT NULL DEFAULT 'available',
    first_seen TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen TEXT,
    dropped_at INTEGER,
    UNIQUE(platform, code)
  );

  CREATE TABLE IF NOT EXISTS code_claims (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account TEXT NOT NULL,
    platform TEXT NOT NULL,
    code_id INTEGER NOT NULL,
    state TEXT NOT NULL DEFAULT 'queued',
    detail TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT,
    UNIQUE(account, code_id)
  );

  CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    platform TEXT NOT NULL,
    label TEXT,
    token TEXT NOT NULL UNIQUE,
    enabled INTEGER NOT NULL DEFAULT 1,
    auto INTEGER NOT NULL DEFAULT 1,
    min_value REAL NOT NULL DEFAULT 0,
    username TEXT,
    vip_level TEXT,
    vip_progress REAL,
    balance REAL,
    meta TEXT,
    state TEXT NOT NULL DEFAULT 'linked',
    detail TEXT,
    last_seen TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS source_status (
    source_id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT, status TEXT NOT NULL DEFAULT 'unknown',
    last_success TEXT, last_error TEXT, items_seen INTEGER NOT NULL DEFAULT 0,
    codes_found INTEGER NOT NULL DEFAULT 0, media_pending INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS settings (
    k TEXT PRIMARY KEY,
    v TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_codes_state ON codes(platform, state, value);
  CREATE INDEX IF NOT EXISTS idx_claims_state ON code_claims(state, account);
`);

const stmtUpsertCode = db.prepare(`
  INSERT INTO codes (platform, code, value, wager, tag, source, state, last_seen, dropped_at)
  VALUES (@platform, @code, @value, @wager, @tag, @source, @state, CURRENT_TIMESTAMP, @dropped_at)
  ON CONFLICT(platform, code) DO UPDATE SET
    state = excluded.state, last_seen = CURRENT_TIMESTAMP,
    value = COALESCE(excluded.value, codes.value), wager = COALESCE(excluded.wager, codes.wager),
    source = COALESCE(excluded.source, codes.source)
`);
const stmtAvailable = db.prepare(`
  SELECT id, platform, code, value, wager FROM codes
  WHERE platform = ? AND state = 'available'
    AND id NOT IN (SELECT code_id FROM code_claims WHERE account = ? AND state IN ('claimed','already','queued','sending'))
  ORDER BY value DESC, dropped_at DESC LIMIT ?
`);
const stmtListAvailable = db.prepare(`
  SELECT id, platform, code, value, wager, tag, dropped_at, first_seen, last_seen
  FROM codes WHERE state = 'available' AND (? IS NULL OR platform = ?)
  ORDER BY value DESC, dropped_at DESC LIMIT ?
`);
const stmtClaimedToday = db.prepare(`
  SELECT COUNT(*) n FROM code_claims WHERE account = ? AND state = 'claimed' AND date(COALESCE(updated_at, created_at)) = date('now')
`);
const stmtQueue = db.prepare(`
  INSERT INTO code_claims (account, platform, code_id) VALUES (?, ?, ?)
  ON CONFLICT(account, code_id) DO UPDATE SET state = 'queued', updated_at = CURRENT_TIMESTAMP
`);
const stmtDue = db.prepare(`
  SELECT cc.id, cc.attempts, c.code, c.platform, c.value, cc.account FROM code_claims cc JOIN codes c ON c.id = cc.code_id
  WHERE cc.state = 'queued' AND (? IS NULL OR cc.account = ?) ORDER BY c.value DESC LIMIT ?
`);
const stmtResult = db.prepare(`
  UPDATE code_claims SET state = ?, detail = ?, attempts = attempts + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?
`);
const stmtExpireStale = db.prepare(`
  UPDATE codes SET state = 'gone' WHERE state = 'available'
    AND (last_seen IS NULL OR last_seen < datetime('now', '-12 minutes'))
`);
const stmtRecent = db.prepare(`
  SELECT c.code, c.platform, c.value, cc.state, cc.detail, cc.created_at,
         (SELECT COALESCE(label, substr(token,1,8)||'…') FROM accounts a WHERE a.token = cc.account) AS who
  FROM code_claims cc JOIN codes c ON c.id = cc.code_id ORDER BY cc.id DESC LIMIT ?
`);
const stmtStat = db.prepare(`SELECT state, COUNT(*) n FROM code_claims GROUP BY state`);

const stmtAccountUpsert = db.prepare(`
  INSERT INTO accounts (platform, label, token, last_seen)
  VALUES (@platform, @label, @token, CURRENT_TIMESTAMP)
  ON CONFLICT(token) DO UPDATE SET platform = excluded.platform,
    label = COALESCE(excluded.label, accounts.label), last_seen = CURRENT_TIMESTAMP, state = 'linked'
`);
const stmtAccounts = db.prepare(`SELECT * FROM accounts ORDER BY id`);
const stmtAccountByToken = db.prepare(`SELECT * FROM accounts WHERE token = ?`);
const stmtAccountSet = db.prepare(`UPDATE accounts SET enabled = ?, auto = ?, min_value = ? WHERE id = ?`);
const stmtAccountDel = db.prepare(`DELETE FROM accounts WHERE id = ?`);
const stmtAccountState = db.prepare(`UPDATE accounts SET state = ?, detail = ?, last_seen = CURRENT_TIMESTAMP WHERE id = ?`);
const stmtSettingGet = db.prepare(`SELECT k, v FROM settings`);
const stmtSettingSet = db.prepare(`INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`);
const stmtClaimsFor = db.prepare(`SELECT state, COUNT(*) n FROM code_claims WHERE account = ? AND date(COALESCE(updated_at, created_at)) = date('now') GROUP BY state`);

const stmtSessionNew = db.prepare(`INSERT INTO sessions (id) VALUES (?)`);
const stmtSessionGet = db.prepare(`SELECT id FROM sessions WHERE id = ?`);
const stmtSessionDrop = db.prepare(`DELETE FROM sessions WHERE id = ?`);
const stmtMeta = db.prepare(`UPDATE accounts SET username = ?, vip_level = ?, vip_progress = ?, balance = ?, meta = ?, last_seen = CURRENT_TIMESTAMP, state = 'live' WHERE token = ?`);

export function newSession(id) { stmtSessionNew.run(id); }
export function hasSession(id) { return !!stmtSessionGet.get(id); }
export function dropSession(id) { stmtSessionDrop.run(id); }
export function saveMeta(token, m) { stmtMeta.run(m.username || null, m.vipLevel != null ? String(m.vipLevel) : null, m.progress ?? null, m.balance ?? null, JSON.stringify(m.detail || {}), token); }

export function getSettings() { return Object.fromEntries(stmtSettingGet.all().map(r => [r.k, r.v])); }
export function setSettings(obj) { for (const [k, v] of Object.entries(obj)) stmtSettingSet.run(k, String(v)); }

export function upsertAccount(platform, label, token) { stmtAccountUpsert.run({ platform, label: label || null, token }); return stmtAccountByToken.get(token); }
export function listAccounts() { return stmtAccounts.all(); }
export function accountByToken(token) { return stmtAccountByToken.get(token) || null; }
export function setAccount(id, enabled, auto, minValue) { stmtAccountSet.run(enabled ? 1 : 0, auto ? 1 : 0, Number(minValue) || 0, id); }
export function removeAccount(id) { stmtAccountDel.run(id); }
export function setAccountState(id, state, detail) { stmtAccountState.run(state, detail || null, id); }
export function todayFor(account) { return Object.fromEntries(stmtClaimsFor.all(account).map(r => [r.state, r.n])); }

const stmtSourceStatus = db.prepare(`
  INSERT INTO source_status (source_id,name,url,status,last_success,last_error,items_seen,codes_found,media_pending,updated_at)
  VALUES (@source_id,@name,@url,@status,@last_success,@last_error,@items_seen,@codes_found,@media_pending,CURRENT_TIMESTAMP)
  ON CONFLICT(source_id) DO UPDATE SET name=excluded.name,url=excluded.url,status=excluded.status,
    last_success=COALESCE(excluded.last_success,source_status.last_success),last_error=excluded.last_error,
    items_seen=excluded.items_seen,codes_found=excluded.codes_found,media_pending=excluded.media_pending,
    updated_at=CURRENT_TIMESTAMP
`);
export function upsertSourceStatus(r) {
  stmtSourceStatus.run({source_id:r.source_id,name:r.name,url:r.url||null,status:r.status||'unknown',
    last_success:r.last_success||null,last_error:r.last_error||null,items_seen:r.items_seen||0,
    codes_found:r.codes_found||0,media_pending:r.media_pending||0});
}
export function listSourceStatuses() { return db.prepare('SELECT * FROM source_status ORDER BY name').all(); }

export function upsertCode(r) {
  stmtUpsertCode.run({ platform: r.platform, code: r.code, value: r.value ?? null, wager: r.wager ?? null, tag: r.tag ?? null, source: r.source ?? 'stakestats', state: r.state || 'available', dropped_at: r.dropped_at ?? null });
}
export function availableCodes(platform, account, limit = 25) { return stmtAvailable.all(platform, account, limit); }
export function listAvailableCodes(platform = null, limit = 50) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 50, 100));
  return stmtListAvailable.all(platform, platform, safeLimit);
}
export function recentAvailableCodes(limit = 25) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 25, 100));
  return db.prepare(`
    SELECT id, platform, code, value, wager, tag, source, first_seen, last_seen
    FROM codes
    WHERE state = 'available'
    ORDER BY last_seen DESC, id DESC
    LIMIT ?
  `).all(safeLimit);
}
export function claimedToday(account) { return stmtClaimedToday.get(account).n; }
export function queueClaim(account, platform, codeId) { stmtQueue.run(account, platform, codeId); }
export function dueClaims(limit = 5, account = null) { return stmtDue.all(account, account, limit); }
export function setClaimResult(id, state, detail) { stmtResult.run(state, detail || null, id); }
export function expireStaleCodes() { return stmtExpireStale.run().changes; }
export function recentClaims(limit = 40) { return stmtRecent.all(limit); }
export function claimStats() { return Object.fromEntries(stmtStat.all().map(r => [r.state, r.n])); }

export default db;
