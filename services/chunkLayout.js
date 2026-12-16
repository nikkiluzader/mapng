// Long and diagonal shapes in chunks (refs/output/chunked-pipeline-plan.md). A footprint on the level's global grid
// (one lattice for the whole level: Generate's frame at the level's centre, pixels (x east, y south)) is covered by
// square chunks of CHUNK_PX, laid on a regular grid with stride CHUNK_PX - OVERLAP_PX, so neighbours overlap by
// OVERLAP_PX. Each chunk owns its core: the chunk less half the overlap on every side. The cores tile the plane
// exactly, so every pixel has one owner. Only chunks whose core holds some of the footprint are kept.
//
// Each chunk is generated and exported on its own square grid (the square path works unchanged), with the footprint
// clipped to it; its core says what it keeps (ground, objects); the overlap round the core gives every edit that
// reaches the core's edge (road cuts, smoothing) the same ground on both sides.
import { metresPerDegree, frameBounds, frameLatLngAt, normAngle, windowBounds } from './mapFrame.js';
import { shapeRows } from './batchShape.js';

export const CHUNK_PX = 2048;
export const OVERLAP_PX = 256;

/**
 * The chunks over a footprint: [{ key, x0, y0, size, core: [cx0, cy0, cx1, cy1], area, runs }] with x0, y0 the chunk's
 * top-left on the global grid, core in global pixels ([cx0, cx1) x [cy0, cy1)), area the footprint pixels in its core,
 * runs the footprint within the whole chunk in its own pixels ([[y, x0, x1]...]). footprint: rects or { runs } on a
 * W x H global grid.
 */
export function chunkLayout(footprint, W, H, { size = CHUNK_PX, overlap = OVERLAP_PX } = {}) {
  const rows = shapeRows(footprint, H, W);
  const S = size - overlap; const half = overlap / 2;
  // the grid of chunks: chunk (a, b) at (a S - half, b S - half), so its core [a S, (a + 1) S) starts at 0
  const nA = Math.ceil(W / S); const nB = Math.ceil(H / S);
  const out = [];
  for (let b = 0; b < nB; b++) {
    const cy0 = b * S; const cy1 = Math.min(H, cy0 + S);
    for (let a = 0; a < nA; a++) {
      const cx0 = a * S; const cx1 = Math.min(W, cx0 + S);
      // the footprint in the core
      let area = 0;
      for (let y = cy0; y < cy1; y++) { const l = rows[y]; if (l) for (const [p, q] of l) area += Math.max(0, Math.min(q, cx1) - Math.max(p, cx0)); }
      if (!area) continue;
      const x0 = cx0 - half; const y0 = cy0 - half;
      // the footprint in the whole chunk, in its own pixels
      const runs = [];
      for (let y = Math.max(0, y0); y < Math.min(H, y0 + size); y++) {
        const l = rows[y]; if (!l) continue;
        for (const [p, q] of l) { const s = Math.max(p, x0); const e = Math.min(q, x0 + size); if (e > s) runs.push([y - y0, s - x0, e - x0]); }
      }
      out.push({ key: `${a}_${b}`, a, b, x0, y0, size, core: [cx0, cy0, cx1, cy1], area, runs });
    }
  }
  return out;
}

// A square map in chunks (plan "Phase 2"): cores of SQUARE_CORE_PX on the map's own grid, each chunk SQUARE_MARGIN_PX
// past its core on the sides that meet a neighbour and none past the map's edge (a chunk is cut from the finished
// map, which has nothing beyond it). A chunk is a square: where one side has a margin and the other none (an edge
// chunk), the short side grows inward by the difference. Work against one grid: x1.00 up to the core size (one
// chunk, the map itself), x1.13 at 4096, ~x1.23 at 8192 and 16384 (scratch/chunk1ter/layouts.png).
export const SQUARE_CORE_PX = 2048;

// Setup > Build big maps in chunks (the user, 2026-12-12: chunks for every map over 2048 put each 4096 export on the
// new path; a choice instead). 'auto': one grid where it is known to fit (up to AUTO_ONE_GRID_DESKTOP_PX in the
// desktop app; the browser has far less memory, so only up to one chunk's core there), chunks above. 'always': chunks
// for every square map over one core. 'never': one grid whatever the size.
export const CHUNK_MODES = ['auto', 'always', 'never'];
export const AUTO_ONE_GRID_DESKTOP_PX = 4096;
export const chunkMode = (v) => (CHUNK_MODES.includes(v) ? v : 'auto');
/** Whether a square map of px pixels is built in chunks under this mode (exportBeamNGLevel's squareChunks option). */
export function buildInChunks(px, mode = 'auto', { desktop = false } = {}) {
  const n = Number(px) || 0;
  if (n <= SQUARE_CORE_PX) return false;
  const m = chunkMode(mode);
  if (m === 'always') return true;
  if (m === 'never') return false;
  return n > (desktop ? AUTO_ONE_GRID_DESKTOP_PX : SQUARE_CORE_PX);
}
export const SQUARE_MARGIN_PX = 128;

/**
 * The chunks of a W x W map: [{ key, a, b, x0, y0, size, core: [cx0, cy0, cx1, cy1], area, runs }], the shape of
 * chunkLayout's (core in map pixels, runs the whole window in its own pixels), row by row from the north-west.
 */
export function squareChunkLayout(W, { core = SQUARE_CORE_PX, margin = SQUARE_MARGIN_PX } = {}) {
  const n = Math.max(1, Math.ceil(W / core));
  // (core edges spread evenly: a map that is not a whole number of cores gets cores within a pixel of each other)
  const edge = (i) => Math.round((i * W) / n);
  const span = (i) => {
    const c0 = edge(i); const c1 = edge(i + 1);
    return { c0, c1, lo: Math.max(0, c0 - (i > 0 ? margin : 0)), hi: Math.min(W, c1 + (i < n - 1 ? margin : 0)) };
  };
  // (a window grown to `side`: inward, toward the map's middle, never past its edge)
  const grow = (s, side) => {
    let { lo, hi } = s; let extra = side - (hi - lo);
    if (extra <= 0) return { lo, hi };
    const toHi = s.c0 + s.c1 < W;   // (the chunk's middle is in the map's first half: grow toward the far edge)
    if (toHi) { const g = Math.min(extra, W - hi); hi += g; extra -= g; lo = Math.max(0, lo - extra); }
    else { const g = Math.min(extra, lo); lo -= g; extra -= g; hi = Math.min(W, hi + extra); }
    return { lo, hi };
  };
  const out = [];
  for (let b = 0; b < n; b++) {
    const sy = span(b);
    for (let a = 0; a < n; a++) {
      const sx = span(a);
      const side = Math.min(W, Math.max(sx.hi - sx.lo, sy.hi - sy.lo));
      const wx = grow(sx, side); const wy = grow(sy, side);
      const runs = new Array(side); for (let y = 0; y < side; y++) runs[y] = [y, 0, side];
      out.push({ key: `${a}_${b}`, a, b, x0: wx.lo, y0: wy.lo, size: side, core: [sx.c0, sy.c0, sx.c1, sy.c1], area: (sx.c1 - sx.c0) * (sy.c1 - sy.c0), runs });
    }
  }
  return out;
}

/** Which chunk owns global pixel (x, y): the one whose core holds it (cores tile the plane). */
export const chunkOwnerKey = (x, y, size = CHUNK_PX, overlap = OVERLAP_PX) => `${Math.floor(x / (size - overlap))}_${Math.floor(y / (size - overlap))}`;

/**
 * The level's lattice: the level's own frame (services/mapFrame.js), one linear lat/lng grid for the whole level with
 * the true metres per degree at its centre: the line gy squares south of the level's north edge is at
 * lat = lat0 + (H / 2 - gy) dlat, the line gx squares east of its west edge at lng = lng0 + (gx - W / 2) dlng. A chunk's
 * bounds are those lines round its squares, so a chunk is a map in the same frame: its height sample (i, j) is the
 * level's sample (x0 + i, y0 + j) exactly, and its map data, placed through its bounds, lands on the same squares.
 * (Until 2026-11-23 the lattice used a flat 111,320 m per degree, up to 0.67 % off, and a chunk's rows were sampled one
 * square north of where they were read.)
 */
export function levelLattice(center, mpp, W, H, angle = 0) {
  // A turned level (a single square map, services/squareChunks.js): the same squares along the map's own axes. A
  // chunk is a turned map about its own centre that measures by the level's metres per degree (mapFrame.js
  // windowBounds); where the merge moves it (chunkOffsetM) is in the level's axes either way.
  const turned = normAngle(angle) ? frameBounds(center, W * mpp, H * mpp, angle) : null;
  if (turned) {
    return {
      bounds: turned,
      chunkBounds: (c) => windowBounds(turned, W, H, c.x0, c.y0, c.size),
      chunkCenter: (c) => frameLatLngAt(turned, (c.x0 + c.size / 2) / W, (c.y0 + c.size / 2) / H),
      chunkOffsetM: (c) => ({ x: (c.x0 + c.size / 2 - W / 2) * mpp, y: (H / 2 - (c.y0 + c.size / 2)) * mpp }),
    };
  }
  const k = metresPerDegree(center.lat);
  const dlat = mpp / k.lat; const dlng = mpp / k.lng;
  const latOf = (gy) => center.lat + (H / 2 - gy) * dlat; const lngOf = (gx) => center.lng + (gx - W / 2) * dlng;
  return {
    latOf, lngOf, dlat, dlng,
    bounds: { north: latOf(0), south: latOf(H), west: lngOf(0), east: lngOf(W) },
    /** A chunk's bounds and centre for Generate (fetchTerrainData targetBounds). */
    chunkBounds: (c) => ({ north: latOf(c.y0), south: latOf(c.y0 + c.size), west: lngOf(c.x0), east: lngOf(c.x0 + c.size) }),
    chunkCenter: (c) => ({ lat: latOf(c.y0 + c.size / 2), lng: lngOf(c.x0 + c.size / 2) }),
    /** A chunk's centre's offset from the level's centre, in metres (x east, y north): where the merge moves its outputs. */
    chunkOffsetM: (c) => ({ x: (c.x0 + c.size / 2 - W / 2) * mpp, y: (H / 2 - (c.y0 + c.size / 2)) * mpp }),
  };
}
