// The optional building texture pack (refs/output/buildings-plan.md, step 3): CC0 texture sets and MapNG's own
// patterns, cooked to DDS by scripts/build-building-texture-pack.py and uploaded to the bucket's building-textures/
// prefix. Read-only:
//   /api/building-textures/<quality>          the manifest of a quality (1k, 2k): which sets, their files' hashes
//   /api/building-textures/file/<sha256>      one file by its content's hash
// A file's address is its content, so it never changes: cached for good. The manifest is never cached (a new pack
// replaces it in place).
const PREFIX = 'building-textures/';
const MANIFEST = /^\/api\/building-textures\/(1k|2k)\/?$/;
const FILE = /^\/api\/building-textures\/file\/([0-9a-f]{64})$/;

/** The storage key of a request path: a quality's manifest, a file, or null. */
export function buildingTextureKey(pathname) {
  const m = MANIFEST.exec(pathname);
  if (m) return `${PREFIX}${m[1]}/manifest.json`;
  const f = FILE.exec(pathname);
  return f ? `${PREFIX}files/${f[1]}` : null;
}

export async function handleBuildingTextures(request, url, env) {
  if (!env.OSM_TILES) return new Response('Not Found', { status: 404 });
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405 });
  const key = buildingTextureKey(url.pathname);
  if (!key) return new Response('Not Found', { status: 404 });
  const obj = await env.OSM_TILES.get(key);
  if (!obj) return new Response('Not Found', { status: 404 });
  const manifest = key.endsWith('.json');
  return new Response(request.method === 'HEAD' ? null : obj.body, {
    headers: {
      'Content-Type': manifest ? 'application/json; charset=utf-8' : 'application/octet-stream',
      'Content-Length': String(obj.size),
      'Cache-Control': manifest ? 'no-cache' : 'public, max-age=31536000, immutable',
      ETag: obj.httpEtag,
    },
  });
}
