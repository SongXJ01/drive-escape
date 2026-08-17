// Cloudflare KV 查询结果缓存（一个月）
export const CACHE_TTL_SECONDS = 30 * 24 * 60 * 60; // 2592000
export const CACHE_CONTROL = `public, max-age=${CACHE_TTL_SECONDS}`;

const CORS = { 'Access-Control-Allow-Origin': '*' };

export async function cacheGet(env, key) {
  const kv = env?.DRIVE_ESCAPE_CACHE;
  if (!kv) return null;
  try {
    return await kv.get(key);
  } catch {
    return null;
  }
}

export async function cachePut(env, key, body) {
  const kv = env?.DRIVE_ESCAPE_CACHE;
  if (!kv) return;
  try {
    const value = typeof body === 'string' ? body : JSON.stringify(body);
    await kv.put(key, value, { expirationTtl: CACHE_TTL_SECONDS });
  } catch {
    // 缓存失败不影响主流程
  }
}

export function cachedJsonResponse(body, { hit = false, extraHeaders = {} } = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': CACHE_CONTROL,
      'X-Cache': hit ? 'HIT' : 'MISS',
      ...CORS,
      ...extraHeaders
    }
  });
}
