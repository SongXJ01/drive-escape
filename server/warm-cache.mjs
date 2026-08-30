/**
 * Pre-warm api_cache with popular city geocode + nearby China geo boundaries.
 */
import { cacheGet, cachePut } from './cache.mjs';

const NEAR_PROVINCE_KM = 650;
const CITY_DETAIL_MAX_KM = 460;
const GEO_DELAY_MS = 80;
const USE_AMAP = process.env.USE_AMAP === 'true';
const AMAP_KEY = process.env.AMAP_KEY || '';

/** @type {{ name: string, slug?: string, lng: number, lat: number, china?: boolean }[]} */
export const POPULAR_CITIES = [
  { name: '温州', slug: 'wenzhou', lng: 120.70, lat: 27.99, china: true },
  { name: '杭州', slug: 'hangzhou', lng: 120.15, lat: 30.28, china: true },
  { name: '上海', slug: 'shanghai', lng: 121.47, lat: 31.23, china: true },
  { name: '南京', slug: 'nanjing', lng: 118.80, lat: 32.06, china: true },
  { name: '宁波', slug: 'ningbo', lng: 121.55, lat: 29.87, china: true },
  { name: '苏州', slug: 'suzhou', lng: 120.62, lat: 31.32, china: true },
  { name: '合肥', slug: 'hefei', lng: 117.28, lat: 31.86, china: true },
  { name: '北京', slug: 'beijing', lng: 116.40, lat: 39.91, china: true },
  { name: '成都', slug: 'chengdu', lng: 104.07, lat: 30.67, china: true },
  { name: '西安', slug: 'xian', lng: 108.94, lat: 34.34, china: true },
  { name: 'London', slug: 'london', lng: -0.1276, lat: 51.5074 },
  { name: 'Paris', slug: 'paris', lng: 2.3522, lat: 48.8566 },
  { name: 'Tokyo', slug: 'tokyo', lng: 139.6917, lat: 35.6895 },
  { name: 'Shanghai', slug: 'shanghai-en', lng: 121.47, lat: 31.23, china: true },
  { name: 'Sydney', slug: 'sydney', lng: 151.2093, lat: -33.8688 },
];

const PROVINCES = [
  { code: 110000, center: [116.41, 39.92] },
  { code: 120000, center: [117.19, 39.13] },
  { code: 130000, center: [114.50, 38.04] },
  { code: 140000, center: [112.57, 37.87] },
  { code: 150000, center: [111.77, 40.82] },
  { code: 210000, center: [123.43, 41.80] },
  { code: 220000, center: [125.33, 43.90] },
  { code: 230000, center: [126.64, 45.76] },
  { code: 310000, center: [121.47, 31.23] },
  { code: 320000, center: [118.76, 32.07] },
  { code: 330000, center: [120.15, 30.26] },
  { code: 340000, center: [117.28, 31.86] },
  { code: 350000, center: [119.30, 26.08] },
  { code: 360000, center: [115.89, 28.68] },
  { code: 370000, center: [117.00, 36.67] },
  { code: 410000, center: [113.66, 34.76] },
  { code: 420000, center: [114.31, 30.52] },
  { code: 430000, center: [112.98, 28.11] },
  { code: 440000, center: [113.26, 23.13] },
  { code: 450000, center: [108.37, 22.82] },
  { code: 460000, center: [110.35, 20.02] },
  { code: 500000, center: [106.55, 29.56] },
  { code: 510000, center: [104.07, 30.67] },
  { code: 520000, center: [106.71, 26.57] },
  { code: 530000, center: [102.71, 25.05] },
  { code: 540000, center: [91.13, 29.66] },
  { code: 610000, center: [108.95, 34.27] },
  { code: 620000, center: [103.82, 36.06] },
  { code: 630000, center: [101.78, 36.62] },
  { code: 640000, center: [106.27, 38.47] },
  { code: 650000, center: [87.62, 43.79] },
];

const DIRECT_MUNICIPALITIES = new Set([110000, 120000, 310000, 500000]);

function cityLabel(city) {
  return city.slug || city.name;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function haversine(lng1, lat1, lng2, lat2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function cityFeatureCenter(feature) {
  return feature?.properties?.centroid || feature?.properties?.center || null;
}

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
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`nominatim ${r.status}`);
  return nominatimToResults(await r.json());
}

async function fetchPhoton(q, limit, lang) {
  const langParam = lang === 'en' ? '&lang=en' : '';
  const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=${limit}${langParam}`;
  const r = await fetch(photonUrl, {
    headers: { 'User-Agent': 'DriveEscape/1.0 (contact@drive-escape.com)' },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`photon ${r.status}`);
  return photonToResults(await r.json());
}

async function fetchAmapGeocode(q, limit) {
  const amapUrl = `https://restapi.amap.com/v3/place/text?keywords=${encodeURIComponent(q)}&city=&citylimit=false&output=json&offset=${limit}&key=${AMAP_KEY}`;
  const r = await fetch(amapUrl, { signal: AbortSignal.timeout(8000) });
  const data = await r.json();
  if (data.status !== '1' || !data.pois?.length) return [];
  return data.pois.map((poi) => {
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
}

async function warmSearch(name, limit, lang, stats) {
  const cacheKey = `search:${lang}:${limit}:${name}`;
  if (await cacheGet(cacheKey)) {
    stats.geocodeSkipped++;
    return;
  }
  const acceptLang = lang === 'en' ? 'en' : 'zh';
  let results;
  try {
    results = await fetchNominatim(name, limit, acceptLang);
  } catch {
    results = await fetchPhoton(name, limit, acceptLang);
  }
  await cachePut(cacheKey, JSON.stringify(results));
  stats.geocode++;
}

async function warmAmapGeocode(name, limit, stats) {
  const cacheKey = `amap-geocode:${limit}:${name}`;
  if (await cacheGet(cacheKey)) {
    stats.geocodeSkipped++;
    return;
  }
  const results = await fetchAmapGeocode(name, limit);
  await cachePut(cacheKey, JSON.stringify(results));
  stats.geocode++;
}

async function warmGeo(code, stats) {
  const cacheKey = `geo:${code}`;
  if (await cacheGet(cacheKey)) {
    stats.geoSkipped++;
    return null;
  }
  const target = `https://geo.datav.aliyun.com/areas_v3/bound/${code}_full.json`;
  const r = await fetch(target, {
    headers: { Referer: 'https://datav.aliyun.com/', 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) {
    if (r.status === 404) {
      const empty = JSON.stringify({ type: 'FeatureCollection', features: [] });
      await cachePut(cacheKey, empty);
      stats.geo++;
      return empty;
    }
    throw new Error(`geo ${code}: ${r.status}`);
  }
  const data = await r.text();
  await cachePut(cacheKey, data);
  stats.geo++;
  return data;
}

function nearProvinces(lng, lat) {
  return PROVINCES
    .map((prov) => ({
      ...prov,
      dist: haversine(lng, lat, prov.center[0], prov.center[1]),
    }))
    .filter((prov) => prov.dist < NEAR_PROVINCE_KM)
    .sort((a, b) => a.dist - b.dist);
}

async function warmGeoForOrigin(lng, lat, stats, warmedCodes) {
  for (const prov of nearProvinces(lng, lat)) {
    const provCode = prov.code;
    let provBody = null;
    if (!warmedCodes.has(provCode)) {
      warmedCodes.add(provCode);
      try {
        provBody = await warmGeo(provCode, stats);
        await sleep(GEO_DELAY_MS);
      } catch (e) {
        stats.errors.push(`geo:${provCode} ${e.message}`);
        continue;
      }
    } else {
      provBody = await cacheGet(`geo:${provCode}`);
    }
    if (!provBody) continue;

    let json;
    try {
      json = JSON.parse(provBody);
    } catch {
      continue;
    }
    if (DIRECT_MUNICIPALITIES.has(provCode)) continue;

    const features = json.features || [];
    const cities = features.filter((f) => Number(f?.properties?.adcode) !== provCode);
    for (const city of cities) {
      const center = cityFeatureCenter(city);
      if (!center) continue;
      if (haversine(lng, lat, center[0], center[1]) > CITY_DETAIL_MAX_KM) continue;
      const cityCode = Number(city?.properties?.adcode);
      if (!cityCode || warmedCodes.has(cityCode)) continue;
      warmedCodes.add(cityCode);
      try {
        await warmGeo(cityCode, stats);
        await sleep(GEO_DELAY_MS);
      } catch (e) {
        stats.errors.push(`geo:${cityCode} ${e.message}`);
      }
    }
  }
}

/**
 * @param {{ log?: (msg: string) => void, cities?: typeof POPULAR_CITIES }} [options]
 */
export async function warmPopularCities(options = {}) {
  const log = options.log || (() => {});
  const cities = options.cities || POPULAR_CITIES;
  const stats = { geocode: 0, geocodeSkipped: 0, geo: 0, geoSkipped: 0, errors: [] };
  const warmedGeoCodes = new Set();
  const geocodeTargets = new Set();

  for (const city of cities) {
    geocodeTargets.add(city.name);
    if (city.china) {
      for (const limit of [1, 5]) {
        if (USE_AMAP && AMAP_KEY) {
          try {
            await warmAmapGeocode(city.name, limit, stats);
          } catch (e) {
            stats.errors.push(`amap-geocode:${cityLabel(city)} ${e.message}`);
          }
        }
        for (const lang of ['zh-CN', 'zh']) {
          try {
            await warmSearch(city.name, limit, lang, stats);
          } catch (e) {
            stats.errors.push(`search:${lang}:${cityLabel(city)} ${e.message}`);
          }
        }
      }
    } else {
      for (const limit of [1, 5]) {
        try {
          await warmSearch(city.name, limit, 'en', stats);
        } catch (e) {
          stats.errors.push(`search:en:${cityLabel(city)} ${e.message}`);
        }
      }
    }
  }

  log(`geocode warm: ${stats.geocode} new, ${stats.geocodeSkipped} cached`);

  const chinaOrigins = cities.filter((c) => c.china);
  const seenOrigins = new Set();
  for (const city of chinaOrigins) {
    const key = `${city.lng},${city.lat}`;
    if (seenOrigins.has(key)) continue;
    seenOrigins.add(key);
    log(`geo warm for ${cityLabel(city)} (${city.lng}, ${city.lat})`);
    await warmGeoForOrigin(city.lng, city.lat, stats, warmedGeoCodes);
  }

  log(`geo warm: ${stats.geo} new, ${stats.geoSkipped} cached, ${warmedGeoCodes.size} codes total`);
  if (stats.errors.length) {
    log(`warm warnings: ${stats.errors.length}`);
  }
  return stats;
}
