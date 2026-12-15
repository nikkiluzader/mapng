// Turn arrows on the lanes before a junction.
// Moved out of exportBeamNGLevel.js unchanged.
import { geoToWorldPoint } from './terrainLookup.js';
import { makeRoadNodeKey } from './roadNetwork.js';
import { estimateRoadHalfWidth, isOneWayRoad } from './roadWidth.js';
import { fastHypot } from './fastMath.js';
import { roundTo, getTerrainHeightAtWorldXY, hashString } from './beamngExportBase.js';
import { exportState } from './beamngExportState.js';
import {
  parsePositiveInt, isReverseOneWayRoad, HIGHWAY_STYLE, DEFAULT_ROAD_STYLE, ROAD_SKIP,
} from './beamngRoadStyles.js';
import { EDGE_LINE_INSET_M, markingLaneCounts } from './beamngRoadLayers.js';

// ── Turn-lane arrow decals ────────────────────────────────────────────────────
// Painted from OSM turn:lanes data using BeamNG's core road-markings atlas
// (/assets/materials/decalroad/lines/roadmarkings1, the same one
// west_coast_usa's decal_roadmarkings1 uses). 4×4 atlas; rect 0 = left arrow,
// 1 = right arrow, 2 = straight arrow (3 = STOP text, 4.. = ONLY/BUS/etc.).
// Decal instance format (main.decals.json, documented in its header):
// [rectIdx, size, renderPriority, pos.xyz, normal.xyz, tangent.xyz, uid].
// Tangent is the ACROSS-LANE axis — verified empirically: adjacent-lane arrow
// pairs in west_coast_usa separate parallel to their tangent in 152/156
// cases. Its sign matters: the stencil's "up" renders along −(normal ×
// tangent), so the tangent must point driver-LEFT for arrows to face the
// direction of travel (in-game verified 2026-06-10).
export const ROAD_ARROW_MATERIAL = {
  name: 'mapng_roadmarkings',
  mapTo: 'mapng_roadmarkings',
  class: 'Material',
  persistentId: '7c1f5a90-44a1-4b62-9c11-0a8e62d41a01',
  Stages: [{
    ambientOcclusionMap: '/assets/materials/decalroad/lines/roadmarkings1/t_decal_roadmarkings_ao.data.png',
    baseColorMap: '/assets/materials/decalroad/lines/roadmarkings1/t_decal_roadmarkings_b.color.png',
    metallicFactor: 0.5,
    metallicMap: '/assets/materials/decalroad/lines/roadmarkings1/t_decal_roadmarkings_m.data.png',
    normalMap: '/assets/materials/decalroad/lines/roadmarkings1/t_decal_roadmarkings_nm.normal.png',
    opacityMap: '/assets/materials/decalroad/lines/roadmarkings1/t_decal_roadmarkings_o.data.png',
    roughnessMap: '/assets/materials/decalroad/lines/roadmarkings1/t_decal_roadmarkings_r.data.png',
  }, {}, {}, {}],
  alphaRef: 8,
  alphaTest: true,
  annotation: 'DRIVING_INSTRUCTIONS',
  castShadows: false,
  materialTag0: 'decal',
  materialTag1: 'road',
  materialTag2: 'beamng',
  translucent: true,
  translucentZWrite: true,
  version: 1.5,
};

export const ROAD_ARROW_DECAL_DATA = {
  name: 'mapng_road_arrows',
  class: 'DecalData',
  persistentId: 'b8e24c11-93d0-4f7a-8a55-0a8e62d41a02',
  fadeEndPixelSize: 20,
  fadeStartPixelSize: 40,
  material: 'mapng_roadmarkings',
  renderPriority: 6,
  texCols: 4,
  texRows: 4,
  textureCoordCount: 15,
  textureCoords: Array.from({ length: 16 }, (_, i) => [
    (i % 4) * 0.25, Math.floor(i / 4) * 0.25, 0.25, 0.25,
  ]),
};

const TURN_ARROW_RECT = { left: 0, right: 1, through: 2 };

const TURN_ARROW_SIZE = { left: 4.5, right: 3.7, through: 3.4 }; // WCU medians

const TURN_ARROW_SETBACK_M = 8;

const TURN_ARROW_MIN_LANE_M = 1.5;     // a painted lane narrower than this where the arrow would stand gets none
const TURN_ARROW_GAP_M = 1.5;          // the arrow's tip this far behind the stop bar, or where the lane lines stop

const TURN_ARROW_END_MATCH_M = 1;      // a way's end this near its drawn road's end is that end
const TURN_ARROW_STOP_REACH_M = 40;    // a stop bar this near the way's end is its approach's

/**
 * Where a way's arrows stand on its drawn carriageway (the same frame as its lane lines): the piece of the way that
 * ends at the junction end, the travel direction's lane span between the centre line and the edge line (the lines'
 * offsets, buildLineMarkingLayers), and how far back from that end the arrows' tips go (behind the stop bar there, or
 * where the lane lines stop short of the junction). Returns null when the way has no carriageway near that end.
 */
function arrowFrameOnCarriageway(carriageways, road, endXY, stops, leftHand = false, prevXY = null) {
  let best = null; let mid = null;
  for (const c of carriageways) {
    if (!(c.nodes?.length >= 2)) continue;
    const own = c.wayId === road.id;
    if (!own && !c.wayIds?.includes(road.id)) continue;
    for (const atEnd of [true, false]) {
      const nd = atEnd ? c.nodes[c.nodes.length - 1] : c.nodes[0];
      const d = fastHypot(nd[0] - endXY[0], nd[1] - endXY[1]);
      if (own && (!best || d < best.d)) best = { c, atEnd, d };
    }
    // (a way drawn as part of a longer road, ways of the same tags joined into one: its end lies along that road.
    // The carriageway's nodes are the surface's middle, a placed way's line up to the road's half width beside it)
    if (c.wayIds?.length > 1 && prevXY) {
      for (let k = 1; k + 1 < c.nodes.length; k++) {
        const d = fastHypot(c.nodes[k][0] - endXY[0], c.nodes[k][1] - endXY[1]);
        if (d <= (c.half || 0) + 2 && (!mid || d < mid.d)) mid = { c, k, d };
      }
    }
  }
  // (its own end within a metre: the road ends there. Else the place along a joined road; else its nearest end, as before)
  if (mid && !(best && best.d <= TURN_ARROW_END_MATCH_M)) {
    const full = mid.c; const k = mid.k;
    const dx = full.nodes[k][0] - full.nodes[k - 1][0]; const dy = full.nodes[k][1] - full.nodes[k - 1][1];
    const along = dx * (endXY[0] - prevXY[0]) + dy * (endXY[1] - prevXY[1]) > 0;
    // (the road as far as that place, driven toward it; no junction there, so no trim)
    const cut = (list) => (along ? list.slice(0, k + 1) : list.slice(k));
    best = {
      c: { ...full, nodes: cut(full.nodes), ...(Array.isArray(full.laneBounds) && full.laneBounds.length === full.nodes.length ? { laneBounds: cut(full.laneBounds) } : { laneBounds: null }), trimStart: 0, trimEnd: 0 },
      atEnd: along, d: 0, joined: true,
    };
  }
  if (!best || best.d > 15) return null;
  const { c, atEnd } = best;
  // (toward the junction: travel follows the carriageway's node order when it ends there)
  const pts = atEnd ? c.nodes : [...c.nodes].reverse();
  const e = Math.max(0.5, (c.drivingHalf || c.half) - EDGE_LINE_INSET_M);
  const counts = markingLaneCounts(c.highway || road.tags?.highway, c.tags || road.tags || {}, leftHand);
  // (the lane span, in the carriageway's offsets: positive is left of its node order; the lanes driven with the node
  // order are right of the centre line where traffic keeps right, left of it where it keeps left)
  let lo = -e; let hi = e;
  if (!counts.oneWay) { const b = -e + (2 * e * counts.nF) / counts.lanes; if (atEnd !== leftHand) hi = b; else lo = b; }
  // back from the end: the stop bar of this approach, or the lane lines' end
  const [ex, ey] = pts[pts.length - 1];
  const [px, py] = pts[pts.length - 2];
  const tl = fastHypot(ex - px, ey - py) || 1; const tx = (ex - px) / tl; const ty = (ey - py) / tl;
  let back = atEnd ? (c.trimEnd || 0) : (c.trimStart || 0);
  let stopBack = null;
  for (const st of stops || []) {
    const dx = st.x - ex; const dy = st.y - ey;
    if (fastHypot(dx, dy) > TURN_ARROW_STOP_REACH_M) continue;
    if (st.dir[0] * tx + st.dir[1] * ty < 0.7) continue;
    const along = -(dx * tx + dy * ty); const across = Math.abs(dx * -ty + dy * tx);
    if (along < 0 || across > (c.half || e) + 2) continue;
    if (stopBack === null || along < stopBack) stopBack = along;
  }
  if (stopBack !== null) back = Math.max(back, stopBack);
  // (the lanes as painted, where the carriageway carries them: laneBounds, each node's boundaries from the right edge)
  const bounds = !leftHand && Array.isArray(c.laneBounds) && c.laneBounds.length === c.nodes.length
    ? { rows: atEnd ? c.laneBounds : [...c.laneBounds].reverse(), nF: c.laneBoundsNF, oneWay: c.laneBoundsOneWay } : null;
  return { pts, alongNodeOrder: atEnd, lo: lo + (c.laneShift || 0), hi: hi + (c.laneShift || 0), back, stop: stopBack !== null, bounds, joined: !!best.joined };
}

// the point `dist` back from the last of pts, and the travel direction there (toward the last point)
function pointBackFromEnd(pts, dist) {
  let walked = 0;
  for (let i = pts.length - 1; i > 0; i--) {
    const [bx, by] = pts[i]; const [ax, ay] = pts[i - 1];
    const seg = fastHypot(bx - ax, by - ay); if (seg < 1e-9) continue;
    if (walked + seg >= dist) {
      const t = (dist - walked) / seg;
      return { x: bx + (ax - bx) * t, y: by + (ay - by) * t, dir: [(bx - ax) / seg, (by - ay) / seg] };
    }
    walked += seg;
  }
  return null;
}

/**
 * Collapse one turn:lanes lane value to a paintable arrow, or null.
 * Combined directives ('left;through') paint the turn — it carries the
 * information a driver needs; the atlas has no combo stencils.
 */
function parseTurnDirective(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (!v || v === 'none') return null;
  if (v.includes('merge')) return null;
  if (v.includes('left') || v.includes('reverse')) return 'left';
  if (v.includes('right')) return 'right';
  if (v.includes('through')) return 'through';
  return null;
}

/**
 * Walk back `setbackM` metres from one end of a road geometry.
 * Returns { x, y, dir } where dir is the unit travel direction TOWARD that
 * end, or null for degenerate geometry.
 */
function walkBackFromEnd(geometry, fromEnd, setbackM, terrainData, squareSize) {
  const pts = fromEnd ? [...geometry].reverse() : geometry;
  const world = pts.map((pt) => geoToWorldPoint(pt.lat, pt.lng, terrainData, squareSize, 0));
  let total = 0;
  for (let i = 1; i < world.length; i++) {
    total += fastHypot(world[i][0] - world[i - 1][0], world[i][1] - world[i - 1][1]);
  }
  if (total < 2) return null;
  const target = Math.min(setbackM, total / 2);

  let walked = 0;
  for (let i = 1; i < world.length; i++) {
    const [ax, ay] = world[i - 1];
    const [bx, by] = world[i];
    const seg = fastHypot(bx - ax, by - ay);
    if (seg < 1e-9) continue;
    if (walked + seg >= target) {
      const t = (target - walked) / seg;
      const x = ax + (bx - ax) * t;
      const y = ay + (by - ay) * t;
      // Travel direction toward the junction end = back along the walk.
      const dir = [(ax - bx) / seg, (ay - by) / seg];
      return { x, y, dir };
    }
    walked += seg;
  }
  return null;
}

/**
 * Build turn-arrow decal instances from OSM turn:lanes tags.
 *
 * Arrows are placed per lane, TURN_ARROW_SETBACK_M back from the way end that
 * meets a junction; ways whose tagged end doesn't touch another road are
 * skipped (turn:lanes ways are almost always short junction-approach
 * segments).
 */
export function generateTurnArrowDecals(terrainData, squareSize, { carriageways = null, stops = [] } = {}) {
  const features = terrainData.osmFeatures || [];
  // (lane markings switched off: no arrows either)
  if (!features.length || !exportState.paintOn.markings) return [];

  const roads = features.filter((f) =>
    f?.type === 'road' &&
    Array.isArray(f.geometry) && f.geometry.length >= 2 &&
    f.tags?.highway && !ROAD_SKIP.has(f.tags.highway),
  );
  if (roads.length === 0) return [];

  // A turn-lane way's tagged end must touch another road to count as a
  // junction approach. T-junction ends land on the other road's MID vertex,
  // so count distinct roads across ALL vertices, not just endpoints.
  const roadsAtNode = new Map();
  for (const road of roads) {
    for (const pt of road.geometry) {
      if (!Number.isFinite(pt?.lat) || !Number.isFinite(pt?.lng)) continue;
      const key = makeRoadNodeKey(pt);
      const set = roadsAtNode.get(key) || new Set();
      set.add(road);
      roadsAtNode.set(key, set);
    }
  }

  const { bounds } = terrainData;
  const margin = exportState.roadEdgeMargin * 4 / 3;
  const insideMargin = (x, y) => {
    const worldSize = terrainData.width * squareSize;
    const u = x / worldSize + 0.5;
    const v = 0.5 - y / worldSize;
    return u >= margin && u <= 1 - margin && v >= margin && v <= 1 - margin;
  };

  const instances = [];
  const stat = { ways: 0, onCarriageway: 0, behindStop: 0, behindLines: 0, guessed: 0, noRoom: 0, noJunction: 0, paintedLanes: 0, narrowLane: 0, joined: 0 };

  for (const road of roads) {
    const tags = road.tags || {};
    const highway = tags.highway;
    const oneWay = isOneWayRoad(tags);
    const reversed = isReverseOneWayRoad(tags);

    // Per-direction lane specs. Plain turn:lanes on a two-way road is
    // ambiguous per the wiki — skip it there.
    const specs = [];
    const fwdSpec = tags['turn:lanes:forward'] || ((oneWay && !reversed) ? tags['turn:lanes'] : null);
    const backSpec = tags['turn:lanes:backward'] || ((oneWay && reversed) ? tags['turn:lanes'] : null);
    if (fwdSpec) specs.push({ spec: fwdSpec, towardEnd: true });
    if (backSpec) specs.push({ spec: backSpec, towardEnd: false });
    if (specs.length === 0) continue;

    const style = HIGHWAY_STYLE[highway] ?? DEFAULT_ROAD_STYLE;
    const halfW = estimateRoadHalfWidth(tags, highway, oneWay, style.width);
    const drivableHalf = 0.9 * halfW;

    for (const { spec, towardEnd } of specs) {
      const laneValues = String(spec).split('|');
      const nDir = laneValues.length;
      if (nDir === 0) continue;

      // Opposing-direction lane count shares the same drivable width.
      let nOpp = 0;
      if (!oneWay) {
        const totalTag = parsePositiveInt(tags.lanes);
        const oppTag = parsePositiveInt(tags[towardEnd ? 'lanes:backward' : 'lanes:forward']);
        nOpp = oppTag || (totalTag ? Math.max(1, totalTag - nDir) : nDir);
      }
      const laneWidth = (2 * drivableHalf) / (nDir + nOpp);

      const endPt = towardEnd ? road.geometry[road.geometry.length - 1] : road.geometry[0];
      if (!Number.isFinite(endPt?.lat) || !Number.isFinite(endPt?.lng)) continue;
      if ((roadsAtNode.get(makeRoadNodeKey(endPt))?.size || 0) < 2) { stat.noJunction++; continue; }
      stat.ways++;

      // On the drawn carriageway: in the lanes its lines divide, behind its stop bar or where its lines stop. (From
      // the way's own line and a guessed width, the arrows stood off the painted lanes, a left arrow on the centre
      // line, and 8 m from the junction's middle: past the stop bar, in the crosswalk's way)
      const prevPt = towardEnd ? road.geometry[road.geometry.length - 2] : road.geometry[1];
      const frame = carriageways ? arrowFrameOnCarriageway(carriageways, road, geoToWorldPoint(endPt.lat, endPt.lng, terrainData, squareSize, 0), stops, !!terrainData.roadRules?.leftHandTraffic,
        prevPt ? geoToWorldPoint(prevPt.lat, prevPt.lng, terrainData, squareSize, 0) : null) : null;
      if (frame) {
        stat.onCarriageway++;
        if (frame.joined) stat.joined++;
        if (frame.stop) stat.behindStop++; else stat.behindLines++;
        const wEqual = (frame.hi - frame.lo) / nDir;
        // (the painted lanes of this direction at the arrows' place, left to right as driven: [left, right] offsets on
        // the carriageway. Driven in node order they are the first nF from the right edge, against it the rest; a
        // one-way road's are all of them. Used when the tag lists one value per painted lane.)
        let painted = null;
        if (frame.bounds) {
          const rowAt = (dist) => {
            // the node nearest `dist` back from the end (rows run toward the junction, as frame.pts)
            let acc = 0; let i = frame.pts.length - 1;
            while (i > 0 && acc < dist) { acc += fastHypot(frame.pts[i][0] - frame.pts[i - 1][0], frame.pts[i][1] - frame.pts[i - 1][1]); i--; }
            return frame.bounds.rows[i];
          };
          const row = rowAt(frame.back + TURN_ARROW_GAP_M + 2);
          const lanes = row.length - 1; const nF = frame.bounds.oneWay ? lanes : frame.bounds.nF;
          const mine = frame.bounds.oneWay ? lanes : (frame.alongNodeOrder ? nF : lanes - nF);
          if (mine === nDir) {
            painted = [];
            for (let k = 0; k < nDir; k++) {
              // (with the node order: lane k from the left is under boundary nF - k; against it: over boundary nF + k)
              painted.push(frame.alongNodeOrder || frame.bounds.oneWay
                ? (frame.alongNodeOrder ? [row[nF - k], row[nF - k - 1]] : [row[k], row[k + 1]])
                : [row[nF + k], row[nF + k + 1]]);
            }
            stat.paintedLanes++;
          }
        }
        for (let k = 0; k < nDir; k++) {
          const directive = parseTurnDirective(laneValues[k]);
          if (!directive) continue;
          const w = painted ? Math.abs(painted[k][0] - painted[k][1]) : wEqual;
          // (a lane narrowed to nearly nothing there holds no arrow)
          if (painted && w < TURN_ARROW_MIN_LANE_M) { stat.narrowLane++; continue; }
          const size = Math.min(TURN_ARROW_SIZE[directive], w * 1.35);
          const at = pointBackFromEnd(frame.pts, frame.back + TURN_ARROW_GAP_M + size / 2);
          if (!at) { stat.noRoom++; continue; }
          // (lanes listed left to right as driven: the left of the travel is the carriageway's left when it is driven
          // in its node order)
          const offset = painted ? (painted[k][0] + painted[k][1]) / 2
            : (frame.alongNodeOrder ? frame.hi - (k + 0.5) * w : frame.lo + (k + 0.5) * w);
          const left = [-at.dir[1], at.dir[0]];
          const side = frame.alongNodeOrder ? 1 : -1;   // (the carriageway's left, in the travel's frame)
          const x = at.x + left[0] * side * offset; const y = at.y + left[1] * side * offset;
          if (!insideMargin(x, y)) continue;
          const z = getTerrainHeightAtWorldXY(x, y, terrainData, squareSize) + 0.1;
          instances.push([
            TURN_ARROW_RECT[directive], roundTo(size, 2), 0,
            roundTo(x, 3), roundTo(y, 3), roundTo(z, 3),
            0, 0, 1,
            roundTo(left[0], 6), roundTo(left[1], 6), 0,
            hashString(`${road.id}:${towardEnd ? 'f' : 'b'}:${k}`),
          ]);
        }
        continue;
      }
      stat.guessed++;

      const placed = walkBackFromEnd(road.geometry, towardEnd, TURN_ARROW_SETBACK_M, terrainData, squareSize);
      if (!placed || !insideMargin(placed.x, placed.y)) continue;

      const [dx, dy] = placed.dir;
      const right = [dy, -dx]; // driver-right in the travel frame

      for (let k = 0; k < nDir; k++) {
        const directive = parseTurnDirective(laneValues[k]);
        if (!directive) continue;
        // Lanes are listed left-to-right in the travel direction; opposing
        // lanes occupy the driver-left part of the roadway.
        const offset = -drivableHalf + (nOpp + k + 0.5) * laneWidth;
        const x = placed.x + right[0] * offset;
        const y = placed.y + right[1] * offset;
        if (!insideMargin(x, y)) continue;
        const z = getTerrainHeightAtWorldXY(x, y, terrainData, squareSize) + 0.1;
        const size = Math.min(TURN_ARROW_SIZE[directive], laneWidth * 1.35);

        instances.push([
          TURN_ARROW_RECT[directive],
          roundTo(size, 2),
          0,
          roundTo(x, 3), roundTo(y, 3), roundTo(z, 3),
          0, 0, 1,
          // Tangent must be driver-LEFT: the engine lays the stencil's "up"
          // along −(normal × tangent), so a driver-right tangent rendered
          // every arrow 180° rotated (verified in-game 2026-06-10).
          roundTo(-right[0], 6), roundTo(-right[1], 6), 0,
          hashString(`${road.id}:${towardEnd ? 'f' : 'b'}:${k}`),
        ]);
      }
    }
  }

  if (carriageways) {
    console.log(`[BeamNG Export] Turn arrows: ${instances.length} on ${stat.ways} approach(es) with turn:lanes; ${stat.onCarriageway} on their drawn lanes `
      + `(${stat.behindStop} behind a stop bar, ${stat.behindLines} behind the lane lines' end), ${stat.guessed} from the way's own line (no carriageway found), `
      + `${stat.noRoom} arrow(s) with no room before the junction, ${stat.noJunction} tagged end(s) not at a junction; `
      + `${stat.paintedLanes} approach(es) with each arrow between its lane's painted lines (the mapped lane widths), the rest in equal lanes; `
      + `${stat.narrowLane} arrow(s) left out, the lane under ${TURN_ARROW_MIN_LANE_M} m wide there; `
      + `${stat.joined} approach(es) whose way is drawn as part of a longer road (ways of the same tags joined), the arrows on that road's lanes where the way ends.`);
  }
  return instances;
}
