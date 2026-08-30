/**
 * API response cache — MySQL (production) or local files (development).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CACHE_DIR = path.join(ROOT, 'data', 'server-cache');
export const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const CACHE_TTL_SECONDS = Math.floor(CACHE_TTL_MS / 1000);

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS api_cache (
  cache_key VARCHAR(512) NOT NULL PRIMARY KEY,
  cache_type VARCHAR(32) NOT NULL,
  body MEDIUMTEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP NOT NULL,
  INDEX idx_type_expires (cache_type, expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

let backend = 'file';
let pool = null;

function useMysql() {
  const mode = (process.env.CACHE_BACKEND || '').toLowerCase();
  if (mode === 'file') return false;
  if (mode === 'mysql') return true;
  return Boolean(process.env.MYSQL_PASSWORD || process.env.MYSQL_USER);
}

function cacheTypeFromKey(key) {
  const idx = key.indexOf(':');
  return idx > 0 ? key.slice(0, idx) : 'other';
}

function fileCachePath(key) {
  const hash = createHash('sha256').update(key).digest('hex');
  return path.join(CACHE_DIR, `${hash}.json`);
}

function fileCacheGet(key) {
  try {
    const p = fileCachePath(key);
    if (!fs.existsSync(p)) return null;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (!raw || typeof raw.body !== 'string') return null;
    if (Date.now() - (raw.ts || 0) > CACHE_TTL_MS) {
      fs.unlinkSync(p);
      return null;
    }
    return raw.body;
  } catch {
    return null;
  }
}

function fileCachePut(key, body) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    const value = typeof body === 'string' ? body : JSON.stringify(body);
    fs.writeFileSync(fileCachePath(key), JSON.stringify({ ts: Date.now(), body: value }));
  } catch {
    // ignore cache failures
  }
}

async function mysqlCacheGet(key) {
  if (!pool) return null;
  try {
    const [rows] = await pool.query(
      'SELECT body FROM api_cache WHERE cache_key = ? AND expires_at > NOW() LIMIT 1',
      [key],
    );
    if (!rows.length) return null;
    return rows[0].body;
  } catch {
    return null;
  }
}

async function mysqlCachePut(key, body) {
  if (!pool) return;
  try {
    const value = typeof body === 'string' ? body : JSON.stringify(body);
    const cacheType = cacheTypeFromKey(key);
    await pool.query(
      `INSERT INTO api_cache (cache_key, cache_type, body, expires_at)
       VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL ? SECOND))
       ON DUPLICATE KEY UPDATE
         cache_type = VALUES(cache_type),
         body = VALUES(body),
         expires_at = VALUES(expires_at)`,
      [key, cacheType, value, CACHE_TTL_SECONDS],
    );
  } catch {
    // ignore cache failures
  }
}

export async function initCache() {
  if (!useMysql()) {
    backend = 'file';
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    return backend;
  }

  const mysql = await import('mysql2/promise');
  pool = mysql.createPool({
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'drive_escape',
    password: process.env.MYSQL_PASSWORD || '',
    database: process.env.MYSQL_DATABASE || 'drive_escape',
    waitForConnections: true,
    connectionLimit: 5,
  });
  await pool.query(SCHEMA_SQL);
  try {
    await pool.query('DELETE FROM api_cache WHERE expires_at <= NOW()');
  } catch {
    // ignore cleanup failures
  }
  backend = 'mysql';
  return backend;
}

export function getCacheBackend() {
  return backend;
}

export async function cacheGet(key) {
  if (backend === 'mysql') return mysqlCacheGet(key);
  return fileCacheGet(key);
}

export async function cachePut(key, body) {
  if (backend === 'mysql') return mysqlCachePut(key, body);
  return fileCachePut(key, body);
}

/** Release MySQL pool so one-shot scripts (e.g. warm-cache) can exit. */
export async function closeCache() {
  if (pool) {
    const p = pool;
    pool = null;
    await p.end();
  }
}
