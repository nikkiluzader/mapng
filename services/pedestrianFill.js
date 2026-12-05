// A pedestrian street paved up to its building walls (St. George Street, St. Augustine, 2026-12-04: width=7 paving
// with the shop fronts 3.5-5 m from its centreline left strips of bare ground along both sides; the real street is
// paved wall to wall). Per node and side: the reach of the paving, out to the first building wall within
// FILL_EXTRA_M of the street's tagged edge; no wall there (a junction, an open square, a garden) keeps the edge.
//
// Pure: plain data in, reaches out.
import { fastHypot } from './fastMath.js';

export const FILL_EXTRA_M = 6;      // a wall this far beyond the street's edge fronts it (FRONT_GAP_M in beamngSidewalks.js)
export const FILL_TUCK_M = 0.2;     // the paving runs this far under the wall, no seam of ground at its foot
export const FILL_MIN_M = 0.1;      // less extra than this: none
export const FILL_END_W_M = 0.05;   // a band's tapered ends: this wide
const CELL_M = 8;

/** Wall segments of building rings ([[x, y]...]), indexed for rays. */
export function indexWalls(rings = []) {
  const cells = new Map(); const segs = [];
  for (const r of rings) {
    if (!(r?.length > 2)) continue;
    for (let i = 0; i < r.length; i++) {
      const a = r[i]; const b = r[(i + 1) % r.length];
      if (a[0] === b[0] && a[1] === b[1]) continue;
      const s = segs.push([a[0], a[1], b[0], b[1]]) - 1;
      for (let cx = Math.floor(Math.min(a[0], b[0]) / CELL_M); cx <= Math.floor(Math.max(a[0], b[0]) / CELL_M); cx++) {
        for (let cy = Math.floor(Math.min(a[1], b[1]) / CELL_M); cy <= Math.floor(Math.max(a[1], b[1]) / CELL_M); cy++) {
          const k = `${cx},${cy}`; let l = cells.get(k); if (!l) cells.set(k, (l = [])); l.push(s);
        }
      }
    }
  }
  return { cells, segs };
}

/** Distance along the unit ray (x, y) + t (dx, dy), 0 < t <= maxD, to the first wall; null for none. */
export function rayToWall(walls, x, y, dx, dy, maxD) {
  const seen = new Set(); let best = null;
  const steps = Math.ceil(maxD / (CELL_M / 2));
  for (let k = 0; k <= steps; k++) {
    const t = Math.min(maxD, (k * maxD) / steps);
    const key = `${Math.floor((x + dx * t) / CELL_M)},${Math.floor((y + dy * t) / CELL_M)}`;
    for (const s of walls.cells.get(key) || []) {
      if (seen.has(s)) continue; seen.add(s);
      const [ax, ay, bx, by] = walls.segs[s];
      const ex = bx - ax; const ey = by - ay;
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-9) continue;
      const u = ((ax - x) * ey - (ay - y) * ex) / den;      // along the ray
      const v = ((ax - x) * dy - (ay - y) * dx) / den;      // along the wall
      if (u > 1e-6 && u <= maxD && v >= 0 && v <= 1 && (best === null || u < best)) best = u;
    }
  }
  return best;
}

/**
 * nodes: [[x, y, ...]...] a pedestrian street's centreline; half: its tagged half width. Returns per node
 * { left, right }: how far the paving reaches each side (>= half). A wall closer than half is inside the street (a
 * mapping overlap): the edge stays. A lone node with no wall between two that have one (a gap between two shop
 * polygons) takes the nearer of its neighbours' reaches.
 */
export function wallReach(nodes, half, walls, { extra = FILL_EXTRA_M } = {}) {
  const n = nodes.length;
  const sides = { left: new Array(n).fill(null), right: new Array(n).fill(null) };
  for (let i = 0; i < n; i++) {
    const a = nodes[Math.max(0, i - 1)]; const b = nodes[Math.min(n - 1, i + 1)];
    const L = fastHypot(b[0] - a[0], b[1] - a[1]); if (L < 1e-6) continue;
    const nx = -(b[1] - a[1]) / L; const ny = (b[0] - a[0]) / L;
    for (const [side, s] of [['left', 1], ['right', -1]]) {
      const d = rayToWall(walls, nodes[i][0], nodes[i][1], nx * s, ny * s, half + extra);
      if (d !== null && d > half) sides[side][i] = d;
      else if (d !== null) sides[side][i] = half;     // (a wall inside the street: no fill, and not a gap either)
    }
  }
  for (const side of ['left', 'right']) {
    const r = sides[side];
    for (let i = 1; i + 1 < n; i++) if (r[i] === null && r[i - 1] !== null && r[i + 1] !== null) r[i] = Math.min(r[i - 1], r[i + 1]);
  }
  return nodes.map((_, i) => {
    const out = {};
    for (const side of ['left', 'right']) {
      const d = sides[side][i];
      out[side] = d !== null && d - half >= FILL_MIN_M ? d + FILL_TUCK_M : half;
    }
    return out;
  });
}

/**
 * The fill bands of one side (sign +1 left, -1 right): [{ nodes, offset(k), width(k) }] runs of nodes where the
 * reach passes the edge, each carried one node past its ends with no width, so the band tapers in and out.
 */
export function fillBands(nodes, half, reach, sign) {
  const side = sign > 0 ? 'left' : 'right';
  const extraAt = (i) => reach[i][side] - half;
  const runs = []; let i = 0;
  while (i < nodes.length) {
    if (extraAt(i) <= 0) { i++; continue; }
    let j = i; while (j + 1 < nodes.length && extraAt(j + 1) > 0) j++;
    const a = Math.max(0, i - 1); const b = Math.min(nodes.length - 1, j + 1);
    if (b > a) {
      const idx = Array.from({ length: b - a + 1 }, (_, k) => a + k);
      runs.push({
        nodes: idx.map((k) => nodes[k]),
        extra: idx.map((k) => Math.max(0, extraAt(k))),
      });
    }
    i = j + 1;
  }
  return runs.map((r) => ({
    nodes: r.nodes,
    // (a band from the street's edge out to the wall, a hair over the edge: no seam between)
    offset: (k) => sign * (half - 0.02 + r.extra[k] / 2),
    // (the ends a hair wide, not none: the game wants every DecalRoad node wider than 0, the level lint checks it)
    width: (k) => Math.max(FILL_END_W_M, r.extra[k] > 0 ? r.extra[k] + 0.04 : 0),
    length: r.extra,
  }));
}
