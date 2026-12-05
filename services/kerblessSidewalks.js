// Sidewalks with no kerb (.splatplays' rule, Discord 2026-12-04; decision 2026-12-04): a mapped sidewalk with no kerb
// between it and the road, of the road's own surface and right beside it, is part of the road's plane: drawn flush in
// the road's surface with a solid white line along the road's edge, not raised as a slab with a curb. A kerb, another
// surface or a gap keeps it apart, as before.
//
// "No kerb" only where the data says so (most of OSM maps no kerbs at all, and a missing kerb is unknown): a kerb line
// (barrier=kerb) tagged kerb=flush or kerb=no running between the sidewalk and the road, or the sidewalk way's own
// kerb=flush/no with no other kerb line between. A kerb node at a crossing does not count: that is the crossing's ramp.
//
// Pure: plain data in, a test out.
import { fastHypot } from './fastMath.js';

export const JOIN_GAP_M = 0.6;          // the sidewalk's edge this near the road's edge: beside it
export const KERB_REACH_M = 1.2;        // a kerb line this near the sidewalk's road-side edge runs between the two
export const JOIN_ALONG_COS = 0.9;      // the sidewalk runs with the road (within ~25°)
export const JOIN_MIN_M = 6;            // a stretch of one answer shorter than this takes its neighbours' (a blip at one node)
const NO_KERB = new Set(['flush', 'no']);
const CELL_M = 16;

const norm = (v) => String(v ?? '').trim().toLowerCase();

/** The surface a road is laid in: its tag, asphalt when untagged (a paved street's usual surface). */
export function roadSurface(tags = {}) { return norm(tags.surface) || 'asphalt'; }

/** Is a way's own kerb tag an explicit "no kerb"? */
export function isNoKerb(value) { return NO_KERB.has(norm(value)); }

function indexSegments(lines, reach) {
  const cells = new Map();
  lines.forEach((ln, li) => {
    const p = ln.pts;
    for (let i = 0; i + 1 < p.length; i++) {
      const x0 = Math.floor((Math.min(p[i][0], p[i + 1][0]) - reach) / CELL_M); const x1 = Math.floor((Math.max(p[i][0], p[i + 1][0]) + reach) / CELL_M);
      const y0 = Math.floor((Math.min(p[i][1], p[i + 1][1]) - reach) / CELL_M); const y1 = Math.floor((Math.max(p[i][1], p[i + 1][1]) + reach) / CELL_M);
      for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
        const k = `${cx},${cy}`; let l = cells.get(k); if (!l) cells.set(k, (l = [])); l.push(li, i);
      }
    }
  });
  return cells;
}

// nearest point of segment i of p to (x, y): { d, t, along (unit), across (signed, + left of the segment) }
function toSegment(p, i, x, y) {
  const ax = p[i][0]; const ay = p[i][1]; const vx = p[i + 1][0] - ax; const vy = p[i + 1][1] - ay;
  const L = fastHypot(vx, vy) || 1e-9; const ux = vx / L; const uy = vy / L;
  const tRaw = ((x - ax) * ux + (y - ay) * uy) / L; const t = tRaw < 0 ? 0 : tRaw > 1 ? 1 : tRaw;
  const qx = ax + vx * t; const qy = ay + vy * t;
  return { d: fastHypot(x - qx, y - qy), t, tRaw, ux, uy, across: (x - ax) * -uy + (y - ay) * ux, qx, qy };
}

/**
 * streets: [{ nodes: [[x, y]...], half, halfAt?, leftExtra?, rightExtra?, tags }] the carriageways a sidewalk may lie
 * beside; kerbLines: [{ pts: [[x, y]...], kerb }] every barrier=kerb line (kerb: its kerb tag, '' when untagged).
 * Returns joinAt(x, y, dx, dy, walkHalf, walkSurface, wayKerb) -> 0 (kept apart) or the road's side of the sidewalk
 * (+1 left of the heading (dx, dy), -1 right): the sidewalk's point (x, y) is on the road's plane.
 */
export function makeJoinTest(streets = [], kerbLines = []) {
  const S = streets.filter((s) => s.nodes?.length > 1).map((s) => ({ ...s, pts: s.nodes }));
  const K = kerbLines.filter((k) => k.pts?.length > 1);
  const sCells = indexSegments(S, 25); const kCells = indexSegments(K, KERB_REACH_M + 1);
  return (x, y, dx, dy, walkHalf, walkSurface, wayKerb) => {
    const surface = norm(walkSurface);
    if (!surface) return 0;
    const dl = fastHypot(dx, dy) || 1; const hx = dx / dl; const hy = dy / dl;
    // the street beside: the nearest one running with the sidewalk
    let best = null;
    const list = sCells.get(`${Math.floor(x / CELL_M)},${Math.floor(y / CELL_M)}`) || [];
    for (let j = 0; j < list.length; j += 2) {
      const s = S[list[j]]; const i = list[j + 1];
      const h = toSegment(s.pts, i, x, y);
      if (h.tRaw < -0.05 || h.tRaw > 1.05) continue;
      if (Math.abs(h.ux * hx + h.uy * hy) < JOIN_ALONG_COS) continue;
      const half = (s.halfAt ? (s.halfAt[i] + s.halfAt[i + 1]) / 2 : s.half) + (h.across > 0 ? s.leftExtra || 0 : s.rightExtra || 0);
      const gap = Math.abs(h.across) - half - walkHalf;
      if (!best || gap < best.gap) best = { s, h, half, gap };
    }
    if (!best || best.gap > JOIN_GAP_M || best.gap < -walkHalf) return 0;
    if (roadSurface(best.s.tags) !== surface) return 0;
    // the road's side, seen from the sidewalk, and the sidewalk's edge on that side
    const tx = best.h.qx - x; const ty = best.h.qy - y;
    const side = hx * ty - hy * tx > 0 ? 1 : -1;
    const ex = x + -hy * side * walkHalf; const ey = y + hx * side * walkHalf;
    // a kerb line between: its tag decides
    let kerb = null; let kd = Infinity;
    const kl = kCells.get(`${Math.floor(ex / CELL_M)},${Math.floor(ey / CELL_M)}`) || [];
    for (let j = 0; j < kl.length; j += 2) {
      const k = K[kl[j]]; const h = toSegment(k.pts, kl[j + 1], ex, ey);
      if (h.d < kd) { kd = h.d; kerb = k.kerb; }
    }
    if (kd <= KERB_REACH_M + Math.max(0, best.gap)) return isNoKerb(kerb) ? side : 0;
    return isNoKerb(wayKerb) ? side : 0;
  };
}

/**
 * A polyline's points ([[x, y, ...]...]) split into stretches by joinAt's answer per point: [{ nodes, side }] (side 0:
 * kept apart). Stretches shorter than JOIN_MIN_M take their neighbours' answer.
 */
export function splitByJoin(nodes, joinOf) {
  if (nodes.length < 2) return [{ nodes, side: 0 }];
  const sides = nodes.map((p, k) => {
    const a = nodes[Math.max(0, k - 1)]; const b = nodes[Math.min(nodes.length - 1, k + 1)];
    return joinOf(p[0], p[1], b[0] - a[0], b[1] - a[1]);
  });
  const len = (i0, i1) => { let s = 0; for (let i = i0; i < i1; i++) s += fastHypot(nodes[i + 1][0] - nodes[i][0], nodes[i + 1][1] - nodes[i][1]); return s; };
  // short stretches of one answer between others: the neighbours' (the earlier one's)
  for (let pass = 0; pass < 2; pass++) {
    let i = 0;
    while (i < sides.length) {
      let j = i; while (j + 1 < sides.length && sides[j + 1] === sides[i]) j++;
      // (its length: its own nodes' span plus half the segment out to each neighbour)
      const own = len(i, j) + (i > 0 ? len(i - 1, i) / 2 : 0) + (j < sides.length - 1 ? len(j, j + 1) / 2 : 0);
      if (own < JOIN_MIN_M && (i > 0 || j < sides.length - 1)) {
        const v = i > 0 ? sides[i - 1] : sides[j + 1];
        for (let k = i; k <= j; k++) sides[k] = v;
      }
      i = j + 1;
    }
  }
  const out = []; let start = 0;
  for (let k = 1; k <= nodes.length; k++) {
    if (k === nodes.length || sides[k] !== sides[start]) {
      // (each stretch shares its end point with the next, so the two meet)
      out.push({ nodes: nodes.slice(start, Math.min(nodes.length, k + 1)), side: sides[start] });
      start = k;
    }
  }
  return out.filter((r) => r.nodes.length > 1);
}
