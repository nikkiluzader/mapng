// Paint at junctions: stop bars, crosswalks and where they may be painted.
// Moved out of exportBeamNGLevel.js unchanged.
import { frameUV } from './mapFrame.js';
import { geoToWorldPoint } from './terrainLookup.js';
import { makeRoadNodeKey } from './roadNetwork.js';
import { ZEBRA_CROSSING_MATERIAL } from './beamngSidewalks.js';
import { carriagewaysAt, isOnCrossingCarriageway, parallelHalfWidthAt, parallelRoadAt } from './roadMarkingCuts.js';
import { collectJunctionApproaches } from './beamngSignals.js';
import { estimateRoadHalfWidth, isOneWayRoad } from './roadWidth.js';
import { fastHypot } from './fastMath.js';
import { getTerrainHeightAtWorldXY, sanitizeBeamNGObjectName } from './beamngExportBase.js';
import { exportState } from './beamngExportState.js';
import { GLOBAL_DECAL_MATERIALS, HIGHWAY_STYLE, DEFAULT_ROAD_STYLE, ROAD_SKIP } from './beamngRoadStyles.js';
import { makeRoadDecal, clipGeometryToMargin, resampleGeometryToSpacing } from './beamngRoadNodes.js';
import { isBridgeRoad, getMarkingStyle } from './beamngRoadLayers.js';
import { FOOTPATH_WIDTH_M } from './beamngPedestrian.js';

// ── Junction markings: stop lines + crosswalks ───────────────────────────────
// OSM maps stop positions (highway=stop), signal stop positions
// (highway=traffic_signals) and pedestrian crossings (highway=crossing) as
// NODES that are vertices of the road way itself, so each marking can be
// placed exactly on the roadway with the road's own tangent.
const STOP_BAR_THICKNESS_M = 0.45;        // MUTCD stop bars are 12-24 in

const CROSSWALK_LINE_WIDTH_M = 0.3;

const CROSSWALK_LINE_GAP_HALF_M = 1.2;    // transverse pair, 2.4 m apart

const CROSSWALK_ZEBRA_WIDTH_M = 3;        // the game's zebra paint, across the road

const CROSSWALK_ZEBRA_REPEAT_M = 5;       // (the game's default, as Italy lays it)

// Painted span stays inside the edge lines (0.9 × halfWidth).
const JUNCTION_MARK_SPAN_FACTOR = 0.88;

// With the drawn carriageway known: paint stops this far inside its edge.
const JUNCTION_MARK_EDGE_INSET_M = 0.3;

const STOP_BAR_CENTRE_GAP_M = 0.25;

// Crosswalk lines keep this far off crossing roads' carriageways, moving at
// most CROSSWALK_MAX_SHIFT_M along their road; lines stop this far short.
const CROSSWALK_CLEAR_M = 1.6;

const CROSSWALK_MAX_SHIFT_M = 12;

const CROSSWALK_LINE_CLEAR_M = 0.5;

function shouldPaintCrossing(tags = {}) {
  const crossing = String(tags.crossing ?? '').trim().toLowerCase();
  if (['unmarked', 'informal', 'no'].includes(crossing)) return false;
  if (String(tags['crossing:markings'] ?? '').trim().toLowerCase() === 'no') return false;
  return true;
}

const HANGING_STRUCTURES = new Set(['suspension', 'cable-stayed', 'simple-suspension']);

/**
 * Piers and footbridges as deck lines: [{ nodes, half, wood }]. wood: true (a pier, a boardwalk, a
 * wooden surface), false (a paved one), or 'overWater' for a footbridge with no surface tag: planks
 * where it crosses water and stands alone, concrete otherwise (buildDeckRuns decides).
 */
export function buildDeckPaths(terrainData, squareSize) {
  const out = [];
  for (const f of terrainData.osmFeatures || []) {
    const tags = f.tags || {};
    const pier = f.type === 'pier';
    if (!pier && !(['footway', 'path', 'cycleway'].includes(tags.highway) && isBridgeRoad(tags))) continue;
    if (!(f.geometry?.length > 1)) continue;
    const tagged = Number.parseFloat(tags.width);
    const half = (Number.isFinite(tagged) && tagged > 0 ? Math.min(12, Math.max(1, tagged)) : pier ? 2.4 : FOOTPATH_WIDTH_M[tags.highway] ?? 1.8) / 2;
    const concrete = ['concrete', 'asphalt', 'paved', 'paving_stones'].includes(tags.surface);
    for (const piece of clipGeometryToMargin(f.geometry, terrainData.bounds)) {
      const nodes = resampleGeometryToSpacing(piece, 2).map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0));
      const layer = Number.parseFloat(tags.layer);
      // (hung from cables, a suspension or cable-stayed footbridge stands on nothing: no posts under it)
      const hanging = HANGING_STRUCTURES.has(String(tags['bridge:structure'] || '').toLowerCase()) || ['suspension', 'cable-stayed'].includes(String(tags.bridge || '').toLowerCase());
      out.push({ id: f.id, nodes, half, bridge: !pier, hanging, sidewalk: tags.footway === 'sidewalk', wood: concrete ? false : (pier || tags.surface === 'wood' || tags.bridge === 'boardwalk') ? true : tags.surface ? false : 'overWater', ...(Number.isFinite(layer) ? { layer } : {}) });
    }
  }
  return out;
}

/**
 * Build stop-line and crosswalk DecalRoads from OSM point features.
 *
 * Returns an array of DecalRoad objects (no group wrapper).
 */
export function generateJunctionMarkingDecals(terrainData, squareSize, { carriageways = null } = {}) {
  const features = terrainData.osmFeatures || [];
  if (!features.length) return [];
  const americasCrossings = getMarkingStyle(terrainData.roadRules) === 'americas';

  const roads = features.filter((f) =>
    f?.type === 'road' &&
    Array.isArray(f.geometry) && f.geometry.length >= 2 &&
    f.tags?.highway && !ROAD_SKIP.has(f.tags.highway),
  );
  if (roads.length === 0) return [];

  // Index every road vertex by the shared node-key convention so point
  // features can be matched to the way they sit on.
  const vertexIndex = new Map();
  for (const road of roads) {
    road.geometry.forEach((pt, index) => {
      if (!Number.isFinite(pt?.lat) || !Number.isFinite(pt?.lng)) return;
      const key = makeRoadNodeKey(pt);
      const entries = vertexIndex.get(key) || [];
      entries.push({ road, index });
      vertexIndex.set(key, entries);
    });
  }

  const { bounds } = terrainData;
  const margin = exportState.roadEdgeMargin * 4 / 3;
  const insideMargin = (pt) => {
    const { u, v } = frameUV(bounds, pt.lat, pt.lng);
    return u >= margin && u <= 1 - margin && v >= margin && v <= 1 - margin;
  };

  // Road tangent (unit, world XY) at vertex `index`, central difference.
  const tangentAt = (road, index) => {
    const geom = road.geometry;
    const a = geom[Math.max(0, index - 1)];
    const b = geom[Math.min(geom.length - 1, index + 1)];
    const [ax, ay] = geoToWorldPoint(a.lat, a.lng, terrainData, squareSize, 0);
    const [bx, by] = geoToWorldPoint(b.lat, b.lng, terrainData, squareSize, 0);
    const len = fastHypot(bx - ax, by - ay);
    if (len < 1e-6) return null;
    return [(bx - ax) / len, (by - ay) / len];
  };

  const nodeAt = (x, y, width) => [
    Math.round(x * 1000) / 1000,
    Math.round(y * 1000) / 1000,
    Math.round((getTerrainHeightAtWorldXY(x, y, terrainData, squareSize) + 0.1) * 1000) / 1000,
    width,
  ];

  const decals = [];
  const pushLine = (baseName, cx, cy, dirX, dirY, fromM, toM, lineWidth) => {
    if ((baseName === 'jm_stopline' && !exportState.paintOn.markings) || (baseName === 'jm_crosswalk' && !exportState.paintOn.crosswalks)) return;
    const nodes = [
      nodeAt(cx + dirX * fromM, cy + dirY * fromM, lineWidth),
      nodeAt(cx + dirX * toM, cy + dirY * toM, lineWidth),
    ];
    const name = sanitizeBeamNGObjectName(`${baseName}_${decals.length + 1}`);
    const decal = makeRoadDecal(nodes, name, 'junction_markings', {
      material: GLOBAL_DECAL_MATERIALS.lineWhite,
      renderPriority: 1, breakAngle: 1, textureLength: 6.4,
    });
    if (decal) decals.push(decal);
  };

  let stopCount = 0;
  let crossingCount = 0;
  const paintedCrossingKeys = new Set();

  const roadMetricsAt = (road, index, pt) => {
    const roadTags = road.tags || {};
    const highway = roadTags.highway;
    const tangent = tangentAt(road, index);
    if (!tangent) return null;
    const oneWay = isOneWayRoad(roadTags);
    const [px, py] = geoToWorldPoint(pt.lat, pt.lng, terrainData, squareSize, 0);
    // The painted carriageway's real width where the decals exist.
    const drawnHalf = carriageways ? parallelHalfWidthAt(carriageways, px, py, tangent) : null;
    const style = HIGHWAY_STYLE[highway] ?? DEFAULT_ROAD_STYLE;
    const halfW = drawnHalf
      ? Math.max(1, drawnHalf - JUNCTION_MARK_EDGE_INSET_M)
      : JUNCTION_MARK_SPAN_FACTOR * estimateRoadHalfWidth(roadTags, highway, oneWay, style.width);
    return { roadTags, tangent, oneWay, halfW, px, py };
  };

  // A crosswalk mapped inside the junction box moves out along its own road
  // until it clears the crossing roads (BeamNG.Earth puts crosswalks just
  // outside each corner). Null when there's no room.
  const clearOfCrossingRoads = (m) => {
    if (!carriageways) return [m.px, m.py];
    const blocked = (x, y) => isOnCrossingCarriageway(carriageways, x, y, CROSSWALK_CLEAR_M, m.tangent);
    if (!blocked(m.px, m.py)) return [m.px, m.py];
    for (let shift = 0.5; shift <= CROSSWALK_MAX_SHIFT_M; shift += 0.5) {
      for (const sign of [1, -1]) {
        const x = m.px + m.tangent[0] * shift * sign;
        const y = m.py + m.tangent[1] * shift * sign;
        if (!blocked(x, y)) return [x, y];
      }
    }
    return null;
  };
  const zones = [];
  const stops = [];

  // A crossing's paint style, for crossing nodes and ways alike: crossing:markings as mapped; a zebra by its older tags
  // (crossing=zebra, the UK's crossing_ref=zebra); unsaid, the region's usual (two lines in the Americas, zebra bars
  // elsewhere). Nodes always drew two lines and read no tag (coverage level, 2026-11-24).
  const crossingStyle = (tags = {}) => {
    const tagged = String(tags['crossing:markings'] ?? '').trim().toLowerCase();
    if (tagged && tagged !== 'yes') return tagged;
    if (String(tags.crossing ?? '').toLowerCase() === 'zebra' || String(tags.crossing_ref ?? '').toLowerCase() === 'zebra') return 'zebra';
    return americasCrossings ? 'lines' : 'zebra';
  };
  // (bars for zebra and ladder; everything else mapped, lines and dots, as two lines)
  const isBarStyle = (style) => style === 'zebra' || style.startsWith('ladder');

  // Transverse crosswalk at a crossing node: two full-width lines straddling it, or the game's zebra bars across the
  // road, by its style.
  const paintCrosswalk = (road, index, pt, tags = {}) => {
    const key = makeRoadNodeKey(pt);
    if (paintedCrossingKeys.has(key)) return;
    const m = roadMetricsAt(road, index, pt);
    if (!m) return;
    paintedCrossingKeys.add(key);
    const spot = clearOfCrossingRoads(m);
    if (!spot) return;
    let [cx, cy] = spot;
    // Square to the drawn road where the crosswalk ends up: the tangent at a
    // junction vertex is bent by the other road.
    const drawn = carriageways ? parallelRoadAt(carriageways, cx, cy, m.tangent) : null;
    // (centred on the drawn road: on a road drawn off its mapped line by placement tags the crossing sat across the
    // mapped line, off the road's middle (thecoachtoma, Discord 2026-11-26))
    if (drawn?.centre) [cx, cy] = drawn.centre;
    const tangent = drawn?.dir ?? m.tangent;
    const halfW = drawn ? Math.max(1, drawn.half - JUNCTION_MARK_EDGE_INSET_M) : m.halfW;
    const perp = [-tangent[1], tangent[0]];
    const style = crossingStyle(tags);
    if (isBarStyle(style)) {
      const decal = exportState.paintOn.crosswalks ? makeRoadDecal([nodeAt(cx - perp[0] * halfW, cy - perp[1] * halfW, CROSSWALK_ZEBRA_WIDTH_M), nodeAt(cx + perp[0] * halfW, cy + perp[1] * halfW, CROSSWALK_ZEBRA_WIDTH_M)], sanitizeBeamNGObjectName(`jm_zebra_${decals.length + 1}`), 'junction_markings', {
        material: ZEBRA_CROSSING_MATERIAL, renderPriority: 1, breakAngle: 1, textureLength: CROSSWALK_ZEBRA_REPEAT_M,
      }) : null;
      if (decal) decals.push(decal);
      if (style.startsWith('ladder')) for (const side of [-1, 1]) pushLine('jm_crosswalk', cx + tangent[0] * (CROSSWALK_ZEBRA_WIDTH_M / 2 + 0.1) * side, cy + tangent[1] * (CROSSWALK_ZEBRA_WIDTH_M / 2 + 0.1) * side, perp[0], perp[1], -halfW, halfW, CROSSWALK_LINE_WIDTH_M);
    } else {
      for (const side of [-1, 1]) {
        pushLine(
          'jm_crosswalk',
          cx + tangent[0] * CROSSWALK_LINE_GAP_HALF_M * side,
          cy + tangent[1] * CROSSWALK_LINE_GAP_HALF_M * side,
          perp[0], perp[1], -halfW, halfW, CROSSWALK_LINE_WIDTH_M,
        );
      }
    }
    // Lines along the road stop at the crosswalk.
    zones.push({
      x: cx, y: cy, ux: tangent[0], uy: tangent[1],
      halfLength: CROSSWALK_LINE_GAP_HALF_M + CROSSWALK_LINE_WIDTH_M / 2 + CROSSWALK_LINE_CLEAR_M,
      halfWidth: halfW + 1,
    });
    crossingCount++;
  };

  // A crossing mapped as a way is drawn along that way, in the style mapped:
  // its ends are the sidewalks' own, so the paint meets them. Lines for
  // crossing:markings=lines, the game's zebra bars for zebra, between two
  // lines for a ladder; unsaid, the region's usual.
  const roadIndex = carriageways;   // (the index of the drawn carriageways)
  const paintCrossingWay = (feature, tags) => {
    if (!roadIndex) return false;
    const pts = feature.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0));
    const samples = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const L = fastHypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      const n = Math.max(1, Math.ceil(L / 0.25));
      for (let k = 0; k < n; k++) samples.push([pts[i][0] + ((pts[i + 1][0] - pts[i][0]) * k) / n, pts[i][1] + ((pts[i + 1][1] - pts[i][1]) * k) / n]);
    }
    samples.push(pts[pts.length - 1]);
    let best = null; let from = null;
    samples.forEach((q, i) => {
      const on = carriagewaysAt(roadIndex, q[0], q[1], 0).length > 0;
      if (on && from === null) from = i;
      if (from !== null && (!on || i === samples.length - 1)) {
        const to = on ? i : i - 1;
        if (!best || to - from > best[1] - best[0]) best = [from, to];
        from = null;
      }
    });
    if (!best) return false;
    const a = samples[best[0]]; const b = samples[best[1]];
    const span = fastHypot(b[0] - a[0], b[1] - a[1]);
    if (span < 2) return false;
    const dir = [(b[0] - a[0]) / span, (b[1] - a[1]) / span];
    const perp = [-dir[1], dir[0]];
    const cx = (a[0] + b[0]) / 2; const cy = (a[1] + b[1]) / 2;
    const half = span / 2;
    // (unmarked as to its style: the region's usual crossing, two lines in
    // the Americas, zebra bars elsewhere; crossing:markings=yes says only that it is marked)
    const style = crossingStyle(tags);
    if (!isBarStyle(style)) {
      for (const side of [-1, 1]) pushLine('jm_crosswalk', cx + perp[0] * CROSSWALK_LINE_GAP_HALF_M * side, cy + perp[1] * CROSSWALK_LINE_GAP_HALF_M * side, dir[0], dir[1], -half, half, CROSSWALK_LINE_WIDTH_M);
    } else {
      const decal = exportState.paintOn.crosswalks ? makeRoadDecal([nodeAt(a[0], a[1], CROSSWALK_ZEBRA_WIDTH_M), nodeAt(b[0], b[1], CROSSWALK_ZEBRA_WIDTH_M)], sanitizeBeamNGObjectName(`jm_zebra_${decals.length + 1}`), 'junction_markings', {
        material: ZEBRA_CROSSING_MATERIAL, renderPriority: 1, breakAngle: 1, textureLength: CROSSWALK_ZEBRA_REPEAT_M,
      }) : null;
      if (decal) decals.push(decal);
      if (style.startsWith('ladder')) {
        for (const side of [-1, 1]) pushLine('jm_crosswalk', cx + perp[0] * (CROSSWALK_ZEBRA_WIDTH_M / 2 + 0.1) * side, cy + perp[1] * (CROSSWALK_ZEBRA_WIDTH_M / 2 + 0.1) * side, dir[0], dir[1], -half, half, CROSSWALK_LINE_WIDTH_M);
      }
    }
    zones.push({ x: cx, y: cy, ux: perp[0], uy: perp[1], halfLength: CROSSWALK_LINE_GAP_HALF_M + CROSSWALK_LINE_WIDTH_M / 2 + CROSSWALK_LINE_CLEAR_M, halfWidth: half + 1 });
    for (const p of feature.geometry) paintedCrossingKeys.add(makeRoadNodeKey(p));
    crossingCount++;
    return true;
  };

  // Crossings mapped as WAYS (footway/cycleway with *=crossing), with no road
  // drawn to measure against: painted where the way shares a vertex with the
  // road. Crossing NODES are handled below.
  for (const feature of features) {
    const tags = feature.tags || {};
    // (a crossing's paved outline, area:highway, is not a line to paint along)
    const isCrossingWay = !tags['area:highway'] && tags.area !== 'yes' &&
      (tags.footway === 'crossing' || tags.cycleway === 'crossing' || tags.path === 'crossing');
    if (!isCrossingWay || !shouldPaintCrossing(tags)) continue;
    if (!Array.isArray(feature.geometry) || feature.geometry.length < 2) continue;
    if (paintCrossingWay(feature, tags)) continue;

    for (const pt of feature.geometry) {
      if (!Number.isFinite(pt?.lat) || !Number.isFinite(pt?.lng) || !insideMargin(pt)) continue;
      const entries = vertexIndex.get(makeRoadNodeKey(pt)) || [];
      for (const { road, index } of entries) {
        paintCrosswalk(road, index, pt, tags);
      }
    }
  }

  for (const feature of features) {
    if (!Array.isArray(feature?.geometry) || feature.geometry.length !== 1) continue;
    const tags = feature.tags || {};
    const kind = tags.highway;
    if (kind !== 'crossing' || !shouldPaintCrossing(tags)) continue;

    const pt = feature.geometry[0];
    if (!Number.isFinite(pt?.lat) || !Number.isFinite(pt?.lng) || !insideMargin(pt)) continue;

    const entries = vertexIndex.get(makeRoadNodeKey(pt));
    if (!entries || entries.length === 0) continue;
    // A node shared by several distinct roads is the junction node itself
    // (common for older traffic_signals mapping) — a bar there would sit in
    // the middle of the intersection.
    const distinctRoads = new Set(entries.map((e) => e.road));
    if (distinctRoads.size > 1) continue;

    const { road, index } = entries[0];
    paintCrosswalk(road, index, pt, tags);
  }

  // Stop bars at the same stop points the AI uses (signals + stop signs, one
  // per approach; beamngSignals.collectJunctionApproaches), across the lanes
  // that approach: the kerb half of a two-way road, all of a one-way.
  const junctions = collectJunctionApproaches(terrainData);
  const leftHandTraffic = !!terrainData.roadRules?.leftHandTraffic;
  const approaches = junctions
    ? [...junctions.intersections.flatMap((i) => i.approaches), ...junctions.stopApproaches]
    : [];
  for (const approach of approaches) {
    const ll = junctions.projector.unproject(approach.x, approach.y);
    if (!insideMargin(ll)) continue;
    let [px, py] = geoToWorldPoint(ll.lat, ll.lng, terrainData, squareSize, 0);
    const len = fastHypot(approach.dir[0], approach.dir[1]) || 1;
    const dir = [approach.dir[0] / len, approach.dir[1] / len];
    const right = [dir[1], -dir[0]];
    const kerb = leftHandTraffic ? [-right[0], -right[1]] : right;
    // (on the drawn road, from its centre line: a road drawn off its mapped line by placement tags had its stop bar
    // across the mapped line, part of it off the road (thecoachtoma, Discord 2026-11-26))
    const drawn = carriageways ? parallelRoadAt(carriageways, px, py, dir) : null;
    if (drawn?.centre) [px, py] = drawn.centre;
    const drawnHalf = drawn?.half ?? null;
    const halfW = Math.max(1, (drawnHalf ?? approach.halfWidth) - JUNCTION_MARK_EDGE_INSET_M);
    const fromM = approach.oneWay ? -halfW : STOP_BAR_CENTRE_GAP_M;
    pushLine('jm_stopline', px, py, kerb[0], kerb[1], fromM, halfW, STOP_BAR_THICKNESS_M);
    stops.push({ x: px, y: py, dir });
    stopCount++;
  }

  if (decals.length > 0) {
    console.log(`[BeamNG Export] Junction markings: ${stopCount} stop bars, ${crossingCount} crosswalks`);
  }
  // Crosswalk bands, for cutting the road's own lines (see generateDecalRoads).
  Object.defineProperty(decals, 'zones', { value: zones, enumerable: false });
  // (the stop bars, for the turn arrows behind them)
  Object.defineProperty(decals, 'stops', { value: stops, enumerable: false });
  return decals;
}
