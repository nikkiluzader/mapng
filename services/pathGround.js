// The ground under footpaths and cycleways levelled (an export option, off unless switched on: asked for on the
// Discord 2026-12-05, "an option to smooth terrain under sidewalks and foot cycle ways"). A path's decal lies on
// the terrain as surveyed: on fine elevation that is every bump and the hillside's cross slope under a 2 m strip.
// With the option on, the terrain under each path follows the path's own line:
//   - along it, the surveyed heights on its centreline, smoothed over a few metres (the grade stays, the bumps go);
//   - across it, level: every terrain point under the path takes the centreline's height there;
//   - beside it, eased back into the surveyed ground (longer where the difference is bigger).
// Never moved: whatever `keep` names (roads and their margin, the ground graded under paving, tunnels, rail beds).
// A path's ends, and its stations on kept ground, keep their surveyed heights, and the smoothing shrinks to nothing
// toward them: a path meets a road at the road's own height.
// A terrain point that would have to move by PATH_MAX_CHANGE_M or more is left as surveyed, and from half of that up
// it moves less and less: a path mapped along a wall's top or a cliff's edge is no reason to cut a shelf, nor to
// start one. No point moves by more than half of PATH_MAX_CHANGE_M.

export const PATH_SMOOTH_M = 6;          // the centreline's heights averaged this far each way
export const PATH_EDGE_M = 0.3;          // level this far past the path's edge
export const PATH_BLEND_MIN_M = 1;       // eased back to the surveyed ground over at least this ...
export const PATH_BLEND_MAX_M = 4;       // ... at most this ...
export const PATH_BLEND_RUN = 2;         // ... this many metres per metre of difference
export const PATH_MAX_CHANGE_M = 1.5;    // ground this far from the path's height is left alone (eased from half of it)
const MIN_CHANGE_M = 0.005;
const TILE = 256;                        // the touched ground kept in tiles of this many squares: no grid-sized buffer

const smooth01 = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * paths: [{ nodes: [[x, y, ...]], half }] (world metres). grid: { heightMap, width, height, worldSize, minHeight }
 * (world z = raw - minHeight; point (c, r) at ((c / W) - 0.5) * size, (0.5 - (r + 1) / H) * size).
 * keep(x, y, idx): ground left as it is. Returns { idx: Int32Array, z: Float32Array (raw heights), core: Uint8Array
 * (1: under the path itself, level), stats }.
 */
export function levelGroundUnderPaths(paths, grid, { keep = null } = {}) {
  const { heightMap, width: W, height: H, worldSize, minHeight = 0 } = grid;
  const sq = worldSize / W;
  const colOf = (x) => (x / worldSize + 0.5) * W; const rowOf = (y) => (0.5 - y / worldSize) * H - 1;
  const xOf = (c) => (c / W - 0.5) * worldSize; const yOf = (r) => (0.5 - (r + 1) / H) * worldSize;
  const inGrid = (x, y) => { const c = colOf(x); const r = rowOf(y); return c >= 0 && r >= 0 && c <= W - 1 && r <= H - 1; };
  const groundAt = (x, y) => {
    const c = Math.min(W - 1, Math.max(0, colOf(x))); const r = Math.min(H - 1, Math.max(0, rowOf(y)));
    const c0 = Math.min(W - 2, Math.floor(c)); const r0 = Math.min(H - 2, Math.floor(r));
    const fc = c - c0; const fr = r - r0; const i = r0 * W + c0;
    return (heightMap[i] * (1 - fc) + heightMap[i + 1] * fc) * (1 - fr) + (heightMap[i + W] * (1 - fc) + heightMap[i + W + 1] * fc) * fr - minHeight;
  };
  const stats = { paths: 0, skipped: 0, length: 0, stations: 0, pinned: 0, touched: 0, kept: 0, changed: 0, core: 0, capped: 0, eased: 0, maxChange: 0, sumChange: 0, maxAt: -1 };
  const empty = { idx: new Int32Array(0), z: new Float32Array(0), core: new Uint8Array(0), stats };
  if (!(W >= 2 && H >= 2) || !paths?.length) return empty;
  const step = Math.max(0.5, sq / 2);
  // the nearest path's line at each touched terrain point: its distance, its height there, its half width
  const tiles = new Map();
  const tileOf = (c, r) => {
    const key = ((r / TILE) | 0) * 65536 + ((c / TILE) | 0);
    let t = tiles.get(key);
    if (!t) { t = { d: new Float32Array(TILE * TILE).fill(Infinity), z: new Float32Array(TILE * TILE), half: new Float32Array(TILE * TILE) }; tiles.set(key, t); }
    return t;
  };
  const reachOf = (half) => half + PATH_EDGE_M + PATH_BLEND_MAX_M;
  for (const path of paths) {
    const n = path?.nodes; const half = Number(path?.half);
    if (!(n?.length >= 2) || !(half > 0)) { stats.skipped++; continue; }
    // stations along the line, a fixed step apart, the nodes themselves among them
    const sx = []; const sy = []; const ss = []; let s = 0;
    for (let i = 0; i + 1 < n.length; i++) {
      const dx = n[i + 1][0] - n[i][0]; const dy = n[i + 1][1] - n[i][1]; const L = Math.hypot(dx, dy);
      if (!(L > 1e-6)) continue;
      const k = Math.max(1, Math.ceil(L / step));
      for (let j = i === 0 ? 0 : 1; j <= k; j++) { sx.push(n[i][0] + (dx * j) / k); sy.push(n[i][1] + (dy * j) / k); ss.push(s + (L * j) / k); }
      s += L;
    }
    const m = sx.length;
    if (m < 2) { stats.skipped++; continue; }
    // (only the stretch on the grid: a path running off the map ends at its edge)
    const on = new Uint8Array(m); let any = false;
    for (let i = 0; i < m; i++) { on[i] = inGrid(sx[i], sy[i]) ? 1 : 0; any = any || !!on[i]; }
    if (!any) { stats.skipped++; continue; }
    stats.paths++; stats.length += s;
    const raw = new Float64Array(m); const pin = new Uint8Array(m);
    for (let i = 0; i < m; i++) {
      raw[i] = groundAt(sx[i], sy[i]);
      if (i === 0 || i === m - 1 || !on[i] || !on[i - 1] || !on[i + 1]) pin[i] = 1;
      else if (keep) { const c = Math.round(colOf(sx[i])); const r = Math.round(rowOf(sy[i])); if (keep(sx[i], sy[i], r * W + c)) pin[i] = 1; }
    }
    // along distance to the nearest pinned station, each way
    const free = new Float64Array(m);
    let last = -Infinity;
    for (let i = 0; i < m; i++) { if (pin[i]) last = ss[i]; free[i] = ss[i] - last; }
    last = Infinity;
    for (let i = m - 1; i >= 0; i--) { if (pin[i]) last = ss[i]; free[i] = Math.min(free[i], last - ss[i]); }
    // the smoothed line: the mean over a window that shrinks to nothing at a pinned station
    const sum = new Float64Array(m + 1);
    for (let i = 0; i < m; i++) sum[i + 1] = sum[i] + raw[i];
    const z = new Float64Array(m); let lo = 0; let hi = 0;
    for (let i = 0; i < m; i++) {
      if (pin[i]) stats.pinned++;
      const w = Math.min(PATH_SMOOTH_M, free[i]);
      if (!(w > 0)) { z[i] = raw[i]; continue; }
      // (the window in stations: the same count each way, so a steady grade keeps its height)
      const k = Math.max(0, Math.min(i, m - 1 - i, Math.floor(w / step)));
      lo = i - k; hi = i + k;
      z[i] = (sum[hi + 1] - sum[lo]) / (hi - lo + 1);
    }
    stats.stations += m;
    // the terrain points within reach of each piece of the line
    const reach = reachOf(half);
    for (let i = 0; i + 1 < m; i++) {
      if (!on[i] && !on[i + 1]) continue;
      const ax = sx[i]; const ay = sy[i]; const bx = sx[i + 1]; const by = sy[i + 1];
      const dx = bx - ax; const dy = by - ay; const L2 = dx * dx + dy * dy || 1e-12;
      const c0 = Math.max(0, Math.floor(colOf(Math.min(ax, bx) - reach))); const c1 = Math.min(W - 1, Math.ceil(colOf(Math.max(ax, bx) + reach)));
      const r0 = Math.max(0, Math.floor(rowOf(Math.max(ay, by) + reach))); const r1 = Math.min(H - 1, Math.ceil(rowOf(Math.min(ay, by) - reach)));
      for (let r = r0; r <= r1; r++) {
        const y = yOf(r);
        for (let c = c0; c <= c1; c++) {
          const x = xOf(c);
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
          const ex = ax + dx * t - x; const ey = ay + dy * t - y; const d = Math.sqrt(ex * ex + ey * ey);
          if (d > reach) continue;
          const tile = tileOf(c, r); const k = (r % TILE) * TILE + (c % TILE);
          // (nearest to its path's edge: a wide path beside a narrow one keeps its own ground)
          const rank = d - half;
          if (rank < tile.d[k]) { tile.d[k] = rank; tile.z[k] = z[i] + (z[i + 1] - z[i]) * t; tile.half[k] = half; }
        }
      }
    }
  }
  const idx = []; const out = []; const core = [];
  for (const [key, tile] of tiles) {
    const tr = Math.floor(key / 65536) * TILE; const tc = (key % 65536) * TILE;
    for (let k = 0; k < TILE * TILE; k++) {
      const rank = tile.d[k];
      if (rank === Infinity) continue;
      const r = tr + ((k / TILE) | 0); const c = tc + (k % TILE);
      if (r >= H || c >= W) continue;
      const gi = r * W + c;
      stats.touched++;
      if (keep && keep(xOf(c), yOf(r), gi)) { stats.kept++; continue; }
      const ground = heightMap[gi] - minHeight;
      let delta = tile.z[k] - ground;
      // (ground that would have to move by the cap or more is not the path's: the foot of the wall it runs along,
      // the face of a cut. Left as surveyed, and less and less moved from half the cap up. Moved by the cap itself, a
      // wall's foot came 1.5 m up, near enough to the path's slab for the paving's grading to finish the shelf: 4 m
      // of fill against a 5.6 m wall, Chicago, 2026-12-12)
      const fade = Math.max(0, Math.min(1, (PATH_MAX_CHANGE_M - Math.abs(delta)) / (PATH_MAX_CHANGE_M / 2)));
      if (fade <= 0) { stats.capped++; continue; }
      if (fade < 1) { delta *= fade; stats.eased++; }
      const past = rank - PATH_EDGE_M;   // metres past the level strip's edge
      const under = past <= 0;
      const blend = Math.min(PATH_BLEND_MAX_M, Math.max(PATH_BLEND_MIN_M, Math.abs(delta) * PATH_BLEND_RUN));
      const w = under ? 1 : 1 - smooth01(past / blend);
      const change = delta * w;
      if (under) stats.core++;
      if (!(Math.abs(change) >= MIN_CHANGE_M)) { if (under) { idx.push(gi); out.push(heightMap[gi]); core.push(1); } continue; }
      idx.push(gi); out.push(ground + change + minHeight); core.push(under ? 1 : 0);
      stats.changed++; stats.sumChange += Math.abs(change);
      if (Math.abs(change) > stats.maxChange) { stats.maxChange = Math.abs(change); stats.maxAt = gi; }
    }
  }
  return { idx: Int32Array.from(idx), z: Float32Array.from(out), core: Uint8Array.from(core), stats };
}
