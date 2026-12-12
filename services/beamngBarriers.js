// Fences, walls, hedges, guardrails and gates as the game's own models, and clouds.
// Moved out of exportBeamNGLevel.js unchanged.
import { planGates, gateLeaves, splitAtCuts, isGateBarrier } from './gates.js';
import { geoToWorldPoint, getTerrainHeightWorld, terrainGroundAt } from './terrainLookup.js';
import { part } from './tagModels.js';
import { appendAll } from './keepInPlace.js';
import { smoothLine } from './lineSmoothing.js';
import { PROP_SHAPES, BARRIER_SHAPES } from './beamngPropLibrary.js';
import { fastHypot } from './fastMath.js';
import {
  roundTo, getTerrainHeightAtWorldXY, generatePersistentId, isClosedRing, rotationMatrixFromYawPitch,
  rotationMatrixFromYaw,
} from './beamngExportBase.js';
import { exportState } from './beamngExportState.js';
import { FOOTPATH_WIDTH_M } from './beamngPedestrian.js';

// steepest a barrier panel is tilted (past it, a cliff: it steps instead)
const BARRIER_MAX_PITCH = Math.PI / 5;

const NATIVE_BARRIER_ASSETS = {
  guardrail: {
    shapeName: part('NATIVE_BARRIER.guardrail').shapeFile,
    postShapeName: part('NATIVE_BARRIER.guardrailPost').shapeFile,
    endShapeName: part('NATIVE_BARRIER.guardrailEnd').shapeFile,
    // the rail runs along its local X, 2.4 m (West Coast USA lays them so,
    // 1.97 m apart: at +90° every panel stood across the road)
    segmentLength: 2,
    // the beam is centred on the rail's origin with its support reaching
    // 0.91 m below, the post stands from its origin 1.1 m: West Coast USA's
    // rails sit 0.96 m over their posts (at 0.15 the beam lay on the ground)
    zOffset: 0.93,
    postZOffset: 0,
    endZOffset: 0.93,
    yawOffset: 0,
  },
  concrete: {
    shapeName: part('NATIVE_BARRIER.jersey').shapeFile,
    segmentLength: 3,
    meshLength: 3,
    zOffset: 0.05,
    yawOffset: Math.PI * 0.5,
  },
  fence: {
    shapeName: '/levels/east_coast_usa/art/shapes/buildings/eca_bld_wood_fence_a.DAE',
    // its picket panel runs from its origin 1.95 m along +X (East Coast USA
    // lays them 2 m apart): placed from each piece's start (centred, every
    // panel stood a metre on and no corner closed)
    segmentLength: 2,
    meshLength: 2,
    fromStart: true,
    zOffset: 0.05,
    yawOffset: 0,
  },
  chainLinkFence: {
    // hirochi fence_pedestrian: a clean chain-link mesh with NO embedded
    // textures (unlike west_coast screenfence1.dae, which hardcodes a missing
    // catchfence_d.dds). Its `chainlink` material resolves from BeamNG's global
    // library + /assets/, so nothing extra needs bundling.
    shapeName: part('NATIVE_BARRIER.pedestrianFence').shapeFile,
    // Mesh runs along its local Y axis, like guardrail/jersey which use +90°
    // here and orient correctly, so match that. min Z ≈ -1.7. It runs 2.16 m
    // from a post at its origin along +Y (+90° turns +Y against the run):
    // placed at each piece's end (centred, every panel stood a metre on)
    // (its mesh, though, is only 1.99 m long and 1.02 m tall, z -0.48 to
    // 0.54: the posts run on down to -1.7, made to stand on a wall. Stretched
    // to 1.8 m, the mesh's foot just over the ground, posts buried; at 2.16
    // m and lifted 1.7 m every panel left a gap and floated a metre up)
    segmentLength: 2,
    meshLength: 1.99,
    fromEnd: true,
    scaleZ: 1.75,
    zOffset: 0.03 + 0.48 * 1.75,
    yawOffset: Math.PI * 0.5,
  },
  // walls (beamngPropLibrary BARRIER_SHAPES): along local X, centred
  // (meshLength: the visible piece, measured from the official shapes)
  stoneWall: { shapeName: BARRIER_SHAPES.stoneWall.shapeFile, segmentLength: 3, meshLength: 3.12, zOffset: 0, yawOffset: 0 },
  concreteWall: { shapeName: BARRIER_SHAPES.concreteWall.shapeFile, segmentLength: 3.1, meshLength: 3.04, zOffset: 0, yawOffset: 0 },
  dryStoneWall: { shapeName: BARRIER_SHAPES.dryStoneWall.shapeFile, segmentLength: 6, meshLength: 6.33, zOffset: 0, yawOffset: 0 },
  // a retaining wall holds the ground up: the concrete wall (1 m over its
  // origin, 2 m under) stretched from the low side's ground to just over the
  // high side's (highway retaining walls stood as 1 m stone garden walls at
  // the foot of their fill)
  retainingWall: { shapeName: BARRIER_SHAPES.concreteWall.shapeFile, segmentLength: 3.1, meshLength: 3.04, zOffset: 0, yawOffset: 0, retaining: { above: 1, below: 2 } },
  brickWall: { shapeName: BARRIER_SHAPES.brickWall.shapeFile, segmentLength: 3.5, meshLength: 3.42, zOffset: 0, yawOffset: 0 },
  // the harbour railing runs along local -Y from its origin at one end
  // (+90° turns -Y onto the run): placed from each piece's start
  railing: { shapeName: BARRIER_SHAPES.railing.shapeFile, segmentLength: 3, zOffset: 0, yawOffset: Math.PI * 0.5, fromStart: true },
  // the clipped hedge piece, 2.3 m of leaves laid every 2.1 m (overlapping:
  // no light between pieces), sunk a little into the ground; its height
  // set per hedge (scaleZ, from OSM's height)
  hedge: { shapeName: PROP_SHAPES.hedge.shapeFile, segmentLength: 2.1, meshLength: 2.1, zOffset: -0.08, yawOffset: 0, meshHeight: 1.64 },
};

const HEDGE_HEIGHT_M = 1.2;   // an untagged hedge: a clipped garden hedge

const HEDGE_SCALE_Z = [0.35, 3];

// Ground mapped as something other than pavement, and the houses whose front
// lawns are often left unmapped (beamngSidewalks.js: a town curb's unmapped
// ground paved behind it, these not).
const OPEN_LANDUSE = new Set(['grass', 'meadow', 'recreation_ground', 'village_green', 'cemetery', 'forest', 'orchard', 'farmland', 'allotments', 'greenfield', 'flowerbed', 'plant_nursery', 'religious']);

const OPEN_LEISURE = new Set(['park', 'garden', 'pitch', 'playground', 'golf_course', 'dog_park', 'nature_reserve', 'common', 'sports_centre', 'stadium', 'track', 'swimming_pool']);

const OPEN_NATURAL = new Set(['wood', 'scrub', 'grassland', 'heath', 'water', 'wetland', 'sand', 'beach', 'bare_rock']);

export function isOpenGround(t) {
  return OPEN_LANDUSE.has(t.landuse) || OPEN_LEISURE.has(t.leisure) || OPEN_NATURAL.has(t.natural) || t.waterway === 'riverbank' || t.amenity === 'grave_yard' || t.landcover === 'grass' || t.landcover === 'trees';
}

export const HOUSE_BUILDINGS = new Set(['house', 'detached', 'semidetached_house', 'bungalow', 'farm', 'cabin', 'residential']);

export const HOUSE_RING_MAX_M2 = 220;   // (beamngBuildings: a plain building this small is a house)

// Every outdoor level gets one CloudLayer (Sky-and-Weather.md). The 0.39+
// volumetric clouds read only coverage / windSpeed / windDirection /
// altitudeKm; the legacy Textures/baseColor/exposure/texture fields are kept as
// vanilla still saves them. The texture is the engine's global one
// (gameengine.zip art/skies), not another level's.
export function buildCloudObjects(biome) {
  const overcast = biome?.levelName === 'east_coast_usa';
  return [{
    __parent: 'sky_and_sun',
    name: 'clouds',
    class: 'CloudLayer',
    persistentId: generatePersistentId(),
    position: [547.21698, -452.971985, 609.744995],
    Textures: [
      { texDirection: null, texScale: 1.5, texSpeed: 0.00200000009 },
      { texDirection: [0.800000012, 0.200000003], texScale: 3, texSpeed: 0.0250000004 },
      { texDirection: [0.200000003, 0.5], texScale: 4, texSpeed: 0.0350000001 },
    ],
    baseColor: [0.996078014, 0.996078014, 0.996078014, overcast ? 0.996078014 : 0.322],
    // East Coast's own sky is heavily clouded; elsewhere West Coast USA's
    // light cirrocumulus, which leaves coverage at the engine default.
    ...(overcast ? { coverage: 1.2 } : {}),
    exposure: overcast ? 1.29999995 : 1.45,
    altitudeKm: overcast ? 3 : 1.4,
    windSpeed: overcast ? 0.2 : 0.1,
    windDirection: [1, 0],
    texture: 'art/skies/clouds/clouds_normal_displacement.png',
  }];
}

// Only a ceiling against runaway data: the engine has no object limit
// (BeamNG's own levels place 22,256 TSStatics in West Coast USA, 18,679 in
// Italy), and a suburb's garden fences and walls need ~18,000 pieces over
// 2 km: at the old 8,000 more than half were left out.

// Walls and fences along a racetrack: most of their length within RACESIDE_M of a raceway.
const RACESIDE_M = 30;

function racesideWalls(osmFeatures, barriers) {
  const out = new Set();
  const segs = [];
  for (const f of osmFeatures) {
    if (f?.tags?.highway !== 'raceway' || !(f.geometry?.length >= 2)) continue;
    for (let i = 0; i + 1 < f.geometry.length; i++) segs.push([f.geometry[i], f.geometry[i + 1]]);
  }
  if (!segs.length) return out;
  // (metres per degree near the track)
  const lat0 = segs[0][0].lat; const kx = 111320 * Math.cos((lat0 * Math.PI) / 180); const ky = 110540;
  const near = (p) => segs.some(([a, b]) => {
    const ax = (a.lng - p.lng) * kx; const ay = (a.lat - p.lat) * ky; const bx = (b.lng - p.lng) * kx; const by = (b.lat - p.lat) * ky;
    const dx = bx - ax; const dy = by - ay; const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    return fastHypot(ax + dx * t, ay + dy * t) < RACESIDE_M;
  });
  for (const f of barriers) {
    if (!['wall', 'retaining_wall', 'fence'].includes(f?.tags?.barrier) || !(f.geometry?.length >= 2)) continue;
    const pts = f.geometry;
    if (pts.filter(near).length >= pts.length * 0.6) out.add(f);
  }
  return out;
}

/**
 * Resolve OSM barrier tags to one of the native BeamNG barrier asset presets.
 */
export function resolveNativeBarrierAsset(tags = {}, biome = null) {
  const barrierType = String(tags.barrier ?? '').trim().toLowerCase();
  const material = String(tags.material ?? '').trim().toLowerCase();
  const levelName = String(biome?.levelName ?? '').toLowerCase();

  if (!barrierType) return null;

  // A kerb is the edge of a pavement or a traffic island, a hand high: no barrier object stands on it. It fell
  // through to the guard rail at the end of this list, and every mapped island got a rail round it (a tester's
  // islands, 2026-11-13). Raised kerbs of their own are not built yet: refs/output/backlog.md.
  if (barrierType === 'kerb' || barrierType === 'curb') return null;

  if (barrierType === 'hedge') {
    const height = Number.parseFloat(tags.height);
    const h = Number.isFinite(height) && height > 0 ? height : HEDGE_HEIGHT_M;
    const hedge = NATIVE_BARRIER_ASSETS.hedge;
    return { ...hedge, scaleZ: Math.max(HEDGE_SCALE_Z[0], Math.min(HEDGE_SCALE_Z[1], h / hedge.meshHeight)) };
  }

  if (barrierType === 'guard_rail' || barrierType === 'guardrail') {
    return NATIVE_BARRIER_ASSETS.guardrail;
  }

  // railings and chains: no post-and-chain mesh ships, a harbour railing is
  // the nearest (St. Augustine's seawall chains had been white picket fences)
  if (barrierType === 'handrail' || barrierType === 'railing' || barrierType === 'chain') {
    return NATIVE_BARRIER_ASSETS.railing;
  }

  // walls as walls, by what they are made of (stone unless OSM says otherwise)
  if (barrierType === 'wall' || barrierType === 'city_wall' || barrierType === 'retaining_wall') {
    const wallKind = String(tags.wall ?? '').trim().toLowerCase();
    const height = Number.parseFloat(tags.height);
    if (wallKind === 'dry_stone' || wallKind === 'gabion') return NATIVE_BARRIER_ASSETS.dryStoneWall;
    // (a concrete retaining wall holds the ground like any other: it was a 1 m free-standing wall at its foot)
    if (barrierType === 'retaining_wall' && (material === 'concrete' || material === 'reinforced_concrete')) return NATIVE_BARRIER_ASSETS.retainingWall;
    if (material === 'concrete' || material === 'reinforced_concrete' || wallKind === 'noise_barrier' || wallKind === 'jersey_barrier') {
      return NATIVE_BARRIER_ASSETS.concreteWall;
    }
    if (material === 'brick' && Number.isFinite(height) && height >= 2) return NATIVE_BARRIER_ASSETS.brickWall;
    // (beside a racetrack, unmapped material: a concrete circuit wall, not a garden's stone)
    if (tags['mapng:trackside'] === 'yes' && !material) return NATIVE_BARRIER_ASSETS.concreteWall;
    // (retaining walls are concrete unless mapped as stone or brick)
    if (barrierType === 'retaining_wall' && !['stone', 'brick', 'sandstone', 'limestone', 'granite'].includes(material)) {
      return NATIVE_BARRIER_ASSETS.retainingWall;
    }
    return NATIVE_BARRIER_ASSETS.stoneWall;
  }

  if (
    barrierType === 'jersey_barrier'
    || barrierType === 'concrete_barrier'
  ) {
    return NATIVE_BARRIER_ASSETS.concrete;
  }

  // (a line of concrete blocks across or along a road is concrete, not a garden fence)
  if (barrierType === 'block') return NATIVE_BARRIER_ASSETS.concrete;
  // (a wire-rope safety barrier runs along a road as a guard rail does)
  if (barrierType === 'cable_barrier') return NATIVE_BARRIER_ASSETS.guardrail;

  if (
    barrierType === 'fence'
    || barrierType === 'wire_fence'
    || barrierType === 'gate'
  ) {
    // What OSM says about the fence first; untagged fences take the region's
    // default (wooden in temperate places, chain-link elsewhere).
    const fenceType = String(tags.fence_type ?? '').trim().toLowerCase();
    // (a fence of concrete, stone or brick is built as that wall: barrier=fence + material=concrete stood as chain
    // link (a user's report, 2026-11-20))
    if (material === 'concrete' || material === 'reinforced_concrete' || fenceType === 'concrete') return NATIVE_BARRIER_ASSETS.concreteWall;
    // (brick as the walls do: the brick model only from 2 m up, lower ones the stone wall)
    const fenceH = Number.parseFloat(tags.height);
    if (material === 'brick' || fenceType === 'brick') return Number.isFinite(fenceH) && fenceH >= 2 ? NATIVE_BARRIER_ASSETS.brickWall : NATIVE_BARRIER_ASSETS.stoneWall;
    if (['stone', 'sandstone', 'limestone', 'granite'].includes(material) || fenceType === 'stone') return NATIVE_BARRIER_ASSETS.stoneWall;
    if (['wood', 'picket', 'board', 'split_rail', 'paling'].includes(fenceType) || material === 'wood') {
      return NATIVE_BARRIER_ASSETS.fence;
    }
    if (['chain_link', 'metal', 'wire', 'mesh'].includes(fenceType) || ['metal', 'steel', 'wire'].includes(material)) {
      return NATIVE_BARRIER_ASSETS.chainLinkFence;
    }
    // (beside a racetrack: chain link, no garden's picket)
    if (tags['mapng:trackside'] === 'yes') return NATIVE_BARRIER_ASSETS.chainLinkFence;
    if (levelName && levelName !== 'east_coast_usa') {
      return NATIVE_BARRIER_ASSETS.chainLinkFence;
    }
    return NATIVE_BARRIER_ASSETS.fence;
  }

  if (barrierType === 'chain_link' || material === 'chain_link') {
    return NATIVE_BARRIER_ASSETS.chainLinkFence;
  }

  // A kind this list does not name is not built. It used to get a guard rail: a ditch, a log, a row of
  // planters, a line of bollards and every barrier=yes (159,000 ways worldwide) stood in the level as
  // a steel rail (found while drawing up the tag library, 2026-11-15). Nothing is better than the wrong thing.
  return null;
}

/**
 * Convert OSM barrier features into BeamNG TSStatic barrier objects.
 *
 * Includes repeated segment placement and optional post/endcap meshes where
 * the selected barrier asset defines them.
 */
const BARRIER_CORNER_RAD = (20 * Math.PI) / 180;   // a turn this sharp in a barrier's line: a panel joint on it

const BARRIER_HALF_THICK_M = 0.3;     // a wall's half thickness, for meeting at corners

const BARRIER_CORNER_EXT_MAX_M = 0.6;

const BARRIER_CURVE_SHARE = 0.25;   // on a curve, panels no longer than this share of its radius

const BARRIER_CURVE_MIN_M = 1.2;

const BARRIER_FIT_MIN = 0.85;   // a panel this much shorter than its mesh is scaled down to fit

const RETAINING_TOP_M = 0.3;    // a retaining wall stands this far over the ground it holds

const RETAINING_FOOT_M = 0.5;   // ... and reaches this far under the ground at its foot

const GATE_UNDRAWN_HALF_M = { service: 2.5, track: 1.8 };

const GATE_MAP_PAD_M = 20;

const GATE_WAY_PIECE_M = 16;

const GATE_WAY_MAX_PIECES = 4096;

/** What can pass through a gate: the drawn roads, and OSM's other ways on the ground (a service road may only be painted on the terrain, a footpath not drawn at all). */
export function gateWaysOf(terrainData, carriageways, squareSize) {
  const ways = carriageways.filter((cw) => cw.highway !== 'raceway').map((cw) => ({ pts: cw.nodes, half: cw.half, highway: cw.highway }));
  const drawn = new Set(carriageways.map((cw) => cw.wayId));
  for (const f of terrainData.osmFeatures || []) {
    const h = f.type === 'road' ? f.tags?.highway : null;
    if (!h || h === 'raceway' || drawn.has(f.id) || f.tags.bridge || f.tags.tunnel || f.tags.area === 'yes' || !(f.geometry?.length >= 2)) continue;
    const half = FOOTPATH_WIDTH_M[h] ? FOOTPATH_WIDTH_M[h] / 2 : GATE_UNDRAWN_HALF_M[h] ?? 3;
    const pts = f.geometry.map((q) => geoToWorldPoint(q.lat, q.lng, terrainData, squareSize, 0).slice(0, 2));
    for (const run of runsOnMap(pts, (terrainData.width * squareSize) / 2 + GATE_MAP_PAD_M, (terrainData.height * squareSize) / 2 + GATE_MAP_PAD_M)) ways.push({ pts: run, half, highway: h });
  }
  return ways;
}

// a way's stretches on the map, in short pieces (OSM's ways run on past its
// edge: one long segment's bounding box filled a clearance grid until it overflowed)
function runsOnMap(pts, maxX, maxY) {
  const runs = []; let run = [];
  const add = (q) => {
    if (Math.abs(q[0]) <= maxX && Math.abs(q[1]) <= maxY) { run.push(q); return; }
    if (run.length >= 2) runs.push(run);
    run = [];
  };
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]; const b = pts[i + 1];
    const n = Math.min(GATE_WAY_MAX_PIECES, Math.max(1, Math.ceil(fastHypot(b[0] - a[0], b[1] - a[1]) / GATE_WAY_PIECE_M)));
    for (let k = 0; k < n; k++) add([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  if (pts.length) add(pts[pts.length - 1]);
  if (run.length >= 2) runs.push(run);
  return runs;
}

// the steepest a gate's leaf leans to reach the ground at its free end
const GATE_MAX_PITCH = 0.3;

/** A gate's leaves (services/gates.js) as TSStatics standing on the terrain. */
function gateObjects(gates, ground, free, startIndex = 0) {
  const objects = [];
  gates.forEach((gate, i) => {
    for (const [k, leaf] of gateLeaves(gate, free, { prefer: gate.prefer ?? 1 }).entries()) {
      const g = ground(leaf.x, leaf.y); const tip = ground(leaf.tip[0], leaf.tip[1]);
      if (!Number.isFinite(g)) continue;
      const run = fastHypot(leaf.tip[0] - leaf.x, leaf.tip[1] - leaf.y);
      // (leaves hinged at their origin rise to the tip; a sliding gate's mesh runs the other way)
      const rise = run > 0.1 && Number.isFinite(tip) ? Math.atan2(tip - g, run) : 0;
      const pitch = leaf.level ? 0 : Math.max(-GATE_MAX_PITCH, Math.min(GATE_MAX_PITCH, rise));
      objects.push({
        __parent: 'Barriers',
        class: 'TSStatic',
        name: `gate_${startIndex + i}_${k}`,
        persistentId: generatePersistentId(),
        position: [roundTo(leaf.x, 3), roundTo(leaf.y, 3), roundTo(g + leaf.z, 3)],
        rotationMatrix: rotationMatrixFromYawPitch(leaf.yaw, pitch),
        ...(leaf.scale !== 1 ? { scale: [roundTo(leaf.scale, 3), 1, 1] } : {}),
        shapeName: leaf.shapeName,
        useInstanceRenderData: true,
      });
    }
  });
  return objects;
}

export function buildNativeBarrierObjects(terrainData, squareSize, biome = null, { skipAt = () => false, skipLineAt = () => false, skipSpanAt = () => false, gateWays = [], trackGates = [], gateFree = () => true, extra = [] } = {}) {
  // (extra: barriers the exporter adds, e.g. guardrails along a road on a
  // dam; one with __zAt(x, y) stands on that surface, not the terrain)
  const features = [...(terrainData.osmFeatures?.filter((feature) => (
    feature.type === 'barrier' && Array.isArray(feature.geometry) && feature.geometry.length >= 2
  )) ?? []), ...extra];

  const objects = [];
  // the retaining walls' tops, for what is built on them
  const wallTops = [];
  Object.defineProperty(objects, 'wallTops', { value: wallTops, enumerable: false });

  /**
   * Add one TSStatic barrier instance at a geographic point with yaw.
   */
  const pushInstanceAtGeo = (pt, yaw, asset, name, zOffsetOverride) => {
    if (objects.length >= exportState.caps.barriers) return;
    const rotationYaw = yaw + (Number.isFinite(asset.yawOffset) ? asset.yawOffset : 0);
    const world = geoToWorldPoint(
      pt.lat,
      pt.lng,
      terrainData,
      squareSize,
      Number.isFinite(zOffsetOverride) ? zOffsetOverride : asset.zOffset,
    );
    // not across a drawn road, in a tunnel's cutting or under a deck (a fence
    // OSM maps along an overpass stood in the trench under it)
    if (skipAt(world[0], world[1], world[2])) return;
    objects.push({
      __parent: 'Barriers',
      class: 'TSStatic',
      name,
      persistentId: generatePersistentId(),
      position: [roundTo(world[0], 3), roundTo(world[1], 3), roundTo(world[2], 3)],
        rotationMatrix: rotationMatrixFromYaw(rotationYaw),
      shapeName: asset.shapeName,
      useInstanceRenderData: true,
    });
  };

  /**
   * Place repeated barrier panels along one OSM barrier polyline.
   */
  let acrossTrack = 0;
  const pushFeatureInstances = (feature, asset, namePrefix) => {
    // (OSM's straight edges round a curve rounded off: a fountain's ring
    // wall came out a dozen-sided polygon; real corners stay square)
    const geometry = Array.isArray(feature?.geometry) ? smoothLine(feature.geometry, {
      get: (p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0),
      lerp: (p, q, t) => ({ ...p, lat: p.lat + (q.lat - p.lat) * t, lng: p.lng + (q.lng - p.lng) * t }),
    }) : [];
    if (geometry.length < 2) return;

    const segmentStarts = [];
    const segmentLengths = [];
    const cumulative = [0];
    let totalLen = 0;

    for (let i = 0; i < geometry.length - 1; i++) {
      const a = geometry[i];
      const b = geometry[i + 1];
      const wa = geoToWorldPoint(a.lat, a.lng, terrainData, squareSize, 0);
      const wb = geoToWorldPoint(b.lat, b.lng, terrainData, squareSize, 0);
      const dx = wb[0] - wa[0];
      const dy = wb[1] - wa[1];
      const len = fastHypot(dx, dy);
      if (!Number.isFinite(len) || len < 0.01) continue;
      segmentStarts.push(i);
      segmentLengths.push(len);
      totalLen += len;
      cumulative.push(totalLen);
    }

    if (!Number.isFinite(totalLen) || totalLen < 0.5 || segmentStarts.length < 1) return;

    // (by the mesh's own length where it is known: every piece then scaled
    // to its stretch lands on the next joint; official levels lay them at
    // their length, unscaled, corners by hand)
    const nominalSpacing = Math.max(0.75, Number(asset.meshLength) || Number(asset.segmentLength) || 2);
    // Panel joints: one on every corner (a fence round a garden met itself
    // in pieces: a panel spaced along the whole line straddled the corner at
    // one side's angle), the panels evenly spaced between corners; a curve of
    // short pieces is spaced along as one stretch.
    const corners = [0];
    const cornerTurn = new Map();   // a corner's distance -> how far the line turns there
    for (let k = 1; k < segmentLengths.length; k++) {
      const pa = geometry[segmentStarts[k - 1]]; const pb = geometry[segmentStarts[k - 1] + 1];
      const qa = geometry[segmentStarts[k]]; const qb = geometry[segmentStarts[k] + 1];
      const wa = geoToWorldPoint(pa.lat, pa.lng, terrainData, squareSize, 0); const wb = geoToWorldPoint(pb.lat, pb.lng, terrainData, squareSize, 0);
      const wc = geoToWorldPoint(qa.lat, qa.lng, terrainData, squareSize, 0); const wd = geoToWorldPoint(qb.lat, qb.lng, terrainData, squareSize, 0);
      let turn = Math.abs(Math.atan2(wd[1] - wc[1], wd[0] - wc[0]) - Math.atan2(wb[1] - wa[1], wb[0] - wa[0]));
      if (turn > Math.PI) turn = 2 * Math.PI - turn;
      if (turn > BARRIER_CORNER_RAD) { corners.push(cumulative[k]); cornerTurn.set(cumulative[k], turn); }
    }
    corners.push(totalLen);
    // how much a stretch turns along its length (a ring round a fountain:
    // its 3 m panels stood as coarse chords): shorter panels on a tight curve
    const segYaw = segmentStarts.map((i) => {
      const wa = geoToWorldPoint(geometry[i].lat, geometry[i].lng, terrainData, squareSize, 0);
      const wb = geoToWorldPoint(geometry[i + 1].lat, geometry[i + 1].lng, terrainData, squareSize, 0);
      return Math.atan2(wb[1] - wa[1], wb[0] - wa[0]);
    });
    const turnBetween = (d0, d1) => {
      let turn = 0;
      for (let k = 1; k < segYaw.length; k++) {
        if (cumulative[k] <= d0 + 1e-6 || cumulative[k] >= d1 - 1e-6) continue;
        let t = Math.abs(segYaw[k] - segYaw[k - 1]);
        if (t > Math.PI) t = 2 * Math.PI - t;
        turn += t;
      }
      return turn;
    };
    const joints = [];
    for (let c = 0; c + 1 < corners.length; c++) {
      const stretch = corners[c + 1] - corners[c];
      const turn = turnBetween(corners[c], corners[c + 1]);
      const radius = turn > 0.05 ? stretch / turn : Infinity;
      const spacing = Math.max(BARRIER_CURVE_MIN_M, Math.min(nominalSpacing, radius * BARRIER_CURVE_SHARE));
      const n = Math.max(1, Math.round(stretch / spacing));
      for (let k = 0; k < n; k++) joints.push(corners[c] + (stretch * k) / n);
    }
    joints.push(totalLen);
    const panelCount = joints.length - 1;

    /**
     * Sample interpolated geo/world coordinates and tangent at path distance.
     */
    const sampleAtDistance = (distance) => {
      const d = Math.max(0, Math.min(totalLen, distance));
      let segIdx = segmentLengths.length - 1;
      for (let i = 0; i < segmentLengths.length; i++) {
        if (d <= cumulative[i + 1]) {
          segIdx = i;
          break;
        }
      }
      const baseIdx = segmentStarts[segIdx];
      const a = geometry[baseIdx];
      const b = geometry[baseIdx + 1];
      const segStartDist = cumulative[segIdx];
      const segLen = segmentLengths[segIdx];
      const t = segLen > 1e-6 ? (d - segStartDist) / segLen : 0;
      const lat = a.lat + (b.lat - a.lat) * t;
      const lng = a.lng + (b.lng - a.lng) * t;
      const world = geoToWorldPoint(lat, lng, terrainData, squareSize, 0);
      // in metres, not degrees (a degree of longitude is shorter: diagonal
      // runs were skewed by several degrees)
      const wa = geoToWorldPoint(a.lat, a.lng, terrainData, squareSize, 0);
      const wb = geoToWorldPoint(b.lat, b.lng, terrainData, squareSize, 0);
      const yaw = Math.atan2(wb[1] - wa[1], wb[0] - wa[0]);
      return {
        lat,
        lng,
        x: world[0],
        y: world[1],
        terrainZ: feature.__zAt ? feature.__zAt(world[0], world[1]) : getTerrainHeightWorld(lat, lng, terrainData),
        yaw,
      };
    };

    // the ground at every joint, smoothed along the run (a median, then a
    // mean, of each and its neighbours): on graded ground stepping by the
    // metre the panels zig-zagged by ±20°
    const jointCount = isClosedRing(geometry) ? panelCount : panelCount + 1;
    const rawJointZ = joints.map((d) => sampleAtDistance(d).terrainZ);
    const at3 = (arr, i) => [arr[Math.max(0, i - 1)], arr[i], arr[Math.min(arr.length - 1, i + 1)]];
    const median3 = rawJointZ.map((_, i) => at3(rawJointZ, i).sort((a, b) => a - b)[1]);
    const jointZ = median3.map((_, i) => (i === 0 || i === median3.length - 1 ? median3[i] : at3(median3, i).reduce((a, b) => a + b, 0) / 3));
    // a retaining wall's top follows the ground it holds (the high side), its
    // foot the low side's: per joint, the top smoothed like the ground
    let retainTop = null; let retainLow = null;
    if (asset.retaining) {
      const sides = joints.map((d) => {
        const j = sampleAtDistance(d);
        const nx = -Math.sin(j.yaw); const ny = Math.cos(j.yaw);
        const side = (sign) => Math.min(...[1.5, 2.5, 3.5].map((d) => getTerrainHeightAtWorldXY(j.x + sign * nx * d, j.y + sign * ny * d, terrainData, squareSize)));
        const a = side(1); const b = side(-1);
        return [Math.min(a, b), Math.max(Math.max(a, b) + RETAINING_TOP_M, Math.min(a, b) + asset.retaining.above)];
      });
      retainLow = sides.map(([low]) => low);
      const rawTop = sides.map(([, top]) => top);
      const m3 = rawTop.map((_, i) => at3(rawTop, i).sort((a, b) => a - b)[1]);
      retainTop = m3.map((_, i) => (i === 0 || i === m3.length - 1 ? m3[i] : at3(m3, i).reduce((a, b) => a + b, 0) / 3));
    }

    for (let i = 0; i < panelCount; i++) {
      if (objects.length >= exportState.caps.barriers) return;
      const panelSpacing = joints[i + 1] - joints[i];
      // each piece stretched or shrunk to reach the next joint (a mesh of
      // known length; others only shortened on a short stretch, not sticking
      // out past both corners). Its mesh runs along local X, or Y at +90°.
      // a wall's pieces carried on past a corner by half its thickness's
      // share of the turn: their outer faces meet (square ends left a notch
      // on the outside of every bend round a fountain's ring)
      const centred = asset.meshLength && !asset.fromStart && !asset.fromEnd;
      const ext = (dist) => (centred && cornerTurn.has(dist) ? Math.min(BARRIER_CORNER_EXT_MAX_M, (asset.halfThick ?? BARRIER_HALF_THICK_M) * Math.tan(cornerTurn.get(dist) / 2)) : 0);
      const e0 = ext(joints[i]); const e1 = ext(joints[i + 1]);
      // a centred piece lies on the chord between its joints, end to end with
      // the next (placed at the line's halfway point, turned to the segment
      // there, pieces over a curve stood in and out of line like teeth)
      const j0 = sampleAtDistance(joints[i]); const j1 = sampleAtDistance(joints[i + 1]);
      const chord = fastHypot(j1.x - j0.x, j1.y - j0.y);
      const chordYaw = Math.atan2(j1.y - j0.y, j1.x - j0.x);
      const useChord = centred && chord > 0.2;
      const along = ((useChord ? chord : panelSpacing) + e0 + e1) / nominalSpacing;
      const fit = asset.meshLength ? Math.abs(along - 1) > 0.005 : along < BARRIER_FIT_MIN;
      const alongY = Math.abs(Math.abs(Number(asset.yawOffset) || 0) - Math.PI / 2) < 0.01;
      const mid = sampleAtDistance((joints[i] + joints[i + 1]) / 2);
      const centerSample = useChord ? { ...mid, x: (j0.x + j1.x) / 2, y: (j0.y + j1.y) / 2, yaw: chordYaw } : mid;
      // tilted along the run to the (smoothed) ground between its ends (a
      // retaining wall: to its top)
      const rise = retainTop ? retainTop[i + 1] - retainTop[i] : jointZ[i + 1] - jointZ[i];
      const pitch = Math.max(-BARRIER_MAX_PITCH, Math.min(BARRIER_MAX_PITCH, Math.atan2(rise, panelSpacing)));
      const panelTerrainZ = (jointZ[i] + jointZ[i + 1]) / 2;
      if (skipLineAt(centerSample.x, centerSample.y, panelTerrainZ, centerSample.yaw)) continue;
      // (a mesh with its origin at one end goes at the piece's start)
      const at = asset.fromStart ? { ...sampleAtDistance(joints[i]), z: jointZ[i] }
        : asset.fromEnd ? { ...sampleAtDistance(joints[i + 1]), z: jointZ[i + 1] }
          : { ...centerSample, z: panelTerrainZ, x: centerSample.x + Math.cos(centerSample.yaw) * (e1 - e0) / 2, y: centerSample.y + Math.sin(centerSample.yaw) * (e1 - e0) / 2 };
      // not on a drawn road or under a deck (OSM's line, or the road's width,
      // put walls and fences across lanes where they meet)
      if (skipAt(at.x, at.y, at.z)) continue;
      // (nor reaching across a drawn track, joint to joint)
      if (skipSpanAt(j0.x, j0.y, j1.x, j1.y)) { acrossTrack++; continue; }
      let scaleZ = asset.scaleZ ?? 1;
      if (retainTop) {
        // base under the low side's ground (the tilt lowers one end's foot
        // by half the rise), top on the line through the joints' tops
        const { above, below } = asset.retaining;
        const top = (retainTop[i] + retainTop[i + 1]) / 2;
        wallTops.push({ x: at.x, y: at.y, z: top });
        const foot = Math.min(retainLow[i], retainLow[i + 1]) - RETAINING_FOOT_M - Math.abs(rise) / 2;
        scaleZ = Math.max(1, (top - foot) / (above + below));
        at.z = top - above * scaleZ;
      }
      objects.push({
        __parent: 'Barriers',
        class: 'TSStatic',
        name: `${namePrefix}_${i + 1}`,
        persistentId: generatePersistentId(),
        position: [
          roundTo(at.x, 3),
          roundTo(at.y, 3),
          roundTo(at.z + (Number.isFinite(asset.zOffset) ? asset.zOffset : 0), 3),
        ],
        rotationMatrix: rotationMatrixFromYawPitch(centerSample.yaw, pitch, Number.isFinite(asset.yawOffset) ? asset.yawOffset : 0),
        ...(scaleZ !== 1 || fit ? { scale: alongY ? [1, roundTo(fit ? along : 1, 3), roundTo(scaleZ, 3)] : [roundTo(fit ? along : 1, 3), 1, roundTo(scaleZ, 3)] } : {}),
        shapeName: asset.shapeName,
        useInstanceRenderData: true,
      });
    }

    if (asset.postShapeName) {
      for (let i = 0; i < jointCount; i++) {
        if (objects.length >= exportState.caps.barriers) return;
        const sample = { ...sampleAtDistance(joints[i]), terrainZ: jointZ[i] };
        // (as its rails: a post on a drawn road stood alone in the lane)
        if (skipLineAt(sample.x, sample.y, sample.terrainZ, sample.yaw) || skipAt(sample.x, sample.y, sample.terrainZ)) continue;
        const rotationYaw = sample.yaw + (Number.isFinite(asset.yawOffset) ? asset.yawOffset : 0);
        objects.push({
          __parent: 'Barriers',
          class: 'TSStatic',
          name: `${namePrefix}_post_${i + 1}`,
          persistentId: generatePersistentId(),
          position: [
            roundTo(sample.x, 3),
            roundTo(sample.y, 3),
            roundTo(sample.terrainZ + (Number.isFinite(asset.postZOffset) ? asset.postZOffset : asset.zOffset), 3),
          ],
          rotationMatrix: rotationMatrixFromYaw(rotationYaw),
          shapeName: asset.postShapeName,
          useInstanceRenderData: true,
        });
      }
    }
  };

  /**
   * Place optional guardrail endcap meshes at both barrier endpoints.
   */
  const pushGuardrailEndcaps = (feature, asset, featureIndex) => {
    if (!asset.endShapeName || !Array.isArray(feature.geometry) || feature.geometry.length < 2) return;
    const startPt = feature.geometry[0];
    const nextPt = feature.geometry[1];
    const endPt = feature.geometry[feature.geometry.length - 1];
    const prevPt = feature.geometry[feature.geometry.length - 2];

    const yawFrom = (p, q) => {
      const wp = geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0);
      const wq = geoToWorldPoint(q.lat, q.lng, terrainData, squareSize, 0);
      return Math.atan2(wq[1] - wp[1], wq[0] - wp[0]);
    };
    const startYaw = yawFrom(startPt, nextPt);
    const endYaw = yawFrom(prevPt, endPt);
    const rotationStartYaw = startYaw + (Number.isFinite(asset.yawOffset) ? asset.yawOffset : 0);
    const rotationEndYaw = endYaw + (Number.isFinite(asset.yawOffset) ? asset.yawOffset : 0);

    if (objects.length < exportState.caps.barriers) {
      const worldStart = geoToWorldPoint(
        startPt.lat,
        startPt.lng,
        terrainData,
        squareSize,
        Number.isFinite(asset.endZOffset) ? asset.endZOffset : asset.zOffset,
      );
      if (!skipLineAt(worldStart[0], worldStart[1], worldStart[2], startYaw)) objects.push({
        __parent: 'Barriers',
        class: 'TSStatic',
        name: `barrier_${featureIndex}_end_start`,
        persistentId: generatePersistentId(),
        position: [roundTo(worldStart[0], 3), roundTo(worldStart[1], 3), roundTo(worldStart[2], 3)],
        rotationMatrix: rotationMatrixFromYaw(rotationStartYaw),
        shapeName: asset.endShapeName,
        useInstanceRenderData: true,
      });
    }

    if (objects.length < exportState.caps.barriers) {
      const worldEnd = geoToWorldPoint(
        endPt.lat,
        endPt.lng,
        terrainData,
        squareSize,
        Number.isFinite(asset.endZOffset) ? asset.endZOffset : asset.zOffset,
      );
      if (!skipLineAt(worldEnd[0], worldEnd[1], worldEnd[2], endYaw)) objects.push({
        __parent: 'Barriers',
        class: 'TSStatic',
        name: `barrier_${featureIndex}_end_finish`,
        persistentId: generatePersistentId(),
        position: [roundTo(worldEnd[0], 3), roundTo(worldEnd[1], 3), roundTo(worldEnd[2], 3)],
        rotationMatrix: rotationMatrixFromYaw(rotationEndYaw),
        shapeName: asset.endShapeName,
        useInstanceRenderData: true,
      });
    }
  };

  const trackside = racesideWalls(terrainData.osmFeatures || [], features);
  const assets = features.map((f) => resolveNativeBarrierAsset(trackside.has(f) ? { ...f.tags, 'mapng:trackside': 'yes' } : (f.tags || {}), biome));
  // gates and the openings they stand in (services/gates.js)
  const toXY = (q) => { const w = geoToWorldPoint(q.lat, q.lng, terrainData, squareSize, 0); return [w[0], w[1]]; };
  const barrierLines = features.map((f, i) => ({ pts: f.geometry.map(toXY), tags: f.tags || {}, chainLink: assets[i] === NATIVE_BARRIER_ASSETS.chainLinkFence }));
  const gateNodes = (terrainData.osmFeatures || [])
    .filter((f) => f.type === 'street_furniture' && f.geometry?.length === 1 && isGateBarrier(f.tags))
    .map((f) => { const [x, y] = toXY(f.geometry[0]); return { x, y, tags: f.tags }; });
  const gatePlan = planGates({ barriers: barrierLines, ways: gateWays, nodes: gateNodes });
  const lerpGeo = (a, b, u) => ({ ...a, lat: a.lat + (b.lat - a.lat) * u, lng: a.lng + (b.lng - a.lng) * u });

  for (let featureIndex = 0; featureIndex < features.length; featureIndex++) {
    if (objects.length >= exportState.caps.barriers) break;
    const asset = assets[featureIndex];
    if (!asset || gatePlan.lines.has(featureIndex)) continue;
    const pieces = splitAtCuts(features[featureIndex].geometry, barrierLines[featureIndex].pts, gatePlan.cuts[featureIndex], lerpGeo);
    pieces.forEach((geometry, piece) => {
      const feature = pieces.length > 1 ? { ...features[featureIndex], geometry } : features[featureIndex];
      pushFeatureInstances(feature, asset, `barrier_${featureIndex}${piece ? `_${piece}` : ''}`);
      if (asset.endShapeName && objects.length < exportState.caps.barriers) pushGuardrailEndcaps(feature, asset, featureIndex);
    });
  }

  const ground = terrainGroundAt(terrainData, squareSize);
  const gates = [...gatePlan.gates, ...trackGates];
  appendAll(objects, gateObjects(gates, ground, gateFree));
  Object.defineProperty(objects, 'acrossTrack', { value: acrossTrack, enumerable: false });
  Object.defineProperty(objects, 'gateStats', {
    value: Object.entries(gates.reduce((c, g) => { c[g.style] = (c[g.style] || 0) + 1; return c; }, {})),
    enumerable: false,
  });
  return objects;
}

/**
 * Clone barrier TSStatic objects for folder-level JSON items output.
 */
export function buildBarrierFolderItems(barrierObjects) {
  if (!Array.isArray(barrierObjects) || barrierObjects.length === 0) return [];
  return barrierObjects.map((obj, index) => ({
    ...obj,
    __parent: 'barriers',
    name: String(obj?.name || `barrier_${index + 1}`),
    isRenderEnabled: false,
  }));
}
