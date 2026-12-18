// The level's DecalRoads, built step by step: every road's pieces, layers, paint and AI path, roads onto
// dams, the node spacing a big level needs, tunnel footprints, short gaps bridged and drag strips.
// Moved out of exportBeamNGLevel.js unchanged.
import { isWinter, buildIceNearWater, ICE_NEAR_WATER_M, winterIcyRoads } from './winterWonderland.js';
import { levelLatLng } from './mapFrame.js';
import { planDams, damAt } from './dams.js';
import {
  findCarriagewaySplits, splitShiftAt, splitTaperAt, splitHalfAt, splitLaneShiftAt, splitEdgeLineAt,
} from './carriagewaySplits.js';
import { placementShift, placementShiftAt, laneCounts, laneWidthsAlong, laneWidthsAt } from './lanePlacement.js';
import { isTransition, transitionMoveAt } from './placedRoads.js';
import { geoToWorldPoint } from './terrainLookup.js';
import { buildStructureGraph } from './structures/graph.js';
import { findCrossings } from './structures/crossings.js';
import { part } from './tagModels.js';
import { mergingLinks, mergingLinkEnds, cutAtOuterLane, fanInShift } from './mergingLinks.js';
import { solveProfilesSteps, gradeLimit } from './structures/profileSolve.js';
import { appendAll } from './keepInPlace.js';
import { classifyStructures } from './structures/structureRules.js';
import { ringPlanePins } from './structures/rings.js';
import { seamRoadsOut, seamRoadPins } from './chunkSeamRoads.js';
import { junctionMouthPins, mouthsToRefuse } from './structures/junctionMouths.js';
import { lidarPins } from './lidarDecks.js';
import { shapingSwitches, allShaping, shapingPlan, rawDeckClasses } from './structures/shaping.js';
import { checkJoints, checkGrades, checkCrossings } from './structures/metrics.js';
import { buildRoadNetwork, getEffectiveRoadLayer, makeRoadNodeKey, mergeLinearRoadSegments } from './roadNetwork.js';
import { collectGiveWayNodeKeys, geometryHasGiveWay } from './beamngMapNavigation.js';
import { planTurningCircles, turningCircleCarriageway, turningCircleDecalNodes } from './turningCircles.js';
import { isCurbedClass } from './beamngSidewalks.js';
import { deckHeightAt } from './beamngBridges.js';
import {
  nearestOnTunnel, onCuttingFloor, isBoredTunnelTag, tunnelRoadZ, tunnelApronLength, LINING_M, extraAt,
} from './beamngTunnels.js';
import { buildCarriagewayIndex } from './roadMarkingCuts.js';
import { RAIL_DEPTH_M, railHalfWidth, railSegmentsFrom, streetRunningTest } from './railways.js';
import {
  prepareRailEdges, unjoinedRailCrossings, markUnjoinedCrossing, pathRailCrossings, TRAMLINE_MATERIAL,
} from './railTrack.js';
import {
  buildCurbedStreetClassifier, buildUrbanRoadClassifier, estimateRoadCrossSection, isOneWayRoad,
  NON_DRIVEABLE_HIGHWAYS, laneSplit,
} from './roadWidth.js';
import { fastHypot } from './fastMath.js';
import {
  roundTo, BEAMNG_EXPORT_SERVICE_LOG, getTerrainHeightAtWorldXY, generatePersistentId, sanitizeBeamNGObjectName,
  distanceToLine,
} from './beamngExportBase.js';
import { exportState, ROAD_NODE_SPACING_M } from './beamngExportState.js';
import { buildSnowGround } from './osmTerrainMaterials.js';
import {
  isReverseOneWayRoad, GLOBAL_DECAL_MATERIALS, unpavedLook, PAVING_MATERIALS, pavingLook, shouldGenerateDecalRoads, HIGHWAY_STYLE,
  DEFAULT_ROAD_STYLE, getDecalRoadNavMetadata, UNPAVED_ROAD_MATERIALS, ROAD_SKIP, getDecalMergeStyleKey,
  buildStableDecalHalfWidthMap, hasWidthTags, getDecalWidthCorridorKey, getMergedRoadRenderTags,
  getEndpointTrimProfile,
} from './beamngRoadStyles.js';
import { laneLineShares, sharesFromAcross, findWidthTapers, mappedLaneWidthEnds, steadyDirAt } from './beamngWidthTapers.js';
import { clipGeometryToMargin, easeTightNodes, resampleGeometryToSpacing, chunkPolyline } from './beamngRoadNodes.js';
import {
  isBridgeRoad, getMarkingStyle, EDGE_LINE_INSET_M, markingLaneCounts, acrossCounts, getLayeredRoadDecals,
  isCutPaintLayer, cutPaintAtOtherRoads, cutSurfaceAtOtherSurfaces,
} from './beamngRoadLayers.js';
import { buildPedestrianStreetDecals, isFootTunnelWay, isFootpathWay, footpathWidthM } from './beamngPedestrian.js';
import { buildWaterLookup } from './beamngWaterLookup.js';
import { heightMapEditor } from './beamngHeightEdits.js';
import {
  solveExportBridges, ROOF_SLAB_M, ROOFED_MIN_M, CUTTING_ROAD_REACH_M, CUTTING_SAMPLE_REACH_M, CUTTING_WALL_MIN_M,
  CUTTING_FLOOR_PAST_M, CUTTING_FLOOR_TOL_M,
} from './beamngBridgeGrading.js';
import { DAM_ROAD_LIFT_M, DAM_BANKS_AGREE_M, solveExportTunnels, joinTunnelPhases } from './beamngTunnelGrading.js';
import { generateJunctionMarkingDecals } from './beamngJunctionPaint.js';

// footways and other paths: a level crossing of one is a foot crossing
export const PATH_HIGHWAYS = new Set(['footway', 'cycleway', 'path', 'pedestrian', 'steps', 'bridleway']);

/**
 * A road's points cut where it steps onto or off a dam (dams.js), each piece
 * sharing its end node with the next: the game's decal draws on a dam's crest
 * object only as a piece of its own, as on a bridge deck.
 */
export function splitAtDams(points, dams, toWorld) {
  if (!dams?.length || points.length < 3) return [points];
  const on = points.map((pt) => { const [x, y] = toWorld(pt); return !!damAt(dams, x, y); });
  if (!on.some(Boolean)) return [points];
  const out = [];
  let start = 0;
  for (let i = 1; i < points.length; i++) {
    if (on[i] === on[i - 1]) continue;
    // (the piece on the dam takes the step's outer node too: its ends reach the rock)
    const cut = on[i] ? i - 1 : i;
    if (cut > start) { out.push(points.slice(start, cut + 1)); start = cut; }
  }
  out.push(points.slice(start));
  return out.filter((p) => p.length >= 2);
}

const DAM_DECAL_RAMP_M = 8;

/** A ground-following decal cut at the dams it crosses: [decal...], the pieces on a dam at its crest and over objects. */
export function decalOntoDams(decal, dams) {
  const nodes = decal?.nodes;
  if (!dams?.length || !Array.isArray(nodes) || nodes.length < 2) return [decal];
  const on = nodes.map((nd) => damAt(dams, nd[0], nd[1]) || null);
  if (!on.some(Boolean)) return [decal];
  const pieces = []; let start = 0;
  for (let i = 1; i <= nodes.length; i++) {
    if (i < nodes.length && on[i] === on[i - 1]) continue;
    pieces.push([start, i - 1, on[i - 1]]); start = i;
  }
  const out = [];
  pieces.forEach(([a, b, dam], k) => {
    // (a piece on the dam reaches one node out onto the bank each way, at the crest's height: its ends meet the road)
    const from = dam ? Math.max(0, a - 1) : a; const to = dam ? Math.min(nodes.length - 1, b + 1) : b;
    if (to - from < 1) return;
    const cut = nodes.slice(from, to + 1);
    // (on the dam at its crest; its two ends come from the bank's ground to the crest over DAM_DECAL_RAMP_M, as the
    // crest's top does: dams.js crestZAlong)
    const run = [0]; for (let i = 1; i < cut.length; i++) run.push(run[i - 1] + fastHypot(cut[i][0] - cut[i - 1][0], cut[i][1] - cut[i - 1][1]));
    const zOn = (i) => {
      let z = dam.crest + DAM_ROAD_LIFT_M;
      for (const [far, bank] of [[run[i], cut[0][2]], [run.at(-1) - run[i], cut.at(-1)[2]]]) {
        if (!Number.isFinite(bank) || Math.abs(bank - dam.crest) > DAM_BANKS_AGREE_M || far >= DAM_DECAL_RAMP_M) continue;
        const k = far / DAM_DECAL_RAMP_M; z = bank + (z - bank) * k * k * (3 - 2 * k);
      }
      return Math.round(z * 1000) / 1000;
    };
    const piece = { ...decal, nodes: cut.map((nd, i) => (dam ? [nd[0], nd[1], zOn(i), ...nd.slice(3)] : [...nd])) };
    piece.name = pieces.length > 1 ? `${decal.name}_${dam ? 'dam' : 'g'}${k + 1}` : decal.name;
    if (dam) piece.overObjects = true;
    if (decal.persistentId) piece.persistentId = generatePersistentId();
    out.push(piece);
  });
  return out.length ? out : [decal];
}

// BeamNG builds a level's DecalRoads in one pass at load, and past ~800k
// nodes in all that pass draws nothing: a single-tile 8 km export at 8 m/px
// (926k nodes over 1913 km of decal layers) loaded with every road
// invisible (in game, 2026-10-28; 809k still drew). An export whose roads
// would exceed DECAL_NODE_BUDGET at the base spacing spreads its nodes out
// (decals hug the terrain between them anyway); normal exports keep 2 m.
const DECAL_NODE_BUDGET = 650000;

const DECAL_LAYERS_PER_ROAD = 2.3;   // surface, paint and AI layers per road metre, measured

const MAX_ROAD_NODE_SPACING_M = 6;
// A piece running at a slant into a joint keeps this much clear of nodes before its end (the game folds a shorter step)
const SLANT_END_CLEAR_M = 1.5;
// At a fork or a join of one-way roads a piece carries on into the next one within this bend
const FORK_CARRY_MAX_RAD = Math.PI / 3;

/** The node spacing that keeps this export's road decals within budget (and sets it). */
export function chooseRoadNodeSpacing(osmFeatures = [], { apply = true } = {}) {
  let lengthM = 0;
  for (const f of osmFeatures) {
    if (f?.type !== 'road' || !(f.geometry?.length >= 2)) continue;
    const g = f.geometry;
    for (let i = 1; i < g.length; i++) {
      const dy = (g[i].lat - g[i - 1].lat) * 111320;
      const dx = (g[i].lng - g[i - 1].lng) * 111320 * Math.cos((g[i].lat * Math.PI) / 180);
      lengthM += fastHypot(dx, dy);
    }
  }
  const nodes = (lengthM / ROAD_NODE_SPACING_M) * DECAL_LAYERS_PER_ROAD;
  const spacing = Math.min(MAX_ROAD_NODE_SPACING_M, ROAD_NODE_SPACING_M * Math.max(1, nodes / DECAL_NODE_BUDGET));
  // (apply false: asked for a whole level whose chunks are exported one by one, services/exportBeamNGLevel.js)
  if (apply) exportState.roadNodeSpacingM = spacing;
  return { spacing, lengthKm: lengthM / 1000, estimatedNodes: Math.round(nodes) };
}

const EASE_ROOF_TOL_M = 0.15;   // a street's ground this little under a tunnel's roof still counts as on it

// For each structure-graph edge, the segment indices of its own road: itself and the edges it carries straight on
// into through a node (leaving that node within WALL_STRAIGHT_ON_DEG of opposite directions). The wing walls take an
// arm joining at an angle as another road, and its pavement as no place for a block.
const WALL_STRAIGHT_ON_DEG = 35;

export function wingWallSameRoad(graph) {
  const edges = graph?.edges || [];
  const atNode = new Map();
  const leave = (e, start) => {
    const n = e.s.length; const i0 = start ? 0 : n - 1; const i1 = start ? Math.min(n - 1, 1) : Math.max(0, n - 2);
    const dx = e.x[i1] - e.x[i0]; const dy = e.y[i1] - e.y[i0]; const L = fastHypot(dx, dy) || 1;
    return [dx / L, dy / L];
  };
  edges.forEach((e, k) => {
    for (const [id, start] of [[e.from, true], [e.to, false]]) {
      if (id === undefined) continue;
      if (!atNode.has(id)) atNode.set(id, []);
      atNode.get(id).push([k, leave(e, start)]);
    }
  });
  const lim = -Math.cos((WALL_STRAIGHT_ON_DEG * Math.PI) / 180);
  return edges.map((e, k) => {
    const own = new Set([e.seg, `way:${e.wayId}`]);
    for (const id of [e.from, e.to]) {
      const here = atNode.get(id) || [];
      // (the one that carries straight on, the most opposite: a street's next piece, not a service road joining at a
      // sharp angle, which a threshold alone took for the street and walled across in Tignes)
      for (const m of here.filter(([j]) => j === k).map(([, d]) => d)) {
        let best = null; let bestDot = lim;
        for (const [j, d] of here) {
          if (j === k) continue;
          const dot = m[0] * d[0] + m[1] * d[1];
          if (dot <= bestDot) { bestDot = dot; best = j; }
        }
        if (best !== null) { own.add(edges[best].seg); own.add(`way:${edges[best].wayId}`); }
      }
    }
    return own;
  });
}

// A tunnel's footprint on the ground for the paving: its line through the tube and its approach cuttings, as wide as
// the tube's walls, as a ring of world points (the shape building footprints come in).
const TUNNEL_FOOTPRINT_PAD_M = 0.3;

export function tunnelFootprints(tunnels) {
  const rings = [];
  for (const t of tunnels || []) {
    const L = t.line || [];
    if (L.length < 2 || !Number.isFinite(t.W)) continue;
    let i0 = t.iS; let i1 = t.iN;
    // (a footpath's underpass: its tube alone. Its approaches are the path itself, and the path's own paving runs
    // along them to the mouth: with the approaches in the footprint an asphalt footway stopped 14 m short of its
    // underpass, bare ground between, structures test level 2026-12-12)
    if (t.foot !== true) {
      while (i0 > 0 && L[i0 - 1].kind === 'cut') i0--;
      while (i1 < L.length - 1 && L[i1 + 1].kind === 'cut') i1++;
    }
    const half = t.W + LINING_M + TUNNEL_FOOTPRINT_PAD_M;
    const left = []; const right = [];
    for (let i = i0; i <= i1; i++) {
      const p = L[i];
      let tx = p.tx; let ty = p.ty;
      if (!Number.isFinite(tx) || !Number.isFinite(ty)) {
        const a = L[Math.max(0, i - 1)]; const b = L[Math.min(L.length - 1, i + 1)];
        const d = fastHypot(b.x - a.x, b.y - a.y) || 1; tx = (b.x - a.x) / d; ty = (b.y - a.y) / d;
      }
      left.push([p.x - ty * half, p.y + tx * half, 0]);
      right.push([p.x + ty * half, p.y - tx * half, 0]);
    }
    if (left.length >= 2) rings.push([...left, ...right.reverse()]);
  }
  return rings;
}

/** The paving materials the decal groups use, by name (for main.materials.json). */
export function usedPavingMaterials(groups) {
  // (as this export lays each paving: with the texture pack's ground sets, the level's own set)
  // (asked only for the pavings the level has: asking takes the level's set, and a taken set is copied into the level)
  const pavingKey = new Map(Object.keys(PAVING_MATERIALS).map((k) => [PAVING_MATERIALS[k].material.name, k]));
  const byName = new Map();
  // (the railways' tram-rail decal: level crossings and trams in their streets)
  byName.set(TRAMLINE_MATERIAL.name, TRAMLINE_MATERIAL);
  // (the unpaved surfaces MapNG defines itself: sand, grass)
  for (const m of Object.values(UNPAVED_ROAD_MATERIALS)) byName.set(m.name, m);
  const used = {};
  for (const group of groups) {
    for (const item of group.__items || []) {
      if (byName.has(item.material)) used[item.material] = byName.get(item.material);
      else if (pavingKey.has(item.material) && !used[item.material]) used[item.material] = pavingLook(pavingKey.get(item.material)).material;
    }
  }
  return used;
}

// A short untagged way between two bridge ways, joined by nothing else at
// either end, is the same structure: mappers tag only the spans over
// something (Norfolk's VA 337 flyovers: 14-29 m bridges with 17-54 m gaps
// over the tunnel cuttings; a 76 m embankment between its I-264 ramp's two
// bridges). Left on the ground, the road dives into the gap between its
// decks; where it does lie on the ground, the deck is laid on it.
const BRIDGE_GAP_MAX_M = 100;

const GAP_MINOR_HIGHWAYS = new Set(['service', 'track', 'path', 'footway', 'cycleway', 'bridleway', 'steps', 'pedestrian']);

export function bridgeOverShortGaps(features) {
  const key = (g) => `${g.lat},${g.lng}`;
  const atNode = new Map();
  for (const f of features) for (const g of f.geometry) {
    const k = key(g);
    if (!atNode.has(k)) atNode.set(k, new Set());
    atNode.get(k).add(f);
  }
  const isBridge = (f) => isBridgeRoad(f.tags) && !isBoredTunnelTag(f.tags);
  const lengthM = (geom) => {
    let s = 0;
    for (let i = 1; i < geom.length; i++) {
      const dy = (geom[i].lat - geom[i - 1].lat) * 111320;
      const dx = (geom[i].lng - geom[i - 1].lng) * 111320 * Math.cos(geom[i].lat * Math.PI / 180);
      s += fastHypot(dx, dy);
    }
    return s;
  };
  return features.map((f) => {
    const tags = f.tags || {};
    if (isBridge(f) || (tags.tunnel && tags.tunnel !== 'no') || f.geometry.length < 2) return f;
    if (lengthM(f.geometry) > BRIDGE_GAP_MAX_M) return f;
    // its interior joins nothing but minor ways (a service track tied onto
    // a ramp's embankment); each end meets bridges only
    const minor = (o) => GAP_MINOR_HIGHWAYS.has(o.tags?.highway);
    if (f.geometry.slice(1, -1).some((g) => [...atNode.get(key(g))].some((o) => o !== f && !minor(o)))) return f;
    let layer = 1;
    for (const g of [f.geometry[0], f.geometry[f.geometry.length - 1]]) {
      const others = [...atNode.get(key(g))].filter((o) => o !== f);
      if (!others.length || !others.every(isBridge)) return f;
      for (const o of others) layer = Math.max(layer, getEffectiveRoadLayer(o.tags));
    }
    return { ...f, tags: { ...tags, bridge: 'yes', layer: String(layer), 'mapng:bridge_gap': 'yes' } };
  });
}

export function generateDecalRoads(terrainData, squareSize, opts = {}) {
  const steps = decalRoadSteps(terrainData, squareSize, opts);
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

/**
 * generateDecalRoads, handing the browser the thread back (`yieldFn`) at
 * each pause: Manhattan's road layout ran ~45 s in one go and Chrome offered
 * to kill the page.
 */
export async function generateDecalRoadsYielding(terrainData, squareSize, yieldFn, opts = {}) {
  const steps = decalRoadSteps(terrainData, squareSize, opts);
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
    if (typeof value === 'string') opts.onStatus?.(value);
    await yieldFn();
  }
}

// The road layout, pausing (yield) between its phases and every 200 roads.
// A raceway at least DRAG_MIN_M long and dead straight (within DRAG_STRAIGHT_M
// of its chord) that is most of the raceways it joins: a drag strip, whatever
// its tags say (they rarely do); a shorter straight is a connecting lane, a
// small share of a network is a circuit's straight.
const DRAG_MIN_M = 380;   // (a quarter mile and some: a 233 m straight inside a training course was no drag strip)

const DRAG_STRAIGHT_M = 2;

const DRAG_NETWORK_SHARE = 1 / 3;

// A motocross or BMX raceway without a surface tag is dirt, not asphalt.
const OFFROAD_SPORT = /motocross|supercross|enduro|bmx|speedway|autocross|rallycross/;

export function prepareRaceways(features) {
  for (const f of features) {
    const t = f?.tags;
    if (t?.highway === 'raceway' && !t.surface && OFFROAD_SPORT.test(String(t.sport || '').toLowerCase())) f.tags = { ...t, surface: 'dirt' };
  }
}

export function markDragStrips(features, project) {
  // the raceways that touch, and their lengths: a dead-straight raceway is a
  // strip only as DRAG_NETWORK_SHARE of them or more (Lime Rock's 597 m Sam
  // Posey Straight is 13 % of its circuit; a strip and its return road, half)
  const root = new Map();
  const find = (k) => { let r = k; while (root.get(r) !== r) r = root.get(r); root.set(k, r); return r; };
  const key = (q) => `${q.lat},${q.lng}`;
  const lines = features.filter((f) => f?.type === 'road' && f.tags?.highway === 'raceway' && f.tags.area !== 'yes' && f.geometry?.length >= 2);
  for (const f of lines) {
    const k0 = key(f.geometry[0]);
    if (!root.has(k0)) root.set(k0, k0);
    for (const q of f.geometry) { const k = key(q); if (!root.has(k)) root.set(k, k); root.set(find(k), find(k0)); }
  }
  const lengthOf = (f) => { const p = f.geometry.map((q) => project(q.lat, q.lng)); let s = 0; for (let i = 1; i < p.length; i++) s += fastHypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return s; };
  const networkM = new Map();
  for (const f of lines) { const r = find(key(f.geometry[0])); networkM.set(r, (networkM.get(r) || 0) + lengthOf(f)); }
  for (const f of features) {
    const t = f?.tags;
    if (f?.type !== 'road' || t?.highway !== 'raceway' || t['mapng:raceway'] || !(f.geometry?.length >= 2)) continue;
    const pts = f.geometry.map((q) => project(q.lat, q.lng));
    const a = pts[0]; const b = pts[pts.length - 1];
    const L = fastHypot(b[0] - a[0], b[1] - a[1]);
    if (L < DRAG_MIN_M) continue;
    const dev = Math.max(...pts.map((q) => Math.abs((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])) / L));
    if (dev > DRAG_STRAIGHT_M) continue;
    if (L < DRAG_NETWORK_SHARE * (networkM.get(find(key(f.geometry[0]))) || L)) continue;
    t['mapng:raceway'] = 'drag';
    // laid dead straight between its ends: the wobble left is mapping noise
    // (points clicked off aerial imagery, +-1.4 m every 50-140 m on a strip
    // lined with walls); a point other roads share moves with it in them too
    const g0 = f.geometry[0]; const g1 = f.geometry[f.geometry.length - 1];
    const moved = new Map();
    f.geometry = f.geometry.map((q, i) => {
      if (i === 0 || i === f.geometry.length - 1) return q;
      const u = ((pts[i][0] - a[0]) * (b[0] - a[0]) + (pts[i][1] - a[1]) * (b[1] - a[1])) / (L * L);
      const nq = { ...q, lat: g0.lat + (g1.lat - g0.lat) * u, lng: g0.lng + (g1.lng - g0.lng) * u };
      moved.set(`${q.lat},${q.lng}`, nq);
      return nq;
    });
    if (moved.size) for (const o of features) {
      if (o === f || o?.type !== 'road' || !o.geometry?.length) continue;
      if (o.geometry.some((q) => moved.has(`${q.lat},${q.lng}`))) o.geometry = o.geometry.map((q) => { const m = moved.get(`${q.lat},${q.lng}`); return m ? { ...q, lat: m.lat, lng: m.lng } : q; });
    }
  }
}

function* decalRoadSteps(terrainData, squareSize, opts = {}) {
  const includeBridges = opts.includeBridges !== false;
  const includeTunnels = opts.includeTunnels !== false;
  const shaping = shapingSwitches(opts.shaping);
  // (each yield names the part about to run: generateDecalRoadsYielding's onStatus, the progress card's line)
  yield 'network';
  const budget = chooseRoadNodeSpacing(terrainData.osmFeatures || []);
  // A chunk of a chunked level: the game builds the whole level's roads in one pass, so the spacing is the level's
  // (opts.levelRoadNodeSpacingM, from all its roads), not what this chunk's own roads would allow. Each chunk at
  // 2 m made a 4096 px downtown 740,858 nodes where one grid, at 3.58 m, made 474,995; past ~800k no road is drawn.
  if (Number(opts.levelRoadNodeSpacingM) >= ROAD_NODE_SPACING_M) {
    exportState.roadNodeSpacingM = Math.min(MAX_ROAD_NODE_SPACING_M, Number(opts.levelRoadNodeSpacingM));
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: road nodes every ${exportState.roadNodeSpacingM.toFixed(2)} m, the spacing chosen for the whole level's roads (this chunk's own ${budget.lengthKm.toFixed(0)} km would allow ${budget.spacing.toFixed(2)} m).`);
  } else if (budget.spacing > ROAD_NODE_SPACING_M) {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Road nodes every ${budget.spacing.toFixed(2)} m (not ${ROAD_NODE_SPACING_M} m): ${budget.lengthKm.toFixed(0)} km of roads would make ~${budget.estimatedNodes} DecalRoad nodes, past what BeamNG draws at load.`);
  }
  if (!terrainData.osmFeatures?.length) return [];
  prepareRaceways(terrainData.osmFeatures);
  markDragStrips(terrainData.osmFeatures, (lat, lng) => geoToWorldPoint(lat, lng, terrainData, squareSize, 0));

  const sourceRoadFeatures = bridgeOverShortGaps(terrainData.osmFeatures.filter((feature) => {
    if (feature?.type !== 'road' || !feature.geometry?.length) return false;
    const highway = feature.tags?.highway;
    // (a raceway's area=yes outline is its surface, drawn as one (racetracks.js), not a road round it)
    if (highway === 'raceway' && feature.tags?.area === 'yes') return false;
    return !!highway && !ROAD_SKIP.has(highway);
  }));
  const roadNetwork = buildRoadNetwork(sourceRoadFeatures);
  const mergedRoadSegments = mergeLinearRoadSegments(
    roadNetwork.segments,
    roadNetwork.intersections,
    { styleKeyResolver: getDecalMergeStyleKey },
  );
  const drivableRoads = mergedRoadSegments.length > 0 ? mergedRoadSegments : roadNetwork.segments;
  const stableHalfWidthMap = buildStableDecalHalfWidthMap(drivableRoads);
  const isUrbanRoad = buildUrbanRoadClassifier(terrainData.osmFeatures);
  const isCurbedStreet = buildCurbedStreetClassifier(terrainData.osmFeatures);
  const halfOf = (seg) => {
    const tags = seg.sourceFeature?.tags || {};
    const cs = estimateRoadCrossSection(tags, seg.highway, isOneWayRoad(tags), {
      urban: isUrbanRoad(seg),
      fallbackHalfWidth: (HIGHWAY_STYLE[seg.highway] ?? DEFAULT_ROAD_STYLE).width,
    });
    const stable = hasWidthTags(tags) ? null : stableHalfWidthMap.get(getDecalWidthCorridorKey(seg));
    const driving = Number.isFinite(stable) && stable > 0 ? stable : cs.drivingHalfWidth;
    return driving + (cs.leftExtra + cs.rightExtra) / 2;
  };
  // Tight bends eased once, here, for every part of the export: the line the road is drawn on (easeTightNodes, so its
  // strip does not fold) is the line the solver shapes the ground along. Eased only for the decals, a hairpin tighter
  // than its half width was drawn 4.5 m inside the bend while the ground was shaped along the mapped one, the road
  // running off its own ground over the step between the bend's halves: a 1.8 m bump at the apex (stelvio). The
  // mapped nodes are kept and those another road shares (a junction mid-way) stay put; points every
  // ROAD_NODE_SPACING_M are filled in between, as the decals are resampled.
  {
    const uses = new Map();
    for (const seg of drivableRoads) for (const pt of seg.geometry || []) { const k = makeRoadNodeKey(pt); uses.set(k, (uses.get(k) || 0) + 1); }
    let eased = 0; let most = 0;
    for (const seg of drivableRoads) {
      const g = seg.geometry; if (!(g?.length >= 3)) continue;
      const pts = []; const pin = [];
      const mLat = 111320; const mLng = 111320 * Math.cos((g[0].lat * Math.PI) / 180);
      for (let i = 0; i < g.length; i++) {
        if (i > 0) {
          const a = g[i - 1]; const b = g[i];
          const n = Math.floor(fastHypot((b.lng - a.lng) * mLng, (b.lat - a.lat) * mLat) / ROAD_NODE_SPACING_M);
          for (let k = 1; k < n; k++) { const t = k / n; pts.push({ lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t }); pin.push(false); }
        }
        pts.push(g[i]); pin.push((uses.get(makeRoadNodeKey(g[i])) || 0) > 1);
      }
      const out = easeTightNodes(pts, halfOf(seg), { pinned: pin });
      if (out === pts) continue;
      for (let i = 0; i < out.length; i++) most = Math.max(most, fastHypot((out[i].lng - pts[i].lng) * mLng, (out[i].lat - pts[i].lat) * mLat));
      seg.geometry = out; seg.bendsEased = true; eased++;
    }
    if (eased) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Tight bends: ${eased} road(s) eased where a bend is tighter than the road is wide (the drawn line and the shaped ground one line), up to ${most.toFixed(1)} m.`);
  }
  // Railways (services/railways.js): graph edges of their own class beside
  // the roads, so a rail bridge, a rail tunnel, a road bridge over a line and
  // a level crossing come out of the one profile solve. Indexed after the
  // roads: an edge's seg below drivableRoads.length is a road (the decals'
  // owners), past it a railway. Only with the solver building the level.
  let railSegs = [];
  if (opts.structureSolver === 'v2' && opts.includeRailways !== false) {
    try {
      const project = (lat, lng) => geoToWorldPoint(lat, lng, terrainData, squareSize, 0);
      // (a tram in its street is drawn on the street, not built as a line of its own)
      const streets = drivableRoads.map((seg) => ({ xy: seg.geometry.map((p) => project(p.lat, p.lng)), half: halfOf(seg) }));
      // (a short untagged piece between two rail bridges is the same structure, as a road's)
      const railFeatures = bridgeOverShortGaps(terrainData.osmFeatures.filter((f) => f?.type === 'railway' && f.geometry?.length >= 2));
      railSegs = railSegmentsFrom(railFeatures, { streetRunning: streetRunningTest(streets, project), bounds: terrainData.bounds });
    } catch (err) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Railways skipped: ${err?.message || err}`);
      railSegs = [];
    }
  }
  const graphSegments = railSegs.length ? [...drivableRoads, ...railSegs] : drivableRoads;
  const graphHalfOf = (seg) => (seg.rail ? railHalfWidth(seg.tags) : halfOf(seg));
  // The structure solver (graph, crossings, profile, classes). Shadow mode
  // unless options.structureSolver asks for it: a failure here is logged
  // and skipped, never an export failure.
  yield 'crossings';
  let structureGraph = null;
  const seamPinned = new Set();
  try {
    // The structure solver's road graph (stage A), built on the untouched
    // ground. Shadow mode: nothing reads it yet but the report.
    const graphEdge = (terrainData.width * squareSize) / 2 - 3;
    structureGraph = buildStructureGraph(graphSegments, {
      project: (lat, lng) => geoToWorldPoint(lat, lng, terrainData, squareSize, 0),
      groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, terrainData, squareSize),
      halfOf: graphHalfOf,
      isFreeEnd: (x, y) => Math.abs(x) >= graphEdge || Math.abs(y) >= graphEdge,
      // (each road cut at the map's edge, the points added there marked:
      // squashed onto the edge, roads leaving the map side by side met there)
      clip: (geometry) => {
        const own = new Set(geometry);
        return clipGeometryToMargin(geometry, terrainData.bounds, 0).map((part) => part.map((p) => (own.has(p) ? p : { ...p, cut: true })));
      },
    });
    // (fine elevation: ground roads follow the slope the survey measured along them, structures/profileSolve.js)
    structureGraph.fineGround = !terrainData?.coarseElevation;
    // (Every road follows the lidar survey, on unless switched off: main roads and motorways too; off, only
    // tertiary roads and smaller)
    structureGraph.followSurvey = opts.roadsFollowSurvey !== false;
    // (bridges / tunnels switched off: those roads are plain roads)
    if (!includeBridges) for (const e of structureGraph.edges) e.bridge = false;
    if (!includeTunnels) for (const e of structureGraph.edges) e.tunnel = false;
    // railways: their ground at the top of the rail, the formation under it,
    // and the level crossings (railTrack.js)
    if (railSegs.length) {
      structureGraph.railSegments = graphSegments;
      structureGraph.railCrossings = prepareRailEdges(structureGraph, { pathClasses: PATH_HIGHWAYS });
      structureGraph.railUnjoined = unjoinedRailCrossings(structureGraph);
      for (const c of structureGraph.railUnjoined) markUnjoinedCrossing(structureGraph, c);
      // (and the paths crossing the line at grade: no edges of the graph, found by their lines, railTrack.js)
      const project = (p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0);
      const atGrade = (t) => !(t.bridge && t.bridge !== 'no') && !(t.tunnel && t.tunnel !== 'no') && !(Number(t.layer) || 0) && t.indoor !== 'yes' && t.covered !== 'yes';
      const crossingPaths = (terrainData.osmFeatures || [])
        .filter((f) => f?.type === 'road' && PATH_HIGHWAYS.has(f.tags?.highway) && f.tags.highway !== 'steps' && f.geometry?.length >= 2 && atGrade(f.tags))
        .map((f) => { const w = Number.parseFloat(f.tags.width); return { xy: f.geometry.map(project), half: Number.isFinite(w) && w > 0 ? Math.min(3, Math.max(0.75, w / 2)) : f.tags.highway === 'cycleway' ? 1.25 : 1 }; });
      structureGraph.railPathCrossings = pathRailCrossings(structureGraph, crossingPaths);
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Railways: ${structureGraph.railPathCrossings.length} path crossing(s) at grade (of ${crossingPaths.length} at-grade path(s) looked at): the track laid level through each, no ballast or sleepers, the crossing's surface at the rails' top, the path meeting it.`);
    }
    // stage B: crossings and their order, bridges over water (shadow mode too)
    structureGraph.crossings = findCrossings(structureGraph, { waterAt: buildWaterLookup(terrainData, squareSize) });
    // no bridges: nothing is lifted over anything, every road on its ground
    if (!includeBridges) structureGraph.crossings = { ...structureGraph.crossings, crossings: [], overlaps: [], water: [] };
    yield 'tunnels';
    yield;
  } catch (err) {
    console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Structure solver skipped: ${err?.message || err}`);
    structureGraph = null;
  }
  // Tunnels and bridges, their earthworks graded before any road samples the
  // ground. The tunnels meeting no bridge first: a bridge over a tunnel's
  // trench (North 7th Street over I-10 at Deck Park, Phoenix) spans it at the
  // street, not 6.5 m over a freeway the elevation shows at street level.
  // Then the bridges (the road nodes on a bridge ride on its deck), then the
  // tunnels a bridge meets (a portal takes the deck's height).
  const done = new Set();
  const noTunnels = () => ({ bySeg: new Map(), tunnels: [], skipped: [], holes: [], graded: new Set(), tube: new Set(), mouth: new Map(), inside: new Map() });
  // (railway tunnels too: their bores come from the same builder)
  const early = includeTunnels ? yield* solveExportTunnels(graphSegments, terrainData, squareSize, null, graphHalfOf, { done, shape: shaping.tunnels, seam: opts.structureSolver === 'v2' ? opts.seam : null, levelTunnels: opts.levelTunnels || null, chunkOwns: exportState.chunkOwns || null }) : noTunnels();
  yield 'bridges';
  // (structure solver v2: the decks come from the solver after the road
  // layout, so today's bridge passes are skipped)
  // (no graph, e.g. it failed on this map: today's bridge passes instead)
  // (today's passes shape the ground at every bridge: none with bridges or
  // their shaping switched off)
  const noBridges = () => ({ bySeg: new Map(), approaches: new Map(), decks: [], roadLines: [], ramps: 0, humps: [], sunk: 0, sunkAt: [], carried: 0, partInfo: [], endHeight: () => null });
  const bridges = (opts.structureSolver === 'v2' && structureGraph) || !includeBridges || !shaping.bridges || !shaping.overpasses
    ? noBridges()
    : solveExportBridges(drivableRoads, terrainData, squareSize, early.tunnels);
  yield 'tunnels';
  const late = includeTunnels ? yield* solveExportTunnels(graphSegments, terrainData, squareSize, bridges, graphHalfOf, { done, shape: shaping.tunnels, seam: opts.structureSolver === 'v2' ? opts.seam : null, levelTunnels: opts.levelTunnels || null, chunkOwns: exportState.chunkOwns || null }) : noTunnels();
  // Footpaths' and cycleways' tunnels (beamngPedestrian.js isFootTunnelWay): underpasses, solved after the roads'
  // and the railways' own tunnels, with every road and track as what lies over and beside them. Their paths are no
  // part of the road graph: the path is drawn through the tube further on (buildPedestrianStreetDecals).
  let foot = noTunnels();
  if (includeTunnels && opts.footTunnels === false) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Footpath tunnels: switched off in What to build; none built.`);
  if (includeTunnels && opts.footTunnels !== false) {
    const footSegs = (terrainData.osmFeatures || []).filter(isFootTunnelWay)
      .flatMap((f) => clipGeometryToMargin(f.geometry, terrainData.bounds, 0).filter((g) => g.length >= 2).map((geometry) => ({ foot: true, highway: f.tags.highway, geometry, sourceFeature: f, half: footpathWidthM(f.tags) / 2 })));
    if (footSegs.length) {
      const all = [...graphSegments, ...footSegs];
      foot = yield* solveExportTunnels(all, terrainData, squareSize, bridges, (seg) => (seg.foot ? seg.half : graphHalfOf(seg)), {
        done: new Set(), shape: shaping.tunnels, seam: null, levelTunnels: opts.levelTunnels || null, chunkOwns: exportState.chunkOwns || null, footOnly: true,
        // (the paths an underpass runs on into: its ends take their height from them, and the cut to its mouth runs along them)
        footApproaches: (terrainData.osmFeatures || []).filter((f) => f?.type === 'road' && isFootpathWay(f) && !isFootTunnelWay(f) && !(f.tags.tunnel && f.tags.tunnel !== 'no') && !(f.tags.bridge && f.tags.bridge !== 'no'))
          .map((f) => ({ geometry: f.geometry, half: footpathWidthM(f.tags) / 2 })),
      });
      // (their parts are no road segments: nothing of the road graph rides in them)
      foot.bySeg = new Map();
    }
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Footpath tunnels: ${footSegs.length} piece(s) of footpath or cycleway mapped as a tunnel (not indoor, not steps); ${foot.tunnels.length} underpass(es) built (${foot.tunnels.map((t) => `${Math.round(t.tubeLength)} m`).join(', ') || 'none'}), ${foot.skipped.length} left out${foot.skipped.length ? ` (${foot.skipped.slice(0, 6).map((k) => `${k.osm?.[0]?.id ?? '?'}: ${k.reason}`).join('; ')}${foot.skipped.length > 6 ? '; ...' : ''})` : ''}.`);
  }
  yield 'heights';
  const tunnels = joinTunnelPhases(joinTunnelPhases(early, late), foot);
  // (a footpath's way to the underpass built for it)
  const footTunnelByWay = new Map();
  for (const t of tunnels.tunnels) if (t.foot || foot.tunnels.includes(t)) for (const o of t.osm || []) if (o?.id != null) footTunnelByWay.set(String(o.id), t);
  // A chunked level's verdict window (services/exportBeamNGLevel.js levelTunnelVerdicts): only which tunnels are
  // built and which are left on the ground is wanted, with the built ones' lines. Nothing else is laid.
  if (opts.tunnelsOnly) {
    const ws = terrainData.width * squareSize; const base = Number(terrainData.minHeight) || 0;
    const ids = (osm) => [...new Set((osm || []).map((o) => o?.id).filter((id) => id != null))];
    return {
      tunnelsOnly: {
        // (group: a side tunnel that leaves another's tube belongs with it)
        built: tunnels.tunnels.map((t, i) => ({ ids: ids(t.osm), kind: t.kind, low: !!t.low, length: t.length, group: t.joinsOf && tunnels.tunnels.includes(t.joinsOf) ? tunnels.tunnels.indexOf(t.joinsOf) : i, line: (t.line || []).filter((q) => Number.isFinite(q.z)).map((q) => ({ ...levelLatLng(terrainData.bounds, q.x, q.y, ws), z: q.z + base, tube: q.kind === 'tube' })) })),
        left: tunnels.skipped.map((k) => ({ ids: ids(k.osm), reason: k.reason, length: k.length })),
      },
    };
  }
  // The structure solver's profile and classes (stages C, D), after today's
  // tunnels. Building the level ('v2'), today's tunnels' roads are pinned
  // at the tunnels' own heights (until the solver builds tunnels too), so
  // approaches grade into the portals; in shadow mode it keeps its own
  // tunnel rules.
  if (structureGraph) {
    try {
      structureGraph.pins = [];
      structureGraph.tunnelsPinned = opts.structureSolver === 'v2';
      // (stations a finished neighbouring chunk fixes, below: no later rule pins them elsewhere)
      seamPinned.clear();
      structureGraph.edges.forEach((e, k) => {
        const t = opts.structureSolver === 'v2' ? tunnels.bySeg.get(e.seg) : null;
        if (!t) return;
        e.external = true;
        // (a railway's profile is the top of its rail: the tube's floor is its formation)
        const lift = e.rail ? RAIL_DEPTH_M : 0;
        for (let i = 0; i < e.s.length; i++) structureGraph.pins.push([k, i, tunnelRoadZ(t, e.x[i], e.y[i]) + lift]);
      });
      // A street over a built tunnel stands on its roof. The clearance two crossing roads need (a deck over an open
      // road, more over a railway) is not owed over a tube with the ground on top of it: asked for all the same,
      // every street and tram line over a road tunnel 6 m under a station square was lifted 1 to 2 m onto a deck
      // of its own. Where the street's ground is over the tube's roof, no more is asked than what there is.
      if (opts.structureSolver === 'v2' && structureGraph.crossings?.crossings) {
        let eased = 0;
        // (a low box whose lid came from the street over it (the ground model took that street's deck away and
        // shows the lower road's trench): the street's ground over the box is the lid, graded closed over the
        // roof; read as the trench, the street was lifted onto a deck 126 m long over the D 87A by the Tignes dam)
        // (crossings and overlaps alike: where the street runs stacked over the tube along a slant, the solver
        // asked the open-road clearance there too and lifted it onto a deck all the same)
        const stacked = [...structureGraph.crossings.crossings, ...(structureGraph.crossings.overlaps || [])];
        const lidNear = {};
        for (const c of stacked) {
          const up = c[c.upper]; const lo = c[c.upper === 'a' ? 'b' : 'a'];
          const U = structureGraph.edges[up.edge]; const L = structureGraph.edges[lo.edge];
          const tun = tunnels.bySeg.get(L.seg);
          if (!tun?.low || !tun.gradedCover || U.bridge || U.tunnel || tunnels.bySeg.get(U.seg)) continue;
          for (let k = 0; k < U.s.length; k++) {
            // (over the tube and its walls: the reach the easing below looks in)
            const near = nearestOnTunnel(tun, U.x[k], U.y[k], tun.W + (tun.maxExtra || 0) + 2, lidNear);
            if (!near || near.beyond || near.into < 0) continue;
            // (the lid as surveyed. Not the cover over the roof: raised to it at only the few stations over the box, a
            // street running along a box's line at a slant came out with a 2 m bump, Rue du Cocor in Val d'Isère;
            // where the roof stands higher the separation below lifts the street with its grades)
            const lid = tun.line[near.i]?.g ?? -Infinity;
            if (Number.isFinite(lid) && lid > U.g[k]) U.g[k] = lid;
          }
        }
        for (const c of stacked) {
          const up = c[c.upper]; const lo = c[c.upper === 'a' ? 'b' : 'a'];
          const U = structureGraph.edges[up.edge]; const L = structureGraph.edges[lo.edge];
          const tun = tunnels.bySeg.get(L.seg);
          if (!tun || tun.kind === 'gallery' || U.bridge || U.tunnel || tunnels.bySeg.get(U.seg)) continue;
          const near = nearestOnTunnel(tun, c.x, c.y, tun.W + (tun.maxExtra || 0) + 2);
          if (!near || near.beyond || near.into < 0) continue;   // (over the tube itself, not its open approach)
          const i = Math.min(U.g.length - 1, Math.max(0, up.i));
          const over = U.g[i] - (near.z + (L.rail ? RAIL_DEPTH_M : 0));
          // (the tube's own roof under the street: its crown and lining, the street on top)
          const roof = Number.isFinite(tun.crown) ? tun.crown + ROOF_SLAB_M : ROOFED_MIN_M;
          // (within a hand's width of the roof: the street's ground was raised over the box at its own stations, the
          // road's height read there a few centimetres off the crossing's; 4.70 against 4.70 left the D 902's crossing
          // asking 6.5 m on the larger map, and a 108 m deck)
          const want = Math.max(over, roof);
          // (a low box under its graded cover always: the street passes over the roof, lifted by the solve if lower)
          if ((over >= roof - EASE_ROOF_TOL_M || (tun.low && tun.gradedCover)) && c.sep > want) { c.sep = want; eased++; }
        }
        if (eased) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Structure solver: ${eased} street crossing(s) over a built tunnel stay on the ground over its roof.`);
      }
      // A bore can start before its mapped tunnel does (a ramp joining inside
      // it moves the portal out along the main road): the open road from the
      // mapped tunnel's end out to the face, and over the floor slab in front
      // of it, runs on the tunnel's floor too. Left to the solve it fell away
      // at its own grade from the mapped end, and the floor stood over the
      // road: 0.45 m at the face, a 0.65 m step at the slab's edge (measured
      // in game on a motorway tunnel under a city deck). Pinned as well, out
      // from each tunnel road's ends along the roads that carry it on.
      if (opts.structureSolver === 'v2') {
        const pinnedAt = new Set(structureGraph.pins.map(([k, i]) => `${k}:${i}`));
        structureGraph.edges.forEach((e, k) => {
          const t = tunnels.bySeg.get(e.seg);
          if (!t) return;
          const out = tunnelApronLength(t) + 1;
          for (const nodeId of [e.from, e.to]) {
            for (const { edge: k2, end } of structureGraph.nodes.get(nodeId)?.edges || []) {
              const o = structureGraph.edges[k2];
              if (k2 === k || tunnels.bySeg.get(o.seg) || o.bridge || o.tunnel || !!o.rail !== !!e.rail) continue;
              const n = o.s.length;
              for (let j = 0; j < n; j++) {
                const i = end === 0 ? j : n - 1 - j;
                // (beside the main road too: a ramp in the bore's widening shares its floor)
                const near = nearestOnTunnel(t, o.x[i], o.y[i], t.W + (t.maxExtra || 0) + 2);
                if (!near || near.beyond || near.into < -out) break;
                if (!pinnedAt.has(`${k2}:${i}`)) { pinnedAt.add(`${k2}:${i}`); structureGraph.pins.push([k2, i, near.z + (o.rail ? RAIL_DEPTH_M : 0)]); }
              }
            }
          }
        });
      }
      // dams (services/dams.js): a road along a dam's crest rides on it,
      // pinned at the crest; the dam is its structure (no deck, no piers,
      // the terrain under it as the data has it: classes 'dam')
      if (opts.includeDams) {
        structureGraph.dams = planDams(terrainData.osmFeatures || [], (lat, lng) => geoToWorldPoint(lat, lng, terrainData, squareSize, 0), {
          groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, terrainData, squareSize),
        });
        // A road along a dam's crest says how high the crest is: the ground where the road comes onto the dam and
        // where it leaves it. A survey that left the dam out (a terrain model with structures taken away) has the
        // valley under the dam's outline, and the outline's high ground alone gave a crest 3.7 m under the road at
        // both ends: a step up onto the bank each side, and the road itself solved down in the valley
        // (Zapora Pilchowice). Each road's two ends on the dam; the dam takes their mean.
        if (structureGraph.dams.length) {
          const ends = new Map();
          const groundAt = (x, y) => getTerrainHeightAtWorldXY(x, y, terrainData, squareSize);
          structureGraph.edges.forEach((e) => {
            if (e.external || e.tunnel || e.rail) return;
            for (let i = 1; i < e.s.length; i++) {
              const a0 = damAt(structureGraph.dams, e.x[i - 1], e.y[i - 1]); const b0 = damAt(structureGraph.dams, e.x[i], e.y[i]);
              if (a0 === b0) continue;
              // (the point just outside the dam: the bank's ground)
              const d = a0 || b0; const out = a0 ? i : i - 1; const z = groundAt(e.x[out], e.y[out]);
              if (Number.isFinite(z)) ends.set(d, [...(ends.get(d) || []), z]);
            }
          });
          for (const [d, zs] of ends) {
            if (zs.length < 2) continue;
            const crest = zs.reduce((s, z) => s + z, 0) / zs.length;
            // (only where the banks agree: a road that climbs across the dam is no level crest)
            if (Math.max(...zs) - Math.min(...zs) > DAM_BANKS_AGREE_M || crest <= d.crest) continue;
            d.gap += crest - d.crest; d.crest = crest; d.crestFromRoad = true;
          }
        }
        if (structureGraph.dams.length) structureGraph.edges.forEach((e, k) => {
          if (e.external || e.tunnel) return;
          const at = new Uint8Array(e.s.length); let any = false;
          for (let i = 0; i < e.s.length; i++) {
            const d = damAt(structureGraph.dams, e.x[i], e.y[i]);
            if (!d) continue;
            at[i] = 1; any = true;
            // (just over the crest top: the decals project down onto it, as onto a deck)
            if (opts.structureSolver === 'v2') structureGraph.pins.push([k, i, d.crest + DAM_ROAD_LIFT_M]);
          }
          if (any) e.damAt = at;
        });
      }
      // measured deck heights (US lidar): each bridge measured along most of
      // it pinned where the survey found its surface
      if (opts.lidar?.grid && opts.structureSolver === 'v2') {
        const minH = Number(terrainData.minHeight) || 0;
        const measured = lidarPins(structureGraph, opts.lidar, (x, y) => getTerrainHeightAtWorldXY(x, y, terrainData, squareSize) + minH, minH);
        appendAll(structureGraph.pins, measured.pins);
        opts.lidar.result = measured;
      }
      // terrain shaping switched off somewhere: the stations held on their
      // ground, the bridges built as decks wherever they leave it
      if (!allShaping(shaping) || opts.rawAt) {
        // (the rim-to-rim line of a plain deck runs through its measured heights;
        // the roads in No smoothing areas held on their ground)
        const plan = shapingPlan(structureGraph, shaping, { measured: structureGraph.pins, rawAt: opts.rawAt || null });
        structureGraph.fixed = plan.fixed;
        structureGraph.noCut = plan.noCut;
        // (each plain deck's span, rim to rim, pinned as today's tunnels are)
        appendAll(structureGraph.pins, plan.pins);
        Object.defineProperty(structureGraph, 'shaping', { value: plan, enumerable: false });
      }
      // A chunk beside finished neighbours: its roads' stations in the seam's band take the neighbours' solved heights
      // (services/chunkSeamRoads.js), over any other rule's pin there, so every road leaves the seam where the
      // neighbour has it. (Each chunk solved its own cut of the network: metres apart at ramps and tunnels.)
      if (opts.seam?.lookup && opts.structureSolver === 'v2') {
        const fit = seamRoadPins(structureGraph, opts.seam.lookup, opts.seam.weightAt, terrainData.minHeight);
        for (const [k, i] of fit.pins) seamPinned.add(`${k}:${i}`);
        if (fit.pins.length) {
          const before = structureGraph.pins.length;
          structureGraph.pins = structureGraph.pins.filter(([k, i]) => !seamPinned.has(`${k}:${i}`));
          let worst = 0; for (const [k, i, h] of fit.pins) { const d = Math.abs(h - structureGraph.edges[k].g[i]); if (d > worst) worst = d; }
          appendAll(structureGraph.pins, fit.pins);
          console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: ${fit.pins.length} road station(s) on ${fit.edges} road piece(s) where the finished neighbours have the say (the part they keep, and their tunnels as far as they built them) held at their solved heights (up to ${worst.toFixed(2)} m from the ground there; ${before + fit.pins.length - structureGraph.pins.length} other pin(s) there replaced); the neighbours handed on ${opts.seam.lookup.roads} road piece(s), ${opts.seam.lookup.stations} station(s).`);
        } else {
          console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: no road station in the finished neighbours' kept part matches a road the finished neighbours handed on (${opts.seam.lookup.roads} road piece(s)): none held.`);
        }
      }
      // stage C: every road's profile in one solve (shadow mode: measured with
      // the same checks as the level's roads, for the report)
      {
        const t0 = performance.now();
        structureGraph.profile = yield* solveProfilesSteps(structureGraph);
        structureGraph.profile.ms = Math.round(performance.now() - t0);
        const lines = structureGraph.edges.map((e, k) => ({
          nodes: Array.from(e.s, (_, i) => [e.x[i], e.y[i], structureGraph.profile.z[k][i], e.half]),
          highway: e.highway, bridge: e.bridge, tunnel: e.tunnel, tags: { layer: String(e.layer) }, half: e.half,
        }));
        structureGraph.previewChecks = { joints: checkJoints(lines), grades: checkGrades(lines), crossings: checkCrossings(lines) };
        Object.defineProperty(structureGraph, 'previewLines', { value: lines, enumerable: false, configurable: true });
        // stage D: what each stretch becomes
        structureGraph.classes = classifyStructures(structureGraph);
        // an elevated ring is one slab: its stations pinned to a plane fitted to this first solve,
        // and the roads solved once more to meet it (structures/rings.js)
        // ... and a side road's first metres, inside the through road's width, pinned to that road's height
        // (structures/junctionMouths.js). Both from this first solve; then one more solve for both.
        {
          const ringFit = includeBridges ? ringPlanePins(structureGraph, structureGraph.profile.z) : { pins: [], rings: [] };
          // (off unless asked for, EXPORT_OPTS junctionMouths: measured in game with decks on eight maps it took the
          // steps over 8 cm from 2 to 0 on a city grid and 14 to 12 on a cliff road, but added some at an interchange
          // (17 to 25: a ground road pinned up to a bridge approach's height) and a roundabout town (35 to 39))
          const mouthFit = opts.junctionMouths !== true ? { pins: [], mouths: 0 } : junctionMouthPins(structureGraph, structureGraph.profile.z);
          if (ringFit.pins.length || mouthFit.pins.length) {
            structureGraph.pins = structureGraph.pins || [];
            if (seamPinned.size) { ringFit.pins = ringFit.pins.filter(([k, i]) => !seamPinned.has(`${k}:${i}`)); mouthFit.pins = mouthFit.pins.filter(([k, i]) => !seamPinned.has(`${k}:${i}`)); }
            appendAll(structureGraph.pins, ringFit.pins);
            // (a station on a ring's plane stays on it)
            const ringed = new Set(ringFit.pins.map(([k, i]) => `${k}:${i}`));
            appendAll(structureGraph.pins, mouthFit.pins.filter(([k, i]) => !ringed.has(`${k}:${i}`)));
            structureGraph.mouths = { ends: mouthFit.mouths, stations: mouthFit.pins.length };
            if (mouthFit.pins.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Junction mouths: ${mouthFit.mouths} side-road ends (${mouthFit.pins.length} stations) held at the through road's height.`);
            const zFirst = structureGraph.profile.z;
            structureGraph.profile = yield* solveProfilesSteps(structureGraph);
            // (a mouth pin that left its road steeper than its class allows is taken back, and the roads solved once more)
            if (mouthFit.pins.length) {
              const refused = mouthsToRefuse(structureGraph, zFirst, structureGraph.profile.z, mouthFit.pins, gradeLimit);
              if (refused.size) {
                const drop = new Set(mouthFit.pins.filter(([k]) => refused.has(k)).map(([k, i]) => `${k}:${i}`));
                const ringKeep = new Set(ringFit.pins.map(([k, i]) => `${k}:${i}`));
                structureGraph.pins = structureGraph.pins.filter(([k, i]) => !drop.has(`${k}:${i}`) || ringKeep.has(`${k}:${i}`));
                structureGraph.profile = yield* solveProfilesSteps(structureGraph);
                structureGraph.mouths.refused = refused.size;
                console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Junction mouths: ${refused.size} side road(s) had no room to reach the through road's height within their grade: left as they were.`);
              }
            }
            structureGraph.profile.ms = Math.round(performance.now() - t0);
            const again = structureGraph.edges.map((e, k) => ({
              nodes: Array.from(e.s, (_, i) => [e.x[i], e.y[i], structureGraph.profile.z[k][i], e.half]),
              highway: e.highway, bridge: e.bridge, tunnel: e.tunnel, tags: { layer: String(e.layer) }, half: e.half,
            }));
            structureGraph.previewChecks = { joints: checkJoints(again), grades: checkGrades(again), crossings: checkCrossings(again) };
            Object.defineProperty(structureGraph, 'previewLines', { value: again, enumerable: false, configurable: true });
            structureGraph.classes = classifyStructures(structureGraph);
            if (ringFit.rings.length) structureGraph.rings = ringFit.rings.map((r) => ({ length: r.length, edges: r.edges.length, tilt: Math.round(r.tilt * 1000) / 10, spread: Math.round(r.spread * 100) / 100, lift: Math.round(r.lift * 100) / 100 }));
            if (ringFit.rings.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Elevated rings: ${structureGraph.rings.map((r) => `${r.length} m of ${r.edges} pieces on one plane (tilt ${r.tilt} %; its heights were ${r.spread} m off a plane)`).join('; ')}`);
          }
        }
        if (structureGraph.shaping) structureGraph.classes = rawDeckClasses(structureGraph, structureGraph.classes, structureGraph.shaping.rawDeck, structureGraph.shaping.span);
        // no bridges: a stretch the solve still left high is fill, never a deck
        if (!includeBridges) for (const seg of structureGraph.classes.segments) if (seg.kind === 'deck') seg.kind = 'embankment';
      }
      yield 'surfaces';
    } catch (err) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Structure solver profile skipped: ${err?.message || err}`);
      structureGraph.profile = null; structureGraph.classes = null;
    }
  }
  // An approach cutting's floor is the road's. The cutting is dug at the tunnel's own line, eased back to the
  // ground by the tunnel's rules; the road in it is the solve's past the portal's slab, with its class's grade and
  // the junctions it has to meet. Where the two differed the road lay on a shelf over the trench dug beside it
  // (two carriageways 1.5 m over their cutting's floor at a station's road tunnel). The cutting's line takes
  // the solved road's heights, station by station, from the slab out.
  if (opts.structureSolver === 'v2' && structureGraph?.profile?.z) {
    let moved = 0; let most = 0;
    const samplesOf = new Map();   // tunnel -> [[s along its line, road z]]
    structureGraph.edges.forEach((e, k) => {
      const t = tunnels.bySeg.get(e.seg);
      // (roads: a railway's cutting is its track bed's, laid by the rail builder on the line as dug)
      if (!t || t.kind === 'gallery' || e.rail) return;
      const out = tunnelApronLength(t) + 1;
      const seenEdges = new Set([k]);
      const queue = [e.from, e.to];
      while (queue.length) {
        const nodeId = queue.shift();
        for (const { edge: k2, end } of structureGraph.nodes.get(nodeId)?.edges || []) {
          const o = structureGraph.edges[k2];
          if (seenEdges.has(k2) || tunnels.bySeg.get(o.seg) || o.bridge || o.tunnel || !!o.rail !== !!e.rail) continue;
          seenEdges.add(k2);
          const n = o.s.length;
          let whole = true;
          for (let j = 0; j < n; j++) {
            const i = end === 0 ? j : n - 1 - j;
            const near = nearestOnTunnel(t, o.x[i], o.y[i], CUTTING_ROAD_REACH_M);
            if (!near || near.beyond) { whole = false; break; }
            if (near.into >= -out) continue;   // (on the slab: pinned to the line already)
            if (!samplesOf.has(t)) samplesOf.set(t, []);
            samplesOf.get(t).push([near.s, structureGraph.profile.z[k2][i] - (o.rail ? RAIL_DEPTH_M : 0)]);
          }
          if (whole) queue.push(end === 0 ? o.to : o.from);
        }
      }
    });
    for (const [t, samples] of samplesOf) {
      // (each portal's own height a sample too: past the last road station by a portal, the next one was the other
      // portal's road, read across the tube: the stations by Val d'Isère's 335 m Tunnel des Téléphériques' portal A
      // tilted toward portal B's road 15 m higher, a 0.2 m step at the slab)
      for (const i of [t.iS, t.iN]) if (t.line[i]?.kind === 'tube') samples.push([t.line[i].s, t.line[i].z]);
      samples.sort((a, b) => a[0] - b[0]);
      for (const st of t.line) {
        if (st.kind !== 'cut') continue;
        // (the road's height at this station: between the two samples either side of it, no further than a few metres off)
        let lo = -1; let hi = samples.length;
        while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (samples[mid][0] <= st.s) lo = mid; else hi = mid; }
        const a = samples[Math.max(0, lo)]; const b = samples[Math.min(samples.length - 1, hi)];
        if (Math.min(Math.abs(a[0] - st.s), Math.abs(b[0] - st.s)) > CUTTING_SAMPLE_REACH_M) continue;
        const f = b[0] > a[0] ? Math.max(0, Math.min(1, (st.s - a[0]) / (b[0] - a[0]))) : 0;
        const z = a[1] + (b[1] - a[1]) * f;
        if (Math.abs(z - st.z) > 0.02) { moved++; most = Math.max(most, Math.abs(z - st.z)); }
        st.zDug = st.z;
        st.z = z;
      }
      // ... and the floor dug at the old heights goes with it: every square of the cutting's floor (within the
      // road's width and its walkways, standing at the height it was dug to) to the road's height there
      // (the walls' tops are kept as heights over the line: they stay at the hillside they were read from; a wall
      // the road has come up to within CUTTING_WALL_MIN_M of its top ends there)
      t.line.forEach((st, i) => {
        if (!Number.isFinite(st.zDug)) return;
        for (const side of [-1, 1]) {
          const top = t.wings?.[side]?.get(i);
          if (top === undefined) continue;
          const now = top - (st.z - st.zDug);
          if (now < CUTTING_WALL_MIN_M) t.wings[side].delete(i); else t.wings[side].set(i, now);
        }
      });
      const changed = t.line.filter((st) => Number.isFinite(st.zDug) && Math.abs(st.z - st.zDug) > 0.02);
      if (!changed.length || !shaping.tunnels) continue;
      const { width, height, minHeight } = terrainData;
      const hmT = heightMapEditor(terrainData);
      const worldSizeT = width * squareSize;
      const reach = t.headHalf + (t.maxExtra || 0) + CUTTING_FLOOR_PAST_M;
      const c0 = Math.max(0, Math.floor((Math.min(...changed.map((q) => q.x)) - reach) / worldSizeT * width + width / 2));
      const c1 = Math.min(width - 1, Math.ceil((Math.max(...changed.map((q) => q.x)) + reach) / worldSizeT * width + width / 2));
      const r0 = Math.max(0, Math.floor((0.5 - (Math.max(...changed.map((q) => q.y)) + reach) / worldSizeT) * height - 1));
      const r1 = Math.min(height - 1, Math.ceil((0.5 - (Math.min(...changed.map((q) => q.y)) - reach) / worldSizeT) * height - 1));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const x = ((c / width) - 0.5) * worldSizeT; const y = (0.5 - (r + 1) / height) * worldSizeT;
          const m = nearestOnTunnel(t, x, y, reach);
          if (!onCuttingFloor(t, m, squareSize)) continue;
          // (the height it was dug to here: between the two stations either side, as the line's own height is read)
          const j0 = m.s >= t.line[m.i].s ? m.i : m.i - 1;
          const A = t.line[Math.max(0, j0)]; const B = t.line[Math.min(t.line.length - 1, Math.max(0, j0) + 1)];
          const fAB = B.s > A.s ? Math.max(0, Math.min(1, (m.s - A.s) / (B.s - A.s))) : 0;
          const dugA = Number.isFinite(A.zDug) ? A.zDug : A.z; const dugB = Number.isFinite(B.zDug) ? B.zDug : B.z;
          if (!Number.isFinite(A.zDug) && !Number.isFinite(B.zDug)) continue;
          const was = dugA + (dugB - dugA) * fAB;
          const idx = r * width + c;
          const h = hmT.at(idx) - minHeight;
          if (Math.abs(h - was) <= CUTTING_FLOOR_TOL_M) hmT.set(idx, m.z + minHeight);
        }
      }
    }
    if (moved) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Tunnel approaches: ${moved} cutting station(s) set to their road's solved height (up to ${most.toFixed(2)} m).`);
  }
  // a road reaching into a tube it is no part of (a ramp OSM ends a few
  // metres into a tunnel's mouth, where the tube widens for it): on the
  // tube's floor there, not draped over the headwall's backfill
  const inTubeSeg = new Set();
  // the tube a ground road's point at (x, y) runs inside (a ramp joining in
  // the bore), heading (dx, dy); a road crossing it runs over it instead (a
  // street over a cut-and-cover box: North 3rd Street over Deck Park's I-10
  // dropped 10 m into the tunnel)
  const TUBE_ALONG_COS = 0.5;
  // (... and so does a road that lies along it far over its roof, or deep inside it: only a road ending in a
  // mouth is on the tube's floor. Route de la Sassière climbs the hillside 20 m over the D 902's tunnel, along
  // it for 20 m: its kerbs were put on the tunnel's floor and the ground under them dug down to it, a slot
  // of hillside hanging into the tube 170 m from its mouth.)
  const TUBE_MOUTH_REACH_M = 60;
  const TUBE_OVER_ROOF_M = 4;
  const tubeAt = (x, y, dx = 0, dy = 0, groundZ = NaN) => {
    for (const t of tunnels.tunnels) {
      if (t.kind === 'gallery') continue;
      const n = nearestOnTunnel(t, x, y, t.W + (t.maxExtra || 0) + 1);
      if (!n || n.beyond || n.into < 0.3) continue;
      // (a way a neighbouring tunnel's track runs on along, taken into this tube when the two were built as one:
      // in the tube however deep. Left to the ground over the roof, its track climbed out through the hill and
      // the ground was dug down to it inside the tube: the structures test level, 2026-12-11)
      const taken = t.takenIn?.some((run) => { for (let i = 0; i + 1 < run.length; i++) { const a = run[i]; const b = run[i + 1]; const ux = b[0] - a[0]; const uy = b[1] - a[1]; const L2 = ux * ux + uy * uy; const f = L2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * ux + (y - a[1]) * uy) / L2)) : 0; if (fastHypot(a[0] + ux * f - x, a[1] + uy * f - y) < 1.5) return true; } return false; });
      if (!taken && (n.into > TUBE_MOUTH_REACH_M || (Number.isFinite(groundZ) && groundZ > n.z + t.need + TUBE_OVER_ROOF_M))) continue;
      const q = t.line[n.i];
      const L = fastHypot(dx, dy);
      if (L > 1e-6 && Math.abs((dx * q.tx + dy * q.ty) / L) < TUBE_ALONG_COS) continue;
      if (Math.abs(n.d) - extraAt(t, q, Math.sign(n.d) || 1) <= t.W) return t;
    }
    return null;
  };
  const giveWayKeys = collectGiveWayNodeKeys(terrainData.osmFeatures);
  const leftHandTraffic = !!terrainData.roadRules?.leftHandTraffic;
  const markingStyle = getMarkingStyle(terrainData.roadRules);

  const roadSplinesByName = new Map();
  const segmentCounterByName = new Map();
  const usedGroupNames = new Map();
  const takenRoadNames = new Set();
  const LAYER_CODE = {
    Base: 'b',
    'Center Line': 'cl',
    'Edge Line - Left': 'ell',
    'Edge Line - Right': 'elr',
    'Edge Blend - Left': 'ebl',
    'Edge Blend - Right': 'ebr',
    'AI Path': 'ai',
  };

  const getOrCreateSplineGroup = (groupName) => {
    if (roadSplinesByName.has(groupName)) return roadSplinesByName.get(groupName);
    const group = {
      class: 'SimGroup',
      name: groupName,
      persistentId: generatePersistentId(),
      __parent: 'Decal_Roads',
      __items: [],
    };
    roadSplinesByName.set(groupName, group);
    return group;
  };

  // Paint cut pass inputs: each drawn road's carriageway, and which roads
  // meet at each endpoint (two meeting = a plain continuation, not a junction).
  const carriageways = [];
  const carriedOn = []; let forkEnds = 0;
  const ownersAtNode = new Map();
  const paintDecals = [];
  const surfaceDecals = [];

  // each way's widths (the cross section, the corridor's steady driving width)
  const widthsOf = (segmentFeature) => {
    const feature = segmentFeature.sourceFeature;
    const highway = segmentFeature.highway;
    const style = HIGHWAY_STYLE[highway] ?? DEFAULT_ROAD_STYLE;
    const isOneWay = isOneWayRoad(feature.tags || {});
    const urbanRoad = isUrbanRoad(segmentFeature);
    const crossSection = estimateRoadCrossSection(feature.tags || {}, highway, isOneWay, {
      urban: urbanRoad,
      fallbackHalfWidth: style.width,
    });
    // Untagged ways take the corridor's DRIVING width; parking / shoulders
    // sit on top of it.
    const stableHalfWidth = hasWidthTags(feature.tags || {}) ? null : stableHalfWidthMap.get(getDecalWidthCorridorKey(segmentFeature));
    const drivingHalfWidth = Number.isFinite(stableHalfWidth) && stableHalfWidth > 0
      ? stableHalfWidth
      : crossSection.drivingHalfWidth;
    const styleHalfWidth = drivingHalfWidth + (crossSection.leftExtra + crossSection.rightExtra) / 2;
    return { style, isOneWay, urbanRoad, crossSection, drivingHalfWidth, styleHalfWidth };
  };
  // a street wider on one way than the next narrows to it over the wider
  // one's last metres instead of stepping (its curbs jogged out a metre)
  // (each way's painted-line frame, as buildLineMarkingLayers lays it: edge lines at the driving width less their inset,
  // the centre line where the lanes split by direction, all shifted by the cross-section's lane shift)
  const lineFrameOf = (sf) => {
    const w = widthsOf(sf); const tags = sf.sourceFeature.tags || {};
    const lineBase = w.crossSection?.laneShift || 0;
    const lineEdge = Math.max(0.5, w.drivingHalfWidth - EDGE_LINE_INSET_M);
    const c = markingLaneCounts(sf.highway, tags, leftHandTraffic);
    const lineShares = laneLineShares(tags, c);
    const lineCentre = lineBase + (c.oneWay || !c.lanes ? 0 : -lineEdge + 2 * lineEdge * (lineShares ? lineShares[c.nF] : c.nF / c.lanes));
    return { lineBase, lineEdge, lineCentre, lanes: c.lanes, nF: c.nF, oneWay: c.oneWay, reverse: c.oneWay && isReverseOneWayRoad(tags), lineShares };
  };
  // Placement (lanePlacement.js): where a way's mapped line lies across its lanes. The drawn carriageway is moved off
  // the line by it, everything built from the drawn line with it (markings, curbs, sidewalks, the ground under it)
  const placements = new Map();
  drivableRoads.forEach((sf, k) => {
    const t = sf.sourceFeature?.tags || {};
    if (!Object.keys(t).some((key) => /^placement(:|$)/.test(key))) return;
    const w = widthsOf(sf);
    const sh = placementShift(t, { half: w.drivingHalfWidth, extraShift: (w.crossSection.leftExtra - w.crossSection.rightExtra) / 2, leftHand: leftHandTraffic });
    if (!sh) return;
    // (placement:start / :end measured along the whole mapped way, as above for widths: a junction part way along split it
    // and each piece ran the whole move)
    const xy = (sf.sourceFeature?.geometry?.length >= 2 ? sf.sourceFeature.geometry : sf.geometry).map((pt) => geoToWorldPoint(pt.lat, pt.lng, terrainData, squareSize, 0).slice(0, 2));
    const cum = [0]; for (let i = 1; i < xy.length; i++) cum.push(cum[i - 1] + fastHypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
    placements.set(k, { shift: sh, xy, cum, wayId: sf.sourceFeature?.id });
  });
  // (the shift at (x, y): by its share along the way, for a line moving across the lanes)
  const placementAt = (pl, x, y) => {
    if (Math.abs(pl.shift.start - pl.shift.end) < 1e-6) return pl.shift.start;
    let best = Infinity; let at = 0;
    for (let i = 0; i + 1 < pl.xy.length; i++) {
      const [ax, ay] = pl.xy[i]; const [bx, by] = pl.xy[i + 1]; const ex = bx - ax; const ey = by - ay; const L2 = ex * ex + ey * ey || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / L2)); const d = fastHypot(ax + ex * t - x, ay + ey * t - y);
      if (d < best) { best = d; at = pl.cum[i] + t * Math.sqrt(L2); }
    }
    return placementShiftAt(pl.shift, at / (pl.cum[pl.cum.length - 1] || 1));
  };
  // Lane widths changing along a way (width:lanes:start / :end, lanePlacement.js laneWidthsAlong; thecoachtoma, Discord
  // 2026-11-26): the road drawn as wide as its wider end and narrowed node by node, each lane line at the lanes' widths
  // where it is, its placement offset from each end's widths (placementShift)
  const alongs = new Map();
  drivableRoads.forEach((sf, k) => {
    const t = sf.sourceFeature?.tags || {};
    const c = markingLaneCounts(sf.highway, t, leftHandTraffic);
    const al = laneWidthsAlong(t, ...acrossCounts(c));
    if (!al || !lineFrameOf(sf).lineShares) return;
    const sum = (a) => a.reduce((x, l) => x + l.w, 0);
    // (measured along the whole mapped way: a junction part way along splits it into pieces, each a share of the change)
    const xy = (sf.sourceFeature?.geometry?.length >= 2 ? sf.sourceFeature.geometry : sf.geometry).map((pt) => geoToWorldPoint(pt.lat, pt.lng, terrainData, squareSize, 0).slice(0, 2));
    const cum = [0]; for (let i = 1; i < xy.length; i++) cum.push(cum[i - 1] + fastHypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
    alongs.set(k, { al, xy, cum, sumS: sum(al.start), sumE: sum(al.end) });
  });
  {
    const list = [...alongs.entries()].map(([k, a]) => `${drivableRoads[k]?.sourceFeature?.tags?.name || drivableRoads[k]?.highway || '?'} ${a.sumS.toFixed(1)}->${a.sumE.toFixed(1)} m`);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Lane widths along the way (width:lanes:start/end): ${alongs.size} way(s)${list.length ? ` (${list.slice(0, 12).join(', ')}${list.length > 12 ? ', ...' : ''})` : ''}; ways mapped with them but no matching lane count are drawn at their plain widths.`);
  }
  // (the share t of the way at (x, y), 0 at its first node, 1 at its last)
  const alongShare = (a, x, y) => {
    let best = Infinity; let at = 0;
    for (let i = 0; i + 1 < a.xy.length; i++) {
      const [ax, ay] = a.xy[i]; const [bx, by] = a.xy[i + 1]; const ex = bx - ax; const ey = by - ay; const L2 = ex * ex + ey * ey || 1;
      const u = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / L2)); const d = fastHypot(ax + ex * u - x, ay + ey * u - y);
      if (d < best) { best = d; at = a.cum[i] + u * (a.cum[i + 1] - a.cum[i]); }
    }
    const total = a.cum[a.cum.length - 1];
    return total > 0 ? at / total : 0;
  };
  // (how much narrower than its wider end, a side, at share t)
  const alongNarrow = (a, t) => (Math.max(a.sumS, a.sumE) - (a.sumS + (a.sumE - a.sumS) * t)) / 2;
  // (the way's line frame at share t: lineFrameOf with the lanes' widths there)
  const alongFrame = (sf, a, t) => {
    const f = lineFrameOf(sf);
    const lineEdge = Math.max(0.5, f.lineEdge - alongNarrow(a, t));
    const lineShares = sharesFromAcross(laneWidthsAt(a.al, t));
    const lineCentre = f.lineBase + (f.oneWay || !f.lanes ? 0 : -lineEdge + 2 * lineEdge * lineShares[f.nF]);
    return { ...f, lineEdge, lineShares, lineCentre };
  };
  // (a line at offset o in the way's own frame, its wider end's, carried onto the lanes at (x, y): each lane boundary
  // onto the same boundary there, between them in proportion, outside them moved with the edge)
  const alongMapOffset = (sf, a, x, y, o) => {
    const f0 = lineFrameOf(sf); const ft = alongFrame(sf, a, alongShare(a, x, y));
    const at = (f, k) => f.lineBase - f.lineEdge + 2 * f.lineEdge * f.lineShares[k];
    const L = f0.lineShares.length - 1;
    if (o <= at(f0, 0)) return o + at(ft, 0) - at(f0, 0);
    if (o >= at(f0, L)) return o + at(ft, L) - at(f0, L);
    for (let k = 0; k < L; k++) {
      const lo = at(f0, k); const hi = at(f0, k + 1);
      if (o <= hi) return at(ft, k) + ((o - lo) * (at(ft, k + 1) - at(ft, k))) / ((hi - lo) || 1);
    }
    return o;
  };
  // (the roads that may cross a joint, side streets and driveways included (the pieces above are the drawn ones only):
  // their nodes on a grid, each with the way's direction there, for findWidthTapers' crossedAt)
  const CROSS_NEAR_M = 4; const CROSS_COS = 0.8; const crossGrid = new Map();
  for (const f of terrainData.osmFeatures || []) {
    const hw = f?.tags?.highway;
    if (f?.type !== 'road' || !hw || NON_DRIVEABLE_HIGHWAYS.has(hw) || !(f.geometry?.length > 1) || getEffectiveRoadLayer(f.tags) !== 0) continue;
    const P = f.geometry.map((q) => geoToWorldPoint(q.lat, q.lng, terrainData, squareSize, 0));
    for (let i = 0; i < P.length; i++) {
      const a = P[Math.max(0, i - 1)]; const b = P[Math.min(P.length - 1, i + 1)]; const L = fastHypot(b[0] - a[0], b[1] - a[1]) || 1;
      const key = `${Math.floor(P[i][0] / CROSS_NEAR_M)},${Math.floor(P[i][1] / CROSS_NEAR_M)}`;
      if (!crossGrid.has(key)) crossGrid.set(key, []);
      crossGrid.get(key).push({ x: P[i][0], y: P[i][1], dx: (b[0] - a[0]) / L, dy: (b[1] - a[1]) / L, id: f.id });
    }
  }
  const crossedJoints = []; const mappedJoints = []; const widenedJoints = []; const chainedJoints = [];
  const roadLabelOf = (k) => drivableRoads[k]?.sourceFeature?.tags?.name || drivableRoads[k]?.highway || '?';
  const taperCrossedAt = (p, out, ks) => {
    const ids = new Set(ks.map((k) => drivableRoads[k]?.sourceFeature?.id));
    const cx = Math.floor(p[0] / CROSS_NEAR_M); const cy = Math.floor(p[1] / CROSS_NEAR_M);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const q of crossGrid.get(`${cx + dx},${cy + dy}`) || []) {
      if (ids.has(q.id) || fastHypot(q.x - p[0], q.y - p[1]) > CROSS_NEAR_M) continue;
      if (Math.abs(q.dx * out[0] + q.dy * out[1]) < CROSS_COS) { crossedJoints.push(drivableRoads[ks[0]]?.sourceFeature?.tags?.name || drivableRoads[ks[0]]?.highway || '?'); return true; }
    }
    return false;
  };
  const widthTapers = findWidthTapers(drivableRoads.map((sf, k) => (shouldGenerateDecalRoads(sf.highway, sf.sourceFeature.tags || {})
    ? (() => {
      const xy = sf.geometry.map((pt) => geoToWorldPoint(pt.lat, pt.lng, terrainData, squareSize, 0).slice(0, 2));
      const ends = [['start', xy[0]], ['end', xy[xy.length - 1]]];
      const pl = placements.get(k); const a = alongs.get(k);
      return { name: sf.sourceFeature.tags?.name || '', cls: sf.highway || '', ref: sf.sourceFeature.tags?.ref || '', half: widthsOf(sf).styleHalfWidth, ...lineFrameOf(sf), xy,
      // (whether the mapper gave the lanes' widths at each end of the way: such an end is drawn as mapped, findWidthTapers)
      // (only where those widths were read: a way whose list does not match its lanes is drawn at plain widths)
      mapped: (a || (lineFrameOf(sf).lineShares && !Object.keys(sf.sourceFeature.tags || {}).some((key) => /^width:lanes.*:(start|end)$/.test(key)))) ? mappedLaneWidthEnds(sf.sourceFeature.tags) : { start: false, end: false },
      // (the drawn road's offset off its mapped line at each end of the piece, placement tags: a joint shifting sideways
      // is eased)
      shiftStart: pl ? placementAt(pl, ...xy[0]) : 0, shiftEnd: pl ? placementAt(pl, ...xy[xy.length - 1]) : 0,
      // (a width nobody measured, the default for the class and lanes: it gives way to a measured one at a joint)
      widthGuessed: !Object.keys(sf.sourceFeature.tags || {}).some((key) => /^(width|est_width|width:carriageway|width:lanes(:.*)?)$/.test(key)),
      // (and its width and lines at each end, the lanes' widths changing along it)
      ends: a ? Object.fromEntries(ends.map(([at, p]) => {
        const t = alongShare(a, p[0], p[1]);
        const f = alongFrame(sf, a, t);
        return [at, { half: widthsOf(sf).styleHalfWidth - alongNarrow(a, t), lineEdge: f.lineEdge, lineCentre: f.lineCentre, lineShares: f.lineShares }];
      })) : null };
    })()
    : null)), {
    crossedAt: taperCrossedAt, onMapped: (e) => mappedJoints.push(roadLabelOf(e.k)),
    onWiden: (e) => widenedJoints.push(roadLabelOf(e.k)),
    onChain: (e, chain) => chainedJoints.push(`${roadLabelOf(e.k)} +${chain.length}`),
  });
  {
    // (what the width step did: the roads narrowed to the next piece of themselves, by name or class and ref)
    const names = [...widthTapers.keys()].map((k) => drivableRoads[k]?.sourceFeature?.tags?.name || drivableRoads[k]?.highway || '?');
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Width tapers: ${crossedJoints.length} joint(s) with a road crossing them left square (a lane ending at a side road or driveway)${crossedJoints.length ? ` (${[...new Set(crossedJoints)].slice(0, 8).join(', ')})` : ''}.`);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Width tapers: ${mappedJoints.length} joint(s) left as mapped (the lanes' widths given at both ends meeting there: width:lanes, :start, :end)${mappedJoints.length ? ` (${[...new Set(mappedJoints)].slice(0, 12).join(', ')})` : ''}.`);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Width tapers: ${widthTapers.size} road piece(s) narrowed or widened to the next piece of the same road${names.length ? ` (${[...new Set(names)].slice(0, 12).join(', ')}${names.length > 12 ? ', ...' : ''})` : ''}.`);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Width tapers: ${widenedJoints.length} joint(s) where a piece of default width widens to lanes measured by the mapper (width:lanes), the measured piece left as it is${widenedJoints.length ? ` (${[...new Set(widenedJoints)].slice(0, 12).join(', ')})` : ''}.`);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Width tapers: ${chainedJoints.length} taper(s) too long for the piece at the joint, carried on through the pieces behind it (road +pieces)${chainedJoints.length ? ` (${[...new Set(chainedJoints)].slice(0, 12).join(', ')})` : ''}.`);
  }
  // Carriageway splits (carriagewaySplits.js): a two-way road dividing into two one-way carriageways is no junction;
  // each branch is drawn starting on its own half of the road and eased onto its line, the ends there untrimmed
  const splits = findCarriagewaySplits(drivableRoads.map((sf) => {
    if (!shouldGenerateDecalRoads(sf.highway, sf.sourceFeature.tags || {})) return null;
    const t = sf.sourceFeature.tags || {};
    const oneway = isOneWayRoad(t) ? (['-1', 'reverse'].includes(String(t.oneway ?? '').trim().toLowerCase()) ? -1 : 1) : 0;
    const w = widthsOf(sf);
    // (lanes and the driving width: a split's branches start as their share of the trunk's lanes)
    return { oneway, cls: sf.highway || t.highway || '', half: w.styleHalfWidth, drive: w.drivingHalfWidth, lanes: laneCounts(t, w.drivingHalfWidth).total, xy: sf.geometry.map((pt) => geoToWorldPoint(pt.lat, pt.lng, terrainData, squareSize, 0)) };
  }), { leftHand: leftHandTraffic });
  // (a placed way's own placement wins over a split's guess: the mapper said where its lanes are)
  for (const k of placements.keys()) splits.plans.delete(k);
  // (nor is a placed two-way road narrowed to its two carriageways at the split: its lanes there are the mapper's, and
  // the extra ones lie on one side of the line, not half on each. Narrowed about its drawn middle, a five-lane road
  // 18 m wide ended 10.8 m wide with a notch in each edge (thecoachtoma, Pramones pr., 2026-12-17))
  const splitTapersLeft = [...splits.tapers.keys()].filter((k) => placements.has(k));
  for (const k of splitTapersLeft) splits.tapers.delete(k);
  if (structureGraph && placements.size) {
    let moved = 0;
    // (a way drawn in several pieces (cut at a lane change, a taper, a bus bay) has one placement per piece: each
    // station takes the piece nearest it, once. Moved once per piece, the ground under a five-lane road drawn in two
    // pieces was shaped 3 m off its line where the asphalt lay 1.5 m off it: a shelf and a 0.3 m step across the lanes
    // at every side road on a hill (thecoachtoma, Parodos g., 2026-12-18))
    const placedByWay = new Map();
    for (const pl of placements.values()) { if (pl.wayId == null) continue; if (!placedByWay.has(pl.wayId)) placedByWay.set(pl.wayId, []); placedByWay.get(pl.wayId).push(pl); }
    const pieceDist = (pl, x, y) => {
      let best = Infinity;
      for (let i = 0; i + 1 < pl.xy.length; i++) {
        const [ax, ay] = pl.xy[i]; const [bx, by] = pl.xy[i + 1]; const ex = bx - ax; const ey = by - ay; const L2 = ex * ex + ey * ey || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / L2)); const d = fastHypot(ax + ex * t - x, ay + ey * t - y);
        if (d < best) best = d;
      }
      return best;
    };
    let multiPiece = 0;
    for (const [wayId, pls] of placedByWay) {
      if (pls.length > 1) multiPiece++;
      for (const e of structureGraph.edges) {
        // (a bridge's edge too: its deck is built from this line (structures/adapters.js), and left on the mapped line
        // while the road was drawn off it, half the asphalt hung past the deck's edge (review 2026-11-30, the structures
        // level's placed bridge). Not a tunnel's: its tube comes from the way's own line, by another builder)
        if (e.wayId !== wayId || e.tunnel || !(e.x?.length > 1)) continue;
        const ox = Array.from(e.x); const oy = Array.from(e.y);
        for (let i = 0; i < ox.length; i++) {
          let pl = pls[0];
          if (pls.length > 1) { let bd = Infinity; for (const c of pls) { const d = pieceDist(c, ox[i], oy[i]); if (d < bd) { bd = d; pl = c; } } }
          const m = placementAt(pl, ox[i], oy[i]); if (!m) continue;
          const a = Math.max(0, i - 1); const b = Math.min(ox.length - 1, i + 1);
          const L = fastHypot(ox[b] - ox[a], oy[b] - oy[a]) || 1;
          e.x[i] = ox[i] - ((oy[b] - oy[a]) / L) * m; e.y[i] = oy[i] + ((ox[b] - ox[a]) / L) * m;
          const g0 = e.g ? e.g[i] : null;
          if (e.g) e.g[i] = getTerrainHeightAtWorldXY(e.x[i], e.y[i], terrainData, squareSize);
          const zs = structureGraph.profile?.z?.[e.id];
          if (opts.shaping?.terrain === false && zs && Number.isFinite(g0) && Number.isFinite(e.g[i])) zs[i] += e.g[i] - g0;
          moved++;
        }
      }
    }
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Placement: ${moved} station(s) of the road graph moved with their drawn roads (the ground is shaped under them); ${multiPiece} of ${placedByWay.size} placed way(s) drawn in several pieces, each station moved once, by the piece nearest it.`);
  }
  {
    const list = [...placements.entries()].map(([k, pl]) => `${drivableRoads[k]?.sourceFeature?.tags?.name || drivableRoads[k]?.highway || '?'} ${pl.shift.start.toFixed(2)}${Math.abs(pl.shift.end - pl.shift.start) > 1e-6 ? `..${pl.shift.end.toFixed(2)}` : ''} m`);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Placement: ${placements.size ? `${placements.size} way(s) with their mapped line off the carriageway's middle (placement tags), the drawn road moved off the line (left of the way's direction positive): ${list.slice(0, 12).join(', ')}${list.length > 12 ? ', ...' : ''}` : 'no way carries a placement tag that moves its road (absent, transition, or the middle): every road centred on its line'}.`);
  }
  // (each end key with the pieces ending there: a placed piece's end at a plain joint, two pieces of a road meeting, is
  // carried past the joint to close the wedge a bend opens between two square ends set off the line)
  const piecesAtKey = new Map();
  drivableRoads.forEach((sf, k) => { for (const [key, atStart] of [[sf.startKey, true], [sf.endKey, false]]) { if (!key) continue; if (!piecesAtKey.has(key)) piecesAtKey.set(key, []); piecesAtKey.get(key).push({ k, atStart }); } });
  const endDir = (k, atStart) => {
    const g = drivableRoads[k]?.geometry; if (!(g?.length > 1)) return null;
    const a = geoToWorldPoint((atStart ? g[0] : g[g.length - 1]).lat, (atStart ? g[0] : g[g.length - 1]).lng, terrainData, squareSize, 0);
    const b = geoToWorldPoint((atStart ? g[1] : g[g.length - 2]).lat, (atStart ? g[1] : g[g.length - 2]).lng, terrainData, squareSize, 0);
    const L = fastHypot(a[0] - b[0], a[1] - b[1]) || 1;
    return [(a[0] - b[0]) / L, (a[1] - b[1]) / L];   // outward, away from the piece
  };
  // Transitions (placedRoads.js, placement=transition): the bit of way linking two ways whose placements do not line up.
  // Its line runs across the lanes only to link them: drawn on it, a diagonal stub crossed the lanes (thecoachtoma,
  // Discord 2026-11-27). Each end carried to where the neighbour it carries on (the piece through the node running most
  // nearly along it) is drawn there, its half width to that neighbour's, both blended along the way.
  const transitionPlansW = new Map();
  drivableRoads.forEach((sf, k) => {
    if (!isTransition(sf.sourceFeature?.tags) || !(sf.geometry?.length > 1)) return;
    const xy = sf.geometry.map((pt) => geoToWorldPoint(pt.lat, pt.lng, terrainData, squareSize, 0).slice(0, 2));
    const cum = [0]; for (let i = 1; i < xy.length; i++) cum.push(cum[i - 1] + fastHypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
    const own = widthsOf(sf).styleHalfWidth; const d = []; const h = []; const from = [];
    for (const atStart of [true, false]) {
      const p = atStart ? xy[0] : xy[xy.length - 1]; const out = endDir(k, atStart);
      let best = null;
      for (const e of piecesAtKey.get(atStart ? sf.startKey : sf.endKey) || []) {
        if (e.k === k || isTransition(drivableRoads[e.k]?.sourceFeature?.tags)) continue;
        const o = endDir(e.k, e.atStart); if (!o || !out) continue;
        // (carrying on: the two ends' outward directions opposite)
        const score = -(o[0] * out[0] + o[1] * out[1]);
        if (!best || score > best.score) best = { e, o, score };
      }
      if (!best) { d.push([0, 0]); h.push(own); from.push(-1); continue; }
      // (the neighbour's own direction at the node: into it at its start, out of it at its end)
      const t = best.e.atStart ? [-best.o[0], -best.o[1]] : best.o;
      const pl = placements.get(best.e.k); const sp = splits.plans.get(best.e.k);
      const m = pl ? placementAt(pl, p[0], p[1]) : sp ? splitShiftAt(sp, p[0], p[1]) : 0;
      d.push([-t[1] * m, t[0] * m]); h.push(widthsOf(drivableRoads[best.e.k]).styleHalfWidth); from.push(best.e.k);
    }
    transitionPlansW.set(k, { xy, cum, d, h, from });
  });
  if (structureGraph && transitionPlansW.size) {
    let moved = 0;
    for (const [k, tp] of transitionPlansW) {
      const wayId = drivableRoads[k]?.sourceFeature?.id;
      for (const e of structureGraph.edges) {
        if (wayId == null || e.wayId !== wayId || e.bridge || e.tunnel || !(e.x?.length > 1)) continue;
        for (let i = 0; i < e.x.length; i++) {
          const mv = transitionMoveAt(tp, e.x[i], e.y[i]); if (!mv.dx && !mv.dy) continue;
          const g0 = e.g ? e.g[i] : null;
          e.x[i] += mv.dx; e.y[i] += mv.dy;
          if (e.g) e.g[i] = getTerrainHeightAtWorldXY(e.x[i], e.y[i], terrainData, squareSize);
          const zs = structureGraph.profile?.z?.[e.id];
          if (opts.shaping?.terrain === false && zs && Number.isFinite(g0) && Number.isFinite(e.g[i])) zs[i] += e.g[i] - g0;
          moved++;
        }
      }
    }
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Transitions: ${moved} station(s) of the road graph moved with their drawn transitions.`);
  }
  {
    const list = [...transitionPlansW.entries()].map(([k, tp]) => `${drivableRoads[k]?.sourceFeature?.tags?.name || drivableRoads[k]?.highway || '?'} (${tp.d.map((v, n) => (tp.from[n] < 0 ? 'no neighbour' : `${fastHypot(v[0], v[1]).toFixed(2)} m`)).join(' / ')})`);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Transitions: ${transitionPlansW.size ? `${transitionPlansW.size} placement=transition way(s) joined to their neighbours' drawn roads, ends moved by (start / end): ${list.slice(0, 12).join(', ')}${list.length > 12 ? ', ...' : ''}` : 'no placement=transition way'}.`);
  }
  const splitEnds = new Set();
  for (const sp of splits.points) { splitEnds.add(`${sp.trunk}:${sp.trunkAtStart}`); for (const b of sp.branches) splitEnds.add(`${b.k}:${b.atStart}`); }
  // (the structure graph's branch edges moved with the drawn branches, so the ground shaped under them later
  // (terrainCompose) follows them: drawn alone, a branch's shifted edge lay over unshaped ground (creases in the sweep))
  if (structureGraph && splits.plans.size) {
    let moved = 0;
    for (const [k, plan] of splits.plans) {
      const wayId = drivableRoads[k]?.sourceFeature?.id;
      for (const e of structureGraph.edges) {
        if (wayId == null || e.wayId !== wayId || e.bridge || e.tunnel || !(e.x?.length > 1)) continue;
        const ox = Array.from(e.x); const oy = Array.from(e.y);
        for (let i = 0; i < ox.length; i++) {
          const m = splitShiftAt(plan, ox[i], oy[i]); if (!m) continue;
          const a = Math.max(0, i - 1); const b = Math.min(ox.length - 1, i + 1);
          const L = fastHypot(ox[b] - ox[a], oy[b] - oy[a]) || 1;
          e.x[i] = ox[i] - ((oy[b] - oy[a]) / L) * m; e.y[i] = oy[i] + ((ox[b] - ox[a]) / L) * m;
          const g0 = e.g ? e.g[i] : null;
          if (e.g) e.g[i] = getTerrainHeightAtWorldXY(e.x[i], e.y[i], terrainData, squareSize);
          // (the solved height carried with the ground: with the terrain left untouched the road follows the ground,
          // and a moved station kept its old height, off the ground (gt_chevril, 30 m, untouched))
          const zs = structureGraph.profile?.z?.[e.id];
          // (only there: shaped, the solved heights are smooth by design, and the ground's ups and downs added to them
          // made bumps (gt_chevril, 30 m, ready))
          if (opts.shaping?.terrain === false && zs && Number.isFinite(g0) && Number.isFinite(e.g[i])) zs[i] += e.g[i] - g0;
          moved++;
        }
      }
    }
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Carriageway splits: ${moved} station(s) of the road graph moved with the drawn branches (the ground is shaped under them).`);
  }
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Carriageway splits and placement: ${splitTapersLeft.length} two-way road(s) with a mapped placement left at their mapped width at the split (not narrowed to their two carriageways); a placed branch is drawn where its placement puts it.`);
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Carriageway splits: ${splits.points.length ? `${splits.points.length} two-way road(s) dividing into (or joining from) two one-way carriageways, drawn as one road carrying on (no junction trim; each branch starts as its share of the road, eased onto its own line and width over its run; per branch: run m / width at the split m / lanes moved toward the seam m: ${[...splits.plans.entries()].map(([k, pl]) => `${drivableRoads[k]?.sourceFeature?.tags?.name || '?'} ${Math.round(pl.L)}/${(2 * (pl.s0 ?? pl.h)).toFixed(1)}/${(pl.laneIn || 0).toFixed(2)}`).slice(0, 24).join(', ')})` : 'none'}.`);
  // (where the ground is permanent snow, osmTerrainMaterials.js buildSnowGround: the roads through it get the snow laid
  // over them)
  const snowLand = buildSnowGround(terrainData, terrainData.width * squareSize);
  const snowStat = { roads: 0, nodes: 0 };
  // (Winter Wonderland, winterWonderland.js: ice over every bridge's deck and over the roads beside mapped water)
  const winterOn = isWinter(terrainData);
  const iceOn = winterIcyRoads(terrainData);
  const iceWater = {};
  const iceNear = winterOn ? buildIceNearWater(terrainData, terrainData.width * squareSize, iceWater) : null;
  const iceStat = { bridges: 0, roads: 0, nodes: 0 };
  for (let segIndex = 0; segIndex < drivableRoads.length; segIndex++) {
    if (segIndex % 200 === 199) yield;
    const segmentFeature = drivableRoads[segIndex];
    const feature = segmentFeature.sourceFeature;
    const highway = segmentFeature.highway;
    if (!shouldGenerateDecalRoads(highway, feature.tags || {})) continue;
    for (const key of [segmentFeature.startKey, segmentFeature.endKey]) {
      if (!key) continue;
      if (!ownersAtNode.has(key)) ownersAtNode.set(key, new Set());
      ownersAtNode.get(key).add(segIndex);
    }
    const rawName = feature.tags?.name || feature.tags?.ref || `road_${feature.id}`;
    const baseName = sanitizeBeamNGObjectName(rawName, `road_${feature.id || 'x'}`);
    // (counted without regard to letter case: the game's object names are not case-sensitive. "BRTS Bus Lane"
    // and "BRTS Bus lane", two roads of one town, both made an object dr_brts_bus_lane_s1_b; the game laid the
    // second one's fields on the first: 240 m of road moved 670 m across the town, through the ground)
    let used = usedGroupNames.get(baseName.toLowerCase()) || 0;
    let cleanName = used > 0 ? sanitizeBeamNGObjectName(`${baseName}_${used + 1}`) : baseName;
    // (and not a name another road has by itself: "Main Street 2" beside the second "Main Street")
    while (takenRoadNames.has(cleanName.toLowerCase())) { used++; cleanName = sanitizeBeamNGObjectName(`${baseName}_${used + 1}`); }
    usedGroupNames.set(baseName.toLowerCase(), used + 1);
    takenRoadNames.add(cleanName.toLowerCase());
    
    const renderTags = getMergedRoadRenderTags(segmentFeature);
    const { style, isOneWay, urbanRoad, crossSection, drivingHalfWidth, styleHalfWidth } = widthsOf(segmentFeature);
    const taper = widthTapers.get(segIndex);
    // (at a carriageway split the road carries on: no junction trim there)
    const noTrim = { center: 0, pos: 0, neg: 0 };
    const startTrimProfile = splitEnds.has(`${segIndex}:true`) ? noTrim : getEndpointTrimProfile(
      segmentFeature,
      segmentFeature.startKey,
      true,
      roadNetwork.intersections,
    );
    const endTrimProfile = splitEnds.has(`${segIndex}:false`) ? noTrim : getEndpointTrimProfile(
      segmentFeature,
      segmentFeature.endKey,
      false,
      roadNetwork.intersections,
    );
    const splitPlan = splits.plans.get(segIndex);

    // Clip to the terrain's safe inner boundary, splitting at crossings.
    // Then further chunk each segment so no single DecalRoad is too long.
    const clippedSegments = clipGeometryToMargin(segmentFeature.geometry, terrainData.bounds)
      // (a road whose tight bends were eased for the whole export, above, is not eased again: resampled and pulled once
      // more, its hairpin shrank metres further inside the ground shaped for it)
      .map(s => (segmentFeature.bendsEased ? resampleGeometryToSpacing(s, exportState.roadNodeSpacingM) : easeTightNodes(resampleGeometryToSpacing(s, exportState.roadNodeSpacingM), styleHalfWidth)))
      // (a road on a dam's crest its own pieces there, as a bridge's way is:
      // a piece reaching from the terrain onto the dam drew nothing on it)
      .flatMap((s) => splitAtDams(s, structureGraph?.dams, (pt) => geoToWorldPoint(pt.lat, pt.lng, terrainData, squareSize, 0)))
      .flatMap(s => chunkPolyline(s, 250, { widthM: 2 * styleHalfWidth, spacingM: exportState.roadNodeSpacingM }));

    if (clippedSegments.length === 0) continue;

    const splineGroup = getOrCreateSplineGroup(cleanName);

    for (let i = 0; i < clippedSegments.length; i++) {
      const segment = clippedSegments[i];
      const rawNodes = [];
      const segWorld = segment.map((pt) => geoToWorldPoint(pt.lat, pt.lng, terrainData, squareSize, 0.1));
      for (let k = 0; k < segment.length; k++) {
        // geoToWorldPoint, not geoToWorld: the latter quantizes X/Y/Z to 0.1 m,
        // which at 2 m node spacing puts visible lateral jitter into the spline
        // (and its painted lines). Road nodes are mm-rounded below instead.
        const [wx, wy, groundZ] = segWorld[k];
        const before = segWorld[Math.max(0, k - 1)]; const after = segWorld[Math.min(segment.length - 1, k + 1)];
        const deckPart = bridges.bySeg.get(segIndex);
        const carried = bridges.approaches?.get(segIndex);
        const bore = tunnels.bySeg.get(segIndex) || tubeAt(wx, wy, after[0] - before[0], after[1] - before[1], groundZ);
        if (bore && !tunnels.bySeg.has(segIndex)) inTubeSeg.add(segIndex);
        const wz = deckPart ? deckHeightAt(deckPart, wx, wy) + 0.1
          : carried && distanceToLine(carried.xy, wx, wy) < 1 ? deckHeightAt(carried, wx, wy) + 0.1
            : bore ? tunnelRoadZ(bore, wx, wy)
              : groundZ;
        // Defense in depth: a non-finite node becomes an inf DecalRoad position
        // that BeamNG rejects at batch build, taking the whole road down. Source
        // geometry is already sanitized in buildRoadNetwork; skip here too so no
        // future path can emit one.
        if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) continue;
        rawNodes.push([
          Math.round(wx * 1000) / 1000,
          Math.round(wy * 1000) / 1000,
          Math.round(wz * 1000) / 1000,
          styleHalfWidth,
        ]);
      }

      // Nodes are already uniformly spaced (geometry was resampled to
      // ROAD_NODE_SPACING_M before world conversion), so no decimation here.
      const centerNodes = rawNodes;
      if (centerNodes.length < 2) continue;
      // (each node's own half width where the way narrows to the next one)
      // (and a split's trunk narrowed to its branches together at its end: carriagewaySplits.js)
      const splitTaper = splits.tapers.get(segIndex);
      // (and a split's branch started as its share of the trunk, widened to its own over its run)
      const branchShare = splitPlan && Number.isFinite(splitPlan.s0) && splitPlan.s0 < styleHalfWidth - 1e-6;
      // (and narrowed node by node where the lanes' widths change along the way, width:lanes:start / :end)
      const along = alongs.get(segIndex);
      const halfAt = (taper || splitTaper || branchShare || along) ? centerNodes.map((nd) => {
        const base = along ? styleHalfWidth - alongNarrow(along, alongShare(along, nd[0], nd[1])) : styleHalfWidth;
        const own = splitTaperAt(splitTaper, nd[0], nd[1], taper ? taper(nd[0], nd[1], base) : base);
        return branchShare ? Math.min(own, splitHalfAt(splitPlan, nd[0], nd[1], styleHalfWidth)) : own;
      }) : null;
      if (halfAt) halfAt.forEach((h, k) => { centerNodes[k][3] = h; });
      // (the lane lines: carried onto the lanes' widths where they change along the way, then onto the next piece's in a
      // taper)
      const lineMap = (taper?.mapOffset || along) ? (x, y, o) => {
        const o1 = along ? alongMapOffset(segmentFeature, along, x, y, o) : o;
        return taper?.mapOffset ? taper.mapOffset(x, y, o1) : o1;
      } : null;
      // (a split's branch: its drawn line moved to its half of the two-way road near the split, eased onto its own)
      // (or a placed way: its drawn line moved off the mapped one by its placement tags)
      const placed = placements.get(segIndex);
      // (a piece narrowed into a placed neighbour, placed or not itself: its offset blended into the neighbour's at the
      // joint, so the two meet edge to edge)
      const taperPlaced = !!taper?.neighbours?.some((k) => placements.has(k));
      const transitionPlan = transitionPlansW.get(segIndex);
      // (the piece's nodes on its mapped line, where they were moved off it: an end carried past a joint runs on along it)
      let mappedLine = null;
      if (transitionPlan) {
        // (a transition: each node moved by the ends' moves blended along it, as wide as its neighbours there)
        const orig = centerNodes.map((nd) => [nd[0], nd[1]]);
        centerNodes.forEach((nd, k) => {
          const mv = transitionMoveAt(transitionPlan, orig[k][0], orig[k][1]);
          nd[0] = Math.round((orig[k][0] + mv.dx) * 1000) / 1000; nd[1] = Math.round((orig[k][1] + mv.dy) * 1000) / 1000;
          if (Number.isFinite(mv.half) && mv.half > 0) nd[3] = mv.half;
          if ((mv.dx || mv.dy) && !bridges.bySeg.get(segIndex) && !tunnels.bySeg.has(segIndex)) nd[2] = Math.round((getTerrainHeightAtWorldXY(nd[0], nd[1], terrainData, squareSize) + 0.1) * 1000) / 1000;
        });
      } else if (splitPlan || placed || taperPlaced) {
        // (a placed way narrowed at its end to the next piece's width, a lane gained or dropped there: narrowed on the
        // side its lanes were added, the far edge running straight on; narrowed both ways, the through lanes' edge kinked
        // in over the taper)
        // (at a joint the piece starts where its neighbour's edges are: its offset eased from the neighbour's there to its
        // own over the taper. Only the lanes' side: the first try narrowed toward the line, and where the neighbour was
        // placed too (Savanoriu pr., left_of:1 into left_of:2) the edge jumped 5.3 m at the joint)
        const moves = centerNodes.map((nd) => {
          const own = placed ? placementAt(placed, nd[0], nd[1]) : (splitPlan ? splitShiftAt(splitPlan, nd[0], nd[1]) : 0);
          const j = taper?.jointAt ? taper.jointAt(nd[0], nd[1]) : null;
          // (nor into a transition: it joins this piece where it is drawn, so this piece runs on unmoved to it)
          if (!j || (!placed && !placements.has(j.toK)) || transitionPlansW.has(j.toK)) return own;
          // (the neighbour's offset in this piece's left-right: the two ways may run opposite)
          const other = placements.has(j.toK) ? (j.sign ?? 1) * placementAt(placements.get(j.toK), nd[0], nd[1]) : 0;
          return own + (other - own) * j.e;
        });
        if (moves.some((m) => m !== 0)) {
          const orig = centerNodes.map((nd) => [nd[0], nd[1]]);
          mappedLine = orig;
          centerNodes.forEach((nd, k) => {
            // (the line's direction from nodes far enough apart: two end nodes a few cm apart gave a direction of
            // noise, and the end was moved the wrong way: beamngWidthTapers.js steadyDirAt)
            const [ddx, ddy] = steadyDirAt(orig, k);
            const L = fastHypot(ddx, ddy) || 1;
            // (across the mapped line here: the lane lines and edges are laid off the node along it, as the node itself
            // was moved, beamngWidthTapers.js offsetNodes. Laid across the drawn middle, which runs at a slant where
            // the offset changes, each line's node slid along the road by its offset x the slant, more than a node's
            // spacing at a kerb 7 m out: the edge line doubled back on itself at the taper's corners)
            nd.across = [-ddy / L, ddx / L];
            if (!moves[k]) return;
            nd[0] = Math.round((orig[k][0] - (ddy / L) * moves[k]) * 1000) / 1000;
            nd[1] = Math.round((orig[k][1] + (ddx / L) * moves[k]) * 1000) / 1000;
            // (a node on the ground at the ground's height where it now stands: on a slope with the terrain left
            // untouched it kept its old height and stood off the ground)
            if (!bridges.bySeg.get(segIndex) && !tunnels.bySeg.has(segIndex)) nd[2] = Math.round((getTerrainHeightAtWorldXY(nd[0], nd[1], terrainData, squareSize) + 0.1) * 1000) / 1000;
          });
        }
      }
      // (a placed piece, or one beside a placed piece, at a plain joint of two pieces: its end carried past the joint by
      // what the bend opens on the outer side, (half + offset) x tan(half the bend); square ends set off the line left a
      // wedge of grass at the bend, 2 m on a 12 m carriageway bending 10 degrees (Savanoriu pr., 2026-11-25))
      for (const [atStart, isEdge] of [[true, i === 0], [false, i === clippedSegments.length - 1]]) {
        if (!isEdge || centerNodes.length < 2) continue;
        const key = atStart ? segmentFeature.startKey : segmentFeature.endKey;
        const at = piecesAtKey.get(key);
        if (!at || at.length < 2) continue;
        // (where one-way roads fork or join, three or more pieces at the node and no road crossing: the piece carrying
        // on round the sharpest bend, up to 60 degrees. Two pieces only were looked at, and a ring road cut at the node
        // where a link leaves it kept two square ends at its bend there, a wedge of ground between them from the ring's
        // inner edge out to where the link's surface begins (thecoachtoma, VI forto ziedas, 2026-12-17))
        let other = null;
        if (at.length === 2) other = at.find((e) => e.k !== segIndex) || null;
        else if (at.every((e) => isOneWayRoad(drivableRoads[e.k]?.sourceFeature?.tags || {}))) {
          const eAt0 = atStart ? 0 : centerNodes.length - 1;
          const d0 = steadyDirAt(centerNodes, eAt0); const l0 = fastHypot(d0[0], d0[1]) || 1;
          const out0 = atStart ? [-d0[0] / l0, -d0[1] / l0] : [d0[0] / l0, d0[1] / l0];
          let bestBend = 0;
          for (const e of at) {
            if (e.k === segIndex || e.atStart === atStart) continue;
            const o = endDir(e.k, e.atStart); if (!o) continue;
            const bnd = Math.acos(Math.max(-1, Math.min(1, -(out0[0] * o[0] + out0[1] * o[1]))));
            if (bnd <= FORK_CARRY_MAX_RAD && bnd >= bestBend) { bestBend = bnd; other = e; }
          }
          if (other) forkEnds++;
        }
        if (!other) continue;
        if (!placed && !placements.has(other.k)) continue;
        // (this piece's end as drawn, after its move off the line: an offset easing in over the end turns its last
        // stretch and its square end face with it, 5 degrees at the Savanoriu pr. joint, a 1 m wedge across 12 m)
        // (outward at this end, from nodes far enough apart: the last two can lie a few cm apart, the last a hair
        // behind, and the end was then carried 4 m back up the road: steadyDirAt)
        const eAt = atStart ? 0 : centerNodes.length - 1;
        const eD = steadyDirAt(centerNodes, eAt); const eL = fastHypot(eD[0], eD[1]) || 1;
        const mine = atStart ? [-eD[0] / eL, -eD[1] / eL] : [eD[0] / eL, eD[1] / eL]; const theirs = endDir(other.k, other.atStart);
        if (!theirs) continue;
        // (straight on, the two outward directions oppose: the bend is how far they are from that)
        const cosB = Math.max(-1, Math.min(1, -(mine[0] * theirs[0] + mine[1] * theirs[1])));
        const bend = Math.acos(cosB);
        if (bend < 0.02) continue;
        const nd = atStart ? centerNodes[0] : centerNodes[centerNodes.length - 1];
        const off = placed ? Math.abs(placementAt(placed, nd[0], nd[1])) : 0;
        const reach = Math.min(4, (nd[3] + off) * Math.tan(bend / 2) + 0.3);
        // (carried on along the mapped line, not along the drawn one: where the piece's offset changes along it (a lane
        // opening on one side, width:lanes:start / :end, a taper) its drawn middle runs at a slant to the road, and an
        // end carried on at that slant took both edges sideways with it. And carried on far enough for the game to
        // turn the road's cross-section from the slant to square without folding it: twice what the slant swings the
        // edge, 1.5 m at least. Over the last 0.8 m the game's spline folded the inner edge and left the triangle out,
        // the ground showing through as a dark wedge across the road at both ends of a bus bay (thecoachtoma,
        // Draugystes g., 2026-12-17; seen in the game: asphalt laid over the next piece's asphalt does not show, a gap
        // does). The lane lines stop at the joint, beamngRoadLayers.js: the node is marked.)
        let run = mine; let reachOn = reach;
        if (mappedLine) {
          const mD = steadyDirAt(mappedLine, atStart ? 0 : mappedLine.length - 1); const mL = fastHypot(mD[0], mD[1]);
          if (mL > 1e-9) {
            run = atStart ? [-mD[0] / mL, -mD[1] / mL] : [mD[0] / mL, mD[1] / mL];
            const slant = Math.acos(Math.max(-1, Math.min(1, run[0] * mine[0] + run[1] * mine[1])));
            if (slant > 0.02) { reachOn = Math.min(4, Math.max(reach, 1.5, 2 * nd[3] * Math.tan(Math.min(slant, 0.6)) + 0.5)); carriedOn.push(`${feature.tags?.name || feature.id} ${reachOn.toFixed(1)} m`); }
          }
        }
        // (and no node within 1.5 m of the slanted end: a short last step before the turn (the 0.5 m a 2 m spacing left
        // over) folded all the same, a wedge of ground showing from the kerb to the middle of the road; without that
        // node the same end drew whole, tried on the loaded level)
        // (the steeper the slant, the more: as far as the end is carried on, less half a metre. A 4 m piece closing a
        // bay at 15 degrees folded over its one middle node, 2 m from each end. The piece's other end stays.)
        if (reachOn !== reach) {
          const clear = Math.max(SLANT_END_CLEAR_M, reachOn - 0.5);
          const otherEnd = atStart ? centerNodes[centerNodes.length - 1] : centerNodes.find((n) => !n.lap);
          while (centerNodes.length > 2) {
            const q = atStart ? 1 : centerNodes.length - 2;
            if (centerNodes[q] === otherEnd || centerNodes[q].lap || fastHypot(centerNodes[q][0] - nd[0], centerNodes[q][1] - nd[1]) >= clear) break;
            centerNodes.splice(q, 1); if (halfAt) halfAt.splice(q, 1);
          }
        }
        const ext = [Math.round((nd[0] + run[0] * reachOn) * 1000) / 1000, Math.round((nd[1] + run[1] * reachOn) * 1000) / 1000, nd[2], nd[3]];
        // (laid over the next piece: the surface only, no lines)
        ext.lap = true;
        if (nd.across) ext.across = nd.across;
        if (atStart) { centerNodes.unshift(ext); if (halfAt) halfAt.unshift(halfAt[0]); } else { centerNodes.push(ext); if (halfAt) halfAt.push(halfAt[halfAt.length - 1]); }
      }
      const bridgePart = bridges.bySeg.get(segIndex);
      if (bridgePart) bridgePart.half = styleHalfWidth;
      // (on a deck, for the snow and the ice: the solver's part, or the way's own bridge tag where the piece has no part
      // of its own. St. Augustine's five decks counted no piece at all by the part alone, 2026-12-15.)
      const onBridge = !!bridgePart || (!!renderTags.bridge && String(renderTags.bridge).toLowerCase() !== 'no');
      // a deck carried on along this approach is as wide as the road on it
      const carriedPart = bridges.approaches?.get(segIndex);
      if (carriedPart) carriedPart.half = Math.max(carriedPart.half, styleHalfWidth);
      carriageways.push({
        owner: segIndex, nodes: centerNodes, half: styleHalfWidth, ...(halfAt ? { halfAt } : {}),
        tags: renderTags, highway, urban: urbanRoad, curbed: isCurbedStreet(feature), wayId: feature.id, oneWay: isOneWay,
        // (every way drawn in this road, where ways of the same tags were joined: beamngTurnArrows.js finds a joined way's end)
        ...(segmentFeature.members?.length > 1 ? { wayIds: segmentFeature.members.map((m) => m.sourceFeature?.id ?? m.id) } : {}),
        bridge: !!bridgePart, carried: !!carriedPart, tunnel: tunnels.bySeg.has(segIndex),
        // (the tube's roof over the road, crown and lining: a street over it needs no more room than that)
        ...(tunnels.bySeg.get(segIndex)?.kind !== 'gallery' && Number.isFinite(tunnels.bySeg.get(segIndex)?.crown) ? { tunnelRoof: tunnels.bySeg.get(segIndex).crown + LINING_M } : {}),
        leftExtra: crossSection.leftExtra, rightExtra: crossSection.rightExtra,
        // (the lane lines' frame and where they stop short of a junction at each end: the turn arrows stand in those
        // lanes, behind that point)
        drivingHalf: drivingHalfWidth, laneShift: crossSection.laneShift || 0,
        // (where the way has turn lanes: the painted lanes' boundaries at each node, right edge to left edge, as the
        // lines are laid (the mapped lane widths, their change along the way, a taper). Its arrows stand between them,
        // beamngTurnArrows.js: placed in equal lanes, an arrow stood on the centre line where a lane narrowed to
        // nothing (thecoachtoma, Discord 2026-12-14, Savanoriu pr.))
        ...(Object.keys(renderTags || {}).some((key) => key.startsWith('turn:lanes')) ? (() => {
          const f = lineFrameOf(segmentFeature);
          if (!(f.lanes >= 1)) return {};
          const base = Array.from({ length: f.lanes + 1 }, (_, j) => f.lineBase - f.lineEdge + 2 * f.lineEdge * (f.lineShares && f.lineShares.length === f.lanes + 1 ? f.lineShares[j] : j / f.lanes));
          // (and a split branch's lane shift, as its lines carry it: carriagewaySplits.js splitLaneShiftAt)
          const shiftAt = (nd) => (splitPlan?.laneIn > 0 ? splitLaneShiftAt(splitPlan, nd[0], nd[1]) : 0);
          return { laneBounds: centerNodes.map((nd) => base.map((o) => Math.round(((lineMap ? lineMap((nd.mapAt || nd)[0], (nd.mapAt || nd)[1], o) : o) + shiftAt(nd)) * 100) / 100)), laneBoundsNF: f.nF, laneBoundsOneWay: !!f.oneWay };
        })() : {}),
        trimStart: i === 0 ? Math.max(startTrimProfile.center || 0, startTrimProfile.pos || 0, startTrimProfile.neg || 0) : 0,
        trimEnd: i === clippedSegments.length - 1 ? Math.max(endTrimProfile.center || 0, endTrimProfile.pos || 0, endTrimProfile.neg || 0) : 0,
      });

      const layeredDecals = getLayeredRoadDecals(
        centerNodes,
        highway,
        renderTags,
        styleHalfWidth,
        cleanName,
        {
          startTrim: i === 0 ? startTrimProfile : { center: 0, pos: 0, neg: 0 },
          endTrim: i === clippedSegments.length - 1 ? endTrimProfile : { center: 0, pos: 0, neg: 0 },
          isRoadStart: i === 0,
          isRoadEnd: i === clippedSegments.length - 1,
          // (the nodes in permanent snow, on the ground: the snow over the road and its ploughed banks there. None on a
          // bridge's deck or in a tunnel.)
          ...(snowLand && !onBridge && !tunnels.bySeg.has(segIndex) ? (() => {
            const flags = centerNodes.map((nd) => snowLand(nd[0], nd[1]));
            const n = flags.filter(Boolean).length;
            if (n) { snowStat.roads++; snowStat.nodes += n; }
            return n ? { snowNodes: flags, snowWhole: winterOn } : {};
          })() : {}),
          ...(iceOn && !tunnels.bySeg.has(segIndex) ? (() => {
            const flags = onBridge ? centerNodes.map(() => true) : iceNear ? centerNodes.map((nd) => iceNear(nd[0], nd[1])) : null;
            const n = flags ? flags.filter(Boolean).length : 0;
            if (n) { if (onBridge) iceStat.bridges++; else iceStat.roads++; iceStat.nodes += n; }
            return n ? { iceNodes: flags } : {};
          })() : {}),
          navMetadata: getDecalRoadNavMetadata(highway, renderTags, {
            leftHandTraffic,
            givesWay: geometryHasGiveWay(segmentFeature.geometry, giveWayKeys),
          }),
          drivingHalfWidth,
          halfAt,
          ...(splitPlan && Number.isFinite(splitPlan.laneHalf) ? { edgeLineAt: (k, o) => splitEdgeLineAt(splitPlan, centerNodes[k][0], centerNodes[k][1], o) } : {}),
          // (a split branch's lane lines on the trunk's lanes at the split, carriagewaySplits.js splitLaneShiftAt)
          ...(!lineMap && splitPlan?.laneIn > 0 ? {
            offsetAt: (k, o) => o + splitLaneShiftAt(splitPlan, centerNodes[k][0], centerNodes[k][1]),
          } : {}),
          ...(lineMap ? {
            offsetAt: (k, o) => lineMap((centerNodes[k].mapAt || centerNodes[k])[0], (centerNodes[k].mapAt || centerNodes[k])[1], o) + (splitPlan?.laneIn > 0 ? splitLaneShiftAt(splitPlan, centerNodes[k][0], centerNodes[k][1]) : 0),
            dropTrim: taper?.dropTrim,
            // (the AI's path between the mapped edge lines, out to the driving edges: on the road's middle, not the centre line)
            aiAt: (k) => {
              const [x, y] = centerNodes[k].mapAt || centerNodes[k]; const f = lineFrameOf(segmentFeature);
              const lo = lineMap(x, y, f.lineBase - f.lineEdge); const hi = lineMap(x, y, f.lineBase + f.lineEdge);
              return { offset: (lo + hi) / 2, width: hi - lo + 2 * EDGE_LINE_INSET_M };
            },
          } : {}),
          laneShift: crossSection.laneShift,
          markingStyle,
          leftHandTraffic,
          urban: urbanRoad,
      curbed: isCurbedClass(highway) && (urbanRoad || isCurbedStreet(feature)),
      edgeSeed: String(feature.id),
        },
      );

      if (layeredDecals.length > 0) {
        const segCount = (segmentCounterByName.get(cleanName) || 0) + 1;
        segmentCounterByName.set(cleanName, segCount);
        const nameSuffix = `s${segCount}`;
        const roadNamePrefix = sanitizeBeamNGObjectName(`dr_${cleanName}`);
        const onStructure = bridges.bySeg.has(segIndex) || tunnels.bySeg.has(segIndex) || inTubeSeg.has(segIndex);
        for (let d = 0; d < layeredDecals.length; d++) {
          const decal = layeredDecals[d];
          // paving strips are several Base layers: numbered
          const layerCode = decal.__layer === 'paving' ? `b${d + 1}` : LAYER_CODE[decal.name] || `l${d + 1}`;
          // A grass verge hangs past the deck / tube floor: clipped over objects it
          // smears down the walls and parapets below it, so it is left off there.
          const edgeBlend = layerCode === 'ebl' || layerCode === 'ebr';
          if (edgeBlend && onStructure) continue;
          decal.name = sanitizeBeamNGObjectName(`${roadNamePrefix}_${nameSuffix}_${layerCode}`);
          // (the road's lanes each way as OpenStreetMap has them, and the side traffic keeps: "forward backward
          // left-hand tagged driving-width". Read by the Hero Roads script, heroRoadsLua.js; the game keeps it as
          // a dynamic field)
          if (layerCode === 'b') {
            const lanes = laneSplit(renderTags, highway, isOneWay);
            // (... and the width of the driving lanes together, in metres: the road surface is the whole
            // carriageway, paved shoulders and parking lanes included)
            decal.mapngLanes = `${lanes.forward} ${lanes.backward} ${leftHandTraffic ? 1 : 0} ${lanes.tagged ? 1 : 0} ${(2 * drivingHalfWidth).toFixed(2)}`;
          }
          // On a bridge the road clips onto the deck, in a tunnel onto its
          // floor: without overObjects a DecalRoad is projected onto the
          // terrain (the hill over a tunnel).
          if (!edgeBlend && (onStructure || bridges.approaches?.has(segIndex))) decal.overObjects = true;
          // (the road it belongs to, for the structure checks; not serialized)
          Object.defineProperty(decal, '__owner', { value: segIndex, enumerable: false });
          splineGroup.__items.push(decal);
          if (isCutPaintLayer(decal.__layer)) paintDecals.push({ decal, group: splineGroup, owner: segIndex });
          else if (decal.__layer === 'paving' || decal.__layer === 'asphalt') surfaceDecals.push({ decal, group: splineGroup, owner: segIndex });
        }
      }
    }
  }

  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Placement, forks: ${forkEnds} end(s) of placed one-way pieces at a fork or a join of one-way roads looked at with the piece they carry on into (bend up to 60 degrees), the end carried past the node where they bend.`);
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Placement, slanted ends: ${carriedOn.length ? `${carriedOn.length} end(s) of pieces whose drawn middle runs at a slant into a joint (their offset changing along them: a lane opening or closing on one side) carried on along the mapped line over the next piece, the surface only (${carriedOn.slice(0, 10).join(', ')}${carriedOn.length > 10 ? ', ...' : ''})` : 'no piece runs at a slant into a plain joint'}.`);
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Winter Wonderland, ice on roads: ${!iceOn && winterOn ? 'switched off (Setup > Extras > Icy roads); ' : ''}${winterOn
    ? `${iceStat.bridges} road piece(s) on bridge decks iced whole, ${iceStat.roads} piece(s) on the ground iced where they run within ${ICE_NEAR_WATER_M} m of mapped water (${iceWater.areas ?? 0} water area(s), ${iceWater.lines ?? 0} waterway(s) read; underground ones left out), ${iceStat.nodes} node(s) in all; tunnels left clear; a road of snow or ice by its tags keeps its own surface`
    : 'the extra is off, none laid'}.`);
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Snow on roads: ${snowLand ? `${snowStat.roads} road piece(s) with snow laid over them and ploughed banks along their edges, over ${snowStat.nodes} node(s) inside the permanent snow (the land cover's, or a mapped glacier); bridges' decks and tunnels left clear` : 'no permanent snow in the land cover and no mapped glacier here, none laid'}. Roads of snow or ice by their tags (surface=snow / ice, winter_road, ice_road) are that whole.`);
  yield;
  // Cul-de-sacs (services/turningCircles.js): a mapped turning circle or loop at a street's dead end, a round bulb of
  // the street's own surface. Its ring is a carriageway of its own, kept apart from the streets (no markings, no
  // traffic, no signs or lamps along it; the sidewalks, the ground and the keep-offs take it).
  const turningCircles = [];
  {
    const points = (terrainData.osmFeatures || []).filter((f) => f.type === 'turning_circle' && f.geometry?.length).map((f) => {
      const [x, y] = geoToWorldPoint(f.geometry[0].lat, f.geometry[0].lng, terrainData, squareSize, 0);
      return { id: f.id, x, y, tags: f.tags || {} };
    });
    const mappedWalks = points.length ? (terrainData.osmFeatures || [])
      .filter((f) => f.type === 'road' && f.tags?.highway === 'footway' && f.tags?.footway === 'sidewalk' && f.geometry?.length > 1)
      .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0))) : [];
    for (const tc of planTurningCircles(points, carriageways)) {
      const ring = turningCircleCarriageway(tc, { mappedWalks });
      // the street's own surface decal, its look copied round the ring
      const base = surfaceDecals.find((s) => s.owner === tc.street.owner && /_b$/.test(s.decal.name || '')) || surfaceDecals.find((s) => s.owner === tc.street.owner);
      if (!base) continue;
      const { mapngLanes, overObjects, ...look } = base.decal;
      const decal = {
        ...look,
        name: sanitizeBeamNGObjectName(`${base.decal.name.replace(/_b\d*$/, '')}_tc${turningCircles.length + 1}_b`),
        persistentId: generatePersistentId(),
        position: [...turningCircleDecalNodes(tc)[0].slice(0, 3)],
        nodes: turningCircleDecalNodes(tc).map((nd) => nd.map((v) => Math.round(v * 1000) / 1000)),
        // (no traffic round it: visual only, out of the AI's road graph, drivability -1 (refs/output/beamng-master-
        // reference.md))
        drivability: -1,
        // (one step off the street's own priority: overlapping the street at the same priority, the game drew none of
        // it, the bulb grass inside its curb; one step off, it draws (sidewalk test level, in game 2026-11-24))
        renderPriority: (Number(look.renderPriority) || 14) + 1,
      };
      Object.defineProperty(decal, '__owner', { value: ring.owner, enumerable: false });
      base.group.__items.push(decal);
      ring.tc = tc;
      turningCircles.push(ring);
    }
    if (turningCircles.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Cul-de-sacs: ${turningCircles.length} of ${points.length} mapped turning circle(s) built at a street's dead end (${turningCircles.filter((r) => r.tc.loop).length} loop(s) round an island).`);
  }
  const pedestrianStreets = buildPedestrianStreetDecals(terrainData, squareSize, carriageways, {
    raisedFootways: !!opts.raisedFootways, sidewalkStrips: !!opts.sidewalkStrips,
    footTunnelOf: footTunnelByWay.size ? (id) => footTunnelByWay.get(String(id)) || null : null,
    // (on the tube's floor inside it; on the ground outside, where the tunnel's line has run out)
    tunnelFloorAt: (t, x, y) => { const n = nearestOnTunnel(t, x, y, t.W + 1); return n && !n.beyond ? n.z : null; },
  });
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Service roads: ${pedestrianStreets.services.count} piece(s) drawn, ${pedestrianStreets.services.nav} invisible nav road(s) along them put the service roads in the AI road graph (drivability 0.6, below the streets; driveways and access=private gated and hidden from the navigation display); ${Math.round(pedestrianStreets.services.inLotHiddenM || 0)} m of them inside car parks left to their invisible AI road (the car park's ground paint is their surface; an aisle mapped paved in an unpaved car park still drawn).`);
  yield 'junctions';
  // A service road, a path or a pedestrian street along a dam's crest rides on it, as a road for traffic does
  // (splitAtDams, the pins above): these follow the ground everywhere else, and across a dam the survey left out
  // the ground is the valley floor. The road over Zapora Pilchowice (highway=service) lay 24 m down in the
  // reservoir's bed under the crest. Each decal is cut where it steps onto or off a dam; its piece on the dam
  // takes the crest's height and is drawn on the crest's object.
  if (structureGraph?.dams?.length) pedestrianStreets.decals = pedestrianStreets.decals.flatMap(({ decal, street }) => decalOntoDams(decal, structureGraph.dams).map((d) => ({ decal: d, street })));
  // (Winter Wonderland: footways, paths, pedestrian streets and service roads under trodden snow. Their surface's
  // material becomes the snow road's, decal for decal: none added. They lay as bare asphalt strips in the snow, in
  // game on St. Augustine, 2026-12-15.)
  if (winterOn) {
    const snowMaterial = unpavedLook('snow').material; let n = 0;
    for (const { decal } of pedestrianStreets.decals) {
      if (!decal || decal.material === GLOBAL_DECAL_MATERIALS.invisible || decal.material === GLOBAL_DECAL_MATERIALS.lineWhite) continue;
      decal.material = snowMaterial; decal.textureLength = 18; n++;
    }
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Winter Wonderland, paths: ${n} footway, path, pedestrian street and service road decal(s) of ${pedestrianStreets.decals.length} given the snow road's surface (invisible nav roads and painted lines left as they are).`);
  }
  for (const { decal, street } of pedestrianStreets.decals) getOrCreateSplineGroup(street).__items.push(decal);

  const carriagewayIndex = buildCarriagewayIndex(carriageways);
  const junctionMarkings = generateJunctionMarkingDecals(terrainData, squareSize, { carriageways: carriagewayIndex });
  yield 'cutting';
  // the solved road heights (structure solver): a road's height at (x, y), its nearest station
  const solvedHeightOf = (() => {
    const z = structureGraph?.profile?.z;
    if (!z) return null;
    const bySeg = new Map();
    structureGraph.edges.forEach((e, k) => { if (!bySeg.has(e.seg)) bySeg.set(e.seg, []); bySeg.get(e.seg).push(k); });
    return (owner, x, y) => {
      const ks = bySeg.get(owner);
      if (!ks) return null;
      let best = Infinity; let zz = null;
      for (const k of ks) {
        const e = structureGraph.edges[k];
        for (let i = 0; i < e.s.length; i++) {
          const d = (e.x[i] - x) ** 2 + (e.y[i] - y) ** 2;
          if (d < best) { best = d; zz = z[k][i]; }
        }
      }
      return best < 400 ? zz : null;
    };
  })();
  const splitPartners = new Map();
  // (a branch and the pieces it simply carries on into, a few of them: the mapper cuts a branch into pieces where its
  // lanes change, and the two carriageways still run side by side there. Only the piece at the split counted, so the
  // lines of one carriageway were cut along the gore wherever they came within the line margin of the other's next
  // piece: broken lines where the carriageways part (thecoachtoma, Savanoriu pr., Discord 2026-12-01))
  const SPLIT_CHAIN_PIECES = 4;
  const chainOf = (k) => {
    const out = [k]; const seen = new Set([k]); let cur = k;
    for (let step = 0; step < SPLIT_CHAIN_PIECES; step++) {
      const sf = drivableRoads[cur]; let next = null;
      for (const key of [sf?.startKey, sf?.endKey]) {
        const owners = key ? ownersAtNode.get(key) : null;
        if (owners?.size === 2) for (const o of owners) if (!seen.has(o)) next = o;
      }
      if (next === null) break;
      seen.add(next); out.push(next); cur = next;
    }
    return out;
  };
  let splitChainPieces = 0;
  for (const sp of splits.points) {
    const chains = sp.branches.map((b) => chainOf(b.k));
    splitChainPieces += chains.reduce((n, c) => n + c.length - 1, 0);
    const all = [sp.trunk, ...chains.flat()];
    for (const k of all) { if (!splitPartners.has(k)) splitPartners.set(k, new Set()); for (const o of all) splitPartners.get(k).add(o); }
  }
  if (splits.points.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Carriageway splits and paint: the lane lines of ${splits.points.length} split(s) are not cut by their own two carriageways, the ${splitChainPieces} piece(s) the branches carry on into included (up to ${SPLIT_CHAIN_PIECES} a branch).`);
  cutPaintAtOtherRoads(paintDecals, carriagewayIndex, drivableRoads, ownersAtNode, junctionMarkings.zones || [], solvedHeightOf, mergingLinks(carriageways), splitPartners);
  const mouths = cutSurfaceAtOtherSurfaces(surfaceDecals, carriageways, carriagewayIndex, { americas: markingStyle === 'americas' });
  // Slip roads merging into a wider road (services/mergingLinks.js): OSM maps each to a node on that road's centre
  // line, and drawn to it the slip road's surface lay across the road's lanes to its middle. The surface now ends
  // where the slip road reaches the road's outer lane; from there to the node an invisible road of the same width
  // carries the traffic, so the road graph stays joined as mapped.
  {
    const cwByOwner = new Map(carriageways.map((cw) => [cw.owner, cw]));
    const ends = mergingLinkEnds(carriageways);
    let cut = 0; let kept = 0; let fanned = 0; const why = { noDecal: 0, noRoom: 0, atRoadEnd: 0, freeway: 0, placed: 0 };
    // (each end's own pieces, linkPiece / roadPiece: a road over about 500 m is drawn in several pieces under one owner,
    // and looked up by owner the last piece was taken for every end. An exit ramp's merge is at its first piece: worked
    // out on its last one, hundreds of metres away, no cut was found and the ramp's surface lay across the lanes to the
    // centre line; a long slip road's first piece was moved sideways whole (review 2026-11-30))
    for (const { link, road, end, atRoadEnd, linkPiece, roadPiece } of ends) {
      // (a slip road whose place across the lanes is mapped (placement): drawn there, whole. Both moves below guess
      // where a slip road mapped to the wide road's centre line really lies; this one's line is where the mapper put it,
      // beside the lanes it leaves or joins. Guessed all the same, a one-lane link leaving a five-lane road's end beside
      // its centre line was swung 7.4 m across to the far edge, over the two lanes coming the other way, its edge
      // lines across them (thecoachtoma, Kaunas Pramones pr. at VI forto ziedas, 2026-12-17))
      if (placements.has(link)) { why.placed++; kept++; continue; }
      // (where roads fan in to a wide street's end, each slip road swings out to the street's outer lane on its own
      // side over its last FAN_EASE_M: everything drawn for it moves with it (surface, lines, edge blends), and a copy
      // of its surface, invisible, stays on the mapped line for the traffic. A tester's junction in Kaunas: two slip
      // roads and a two-lane road met a four-lane street's end at one point, the street's corners standing out square)
      if (atRoadEnd) {
        const L0 = linkPiece || cwByOwner.get(link); const M0 = roadPiece || cwByOwner.get(road);
        // (not a freeway's ramps: in an interchange the ramps of a single-point junction meet at its middle by
        // design, and moved apart 4 to 5 m the junction under a Phoenix freeway came out differently laid; nobody
        // has checked that against the real place. City streets' slip roads only, until someone has)
        if (/^(motorway|trunk)/.test(String(L0.highway || ''))) { why.freeway++; kept++; continue; }
        const move = fanInShift(L0.nodes, end, M0.nodes, M0.half - L0.half);
        const mine = [];
        // (the link's groups, from the lists of this pass; a line the paint cut split is found in its group, by its owner)
        const groupsOf = new Set([...surfaceDecals, ...paintDecals].filter((q) => q.owner === link).map((q) => q.group));
        for (const g of groupsOf) for (const d of g.__items || []) if (d.__owner === link && d.nodes?.length >= 2) mine.push([g, d]);
        if (!move || !mine.length) { why.atRoadEnd++; kept++; continue; }
        for (const [g, d] of mine) {
          // (the traffic's own road, made at this link's other end: it stays on the mapped line)
          if (d.__layer === 'merge') continue;
          if (d.__layer === 'asphalt' || d.__layer === 'paving') {
            if (Number.isFinite(d.drivability) && d.drivability > 0) {
              const path = { ...d, name: `${d.name}_p${end}`, persistentId: generatePersistentId(), material: GLOBAL_DECAL_MATERIALS.invisible, nodes: d.nodes.map((nd) => nd.slice()), startEndFade: [0, 0] };
              Object.defineProperty(path, '__owner', { value: d.__owner, enumerable: false });
              Object.defineProperty(path, '__layer', { value: 'merge', enumerable: false });
              // (for the structure checks: the road as mapped is this one, not the surface moved beside it)
              Object.defineProperty(path, '__mergePath', { value: true, enumerable: false });
              Object.defineProperty(d, '__mergeMoved', { value: true, enumerable: false, configurable: true });
              g.__items.push(path);
              d.drivability = -1;
            }
          }
          d.nodes = d.nodes.map((nd) => { const [x, y] = move(nd[0], nd[1]); return [roundTo(x, 3), roundTo(y, 3), ...nd.slice(2)]; });
        }
        // (the carriageway itself too: the sidewalks, curbs and turn arrows built from it later follow the road as it is
        // drawn. Left on the mapped line, the sidewalk's slab lay across the lane the slip road had been moved onto)
        L0.nodes = L0.nodes.map((nd) => { const [x, y] = move(nd[0], nd[1]); return [x, y, ...nd.slice(2)]; });
        fanned++;
        continue;
      }
      const L = linkPiece || cwByOwner.get(link); const M = roadPiece || cwByOwner.get(road);
      const at = end ? L.nodes[L.nodes.length - 1] : L.nodes[0];
      // (the link's surface piece that ends at the merge: a way cut into pieces keeps only the last one's end there)
      const piece = surfaceDecals.find((s) => s.owner === link && s.decal.__layer === 'asphalt' && s.decal.nodes?.length >= 2
        && fastHypot((end ? s.decal.nodes[s.decal.nodes.length - 1] : s.decal.nodes[0])[0] - at[0], (end ? s.decal.nodes[s.decal.nodes.length - 1] : s.decal.nodes[0])[1] - at[1]) < 1);
      if (!piece) { why.noDecal++; kept++; continue; }
      // (every carriageway of that road near the merge: the street is often several ways end to end at the node)
      const lines = carriageways.filter((cw) => cw === M || (cw.half >= M.half - 0.5 && !/_link$/.test(String(cw.highway || '')) && cw.nodes.some((nd) => fastHypot(nd[0] - at[0], nd[1] - at[1]) < 1))).map((cw) => cw.nodes);
      const parts = cutAtOuterLane(piece.decal.nodes, end, lines, M.half - L.half);
      if (!parts) { why.noRoom++; kept++; continue; }
      const hidden = {
        ...piece.decal,
        name: `${piece.decal.name}_m${end}`,
        persistentId: generatePersistentId(),
        material: GLOBAL_DECAL_MATERIALS.invisible,
        nodes: parts.hidden,
        startEndFade: [0, 0],
      };
      if (piece.decal.__owner !== undefined) Object.defineProperty(hidden, '__owner', { value: piece.decal.__owner, enumerable: false });
      Object.defineProperty(hidden, '__layer', { value: 'merge', enumerable: false });
      // (for the structure checks, structures/metrics.js roadLinesFromDecals: the road as mapped is the surface plus this)
      Object.defineProperty(hidden, '__mergeTail', { value: true, enumerable: false });
      piece.decal.nodes = parts.visible;
      piece.group.__items.push(hidden);
      cut++;
    }
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Slip roads merging into a wider road: ${ends.length} merge(s) looked at; ${cut} slip road surface(s) ended at the road's outer lane, an invisible road on to the mapped node; ${fanned} meeting a wide street at its end moved out to its outer lane over their last 30 m (the traffic's road left on the mapped line); ${kept} left as drawn (${why.placed} with their place across the lanes mapped (placement), ${why.freeway} freeway ramps at a road's end, ${why.atRoadEnd} at a street's end with no side to take, ${why.noDecal} no surface piece ending at the merge, ${why.noRoom} never clear of the road's lanes).`);
  }
  // (Winter Wonderland: a side road's mouth is snow as the roads are)
  if (winterOn) for (const m of mouths) { m.material = unpavedLook('snow').material; m.textureLength = 18; }
  if (mouths.length) appendAll(getOrCreateSplineGroup('road_mouths').__items, mouths);
  yield;

  const groups = Array.from(roadSplinesByName.values()).filter((g) => g.__items.length > 0);

  if (junctionMarkings.length > 0) {
    groups.push({
      class: 'SimGroup',
      name: 'junction_markings',
      persistentId: generatePersistentId(),
      __parent: 'Decal_Roads',
      __items: junctionMarkings,
    });
  }

  // The drawn carriageways (with the roads each plainly continues into) and
  // crosswalk bands, for things built along them (street lamps, sidewalks).
  for (const cw of carriageways) {
    const seg = drivableRoads[cw.owner];
    cw.continuations = [seg?.startKey, seg?.endKey]
      .map((key) => (key ? ownersAtNode.get(key) : null))
      .filter((owners) => owners && owners.size === 2)
      .flatMap((owners) => [...owners].filter((o) => o !== cw.owner));
  }
  Object.defineProperty(groups, 'carriageways', { value: carriageways, enumerable: false });
  Object.defineProperty(groups, 'turningCircles', { value: turningCircles, enumerable: false });
  Object.defineProperty(groups, 'pedestrianStreets', { value: pedestrianStreets.ways, enumerable: false });
  Object.defineProperty(groups, 'footpaths', { value: pedestrianStreets.footpaths, enumerable: false });
  Object.defineProperty(groups, 'sidewalkWays', { value: pedestrianStreets.sidewalkWays, enumerable: false });
  Object.defineProperty(groups, 'serviceRoads', { value: pedestrianStreets.services, enumerable: false });
  Object.defineProperty(groups, 'sidewalkStrips', { value: pedestrianStreets.sidewalkStrips, enumerable: false });
  Object.defineProperty(groups, 'bridges', { value: bridges, enumerable: false });
  Object.defineProperty(groups, 'tunnels', { value: tunnels, enumerable: false });
  Object.defineProperty(groups, 'crosswalkZones', { value: junctionMarkings.zones || [], enumerable: false });
  Object.defineProperty(groups, 'stopBars', { value: junctionMarkings.stops || [], enumerable: false });
  Object.defineProperty(groups, 'structureGraph', { value: structureGraph, enumerable: false });
  // (a chunk: its solved road heights for the chunks after it, services/chunkSeamRoads.js)
  // (a tunnel counts as this chunk's where its tube reaches the part the chunk keeps: only then does the chunk keep a
  // piece of its model, which runs on past the seam. A stub seen in the margin alone binds nobody.)
  const tubeCore = new Map();
  const tubeInCore = (t) => {
    if (!tubeCore.has(t)) tubeCore.set(t, !exportState.chunkOwns || (t.line || []).some((p, i) => i >= (t.iS ?? 0) && i <= (t.iN ?? Infinity) && exportState.chunkOwns(p.x, p.y)));
    return tubeCore.get(t);
  };
  Object.defineProperty(groups, 'seamRoads', { value: opts.keepSeamRoads && structureGraph?.profile ? seamRoadsOut(structureGraph, terrainData.minHeight, (e) => { const t = tunnels?.bySeg?.get(e.seg); return t && tubeInCore(t) ? t.kind || 'bored' : ''; }) : null, enumerable: false });
  return groups;
}
