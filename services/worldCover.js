// ESA WorldCover 2021 (10 m, global, CC BY 4.0): what covers the ground,
// from Sentinel-1 and -2 imagery. MapNG uses it to plant trees only where
// there is tree cover. OSM's woods are often drawn generously, and in the
// mountains they reach far above the tree line (Fizz_Mechanic's Tignes level:
// 144,000 trees above 2,250 m).
//
// 3 x 3 degree cloud-optimised GeoTIFFs on AWS, read by range requests. The
// bucket sends no CORS headers: a browser reads them through the MapNG
// Worker (/api/worldcover/<file>); the desktop app's Node generator and
// exporter read the bucket directly.
// https://esa-worldcover.org  ·  https://registry.opendata.aws/esa-worldcover-vito/
import { fromUrl } from 'geotiff';
import { frameLatLngAt, isTurned } from './mapFrame.js';

export const WORLDCOVER_BUCKET = 'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/';
export const WORLDCOVER_PROXY = '/api/worldcover/';
export const WORLDCOVER_ATTRIBUTION = '© ESA WorldCover project / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium (CC BY 4.0)';

// the map's classes
export const WC = {
  TREES: 10, SHRUBS: 20, GRASS: 30, CROPS: 40, BUILT: 50, BARE: 60, SNOW: 70, WATER: 80, WETLAND: 90, MANGROVES: 95, MOSS: 100,
};

const inNode = () => typeof process !== 'undefined' && !!process.versions?.node && !process.versions.electron;

/** The tile holding a point: ESA_WorldCover_10m_2021_v200_N45E006_Map.tif (named by its south-west corner). */
export function worldCoverTileName(lat, lng) {
  const la = Math.floor(lat / 3) * 3; const lo = Math.floor(lng / 3) * 3;
  const ns = `${la < 0 ? 'S' : 'N'}${String(Math.abs(la)).padStart(2, '0')}`;
  const ew = `${lo < 0 ? 'W' : 'E'}${String(Math.abs(lo)).padStart(3, '0')}`;
  return `ESA_WorldCover_10m_2021_v200_${ns}${ew}_Map.tif`;
}

const tiffs = new Map();   // file -> Promise<GeoTIFFImage | null>
// (the first bytes must be a TIFF's: a server answering with a web page, as a
// dev server does for a path it lacks, left the GeoTIFF reader waiting forever)
async function looksLikeTiff(url) {
  const r = await fetch(url, { headers: { Range: 'bytes=0-7' } });
  if (r.status === 404 || r.status === 403) return null;
  if (!r.ok) throw new Error(`WorldCover: ${r.status}`);
  if (/text\/html/i.test(r.headers.get('content-type') || '')) throw new Error('WorldCover: not a GeoTIFF (a web page)');
  const b = new Uint8Array(await r.arrayBuffer());
  if (!((b[0] === 0x49 && b[1] === 0x49) || (b[0] === 0x4d && b[1] === 0x4d))) throw new Error('WorldCover: not a GeoTIFF');
  return true;
}
function image(file, base) {
  const key = base + file;
  if (!tiffs.has(key)) {
    tiffs.set(key, looksLikeTiff(base + file).then((ok) => (ok ? fromUrl(base + file).then((t) => t.getImage()) : null)).catch((e) => {
      tiffs.delete(key);
      // (a tile that doesn't exist: open sea; WorldCover covers all land)
      if (/404|403|Not Found/i.test(String(e?.message || e))) return null;
      throw e;
    }));
  }
  return tiffs.get(key);
}

/**
 * The land cover over bounds on an nx x ny grid of cell centres (row 0 north):
 * a Uint8Array of WC classes, 0 where there is no data (open sea). Throws when
 * the tiles can't be read. base: where the tiles are read from (default: the
 * bucket in Node, the Worker's proxy in a browser).
 */
// (the whole read gives up after this: an export never waits on the land cover)
const WORLDCOVER_TIMEOUT_MS = 20000;

export async function fetchWorldCoverGrid(bounds, nx, ny, opts = {}) {
  let timer = null;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`WorldCover: no answer in ${WORLDCOVER_TIMEOUT_MS / 1000} s`)), opts.timeoutMs ?? WORLDCOVER_TIMEOUT_MS); });
  try {
    return await Promise.race([readWorldCoverGrid(bounds, nx, ny, opts), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function readWorldCoverGrid(bounds, nx, ny, { signal, base = inNode() ? WORLDCOVER_BUCKET : WORLDCOVER_PROXY } = {}) {
  const out = new Uint8Array(nx * ny);
  const files = new Set();
  for (let la = Math.floor(bounds.south / 3) * 3; la < bounds.north; la += 3) {
    for (let lo = Math.floor(bounds.west / 3) * 3; lo < bounds.east; lo += 3) files.add(worldCoverTileName(la + 0.5, lo + 0.5));
  }
  for (const file of files) {
    const img = await image(file, base);
    if (!img) continue;
    const [x0, y0, x1, y1] = img.getBoundingBox(); const [rx, ry] = img.getResolution();   // ry < 0
    const west = Math.max(bounds.west, x0); const east = Math.min(bounds.east, x1);
    const south = Math.max(bounds.south, y0); const north = Math.min(bounds.north, y1);
    if (east <= west || north <= south) continue;
    const c0 = Math.max(0, Math.floor((west - x0) / rx)); const c1 = Math.min(img.getWidth(), Math.ceil((east - x0) / rx));
    const r0 = Math.max(0, Math.floor((north - y1) / ry)); const r1 = Math.min(img.getHeight(), Math.ceil((south - y1) / ry));
    if (c1 <= c0 || r1 <= r0) continue;
    const [d] = await img.readRasters({ window: [c0, r0, c1, r1], signal });
    const w = c1 - c0; const h = r1 - r0;
    // (a turned map: each cell's point along the map's own axes (services/mapFrame.js); its readers take the grid in
    // the level's frame, and read as the north-up box round it the land cover lay turned against the roads (the user,
    // in game, 2026-11-28))
    if (isTurned(bounds)) {
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const { lat, lng } = frameLatLngAt(bounds, (x + 0.5) / nx, (y + 0.5) / ny);
          if (lat < south || lat > north || lng < west || lng > east) continue;
          const j = Math.min(h - 1, Math.max(0, Math.floor((lat - y1) / ry) - r0));
          const i = Math.min(w - 1, Math.max(0, Math.floor((lng - x0) / rx) - c0));
          out[y * nx + x] = d[j * w + i];
        }
      }
      continue;
    }
    for (let y = 0; y < ny; y++) {
      const lat = bounds.north - ((y + 0.5) / ny) * (bounds.north - bounds.south);
      if (lat < south || lat > north) continue;
      const j = Math.min(h - 1, Math.max(0, Math.floor((lat - y1) / ry) - r0));
      for (let x = 0; x < nx; x++) {
        const lng = bounds.west + ((x + 0.5) / nx) * (bounds.east - bounds.west);
        if (lng < west || lng > east) continue;
        const i = Math.min(w - 1, Math.max(0, Math.floor((lng - x0) / rx) - c0));
        out[y * nx + x] = d[j * w + i];
      }
    }
  }
  return out;
}

/**
 * Whether a planted tree or bush may stand on this land cover (cls 0: no
 * data, allowed). kind: 'wood' (a tree from a mapped wood or forest), 'bush'
 * (from scrub, heath or wetland), 'scatter' (trees scattered over a park, a
 * green or yards). u: a 0..1 draw, for the classes that keep only some.
 */
export function plantAllowed(cls, kind, u) {
  if (!cls) return true;
  if (kind === 'wood') {
    if (cls === WC.TREES || cls === WC.MANGROVES) return true;
    if (cls === WC.SHRUBS) return u < 0.35;
    if (cls === WC.GRASS || cls === WC.CROPS || cls === WC.WETLAND) return u < 0.06;
    if (cls === WC.BUILT) return u < 0.25;   // (a town's trees often class as built-up at 10 m)
    return false;   // bare rock, snow and ice, water, moss and lichen
  }
  if (kind === 'bush') {
    if (cls === WC.SNOW || cls === WC.WATER) return false;
    if (cls === WC.BARE) return u < 0.2;
    if (cls === WC.MOSS) return u < 0.15;
    return true;
  }
  // scatter: anything but rock, snow, water and tundra
  return !(cls === WC.BARE || cls === WC.SNOW || cls === WC.WATER || cls === WC.MOSS);
}

/**
 * Read the land cover once while generating (Generate Data / Preview 3D) and
 * keep it with the terrain: terrainData.landCover = { grid, n } (n x n cells
 * over the bounds, about 10 m each, row 0 north), or null when it can't be
 * read (the level is made without it). Everything after reads this copy: the
 * ground textures and materials, grass, and the trees in the preview and the
 * level.
 */
export async function attachLandCover(terrainData, { onProgress, signal } = {}) {
  if (!terrainData?.bounds || !terrainData.width) return null;
  // (read already, with the map data: kept, even when it failed)
  if (terrainData.landCover !== undefined) return terrainData.landCover;
  const mpp = Number(terrainData.processingMetersPerPixel) || 1;
  // (n x n cells over the bounds, n from the long side: a rectangle's cells are stretched, every u/v read stays right)
  const worldSize = Math.max(terrainData.width, terrainData.height || terrainData.width) * mpp;
  const n = Math.min(4096, Math.max(64, Math.ceil(worldSize / 10)));
  try {
    onProgress?.('Loading land cover (ESA WorldCover)…');
    const grid = await fetchWorldCoverGrid(terrainData.bounds, n, n, { signal });
    terrainData.landCover = { grid, n };
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    console.warn('[WorldCover] land cover unavailable; the level is made without it.', error?.message || error);
    terrainData.landCover = null;
  }
  return terrainData.landCover;
}

/**
 * The land cover class at world (x, y) metres (terrain centre origin), 0 without one. worldSize: the map's width in
 * metres, or { x, y } for a rectangle.
 */
export function landCoverAt(landCover, worldSize, x, y) {
  if (!landCover?.grid) return 0;
  const { grid, n } = landCover;
  const wx = typeof worldSize === 'object' ? worldSize.x : worldSize; const wy = typeof worldSize === 'object' ? worldSize.y : worldSize;
  const c = Math.min(n - 1, Math.max(0, Math.floor((x / wx + 0.5) * n)));
  const r = Math.min(n - 1, Math.max(0, Math.floor((0.5 - y / wy) * n)));
  return grid[r * n + c];
}

/**
 * From what slope (gradient, rise over run) natural ground is painted rock,
 * by its land cover, or Infinity for never: a wood or scrub on a steep face
 * keeps its ground (the trees stand on it: in the Alps half the steep ground
 * is forest), grass needs ~50° (alpine meadows hold to ~45°), the rest ~42°.
 * The edge is dithered from there to ~1.23 x (42°..48°, 50°..56°).
 */
export function steepRockFrom(cls) {
  if (cls === WC.TREES || cls === WC.SHRUBS || cls === WC.MANGROVES || cls === WC.WETLAND) return Infinity;
  if (cls === WC.GRASS || cls === WC.CROPS) return 1.19;
  return 0.9;
}

/**
 * Whether an OSM rock area (bare_rock, scree, shingle, glacier) is painted
 * where the land cover is cls: only on bare ground, snow, moss and lichen, or
 * without data. Alpine OSM draws these generously (Fizz_Mechanic's Tignes:
 * rock outlines over 24-63 % WorldCover grass).
 */
export function osmRockAllowed(cls) {
  return !cls || cls === WC.BARE || cls === WC.SNOW || cls === WC.MOSS;
}

/**
 * Where the map's edge is open water, by the land cover: (u, v) -> bool, u
 * west to east and v north to south (0..1), for points on the edge. Water or
 * no data (the open sea) in a run of at least minRunM along that edge: the
 * sea, an estuary, a tidal river; a polder's ditch crossing the edge (a few
 * metres of water at its 6 m below sea level) is not. Null without a land cover.
 */
export function openWaterAtEdge(landCover, worldSize, minRunM = 200) {
  if (!landCover?.grid || landCover.grid.length !== landCover.n * landCover.n || !(worldSize > 0)) return null;
  const { grid, n } = landCover;
  const minRun = Math.max(1, Math.ceil((minRunM / worldSize) * n));
  const water = (k) => k === WC.WATER || k === 0;
  const runs = (get) => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n;) {
      if (!water(get(i))) { i++; continue; }
      let j = i; while (j < n && water(get(j))) j++;
      if (j - i >= minRun) out.fill(1, i, j);
      i = j;
    }
    return out;
  };
  const north = runs((i) => grid[i]); const south = runs((i) => grid[(n - 1) * n + i]);
  const west = runs((i) => grid[i * n]); const east = runs((i) => grid[i * n + n - 1]);
  return (u, v) => {
    const c = Math.min(n - 1, Math.max(0, Math.floor(u * n))); const r = Math.min(n - 1, Math.max(0, Math.floor(v * n)));
    const d = Math.min(u, 1 - u, v, 1 - v);
    if (d === v) return !!north[c];
    if (d === 1 - v) return !!south[c];
    if (d === u) return !!west[r];
    return !!east[r];
  };
}

/**
 * Permanent snow and ice at a place: the share of WorldCover's snow class (70) round it, between the four nearest
 * 10 m cells (0 to 1). `fr`, `fc`: the place in cells, rows from the north, 0 at the first cell's near edge (a pixel's
 * (y + 0.5) / height * n). Snow is where the share is 0.5 or more: an edge that runs smooth between the cells (each
 * cell taken whole, the snow's edge came out in 10 m squares). One rule for the ground's material, its paint and the
 * roads over it, so they agree.
 */
export const SNOW_SHARE_MIN = 0.5;
export function snowShareAt(grid, n, fr, fc) {
  // (the middle and four places three quarters of a cell round it: between the four nearest cells alone the edge
  // still ran along the cells' sides, in steps)
  const c0 = snowShare4(grid, n, fr, fc);
  const r = 0.75;
  const ring = snowShare4(grid, n, fr - r, fc) + snowShare4(grid, n, fr + r, fc) + snowShare4(grid, n, fr, fc - r) + snowShare4(grid, n, fr, fc + r);
  return c0 === 0 && ring === 0 ? 0 : 0.5 * c0 + 0.125 * ring;
}
function snowShare4(grid, n, fr, fc) {
  const r = fr - 0.5; const c = fc - 0.5;
  const r0 = Math.max(0, Math.min(n - 1, Math.floor(r))); const c0 = Math.max(0, Math.min(n - 1, Math.floor(c)));
  const r1 = Math.min(n - 1, r0 + 1); const c1 = Math.min(n - 1, c0 + 1);
  const a = grid[r0 * n + c0] === 70; const b = grid[r0 * n + c1] === 70; const d = grid[r1 * n + c0] === 70; const e = grid[r1 * n + c1] === 70;
  if (!a && !b && !d && !e) return 0;
  if (a && b && d && e) return 1;
  const tr = Math.max(0, Math.min(1, r - r0)); const tc = Math.max(0, Math.min(1, c - c0));
  return (a ? (1 - tr) * (1 - tc) : 0) + (b ? (1 - tr) * tc : 0) + (d ? tr * (1 - tc) : 0) + (e ? tr * tc : 0);
}

/** Does the land cover hold any permanent snow at all? (most maps: none, and every snow pass is skipped) */
export function hasLandCoverSnow(landCover) {
  const g = landCover?.grid;
  if (!g || g.length !== landCover.n * landCover.n) return false;
  if (landCover._hasSnow === undefined) { let any = false; for (let i = 0; i < g.length; i++) if (g[i] === 70) { any = true; break; } landCover._hasSnow = any; }
  return landCover._hasSnow;
}

/** Permanent snow at a world place (x east, y north from the map's middle), by the rule above. */
export function snowAtWorld(landCover, worldSize, x, y) {
  if (!hasLandCoverSnow(landCover)) return false;
  const n = landCover.n;
  const wx = typeof worldSize === 'object' ? worldSize.x : worldSize; const wy = typeof worldSize === 'object' ? worldSize.y : worldSize;
  return snowShareAt(landCover.grid, n, (0.5 - y / wy) * n, (x / wx + 0.5) * n) >= SNOW_SHARE_MIN;
}
