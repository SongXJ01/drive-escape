#!/usr/bin/env node
/**
 * Pre-warm MySQL/file api_cache with popular city geocode + geo boundaries.
 * Usage: node scripts/warm-cache.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initCache, getCacheBackend, closeCache } from '../server/cache.mjs';
import { warmPopularCities } from '../server/warm-cache.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.join(__dirname, '..', '.env');

if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (!(key in process.env)) process.env[key] = value;
  }
}

const backend = await initCache();
console.log(`cache backend: ${getCacheBackend() || backend}`);

try {
  const stats = await warmPopularCities({
    log: (msg) => console.log(`  ${msg}`),
  });

  console.log('warm-cache done:', {
    geocode: stats.geocode,
    geocodeSkipped: stats.geocodeSkipped,
    geo: stats.geo,
    geoSkipped: stats.geoSkipped,
    errors: stats.errors.length,
  });

  if (stats.errors.length) {
    for (const err of stats.errors.slice(0, 10)) {
      console.warn(`  warn: ${err}`);
    }
    if (stats.errors.length > 10) {
      console.warn(`  ... and ${stats.errors.length - 10} more`);
    }
  }
} finally {
  await closeCache();
}
