// Round the outlines of paved areas (thecoachtoma, 2026-12-02: "an option to apply smoothing to pavement areas ...
// line interpolation like on road curves ... if you got a round area you need way too many nodes in osm"; the user:
// add it as a choice). Map data > Round paved area outlines (PAVED_AREAS_ROUNDED_KEY), off by default.
//
// A pedestrian square, a footway or path drawn as an area, a place=square: each corner that reads as part of a
// curve becomes a circular arc tangent to both sides, as roadCurves.js does for road lines. A corner stays as
// mapped when it is a real corner: sharper than CURVE_MAX_DEG (a kerb corner, a building line; a gentler one up to
// CHAIN_MAX_DEG only when a neighbour turns the same way, as on a sparsely mapped circle), or a node another feature
// uses (a path or road joining the area). An arc never passes more than MAX_CUT_M from the mapped corner and takes
// at most half of each side, so a run of curve corners becomes a chain of arcs meeting at the sides' midpoints.
// Runs once at Generate on the OSM features, so the game texture, the ground materials, the preview and the export's
// square meshes all follow the same outline. Road outlines (area:highway=<road class>, traffic islands) stay as
// drawn: the road widths are measured from them (kerbWidths.js).

export const PAVED_AREAS_ROUNDED_KEY = 'mapng_pavedAreasRounded';
export const pavedAreasRounded = () => {
  try { return globalThis.localStorage?.getItem(PAVED_AREAS_ROUNDED_KEY) === 'true'; } catch { return false; }
};

export const CURVE_MAX_DEG = 40;    // a corner turning up to this much is part of a curve
export const CHAIN_MAX_DEG = 70;    // up to this much, when a neighbouring corner turns the same way by CHAIN_MIN_DEG
const CHAIN_MIN_DEG = 15;
const MIN_DEG = 2;                  // gentler: as good as straight, left as it is
export const MAX_CUT_M = 2.5;       // the arc's farthest from the mapped corner
const ARC_STEP_DEG = 6;             // one point on an arc per this much turn

const PAVED_HIGHWAY_AREAS = new Set(['pedestrian', 'footway', 'path', 'cycleway', 'bridleway']);

/** Is this feature a paved area whose outline may be rounded? */
export function isPavedOutline(f) {
  const t = f?.tags; const g = f?.geometry;
  if (!t || !Array.isArray(g) || g.length < 4) return false;
  if (PAVED_HIGHWAY_AREAS.has(t['area:highway'])) return true;
  if (t.area === 'yes' && PAVED_HIGHWAY_AREAS.has(t.highway)) return true;
  return t.place === 'square';
}

const keyOf = (p) => `${p.lat},${p.lng}`;
const isClosed = (r) => r.length > 1 && r[0].lat === r[r.length - 1].lat && r[0].lng === r[r.length - 1].lng;
const openRing = (r) => (isClosed(r) ? r.slice(0, -1) : r.slice());

/**
 * The arcs for one paved ring: Map key -> { prev, next, pts } for each corner rounded (pts from the tangent point on
 * the side from `prev` to the one on the side to `next`, lat/lng). `free(key, prevKey, nextKey)`: may this corner
 * move. Corners a ring visits twice stay.
 */
export function ringArcs(ring, free = () => true) {
  const pts = openRing(ring);
  const n = pts.length; const arcs = new Map();
  if (n < 3) return arcs;
  const lat0 = pts[0].lat; const lng0 = pts[0].lng;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180); const ky = 111132;
  const P = pts.map((p) => [(p.lng - lng0) * kx, (p.lat - lat0) * ky]);
  const back = ([x, y]) => ({ lat: lat0 + y / ky, lng: lng0 + x / kx });
  const K = pts.map(keyOf);
  const visits = new Map(); for (const k of K) visits.set(k, (visits.get(k) || 0) + 1);
  const turn = new Float64Array(n); const len = new Float64Array(n);   // len[i]: side i -> i+1
  for (let i = 0; i < n; i++) { const a = P[i]; const b = P[(i + 1) % n]; len[i] = Math.hypot(b[0] - a[0], b[1] - a[1]); }
  for (let i = 0; i < n; i++) {
    const a = P[(i - 1 + n) % n]; const b = P[i]; const c = P[(i + 1) % n];
    const ux = b[0] - a[0]; const uy = b[1] - a[1]; const vx = c[0] - b[0]; const vy = c[1] - b[1];
    turn[i] = (len[(i - 1 + n) % n] > 1e-6 && len[i] > 1e-6) ? Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy) : 0;
  }
  const deg = (r) => Math.abs((r * 180) / Math.PI);
  // (a neighbour that is itself a gentle turn the same way: a right angle beside it is a corner, not a curve)
  const sameWay = (i, j) => Math.sign(turn[i]) === Math.sign(turn[j]) && deg(turn[j]) >= CHAIN_MIN_DEG && deg(turn[j]) <= CHAIN_MAX_DEG;
  for (let i = 0; i < n; i++) {
    const d = deg(turn[i]); const ip = (i - 1 + n) % n; const inx = (i + 1) % n;
    if (d < MIN_DEG || visits.get(K[i]) > 1) continue;
    if (!(d <= CURVE_MAX_DEG || (d <= CHAIN_MAX_DEG && (sameWay(i, ip) || sameWay(i, inx))))) continue;
    if (!free(K[i], K[ip], K[inx])) continue;
    const a = P[ip]; const b = P[i]; const c = P[inx];
    const L1 = len[ip]; const L2 = len[i];
    const u = [(b[0] - a[0]) / L1, (b[1] - a[1]) / L1];
    const h = Math.abs(turn[i]) / 2;
    // (tangent length: half of each side at most, and no farther from the corner than MAX_CUT_M)
    const tCut = (MAX_CUT_M * Math.tan(h)) / (1 / Math.cos(h) - 1);
    const t = Math.min(L1 / 2, L2 / 2, tCut);
    const R = t / Math.tan(h);
    const T1 = [b[0] - u[0] * t, b[1] - u[1] * t];
    const s = Math.sign(turn[i]);
    const nrm = s > 0 ? [-u[1], u[0]] : [u[1], -u[0]];
    const C = [T1[0] + nrm[0] * R, T1[1] + nrm[1] * R];
    const a0 = Math.atan2(T1[1] - C[1], T1[0] - C[0]);
    const steps = Math.max(2, Math.ceil(deg(turn[i]) / ARC_STEP_DEG));
    const arc = [];
    for (let k = 0; k <= steps; k++) { const ang = a0 + (s * 2 * h * k) / steps; arc.push(back([C[0] + R * Math.cos(ang), C[1] + R * Math.sin(ang)])); }
    arcs.set(K[i], { prev: K[ip], next: K[inx], pts: arc });
  }
  return arcs;
}

/**
 * A ring with the arcs put in at the corners whose neighbours match (either way round). Returns { ring, used }.
 * `line`: an open line (a wall along the edge): no wrap round, its two ends as they are.
 */
export function applyArcs(ring, arcs, { line = false } = {}) {
  const pts = line ? ring.slice() : openRing(ring); const n = pts.length;
  if (n < 3 || !arcs.size) return { ring, used: 0 };
  const K = pts.map(keyOf);
  const out = []; let used = 0;
  for (let i = 0; i < n; i++) {
    const a = line && (i === 0 || i === n - 1) ? null : arcs.get(K[i]);
    const pk = K[(i - 1 + n) % n]; const nk = K[(i + 1) % n];
    if (a && a.prev === pk && a.next === nk) { out.push(...a.pts); used++; } else if (a && a.prev === nk && a.next === pk) { out.push(...a.pts.slice().reverse()); used++; } else out.push(pts[i]);
  }
  if (!used) return { ring, used: 0 };
  // (arcs meeting at a side's middle: one point there)
  const clean = [];
  const near = (p, q) => Math.abs(p.lat - q.lat) < 1e-7 && Math.abs(p.lng - q.lng) < 1e-7;
  for (const p of out) { const q = clean[clean.length - 1]; if (!q || !near(p, q)) clean.push(p); }
  if (line) return { ring: clean, used };
  if (clean.length > 2 && near(clean[0], clean[clean.length - 1])) clean.pop();
  if (isClosed(ring)) clean.push({ ...clean[0] });
  return { ring: clean, used };
}

/** One ring rounded on its own (every corner free unless `fixed(p)`): { ring, rounded }. */
export function roundRing(ring, fixed = () => false) {
  const byKey = new Map(openRing(ring).map((p) => [keyOf(p), p]));
  const arcs = ringArcs(ring, (k) => !fixed(byKey.get(k)));
  const r = applyArcs(ring, arcs);
  return { ring: r.ring, rounded: r.used };
}

// Features that take the paved area's curve where they run along its edge: areas (grass, land use, a basin, also one
// tagged as a wall round it) and walls and fences drawn as lines (the export lays a wall along a smoothed line anyway,
// lineSmoothing.js: one curve keeps wall and paving together). Never moved: a building's wall, a road's or path's
// node (roadCurves.js rounds those lines by their own rules), a line's two ends.
const isAreaRing = (f) => {
  const t = f?.tags || {}; const g = f?.geometry;
  if (!Array.isArray(g) || g.length < 4 || !isClosed(g)) return false;
  if (t.building || t['building:part'] || t.highway && t.area !== 'yes' && !t['area:highway']) return false;
  return true;
};
const isBarrierLine = (f) => {
  const t = f?.tags || {}; const g = f?.geometry;
  return !!t.barrier && !t.highway && !t.building && Array.isArray(g) && g.length >= 3 && !isClosed(g);
};

/**
 * The OSM features with every paved area's outline rounded (and its holes). A corner moves only when every other
 * feature on it runs along the same edge (the same corners either side): an area (grass, a parking lot, a basin) or
 * a wall or fence; those take the same arc, so nothing opens between them (a retaining wall round a fountain's basin
 * kept the whole curved edge of thecoachtoma's square as mapped, 2026-12-02). A corner on a building, on a road or
 * path, at a wall's end or where shared edges part stays as mapped.
 * Returns { features, stats: { considered, areas, corners, neighbours, kept } }.
 */
export function roundPavedAreas(features) {
  const list = Array.isArray(features) ? features : [];
  const paved = list.filter(isPavedOutline);
  const stats = { considered: paved.length, areas: 0, corners: 0, neighbours: 0, kept: 0 };
  if (!paved.length) return { features: list, stats };
  const pavedKeys = new Set();
  for (const f of paved) for (const ring of [f.geometry, ...(f.holes || [])]) for (const p of ring) pavedKeys.add(keyOf(p));
  // every other use of the paved areas' corners: { prev, next } on an area ring, or 'fixed'
  const uses = new Map();
  const note = (k, u) => { if (!uses.has(k)) uses.set(k, []); uses.get(k).push(u); };
  const others = [];
  for (const f of list) {
    if (!Array.isArray(f?.geometry)) continue;
    const pavedF = isPavedOutline(f); const ringF = pavedF || isAreaRing(f); const lineF = !ringF && isBarrierLine(f);
    let touches = false;
    for (const ring of [f.geometry, ...(f.holes || [])]) {
      const pts = ringF ? openRing(ring) : ring; const n = pts.length;
      for (let i = 0; i < n; i++) {
        const k = keyOf(pts[i]); if (!pavedKeys.has(k)) continue;
        touches = true;
        if (!ringF && !(lineF && i > 0 && i < n - 1)) { note(k, 'fixed'); continue; }
        note(k, { f, prev: keyOf(pts[(i - 1 + n) % n]), next: keyOf(pts[(i + 1) % n]) });
      }
    }
    if (touches && !pavedF && (ringF || lineF)) others.push(f);
  }
  const free = (k, pk, nk) => {
    for (const u of uses.get(k) || []) {
      if (u === 'fixed' || !((u.prev === pk && u.next === nk) || (u.prev === nk && u.next === pk))) { stats.kept++; return false; }
    }
    return true;
  };
  const arcs = new Map();
  for (const f of paved) for (const ring of [f.geometry, ...(f.holes || [])]) for (const [k, a] of ringArcs(ring, free)) if (!arcs.has(k)) arcs.set(k, a);
  if (!arcs.size) return { features: list, stats };
  const changed = new Map();
  for (const f of [...paved, ...others]) {
    const outer = applyArcs(f.geometry, arcs, { line: isBarrierLine(f) });
    let used = outer.used;
    const holes = f.holes ? f.holes.map((h) => { const r = applyArcs(h, arcs); used += r.used; return r.ring; }) : undefined;
    if (!used) continue;
    if (isPavedOutline(f)) { stats.areas++; stats.corners += used; } else stats.neighbours++;
    changed.set(f, { ...f, geometry: outer.ring, ...(holes ? { holes } : {}) });
  }
  return { features: list.map((f) => changed.get(f) || f), stats };
}
