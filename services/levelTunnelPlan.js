// A chunked level's long tunnels, planned once for the whole level (services/chunkedExport.js). Each chunk plans the
// tunnels it sees on its own cut: where a tunnel runs out of the chunk's grid (a "free end") the planner only knows
// "under the ground there", and for a tunnel under a mountain that is hundreds of metres over the tunnel's real
// line. The level knows more: both portals of every tunnel that lies inside it, and the ground at them. A bored
// tunnel's road is the straight grade between its portals, so that line is worked out once, from the level's
// overview, and every chunk takes its free ends from it. The chunks' pieces then lie on one line whatever each of
// them sees.
//
// Positions are lat/lng; heights absolute metres.
import { metresPerDegree } from './mapFrame.js';

export const PLAN_JOIN_M = 2;        // tunnel ways whose ends are this near are one tunnel
export const PLAN_REACH_M = 4;       // a point this near a planned tunnel's line is on it
const CELL_M = 32;

// a way's id as OSM has it (the export splits ways into pieces named <id>_seg_<n>)
export const wayId = (id) => String(id ?? '').replace(/^way\//, '').replace(/_seg_\d+$/, '');

// The height of solved lines ([[{ x, y, z }]]) at the point of them nearest p, or null when p is not within reach of one.
function solvedZ(lines, p) {
  let best = PLAN_REACH_M * PLAN_REACH_M * 4; let z = null;
  for (const line of lines) for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]; const b = line[i + 1]; const ux = b.x - a.x; const uy = b.y - a.y; const L2 = ux * ux + uy * uy;
    const f = L2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ux + (p.y - a.y) * uy) / L2)) : 0;
    const d = (a.x + ux * f - p.x) ** 2 + (a.y + uy * f - p.y) ** 2;
    if (d <= best) { best = d; z = a.z + (b.z - a.z) * f; }
  }
  return z;
}

/**
 * The planned tunnels that some chunk's grid cuts: a tunnel with points both well inside a chunk's window and at or
 * past its edge. windows: [{ x0, y0, x1, y1 }] in the plan's metres; edgeM: how near the edge counts as cut (the
 * export's own test for an end cut by the map's edge, 3 m).
 */
export function tunnelsCutBy(tunnels, windows, edgeM = 3) {
  return tunnels.filter((t) => windows.some((w) => {
    let inside = false; let out = false;
    for (const p of t.pts) {
      if (p.x > w.x0 + edgeM && p.x < w.x1 - edgeM && p.y > w.y0 + edgeM && p.y < w.y1 - edgeM) inside = true; else out = true;
      if (inside && out) return true;
    }
    return false;
  }));
}

/**
 * Square windows of the map to solve the cut tunnels in, each whole with `reachM` round it (its approach roads are
 * followed out 300 m): [{ x0, y0 (its lowest corner), size, tunnels: [...] }].
 * The longest first; a window grows to take the next tunnel in when that is less ground than a window of its own. One longer than
 * maxM - 2 reachM gets none (the result's `none`). lo, hi: the map's extent on both axes (windows stay on the map).
 * Any one unit throughout (metres, or the map's pixels).
 */
export function verdictWindows(cut, { reachM = 350, maxM = 4096, lo = -Infinity, hi = Infinity } = {}) {
  // (what a tunnel needs: its box with the reach round it)
  const need = (t) => { let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity; for (const p of t.pts) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; } return [x0 - reachM, y0 - reachM, x1 + reachM, y1 + reachM]; };
  const side = (b) => Math.ceil(Math.max(b[2] - b[0], b[3] - b[1]));
  const wins = []; const none = [];
  for (const t of [...cut].sort((a, b) => b.length - a.length)) {
    const b = need(t); const own = side(b);
    if (own > maxM) { none.push(t); continue; }
    // (a window already made grows to take this tunnel in when that is less ground to solve than a window of its
    // own: Chicago's 35 cut tunnels made seven windows over much the same blocks, 25 million pixels solved for a
    // union of 11)
    let best = null; let bestGrow = own * own;
    for (const w of wins) {
      const u = [Math.min(w.box[0], b[0]), Math.min(w.box[1], b[1]), Math.max(w.box[2], b[2]), Math.max(w.box[3], b[3])];
      const su = side(u); if (su > maxM) continue;
      const grow = su * su - side(w.box) ** 2;
      if (grow < bestGrow) { bestGrow = grow; best = { w, u }; }
    }
    if (best) { best.w.box = best.u; best.w.tunnels.push(t); } else wins.push({ box: b, tunnels: [t] });
  }
  // (each a square centred on what it holds, moved back onto the map where it would hang over its edge)
  const out = wins.map((w) => {
    const size = side(w.box); const clamp = (v) => Math.max(lo, Math.min(hi - size, v));
    return { x0: clamp(Math.floor((w.box[0] + w.box[2]) / 2 - size / 2)), y0: clamp(Math.floor((w.box[1] + w.box[3]) / 2 - size / 2)), size, tunnels: w.tunnels };
  });
  out.none = none;
  return out;
}

const isTunnel = (tags = {}) => { const t = String(tags.tunnel ?? '').toLowerCase(); return t === 'yes'; };
const isBridge = (tags = {}) => { const b = String(tags.bridge ?? '').toLowerCase(); return !!b && b !== 'no'; };

/**
 * The plan: { tunnels: [{ pts: [{ x, y }] (metres east / north of the level's centre), s (metres along), length,
 * z0, z1 (the ground at its two ends), whole (both ends are real ends: not cut at the level's edge), ids (its
 * ways'), verdict and solved (see setVerdicts) }],
 * zAt(lat, lng) -> z | null (the planned road height at a point on a planned tunnel),
 * setVerdicts(results), verdictForWays(ids) -> the level's verdict for a tunnel | null }.
 * features: the level's map features (roads and railways with tags and geometry [{ lat, lng }]); groundAt(lat, lng):
 * the level's ground (its overview), or null where there is none; center: the level's centre; inLevel(lat, lng):
 * false for a point at or past the level's edge (a tunnel cut there has no portal to plan from); edgeProbeM: how far
 * past a tunnel's end that is asked; drawn(feature): whether the export builds this way at all (a footpath's tunnel,
 * an underground railway: not; such a tunnel is planned, as its line costs nothing, but needs no verdict).
 */
export function planLevelTunnels(features, { center, groundAt, inLevel = () => true, minLength = 0, edgeProbeM = 0, drawn = () => true } = {}) {
  const k = metresPerDegree(center.lat);
  const xy = (p) => ({ x: (p.lng - center.lng) * k.lng, y: (p.lat - center.lat) * k.lat });
  // the tunnel ways, as lines in metres
  const parts = [];
  for (const f of features || []) {
    const g = f?.geometry; const tags = f?.tags || {};
    if (!Array.isArray(g) || g.length < 2 || !isTunnel(tags) || isBridge(tags)) continue;
    if (f.type !== 'road' && f.type !== 'railway') continue;
    // (a road tunnel and a railway tunnel never chain; nor do roads of different layers)
    parts.push({ pts: g.map(xy), ll: g, kind: f.type, layer: String(tags.layer ?? ''), used: false, id: f.id, drawn: !!drawn(f) });
  }
  // chained end to end (a tunnel is often several ways: a change of name, of lanes, of speed limit)
  const near = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= PLAN_JOIN_M * PLAN_JOIN_M;
  const chains = [];
  for (const p of parts) {
    if (p.used) continue;
    p.used = true;
    let pts = p.pts.slice(); let ll = p.ll.slice(); const ids = [p.id]; let isDrawn = p.drawn;
    for (let grew = true; grew;) {
      grew = false;
      for (const q of parts) {
        if (q.used || q.kind !== p.kind || q.layer !== p.layer) continue;
        const a = pts[0]; const b = pts[pts.length - 1]; const c = q.pts[0]; const d = q.pts[q.pts.length - 1];
        // (only where exactly two ends meet: a ramp joining inside a tunnel does not make the line fork)
        const add = near(b, c) ? [pts.concat(q.pts.slice(1)), ll.concat(q.ll.slice(1))]
          : near(b, d) ? [pts.concat(q.pts.slice(0, -1).reverse()), ll.concat(q.ll.slice(0, -1).reverse())]
            : near(a, d) ? [q.pts.slice(0, -1).concat(pts), q.ll.slice(0, -1).concat(ll)]
              : near(a, c) ? [q.pts.slice(1).reverse().concat(pts), q.ll.slice(1).reverse().concat(ll)] : null;
        if (!add) continue;
        [pts, ll] = add; q.used = true; grew = true; ids.push(q.id); isDrawn = isDrawn || q.drawn;
      }
    }
    chains.push({ pts, ll, kind: p.kind, ids, drawn: isDrawn });
  }
  const tunnels = [];
  for (const c of chains) {
    const s = [0]; for (let i = 1; i < c.pts.length; i++) s.push(s[i - 1] + Math.hypot(c.pts[i].x - c.pts[i - 1].x, c.pts[i].y - c.pts[i - 1].y));
    const length = s[s.length - 1]; if (!(length > minLength)) continue;
    const a = c.ll[0]; const b = c.ll[c.ll.length - 1];
    // (an end is a real end when the level goes on past it: tested edgeProbeM farther along the tunnel's own
    // direction, since a way cut at the level's edge ends exactly on it)
    const past = (i, j) => { const p = c.pts[i]; const q = c.pts[j]; const d = Math.hypot(p.x - q.x, p.y - q.y) || 1; const e = { x: p.x + ((p.x - q.x) / d) * edgeProbeM, y: p.y + ((p.y - q.y) / d) * edgeProbeM }; return { lat: center.lat + e.y / k.lat, lng: center.lng + e.x / k.lng }; };
    const pa = past(0, 1); const pb = past(c.pts.length - 1, c.pts.length - 2);
    const whole = inLevel(pa.lat, pa.lng) && inLevel(pb.lat, pb.lng);
    const z0 = groundAt(a.lat, a.lng); const z1 = groundAt(b.lat, b.lng);
    // (a tunnel cut at the level's edge, or with no ground known at an end: not planned, the chunks' own rule holds)
    if (!whole || !Number.isFinite(z0) || !Number.isFinite(z1)) continue;
    // (verdict: built or left on the ground, and solved: its road's line where built, both set by the level from a
    // solve of the whole tunnel: setVerdicts below)
    tunnels.push({ pts: c.pts, s, length, z0, z1, whole, kind: c.kind, ids: c.ids.map(wayId), drawn: c.drawn, verdict: null, solved: null });
  }
  // a grid over the planned lines' pieces
  const grid = new Map(); const key = (cx, cy) => cx * 73856093 ^ cy * 19349663;
  tunnels.forEach((t, ti) => {
    for (let i = 0; i + 1 < t.pts.length; i++) {
      const a = t.pts[i]; const b = t.pts[i + 1];
      const x0 = Math.floor((Math.min(a.x, b.x) - PLAN_REACH_M) / CELL_M); const x1 = Math.floor((Math.max(a.x, b.x) + PLAN_REACH_M) / CELL_M);
      const y0 = Math.floor((Math.min(a.y, b.y) - PLAN_REACH_M) / CELL_M); const y1 = Math.floor((Math.max(a.y, b.y) + PLAN_REACH_M) / CELL_M);
      for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) { const kk = key(cx, cy); let l = grid.get(kk); if (!l) { l = []; grid.set(kk, l); } l.push(ti, i); }
    }
  });
  // the planned tunnel a point lies on, and how far along: { t, z } or null
  const at = (lat, lng) => {
    const p = xy({ lat, lng }); const l = grid.get(key(Math.floor(p.x / CELL_M), Math.floor(p.y / CELL_M))); if (!l) return null;
    let best = PLAN_REACH_M * PLAN_REACH_M; let z = null; let on = null;
    for (let j = 0; j < l.length; j += 2) {
      const t = tunnels[l[j]]; const i = l[j + 1]; const a = t.pts[i]; const b = t.pts[i + 1];
      const ux = b.x - a.x; const uy = b.y - a.y; const L2 = ux * ux + uy * uy;
      const f = L2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ux + (p.y - a.y) * uy) / L2)) : 0;
      const d = (a.x + ux * f - p.x) ** 2 + (a.y + uy * f - p.y) ** 2;
      if (d <= best) { best = d; const along = t.s[i] + (t.s[i + 1] - t.s[i]) * f; z = t.z0 + ((t.z1 - t.z0) * along) / t.length; on = t; }
    }
    if (!on) return null;
    // (a tunnel solved whole for its verdict: the height of that solve's own line at the point, not the straight
    // grade between the ground at its two ends. The solve has the approaches, the cover and the dig in it.)
    const sz = on.solved ? solvedZ(on.solved, p) : null;
    return { t: on, z: sz ?? z, solved: sz !== null };
  };
  const zAt = (lat, lng) => at(lat, lng)?.z ?? null;
  // ── the verdict: built or left on the ground, once for the whole tunnel ──
  // A chunk whose grid cuts a tunnel sees one end of it. The tests that need both ends pass by default there (how
  // deep a cut-and-cover box's trenches dig, how much of the road is under ground), and the chunk built what the
  // whole map leaves on the ground: Chicago's station tracks, 1.7 km in 33 ways, bored for 963 m by one chunk, the
  // streets over them on decks 8 m up (2026-12-08). The level solves each such tunnel once, whole, with the export's
  // own road and tunnel steps on a window of the map round it (services/exportBeamNGLevel.js), and every chunk takes
  // that verdict for the tunnel's ways.
  const byWay = new Map();
  /**
   * Takes one whole solve's results: built: [{ ids: [way ids], kind, line: [{ lat, lng, z }] }], left: [{ ids,
   * reason }]; only: the planned tunnels this solve saw whole (others it happened to hold are not taken: cut by its
   * own edge, they are no better than a chunk's). Returns how many planned tunnels got a verdict.
   */
  const setVerdicts = ({ built = [], left = [], only = tunnels } = {}) => {
    const seen = new Map();
    for (const b of built) for (const id of b.ids || []) { const k = wayId(id); const e = seen.get(k) || { built: 0, left: 0 }; e.built++; e.kind = b.kind; e.low = !!b.low; (e.lines ||= new Set()).add(b.line); seen.set(k, e); }
    for (const l of left) for (const id of l.ids || []) { const k = wayId(id); const e = seen.get(k) || { built: 0, left: 0 }; e.left++; e.reason = l.reason; seen.set(k, e); }
    let n = 0;
    for (const t of only) {
      if (t.verdict) continue;
      const es = t.ids.map((id) => seen.get(id)).filter(Boolean);
      if (!es.length) continue;
      const nb = es.filter((e) => e.built && !e.left).length; const nl = es.filter((e) => e.left && !e.built).length;
      // (ways of one planned tunnel that the solve treated differently, part built and part left: no verdict, each
      // chunk decides as before)
      if (nb && nl) { t.verdict = null; t.mixed = true; continue; }
      if (!nb && !nl) continue;
      if (nb) {
        const e = es.find((q) => q.built);
        t.verdict = { built: true, kind: e.kind, low: !!e.low };
        // (the solve's lines in the plan's metres: one planned tunnel can be several solved ones end to end)
        const lines = [...new Set(es.flatMap((q) => [...(q.lines || [])]))].filter(Boolean)
          .map((l) => l.map((q) => ({ ...xy(q), z: q.z })).filter((q) => Number.isFinite(q.z))).filter((l) => l.length > 1);
        t.solved = lines.length ? lines : null;
      } else t.verdict = { built: false, reason: es.find((q) => q.left).reason };
      for (const id of t.ids) byWay.set(id, t);
      n++;
    }
    return n;
  };
  /** The level's verdict for a tunnel of these ways: { built, kind | reason, length } or null (none made). */
  const verdictForWays = (ids) => {
    for (const id of ids || []) { const t = byWay.get(wayId(id)); if (t?.verdict) return { ...t.verdict, length: t.length }; }
    return null;
  };
  /**
   * The height of the level's own solve of the tunnel these ways belong to, at a point on it: z | null. By way, not
   * by place alone: a road tunnel and a railway's can lie 1.5 m apart for a kilometre (Chicago, Carroll Avenue).
   */
  const solvedZForWays = (ids, lat, lng) => {
    const p = xy({ lat, lng });
    for (const id of ids || []) { const t = byWay.get(wayId(id)); if (t?.solved) { const z = solvedZ(t.solved, p); if (z !== null) return z; } }
    return null;
  };
  return { tunnels, zAt, setVerdicts, verdictForWays, solvedZForWays };
}
