// Bridges and the ground: roads sunk under decks, berms, approaches carried on, the bridges solved for the
// export, humps cut, abutments and embankments graded, pitches and drag strips levelled.
// Moved out of exportBeamNGLevel.js unchanged.
import { geoToWorldPoint, terrainGroundAt } from './terrainLookup.js';
import { part } from './tagModels.js';
import { getEffectiveRoadLayer, makeRoadNodeKey } from './roadNetwork.js';
import {
  solveBridgeDecks, deckHeightAt, liftFor, rampLength, rampLift, resample, RAMP_SHOULDER_M, RAMP_SIDE_SLOPE,
  PARAPET_W_M, DECK_MAX_GRADE, DECK_ROAD_CLEAR_M,
} from './beamngBridges.js';
import { nearestOnTunnel, isBoredTunnelTag, LINING_M } from './beamngTunnels.js';
import { planRaceways } from './racetracks.js';
import { estimateRoadCrossSection, isOneWayRoad } from './roadWidth.js';
import { fastHypot } from './fastMath.js';
import { getTerrainHeightAtWorldXY, distanceToLine, inRingXY } from './beamngExportBase.js';
import { shouldGenerateDecalRoads, HIGHWAY_STYLE, DEFAULT_ROAD_STYLE } from './beamngRoadStyles.js';
import { isBridgeRoad } from './beamngRoadLayers.js';
import { buildWaterLookup } from './beamngWaterLookup.js';
import { heightMapEditor } from './beamngHeightEdits.js';

/**
 * Bridge decks for the drawn road segments (services/beamngBridges.js):
 * Map segIndex → solved part ({ xy, z, half }), and the decks. A deck that
 * cannot clear what it crosses gets approach embankments raised into the
 * terrain (terrainData.heightMap is replaced by a raised copy, never edited
 * in place: it is shared with the app's own terrain), then all are re-solved.
 */
// Bare-earth (lidar) elevation has every bridge taken out: under it, a gap
// down to the ground, and the approach embankment ends in a cliff. Where OSM
// ends a bridge short of that cliff the approach road runs on in the gap and
// then climbs the cliff; the deck is carried on along it instead, to where
// the ground has come up (the real bridge is there).
const BERM_SEARCH_M = 30;       // how far past a bridge's end a cliff is looked for

const BERM_RISE_M = 2;          // a rise this steep within BERM_STEP_M is a cliff

const BERM_STEP_M = 4;

const BERM_MIN_M = 1.5;         // the berm top over the bridge's end

// Road classes a deck always clears (never a junction at grade by its
// abutment): VA 337 over I-264, Norfolk, came down onto the freeway
const MAJOR_UNDER_ROADS = new Set(['motorway', 'trunk', 'primary']);

const AT_GRADE_REACH_M = 12;     // as beamngBridges: a minor road met this near an abutment is at grade

                                 // (unless it passes through: no junction of its own near the crossing)

// Roads sunk under decks (sinkRoadsUnderDecks): the drop tapers off along
// the road at SINK_GRADE, the cutting's floor its carriageway + shoulders,
// 1:1 sides up to the ground.
const SINK_GRADE = 0.04;

const SINK_GRADE_MAX = 0.06;    // steeper where a junction is near, never more

const SINK_MAX_M = 7;

const SINK_MIN_M = 1.0;         // a deck short by less than this is left (a gentle dip looked like a ramp)

const SINK_SHOULDER_M = 1.5;

/** Where polylines a and b cross in plan: [[x, y]]. */
export function planCrossingPoints(a, b) {
  const out = [];
  // (points read by index, and segment pairs whose boxes lie more than a micrometre apart skipped: they cannot
  // cross, the margin far over any rounding. It ran for every pair of roads near each other in a city)
  const GAP = 1e-6;
  for (let i = 0; i + 1 < a.length; i++) {
    const ax = a[i][0]; const ay = a[i][1]; const bx = a[i + 1][0]; const by = a[i + 1][1];
    const sx0 = Math.min(ax, bx) - GAP; const sx1 = Math.max(ax, bx) + GAP; const sy0 = Math.min(ay, by) - GAP; const sy1 = Math.max(ay, by) + GAP;
    for (let j = 0; j + 1 < b.length; j++) {
      const cx = b[j][0]; const cy = b[j][1]; const dx = b[j + 1][0]; const dy = b[j + 1][1];
      if ((cx < sx0 && dx < sx0) || (cx > sx1 && dx > sx1) || (cy < sy0 && dy < sy0) || (cy > sy1 && dy > sy1)) continue;
      const den = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
      if (Math.abs(den) < 1e-9) continue;
      const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / den;
      const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / den;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) out.push([ax + (bx - ax) * t, ay + (by - ay) * t]);
    }
  }
  return out;
}

/**
 * Lower each sink's road into a cutting under the deck over it: { road,
 * at: [x, y] (where the deck crosses), deficit (m) }. The road is followed
 * on through plain continuations for the taper. Returns the sinks cut.
 */
function sinkRoadsUnderDecks(terrainData, squareSize, sinks, lowerRoads, tunnels = []) {
  const { width, height, minHeight } = terrainData;
  const hm = heightMapEditor(terrainData);
  const worldSize = width * squareSize;
  const toPixel = (x, y) => [(x / worldSize + 0.5) * width, ((0.5 - y / worldSize) * height - 1)];
  const toWorld = (c, r) => [((c / width) - 0.5) * worldSize, (0.5 - (r + 1) / height) * worldSize];
  const near = (p, q) => fastHypot(p[0] - q[0], p[1] - q[1]) < 1.5;
  const touching = (tip, used) => lowerRoads.filter((r) => !used.has(r) && (near(r.xy[0], tip) || near(r.xy[r.xy.length - 1], tip)));
  const outward = (r, tip) => (near(r.xy[0], tip) ? r.xy : [...r.xy].reverse());
  const heading = (pts) => {
    const a = pts[0]; const b = pts[Math.min(pts.length - 1, 3)];
    const L = fastHypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  };
  // A road as a line with the ground on it, every 2 m, from the ground as it
  // was. through: on through junctions along the road most in line (a
  // freeway sinks past the ramps meeting it), the others noted as branches
  // ({ at: [x, y], roads }); else only on through plain continuations.
  const lineOf = (road, from = null, through = true) => {
    const raw = from ? outward(road, from).map((p) => [p[0], p[1]]) : road.xy.map((p) => [p[0], p[1]]);
    const used = new Set([road]);
    const branches = [];
    for (const end of from ? [1] : [0, 1]) {
      for (let guard = 0; guard < 40; guard++) {
        const tip = end ? raw[raw.length - 1] : raw[0];
        const prev = end ? raw[Math.max(0, raw.length - 4)] : raw[Math.min(raw.length - 1, 3)];
        const dl = fastHypot(tip[0] - prev[0], tip[1] - prev[1]) || 1;
        const dir = [(tip[0] - prev[0]) / dl, (tip[1] - prev[1]) / dl];
        const next = touching(tip, used);
        if (!next.length) break;
        let go = null;
        if (next.length === 1) go = next[0];
        else if (through) {
          // (the same class first: a freeway goes on as the freeway, not
          // down the ramp leaving it at a shallow angle)
          const ranked = next.map((r) => { const h = heading(outward(r, tip)); return { r, a: h[0] * dir[0] + h[1] * dir[1] + (r.highway === road.highway ? 0.3 : 0) }; })
            .sort((p, q) => q.a - p.a);
          if (ranked[0].a - (ranked[0].r.highway === road.highway ? 0.3 : 0) > 0.8) go = ranked[0].r;
        }
        if (!go) break;
        if (next.length > 1) branches.push({ at: [tip[0], tip[1]], roads: next.filter((r) => r !== go) });
        next.forEach((r) => used.add(r));
        const piece = outward(go, tip).slice(1).map((p) => [p[0], p[1]]);
        if (end) raw.push(...piece); else raw.unshift(...piece.reverse());
      }
    }
    const line = resample(raw, 2).map(([x, y]) => [x, y, getTerrainHeightAtWorldXY(x, y, terrainData, squareSize)]);
    const s = [0];
    for (let i = 1; i < line.length; i++) s.push(s[i - 1] + fastHypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
    const stationOf = (x, y) => { let best = Infinity; let sv = 0; line.forEach((p, i) => { const d = fastHypot(p[0] - x, p[1] - y); if (d < best) { best = d; sv = s[i]; } }); return sv; };
    return { line, s, used, branches: branches.map((b) => ({ ...b, s: stationOf(...b.at) })), stationOf };
  };
  // every sink planned on the ground as it was (planned one after another
  // on ground already cut, the cuts under one deck stacked: Deck Park's
  // freeway went 15 m down), the ones at one crossing merged (the deepest)
  const lines = new Map();
  const plans = [];
  for (const sink of sinks) {
    // a road in a tunnel's approach cutting is the tunnel's: already sunk
    if (tunnels.some((t) => t.kind !== 'gallery' && (() => { const n = nearestOnTunnel(t, ...sink.at, t.W + 2); return n && !n.beyond && Math.abs(n.d) < t.W; })())) continue;
    if (!lines.has(sink.road)) lines.set(sink.road, lineOf(sink.road));
    const L = lines.get(sink.road);
    const s0 = L.stationOf(...sink.at);
    const same = plans.find((q) => q.road === sink.road && Math.abs(q.s0 - s0) < 30);
    if (same) { same.deficit = Math.max(same.deficit, sink.deficit); continue; }
    plans.push({ road: sink.road, L, s0, deficit: sink.deficit });
  }
  const smooth = (f) => f * f * (3 - 2 * f);
  // lower the ground along a line by drop(s) (its carriageway + shoulders the
  // floor, 1:1 sides), sparing the roads not in `own` and tunnel cover
  const cutAlong = (L, drop, sMin, sMax, floorHalf, depth, own) => {
    const pts = L.line.map((p, i) => ({ x: p[0], y: p[1], z: p[2], s: L.s[i] })).filter((p) => p.s >= sMin && p.s <= sMax);
    if (pts.length < 2) return;
    const reach = floorHalf + depth + 1;
    const xs = pts.map((p) => p.x); const ys = pts.map((p) => p.y);
    const [c0, r1] = toPixel(Math.min(...xs) - reach, Math.min(...ys) - reach);
    const [c1, r0] = toPixel(Math.max(...xs) + reach, Math.max(...ys) + reach);
    const box = [Math.min(...xs) - reach - 20, Math.min(...ys) - reach - 20, Math.max(...xs) + reach + 20, Math.max(...ys) + reach + 20];
    // the other roads keep their ground (the cut's sides stop at a road
    // running beside: a ramp next to the sunk one got a 3 m step)
    const others = lowerRoads.filter((r) => !own.has(r) && r.xy.some(([x, y]) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]));
    const onOther = (x, y) => others.some((r) => distanceToLine(r.xy, x, y) < r.half + 1);
    for (let r = Math.max(0, Math.floor(r0)); r <= Math.min(height - 1, Math.ceil(r1)); r++) {
      for (let c = Math.max(0, Math.floor(c0)); c <= Math.min(width - 1, Math.ceil(c1)); c++) {
        const [x, y] = toWorld(c, r);
        let bestD = Infinity; let target = Infinity;
        for (let i = 0; i + 1 < pts.length; i++) {
          const a = pts[i]; const b = pts[i + 1];
          const vx = b.x - a.x; const vy = b.y - a.y;
          const L2 = vx * vx + vy * vy || 1e-9;
          const t = Math.max(0, Math.min(1, ((x - a.x) * vx + (y - a.y) * vy) / L2));
          const d = fastHypot(a.x + vx * t - x, a.y + vy * t - y);
          if (d >= bestD) continue;
          bestD = d;
          target = a.z + (b.z - a.z) * t - drop(a.s + (b.s - a.s) * t) + Math.max(0, d - floorHalf);
        }
        if (bestD > reach) continue;
        if (bestD > floorHalf && onOther(x, y)) continue;
        // never into the cover over a tunnel's tube
        for (const t of tunnels) {
          if (t.kind === 'gallery') continue;
          const n = nearestOnTunnel(t, x, y, t.W + (t.maxExtra || 0) + LINING_M + 4);
          if (n && !n.beyond && n.into > -1) target = Math.max(target, n.z + t.need);
        }
        const idx = r * width + c;
        if (target + minHeight < hm.at(idx)) hm.set(idx, target + minHeight);
      }
    }
  };
  const cut = [];
  for (const sink of plans) {
    const { L, s0 } = sink;
    // (below the sea is fine: the sea is drawn where the ground was under it
    // before any grading, so a cut stays dry); no deeper than the room to the
    // line's ends allows
    const room = Math.min(s0 - L.s[0], L.s[L.s.length - 1] - s0);
    const depth = Math.min(sink.deficit, SINK_GRADE_MAX * room);
    if (depth < SINK_MIN_M / 2) continue;
    const taper = Math.min(depth / SINK_GRADE, room);
    const drop = (sv) => depth * smooth(Math.max(0, 1 - Math.abs(sv - s0) / taper));
    // the roads meeting it where it is lowered go down with it: each from
    // the depth at the junction back up along itself
    const branchCuts = [];
    for (const br of L.branches) {
      const dj = drop(br.s);
      if (dj < 0.3) continue;
      for (const road of br.roads) {
        const B = lineOf(road, br.at, false);
        const tB = Math.min(dj / SINK_GRADE, B.s[B.s.length - 1]);
        branchCuts.push({ B, road, dj, tB });
      }
    }
    const own = new Set([...L.used, ...branchCuts.flatMap((bc) => [...bc.B.used])]);
    cutAlong(L, drop, s0 - taper, s0 + taper, sink.road.half + SINK_SHOULDER_M, depth, own);
    for (const { B, road, dj, tB } of branchCuts) {
      cutAlong(B, (sb) => dj * smooth(Math.max(0, 1 - sb / tB)), 0, tB, road.half + SINK_SHOULDER_M, dj, own);
    }
    const i0 = L.s.reduce((bi, sv, i) => (Math.abs(sv - s0) < Math.abs(L.s[bi] - s0) ? i : bi), 0);
    cut.push({ at: [Math.round(L.line[i0][0]), Math.round(L.line[i0][1])], depth: Math.round(depth * 10) / 10, branches: branchCuts.length });
  }
  return cut;
}

// A deck joint some ground road starts from is down at the ground there:
// the bridge ends there for that road (North 7th Street, Phoenix: its bridge
// and a merging ramp's end together, the street running on at grade).
const groundRoadStarts = (lowerRoads, isFreeEnd) => (x, y) => !isFreeEnd(x, y) && lowerRoads.some((r) => {
  const a = r.xy[0]; const b = r.xy[r.xy.length - 1];
  return fastHypot(a[0] - x, a[1] - y) < 1.5 || fastHypot(b[0] - x, b[1] - y) < 1.5;
});

/**
 * Carry bridges on along their approach roads over a bare-earth gap, up to
 * the berm beyond it: one more part per approach so carried (joined to the
 * bridge at its end, a fork where two ramps leave it), listing the approach's
 * segIndex (.landedOn); the approach road is trimmed to start on the berm.
 * Returns the parts added, as [[part, partSegValue]].
 */
function landOnBerms(parts, lowerRoads, groundAt) {
  const added = [];
  const ends = parts.flatMap((part) => [part.xy[0], part.xy[part.xy.length - 1]].map((end) => ({ part, end })));
  for (const { part, end } of ends) {
    const touching = lowerRoads.filter((r) => {
      const a = r.xy[0]; const b = r.xy[r.xy.length - 1];
      return fastHypot(a[0] - end[0], a[1] - end[1]) < 1.5 || fastHypot(b[0] - end[0], b[1] - end[1]) < 1.5;
    });
    for (const road of touching) {
      const fromStart = fastHypot(road.xy[0][0] - end[0], road.xy[0][1] - end[1]) < 1.5;
      const line = fromStart ? road.xy : [...road.xy].reverse();
      // points along the approach every 2 m, with their arc length
      const pts = [];
      let s0 = 0;
      for (let i = 0; i + 1 < line.length && s0 <= BERM_SEARCH_M + BERM_STEP_M * 2; i++) {
        const L = fastHypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
        for (let s = Math.ceil(s0 / 2) * 2; s < s0 + L; s += 2) {
          const t = (s - s0) / L;
          const x = line[i][0] + (line[i + 1][0] - line[i][0]) * t;
          const y = line[i][1] + (line[i + 1][1] - line[i][1]) * t;
          pts.push({ s, x, y, z: groundAt(x, y), i });
        }
        s0 += L;
      }
      const step = BERM_STEP_M / 2;
      let land = -1;
      for (let k = 0; k + step < pts.length && pts[k].s <= BERM_SEARCH_M; k++) {
        if (pts[k + step].z - pts[k].z < BERM_RISE_M) continue;
        // the top of the cliff: where it has stopped rising
        let top = k + step;
        while (top + 1 < pts.length && pts[top + 1].z - pts[top].z > 0.3) top++;
        if (pts[top].z - pts[0].z >= BERM_MIN_M) land = top;
        break;
      }
      if (land < 1) continue;
      const ext = { ...part, xy: [[end[0], end[1]], ...pts.slice(1, land + 1).map(({ x, y }) => [x, y])], landedOn: [road.segIndex] };
      added.push(ext);
      // the approach now starts on the berm
      const rest = [[pts[land].x, pts[land].y, pts[land].z], ...line.slice(pts[land].i + 1)];
      road.xy = fromStart ? rest : rest.reverse();
    }
  }
  return added;
}

// A deck neither the ground nor an embankment lets clear what it crosses
// (an interchange's flyover ramp: OSM maps only the structure as the bridge,
// and the embankments or retaining walls it climbs on are too narrow for 30 m
// elevation to hold; at a junction no embankment can be raised) is carried on
// along its approach roads instead, far enough to climb the shortfall at the
// deck's grade: the approach is drawn on the deck there, as a walled ramp.
const CARRY_MIN_SHORTFALL_M = 0.5;   // short by less than this: left as it is

const CARRY_MAX_M = 300;             // never carried on further than this (per round)

const CARRY_ROUNDS = 3;

export const BRIDGE_REACH_MAX_M = 400;     // a bridge's ends on the ground looked for this far along it

export const BRIDGE_REACH_GRADE = 0.06;    // ... and the bridge climbs from them at this grade

export const QUAY_PATH_CLASSES = new Set(['footway', 'path', 'cycleway', 'steps', 'bridleway', 'track', 'pedestrian']);

export const QUAY_GREEN = [
  ['leisure', new Set(['park', 'garden', 'nature_reserve'])],
  ['natural', new Set(['wood', 'scrub', 'grassland', 'heath', 'bare_rock', 'rock', 'scree', 'wetland'])],
  ['landuse', new Set(['grass', 'meadow', 'forest', 'recreation_ground', 'village_green'])],
];

export const QUAY_TOWN_REACH_M = 10;       // a mapped way or a building this near a bank (to twice this): a town's ground, a quay wall may stand

export const CUTTING_ROAD_REACH_M = 2.5;   // a road this near a tunnel's approach line is the road in its cutting

export const CUTTING_SAMPLE_REACH_M = 6;   // a cutting station takes the road's height from a road station this near along the line

export const CUTTING_FLOOR_PAST_M = 6;     // the cutting's floor reaches this far past the road's edge (walkways, the gap to the walls)

export const CUTTING_FLOOR_TOL_M = 0.6;    // a square within this of the height the cutting was dug to is its floor

export const ROOFED_MIN_M = 5;             // a street's ground this far over a built tunnel's road: the tunnel has its roof under it ...

export const ROOF_SLAB_M = 0.5;            // ... or, from the tube's own crown, this much for its slab

export const CUTTING_WALL_MIN_M = 0.4;     // a cutting wall lower than this over its road is left out

const CARRY_CLEAR_M = 25;           // stops this far short of another deck over (or under) the approach

const CARRY_MIN_M = 20;              // shorter than this: not worth carrying on

/**
 * Carry decks on from their abutments along the approach roads: requests
 * [{ x, y, length }] (an abutment and how far). Follows the approach and its
 * plain continuations (one road on, no deck) up to `length`, trimming or
 * dropping the lowerRoads it takes. Returns the parts added (each joined to
 * its deck at the abutment, listing the approaches it runs on, .landedOn).
 */
function carryOnApproaches(parts, lowerRoads, requests, groundAt) {
  const added = [];
  const near = (p, x, y) => fastHypot(p[0] - x, p[1] - y) < 1.5;
  const endsAt = (xy, x, y) => near(xy[0], x, y) || near(xy[xy.length - 1], x, y);
  // where segment a-b first crosses another deck's line in plan (fraction),
  // or -1; a higher deck is solved after and clears the carried one
  const crossesDeck = (a, b, own) => {
    let first = -1;
    for (const p of parts) {
      if (p === own || (p.layer ?? 1) > (own.layer ?? 1)) continue;
      for (let j = 0; j + 1 < p.xy.length; j++) {
        const [cx, cy] = p.xy[j]; const [dx, dy] = p.xy[j + 1];
        const den = (b[0] - a[0]) * (dy - cy) - (b[1] - a[1]) * (dx - cx);
        if (Math.abs(den) < 1e-9) continue;
        const t = ((cx - a[0]) * (dy - cy) - (cy - a[1]) * (dx - cx)) / den;
        const u = ((cx - a[0]) * (b[1] - a[1]) - (cy - a[1]) * (b[0] - a[0])) / den;
        if (t > 1e-6 && t <= 1 && u >= 0 && u <= 1 && (first < 0 || t < first)) first = t;
      }
    }
    return first;
  };
  const roadBoxes = new Map();
  // where segment a-b first meets another ground road (crossing it, or one
  // ending on it: a junction partway along an OSM way), or -1
  const meetsRoad = (a, b, skip) => {
    const vx = b[0] - a[0]; const vy = b[1] - a[1];
    const L2 = vx * vx + vy * vy || 1e-9;
    let first = -1;
    const take = (t) => { if (t > 1e-6 && t <= 1 && (first < 0 || t < first)) first = t; };
    const box = [Math.min(a[0], b[0]) - 2, Math.min(a[1], b[1]) - 2, Math.max(a[0], b[0]) + 2, Math.max(a[1], b[1]) + 2];
    for (const r of lowerRoads) {
      if (skip.has(r)) continue;
      if (!roadBoxes.has(r)) {
        const xs = r.xy.map((q) => q[0]); const ys = r.xy.map((q) => q[1]);
        roadBoxes.set(r, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
      }
      const rb = roadBoxes.get(r);
      if (rb[0] > box[2] || rb[2] < box[0] || rb[1] > box[3] || rb[3] < box[1]) continue;
      for (const e of [r.xy[0], r.xy[r.xy.length - 1]]) {
        const t = ((e[0] - a[0]) * vx + (e[1] - a[1]) * vy) / L2;
        if (t >= 0 && t <= 1 && fastHypot(a[0] + vx * t - e[0], a[1] + vy * t - e[1]) < 2) take(t);
      }
      for (let j = 0; j + 1 < r.xy.length; j++) {
        const [cx, cy] = r.xy[j]; const [dx, dy] = r.xy[j + 1];
        const den = vx * (dy - cy) - vy * (dx - cx);
        if (Math.abs(den) < 1e-9) continue;
        const t = ((cx - a[0]) * (dy - cy) - (cy - a[1]) * (dx - cx)) / den;
        const u = ((cx - a[0]) * vy - (cy - a[1]) * vx) / den;
        if (u >= 0 && u <= 1) take(t);
      }
    }
    return first;
  };
  for (const { x, y, length } of requests) {
    const at = parts.filter((p) => endsAt(p.xy, x, y));
    if (!at.length) continue;
    const start = lowerRoads.filter((r) => endsAt(r.xy, x, y));
    if (start.length !== 1) continue;   // a junction at the abutment
    // where deck parts meet (a ramp merging at the bridge's end) the one most
    // in line with the road running on carries on
    if (at.length > 1) {
      const road = start[0].xy;
      const fromStart = near(road[0], x, y);
      const r1 = fromStart ? road[Math.min(1, road.length - 1)] : road[Math.max(0, road.length - 2)];
      const out = [r1[0] - x, r1[1] - y];
      const inward = (p) => { const q = near(p.xy[0], x, y) ? p.xy[1] : p.xy[p.xy.length - 2]; return [x - q[0], y - q[1]]; };
      const align = (p) => { const v = inward(p); return (v[0] * out[0] + v[1] * out[1]) / ((Math.hypot(...v) * Math.hypot(...out)) || 1); };
      at.sort((a, b) => align(b) - align(a));
    }
    // the approach and its plain continuations, as a path: [x, y, road, i]
    // (point i of that road's line in walking order)
    const path = [[x, y]];
    const steps = [];
    let from = [x, y];
    let road = start[0];
    let walked = 0;
    let limit = length;
    const used = new Set();
    walk: while (road && !used.has(road)) {
      used.add(road);
      const fromStart = near(road.xy[0], from[0], from[1]);
      const line = fromStart ? road.xy : [...road.xy].reverse();
      steps.push({ road, fromStart, line });
      for (let i = 0; i + 1 < line.length; i++) {
        const L = fastHypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
        // the approach passes under another deck (or over one, no higher):
        // it is at the ground there, so the carried deck stops well short
        const t = crossesDeck(line[i], line[i + 1], at[0]);
        if (t >= 0) limit = Math.min(limit, walked + t * L - CARRY_CLEAR_M);
        // nor through a junction: a road meeting the approach is at grade
        const tj = meetsRoad(line[i], line[i + 1], new Set([...used, ...start]));
        // (up to it, not short of it: there the deck comes down to the road
        // meeting it, as a ramp leaving a freeway is at its level at the gore)
        if (tj >= 0) limit = Math.min(limit, walked + tj * L);
        if (walked + L >= limit) break walk;
        walked += L;
        path.push([line[i + 1][0], line[i + 1][1]]);
      }
      from = line[line.length - 1];
      const next = lowerRoads.filter((r) => endsAt(r.xy, from[0], from[1]));
      road = next.length === 1 && !parts.some((p) => endsAt(p.xy, from[0], from[1])) ? next[0] : null;
    }
    if (limit < CARRY_MIN_M) continue;
    // now take the approach roads up to the limit
    const xy = [[x, y]];
    const landedOn = [];
    let left = limit;
    for (const { road, fromStart, line } of steps) {
      landedOn.push(road.segIndex);
      let cut = false;
      for (let i = 0; i + 1 < line.length; i++) {
        const L = fastHypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
        if (L >= left) {
          const k = left / L;
          const px = line[i][0] + (line[i + 1][0] - line[i][0]) * k;
          const py = line[i][1] + (line[i + 1][1] - line[i][1]) * k;
          xy.push([px, py]);
          const rest = [[px, py, groundAt(px, py)], ...line.slice(i + 1)];
          road.xy = fromStart ? rest : rest.reverse();
          cut = true;
          break;
        }
        xy.push([line[i + 1][0], line[i + 1][1]]);
        left -= L;
      }
      if (cut) break;
      lowerRoads.splice(lowerRoads.indexOf(road), 1);   // the whole road taken
    }
    if (xy.length >= 2) added.push({ ...at[0], xy, landedOn, carried: true });
  }
  return added;
}

// The approach road samples an abutment's height is fitted to (m from the
// bridge's end), and the steepest grade that fit may carry on to it: about
// the steepest streets (a hillside street climbing 23 % from a bridge, held
// to 8 %, put the abutment 3.8 m over the road arriving at it).
const APPROACH_FIT_M = [4, 40];

const APPROACH_MAX_GRADE = 0.25;

export function solveExportBridges(drivableRoads, terrainData, squareSize, tunnels = []) {
  const toXY = (geometry) => geometry.map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0));
  const groundAt = (x, y) => getTerrainHeightAtWorldXY(x, y, terrainData, squareSize);
  const wetAt = buildWaterLookup(terrainData, squareSize);
  // OSM is clipped to the map: a bridge running on past the edge ends there,
  // but that end is no abutment.
  const edge = (terrainData.width * squareSize) / 2 - 3;
  // A bridge meeting a tunnel (tunnel=yes road, bored by solveExportTunnels)
  // has no ground approach there: that end is free too, and the tunnel takes
  // its height from the deck. (Fitting it to the tunnel road's "ground" put
  // the abutment on the hill over the tunnel.)
  const tunnelEnds = [];
  // OSM nodes several ways share (whatever their layers): the junctions
  const nodeRoads = new Map();
  drivableRoads.forEach((seg, i) => {
    for (const p of seg.geometry || []) {
      const k = makeRoadNodeKey(p);
      if (!nodeRoads.has(k)) nodeRoads.set(k, new Set());
      nodeRoads.get(k).add(i);
    }
  });
  const junctionsOf = (seg) => (seg.geometry || []).filter((p) => nodeRoads.get(makeRoadNodeKey(p))?.size > 1)
    .map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0));
  const isFreeEnd = (x, y) => Math.abs(x) >= edge || Math.abs(y) >= edge
    || tunnelEnds.some(([tx, ty]) => fastHypot(tx - x, ty - y) < 1.5);
  // Bridge outlines (man_made=bridge) carry the structure type more often
  // than the roads on them do.
  const outlines = (terrainData.osmFeatures || [])
    .filter((f) => f.type === 'bridge_infra' && f.tags?.['bridge:structure'] && f.geometry?.length > 2)
    .map((f) => ({ structure: f.tags['bridge:structure'], ring: toXY(f.geometry) }));
  const inRing = (x, y, ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      if ((ring[i][1] > y) !== (ring[j][1] > y) && x < ((ring[j][0] - ring[i][0]) * (y - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0]) inside = !inside;
    }
    return inside;
  };
  const structureOf = (tags, xy) => tags['bridge:structure']
    || outlines.find((o) => xy.filter(([x, y]) => inRing(x, y, o.ring)).length >= 0.2 * xy.length)?.structure
    || null;
  // decks carried on along their approaches (carryOnApproaches), kept over re-collects
  const carryOns = [];
  const collect = () => {
    tunnelEnds.length = 0;
    const parts = [];
    const partSeg = [];
    const lowerRoads = [];
    drivableRoads.forEach((seg, segIndex) => {
      const tags = seg.sourceFeature?.tags || {};
      if (!shouldGenerateDecalRoads(seg.highway, tags) || !Array.isArray(seg.geometry) || seg.geometry.length < 2) return;
      const xy = toXY(seg.geometry);
      const layer = getEffectiveRoadLayer(tags);
      if (isBridgeRoad(tags)) {
        // the drawn half width is known only later; this estimate shapes the
        // ground at the abutments (gradeAbutments)
        const cs = estimateRoadCrossSection(tags, seg.highway, isOneWayRoad(tags), {
          fallbackHalfWidth: (HIGHWAY_STYLE[seg.highway] ?? DEFAULT_ROAD_STYLE).width,
        });
        const half = cs.drivingHalfWidth + (cs.leftExtra + cs.rightExtra) / 2;
        parts.push({
          xy: xy.map(([x, y]) => [x, y]), half, layer: Math.max(1, layer), structure: structureOf(tags, xy),
          osm: { id: seg.sourceFeature?.id ?? null, name: tags.name || tags.ref || null, highway: seg.highway },
        });
        partSeg.push(segIndex);
      } else if (isBoredTunnelTag(tags)) {
        // underground: nothing for a deck to clear, no ground to fit to
        tunnelEnds.push(xy[0], xy[xy.length - 1]);
      } else {
        lowerRoads.push({
          segIndex,
          layer: Math.min(layer, 0),
          xy: xy.map(([x, y]) => [x, y, groundAt(x, y)]),
          half: (HIGHWAY_STYLE[seg.highway] ?? DEFAULT_ROAD_STYLE).width ?? 4,
          major: MAJOR_UNDER_ROADS.has(seg.highway),
          junctions: junctionsOf(seg),
          highway: seg.highway,
        });
      }
    });
    // carried-on approaches are deck parts of no bridge segment of their own
    for (const ext of landOnBerms(parts, lowerRoads, groundAt)) {
      parts.push(ext);
      partSeg.push(-1);
    }
    for (const ext of carryOnApproaches(parts, lowerRoads, carryOns, groundAt)) {
      parts.push(ext);
      partSeg.push(-1);
    }
    return { parts, partSeg, lowerRoads };
  };
  let { parts, partSeg, lowerRoads } = collect();
  const bySeg = new Map();
  if (!parts.length) return { bySeg, approaches: new Map(), decks: [], roadLines: [] };
  // Overpasses baked into the elevation: the roads under them would climb
  // over the deck's hump into it. Taken out first, so the roads (and the
  // decks' clearance over them) see the ground under the bridge.
  const humps = cutBridgeHumps(terrainData, squareSize, parts, lowerRoads, groundAt);
  if (humps.length > 0) ({ parts, partSeg, lowerRoads } = collect());
  // An abutment meets its approach road at the height the road arrives at:
  // the ground along the approach, fitted and carried on to the bridge's end.
  // Never the ground at the end itself: bare-earth (lidar) elevation has the
  // bridge taken out, so the approach embankment ends in a cliff, and the
  // OSM end of a bridge often lands at its foot (a deck starting metres
  // below the road coming onto it).
  const endHeight = (x, y) => {
    const fits = [];
    for (const r of lowerRoads) {
      const a = r.xy[0]; const b = r.xy[r.xy.length - 1];
      const line = fastHypot(a[0] - x, a[1] - y) < 1.5 ? r.xy : fastHypot(b[0] - x, b[1] - y) < 1.5 ? [...r.xy].reverse() : null;
      if (!line) continue;
      const samples = [];
      let s0 = 0;
      for (let i = 0; i + 1 < line.length && s0 < APPROACH_FIT_M[1]; i++) {
        const L = fastHypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
        for (let s = Math.ceil(Math.max(s0, APPROACH_FIT_M[0]) / 2) * 2; s <= Math.min(s0 + L, APPROACH_FIT_M[1]); s += 2) {
          const t = (s - s0) / (L || 1);
          samples.push([s, groundAt(line[i][0] + (line[i + 1][0] - line[i][0]) * t, line[i][1] + (line[i + 1][1] - line[i][1]) * t)]);
        }
        s0 += L;
      }
      if (samples.length < 4) continue;
      // Theil-Sen: a stretch of the approach still in the bridge's gap
      // does not drag the fit down
      const slopes = [];
      for (let i = 0; i < samples.length; i++) {
        for (let j = i + 1; j < samples.length; j++) slopes.push((samples[j][1] - samples[i][1]) / (samples[j][0] - samples[i][0]));
      }
      const median = (v) => { const q = [...v].sort((m, n) => m - n); return q[q.length >> 1]; };
      const slope = Math.max(-APPROACH_MAX_GRADE, Math.min(APPROACH_MAX_GRADE, median(slopes)));
      fits.push(median(samples.map(([d, z]) => z - slope * d)));
    }
    return fits.length ? Math.max(...fits) : groundAt(x, y);
  };
  let decks = solveBridgeDecks(parts, { groundAt, endHeight, wetAt, lowerRoads, isFreeEnd, isAbutment: groundRoadStarts(lowerRoads, isFreeEnd) });

  // Embankments for the decks that fall short.
  const ramps = [];
  for (const deck of decks) {
    if (!(deck.shortfall > 0.3)) continue;
    for (const [ax, ay] of deck.abutments) {
      const near = lowerRoads.filter((r) => {
        const a = r.xy[0];
        const b = r.xy[r.xy.length - 1];
        return fastHypot(a[0] - ax, a[1] - ay) < 1.5 || fastHypot(b[0] - ax, b[1] - ay) < 1.5;
      });
      if (near.length !== 1) continue;   // a junction at the abutment: no ramp
      // The approach: this road and on through plain continuations (one road
      // in, one out) until there is room for the highest ramp, or a junction.
      const want = rampLength(liftFor(deck.shortfall, Infinity)) + 10;
      const line = [];
      let road = near[0];
      let from = [ax, ay];
      const used = new Set();
      let available = 0;
      while (road && available < want) {
        used.add(road);
        const piece = fastHypot(road.xy[0][0] - from[0], road.xy[0][1] - from[1]) < 1.5 ? road.xy : [...road.xy].reverse();
        for (let i = line.length ? 1 : 0; i < piece.length; i++) {
          if (line.length) available += fastHypot(piece[i][0] - line[line.length - 1][0], piece[i][1] - line[line.length - 1][1]);
          line.push(piece[i]);
        }
        from = piece[piece.length - 1];
        const next = lowerRoads.filter((r) => !used.has(r) && (
          fastHypot(r.xy[0][0] - from[0], r.xy[0][1] - from[1]) < 1.5
          || fastHypot(r.xy[r.xy.length - 1][0] - from[0], r.xy[r.xy.length - 1][1] - from[1]) < 1.5));
        road = next.length === 1 ? next[0] : null;
      }
      const lift = liftFor(deck.shortfall, available);
      if (lift < 0.5) continue;
      // The ramp follows the real ground (OSM vertices can be far apart).
      const dense = resample(line.map(([x, y]) => [x, y]), 4).map(([x, y]) => [x, y, groundAt(x, y)]);
      const dl = fastHypot(dense[1][0] - dense[0][0], dense[1][1] - dense[0][1]) || 1;
      // Every other road keeps its ground, and so does the ground under the
      // bridges; this deck's own only on its side of the abutment (an
      // abutment wall), so the approach comes up to meet it.
      const own = new Set(deck.parts.map((p) => p.index));
      const protect = [
        ...lowerRoads.filter((r) => !used.has(r)).map((r) => ({ xy: r.xy, half: r.half })),
        ...parts.map((p, pi) => ({ xy: p.xy, half: p.half, own: own.has(pi) })),
      ];
      ramps.push({
        line: dense, lift, length: rampLength(lift), half: near[0].half, protect,
        abutment: [ax, ay], dir: [(dense[1][0] - dense[0][0]) / dl, (dense[1][1] - dense[0][1]) / dl],
      });
    }
  }
  const built = ramps.length > 0 ? raiseApproachEmbankments(terrainData, squareSize, ramps) : 0;
  if (built > 0) {
    ({ parts, partSeg, lowerRoads } = collect());
    decks = solveBridgeDecks(parts, { groundAt, endHeight, wetAt, lowerRoads, isFreeEnd, isAbutment: groundRoadStarts(lowerRoads, isFreeEnd) });
  }
  // Still short: carried on along the approaches, far enough to climb it.
  // A few rounds: a deck carried higher asks more of the one over it.
  for (let round = 0; round < CARRY_ROUNDS; round++) {
    const before = carryOns.length;
    for (const deck of decks) {
      // over roads only: a deck low over water blocks nothing
      if (!(deck.roadShortfall > CARRY_MIN_SHORTFALL_M)) continue;
      const length = Math.min(CARRY_MAX_M, (deck.roadShortfall + 0.5) / DECK_MAX_GRADE);
      for (const [x, y] of deck.abutments) {
        if (!isFreeEnd(x, y) && !carryOns.some((c) => fastHypot(c.x - x, c.y - y) < 1.5)) carryOns.push({ x, y, length });
      }
    }
    if (carryOns.length === before) break;
    ({ parts, partSeg, lowerRoads } = collect());
    decks = solveBridgeDecks(parts, { groundAt, endHeight, wetAt, lowerRoads, isFreeEnd, isAbutment: groundRoadStarts(lowerRoads, isFreeEnd) });
  }
  // Still short over a road: that road sinks into a cutting under the deck
  // (downtown freeways run below the streets crossing them; the elevation
  // shows them at street level, and a street with junctions either side of
  // its bridge has no room to climb: North 7th Street over I-10, Phoenix)
  const sinks = [];
  for (const deck of decks) {
    if (!(deck.roadShortfall > SINK_MIN_M)) continue;
    for (const part of deck.parts) {
      for (const road of lowerRoads) {
        for (const [px, py] of planCrossingPoints(part.xy, road.xy)) {
          // an approach meeting the deck's end only touches it; a minor road
          // met right by an abutment is a junction at grade (the solver's rule)
          const at = (p) => fastHypot(p[0] - px, p[1] - py) < 1.5;
          if ((at(part.xy[0]) || at(part.xy[part.xy.length - 1])) && (at(road.xy[0]) || at(road.xy[road.xy.length - 1]))) continue;
          const through = !road.junctions.some(([jx, jy]) => fastHypot(jx - px, jy - py) < AT_GRADE_REACH_M + 3);
          if (!road.major && !through && deck.abutments.some(([ax, ay]) => fastHypot(ax - px, ay - py) < AT_GRADE_REACH_M)) continue;
          const deficit = groundAt(px, py) + DECK_ROAD_CLEAR_M - deckHeightAt(part, px, py);
          if (deficit > SINK_MIN_M / 2) sinks.push({ road, at: [px, py], deficit: Math.min(SINK_MAX_M, deficit + 0.2) });
        }
      }
    }
  }
  const sunkAt = sinks.length ? sinkRoadsUnderDecks(terrainData, squareSize, sinks, lowerRoads, tunnels) : [];
  const sunk = sunkAt.length;
  if (sunk > 0) {
    ({ parts, partSeg, lowerRoads } = collect());
    decks = solveBridgeDecks(parts, { groundAt, endHeight, wetAt, lowerRoads, isFreeEnd, isAbutment: groundRoadStarts(lowerRoads, isFreeEnd) });
  }
  gradeAbutments(terrainData, squareSize, decks);
  for (const deck of decks) for (const part of deck.parts) if (partSeg[part.index] >= 0) bySeg.set(partSeg[part.index], part);
  // approach roads a deck was carried on over (their road is drawn on it there)
  const approaches = new Map();
  for (const deck of decks) {
    for (const part of deck.parts) {
      for (const seg of parts[part.index].landedOn || []) approaches.set(seg, part);
    }
  }
  return {
    bySeg, approaches, decks, roadLines: lowerRoads.map((r) => r.xy), ramps: built, humps, sunk, sunkAt,
    carried: parts.filter((p) => p.carried).length,
    // for the export report: each part's OSM way (carried-on approaches have none)
    partInfo: parts.map((p, i) => ({ ...(p.osm || { id: null, name: null, highway: null }), structure: p.structure ?? null, landing: partSeg[i] < 0 && !p.carried, carried: !!p.carried })),
    endHeight,
  };
}

// Overpasses in the elevation data. Bare-earth models are meant to have the
// bridges taken out, but many (USGS 3DEP-derived 30 m Terrarium among them)
// keep an overpass as a ridge across the road under it: I-65 under SR 114,
// Indiana, rises 6.5 m over 40 m into the deck. Where a ground road crosses
// under a bridge, the ground along the deck's normal is checked against the
// line between the ground HUMP_SIDE_M either side of the deck; standing over
// it by more than HUMP_MIN_M, the strip under the deck around the crossing
// roads is lowered to that line (never raised), fading out along the deck.
// The crossing road's own ground either side of the deck must agree: a road
// on an embankment over low ground also stands over the line across the deck,
// but its embankment runs on along the road (Jacksonville's I-295 loops: 4 m
// pits dug under the flyovers), where a baked-in deck drops away both ways.
const HUMP_SIDE_M = [30, 45];   // ground this far either side of the deck: the real ground

const HUMP_ALONG_M = [25, 45];  // ... and this far along the crossing road, either side

const HUMP_MIN_M = 1.5;         // a ridge over the line by this much is the bridge

const HUMP_MARGIN_M = 6;        // cut beyond a crossing road's edge (shoulders) ...

const HUMP_FADE_M = 10;         // ... then faded back to the ground along the deck

const HUMP_END_M = 15;          // no cut this near a deck part's end (its approach fill)

/**
 * Lower the baked-in overpass ridges under the bridge parts where ground
 * roads (lowerRoads) cross them. Returns [{ x, y, lift }] per crossing cut
 * (lift: metres the ground stood over the line at the crossing).
 */
function cutBridgeHumps(terrainData, squareSize, parts, lowerRoads, groundAt) {
  const { width, height, minHeight } = terrainData;
  const worldSize = width * squareSize;
  const toPixel = (x, y) => [(x / worldSize + 0.5) * width, ((0.5 - y / worldSize) * height - 1)];
  const toWorld = (c, r) => [((c / width) - 0.5) * worldSize, (0.5 - (r + 1) / height) * worldSize];
  const median = (v) => { const q = [...v].sort((m, n) => m - n); return q[q.length >> 1]; };
  // the line through the real ground either side of the deck at (x, y),
  // deck normal n: its height at offset d along n
  const lineAcross = (x, y, nx, ny) => {
    const side = (sign) => {
      const v = [];
      for (let d = HUMP_SIDE_M[0]; d <= HUMP_SIDE_M[1]; d += 2) v.push(groundAt(x + sign * nx * d, y + sign * ny * d));
      return median(v);
    };
    const a = side(-1); const b = side(1);
    const mid = (HUMP_SIDE_M[0] + HUMP_SIDE_M[1]) / 2;
    return (d) => a + (b - a) * (d + mid) / (2 * mid);
  };
  // the crossing road's ground HUMP_ALONG_M either way from where it meets
  // the deck (segment j at u): its height at the crossing, or null when the
  // road is too short either side to tell
  const lineAlong = (q, j, u) => {
    const side = (sign) => {
      const v = [];
      let k = sign > 0 ? j + 1 : j;
      let [px, py] = [q[j][0] + (q[j + 1][0] - q[j][0]) * u, q[j][1] + (q[j + 1][1] - q[j][1]) * u];
      let walked = 0;
      for (let d = HUMP_ALONG_M[0]; d <= HUMP_ALONG_M[1]; d += 2) {
        while (k >= 0 && k < q.length) {
          const L = fastHypot(q[k][0] - px, q[k][1] - py);
          if (walked + L >= d) {
            const t = (d - walked) / (L || 1);
            v.push(groundAt(px + (q[k][0] - px) * t, py + (q[k][1] - py) * t));
            break;
          }
          walked += L; [px, py] = q[k]; k += sign;
        }
      }
      return v.length >= 3 ? median(v) : null;
    };
    const a = side(-1); const b = side(1);
    if (a == null && b == null) return null;
    return (a ?? b) / 2 + (b ?? a) / 2;
  };
  const hm = heightMapEditor(terrainData);
  const cuts = [];
  for (const part of parts) {
    const xy = part.xy;
    const s = [0];
    for (let i = 1; i < xy.length; i++) s.push(s[i - 1] + fastHypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
    // crossings: deck station, the crossing road's half width
    const crossings = [];
    for (const road of lowerRoads) {
      if ((road.layer ?? 0) >= (part.layer ?? 1)) continue;
      const q = road.xy;
      for (let i = 0; i + 1 < xy.length; i++) {
        const [ax, ay] = xy[i]; const [bx, by] = xy[i + 1];
        for (let j = 0; j + 1 < q.length; j++) {
          const [cx, cy] = q[j]; const [dx, dy] = q[j + 1];
          const den = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
          if (Math.abs(den) < 1e-9) continue;
          const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / den;
          const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / den;
          if (t < 0 || t > 1 || u < 0 || u > 1) continue;
          const x = ax + (bx - ax) * t; const y = ay + (by - ay) * t;
          // an approach road starting at the deck's end only touches it
          const near = (p) => fastHypot(p[0] - x, p[1] - y) < 1;
          if ((near(xy[0]) || near(xy[xy.length - 1])) && (near(q[0]) || near(q[q.length - 1]))) continue;
          const L = fastHypot(bx - ax, by - ay) || 1;
          const nx = -(by - ay) / L; const ny = (bx - ax) / L;
          const along = lineAlong(q, j, u);
          const lift = groundAt(x, y) - Math.max(lineAcross(x, y, nx, ny)(0), along ?? -Infinity);
          // (by the deck's end the rise is its own approach embankment)
          const sAt = s[i] + t * L;
          if (sAt < HUMP_END_M || sAt > s[s.length - 1] - HUMP_END_M) continue;
          if (lift > HUMP_MIN_M) crossings.push({ s: sAt, x, y, half: road.half, lift });
        }
      }
    }
    if (!crossings.length) continue;
    // the deck stations to cut (crossings merged), with the fade
    const spans = crossings
      .map((c) => [c.s - c.half - HUMP_MARGIN_M, c.s + c.half + HUMP_MARGIN_M])
      .sort((a, b) => a[0] - b[0])
      .reduce((out, sp) => {
        const last = out[out.length - 1];
        if (last && sp[0] <= last[1] + HUMP_FADE_M) last[1] = Math.max(last[1], sp[1]);
        else out.push([...sp]);
        return out;
      }, []);
    const weightAt = (st) => {
      let w = 0;
      for (const [a, b] of spans) {
        if (st >= a && st <= b) return 1;
        const off = st < a ? a - st : st - b;
        w = Math.max(w, 1 - off / HUMP_FADE_M);
      }
      return Math.max(0, w);
    };
    const reach = HUMP_SIDE_M[0];
    const xs = xy.map((p) => p[0]); const ys = xy.map((p) => p[1]);
    const [c0, r1] = toPixel(Math.min(...xs) - reach, Math.min(...ys) - reach);
    const [c1, r0] = toPixel(Math.max(...xs) + reach, Math.max(...ys) + reach);
    const lines = new Map();   // per deck segment and station step: the line across
    for (let r = Math.max(0, Math.floor(r0)); r <= Math.min(height - 1, Math.ceil(r1)); r++) {
      for (let c = Math.max(0, Math.floor(c0)); c <= Math.min(width - 1, Math.ceil(c1)); c++) {
        const [x, y] = toWorld(c, r);
        let best = Infinity; let st = 0; let d = 0; let seg = 0; let foot = null;
        for (let i = 0; i + 1 < xy.length; i++) {
          const vx = xy[i + 1][0] - xy[i][0]; const vy = xy[i + 1][1] - xy[i][1];
          const L2 = vx * vx + vy * vy || 1e-9;
          const t = Math.max(0, Math.min(1, ((x - xy[i][0]) * vx + (y - xy[i][1]) * vy) / L2));
          const px = xy[i][0] + vx * t; const py = xy[i][1] + vy * t;
          const dist = fastHypot(px - x, py - y);
          if (dist < best) {
            best = dist; st = s[i] + t * (s[i + 1] - s[i]); seg = i; foot = [px, py];
            const L = Math.sqrt(L2);
            d = ((x - px) * -vy + (y - py) * vx) / L;
          }
        }
        if (best >= reach) continue;
        const w = weightAt(st);
        if (w <= 0) continue;
        const L = fastHypot(xy[seg + 1][0] - xy[seg][0], xy[seg + 1][1] - xy[seg][1]) || 1;
        const nx = -(xy[seg + 1][1] - xy[seg][1]) / L; const ny = (xy[seg + 1][0] - xy[seg][0]) / L;
        // the line across, per metre of station (shared by the pixels there)
        const key = `${seg}:${Math.round(st)}`;
        if (!lines.has(key)) lines.set(key, lineAcross(foot[0], foot[1], nx, ny));
        const idx = r * width + c;
        const now = hm.at(idx) - minHeight;
        const target = lines.get(key)(d);
        if (target >= now) continue;
        // faded out across the last HUMP_FADE_M before the ground it is
        // measured against (a hard edge there was a step in the road under)
        // (by the true distance: past the deck's end the offset across it
        // is not the distance, and the cut stopped at a ring round the end)
        const wa = Math.min(1, Math.max(0, (reach - best) / HUMP_FADE_M));
        hm.set(idx, now - (now - target) * w * wa + minHeight);
      }
    }
    for (const c of crossings) cuts.push({ x: c.x, y: c.y, lift: c.lift });
  }
  return cuts;
}

// The ground at each abutment meets the deck: the approach is graded to the
// deck end's height (flat for ABUT_FLAT_M, then blending back to the ground by
// ABUT_PAD_M), and the ground under the deck's first UNDER_DECK_M is lowered
// wherever it would show through it. Without this a bridge started with a
// step up or down, and the ground poked through low decks near their ends.
const ABUT_FLAT_M = 3;

const ABUT_PAD_M = 12;

const ABUT_SIDE_M = 4;          // lateral feather beyond the deck's edge

const ABUT_MAX_SHIFT_M = 1.5;   // the pad never moves the ground further than this

const UNDER_DECK_M = 30;

const UNDER_DECK_CLEAR_M = 0.15;

const UNDER_DECK_MAX_CUT_M = 2;  // a deck further under the ground than this is left to it

/**
 * The ground under sports fields to each one's best-fit plane (least squares
 * over its samples), blended back to the ground round it over FIELD_BLEND_M;
 * roads' ground left. The heightmap's pixels on the terrain's own grid.
 */
const FIELD_BLEND_M = 4;

export function gradePitchGround(terrainData, squareSize, pitches) {
  const { width: W, height: H } = terrainData;
  const hm = heightMapEditor(terrainData);
  const sq = squareSize;
  const pos = (c, r) => [(c - W / 2) * sq, (H - 1 - r - H / 2) * sq];
  let fields = 0; let pixels = 0;
  for (const p of pitches) {
    if (p.area > 40000) continue;
    const ring = p.ring;
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const c0 = Math.max(0, Math.floor((x0 - FIELD_BLEND_M) / sq + W / 2)); const c1 = Math.min(W - 1, Math.ceil((x1 + FIELD_BLEND_M) / sq + W / 2));
    const r0 = Math.max(0, Math.floor(H - 1 - ((y1 + FIELD_BLEND_M) / sq + H / 2))); const r1 = Math.min(H - 1, Math.ceil(H - 1 - ((y0 - FIELD_BLEND_M) / sq + H / 2)));
    // the plane: least squares over the field's own pixels (off the roads)
    let n = 0; let sx = 0; let sy = 0; let sz = 0; let sxx = 0; let syy = 0; let sxy = 0; let sxz = 0; let syz = 0;
    const cx = (x0 + x1) / 2; const cy = (y0 + y1) / 2;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const [x, y] = pos(c, r);
      if (!inRingXY(x, y, ring) || (p.onRoad && p.onRoad(x, y))) continue;
      const z = hm.at(r * W + c); const X = x - cx; const Y = y - cy;
      n++; sx += X; sy += Y; sz += z; sxx += X * X; syy += Y * Y; sxy += X * Y; sxz += X * z; syz += Y * z;
    }
    if (n < 20) continue;
    // solve [n sx sy; sx sxx sxy; sy sxy syy] [a b c] = [sz sxz syz]
    const M = [[n, sx, sy, sz], [sx, sxx, sxy, sxz], [sy, sxy, syy, syz]];
    for (let i = 0; i < 3; i++) {
      let piv = i; for (let k = i + 1; k < 3; k++) if (Math.abs(M[k][i]) > Math.abs(M[piv][i])) piv = k;
      [M[i], M[piv]] = [M[piv], M[i]];
      if (Math.abs(M[i][i]) < 1e-9) break;
      for (let k = 0; k < 3; k++) if (k !== i) { const f = M[k][i] / M[i][i]; for (let j = i; j < 4; j++) M[k][j] -= f * M[i][j]; }
    }
    const a = M[0][3] / M[0][0]; const b = M[1][3] / M[1][1]; const cc = M[2][3] / M[2][2];
    if (![a, b, cc].every(Number.isFinite)) continue;
    // (a field steeper than a ramp is not graded: it was mapped on a hillside as it is)
    if (fastHypot(b, cc) > 0.04) continue;
    const plane = (x, y) => a + b * (x - cx) + cc * (y - cy);
    const distOut = (x, y) => { let best = Infinity; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [ax, ay] = ring[j]; const [bx, by] = ring[i]; const dx = bx - ax; const dy = by - ay; const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / ((dx * dx + dy * dy) || 1e-9))); best = Math.min(best, fastHypot(ax + dx * t - x, ay + dy * t - y)); } return best; };
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const [x, y] = pos(c, r);
      if (p.onRoad && p.onRoad(x, y)) continue;
      const inside = inRingXY(x, y, ring);
      const d = inside ? 0 : distOut(x, y);
      if (d > FIELD_BLEND_M) continue;
      const idx = r * W + c; const g = hm.at(idx);
      const f = d / FIELD_BLEND_M; const w = 1 - f * f * (3 - 2 * f);   // (smooth falloff)
      hm.set(idx, g + (plane(x, y) - g) * w); pixels++;
    }
    fields++;
  }
  return { fields, pixels };
}

/**
 * Drag strips graded smooth, whatever the shaping switches say: a real strip
 * is laser-graded to millimetres, the survey under one carries centimetres of
 * noise (VMP: 2.2 cm rms, 123 kinks over 2 cm, 14 cm at the shutdown end) that
 * throw a car about at 150 mph. Along the strip the ground's own profile
 * smoothed over +-DRAG_PROFILE_M (its real grade kept), level across its width
 * and walls, blended back over DRAG_BLEND_M beside and past its ends.
 */
export const DRAG_PROFILE_M = 100;

const DRAG_BLEND_M = 6;

export function gradeDragStrips(terrainData, squareSize, carriageways) {
  const strips = planRaceways(carriageways || []).filter((r) => r.kind === 'drag');
  if (!strips.length) return { strips: 0, pixels: 0, before: 0, after: 0 };
  const { width: W, height: H } = terrainData;
  const hm = heightMapEditor(terrainData);
  const sq = squareSize;
  const ground = terrainGroundAt(terrainData, sq);
  const base = Number.isFinite(terrainData.minHeight) ? terrainData.minHeight : 0;
  const pos = (c, r) => [(c - W / 2) * sq, (H - 1 - r - H / 2) * sq];
  let pixels = 0; let before = 0; let after = 0;
  for (const rw of strips) {
    const a = rw.nodes[0]; const b = rw.nodes[rw.nodes.length - 1];
    const L = fastHypot(b[0] - a[0], b[1] - a[1]);
    if (L < 50) continue;
    const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; const v = [-u[1], u[0]];
    const core = rw.half + 1.2;   // (the strip and its walls)
    // the ground's profile along the strip: the mean across its width every metre
    const n = Math.floor(L) + 1;
    const raw = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let sum = 0; let k = 0;
      for (let t = -rw.half; t <= rw.half + 1e-6; t += rw.half / 3) { const x = a[0] + u[0] * i + v[0] * t; const y = a[1] + u[1] * i + v[1] * t; const g = ground(x, y); if (Number.isFinite(g)) { sum += g; k++; } }
      raw[i] = k ? sum / k : NaN;
    }
    for (let i = 0; i < n; i++) if (!Number.isFinite(raw[i])) raw[i] = i ? raw[i - 1] : raw.find(Number.isFinite) ?? 0;
    // smoothed twice over +-DRAG_PROFILE_M (the window shrinks at the ends)
    const box = (src) => { const pre = new Float64Array(n + 1); for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + src[i]; const out = new Float64Array(n); for (let i = 0; i < n; i++) { const w = Math.min(DRAG_PROFILE_M, i, n - 1 - i); out[i] = (pre[i + w + 1] - pre[i - w]) / (2 * w + 1); } return out; };
    const prof = box(box(raw));
    const profAt = (s) => { const t = Math.max(0, Math.min(n - 1, s)); const i = Math.min(n - 2, Math.floor(t)); const f = t - i; return prof[i] + (prof[i + 1] - prof[i]) * f; };
    let b0 = 0; for (let i = 0; i < n; i++) b0 += (raw[i] - prof[i]) ** 2;
    const reach = core + DRAG_BLEND_M;
    const xs = [a[0], b[0]].flatMap((x) => [x - reach, x + reach]); const ys = [a[1], b[1]].flatMap((y) => [y - reach, y + reach]);
    const c0 = Math.max(0, Math.floor(Math.min(...xs) / sq + W / 2)); const c1 = Math.min(W - 1, Math.ceil(Math.max(...xs) / sq + W / 2));
    const r0 = Math.max(0, Math.floor(H - 1 - (Math.max(...ys) / sq + H / 2))); const r1 = Math.min(H - 1, Math.ceil(H - 1 - (Math.min(...ys) / sq + H / 2)));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const [x, y] = pos(c, r);
      const s = (x - a[0]) * u[0] + (y - a[1]) * u[1]; const t = Math.abs((x - a[0]) * v[0] + (y - a[1]) * v[1]);
      // how far outside the graded box (beside it, past its ends)
      const d = fastHypot(Math.max(0, t - core), Math.max(0, -s, s - L));
      if (d > DRAG_BLEND_M) continue;
      const idx = r * W + c; const g = hm.at(idx);
      const f = d / DRAG_BLEND_M; const w = 1 - f * f * (3 - 2 * f);
      // (the profile is in ground heights, over minHeight; the heightmap absolute)
      hm.set(idx, g + (profAt(s) + base - g) * w); pixels++;
    }
    // (the bumps along its centre line before and after, the worst strip's)
    const g2 = terrainGroundAt(terrainData, sq);
    let a0 = 0; for (let i = 0; i < n; i++) a0 += (g2(a[0] + u[0] * i, a[1] + u[1] * i) - prof[i]) ** 2;
    before = Math.max(before, Math.sqrt(b0 / n)); after = Math.max(after, Math.sqrt(a0 / n));
  }
  return { strips: strips.length, pixels, before, after };
}

/**
 * Shape the ground at every abutment of the solved decks (replaces
 * terrainData.heightMap with a graded copy; the app's own terrain is shared).
 */
export function gradeAbutments(terrainData, squareSize, decks) {
  const { width, height, minHeight } = terrainData;
  const maxHeight = Number.isFinite(terrainData.maxHeight) ? terrainData.maxHeight : Infinity;
  const hm = heightMapEditor(terrainData, { keepGround: true });
  const worldSize = width * squareSize;
  const toPixel = (x, y) => [(x / worldSize + 0.5) * width, ((0.5 - y / worldSize) * height - 1)];
  const toWorld = (c, r) => [((c / width) - 0.5) * worldSize, (0.5 - (r + 1) / height) * worldSize];
  const smooth = (t) => t * t * (3 - 2 * t);
  const ends = [];
  for (const deck of decks) {
    for (const part of deck.parts) {
      const { xy, z } = part;
      if (xy.length < 2) continue;
      for (const end of [0, xy.length - 1]) {
        const [ex, ey] = xy[end];
        if (!deck.abutments.some(([ax, ay]) => fastHypot(ax - ex, ay - ey) < 1)) continue;
        const inner = xy[end === 0 ? 1 : xy.length - 2];
        const len = fastHypot(ex - inner[0], ey - inner[1]) || 1;
        // deck height going back into the bridge from this end
        const order = end === 0 ? xy.map((_, i) => i) : xy.map((_, i) => xy.length - 1 - i);
        const s = [0];
        for (let k = 1; k < order.length; k++) s.push(s[k - 1] + fastHypot(xy[order[k]][0] - xy[order[k - 1]][0], xy[order[k]][1] - xy[order[k - 1]][1]));
        const deckZBack = (d) => {
          let k = 0;
          while (k < s.length - 2 && s[k + 1] < d) k++;
          const f = Math.min(1, Math.max(0, (d - s[k]) / Math.max(1e-9, s[k + 1] - s[k])));
          return z[order[k]] + (z[order[k + 1]] - z[order[k]]) * f;
        };
        ends.push({
          ex, ey, u: [(ex - inner[0]) / len, (ey - inner[1]) / len],   // out of the bridge, onto the approach
          // graded one grid square past the slab's edge (the terrain between
          // grid points blends to its neighbours)
          zEnd: z[end], slab: part.half + PARAPET_W_M, half: part.half + PARAPET_W_M + squareSize, deckZBack,
        });
      }
    }
  }
  // each end's pixels: (c, r, x, y, along (> 0 on the approach), across)
  const eachPixel = (e, fn) => {
    const reach = Math.max(ABUT_PAD_M, UNDER_DECK_M) + e.half + ABUT_SIDE_M;
    const [c0, r1] = toPixel(e.ex - reach, e.ey - reach);
    const [c1, r0] = toPixel(e.ex + reach, e.ey + reach);
    for (let r = Math.max(0, Math.floor(r0)); r <= Math.min(height - 1, Math.ceil(r1)); r++) {
      for (let c = Math.max(0, Math.floor(c0)); c <= Math.min(width - 1, Math.ceil(c1)); c++) {
        const [x, y] = toWorld(c, r);
        fn(r * width + c, (x - e.ex) * e.u[0] + (y - e.ey) * e.u[1], Math.abs(-(x - e.ex) * e.u[1] + (y - e.ey) * e.u[0]));
      }
    }
  };
  // 1. approach pads; where two overlap (twin decks, a ramp beside the main
  // line) a deck's own width beats the other's margin, else the stronger claim
  const weight = new Map();
  let touched = 0;
  for (const e of ends) {
    eachPixel(e, (idx, a, l) => {
      if (a < 0 && a >= -squareSize && l <= e.half) {
        // the abutment: the first grid square under the deck filled up to it,
        // or the road dips on its way to the slab
        const claim = l <= e.slab ? 2 : 1;
        if (claim <= (weight.get(idx) ?? 0)) return;
        weight.set(idx, claim);
        hm.set(idx, Math.min(e.deckZBack(-a) - 0.05 + minHeight, maxHeight));
        touched++;
        return;
      }
      if (a < 0 || a > ABUT_PAD_M || l > e.half + ABUT_SIDE_M) return;
      const along = a <= ABUT_FLAT_M ? 1 : smooth(1 - (a - ABUT_FLAT_M) / (ABUT_PAD_M - ABUT_FLAT_M));
      const across = l <= e.half ? 1 : smooth(1 - (l - e.half) / ABUT_SIDE_M);
      const t = along * across;
      const claim = t + (l <= e.slab && a <= ABUT_FLAT_M ? 1 : 0);
      if (claim <= (weight.get(idx) ?? 0)) return;
      weight.set(idx, claim);
      const ground = hm.ground(idx);
      const shift = Math.max(-ABUT_MAX_SHIFT_M, Math.min(ABUT_MAX_SHIFT_M, e.zEnd + minHeight - ground));
      hm.set(idx, Math.min(ground + shift * t, maxHeight));
      touched++;
    });
  }
  // 2. under every deck's first UNDER_DECK_M, below its top: just under it at
  // the very end (no lip where the road meets it), the full clearance a few
  // metres in
  for (const e of ends) {
    eachPixel(e, (idx, a, l) => {
      if (a >= 0 || -a > UNDER_DECK_M || l > e.half) return;
      const cap = e.deckZBack(-a) - UNDER_DECK_CLEAR_M * Math.min(1, 0.1 - a / 3) + minHeight;
      const z = hm.at(idx);
      if (z > cap && z - cap <= UNDER_DECK_MAX_CUT_M) { hm.set(idx, cap); touched++; }
    });
  }
  return touched;
}

/**
 * Raise the terrain along approach roads into ramps up to their bridge
 * abutments: [{ line: [[x, y, z]...] from the abutment out, lift, length, half,
 * protect: [{ xy, half }] }]. Flat across the road and a shoulder, then 1:2
 * side slopes down to the ground; only ever raises, and never raises another
 * road (protect): within its width the ground stays, beyond it the embankment
 * may rise only at the side slope. Replaces terrainData.heightMap with a copy.
 */
function raiseApproachEmbankments(terrainData, squareSize, ramps) {
  const { width, height, minHeight } = terrainData;
  const maxHeight = Number.isFinite(terrainData.maxHeight) ? terrainData.maxHeight : Infinity;
  const hm = heightMapEditor(terrainData, { keepGround: true });
  const worldSize = width * squareSize;
  const toPixel = (x, y) => [(x / worldSize + 0.5) * width, ((0.5 - y / worldSize) * height - 1)];
  const toWorld = (c, r) => [((c / width) - 0.5) * worldSize, (0.5 - (r + 1) / height) * worldSize];
  // One ramp: false (and nothing raised) when it would have to hold back for
  // another road or bridge anywhere: all or nothing, never a ridge or a step.
  const apply = (ramp, write) => {
    const flat = ramp.half + RAMP_SHOULDER_M;
    const reach = flat + ramp.lift / RAMP_SIDE_SLOPE;
    // the line up to the ramp's length, with arc lengths
    const pts = [ramp.line[0]];
    const s = [0];
    for (let i = 1; i < ramp.line.length && s[s.length - 1] < ramp.length; i++) {
      pts.push(ramp.line[i]);
      s.push(s[s.length - 1] + fastHypot(ramp.line[i][0] - ramp.line[i - 1][0], ramp.line[i][1] - ramp.line[i - 1][1]));
    }
    if (pts.length < 2) return false;
    const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]);
    const box = [Math.min(...xs) - reach, Math.min(...ys) - reach, Math.max(...xs) + reach, Math.max(...ys) + reach];
    const [c0, r1] = toPixel(box[0], box[1]);
    const [c1, r0] = toPixel(box[2], box[3]);
    const protect = (ramp.protect || []).filter(({ xy }) => xy.some(([x, y]) => x >= box[0] - 50 && x <= box[2] + 50 && y >= box[1] - 50 && y <= box[3] + 50));
    // room (m) beyond the nearest protected road's shoulder, or Infinity
    const roomAt = (x, y) => {
      let room = Infinity;
      const approachSide = (x - ramp.abutment[0]) * ramp.dir[0] + (y - ramp.abutment[1]) * ramp.dir[1] >= -0.5;
      for (const { xy, half, own } of protect) {
        if (own && approachSide) continue;
        for (let i = 0; i + 1 < xy.length; i++) {
          const vx = xy[i + 1][0] - xy[i][0]; const vy = xy[i + 1][1] - xy[i][1];
          const L2 = vx * vx + vy * vy || 1e-9;
          const t = Math.max(0, Math.min(1, ((x - xy[i][0]) * vx + (y - xy[i][1]) * vy) / L2));
          room = Math.min(room, fastHypot(xy[i][0] + vx * t - x, xy[i][1] + vy * t - y) - half - RAMP_SHOULDER_M);
        }
      }
      return room;
    };
    for (let r = Math.max(0, Math.floor(r0)); r <= Math.min(height - 1, Math.ceil(r1)); r++) {
      for (let c = Math.max(0, Math.floor(c0)); c <= Math.min(width - 1, Math.ceil(c1)); c++) {
        const [x, y] = toWorld(c, r);
        let best = Infinity;
        let along = 0;
        let roadZ = 0;
        for (let i = 0; i + 1 < pts.length; i++) {
          const vx = pts[i + 1][0] - pts[i][0]; const vy = pts[i + 1][1] - pts[i][1];
          const L2 = vx * vx + vy * vy || 1e-9;
          const t = Math.max(0, Math.min(1, ((x - pts[i][0]) * vx + (y - pts[i][1]) * vy) / L2));
          const d = fastHypot(pts[i][0] + vx * t - x, pts[i][1] + vy * t - y);
          if (d < best) {
            best = d;
            along = s[i] + t * (s[i + 1] - s[i]);
            roadZ = pts[i][2] + t * (pts[i + 1][2] - pts[i][2]);
          }
        }
        if (best > reach || along >= ramp.length) continue;
        // only on the approach's side of the abutment: under the deck the
        // ground is gradeAbutments' (a ramp's round end there reached the
        // road crossing under the bridge, and the whole ramp was refused)
        if ((x - ramp.abutment[0]) * ramp.dir[0] + (y - ramp.abutment[1]) * ramp.dir[1] < -0.5) continue;
        const top = roadZ + rampLift(along, ramp.lift, ramp.length);
        let target = (best <= flat ? top : top - (best - flat) * RAMP_SIDE_SLOPE) + minHeight;
        const idx = r * width + c;
        if (target <= hm.at(idx)) continue;
        const ground = hm.ground(idx);
        const room = roomAt(x, y);
        if (room < 0 || ground + room * RAMP_SIDE_SLOPE < target) {
          if (target - ground > 0.05) return false;
          continue;
        }
        if (write) hm.set(idx, Math.min(target, maxHeight));
      }
    }
    return true;
  };
  let built = 0;
  for (const ramp of ramps) {
    if (apply(ramp, false)) { apply(ramp, true); built++; }
  }
  return built;
}
