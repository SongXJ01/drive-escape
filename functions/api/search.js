// Nominatim 代理 + KV 缓存（一个月）
import { cacheGet, cachePut, cachedJsonResponse } from '../_lib/cache.js';

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const q = url.searchParams.get('q');
  const limit = url.searchParams.get('limit') || '5';
  const lang = url.searchParams.get('lang') || 'zh';

  if (!q) {
    return new Response(JSON.stringify({ error: 'missing q' }), { status: 400 });
  }

  const cacheKey = `search:${lang}:${limit}:${q}`;
  const cached = await cacheGet(context.env, cacheKey);
  if (cached) return cachedJsonResponse(cached, { hit: true });

  const acceptLang = lang === 'en' ? 'en' : 'zh';
  const nominatimUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&addressdetails=1&limit=${limit}&accept-language=${acceptLang}`;

  try {
    const r = await fetch(nominatimUrl, {
      headers: { 'User-Agent': 'DriveEscape/1.0 (contact@drive-escape.com)' }
    });
    const data = await r.json();

    const results = Array.isArray(data) ? data.map(item => ({
      display_name: item.display_name,
      lon: String(item.lon),
      lat: String(item.lat),
      address: item.address || {}
    })) : [];

    const body = JSON.stringify(results);
    await cachePut(context.env, cacheKey, body);
    return cachedJsonResponse(body, { hit: false });
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message }), { status: 502 });
  }
}
