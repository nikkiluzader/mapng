// Roofs on houses that are not one rectangle (refs/output/buildings-plan.md, step 2).
//
// An L-, T- or U-shaped house got a flat roof: its footprint fills too little of its box for one pitched roof.
// Real ones have a main roof and a cross gable over each wing. Here the footprint is cut into rectangles along its
// own walls: the largest is the main body, the rest are wings. Each wing's roof runs from its outer end into the
// main roof as far as the main ridge, so the two meet in valleys and the wing's inner end is hidden under the main
// roof. A wing is never higher than the main roof.
//
// Pure geometry: rings and boxes in metres, no terrain, no materials.

const AXIS_TOL_DEG = 12;        // a wall this near one of the box's axes counts as along it
const SHORT_EDGE_M = 0.8;       // ... and a wall this short is ignored (a chamfer, a mapping kink)
const MERGE_M = 0.35;           // wall lines this close are one line
const MAX_LINES = 14;           // a footprint with more wall lines either way is not a simple house
const WING_MIN_AREA_M2 = 6;
const WING_MIN_SIDE_M = 2.2;
const WING_MIN_DEPTH_M = 2.0;   // a shallower bump keeps a flat top (a bay, a porch slab)
const MAX_WINGS = 3;
const MIN_COVER = 0.88;         // main and wings together, of the footprint's area
const INTO_END_M = 0.6;         // a wing on the main body's end runs this far in under its roof

const merge = (values) => {
  const s = [...values].sort((a, b) => a - b); const out = [];
  for (const v of s) { if (!out.length || v - out[out.length - 1] > MERGE_M) out.push(v); }
  return out;
};
const inRing = (ring, x, y) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

/** The largest rectangle of cells for which ok(i, j) holds: { i0, i1, j0, j1, area } (cell ranges, ends exclusive), or null. */
function largestRect(us, vs, ok) {
  const nu = us.length - 1; const nv = vs.length - 1; let best = null;
  for (let i0 = 0; i0 < nu; i0++) {
    for (let j0 = 0; j0 < nv; j0++) {
      if (!ok(i0, j0)) continue;
      // (grow to the right; the height this column range allows shrinks as columns are added)
      let jMax = nv;
      for (let i1 = i0; i1 < nu; i1++) {
        let j = j0; while (j < jMax && ok(i1, j)) j++;
        jMax = j; if (jMax === j0) break;
        const area = (us[i1 + 1] - us[i0]) * (vs[jMax] - vs[j0]);
        if (!best || area > best.area) best = { i0, i1: i1 + 1, j0, j1: jMax, area };
      }
    }
  }
  return best;
}

/**
 * ring: [[x, y], ...] (the footprint, no closing point); box: its oriented box ({ cx, cy, ux, uy, length, width },
 * services/beamngBuildings.js orientedBox); pitch: the roof's angle in degrees.
 * Returns { main, wings, cover } where main and each wing are boxes for a pitched roof ({ cx, cy, ux, uy, length,
 * width, pitch }: the ridge runs along (ux, uy) over `length`, the roof spans `width`; a wing also `joined`, whether
 * its inner end runs in under the main roof), or null when the footprint is
 * not a few rectangles along its own walls.
 */
export function roofParts(ring, box, pitch) {
  if (!box || !Array.isArray(ring) || ring.length < 6) return null;   // (an L has six corners)
  // along the box's own axes; and where those are not the walls' (the smallest box round an L can lie askew to
  // it), along the longest wall
  const first = partsAlong(ring, box.cx, box.cy, box.ux, box.uy, pitch);
  if (first) return first;
  let best = 0; let lx = 0; let ly = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]; const b = ring[(i + 1) % ring.length]; const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > best) { best = len; lx = (b[0] - a[0]) / len; ly = (b[1] - a[1]) / len; }
  }
  if (!(best > 0) || Math.abs(lx * box.ux + ly * box.uy) > 0.999 || Math.abs(lx * box.uy - ly * box.ux) > 0.999) return null;
  return partsAlong(ring, box.cx, box.cy, lx, ly, pitch);
}

function partsAlong(ring, cx, cy, ux, uy, pitch) {
  const vx = -uy; const vy = ux;
  const uv = ring.map(([x, y]) => [(x - cx) * ux + (y - cy) * uy, (x - cx) * vx + (y - cy) * vy]);
  const tol = Math.sin((AXIS_TOL_DEG * Math.PI) / 180);
  const uLines = []; const vLines = [];
  for (let i = 0; i < uv.length; i++) {
    const a = uv[i]; const b = uv[(i + 1) % uv.length];
    const du = b[0] - a[0]; const dv = b[1] - a[1]; const len = Math.hypot(du, dv);
    if (len < SHORT_EDGE_M) continue;
    if (Math.abs(dv) / len <= tol) vLines.push((a[1] + b[1]) / 2);        // a wall along u: one v line
    else if (Math.abs(du) / len <= tol) uLines.push((a[0] + b[0]) / 2);   // a wall along v: one u line
    else return null;                                                     // a slanted wall: not this kind of house
  }
  const us = merge(uLines); const vs = merge(vLines);
  if (us.length < 2 || vs.length < 2 || us.length > MAX_LINES || vs.length > MAX_LINES) return null;
  const nu = us.length - 1; const nv = vs.length - 1;
  const inside = new Uint8Array(nu * nv); let total = 0;
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    if (inRing(uv, (us[i] + us[i + 1]) / 2, (vs[j] + vs[j + 1]) / 2)) { inside[i * nv + j] = 1; total += (us[i + 1] - us[i]) * (vs[j + 1] - vs[j]); }
  }
  if (!(total > 0)) return null;
  const mainR = largestRect(us, vs, (i, j) => inside[i * nv + j] === 1);
  if (!mainR) return null;
  const taken = new Uint8Array(nu * nv);
  const take = (r) => { for (let i = r.i0; i < r.i1; i++) for (let j = r.j0; j < r.j1; j++) taken[i * nv + j] = 1; };
  take(mainR);
  const rect = (r) => ({ u0: us[r.i0], u1: us[r.i1], v0: vs[r.j0], v1: vs[r.j1] });
  const M = rect(mainR);
  const wingRects = []; let covered = mainR.area;
  while (wingRects.length < MAX_WINGS) {
    const r = largestRect(us, vs, (i, j) => inside[i * nv + j] === 1 && !taken[i * nv + j]);
    if (!r) break;
    const w = rect(r);
    if (r.area < WING_MIN_AREA_M2 || Math.min(w.u1 - w.u0, w.v1 - w.v0) < WING_MIN_SIDE_M) break;
    take(r); wingRects.push(w); covered += r.area;
  }
  if (!wingRects.length || covered / total < MIN_COVER) return null;

  // the main roof: its ridge along its longer side
  const mainAlongU = M.u1 - M.u0 >= M.v1 - M.v0;
  const world = (u0, u1, v0, v1, alongU, p) => {
    const cu = (u0 + u1) / 2; const cv = (v0 + v1) / 2;
    return {
      cx: cx + cu * ux + cv * vx, cy: cy + cu * uy + cv * vy,
      ux: alongU ? ux : vx, uy: alongU ? uy : vy,
      length: alongU ? u1 - u0 : v1 - v0, width: alongU ? v1 - v0 : u1 - u0, pitch: p,
    };
  };
  const main = world(M.u0, M.u1, M.v0, M.v1, mainAlongU, pitch);
  const mainRise = Math.tan((pitch * Math.PI) / 180) * (main.width / 2);
  const eps = MERGE_M * 1.5;
  const wings = [];
  for (const w of wingRects) {
    let { u0, u1, v0, v1 } = w; let alongU; let depth; let joined = false;
    const overlapsU = Math.min(u1, M.u1) - Math.max(u0, M.u0) > 0.5; const overlapsV = Math.min(v1, M.v1) - Math.max(v0, M.v0) > 0.5;
    // which side of the main body the wing stands on; its ridge runs away from that side, and its inner end goes in
    // as far as the main ridge (on a long side) or a little under the main roof (on an end)
    const side = overlapsU && v0 >= M.v1 - eps ? '+v' : overlapsU && v1 <= M.v0 + eps ? '-v' : overlapsV && u0 >= M.u1 - eps ? '+u' : overlapsV && u1 <= M.u0 + eps ? '-u' : null;
    // (it runs in only where its whole width stands against the main body: a wing hanging past the body's corner would
    // carry its roof through the open air beside the house; such a wing keeps its own rectangle)
    if (side === '+v' || side === '-v') {
      alongU = false; depth = v1 - v0;
      if (u0 >= M.u0 - eps && u1 <= M.u1 + eps) {
        const inTo = mainAlongU ? (M.v0 + M.v1) / 2 : (side === '+v' ? M.v1 - INTO_END_M : M.v0 + INTO_END_M);
        if (side === '+v') v0 = Math.min(v0, inTo); else v1 = Math.max(v1, inTo);
        joined = true;
      }
    } else if (side === '+u' || side === '-u') {
      alongU = true; depth = u1 - u0;
      if (v0 >= M.v0 - eps && v1 <= M.v1 + eps) {
        const inTo = mainAlongU ? (side === '+u' ? M.u1 - INTO_END_M : M.u0 + INTO_END_M) : (M.u0 + M.u1) / 2;
        if (side === '+u') u0 = Math.min(u0, inTo); else u1 = Math.max(u1, inTo);
        joined = true;
      }
    } else { alongU = u1 - u0 >= v1 - v0; depth = Math.max(u1 - u0, v1 - v0); }   // (on another wing: a roof of its own)
    if (depth < WING_MIN_DEPTH_M) continue;
    const span = alongU ? v1 - v0 : u1 - u0;
    // (never higher than the main roof: a wide wing gets a flatter roof)
    const rise = Math.tan((pitch * Math.PI) / 180) * (span / 2);
    const p = rise > mainRise * 0.95 ? (Math.atan((mainRise * 0.95) / (span / 2)) * 180) / Math.PI : pitch;
    // (joined: its inner end lies under the main roof. One that is not gets a hipped roof where it is built: a gable
    // there would stand as a bare wall triangle over the main roof's eaves)
    wings.push({ ...world(u0, u1, v0, v1, alongU, p), joined });
  }
  if (!wings.length) return null;
  return { main, wings, cover: covered / total };
}
