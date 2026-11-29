// A divided road's two carriageways drawn side by side, not over each other.
//
// OSM maps each direction of a divided road as its own one-way line, down the middle of that carriageway.
// Where the median is narrow (a bridge's twin decks, an urban motorway) the two lines are often closer than
// the widths we draw for them (lanes + shoulders): the asphalt overlapped, a deck's parapet and girders
// stood on the other carriageway's edge lane, a suspension bridge's median barrier and hangers came down
// on a lane (the Golden Gate, Wellington's motorway, the Rainbow Bridge approaches).
//
// For each one-way road running alongside another for most of its length (ALONGSIDE of its samples, the
// lines parallel), closer than their drawn widths together: its carriageway is capped so the two meet at
// a line between them (each a share by its own width, GAP_M apart), written as mapng:carriageway_max
// (roadWidth.js: a cap only; shoulders and parking give way first, then the lanes; the cap never under
// LANE_MIN_M a lane). Not where OSM gives a width, nor a short overlap (a fork's branches: their joint handles those).
// Pure: features in, features out.

import { placementShift, placementShiftAt } from './lanePlacement.js';
import { estimateRoadCrossSection, isOneWayRoad } from './roadWidth.js';
import { fastHypot } from './fastMath.js';

const CLASSES = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link', 'unclassified', 'residential']);
const STEP_M = 5;               // samples along a road
const END_SKIP_M = 8;           // ... clear of its ends (junctions, forks)
const PARALLEL_COS = 0.95;      // lines this parallel (either direction)
const REACH_M = 3;              // a twin within the drawn widths together + this: alongside
const ALONGSIDE = 0.6;          // ... in at least this share of the samples
const OVERLAP = 0.5;            // overlapping in at least this share: capped
const QUANTILE = 0.25;          // the cap from the narrower quarter of the overlapping samples
const GAP_M = 0.2;              // the two carriageways' edges this far apart
const LANE_MIN_M = 3.0;         // never narrower than this per lane
const DEFAULT_LANES = 2;
const M_PER_DEG = 111320;

function lanesOf(tags) {
  const n = parseInt(tags?.lanes, 10);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_LANES;
}

/** { features, fitted: [{ id, width, before }] } */
export function fitTwinCarriageways(features) {
  const list = Array.isArray(features) ? features : [];
  const cands = [];
  list.forEach((f, idx) => {
    const t = f?.tags;
    if (f?.type !== 'road' || !Array.isArray(f.geometry) || f.geometry.length < 2 || !t) return;
    if (!CLASSES.has(t.highway) || !isOneWayRoad(t) || t.width || t.area === 'yes' || t.junction === 'roundabout') return;
    // (nor where the lanes' widths are mapped, width:lanes and its :start / :end: the mapper said how wide it is. A 9 m
    // carriageway tagged lane by lane was capped to 6 m beside its twin (thecoachtoma, Discord 2026-11-29))
    if (Object.keys(t).some((k) => /^width:lanes(:|$)/.test(k))) return;
    cands.push({ idx, f });
  });
  if (cands.length < 2) return { features: list, fitted: [] };
  const lat0 = cands[0].f.geometry[0].lat;
  const kx = M_PER_DEG * Math.cos((lat0 * Math.PI) / 180);
  const CELL = 40;
  const grid = new Map();
  for (const c of cands) {
    c.xy = c.f.geometry.map((p) => [p.lng * kx, p.lat * M_PER_DEG]);
    // (the widest it is drawn, rural shoulders: the cap only ever narrows it)
    const cs = estimateRoadCrossSection(c.f.tags, c.f.tags.highway, true, { urban: false });
    c.half = cs.carriagewayHalfWidth;
    // (where the carriageway's middle stands off the line, placement tags (lanePlacement.js; left of the way positive):
    // a way mapped along its median edge, placement=left_of:1, reaches nothing toward its twin. Taken as the middle,
    // the two overlapped on paper and were capped (thecoachtoma's Pramonės pr., Discord 2026-11-29))
    c.shift = placementShift(c.f.tags, { half: cs.drivingHalfWidth, extraShift: (cs.leftExtra - cs.rightExtra) / 2 });
    c.cum = [0]; for (let i = 1; i < c.f.geometry.length; i++) { const a = c.f.geometry[i - 1]; const b = c.f.geometry[i]; c.cum.push(c.cum[i - 1] + fastHypot((b.lng - a.lng) * kx, (b.lat - a.lat) * M_PER_DEG)); }
    c.xy.forEach((p, i) => {
      if (i + 1 >= c.xy.length) return;
      const q = c.xy[i + 1];
      for (let gx = Math.floor(Math.min(p[0], q[0]) / CELL); gx <= Math.floor(Math.max(p[0], q[0]) / CELL); gx++) {
        for (let gy = Math.floor(Math.min(p[1], q[1]) / CELL); gy <= Math.floor(Math.max(p[1], q[1]) / CELL); gy++) {
          const k = `${gx},${gy}`;
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push([c, i]);
        }
      }
    });
  }
  const out = list.slice();
  const fitted = [];
  for (const a of cands) {
    // samples along a, clear of its ends
    const S = [0]; for (let i = 1; i < a.xy.length; i++) S.push(S[i - 1] + fastHypot(a.xy[i][0] - a.xy[i - 1][0], a.xy[i][1] - a.xy[i - 1][1]));
    const total = S[S.length - 1];
    if (total < 2 * END_SKIP_M + STEP_M) continue;
    let n = 0; let along = 0; const caps = [];
    let seg = 0;
    for (let s = END_SKIP_M; s <= total - END_SKIP_M; s += STEP_M) {
      while (seg + 1 < S.length - 1 && S[seg + 1] < s) seg++;
      const p0 = a.xy[seg]; const p1 = a.xy[seg + 1];
      const L = (S[seg + 1] - S[seg]) || 1;
      const t = (s - S[seg]) / L;
      const p = [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t];
      const u = [(p1[0] - p0[0]) / L, (p1[1] - p0[1]) / L];
      n++;
      // the nearest parallel line of another candidate
      let best = null;
      const seen = new Set();
      for (const [b, i] of grid.get(`${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`) || []) {
        if (b === a || seen.has(`${b.idx}:${i}`)) continue;
        seen.add(`${b.idx}:${i}`);
        const q0 = b.xy[i]; const q1 = b.xy[i + 1];
        const vx = q1[0] - q0[0]; const vy = q1[1] - q0[1]; const L2 = vx * vx + vy * vy || 1e-9; const Lb = Math.sqrt(L2);
        if (Math.abs((vx * u[0] + vy * u[1]) / Lb) < PARALLEL_COS) continue;
        const raw = ((p[0] - q0[0]) * vx + (p[1] - q0[1]) * vy) / L2;
        if (raw < 0 || raw > 1) continue;
        const d = fastHypot(q0[0] + vx * raw - p[0], q0[1] + vy * raw - p[1]);
        if (!best || d < best.d) {
          // (which side each lies on of the other, for the reach toward it)
          const qx = q0[0] + vx * raw; const qy = q0[1] + vy * raw;
          const bLeftOfA = u[0] * (qy - p[1]) - u[1] * (qx - p[0]) > 0;
          const aLeftOfB = vx * (p[1] - qy) - vy * (p[0] - qx) > 0;
          const bTotal = b.cum[b.cum.length - 1] || 1;
          best = { d, b, bLeftOfA, aLeftOfB, bShare: (b.cum[i] + raw * (b.cum[i + 1] - b.cum[i])) / bTotal };
        }
      }
      if (!best) continue;
      // (each carriageway's reach from its line toward the other: its half width, less or more its placement shift)
      const oa = placementShiftAt(a.shift, s / total); const ob = placementShiftAt(best.b.shift, best.bShare);
      const reachA = Math.max(0, best.bLeftOfA ? a.half + oa : a.half - oa);
      const reachB = Math.max(0, best.aLeftOfB ? best.b.half + ob : best.b.half - ob);
      if (best.d > reachA + reachB + REACH_M) continue;
      along++;
      // (capped so its reach fits its share of the space between, GAP_M apart. A narrower carriageway keeps its line at
      // the same place across its lanes, so its reach shrinks in proportion to its width: the width times share / reach.
      // Centred that is the old 2 x share; with the line on its far edge, the share itself)
      if (best.d < reachA + reachB && reachA > 0) caps.push(2 * a.half * Math.max(0, best.d * (reachA / (reachA + reachB)) - GAP_M / 2) / reachA);
    }
    if (!n || along / n < ALONGSIDE || caps.length / n < OVERLAP) continue;
    caps.sort((x, y) => x - y);
    let cap = caps[Math.floor(QUANTILE * (caps.length - 1))];
    cap = Math.max(cap, lanesOf(a.f.tags) * LANE_MIN_M);
    if (cap >= 2 * a.half - 0.05) continue;
    out[a.idx] = { ...a.f, tags: { ...a.f.tags, 'mapng:carriageway_max': cap.toFixed(1) } };
    fitted.push({ id: a.f.id ?? null, width: +cap.toFixed(1), before: +(2 * a.half).toFixed(1) });
  }
  return { features: out, fitted };
}
