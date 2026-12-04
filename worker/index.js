/**
 * Cloudflare Worker — API proxies
 *
 * Proxies requests from /api/gpxz/* to https://api.gpxz.io/*
 * so that rate-limit response headers (x-ratelimit-used, x-ratelimit-remaining, etc.)
 * are visible to the browser (same-origin requests have full header access).
 *
 * /api/osm?bbox=s,w,n,e answers MapNG's own Overpass query from Cloudflare's
 * edge cache, fetching from the public mirrors on a miss (see handleOsm).
 *
 * /api/osm-tiles/manifest and /api/osm-tiles/osm/<name>.pmtiles serve MapNG's
 * own OSM tile archives from the R2 bucket bound as OSM_TILES (see
 * handleOsmTiles; built by scripts/build-osm-tiles.py).
 *
 * /api/share keeps a session config for 24 hours under a short send code
 * (see shareCodes.js).
 *
 * /api/crash takes the app's crash and problem reports (sent only when the
 * user agrees) into private storage (see crashReports.js).
 *
 * /api/hotspots counts opt-in export locations (coarse cells) and serves
 * them for the 2D map's hotspot overlay (see hotspots.js).
 *
 * All other requests fall through to the static assets (dist/).
 */

import {
  OVERPASS_ENDPOINTS,
  OVERPASS_QUERY_VERSION,
  buildOverpassQuery,
  snapOsmBounds,
} from '../services/overpassQuery.js';
import { handleHotspots, handleUsage } from './hotspots.js';
import { handleCrashReports } from './crashReports.js';
import { handleAdmin } from './admin.js';
import { handlePublicStats } from './publicStats.js';
import { overRate, overRateAll } from './limits.js';
import { handleShareCodes } from './shareCodes.js';
import { handleMapterhornTiles } from './mapterhornCache.js';
import { handleTerrariumTiles } from './terrariumRelay.js';
import { assetPageOn, handleAssetPage } from './assetPage.js';
import { handleTestLevels } from './testLevels.js';
import { handleBuildingTextures } from './buildingTextures.js';
import { LATEST_UPDATE } from './updates.js';
import { readWithRetry } from './retry.js';
import { handleDmsPage, handleStatus } from './dms.js';

export { ExportHotspots } from './hotspots.js';

const GPXZ_ORIGIN = 'https://api.gpxz.io';
const NOMINATIM_OSM_ORIGIN = 'https://nominatim.openstreetmap.org';
const NOMINATIM_GEOCODE_ORIGIN = 'https://nominatim.geocoding.ai';
const KRON86_ORIGIN = 'https://mapy.geoportal.gov.pl';
const KRON86_OPENDATA_ORIGIN = 'https://opendata.geoportal.gov.pl';

// /api/osm: how long an answer is reused, how long one mirror may take, and
// how many mirrors one miss may try (the browser falls back to the mirrors
// itself when this endpoint fails, so the Worker keeps its own budget short).
const OSM_CACHE_TTL_S = 7 * 24 * 3600;
const OSM_MIRROR_TIMEOUT_MS = 30000;
const OSM_MAX_MIRRORS = 3;
// (the site is the contact: no personal address in requests to other services)
const OSM_USER_AGENT = 'mapng/1.0 (+https://mapng.com; contact: https://github.com/nikkiluzader/mapng/issues)';

const NOMINATIM_CACHE_TTL_S = 7 * 24 * 3600;
const NOMINATIM_ROUND = 3;      // a reverse lookup's position, decimals of a degree (about 100 m)
/**
 * The cache key of an address lookup (a Request), or null for one not worth keeping: a
 * reverse lookup by its rounded position and zoom, a search by its query; language included.
 */
export function nominatimCacheKey(url, upstreamPath, acceptLanguage) {
  const p = url.searchParams;
  const lang = String(acceptLanguage || '').split(',')[0].trim().toLowerCase().slice(0, 12);
  const key = new URL('https://nominatim-cache.mapng.internal/');
  if (upstreamPath === '/reverse') {
    const lat = Number(p.get('lat')); const lon = Number(p.get('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    key.pathname = '/reverse';
    key.search = new URLSearchParams({ lat: lat.toFixed(NOMINATIM_ROUND), lon: lon.toFixed(NOMINATIM_ROUND), zoom: p.get('zoom') || '', format: p.get('format') || '', addressdetails: p.get('addressdetails') || '', lang }).toString();
  } else if (upstreamPath === '/search') {
    const q = String(p.get('q') || '').trim().toLowerCase();
    if (!q || q.length > 200) return null;
    key.pathname = '/search';
    key.search = new URLSearchParams({ q, format: p.get('format') || '', addressdetails: p.get('addressdetails') || '', limit: p.get('limit') || '', dedupe: p.get('dedupe') || '', lang }).toString();
  } else return null;
  return new Request(key.toString(), { method: 'GET' });
}

const jsonResponse = (body, status, extraHeaders = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', ...extraHeaders },
});

/**
 * Cached Overpass for MapNG's own query only (not an open proxy): the box is
 * snapped outward to a grid so nearby selections share a cache entry, and the
 * client clips the answer to its exact bounds.
 */
async function handleOsm(request, url, ctx, env) {
  if (request.method !== 'GET') return new Response('Method Not Allowed', { status: 405 });

  const parts = String(url.searchParams.get('bbox') || '').split(',').map(Number);
  const [south, west, north, east] = parts;
  const snapped = parts.length === 4 ? snapOsmBounds({ south, west, north, east }) : null;
  if (!snapped) return jsonResponse({ error: 'bbox must be s,w,n,e within the size limit' }, 400);

  const cache = caches.default;
  const cacheKey = new Request(
    `https://mapng-osm-cache.internal/v${OVERPASS_QUERY_VERSION}/${snapped.south},${snapped.west},${snapped.north},${snapped.east}`,
  );
  const cached = await cache.match(cacheKey);
  if (cached) {
    const hit = new Response(cached.body, cached);
    hit.headers.set('x-mapng-osm-cache', 'HIT');
    return hit;
  }
  // (a fresh area is a heavy question to the public map servers, asked in MapNG's name)
  if (await overRate(env, 'RL_READ', request, 'osm')) return jsonResponse({ error: 'Too many requests' }, 429, { 'Retry-After': '60' });

  const query = buildOverpassQuery(snapped);
  const mirrors = [...OVERPASS_ENDPOINTS].sort(() => Math.random() - 0.5).slice(0, OSM_MAX_MIRRORS);
  const attempts = [];
  for (const mirror of mirrors) {
    try {
      const upstream = await fetch(mirror, {
        method: 'POST',
        body: `data=${encodeURIComponent(query)}`,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Accept': 'application/json',
          'User-Agent': OSM_USER_AGENT,
        },
        signal: AbortSignal.timeout(OSM_MIRROR_TIMEOUT_MS),
      });
      if (!upstream.ok) {
        attempts.push(`${new URL(mirror).host}: HTTP ${upstream.status}`);
        continue;
      }
      const text = await upstream.text();
      // Overpass reports timeouts / memory limits as a 200 with HTML or a
      // JSON "remark" and no usable elements; never cache those.
      let data;
      try { data = JSON.parse(text); } catch { data = null; }
      if (!data || !Array.isArray(data.elements) || (data.remark && /error|timeout|runtime/i.test(data.remark))) {
        attempts.push(`${new URL(mirror).host}: unusable response`);
        continue;
      }
      const headers = {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': `public, max-age=${OSM_CACHE_TTL_S}`,
        'x-mapng-osm-mirror': new URL(mirror).host,
      };
      ctx.waitUntil(cache.put(cacheKey, new Response(text, { headers })));
      return new Response(text, { headers: { ...headers, 'x-mapng-osm-cache': 'MISS' } });
    } catch (e) {
      attempts.push(`${new URL(mirror).host}: ${e?.name === 'TimeoutError' ? 'timeout' : String(e?.message || e)}`);
    }
  }
  return jsonResponse({ error: 'All Overpass mirrors failed', attempts }, 502);
}

// /api/osm-tiles: archives are immutable (a rebuild uploads a new name and
// updates the manifest), so their byte ranges are cached for a long time;
// the manifest only briefly so a new build goes live within minutes.
const OSM_TILES_PREFIX = '/api/osm-tiles/';
const OSM_TILES_MANIFEST_KEY = 'osm/manifest.json';
// (osm-all/: the planet with every tagged object; its own manifest, which only app versions that
// filter on reading ask for, so earlier versions never see those archives)
// (osm/, osm-all/: the map data archives; basemap/: the street map the app draws, services/ownBaseMap.js)
export const OSM_TILES_KEY_RE = /^(?:osm(?:-all)?|basemap)\/[A-Za-z0-9._-]+\.pmtiles$/;
const OSM_TILES_ALL_MANIFEST_KEY = 'osm-all/manifest.json';
const OSM_TILES_RANGE_TTL_S = 30 * 24 * 3600;
const OSM_TILES_MANIFEST_TTL_S = 300;
// (the planet build's progress, for public/planet.html: scripts/planet/planet.py progress)
const OSM_TILES_PROGRESS_KEY = 'osm/planet-progress.json';
const OSM_TILES_PROGRESS_TTL_S = 60;

async function handleOsmTiles(request, url, env, ctx) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405 });
  }
  if (!env.OSM_TILES) return jsonResponse({ error: 'OSM tiles bucket not bound' }, 503);

  const path = url.pathname.slice(OSM_TILES_PREFIX.length);
  if (path === 'manifest' || path === 'manifest-all') {
    const object = await env.OSM_TILES.get(path === 'manifest' ? OSM_TILES_MANIFEST_KEY : OSM_TILES_ALL_MANIFEST_KEY);
    if (!object) return jsonResponse({ archives: [] }, 200, { 'Cache-Control': `public, max-age=${OSM_TILES_MANIFEST_TTL_S}` });
    return new Response(object.body, {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': `public, max-age=${OSM_TILES_MANIFEST_TTL_S}`,
        'Access-Control-Allow-Origin': '*',
      },
    });
  }
  if (path === 'progress') {
    const object = await env.OSM_TILES.get(OSM_TILES_PROGRESS_KEY);
    if (!object) return jsonResponse({ blocks: [] }, 200, { 'Cache-Control': `public, max-age=${OSM_TILES_PROGRESS_TTL_S}` });
    return new Response(object.body, {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': `public, max-age=${OSM_TILES_PROGRESS_TTL_S}`,
        'Access-Control-Allow-Origin': '*',
      },
    });
  }
  if (!OSM_TILES_KEY_RE.test(path)) return new Response('Not Found', { status: 404 });

  // PMTiles readers only ever ask for byte ranges; whole-archive downloads are refused.
  const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get('Range') || '');
  if (!range) return new Response('Range required', { status: 416 });
  const offset = Number(range[1]);
  const length = Number(range[2]) - offset + 1;
  if (!(length > 0) || length > 16 * 1024 * 1024) return new Response('Range too large', { status: 416 });

  const cache = caches.default;
  const cacheKey = new Request(`https://mapng-osm-tiles.internal/${path}?r=${offset}-${length}`);
  let cached = await cache.match(cacheKey);
  if (!cached) {
    // (storage now and then fails one read of a burst: a big map asks for a thousand ranges a minute, and about
    // one in a hundred answered 500 on release day. Two more tries here, so no reader has to notice.)
    const object = await readWithRetry(() => env.OSM_TILES.get(path, { range: { offset, length } }));
    if (!object) return new Response('Not Found', { status: 404 });
    const total = object.size;
    cached = new Response(object.body, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': `public, max-age=${OSM_TILES_RANGE_TTL_S}, immutable`,
        'ETag': object.httpEtag,
        'x-mapng-total-size': String(total),
      },
    });
    ctx.waitUntil(cache.put(cacheKey, cached.clone()));
  }
  const total = cached.headers.get('x-mapng-total-size');
  const headers = new Headers(cached.headers);
  headers.delete('x-mapng-total-size');
  headers.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${total}`);
  headers.set('Access-Control-Allow-Origin', '*');
  return new Response(request.method === 'HEAD' ? null : cached.body, { status: 206, headers });
}

const EXPOSED_HEADERS = [
  'x-ratelimit-used',
  'x-ratelimit-limit',
  'x-ratelimit-remaining',
  'x-ratelimit-reset',
  'x-dataset-version',
  'retry-after',
  'content-type',
].join(', ');


/**
 * What every /api/ answer carries, whatever made it (this worker, a cache, or another server's
 * answer passed through): never guessed to be another type, never run as a page of mapng.com
 * (a passed-through server answering with HTML would otherwise run its script here, with this
 * site's storage and sign-in), never setting a cookie for mapng.com, and https only from now on.
 */
export function hardenApiResponse(response) {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Content-Security-Policy', "sandbox; default-src 'none'; frame-ancestors 'none'");
  headers.set('Strict-Transport-Security', 'max-age=15552000');
  headers.delete('Set-Cookie');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** The address lookup's upstream query: only what the cache key is made of (so one cannot be cached as the other). */
export function nominatimUpstreamSearch(url, upstreamPath) {
  const p = url.searchParams;
  const pick = (names) => { const out = new URLSearchParams(); for (const n of names) { const v = p.get(n); if (v != null && v !== '') out.set(n, String(v).slice(0, 300)); } return out.toString(); };
  if (upstreamPath === '/reverse') return pick(['lat', 'lon', 'zoom', 'format', 'addressdetails']);
  if (upstreamPath === '/search') return pick(['q', 'format', 'addressdetails', 'limit', 'dedupe']);
  return null;
}
const NOMINATIM_FORMATS = ['json', 'jsonv2', 'geojson', 'geocodejson'];
// What may be asked of each passed-through server (the paths the app uses; nothing else of the host is served from here).
const KRON86_PATH_RE = /^\/wss\/service\/PZGIK\/[A-Za-z0-9_./-]{1,300}$/;
const KRON86_OPENDATA_PATH_RE = /^\/[A-Za-z0-9_./-]{1,400}\.(asc|zip|xyz|txt|tif|tiff)$/i;
const GPXZ_PATH_RE = /^\/v1\/elevation\/(point|points|hires-raster)$/;

// (the quality report page's own script, by its hash: services/sourceQuality.js REPORT_SCRIPT)
const REPORT_SCRIPT_HASH = "'sha256-9fg9IAi7LexDVzZ/P9bA7RyNdArj3xePT862wy1NKsI='";
/**
 * What the app's page may load and run. Only the app's own script files run: no script written into
 * the page (out of map data, a pasted config, a server's answer), none from another site, no
 * plug-ins. Pictures and data may come from any https address (map tiles, elevation, a user's own
 * Overpass server). The nonce is for the one script that is written into the page on its way out:
 * Cloudflare's own bot check, which takes the nonce from this header. It is new for every answer.
 */
export function appContentPolicy(nonce) {
  return [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' 'nonce-${nonce}' ${REPORT_SCRIPT_HASH} https://static.cloudflareinsights.com`,
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https: data: blob:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    "frame-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}
/**
 * What the dashboard's page (public/admin.html) may load and run: its own script file and nothing written
 * into the page. It shows reports, whose every word is written by whoever sent them, to the one person
 * signed in: nothing in a report may run there or send anything anywhere. Data comes from this site and from
 * GitHub's public API (releases, issues, build checks). The nonce is for Cloudflare's own injected script.
 */
export function adminContentPolicy(nonce) {
  return [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}' https://static.cloudflareinsights.com`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "connect-src 'self' https://api.github.com https://cloudflareinsights.com",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}
/** A page of the site with a content policy made for this answer (wrangler.json sends these paths here first). */
async function pageWithPolicy(request, env, policy) {
  const page = await env.ASSETS.fetch(request);
  try {
    if (!String(page.headers.get('Content-Type') || '').includes('text/html')) return page;
    const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
    const headers = new Headers(page.headers);
    headers.set('Content-Security-Policy', policy(nonce));
    return new Response(page.body, { status: page.status, statusText: page.statusText, headers });
  } catch { return page; }
}

const app = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/' || url.pathname === '/index.html') return pageWithPolicy(request, env, appContentPolicy);
    if (url.pathname === '/admin' || url.pathname === '/admin.html') return pageWithPolicy(request, env, adminContentPolicy);

    if (/^\/updates\/?(latest\/?)?$/.test(url.pathname)) {
      return new Response(null, { status: 302, headers: { Location: `/updates/${LATEST_UPDATE}/`, 'Cache-Control': 'no-cache' } });
    }

    if (url.pathname === '/api/osm') {
      return handleOsm(request, url, ctx, env);
    }

    // the dead man's switch: whether it has triggered (for the app's notice), and the handoff page once it has
    if (url.pathname === '/api/status') return handleStatus(request, env, jsonResponse);
    if (url.pathname === '/dms' || url.pathname.startsWith('/dms/')) return handleDmsPage(request, url, env);

    if (url.pathname === '/api/share' || url.pathname.startsWith('/api/share/')) {
      return handleShareCodes(request, env, url, jsonResponse);
    }

    if (url.pathname === '/api/crash' || url.pathname.startsWith('/api/crash/')) {
      return handleCrashReports(request, env, ctx, url, jsonResponse);
    }

    if (url.pathname.startsWith('/api/admin/')) {
      return handleAdmin(request, env, ctx, url, jsonResponse);
    }

    if (url.pathname === '/api/stats') {
      return handlePublicStats(request, env, ctx, jsonResponse);
    }

    if (url.pathname === '/api/usage') {
      return handleUsage(request, env, ctx, jsonResponse);
    }

    if (url.pathname === '/api/hotspots') {
      return handleHotspots(request, env, ctx, jsonResponse);
    }

    if (url.pathname.startsWith(OSM_TILES_PREFIX)) {
      return handleOsmTiles(request, url, env, ctx);
    }

    // the asset review page (dev site only): its page, data and photos
    // (not /assets.html: /assets/ is the app's own script folder)
    if (url.pathname === '/asset-review.html' || url.pathname === '/asset-review') return assetPageOn(env) ? env.ASSETS.fetch(request) : new Response('Not Found', { status: 404 });
    if (url.pathname.startsWith('/api/asset-page/')) return handleAssetPage(request, url, env);
    // the official test levels: their manifest and zips (worker/testLevels.js)
    if (url.pathname === '/api/test-levels' || url.pathname.startsWith('/api/test-levels/')) return handleTestLevels(request, url, env);
    // the optional building texture pack: a quality's manifest and its files by hash (worker/buildingTextures.js)
    if (url.pathname.startsWith('/api/building-textures/')) return handleBuildingTextures(request, url, env);

    if (url.pathname.startsWith('/api/terrarium/')) {
      return handleTerrariumTiles(request, url, { env });
    }

    if (url.pathname.startsWith('/api/mapterhorn/')) {
      return handleMapterhornTiles(request, env, ctx, url);
    }

    // ESA WorldCover (services/worldCover.js): the bucket sends no CORS headers,
    // so the browser reads its tiles through here, by range requests. Only its
    // own tile names: not an open proxy.
    if (url.pathname.startsWith('/api/worldcover/')) {
      const file = url.pathname.slice('/api/worldcover/'.length);
      const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'range', 'Access-Control-Expose-Headers': 'content-range, content-length, accept-ranges' };
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', 'Access-Control-Max-Age': '86400' } });
      if (!/^ESA_WorldCover_10m_2021_v200_[NS]\d{2}[EW]\d{3}_Map\.tif$/.test(file)) return new Response('Not Found', { status: 404, headers: cors });
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405, headers: cors });
      // (per sender: a map reads a few dozen ranges of one or two of these files)
      if (await overRate(env, 'RL_TILES', request, 'worldcover')) return new Response('Too Many Requests', { status: 429, headers: { ...cors, 'Retry-After': '60' } });
      const range = request.headers.get('Range');
      const upstream = await fetch(`https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/${file}`, {
        method: request.method,
        headers: range ? { Range: range } : {},
        cf: { cacheEverything: true, cacheTtl: 30 * 86400 },
      });
      const headers = new Headers(upstream.headers);
      for (const [k, v] of Object.entries(cors)) headers.set(k, v);
      headers.set('Cache-Control', 'public, max-age=2592000, immutable');
      return new Response(upstream.body, { status: upstream.status, headers });
    }

    const proxySimple = async (origin, stripPrefix, pathOk = null) => {
      if (request.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, OPTIONS',
            'Access-Control-Allow-Headers': 'content-type, accept',
            'Access-Control-Max-Age': '86400',
          },
        });
      }

      if (request.method !== 'GET') {
        return new Response('Method Not Allowed', { status: 405 });
      }

      const upstreamPath = url.pathname.slice(stripPrefix.length);
      const isNominatimOrigin = origin.includes('nominatim');
      if (upstreamPath.includes('..') || (pathOk && !pathOk.test(upstreamPath))) return jsonResponse({ error: 'Not found' }, 404);
      let search = url.search;
      if (isNominatimOrigin) {
        const own = nominatimUpstreamSearch(url, upstreamPath);
        if (own == null || !NOMINATIM_FORMATS.includes(url.searchParams.get('format') || '')) return jsonResponse({ error: 'Not found' }, 404);
        search = `?${own}`;
      }
      const upstreamUrl = `${origin}${upstreamPath}${search}`;
      const requestOrigin = `${url.protocol}//${url.host}`;

      // An address lookup's answer is kept at the edge: OpenStreetMap's public
      // Nominatim asks for gentle use, and the same places are asked for over
      // and over (the app's start location by every visitor). Keyed by the
      // query with a reverse lookup's position rounded to about 100 m, and by
      // language; only good answers are kept.
      const nominatimKey = isNominatimOrigin ? nominatimCacheKey(url, upstreamPath, request.headers.get('Accept-Language')) : null;
      if (nominatimKey) {
        const hit = await caches.default.match(nominatimKey);
        if (hit) {
          const headers = new Headers(hit.headers);
          headers.set('Access-Control-Allow-Origin', '*');
          headers.set('X-MapNG-Cache', 'hit');
          return new Response(hit.body, { status: 200, headers });
        }
      }

      // (what is not already kept here is asked of someone else's server, in MapNG's name: per sender, so many a minute)
      if (await overRate(env, 'RL_READ', request, stripPrefix)) return jsonResponse({ error: 'Too many requests' }, 429, { 'Retry-After': '60' });
      // (and for the address lookup, everyone together: OpenStreetMap's Nominatim allows an app one request a
      // second in all, https://operations.osmfoundation.org/policies/nominatim/. Answers kept here do not count)
      if (isNominatimOrigin && await overRateAll(env, 'RL_NOMINATIM', 'nominatim')) return jsonResponse({ error: 'Too many requests' }, 429, { 'Retry-After': '2' });
      try {
        const upstream = await fetch(upstreamUrl, {
          method: 'GET',
          headers: {
            'Accept': request.headers.get('Accept') || 'application/json',
            // (a real language only: "*", which Node's fetch sends, is turned away by the Polish
            // geoportal's firewall with an HTML page, and the elevation tile was lost)
            ...(request.headers.get('Accept-Language') && request.headers.get('Accept-Language').trim() !== '*'
              ? { 'Accept-Language': request.headers.get('Accept-Language') }
              : {}),
            ...(isNominatimOrigin
              ? {
                  'User-Agent': OSM_USER_AGENT,
                  'Referer': requestOrigin,
                }
              : {}),
          },
        });

        const responseHeaders = new Headers(upstream.headers);
        responseHeaders.set('Access-Control-Allow-Origin', '*');
        if (nominatimKey && upstream.status === 200) {
          const body = await upstream.arrayBuffer();
          const keep = new Response(body, { status: 200, headers: { 'Content-Type': upstream.headers.get('Content-Type') || 'application/json', 'Cache-Control': `public, max-age=${NOMINATIM_CACHE_TTL_S}` } });
          ctx.waitUntil(caches.default.put(nominatimKey, keep));
          responseHeaders.delete('Content-Encoding'); responseHeaders.delete('Content-Length');
          return new Response(body, { status: 200, headers: responseHeaders });
        }
        return new Response(upstream.body, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers: responseHeaders,
        });
      } catch (e) {
        const message = e && typeof e === 'object' && 'message' in e
          ? String(e.message)
          : String(e);
        return new Response(JSON.stringify({ error: 'Proxy error', message }), {
          status: 502,
          headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
        });
      }
    };

    if (url.pathname.startsWith('/api/nominatim-osm/')) {
      return proxySimple(NOMINATIM_OSM_ORIGIN, '/api/nominatim-osm');
    }

    if (url.pathname.startsWith('/api/nominatim-geocode/')) {
      return proxySimple(NOMINATIM_GEOCODE_ORIGIN, '/api/nominatim-geocode');
    }

    if (url.pathname.startsWith('/api/kron86/')) {
      return proxySimple(KRON86_ORIGIN, '/api/kron86', KRON86_PATH_RE);
    }

    if (url.pathname.startsWith('/api/kron86-opendata/')) {
      return proxySimple(KRON86_OPENDATA_ORIGIN, '/api/kron86-opendata', KRON86_OPENDATA_PATH_RE);
    }

    // Only proxy /api/gpxz/* paths
    if (!url.pathname.startsWith('/api/gpxz/')) {
      return env.ASSETS.fetch(request);
    }

    // Handle CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'x-api-key, content-type',
          'Access-Control-Max-Age': '86400',
        },
      });
    }

    // Build upstream GPXZ URL: /api/gpxz/v1/foo?bar → https://api.gpxz.io/v1/foo?bar
    const gpxzPath = url.pathname.slice('/api/gpxz'.length); // keeps leading /
    // (only the elevation calls the app makes, only read)
    if (request.method !== 'GET') return jsonResponse({ error: 'Method Not Allowed' }, 405);
    if (!GPXZ_PATH_RE.test(gpxzPath)) return jsonResponse({ error: 'Not found' }, 404);
    const gpxzUrl = `${GPXZ_ORIGIN}${gpxzPath}${url.search}`;

    // Forward request headers (especially x-api-key)
    const forwardHeaders = new Headers();
    const apiKey = request.headers.get('x-api-key');
    if (apiKey) forwardHeaders.set('x-api-key', apiKey);
    forwardHeaders.set('Accept', request.headers.get('Accept') || '*/*');

    try {
      const upstream = await fetch(gpxzUrl, {
        method: 'GET',
        headers: forwardHeaders,
      });

      // Clone response with all upstream headers
      const responseHeaders = new Headers(upstream.headers);

      // Ensure rate-limit headers are exposed for CORS (in case of cross-origin)
      responseHeaders.set('Access-Control-Expose-Headers', EXPOSED_HEADERS);
      responseHeaders.set('Access-Control-Allow-Origin', '*');

      return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: responseHeaders,
      });
    } catch (e) {
      return new Response(JSON.stringify({ error: 'GPXZ proxy error', message: e.message }), {
        status: 502,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      });
    }
  },
};

export default {
  async fetch(request, env, ctx) {
    const response = await app.fetch(request, env, ctx);
    return new URL(request.url).pathname.startsWith('/api/') ? hardenApiResponse(response) : response;
  },
};
