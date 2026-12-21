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

export default db;
