const ALLOWED_ORIGINS = [
  'https://foss.wiki',
  'https://staging.foss.wiki',
  'https://images.foss.wiki',
];

// Browser TTL: browser caches can't be purged, so keep it short.
const BROWSER_CACHE_CONTROL = 'public, max-age=300';

// Edge TTL: purged by MultiPurge on re-upload/delete, so it can be long.
const EDGE_CACHE_CONTROL = 'public, max-age=86400';

// Objects larger than this are streamed straight from R2 and not cached,
// because tee()-ing a huge stream buffers it in memory.
const MAX_CACHEABLE_BYTES = 50 * 1024 * 1024;

const CORS_HEADERS = {
  'Access-Control-Allow-Methods': 'GET, HEAD',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers': 'ETag',
};

const ERROR_HTML = {
  403: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="icon" href="https://images.foss.wiki/Logo.png">
  <title>Error | FOSS Wiki</title>
  <style>
    body { margin: 0; height: 100vh; display: flex; justify-content: center; align-items: center; background-color: #0d0d14; color: #ffffff; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; text-align: center; }
    .container { max-width: 600px; padding: 20px; width: 100%; margin: 0 auto; }
    h1 { font-size: 3rem; font-weight: 800; margin-bottom: 10px; }
    h2 { font-size: 1.75rem; font-weight: 700; margin-bottom: 15px; }
    p { font-size: 1rem; color: #9ca3af; margin-bottom: 30px; line-height: 1.6; }
    a { color: #3b82f6; text-decoration: none; }
    a:hover { text-decoration: underline; }
    a.button { display: inline-block; padding: 12px 28px; background: #ffffff; color: #000000; text-decoration: none; font-weight: 600; border-radius: 999px; box-shadow: 0 4px 12px rgba(0,0,0,0.2); transition: background 0.3s ease; }
    a.button:hover { background: #e5e7eb; }
    .subtext { margin-top: 25px; font-size: 0.9rem; color: #6b7280; }
  </style>
</head>
<body>
  <div class="container">
    <h1>403</h1>
    <h2>Access denied</h2>
    <p>You don't have permission to access this page.</p>
    <p>
      If you think this is a mistake, please email <a href="mailto:admin@foss.wiki">admin@foss.wiki</a>.<br>
      If you have security concerns, please <a href="https://foss.wiki/FW:Security">read here</a>.
    </p>
    <a href="https://foss.wiki" class="button">Visit the Wiki</a>
    <div class="subtext">FOSS Wiki</div>
  </div>
</body>
</html>`,
  404: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="icon" href="https://images.foss.wiki/Logo.png">
  <title>Error | FOSS Wiki</title>
  <style>
    body { margin: 0; height: 100vh; display: flex; justify-content: center; align-items: center; background-color: #0d0d14; color: #ffffff; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; text-align: center; }
    .container { max-width: 600px; padding: 20px; width: 100%; margin: 0 auto; }
    h1 { font-size: 3rem; font-weight: 800; margin-bottom: 10px; }
    h2 { font-size: 1.75rem; font-weight: 700; margin-bottom: 15px; }
    p { font-size: 1rem; color: #9ca3af; margin-bottom: 30px; line-height: 1.6; }
    a { color: #3b82f6; text-decoration: none; }
    a:hover { text-decoration: underline; }
    a.button { display: inline-block; padding: 12px 28px; background: #ffffff; color: #000000; text-decoration: none; font-weight: 600; border-radius: 999px; box-shadow: 0 4px 12px rgba(0,0,0,0.2); transition: background 0.3s ease; }
    a.button:hover { background: #e5e7eb; }
    .subtext { margin-top: 25px; font-size: 0.9rem; color: #6b7280; }
  </style>
</head>
<body>
  <div class="container">
    <h1>404</h1>
    <h2>Oops! Page not found</h2>
    <p>The page you're looking for doesn't exist or has been moved.</p>
    <p>
      If you think this is a mistake, please email <a href="mailto:admin@foss.wiki">admin@foss.wiki</a>.<br>
      If you have security concerns, please <a href="https://foss.wiki/FW:Security">read here</a>.
    </p>
    <a href="https://foss.wiki" class="button">Visit the Wiki</a>
    <div class="subtext">FOSS Wiki</div>
  </div>
</body>
</html>`,
};

function corsHeaders(origin) {
  if (!ALLOWED_ORIGINS.includes(origin)) return { Vary: 'Origin' };
  return { ...CORS_HEADERS, 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
}

function applyCors(headers, origin) {
  for (const [k, v] of Object.entries(corsHeaders(origin))) headers.set(k, v);
}

function errorPage(status) {
  return new Response(ERROR_HTML[status], {
    status,
    headers: { 'Content-Type': 'text/html; charset=UTF-8', 'Cache-Control': 'public, max-age=300' },
  });
}

// temp/ and deleted/ are never served
function isRestricted(key) {
  let decoded = key;
  try { decoded = decodeURIComponent(key); } catch { }
  return [key, decoded].some((k) => {
    const lower = k.toLowerCase();
    return lower.startsWith('temp/') || lower.startsWith('deleted/');
  });
}

// HEAD responses
function objectHeaders(object, origin) {
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('ETag', object.httpEtag);
  headers.set('Cache-Control', BROWSER_CACHE_CONTROL);
  applyCors(headers, origin);
  return headers;
}

function storedHeaders(object) {
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('ETag', object.httpEtag);
  headers.set('Content-Length', String(object.size));
  headers.set('Cache-Control', EDGE_CACHE_CONTROL);
  return headers;
}

function etagMatches(ifNoneMatch, etag) {
  if (!ifNoneMatch || !etag) return false;
  if (ifNoneMatch.trim() === '*') return true;
  const norm = (s) => s.trim().replace(/^W\//, '');
  return ifNoneMatch.split(',').some((t) => norm(t) === norm(etag));
}

function notModified(headers) {
  headers.delete('Content-Length');
  return new Response(null, { status: 304, headers });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const key = url.pathname.slice(1);
    const origin = request.headers.get('Origin') ?? '';
    const method = request.method;

    // Preflight
    if (method === 'OPTIONS') {
      if (!ALLOWED_ORIGINS.includes(origin)) return new Response(null, { status: 403 });
      return new Response(null, {
        status: 204,
        headers: { ...corsHeaders(origin), 'Access-Control-Max-Age': '3600' },
      });
    }

    if (isRestricted(key)) return errorPage(403);

    // Clankers are fine to access, Cloudflare will block AI scrapers and absorb traffic
    if (key === 'robots.txt') {
      return new Response('User-agent: *\nAllow: /', {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=UTF-8',
          'Cache-Control': 'public, max-age=86400',
          ...corsHeaders(origin),
        },
      });
    }

    if (method !== 'GET' && method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD, OPTIONS' } });
    }

    if (!key) return errorPage(404);

    if (method === 'HEAD') {
      const object = await env.FOSSWIKI_BUCKET.head(key);
      if (!object) return errorPage(404);
      const headers = objectHeaders(object, origin);
      headers.set('Content-Length', String(object.size));
      return new Response(null, { headers });
    }

    const ifNoneMatch = request.headers.get('If-None-Match');
    const cache = caches.default;
    const cacheKey = new Request(url.origin + url.pathname, { method: 'GET' });

    // Edge cache
    const cached = await cache.match(cacheKey);
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set('Cache-Control', BROWSER_CACHE_CONTROL);
      applyCors(headers, origin);
      if (etagMatches(ifNoneMatch, cached.headers.get('ETag'))) return notModified(headers);
      return new Response(cached.body, { status: 200, headers });
    }

    // Miss
    const object = await env.FOSSWIKI_BUCKET.get(key);
    if (!object) return errorPage(404);

    const clientHeaders = new Headers();
    object.writeHttpMetadata(clientHeaders);
    clientHeaders.set('ETag', object.httpEtag);
    clientHeaders.set('Content-Length', String(object.size));
    clientHeaders.set('Cache-Control', BROWSER_CACHE_CONTROL);
    applyCors(clientHeaders, origin);

    const notModifiedForClient = etagMatches(ifNoneMatch, object.httpEtag);

    // Too big to cache
    if (object.size > MAX_CACHEABLE_BYTES) {
      if (notModifiedForClient) {
        await object.body.cancel();
        return notModified(clientHeaders);
      }
      return new Response(object.body, { headers: clientHeaders });
    }

    // Cacheable
    const [toCache, toClient] = object.body.tee();
    ctx.waitUntil(
      cache
        .put(cacheKey, new Response(toCache, { status: 200, headers: storedHeaders(object) }))
        .catch((e) => console.error('cache.put failed', key, String(e)))
    );

    if (notModifiedForClient) {
      await toClient.cancel();
      return notModified(clientHeaders);
    }
    return new Response(toClient, { headers: clientHeaders });
  },
};
