// DataV 区划代理 + KV 缓存（一个月）
import { cacheGet, cachePut, cachedJsonResponse } from '../_lib/cache.js';

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const code = url.searchParams.get('code');

  if (!code || !/^\d+$/.test(code)) {
    return new Response(JSON.stringify({ error: 'invalid code' }), { status: 400 });
  }

  const cacheKey = `geo:${code}`;
  const cached = await cacheGet(context.env, cacheKey);
  if (cached) return cachedJsonResponse(cached, { hit: true });

  const target = `https://geo.datav.aliyun.com/areas_v3/bound/${code}_full.json`;

  try {
    const r = await fetch(target, {
      headers: { 'Referer': 'https://datav.aliyun.com/', 'User-Agent': 'Mozilla/5.0' }
    });
    if (!r.ok) throw new Error(`${r.status}`);
    const data = await r.text();

    await cachePut(context.env, cacheKey, data);
    return cachedJsonResponse(data, { hit: false });
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message }), { status: 502 });
  }
}
