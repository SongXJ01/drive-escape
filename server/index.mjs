/**
 * Drive Escape — Node 静态站 + Cloudflare Pages Functions 兼容 API
 * 端口默认 8766，避免与文枢题库 8765 / AI云工具箱 80·443·8081·8082 冲突
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CACHE_DIR = path.join(ROOT, 'data', 'server-cache');
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CACHE_CONTROL = `public, max-age=${Math.floor(CACHE_TTL_MS / 1000)}`;

const PORT = Number(process.env.PORT || 8766);
const HOST = process.env.HOST || '0.0.0.0';
const USE_AMAP = process.env.USE_AMAP === 'true';
const AMAP_KEY = process.env.AMAP_KEY || '';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
};

fs.mkdirSync(CACHE_DIR, { recursive: true });

function cachePath(key) {
  const hash = createHash('sha256').update(key).digest('hex');
  return path.join(CACHE_DIR, `${hash}.json`);
}

function cacheGet(key) {
  try {
    const p = cachePath(key);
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

function cachePut(key, body) {
  try {
    const value = typeof body === 'string' ? body : JSON.stringify(body);
    fs.writeFileSync(cachePath(key), JSON.stringify({ ts: Date.now(), body: value }));
  } catch {
    // ignore cache failures
  }
}

function sendJson(res, status, body, { hit = false, extraHeaders = {}, maxAge } = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'X-Cache': hit ? 'HIT' : 'MISS',
    ...extraHeaders,
  };
  if (maxAge !== undefined) {
    headers['Cache-Control'] = `public, max-age=${maxAge}`;
  } else if (status === 200) {
    headers['Cache-Control'] = CACHE_CONTROL;
  }
  res.writeHead(status, headers);
  res.end(text);
}

function safeJoin(root, reqPath) {
  const decoded = decodeURIComponent(reqPath.split('?')[0]);
  const cleaned = path.normalize(decoded).replace(/^(\.\.[/\\])+/, '');
  const full = path.join(root, cleaned);
  if (!full.startsWith(root)) return null;
  return full;
}

function serveStatic(req, res, urlPath) {
  let rel = urlPath === '/' ? '/index.html' : urlPath;
  const filePath = safeJoin(ROOT, rel);
  if (!filePath) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not Found');
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=86400',
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

// —— GCJ-02 → WGS-84（高德）——
const PI = Math.PI;
const A = 6378245.0;
const EE = 0.00669342162296594;

function transformLat(x, y) {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0;
  ret += (20.0 * Math.sin(y * PI) + 40.0 * Math.sin(y / 3.0 * PI)) * 2.0 / 3.0;
  ret += (160.0 * Math.sin(y / 12.0 * PI) + 320.0 * Math.sin(y * PI / 30.0)) * 2.0 / 3.0;
  return ret;
}

function transformLng(x, y) {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0;
  ret += (20.0 * Math.sin(x * PI) + 40.0 * Math.sin(x / 3.0 * PI)) * 2.0 / 3.0;
  ret += (150.0 * Math.sin(x / 12.0 * PI) + 300.0 * Math.sin(x / 30.0 * PI)) * 2.0 / 3.0;
  return ret;
}

function gcj02ToWgs84(lng, lat) {
  if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) return [lng, lat];
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = lat / 180.0 * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / ((A * (1 - EE)) / (magic * sqrtMagic) * PI);
  dLng = (dLng * 180.0) / (A / sqrtMagic * Math.cos(radLat) * PI);
  return [lng - dLng, lat - dLat];
}

function photonToResults(data) {
  const features = Array.isArray(data?.features) ? data.features : [];
  return features.map((f) => {
    const p = f.properties || {};
    const coords = f.geometry?.coordinates || [0, 0];
    const parts = [p.name, p.city, p.district, p.state, p.country]
      .filter(Boolean)
      .filter((v, i, arr) => arr.indexOf(v) === i);
    return {
      display_name: parts.join(', '),
      lon: String(coords[0]),
      lat: String(coords[1]),
      address: { country_code: String(p.countrycode || '').toLowerCase() },
    };
  });
}

function nominatimToResults(data) {
  return Array.isArray(data)
    ? data.map((item) => ({
        display_name: item.display_name,
        lon: String(item.lon),
        lat: String(item.lat),
        address: item.address || {},
      }))
    : [];
}

async function fetchNominatim(q, limit, acceptLang) {
  const nominatimUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&addressdetails=1&limit=${limit}&accept-language=${acceptLang}`;
  const r = await fetch(nominatimUrl, {
    headers: { 'User-Agent': 'DriveEscape/1.0 (contact@drive-escape.com)' },
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) throw new Error(`nominatim ${r.status}`);
  return nominatimToResults(await r.json());
}

async function fetchPhoton(q, limit, lang) {
  const langParam = lang === 'en' || lang === 'ja' ? '&lang=en' : '';
  const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=${limit}${langParam}`;
  const r = await fetch(photonUrl, {
    headers: { 'User-Agent': 'DriveEscape/1.0 (contact@drive-escape.com)' },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`photon ${r.status}`);
  return photonToResults(await r.json());
}

async function handleApi(req, res, pathname, searchParams) {
  if (pathname === '/api/health') {
    return sendJson(res, 200, {
      status: 'ok',
      service: 'drive-escape',
      port: PORT,
      useAmap: USE_AMAP && !!AMAP_KEY,
    }, { maxAge: 0 });
  }

  if (pathname === '/api/config') {
    return sendJson(res, 200, {
      useAmap: USE_AMAP && !!AMAP_KEY,
    }, { maxAge: 300 });
  }

  if (pathname === '/api/geo') {
    const code = searchParams.get('code');
    if (!code || !/^\d+$/.test(code)) {
      return sendJson(res, 400, { error: 'invalid code' }, { maxAge: 0 });
    }
    const cacheKey = `geo:${code}`;
    const cached = cacheGet(cacheKey);
    if (cached) return sendJson(res, 200, cached, { hit: true });

    const target = `https://geo.datav.aliyun.com/areas_v3/bound/${code}_full.json`;
    try {
      const r = await fetch(target, {
        headers: { Referer: 'https://datav.aliyun.com/', 'User-Agent': 'Mozilla/5.0' },
      });
      if (!r.ok) throw new Error(`${r.status}`);
      const data = await r.text();
      cachePut(cacheKey, data);
      return sendJson(res, 200, data, { hit: false });
    } catch (e) {
      return sendJson(res, 502, { error: e.message }, { maxAge: 0 });
    }
  }

  if (pathname === '/api/routing') {
    const coords = searchParams.get('coords');
    const sources = searchParams.get('sources') || '0';
    const destinations = searchParams.get('destinations');
    if (!coords || !destinations) {
      return sendJson(res, 400, { error: 'missing coords or destinations' }, { maxAge: 0 });
    }
    const cacheKey = `route:${coords}:${sources}:${destinations}`;
    const cached = cacheGet(cacheKey);
    if (cached) return sendJson(res, 200, cached, { hit: true });

    const osrmUrl = `https://router.project-osrm.org/table/v1/driving/${coords}?sources=${sources}&destinations=${destinations}&annotations=duration,distance`;
    try {
      const r = await fetch(osrmUrl, {
        headers: { 'User-Agent': 'DriveEscape/1.0 (local; contact@drive-escape.com)' },
      });
      const text = await r.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        return sendJson(res, 502, { error: 'osrm non-json', status: r.status, body: text.slice(0, 200) }, { maxAge: 0 });
      }
      if (data.code !== 'Ok') {
        return sendJson(res, 200, { durations: [], distances: [] }, { maxAge: 0 });
      }
      const body = JSON.stringify({ durations: data.durations, distances: data.distances });
      cachePut(cacheKey, body);
      return sendJson(res, 200, body, { hit: false });
    } catch (e) {
      return sendJson(res, 502, { error: e.message }, { maxAge: 0 });
    }
  }

  if (pathname === '/api/search') {
    const q = searchParams.get('q');
    const limit = searchParams.get('limit') || '5';
    const lang = searchParams.get('lang') || 'zh';
    if (!q) return sendJson(res, 400, { error: 'missing q' }, { maxAge: 0 });

    const cacheKey = `search:${lang}:${limit}:${q}`;
    const cached = cacheGet(cacheKey);
    if (cached) return sendJson(res, 200, cached, { hit: true });

    const acceptLang = lang === 'en' ? 'en' : lang === 'ja' ? 'ja' : 'zh';
    try {
      let results;
      let source = 'nominatim';
      try {
        results = await fetchNominatim(q, limit, acceptLang);
      } catch {
        results = await fetchPhoton(q, limit, acceptLang);
        source = 'photon';
      }
      const body = JSON.stringify(results);
      cachePut(cacheKey, body);
      return sendJson(res, 200, body, { hit: false, extraHeaders: { 'X-Geocode-Source': source } });
    } catch (e) {
      return sendJson(res, 502, { error: e.message }, { maxAge: 0 });
    }
  }

  if (pathname === '/api/amap-driving') {
    const origin = searchParams.get('origin');
    const destinations = searchParams.get('destinations');
    if (!origin || !destinations) {
      return sendJson(res, 400, { error: 'missing origin or destinations' }, { maxAge: 0 });
    }
    if (!AMAP_KEY) {
      return sendJson(res, 500, { error: 'AMAP_KEY not configured' }, { maxAge: 0 });
    }
    const cacheKey = `amap-drive:${origin}:${destinations}`;
    const cached = cacheGet(cacheKey);
    if (cached) return sendJson(res, 200, cached, { hit: true });

    const amapUrl = `https://restapi.amap.com/v3/distance?origins=${encodeURIComponent(destinations)}&destination=${encodeURIComponent(origin)}&type=1&key=${AMAP_KEY}`;
    try {
      const r = await fetch(amapUrl);
      const data = await r.json();
      if (data.status !== '1' || !data.results) {
        return sendJson(res, 200, { durations: [], distances: [] }, { maxAge: 0 });
      }
      const sorted = data.results.slice().sort((a, b) => Number(a.origin_id) - Number(b.origin_id));
      const body = JSON.stringify({
        durations: sorted.map((x) => Number(x.duration)),
        distances: sorted.map((x) => Number(x.distance)),
      });
      cachePut(cacheKey, body);
      return sendJson(res, 200, body, { hit: false });
    } catch (e) {
      return sendJson(res, 502, { error: e.message }, { maxAge: 0 });
    }
  }

  if (pathname === '/api/amap-geocode') {
    const q = searchParams.get('q');
    const limit = searchParams.get('limit') || '5';
    if (!q) return sendJson(res, 400, { error: 'missing q' }, { maxAge: 0 });
    if (!AMAP_KEY) {
      return sendJson(res, 500, { error: 'AMAP_KEY not configured' }, { maxAge: 0 });
    }
    const cacheKey = `amap-geocode:${limit}:${q}`;
    const cached = cacheGet(cacheKey);
    if (cached) return sendJson(res, 200, cached, { hit: true });

    const amapUrl = `https://restapi.amap.com/v3/place/text?keywords=${encodeURIComponent(q)}&city=&citylimit=false&output=json&offset=${limit}&key=${AMAP_KEY}`;
    try {
      const r = await fetch(amapUrl);
      const data = await r.json();
      if (data.status !== '1' || !data.pois || !data.pois.length) {
        return sendJson(res, 200, [], { maxAge: 0 });
      }
      const results = data.pois.map((poi) => {
        const [gLng, gLat] = poi.location.split(',').map(Number);
        const [wLng, wLat] = gcj02ToWgs84(gLng, gLat);
        const parts = [poi.name];
        if (poi.cityname) parts.push(poi.cityname);
        if (poi.pname && poi.pname !== poi.cityname) parts.push(poi.pname);
        let countryCode = 'cn';
        if (poi.pname && /海外|国外/.test(poi.pname)) countryCode = '';
        return {
          display_name: parts.join(', '),
          lon: String(wLng),
          lat: String(wLat),
          address: { country_code: countryCode },
        };
      });
      const body = JSON.stringify(results);
      cachePut(cacheKey, body);
      return sendJson(res, 200, body, { hit: false });
    } catch (e) {
      return sendJson(res, 502, { error: e.message }, { maxAge: 0 });
    }
  }

  return sendJson(res, 404, { error: 'not found' }, { maxAge: 0 });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url.pathname, url.searchParams);
      return;
    }
    serveStatic(req, res, url.pathname);
  } catch (e) {
    if (!res.headersSent) {
      sendJson(res, 500, { error: e.message || 'internal error' }, { maxAge: 0 });
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`drive-escape listening on http://${HOST}:${PORT}`);
});
