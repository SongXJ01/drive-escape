// OSRM 代理 + KV 缓存（一个月）
import { cacheGet, cachePut, cachedJsonResponse } from '../_lib/cache.js';

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const coords = url.searchParams.get('coords'); // "lng1,lat1;lng2,lat2;..."
  const sources = url.searchParams.get('sources') || '0';
  const destinations = url.searchParams.get('destinations');

  if (!coords || !destinations) {
    return new Response(JSON.stringify({ error: 'missing coords or destinations' }), { status: 400 });
  }

  const cacheKey = `route:${coords}:${sources}:${destinations}`;
  const cached = await cacheGet(context.env, cacheKey);
  if (cached) return cachedJsonResponse(cached, { hit: true });

  const osrmUrl = `https://router.project-osrm.org/table/v1/driving/${coords}?sources=${sources}&destinations=${destinations}&annotations=duration,distance`;

  try {
    const r = await fetch(osrmUrl);
    const data = await r.json();

    if (data.code !== 'Ok') {
      return new Response(JSON.stringify({ durations: [], distances: [] }), {
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
      });
    }

    const body = JSON.stringify({
      durations: data.durations,
      distances: data.distances
    });

    await cachePut(context.env, cacheKey, body);
    return cachedJsonResponse(body, { hit: false });
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message }), { status: 502 });
  }
}
