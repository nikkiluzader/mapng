// Parking: bay markings in car parks, parking spots for the game's Sites file, and spaces along streets.
// Moved out of exportBeamNGLevel.js unchanged.
import { isCarportFeature } from './beamngCarports.js';
import { geoToWorldPoint } from './terrainLookup.js';
import { streetParkingSide } from './roadWidth.js';
import { fastHypot } from './fastMath.js';
import { roundTo, getTerrainHeightAtWorldXY, sanitizeBeamNGObjectName, generatePersistentId, rotationMatrixFromYaw } from './beamngExportBase.js';
import { GLOBAL_DECAL_MATERIALS } from './beamngRoadStyles.js';
import { makeRoadDecal } from './beamngRoadNodes.js';
import { isPavedLot } from './plazas.js';
import { inAnyRing, unpavedLotRings } from './carParks.js';

/**
 * Build grouped BeamNG forest placements for trees, bushes, and optional rocks.
 *
 * Returns Map<managedForestType, placement[]>.
 */
// Parking spaces (city.sites.json parkingSpots: BeamNG's parked traffic,
// missions and garages park in them; the exports had none). A row of bays
// each side of every parking aisle, square to it, inside its lot's outline,
// clear of buildings, roads and other aisles.
const PARKING_BAY_W = 2.5;

const PARKING_BAY_L = 5.5;

const PARKING_BAY_DEPTHS = [PARKING_BAY_L, 4.8];

const PARKING_AISLE_HALF = 3;

const PARKING_END_CLEAR_M = 2;

const PARKING_OLD_ID_BASE = 100000;

// Painted stall lines for those bays: each bay's two sides, square to its
// aisle, the full bay depth (a side shared by two neighbours drawn once).
const PARKING_LINE_W = 0.12;     // 4-6 in stall lines

// Wheel stops in an unpaved car park's bays, where a paved one has painted lines (the user, 2026-12-03: "for unpaved
// lots we should put parking stops instead of stall lines"). The game's plain 2 m concrete kerb module (shared
// art_shapes, so in every install; looked at in game: a bevelled bar 0.12 m high), scaled to 1.8 m, across the bay
// near its head. Its origin is a corner: box x 0..2, y -0.19..0 (measured in game).
export const WHEEL_STOP_SHAPE = '/art/shapes/objects/s_curb_module.dae';
const WHEEL_STOP_LEN_M = 1.8;
const WHEEL_STOP_SCALE = WHEEL_STOP_LEN_M / 2;
const WHEEL_STOP_DEPTH_M = 0.19;
const WHEEL_STOP_FROM_HEAD_M = 0.75;   // in from the bay's head (the end away from the aisle)
const WHEEL_STOP_SINK_M = 0.02;

/** TSStatics for the wheel stops of the bays in unpaved car parks (carParks.js isUnpavedLot). */
export function buildWheelStops(spots, terrainData, squareSize) {
  const dirtLots = unpavedLotRings(terrainData.osmFeatures, (p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0));
  if (!dirtLots.length) return [];
  const out = [];
  for (const sp of spots) {
    const [x, y] = sp.pos;
    if (!inAnyRing(x, y, dirtLots)) continue;
    const yaw = 2 * Math.atan2(sp.rot[2], sp.rot[3]);
    const ax = Math.cos(yaw); const ay = Math.sin(yaw);     // across the bay (local X)
    const dx = -Math.sin(yaw); const dy = Math.cos(yaw);    // its depth, away from the aisle (local Y)
    const along = sp.scl[1] / 2 - WHEEL_STOP_FROM_HEAD_M;
    const cx = x + dx * along; const cy = y + dy * along;
    // (the model's middle at (cx, cy): its box runs from the origin along +X and -Y, so the origin is half its length
    // back along X and half its depth forward along Y)
    const ox = cx - ax * WHEEL_STOP_LEN_M / 2 + dx * WHEEL_STOP_DEPTH_M / 2;
    const oy = cy - ay * WHEEL_STOP_LEN_M / 2 + dy * WHEEL_STOP_DEPTH_M / 2;
    const z = getTerrainHeightAtWorldXY(cx, cy, terrainData, squareSize) - WHEEL_STOP_SINK_M;
    out.push({
      __parent: 'parking_stops', class: 'TSStatic', name: sanitizeBeamNGObjectName(`wheel_stop_${out.length + 1}`), persistentId: generatePersistentId(),
      position: [roundTo(ox, 3), roundTo(oy, 3), roundTo(z, 3)],
      rotationMatrix: rotationMatrixFromYaw(yaw),
      scale: [WHEEL_STOP_SCALE, 1, 1], shapeName: WHEEL_STOP_SHAPE, collisionType: 'Collision Mesh', useInstanceRenderData: true,
    });
  }
  return out;
}

export function buildParkingMarkings(spots, terrainData, squareSize) {
  const seen = new Set();
  const decals = [];
  // (a car park laid in stone is a mesh over the ground (plazas.js isPavedLot) that takes no decals (the sidewalk
  // tiles' decalType None): its bays left unpainted, their parking spots kept; a line on the ground lay under the stones)
  const stoneLots = (terrainData.osmFeatures || []).filter(isPavedLot).map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0)));
  // (nor on gravel, dirt or grass: an unpaved car park has no painted bays; St. Augustine's white lines on dirt)
  const dirtLots = unpavedLotRings(terrainData.osmFeatures, (p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0));
  const inStoneLot = (x, y) => stoneLots.some((r) => { let k = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (((r[i][1] > y) !== (r[j][1] > y)) && (x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0])) k = !k; return k; });
  for (const sp of spots) {
    if (sp.unmarked) continue;
    const [x, y] = sp.pos;
    const yaw = 2 * Math.atan2(sp.rot[2], sp.rot[3]);
    const ax = Math.cos(yaw); const ay = Math.sin(yaw);     // across the bay (local X)
    const dx = -Math.sin(yaw); const dy = Math.cos(yaw);    // its depth (local Y)
    const halfW = sp.scl[0] / 2; const halfL = sp.scl[1] / 2;
    for (const side of [-1, 1]) {
      const cx = x + ax * side * halfW; const cy = y + ay * side * halfW;
      const key = `${Math.round(cx / 0.4)},${Math.round(cy / 0.4)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (stoneLots.length && inStoneLot(cx, cy)) { decals.inStone = (decals.inStone || 0) + 1; continue; }
      if (dirtLots.length && inAnyRing(cx, cy, dirtLots)) { decals.onDirt = (decals.onDirt || 0) + 1; continue; }
      const node = (px, py) => [roundTo(px, 3), roundTo(py, 3), roundTo(getTerrainHeightAtWorldXY(px, py, terrainData, squareSize) + 0.1, 3), PARKING_LINE_W];
      const decal = makeRoadDecal([node(cx - dx * halfL, cy - dy * halfL), node(cx + dx * halfL, cy + dy * halfL)],
        sanitizeBeamNGObjectName(`parking_line_${decals.length + 1}`), 'parking_markings', {
          material: GLOBAL_DECAL_MATERIALS.lineWhite, renderPriority: 1, breakAngle: 1, textureLength: 6.4,
        });
      if (decal) decals.push(decal);
    }
  }
  return decals;
}

// Street parking: spaces in the parking lane of every carriageway that has
// one (OSM parking:* tags, or the urban default lane the cross-section
// adds), parallel spaces a car long, angled / perpendicular stalls where
// tagged, clear of junctions, side roads, driveways and crosswalks.
const STREET_SPACE_L = 6.0;

const STREET_STALL_W = 2.6;

const STREET_JUNCTION_CLEAR_M = 4;   // past a crossing road's edge

const STREET_DRIVEWAY_CLEAR_M = 2.5;

// The Sites loader (gameplay/util/sortedList.lua onDeserialized) re-sorts
// its whole list after every spot it adds: n spots cost ~n² log n, and
// 20133 spots held the loading screen 77 s (official levels: 452 at most
// in one file). city.sites.json gets an even spread of at most this many
// (the painted bays are all kept); parked traffic only fills spots near
// the player anyway.
export const SITES_MAX_PARKING_SPOTS = 3000;

const SITES_SAMPLE_CELL_M = 64;

/** A spot's rotation (our yaw quaternion) as city.sites.json takes it: the yaw turned the other way. */
export const siteRotation = ([x, y, z, w]) => [x, y, z ? -z : 0, w];

export function sampleSiteSpots(spots, max = SITES_MAX_PARKING_SPOTS) {
  if (spots.length <= max) return spots;
  // round-robin over 64 m cells: every neighbourhood keeps some
  const cells = new Map();
  for (const sp of spots) {
    const k = `${Math.floor(sp.pos[0] / SITES_SAMPLE_CELL_M)},${Math.floor(sp.pos[1] / SITES_SAMPLE_CELL_M)}`;
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(sp);
  }
  // each cell's spots alternating along it (every other one first), then
  // one per cell per round
  const lists = [...cells.values()].map((l) => [...l.filter((_, i) => i % 2 === 0), ...l.filter((_, i) => i % 2 === 1)]);
  const picked = [];
  for (let round = 0; picked.length < max; round++) {
    let any = false;
    for (const list of lists) {
      if (round >= list.length) continue;
      any = true;
      picked.push(list[round]);
      if (picked.length >= max) break;
    }
    if (!any) break;
  }
  return picked.map((sp, i) => ({ ...sp, oldId: PARKING_OLD_ID_BASE + i }));
}

export function buildParkingSpots(terrainData, squareSize, carriageways = [], { crosswalkZones = [], leftHandTraffic = false } = {}) {
  const toXY = (p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0);
  const feats = terrainData.osmFeatures || [];
  const aisles = feats.filter((f) => f?.type === 'road' && f.tags?.highway === 'service' && f.tags?.service === 'parking_aisle' && f.geometry?.length >= 2)
    .map((f) => ({ id: f.id, xy: f.geometry.map(toXY), half: (Number.parseFloat(f.tags.width) / 2) || PARKING_AISLE_HALF, surface: String(f.tags.surface || '').toLowerCase() }));
  const ringOf = (f) => f.geometry.map(toXY);
  const lots = feats.filter((f) => f?.tags?.amenity === 'parking' && f.geometry?.length >= 3 && !['multi-storey', 'underground', 'rooftop'].includes(f.tags.parking)).map(ringOf);
  const buildings = feats.filter((f) => f?.type === 'building' && f.geometry?.length >= 3 && !isCarportFeature(f)).map(ringOf);
  const inRing = (x, y, ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
      if (((yi > y) !== (yj > y)) && x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-12) + xi) inside = !inside;
    }
    return inside;
  };
  const distToLine = (xy, x, y) => {
    let best = Infinity;
    for (let i = 0; i + 1 < xy.length; i++) {
      const vx = xy[i + 1][0] - xy[i][0]; const vy = xy[i + 1][1] - xy[i][1];
      const L2 = vx * vx + vy * vy || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - xy[i][0]) * vx + (y - xy[i][1]) * vy) / L2));
      best = Math.min(best, fastHypot(xy[i][0] + vx * t - x, xy[i][1] + vy * t - y));
    }
    return best;
  };
  const roads = carriageways.filter((cw) => !cw.bridge && !cw.tunnel).map((cw) => ({ xy: cw.nodes, half: cw.half }));
  // everything bucketed by 32 m cells (a city's thousands of bays checked
  // against its thousands of buildings took a minute unindexed)
  const CELL = 32;
  const grid = (items, boxOf) => {
    const g = new Map();
    for (const it of items) {
      const [x0, y0, x1, y1] = boxOf(it);
      for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
        for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
          const k = `${cx},${cy}`;
          if (!g.has(k)) g.set(k, []);
          g.get(k).push(it);
        }
      }
    }
    return (x, y) => g.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) || [];
  };
  const boxOfXY = (xy, pad) => [Math.min(...xy.map((p) => p[0])) - pad, Math.min(...xy.map((p) => p[1])) - pad, Math.max(...xy.map((p) => p[0])) + pad, Math.max(...xy.map((p) => p[1])) + pad];
  // (lines split into their segments, so a long road is only near its own cells)
  const segments = (lines) => lines.flatMap((l) => l.xy.slice(0, -1).map((p, i) => ({ xy: [p, l.xy[i + 1]], half: l.half, line: l })));
  const buildingsAt = grid(buildings, (ring) => boxOfXY(ring, 1));
  const roadsAt = grid(segments(roads), (sg) => boxOfXY(sg.xy, sg.half + PARKING_BAY_L));
  const aislesAt = grid(segments(aisles), (sg) => boxOfXY(sg.xy, sg.half + PARKING_BAY_L));
  const spotGrid = new Map();
  const spots = [];
  // bays as rectangles (corner rings), overlap by separating axes, shrunk a
  // little so neighbours sharing a line do not count
  const SPOT_CELL = 8;
  const overlapsRect = (a, b) => {
    for (const poly of [a, b]) {
      for (let i = 0; i < 4; i++) {
        const [x1, y1] = poly[i]; const [x2, y2] = poly[(i + 1) % 4];
        const nx = y1 - y2; const ny = x2 - x1;
        let amin = Infinity; let amax = -Infinity; let bmin = Infinity; let bmax = -Infinity;
        for (const [px, py] of a) { const d = px * nx + py * ny; amin = Math.min(amin, d); amax = Math.max(amax, d); }
        for (const [px, py] of b) { const d = px * nx + py * ny; bmin = Math.min(bmin, d); bmax = Math.max(bmax, d); }
        const len = fastHypot(nx, ny) || 1;
        if (amax - bmin < 0.15 * len || bmax - amin < 0.15 * len) return false;
      }
    }
    return true;
  };
  const overlapsSpot = (corners) => {
    const cx = corners.reduce((t, p) => t + p[0], 0) / 4; const cy = corners.reduce((t, p) => t + p[1], 0) / 4;
    for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) {
      for (const other of spotGrid.get(`${Math.floor(cx / SPOT_CELL) + ox},${Math.floor(cy / SPOT_CELL) + oy}`) || []) {
        if (overlapsRect(corners, other)) return true;
      }
    }
    return false;
  };
  const addSpotRect = (x, y, corners) => {
    const k = `${Math.floor(x / SPOT_CELL)},${Math.floor(y / SPOT_CELL)}`;
    if (!spotGrid.has(k)) spotGrid.set(k, []);
    spotGrid.get(k).push(corners);
  };
  for (const aisle of aisles) {
    // the lot this aisle runs in (its bays stay inside it), if it is mapped
    const lot = lots.find((ring) => aisle.xy.some(([x, y]) => inRing(x, y, ring)));
    for (let i = 0; i + 1 < aisle.xy.length; i++) {
      const [ax, ay] = aisle.xy[i]; const [bx, by] = aisle.xy[i + 1];
      const L = fastHypot(bx - ax, by - ay);
      if (L < PARKING_BAY_W + 2 * PARKING_END_CLEAR_M) continue;
      const ux = (bx - ax) / L; const uy = (by - ay) / L;
      const n = Math.floor((L - 2 * PARKING_END_CLEAR_M) / PARKING_BAY_W);
      const start = (L - n * PARKING_BAY_W) / 2 + PARKING_BAY_W / 2;
      for (const side of [1, -1]) {
        // the bay's depth runs away from the aisle: its local Y (scl [w, l, h])
        const dx = -uy * side; const dy = ux * side;
        const yaw = Math.atan2(-dx, dy);
        for (let k = 0; k < n; k++) {
          const s = start + k * PARKING_BAY_W;
          // full depth, else a shorter bay where two rows meet back to back
          let fit = null;
          for (const depth of PARKING_BAY_DEPTHS) {
            const o = aisle.half + depth / 2;
            const cx = ax + ux * s + dx * o; const cy = ay + uy * s + dy * o;
            const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [cx + ux * a * PARKING_BAY_W / 2 + dx * b * depth / 2, cy + uy * a * PARKING_BAY_W / 2 + dy * b * depth / 2]);
            if (!overlapsSpot(cs)) { fit = { x: cx, y: cy, corners: cs, depth }; break; }
          }
          if (!fit) continue;
          const { x, y, corners, depth } = fit;
          if (lot && !corners.every(([cx, cy]) => inRing(cx, cy, lot))) continue;
          if (buildingsAt(x, y).some((ring) => corners.some(([cx, cy]) => inRing(cx, cy, ring)) || inRing(x, y, ring))) continue;
          if (roadsAt(x, y).some((sg) => distToLine(sg.xy, x, y) < sg.half + PARKING_BAY_L / 2)) continue;
          if (aislesAt(x, y).some((sg) => sg.line !== aisle && distToLine(sg.xy, x, y) < sg.half + PARKING_BAY_L / 2 - 0.3)) continue;
          if (overlapsSpot(corners)) continue;
          addSpotRect(x, y, corners);
          const z = getTerrainHeightAtWorldXY(x, y, terrainData, squareSize);
          spots.push({
            name: `parking_${aisle.id}_${i}_${side > 0 ? 'l' : 'r'}${k + 1}`,
            pos: [roundTo(x, 3), roundTo(y, 3), roundTo(z, 3)],
            rot: [0, 0, roundTo(Math.sin(yaw / 2), 6), roundTo(Math.cos(yaw / 2), 6)],
            scl: [PARKING_BAY_W, depth, 3],
            color: [1, 1, 1],
            customFields: { names: {}, tags: {}, types: {}, values: {} },
            isMultiSpot: false,
            // the Sites loader keys its id map by oldId (missing, the level
            // load stopped in sortedList.lua); past the zones' ids
            oldId: PARKING_OLD_ID_BASE + spots.length,
          });
          // the ground under the bay: its aisle's surface (terrain paint)
          Object.defineProperty(spots[spots.length - 1], 'ground', { value: { corners, surface: aisle.surface, inLot: !!lot } });
        }
      }
    }
  }
  // ── street parking ─────────────────────────────────────────────────────
  const ground = carriageways.filter((cw) => !cw.bridge && !cw.tunnel && cw.nodes?.length >= 2);
  const cwSegs = grid(ground.flatMap((cw) => cw.nodes.slice(0, -1).map((p, i) => ({ xy: [p, cw.nodes[i + 1]], half: cw.half, cw }))),
    (sg) => boxOfXY(sg.xy, sg.half + STREET_JUNCTION_CLEAR_M + STREET_SPACE_L));
  // driveways and other ways that are not drawn carriageways still need a gap
  const minorWays = feats.filter((f) => f?.type === 'road' && f.geometry?.length >= 2
    && ['service', 'track', 'unclassified', 'residential', 'living_street'].includes(f.tags?.highway))
    .map((f) => ({ id: f.id, xy: f.geometry.map(toXY), half: 0 }));
  const minorAt = grid(segments(minorWays), (sg) => boxOfXY(sg.xy, STREET_DRIVEWAY_CLEAR_M + STREET_SPACE_L));
  const inZone = (x, y) => crosswalkZones.some((z) => {
    const dx = x - z.x; const dy = y - z.y;
    return Math.abs(dx * z.ux + dy * z.uy) < z.halfLength + STREET_SPACE_L / 2 && Math.abs(-dx * z.uy + dy * z.ux) < z.halfWidth + 1;
  });
  let streetSpaces = 0;
  for (const cw of ground) {
    const urban = !!cw.urban;
    for (const side of ['left', 'right']) {
      const extra = side === 'left' ? cw.leftExtra : cw.rightExtra;
      if (!(extra > 1.5)) continue;
      const kind = streetParkingSide(cw.tags || {}, cw.highway, cw.oneWay, { urban }, side);
      if (!kind) continue;
      const sgn = side === 'left' ? 1 : -1;
      const parallel = kind.orientation === 'parallel';
      const pitch = parallel ? STREET_SPACE_L : STREET_STALL_W;
      const off = cw.half - extra / 2;
      // cars face the traffic on their side (both sides with it on a one-way)
      const facing = cw.oneWay || (side === 'right') !== leftHandTraffic ? 1 : -1;
      // walk the centreline by arc length, a space every pitch metres
      const xy = cw.nodes;
      let carry = pitch / 2;
      for (let i = 0; i + 1 < xy.length; i++) {
        const [ax, ay] = xy[i]; const [bx, by] = xy[i + 1];
        const L = fastHypot(bx - ax, by - ay);
        if (L < 1e-6) continue;
        const ux = (bx - ax) / L; const uy = (by - ay) / L;
        const nx = -uy * sgn; const ny = ux * sgn;       // toward this side's kerb
        let s = carry;
        for (; s < L; s += pitch) {
          const x = ax + ux * s + nx * off; const y = ay + uy * s + ny * off;
          // the space's depth axis (local Y): along the road for a parallel
          // space (its car's length), toward the kerb for a stall
          const dx = parallel ? ux * facing : nx; const dy = parallel ? uy * facing : ny;
          const wAcross = parallel ? extra : STREET_STALL_W;
          const lAlong = parallel ? STREET_SPACE_L - 0.4 : extra;
          const yaw = Math.atan2(-dx, dy);
          if (cwSegs(x, y).some((sg) => sg.cw !== cw && sg.cw.wayId !== cw.wayId
            && distToLine(sg.xy, x, y) < sg.half + STREET_JUNCTION_CLEAR_M + (parallel ? STREET_SPACE_L / 2 : STREET_STALL_W / 2))) continue;
          if (minorAt(x, y).some((sg) => sg.line.id !== cw.wayId && distToLine(sg.xy, x, y) < STREET_DRIVEWAY_CLEAR_M + (parallel ? STREET_SPACE_L / 2 : STREET_STALL_W / 2))) continue;
          if (inZone(x, y)) continue;
          if (buildingsAt(x, y).some((ring) => inRing(x, y, ring))) continue;
          const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + dy * a * wAcross / 2 + dx * b * lAlong / 2, y - dx * a * wAcross / 2 + dy * b * lAlong / 2]);
          if (overlapsSpot(corners)) continue;
          addSpotRect(x, y, corners);
          const z = getTerrainHeightAtWorldXY(x, y, terrainData, squareSize);
          const spot = {
            name: `street_parking_${cw.wayId}_${side[0]}${streetSpaces + 1}`,
            pos: [roundTo(x, 3), roundTo(y, 3), roundTo(z, 3)],
            rot: [0, 0, roundTo(Math.sin(yaw / 2), 6), roundTo(Math.cos(yaw / 2), 6)],
            scl: [roundTo(wAcross, 3), roundTo(lAlong, 3), 3],
            color: [1, 1, 1],
            customFields: { names: {}, tags: {}, types: {}, values: {} },
            isMultiSpot: false,
            oldId: PARKING_OLD_ID_BASE + spots.length,
          };
          // (painted stall lines for angled / perpendicular stalls only:
          // parallel street parking is mostly unmarked)
          if (parallel) Object.defineProperty(spot, 'unmarked', { value: true });
          spots.push(spot);
          streetSpaces++;
        }
        carry = s - L;
      }
    }
  }

  return spots;
}
