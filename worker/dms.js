// MapNG's dead man's switch, the site's side (the switch itself: worker-dms/; decision 2026-12-04).
//   - A signed-in admin dashboard request is a check-in: recordAdminCheckin writes ops/dms/checkin-admin.json (at
//     most once an hour). The switch reads it once a day.
//   - /api/status tells the app (website and desktop) whether the switch has triggered, for its notice.
//   - /dms serves the handoff guide from ops/dms/site/ in the private bucket, only once the switch has triggered;
//     before that it answers 404 like any unknown page.
const STATE_KEY = 'ops/dms/state.json';
const CHECKIN_KEY = 'ops/dms/checkin-admin.json';
const SITE_PREFIX = 'ops/dms/site/';
const CHECKIN_EVERY_MS = 3600 * 1000;
const STATUS_TTL_S = 600;
// (the guide's own files: the page, the guide as Markdown, and the copies of the tracking files)
export const DMS_FILE_RE = /^[a-z0-9][a-z0-9._-]{0,80}\.(html|md|txt|json|png|svg)$/;
const TYPES = { html: 'text/html; charset=utf-8', md: 'text/markdown; charset=utf-8', txt: 'text/plain; charset=utf-8', json: 'application/json', png: 'image/png', svg: 'image/svg+xml' };

let lastCheckin = 0;   // (this isolate's memory only: saves a write per dashboard request)

export async function recordAdminCheckin(env, now = Date.now()) {
  if (!env.OSM_TILES || now - lastCheckin < CHECKIN_EVERY_MS) return;
  lastCheckin = now;
  await env.OSM_TILES.put(CHECKIN_KEY, JSON.stringify({ at: new Date(now).toISOString() }), { httpMetadata: { contentType: 'application/json' } });
}

async function triggered(env) {
  const o = env.OSM_TILES ? await env.OSM_TILES.get(STATE_KEY) : null;
  if (!o) return null;
  try { return (await o.json()).triggered_at || null; } catch { return null; }
}

export async function handleStatus(request, env, json) {
  const since = await triggered(env);
  return json(since ? { mia: true, since, page: 'https://mapng.com/dms' } : { mia: false }, 200, {
    'Cache-Control': `public, max-age=${STATUS_TTL_S}`, 'Access-Control-Allow-Origin': '*',
  });
}

export async function handleDmsPage(request, url, env) {
  const notFound = () => new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  if (request.method !== 'GET' && request.method !== 'HEAD') return notFound();
  if (url.pathname === '/dms') return new Response(null, { status: 302, headers: { Location: '/dms/', 'Cache-Control': 'no-store' } });
  if (!(await triggered(env))) return notFound();
  const name = url.pathname.slice('/dms/'.length) || 'index.html';
  if (!DMS_FILE_RE.test(name)) return notFound();
  const o = await env.OSM_TILES.get(SITE_PREFIX + name);
  if (!o) return notFound();
  return new Response(o.body, {
    headers: {
      'Content-Type': TYPES[name.split('.').pop()],
      'Cache-Control': 'public, max-age=600',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
