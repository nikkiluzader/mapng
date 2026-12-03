// Street furniture for the level: sign materials, traffic signals, street lamps and their lights, sports
// floodlights, mapped street props, lamps on bridge decks, and fuel stations with their pumps.
// Moved out of exportBeamNGLevel.js unchanged.
import { geoToWorldPoint } from './terrainLookup.js';
import { tagModel, tagObjectFor, standTagObject, part } from './tagModels.js';
import { benchFacing, boxed } from './benchFacing.js';
import {
  stationCanopies, islandsUnder, islandOrigin, islandBays, islandBesideRoad, inRing as inFuelRing,
} from './fuelStations.js';
import { generateRoadLamps } from './streetLamps.js';
import { POLE_LAMP_REACH_M, POLE_TYPES } from './streetProps.js';
import { deckHeightAt } from './beamngBridges.js';
import { PROP_SHAPES, STREET_LIGHT_SHAPES, SIGNAL_MAST, PED_SIGNAL_HEAD } from './beamngPropLibrary.js';
import { SIGNAL_HEAD_SHAPE, SIGNAL_POLE_SHAPE } from './beamngSignals.js';
import { railHalfWidth, railKindOf } from './railways.js';
import { POLE_SHAPE, POLE_SHAPE_HEIGHT_M, beamRotation } from './sportsLights.js';
import { buildUrbanRoadClassifier, estimateRoadCrossSection, isOneWayRoad } from './roadWidth.js';
import { getStreetFurnitureProfile } from './beamngBiomeCatalog.js';
import { fastHypot } from './fastMath.js';
import {
  roundTo, getTerrainHeightAtWorldXY, generatePersistentId, rotationMatrixFromYaw,
} from './beamngExportBase.js';
import { exportState } from './beamngExportState.js';


// Material definitions used by the signs_usa meshes. Linking only the .dae gets
// the geometry but leaves the sign faces bare metal because the `signs_usa`
// material (the painted texture atlas) and the `eca_bld_metalbeams` pole
// material are never provided.
//
// Texture maps point at the SHARED /assets/ folder directly (BeamNG 0.37+).
// In the game the level-scoped paths (levels/east_coast_usa/.../*.dds) are now
// just *.dds.link redirects into /assets/, so referencing the level path only
// works if that redirect file is also present. The /assets/ paths are global,
// install-guaranteed, and independent of which base level is installed, so we
// reference them directly. See ASSET_TEXTURE_PATHS / docs assets-folder note.
export function getSignRuntimeMaterialDefs() {
  return {
    signs_usa: {
      name: 'signs_usa',
      mapTo: 'signs_usa',
      class: 'Material',
      Stages: [
        {
          colorMap: '/assets/materials/signage/signs_usa/eca_roadsigns_d.dds',
          specularMap: '/assets/materials/signage/signs_usa/eca_roadsigns_s.dds',
          pixelSpecular: true,
          roughnessFactor: 0.607767701,
          useAnisotropic: true,
          vertColor: true,
        },
        {}, {}, {},
      ],
      alphaRef: 64,
      alphaTest: true,
      annotation: 'TRAFFIC_SIGNS',
      groundType: 'METAL',
      materialTag0: 'beamng',
      materialTag1: 'vehicle',
      translucentBlendOp: 'None',
    },
    eca_bld_metalbeams: {
      name: 'eca_bld_metalbeams',
      mapTo: 'eca_bld_metalbeams',
      class: 'Material',
      Stages: [
        {
          colorMap: '/assets/materials/trim/metal/eca_bld_metalbeams/eca_bld_metalbeams_d.dds',
          normalMap: '/assets/materials/trim/metal/eca_bld_metalbeams/eca_bld_metalbeams_n.dds',
          specularMap: '/assets/materials/trim/metal/eca_bld_metalbeams/eca_bld_metalbeams_s.dds',
          detailMap: '/assets/materials/trim/metal/eca_bld_metalbeams/detail_grunge_01_low_desat.dds',
          detailScale: [0.2, 0.2],
          useAnisotropic: true,
        },
        {}, {}, {},
      ],
      annotation: 'TRAFFIC_SIGNS',
      groundType: 'METAL',
      materialTag0: 'beamng',
      materialTag1: 'building',
      translucentBlendOp: 'None',
    },
  };
}

/**
 * Project a world-space point onto the nearest road polyline and return the
 * closest point, the road tangent there, and the perpendicular distance.
 *
 * roads: [{ pts: [[x,y], …], halfWidth }]. Returns null if no road is near.
 */
// (roads' segments in a grid, made once per roads array: only those within
// maxSearch are measured, in road order, so ties resolve as a full scan did;
// every sign and prop measured against every road in the map before)
const NEAREST_ROAD_CELL_M = 32;

const nearestRoadIndexes = new WeakMap();

function nearestRoadIndex(roads) {
  let index = nearestRoadIndexes.get(roads);
  if (index) return index;
  const cells = new Map();
  roads.forEach((road, r) => {
    const pts = road.pts || [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i]; const b = pts[i + 1];
      for (let gx = Math.floor(Math.min(a[0], b[0]) / NEAREST_ROAD_CELL_M); gx <= Math.floor(Math.max(a[0], b[0]) / NEAREST_ROAD_CELL_M); gx++) {
        for (let gy = Math.floor(Math.min(a[1], b[1]) / NEAREST_ROAD_CELL_M); gy <= Math.floor(Math.max(a[1], b[1]) / NEAREST_ROAD_CELL_M); gy++) {
          const k = gx * 1048576 + gy;
          if (!cells.has(k)) cells.set(k, []);
          cells.get(k).push(r * 1048576 + i);
        }
      }
    }
  });
  index = { cells };
  nearestRoadIndexes.set(roads, index);
  return index;
}

function findNearestRoad(px, py, roads, maxSearch) {
  // (a road or two: measured directly; many, with a finite reach: by the grid)
  if (roads.length > 8 && Number.isFinite(maxSearch)) {
    const { cells } = nearestRoadIndex(roads);
    const found = new Set();
    for (let gx = Math.floor((px - maxSearch) / NEAREST_ROAD_CELL_M); gx <= Math.floor((px + maxSearch) / NEAREST_ROAD_CELL_M); gx++) {
      for (let gy = Math.floor((py - maxSearch) / NEAREST_ROAD_CELL_M); gy <= Math.floor((py + maxSearch) / NEAREST_ROAD_CELL_M); gy++) {
        for (const id of cells.get(gx * 1048576 + gy) || []) found.add(id);
      }
    }
    let best = null;
    for (const id of [...found].sort((a, b) => a - b)) {
      const road = roads[Math.floor(id / 1048576)]; const i = id % 1048576; const pts = road.pts;
      const ax = pts[i][0], ay = pts[i][1];
      const bx = pts[i + 1][0], by = pts[i + 1][1];
      const dx = bx - ax, dy = by - ay;
      const segLen2 = dx * dx + dy * dy;
      if (segLen2 < 1e-9) continue;
      let t = ((px - ax) * dx + (py - ay) * dy) / segLen2;
      t = Math.max(0, Math.min(1, t));
      const cx = ax + t * dx, cy = ay + t * dy;
      const dist = fastHypot(px - cx, py - cy);
      if (!best || dist < best.dist) {
        const len = Math.sqrt(segLen2);
        best = { dist, cx, cy, tx: dx / len, ty: dy / len, halfWidth: road.halfWidth, highway: road.highway };
      }
    }
    if (!best || best.dist > maxSearch) return null;
    return best;
  }
  let best = null;
  for (const road of roads) {
    const pts = road.pts;
    for (let i = 0; i + 1 < pts.length; i++) {
      const ax = pts[i][0], ay = pts[i][1];
      const bx = pts[i + 1][0], by = pts[i + 1][1];
      const dx = bx - ax, dy = by - ay;
      const segLen2 = dx * dx + dy * dy;
      if (segLen2 < 1e-9) continue;
      let t = ((px - ax) * dx + (py - ay) * dy) / segLen2;
      t = Math.max(0, Math.min(1, t));
      const cx = ax + t * dx, cy = ay + t * dy;
      const dist = fastHypot(px - cx, py - cy);
      if (!best || dist < best.dist) {
        const len = Math.sqrt(segLen2);
        best = { dist, cx, cy, tx: dx / len, ty: dy / len, halfWidth: road.halfWidth, highway: road.highway };
      }
    }
  }
  if (!best || best.dist > maxSearch) return null;
  return best;
}

/**
 * Convert OSM stop/give_way point nodes into native BeamNG sign TSStatic
 * objects, replacing the procedural sign boxes that used to be baked into the
 * OSM objects DAE. Returned objects use `__parent: 'signs'` and are run through
 * the link registry by the caller.
 *
 * OSM tends to place sign nodes on the road centerline, which would leave signs
 * standing in the middle of the road. We offset each sign perpendicular to the
 * nearest road, out past its edge onto the shoulder, on the side that faces
 * approaching traffic (right side for right-hand-drive), and yaw the sign to
 * face back down the road toward oncoming vehicles.
 */
// Pre-project drivable roads to world-space polylines once for offset lookup
// (shared by sign and street-furniture placement).
function projectDrivableRoads(terrainData, squareSize) {
  const roads = [];
  const isUrbanRoad = buildUrbanRoadClassifier(terrainData.osmFeatures ?? []);
  for (const feature of terrainData.osmFeatures ?? []) {
    if (feature.type !== 'road' || !Array.isArray(feature.geometry) || feature.geometry.length < 2) continue;
    const highway = feature.tags?.highway;
    if (!highway || ['footway', 'path', 'pedestrian', 'steps', 'cycleway', 'bridleway', 'corridor'].includes(highway)) continue;
    const isOneWay = isOneWayRoad(feature.tags || {});
    // Whole carriageway: signs and furniture stand beyond any parking lane.
    const halfWidth = estimateRoadCrossSection(feature.tags || {}, highway, isOneWay, {
      urban: isUrbanRoad(feature),
    }).carriagewayHalfWidth;
    const pts = feature.geometry
      .filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng))
      .map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0));
    if (pts.length >= 2) roads.push({ pts, halfWidth, highway });
  }
  return roads;
}

/**
 * TSStatics for the signal props built in beamngSignals.js: pole_traffic1
 * posts, signal masts (with a night light at their street light) and
 * trafficlight_overhead1 heads. Heads are dynamic and carry
 * `signalInstance`, the field core_trafficSignals uses to light them (the
 * same fields as West Coast USA's signal prefabs).
 */
export function buildTrafficSignalObjects(props = []) {
  const objects = [];
  props.forEach((prop, i) => {
    if (prop.kind === 'signal_pole') {
      objects.push({
        __parent: 'traffic_signals',
        class: 'TSStatic',
        name: `signal_pole_${i}`,
        persistentId: generatePersistentId(),
        position: prop.position,
        rotationMatrix: rotationMatrixFromYaw(prop.yaw),
        shapeName: SIGNAL_POLE_SHAPE,
        annotation: 'TRAFFIC_SIGNALS',
        useInstanceRenderData: true,
      });
    } else if (prop.kind === 'signal_mast') {
      objects.push({
        __parent: 'traffic_signals',
        class: 'TSStatic',
        name: `signal_mast_${i}`,
        persistentId: generatePersistentId(),
        position: prop.position,
        rotationMatrix: rotationMatrixFromYaw(prop.yaw),
        shapeName: SIGNAL_MAST.shapeFile,
        annotation: 'TRAFFIC_SIGNALS',
        useInstanceRenderData: true,
        ...lampLink(`signal_mast_${i}_light`),
      });
      objects.push(lampSpotLight(`signal_mast_${i}_light`, 'traffic_signals', [
        roundTo(prop.position[0] + Math.cos(prop.yaw) * SIGNAL_MAST.lightForward, 3),
        roundTo(prop.position[1] + Math.sin(prop.yaw) * SIGNAL_MAST.lightForward, 3),
        roundTo(prop.position[2] + SIGNAL_MAST.lightHeight - 0.2, 3),
      ], SIGNAL_MAST.lightHeight));
    } else if (prop.kind === 'ped_post') {
      // (a pedestrian signal's own short post)
      objects.push({
        __parent: 'traffic_signals',
        class: 'TSStatic',
        name: `ped_post_${i}`,
        persistentId: generatePersistentId(),
        position: prop.position,
        rotationMatrix: rotationMatrixFromYaw(prop.yaw),
        shapeName: SIGNAL_POLE_SHAPE,
        annotation: 'TRAFFIC_SIGNALS',
        useInstanceRenderData: true,
      });
    } else if (prop.kind === 'ped_head') {
      // (a pedestrian head, lit as a vehicle head is: linked to the signal of the traffic alongside its crosswalk, its
      // walk figure on that signal's green; none to link, it stays dark)
      objects.push({
        __parent: 'traffic_signals',
        class: 'TSStatic',
        name: `ped_head_${i}`,
        persistentId: generatePersistentId(),
        position: prop.position,
        rotationMatrix: rotationMatrixFromYaw(prop.yaw),
        shapeName: PED_SIGNAL_HEAD.shapeFile,
        annotation: 'TRAFFIC_SIGNALS',
        ...(prop.signalInstance ? { internalName: 'trafficLight', dynamic: true, signalInstance: prop.signalInstance } : {}),
        useInstanceRenderData: false,
        instanceColor: 'black',
        instanceColor1: 'black',
        instanceColor2: 'black',
        collisionType: 'None',
        decalType: 'None',
      });
    } else if (prop.kind === 'signal_head') {
      objects.push({
        __parent: 'traffic_signals',
        class: 'TSStatic',
        name: `signal_head_${i}`,
        persistentId: generatePersistentId(),
        position: prop.position,
        rotationMatrix: rotationMatrixFromYaw(prop.yaw),
        shapeName: SIGNAL_HEAD_SHAPE,
        annotation: 'TRAFFIC_SIGNALS',
        internalName: 'trafficLight',
        dynamic: true,
        useInstanceRenderData: false,
        instanceColor: 'black',
        instanceColor1: 'black',
        instanceColor2: 'black',
        collisionType: 'None',
        decalType: 'None',
        signalInstance: prop.signalInstance,
      });
    }
  });
  return objects;
}

// Street furniture caps. BeamNG QA (Wonly): 25k+ lights per level are fine
// even on Steam Deck; the constraints that matter are no shadow-casting point
// lights and no heavy overlap — hence the min-spacing dedupe below.
const LAMP_MIN_SPACING_M = 2;

const ARTERIAL_LIGHTING = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);

// a mapped lamp this far beyond the nearest carriageway's edge lights a path or square
const PATH_LAMP_MIN_M = 8;

// Vanilla wcusa street lamp light (lightemitters_vintage sodium pairing,
// 400+ instances) — with castShadows forced off per QA guidance. isEnabled
// false + nightLight "1" makes the engine run them dusk-to-dawn, no lua.
// Car park ceiling lights: on day and night (it is dark under a deck),
// neutral white, short reach, no shadows.
export const GARAGE_LIGHT_TEMPLATE = {
  class: 'PointLight',
  attenuationRatio: [0, 0, 0],
  brightness: 0.0795774609,
  castShadows: false,
  color: [1, 0.92, 0.82, 1],
  intensity: 7000,
  isEnabled: true,
  radius: 13,
  useColorTemperature: 'true',
};

// Street lights as West Coast USA's own: a SpotLight aimed straight down
// from the luminaire (a pool on the road, not a glow on every facade), and
// the lamp TSStatic naming it as its `child` with instanceColor black, so
// the environment's night lights switch the light on at dusk and light the
// lamp head's emissive in the light's colour (core/environment.lua
// addLinkedNightLights). No shadows (QA guidance: hundreds of instances).
const LAMP_SPOT_DOWN = [1, 0, 0, 0, 0, -1, 0, 1, 0];   // local Y (the beam) down

const LAMP_COLOUR = [0.95, 0.9, 0.82, 1];               // neutral LED white

const LAMP_CD_AT_12M = 3500;   // (the engine's 5000 cd washed out lamp-lined arterials)

const WALL_LAMP_HEIGHT_M = 5;     // a lantern on a facade

const HUNG_LAMP_HEIGHT_M = 6.5;   // hung on a wire over the carriageway

export function lampSpotLight(name, parent, position, lightHeight = 8) {
  return {
    __parent: parent,
    class: 'SpotLight',
    name,
    persistentId: generatePersistentId(),
    position,
    rotationMatrix: LAMP_SPOT_DOWN,
    castShadows: false,
    color: LAMP_COLOUR,
    innerAngle: 25,
    outerAngle: 150,
    intensityUnit: 'cd',
    // LAMP_CD_AT_12M at a 12.5 m cobra head; lower lamps get less (ground
    // light falls with the mounting height squared), or a 7 m pole lamp
    // glares three times as bright on the road
    intensity: Math.round(Math.max(1200, LAMP_CD_AT_12M * (lightHeight / 12.5) ** 2)),
    isEnabled: false,
    nightLight: '1',
    range: roundTo(Math.max(20, lightHeight * 3.6), 2),
    useColorTemperature: 'false',
  };
}

// Floodlight poles and grandstand downlights (services/sportsLights.js): the
// game's stadium pole, its height by scale, turned to face the venue, with one
// dusk-to-dawn light aimed into it (cool LED white; no shadows, as street lamps)
const FLOOD_HEAD_YAW = Math.PI / 2;   // (the mesh's bar of heads runs along local X: side-on to the venue)

const FLOOD_COLOUR = [0.93, 0.96, 1, 1];

const STAND_LIGHT_CD = 18000;

export function sportsLightObjects(plan, groundAt) {
  const objects = []; const counts = {}; const glows = [];
  (plan?.poles || []).forEach((p, i) => {
    const g = groundAt(p.x, p.y);
    if (!Number.isFinite(g)) return;
    const name = `sports_pole_${i + 1}`; const head = g + p.h - 0.4;
    const aimZ = groundAt(p.aim[0], p.aim[1]);
    const to = [p.aim[0] - p.x, p.aim[1] - p.y, (Number.isFinite(aimZ) ? aimZ : g) - head];
    const dist = Math.hypot(...to);
    objects.push({
      __parent: 'street_furniture', class: 'TSStatic', name, persistentId: generatePersistentId(),
      shapeName: POLE_SHAPE, position: [roundTo(p.x, 3), roundTo(p.y, 3), roundTo(g + 1.2 * (p.h / POLE_SHAPE_HEIGHT_M), 3)],
      rotationMatrix: rotationMatrixFromYaw(Math.atan2(to[1], to[0]) + FLOOD_HEAD_YAW),
      scale: Array(3).fill(roundTo(p.h / POLE_SHAPE_HEIGHT_M, 3)), useInstanceRenderData: true, ...lampLink(`${name}_light`),
    });
    objects.push({
      __parent: 'street_furniture', class: 'SpotLight', name: `${name}_light`, persistentId: generatePersistentId(),
      position: [roundTo(p.x, 3), roundTo(p.y, 3), roundTo(head, 3)], rotationMatrix: beamRotation(to),
      castShadows: false, color: FLOOD_COLOUR, innerAngle: Math.round((p.beam || 120) * 0.45), outerAngle: p.beam || 120, intensityUnit: 'cd', intensity: p.cd,
      isEnabled: false, nightLight: '1', range: roundTo(Math.max(p.h * 4, dist * 3), 2), useColorTemperature: 'false',
    });
    glows.push({ x: p.x, y: p.y, z: g + p.h * (29.9 / POLE_SHAPE_HEIGHT_M), scale: Math.max(0.5, p.h / POLE_SHAPE_HEIGHT_M), yaw: Math.atan2(to[1], to[0]) + FLOOD_HEAD_YAW, i: i + 1 });
    counts[p.kind] = (counts[p.kind] || 0) + 1;
  });
  (plan?.stands || []).forEach((l, i) => {
    objects.push({ ...lampSpotLight(`stand_light_${i + 1}`, 'street_furniture', [roundTo(l.x, 3), roundTo(l.y, 3), roundTo(l.z, 3)], 6), color: FLOOD_COLOUR, intensity: STAND_LIGHT_CD });
  });
  if (plan?.stands?.length) counts.grandstand = plan.stands.length;
  return { objects, counts, glows };
}

// (a lamp TSStatic linked to its light)
const lampLink = (lightName) => ({ child: lightName, instanceColor: [0, 0, 0, 1] });


/**
 * Convert OSM street furniture nodes into native BeamNG objects:
 *   highway=street_lamp → biome lamp TSStatic + nightLight PointLight at the
 *                         luminaire (engine toggles it dusk-to-dawn)
 *   amenity=bench       → biome bench TSStatic
 *
 * Both orient toward the nearest drivable road (lamp arm over the roadway,
 * bench seat facing it); `direction`/`light:direction` tags win when present.
 * Wall/wire/ceiling-mounted lamps are skipped — their node marks a luminaire
 * with no pole, frequently in the middle of the carriageway.
 *
 * Replaces the procedural preview primitives that used to be baked into the
 * OSM objects DAE (see generateOSMObjectsDAE includeStreetFurniture: false).
 */
/**
 * Mapped street props in world space for placeStreetProps: hydrants, bins,
 * benches ([x, y]), standalone poles ([x, y, z]) and low-voltage power lines
 * ([[x, y, z]...]). High-voltage lines (power=line) stand on lattice towers, one at every
 * vertex of the line.
 */
// A lattice tower's base is 7.8 m square: a line's vertex this near a building's wall has the tower in the wall.
const TOWER_BASE_CLEAR_M = 7;

/**
 * (x, y, z) -> whether a deck runs alongside there, at about that height: within its half width and 2.5 m, between
 * its ends (not beyond one: a walk climbing to a deck's end is on its approach), its road 3 m over z to 1.5 m under it.
 */
function besideDeckAt(bridgeDecks = []) {
  const parts = bridgeDecks.flatMap((d) => d.parts || []).filter((p) => p.xy?.length > 1);
  return (x, y, z) => {
    for (const part of parts) {
      const P = part.xy; const reach = (part.half || 4) + 2.5;
      for (let i = 0; i + 1 < P.length; i++) {
        const vx = P[i + 1][0] - P[i][0]; const vy = P[i + 1][1] - P[i][1]; const L2 = vx * vx + vy * vy;
        if (L2 < 1e-6) continue;
        const u = ((x - P[i][0]) * vx + (y - P[i][1]) * vy) / L2;
        if ((i === 0 && u < 0) || (i + 2 === P.length && u > 1) || u < -0.05 || u > 1.05) continue;
        if (fastHypot(P[i][0] + vx * u - x, P[i][1] + vy * u - y) > reach) continue;
        // (a walk climbing alongside to the deck's height is still under it by a metre or two)
        const dz = deckHeightAt(part, x, y) - z;
        if (dz < 3 && dz > -1.5) return true;
      }
    }
    return false;
  };
}

/** At-grade track beds as world-space quads, one per segment: [[x, y], x4] (railways.js railHalfWidth + RAIL_BED_PAD_M). */
export const RAIL_BED_PAD_M = 0.3;

export function railBedRings(features, toWorld) {
  const rings = [];
  for (const f of features || []) {
    const t = f?.tags || {};
    if (f?.type !== 'railway' || !railKindOf(t) || t.highway || !(f.geometry?.length >= 2)) continue;
    if ((t.bridge && t.bridge !== 'no') || (t.tunnel && t.tunnel !== 'no') || t.covered === 'yes') continue;
    const half = railHalfWidth(t) + RAIL_BED_PAD_M;
    const P = f.geometry.map(toWorld);
    for (let i = 0; i + 1 < P.length; i++) {
      const [ax, ay] = P[i]; const [bx, by] = P[i + 1];
      const L = Math.hypot(bx - ax, by - ay); if (L < 1e-3) continue;
      const ux = (bx - ax) / L; const uy = (by - ay) / L; const nx = -uy * half; const ny = ux * half;
      // (a little past each end, so the quads of a bend overlap)
      const ex = ux * 0.5; const ey = uy * 0.5;
      rings.push([[ax - ex + nx, ay - ey + ny], [bx + ex + nx, by + ey + ny], [bx + ex - nx, by + ey - ny], [ax - ex - nx, ay - ey - ny]]);
    }
  }
  return rings;
}

export function collectMappedStreetProps(terrainData, squareSize) {
  const out = { hydrants: [], bins: [], benches: [], poles: [], powerLines: [] };
  const toWorld = (p) => {
    const [x, y] = geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0);
    return [x, y, getTerrainHeightAtWorldXY(x, y, terrainData, squareSize)];
  };
  // building and water outlines, by their boxes: where a line's vertex is no place for a tower
  const solids = (terrainData.osmFeatures || []).filter((f) => (f.type === 'building' || f.type === 'water') && Array.isArray(f.geometry) && f.geometry.length >= 4)
    .map((f) => {
      let s = 90; let n = -90; let w = 180; let e = -180; for (const p of f.geometry) { s = Math.min(s, p.lat); n = Math.max(n, p.lat); w = Math.min(w, p.lng); e = Math.max(e, p.lng); }
      // (a building's height as mapped, or by its storeys, else a hall's 9 m)
      const t = f.tags || {}; const h = Number.parseFloat(t.height); const levels = Number.parseFloat(t['building:levels']);
      return { g: f.geometry, s, n, w, e, on: f.type === 'water' ? 'water' : Number.isFinite(h) && h > 2 ? h : Number.isFinite(levels) && levels > 0 ? levels * 3.2 : 9 };
    });
  // (inside: on water or inside a building, no support of any kind stands there. nearWall: only within a lattice
  // tower's base of a wall, where a pole stands fine: street poles beside a house fence were caught by the tower's
  // clearance and their wires ran to a point over a roof that was not there (SPLATPLAYS, Perth, 2026-11-24))
  const onBuildingOrWater = (p, { towerClear = true } = {}) => {
    for (const r of solids) {
      if (p.lat < r.s || p.lat > r.n || p.lng < r.w || p.lng > r.e) continue;
      let inside = false;
      for (let i = 0, j = r.g.length - 1; i < r.g.length; j = i++) {
        const a = r.g[i]; const b = r.g[j];
        if ((a.lat > p.lat) !== (b.lat > p.lat) && p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) inside = !inside;
      }
      if (inside) return r.on;
    }
    // (beside a building's wall, within a tower's own base: the tower would stand in the wall. Hoover Dam's
    // powerhouse: seven mapped 3 to 4 m outside its outline stood inside it)
    if (!towerClear) return false;
    const kx = 111320 * Math.cos((p.lat * Math.PI) / 180); const ky = 110574; const m = TOWER_BASE_CLEAR_M;
    for (const r of solids) {
      if (r.on === 'water' || p.lat < r.s - m / ky || p.lat > r.n + m / ky || p.lng < r.w - m / kx || p.lng > r.e + m / kx) continue;
      for (let i = 0, j = r.g.length - 1; i < r.g.length; j = i++) {
        const ax = (r.g[i].lng - p.lng) * kx; const ay = (r.g[i].lat - p.lat) * ky; const bx = (r.g[j].lng - p.lng) * kx; const by = (r.g[j].lat - p.lat) * ky;
        const vx = bx - ax; const vy = by - ay; const u = Math.max(0, Math.min(1, -(ax * vx + ay * vy) / (vx * vx + vy * vy || 1e-9)));
        if (fastHypot(ax + vx * u, ay + vy * u) < m) return r.on;
      }
    }
    return false;
  };
  // (each line vertex's own support as mapped: power=tower, power=pole, else null. A line tagged power=line is not
  // always on towers: SPLATPLAYS's Perth lines, power=line with no voltage, run on power=pole nodes and came out as
  // lattice towers at every vertex)
  const supportAt = new Map();
  for (const f of terrainData.osmFeatures || []) {
    const pw = f?.tags?.power;
    if ((pw === 'pole' || pw === 'tower') && f.geometry?.length === 1) supportAt.set(`${f.geometry[0].lat.toFixed(7)},${f.geometry[0].lng.toFixed(7)}`, pw);
  }
  for (const f of terrainData.osmFeatures || []) {
    const tags = f.tags || {};
    if (f.type === 'power_line') {
      // (minor lines on poles, high-voltage lines on lattice towers: streetProps.js isTowerLine)
      if ((tags.power === 'minor_line' || tags.power === 'line') && Array.isArray(f.geometry) && f.geometry.length > 1) {
        // (its tags along: a line's material / height picks its poles)
        // (a vertex on water: nothing stands there. On a building, a line leaving a powerhouse or a substation hall:
        // no tower inside it, the wires run to its roof; `blocked` is 'water' or the roof's height over the ground)
        out.powerLines.push(Object.assign(f.geometry.map(toWorld), {
          tags, id: f.id,
          blocked: f.geometry.map((p) => onBuildingOrWater(p, { towerClear: false })),
          nearWall: f.geometry.map((p) => onBuildingOrWater(p)),
          supports: f.geometry.map((p) => supportAt.get(`${p.lat.toFixed(7)},${p.lng.toFixed(7)}`) || null),
        }));
      }
      continue;
    }
    if (f.type !== 'street_furniture' || f.geometry?.length !== 1) continue;
    const p = toWorld(f.geometry[0]);
    if (tags.emergency === 'fire_hydrant') out.hydrants.push(p);
    else if (tags.amenity === 'waste_basket') out.bins.push(p);
    else if (tags.amenity === 'bench') out.benches.push(p);
    // (a utility pole carries phone or power wires the map has no line for: it stands as a pole)
    else if (tags.power === 'pole' || tags.man_made === 'utility_pole') out.poles.push(Object.assign(p, { tags, id: f.id }));
    // (a tower mapped with no line through it: one stands, nothing on a building or water. A tower on a mapped line
    // is that line's vertex and stands there already)
    else if (tags.power === 'tower' && !onBuildingOrWater(f.geometry[0])) out.poles.push(Object.assign(p, { tags, id: f.id, tower: true }));
  }
  return out;
}

// a bridge's lamp on its parapet: the parapet's middle past the road's edge (beamngBridges.js
// PARAPET_W_M 0.45), on its top (PARAPET_H_M 0.9)
const DECK_LAMP_PARAPET_OFF_M = 0.22;

const DECK_LAMP_PARAPET_H_M = 0.9;

/**
 * The deck roads, each urban where a ground road at either of its ends is (a bridge over water has no
 * buildings beside it: a town's main road lit up to the river was dark across its bridge). Its own lit=*
 * still decides first (streetLamps.js isLitRoad).
 */
export function deckRoadsForLamps(carriageways, ground) {
  const decks = carriageways.filter((cw) => cw.bridge && !cw.tunnel && cw.nodes?.length >= 2);
  // urban road points, gridded (a deck's end within DECK_LAMP_JOIN_M of one: it lands in town)
  const CELL = 80; const grid = new Map();
  const put = (p) => { const k = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(p); };
  for (const cw of ground) if (cw.urban) for (const p of cw.nodes || []) put(p);
  const near = (p) => {
    const cx = Math.floor(p[0] / CELL); const cy = Math.floor(p[1] / CELL);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const q of grid.get(`${cx + dx},${cy + dy}`) || []) if (fastHypot(q[0] - p[0], q[1] - p[1]) < DECK_LAMP_JOIN_M) return true;
    return false;
  };
  // (deck road to deck road: carried along a bridge of several parts)
  const urban = new Set(decks.filter((cw) => cw.urban));
  for (const cw of urban) for (const p of cw.nodes) put(p);
  let changed = true;
  for (let round = 0; changed && round < 20; round++) {
    changed = false;
    for (const cw of decks) {
      if (urban.has(cw)) continue;
      if (near(cw.nodes[0]) || near(cw.nodes[cw.nodes.length - 1])) { urban.add(cw); changed = true; for (const p of cw.nodes) put(p); }
    }
  }
  return decks.map((cw) => (urban.has(cw) && !cw.urban ? { ...cw, urban: true } : cw));
}

const DECK_LAMP_JOIN_M = 80;   // (a bridge landing in a town: an urban road this near either end; the waterfront roads at its feet often have no buildings beside them)

/** The nearest deck road's centreline point to (x, y): { x, y, z, half } or null. */
function nearestDeckRoad(carriageways, x, y) {
  let best = null;
  for (const cw of carriageways) {
    const n = cw.nodes || [];
    for (let i = 0; i + 1 < n.length; i++) {
      const vx = n[i + 1][0] - n[i][0]; const vy = n[i + 1][1] - n[i][1]; const L2 = vx * vx + vy * vy || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - n[i][0]) * vx + (y - n[i][1]) * vy) / L2));
      const px = n[i][0] + vx * t; const py = n[i][1] + vy * t; const d = fastHypot(px - x, py - y);
      if (!best || d < best.d) best = { d, x: px, y: py, z: n[i][2] + (n[i + 1][2] - n[i][2]) * t, half: cw.half };
    }
  }
  return best;
}

// (a culvert or a piped stream is no view)
export const isUndergroundWater = (tags = {}) => ['culvert', 'yes', 'flooded'].includes(String(tags.tunnel || '')) || tags.location === 'underground' || String(tags.layer || '').startsWith('-');

export function buildStreetFurnitureObjects(terrainData, squareSize, biome, { carriageways = [], deckCarriageways = [], deckParts = [], props = null, footpaths = [], underDeck = () => false, deckAt = () => null, seaZ = -Infinity, roadLamps = true } = {}) {
  const profile = getStreetFurnitureProfile(biome);
  const benchModel = tagModel('amenity=bench', biome);
  if (!profile) return [];

  const features = terrainData.osmFeatures?.filter((feature) => (
    feature.type === 'street_furniture'
    && Array.isArray(feature.geometry)
    && feature.geometry.length === 1
  )) ?? [];
  // (nothing to place: no furniture, no streets, no poles, and no mapped objects either. A wind farm's turbines stand
  // where only service tracks run: they were never looked at)
  if (features.length === 0 && carriageways.length === 0 && !props?.poles.length && !(terrainData.osmFeatures || []).some((f) => f.type === 'tag_object')) return [];

  const roads = projectDrivableRoads(terrainData, squareSize);
  const MAX_ROAD_SEARCH_M = 30;
  // (what a bench looks at: the shores of mapped water, the paths and the streets; made when the first bench asks)
  let benchLines = null;
  const benchSurroundings = () => (benchLines ||= {
    water: (terrainData.osmFeatures || []).filter((f) => (f.type === 'water' || f.type === 'coastline') && f.geometry?.length > 1 && !isUndergroundWater(f.tags))
      .map((f) => boxed(f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0)))),
    // (every mapped way on the ground, walked or driven: a pedestrian street is no drawn footpath and no street for
    // cars, and the benches along one were turned to a road 20 m off; a square mapped as an area is no line to face)
    ways: (terrainData.osmFeatures || []).filter((f) => f.type === 'road' && f.geometry?.length > 1 && f.tags?.area !== 'yes' && !f.tags?.tunnel && !(f.tags?.bridge && f.tags.bridge !== 'no')
      && !['proposed', 'construction', 'corridor', 'elevator', 'platform'].includes(f.tags?.highway))
      .map((f) => boxed(f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0)))),
  });

  const objects = [];
  let lampCount = 0;
  let benchCount = 0;
  const lampCells = new Set();
  const LAMP_LIMIT = exportState.caps.streetLamps;
  const osmLampSpots = [];
  // Pole + dusk-to-dawn PointLight at the luminaire, arm toward `facing`.
  const addLamp = (posX, posY, facing, name, asset = profile.lamp, onZ = null) => {
    if (!asset?.shapeFile || lampCount >= LAMP_LIMIT) return;
    // (a lamp on a bridge's parapet stands at its height: onZ)
    const z = onZ ?? getTerrainHeightAtWorldXY(posX, posY, terrainData, squareSize);
    if (onZ == null && underDeck(posX, posY, z, z + (asset.lightHeight ?? 6) + 1)) return;
    objects.push({
      __parent: 'street_furniture',
      class: 'TSStatic',
      name,
      persistentId: generatePersistentId(),
      position: [roundTo(posX, 3), roundTo(posY, 3), roundTo(z, 3)],
      rotationMatrix: rotationMatrixFromYaw(facing + (asset.yawOffset ?? 0)),
      shapeName: asset.shapeFile,
      useInstanceRenderData: true,
      ...lampLink(`${name}_light`),
    });
    const forward = asset.lightForward ?? 0;
    objects.push(lampSpotLight(`${name}_light`, 'street_furniture', [
      roundTo(posX + Math.cos(facing) * forward, 3),
      roundTo(posY + Math.sin(facing) * forward, 3),
      roundTo(z + (asset.lightHeight ?? 6) - 0.2, 3),
    ], asset.lightHeight ?? 6));
    lampCount++;
  };
  // Which light a road gets: the tall cobra head on arterials, the davit
  // lamppost on town streets (the region's own lamp where it has one), the
  // lantern post where a mapped lamp stands away from any road.
  const streetLamp = profile.lamp?.shapeFile === STREET_LIGHT_SHAPES.path.shapeFile ? STREET_LIGHT_SHAPES.street : profile.lamp;
  const lampFor = (highway) => (ARTERIAL_LIGHTING.has(String(highway ?? '').replace(/_link$/, '')) ? STREET_LIGHT_SHAPES.arterial : streetLamp);
  const cellKey = (x, y) => `${Math.round(x / LAMP_MIN_SPACING_M)},${Math.round(y / LAMP_MIN_SPACING_M)}`;

  for (let i = 0; i < features.length; i++) {
    const tags = features[i].tags || {};
    const isLamp = tags.highway === 'street_lamp';
    const isBench = !isLamp && tags.amenity === 'bench';
    if (!isLamp && !isBench) continue;
    if (isLamp && lampCount >= LAMP_LIMIT) continue;
    // A lantern on a wall or hung on a wire over the street (old European
    // towns are lit almost only so: Bologna maps 743 wall and 676 wire lamps
    // to 71 on masts): no pole to place, but its light, where it hangs.
    if (isLamp && ['wall', 'wall_mounted', 'ceiling', 'wire', 'suspended'].includes(String(tags.support ?? tags.lamp_mount))) {
      if (String(tags.support) === 'ceiling') continue;   // (under arcades, galleries: not the street)
      const pt = features[i].geometry[0];
      if (!Number.isFinite(pt?.lat) || !Number.isFinite(pt?.lng)) continue;
      const [lx, ly] = geoToWorldPoint(pt.lat, pt.lng, terrainData, squareSize, 0);
      const key = cellKey(lx, ly);
      if (lampCells.has(key)) continue;
      lampCells.add(key);
      const z = getTerrainHeightAtWorldXY(lx, ly, terrainData, squareSize);
      const tagged = Number.parseFloat(tags.height);
      const h = Number.isFinite(tagged) && tagged > 2 && tagged < 15 ? tagged
        : String(tags.support) === 'wire' ? HUNG_LAMP_HEIGHT_M : WALL_LAMP_HEIGHT_M;
      if (underDeck(lx, ly, z, z + h + 1)) continue;
      objects.push(lampSpotLight(`street_lamp_${lampCount}_light`, 'street_furniture', [roundTo(lx, 3), roundTo(ly, 3), roundTo(z + h, 3)], h));
      lampCount++;
      continue;
    }
    if (isBench && benchCount >= exportState.caps.benches) continue;

    const pt = features[i].geometry[0];
    if (!Number.isFinite(pt?.lat) || !Number.isFinite(pt?.lng)) continue;
    const world = geoToWorldPoint(pt.lat, pt.lng, terrainData, squareSize, 0);
    const posX = world[0];
    const posY = world[1];
    // on a pier or footbridge it stands on the deck; in the water with no deck, nowhere
    const deckZ = deckAt(posX, posY);
    if (deckZ === null && getTerrainHeightAtWorldXY(posX, posY, terrainData, squareSize) < seaZ) continue;
    // (a marina's seating isn't worth placing by guess: none on a deck)
    if (deckZ !== null && isBench) continue;

    // (a bench: the model picked for amenity=bench in this region, services/tagModels.js)
    const asset = isLamp ? profile.lamp : benchModel;
    if (!asset?.shapeFile) continue;

    // Face the nearest road; explicit OSM direction tags override.
    let facing = null;
    const nearRoad = findNearestRoad(posX, posY, roads, MAX_ROAD_SEARCH_M);
    const dirTag = tags['light:direction'] ?? tags.direction;
    const dirDeg = Number.parseFloat(dirTag);
    if (Number.isFinite(dirDeg)) {
      // OSM: 0 = north (+Y), 90 = east (+X) → math yaw from +X axis.
      facing = ((90 - dirDeg) * Math.PI) / 180;
    } else if (nearRoad) {
      facing = Math.atan2(nearRoad.cy - posY, nearRoad.cx - posX);
    }
    // (a bench: over the water it stands by, else at the path or street beside it, benchFacing.js)
    if (isBench) { const f = benchFacing(posX, posY, tags, benchSurroundings()); if (f != null) facing = f; }
    if (facing === null) facing = 0;
    const yaw = facing + (asset.yawOffset ?? 0);

    if (isLamp) {
      const key = cellKey(posX, posY);
      if (lampCells.has(key)) continue;
      lampCells.add(key);
      osmLampSpots.push([posX, posY]);
    }

    if (isLamp) {
      const lampAsset = !nearRoad || nearRoad.dist - (nearRoad.halfWidth ?? 0) > PATH_LAMP_MIN_M ? STREET_LIGHT_SHAPES.path : lampFor(nearRoad.highway);
      addLamp(posX, posY, facing, `street_lamp_${i}`, lampAsset);
      continue;
    }
    const z = deckZ ?? getTerrainHeightAtWorldXY(posX, posY, terrainData, squareSize);
    objects.push({
      __parent: 'street_furniture',
      class: 'TSStatic',
      name: `bench_${i}`,
      persistentId: generatePersistentId(),
      position: [roundTo(posX, 3), roundTo(posY, 3), roundTo(z, 3)],
      rotationMatrix: rotationMatrixFromYaw(yaw),
      shapeName: asset.shapeFile,
      useInstanceRenderData: true,
    });
    benchCount++;
  }

  // Lamps along lit streets: OSM maps few street_lamp nodes, so lit roads
  // (lit=yes, or urban main roads without a lit tag) get poles at a steady
  // spacing (BeamNG.Earth plan B3).
  // town residential streets lit too, except in North America where the
  // utility poles carry their lamps (streetProps.js townPoles)
  const midLat = (terrainData.bounds.north + terrainData.bounds.south) / 2;
  const midLng = (terrainData.bounds.east + terrainData.bounds.west) / 2;
  const northAmerica = midLat > 24 && midLng > -170 && midLng < -50;
  // (street lamps switched off in What to build: none placed along the roads either)
  const generatedLamps = roadLamps ? generateRoadLamps(carriageways, osmLampSpots, LAMP_LIMIT - lampCount, { litStreets: !northAmerica }) : [];
  for (let i = 0; i < generatedLamps.length; i++) {
    const lamp = generatedLamps[i];
    addLamp(lamp.x, lamp.y, lamp.facing, `street_lamp_gen_${i}`, lampFor(lamp.highway));
  }
  // ... and along lit bridges (the same rule: lit=yes, or an urban main road), on the parapet's top at
  // the deck's height, the arm over the road (the ground pass keeps off decks: no lamp on the river bed)
  const deckLamps = roadLamps && deckCarriageways.length ? generateRoadLamps(deckCarriageways, osmLampSpots, LAMP_LIMIT - lampCount, { litStreets: !northAmerica }) : [];
  for (let i = 0; i < deckLamps.length; i++) {
    const lamp = deckLamps[i];
    // (the solved deck's own centreline, height and width: the carriageways' nodes are not at its height)
    const at = nearestDeckRoad(deckParts.map((q) => ({ nodes: q.xy.map((v, k) => [v[0], v[1], q.z[k]]), half: q.half })), lamp.x, lamp.y);
    if (!at) continue;
    const d = fastHypot(lamp.x - at.x, lamp.y - at.y) || 1;
    const off = at.half + DECK_LAMP_PARAPET_OFF_M;
    addLamp(at.x + ((lamp.x - at.x) / d) * off, at.y + ((lamp.y - at.y) / d) * off, lamp.facing, `bridge_lamp_${i}`, lampFor(lamp.highway), at.z + DECK_LAMP_PARAPET_H_M);
  }

  // Mapped objects with a picked model: bus stops, post boxes, picnic tables, flagpoles, recycling bins,
  // information boards (data/model-picks.json; services/tagModels.js). Each by its road, clear of the lanes.
  const tagObjectCounts = {};
  // (and for a rule with areas: true, an outline without a building tag stands as a point at its middle: a water
  // tower or a tank mapped as its outline, which the buildings leave. A tank's diameter, if not mapped, is the outline's)
  const tagFeatures = (terrainData.osmFeatures || []).flatMap((f) => {
    if (f.type === 'tag_object' && f.geometry?.length === 1) return [f];
    const g = f.geometry;
    if (f.type === 'building' || f.tags?.building || !(g?.length >= 4) || g[0].lat !== g[g.length - 1].lat || g[0].lng !== g[g.length - 1].lng) return [];
    const rule = tagObjectFor(f.tags);
    if (!rule?.areas) return [];
    const kx = 111320 * Math.cos((g[0].lat * Math.PI) / 180); const ky = 110574;
    let A = 0; let cx = 0; let cy = 0;
    for (let a = 0, b = g.length - 2; a < g.length - 1; b = a++) {
      const x0 = g[b].lng * kx; const y0 = g[b].lat * ky; const x1 = g[a].lng * kx; const y1 = g[a].lat * ky; const cr = x0 * y1 - x1 * y0;
      A += cr; cx += (x0 + x1) * cr; cy += (y0 + y1) * cr;
    }
    if (Math.abs(A) < 1e-6) return [];
    cx /= 3 * A; cy /= 3 * A; A = Math.abs(A) / 2;
    const tags = { ...f.tags };
    if (!(Number.parseFloat(tags.diameter) > 0)) tags.diameter = String(Math.round(2 * Math.sqrt(A / Math.PI) * 10) / 10);
    return [{ ...f, type: 'tag_object', geometry: [{ lat: cy / ky, lng: cx / kx }], tags }];
  });
  // The building outlines, for the objects that never stand inside one (a cell above a building's box first)
  const bldBoxes = [];
  const tagObjectSkipped = {};
  const placedTagObjects = [];
  // The footpaths' centre lines by 32 m cell, for objects kept off them: the nearest within its half width plus `pad`
  const pathCells = new Map();
  for (const fp of footpaths) {
    if (fp.crossing || fp.sidewalk) continue;
    const n = fp.nodes || [];
    for (let k = 0; k + 1 < n.length; k++) {
      const key = `${Math.floor((n[k][0] + n[k + 1][0]) / 64)},${Math.floor((n[k][1] + n[k + 1][1]) / 64)}`;
      if (!pathCells.has(key)) pathCells.set(key, []); pathCells.get(key).push([n[k], n[k + 1], fp.half || 1]);
    }
  }
  const nearestFootpath = (x, y, pad) => {
    let best = null;
    const gx = Math.floor(x / 32); const gy = Math.floor(y / 32);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const [a, b, half] of pathCells.get(`${gx + dx},${gy + dy}`) || []) {
      const vx = b[0] - a[0]; const vy = b[1] - a[1]; const L = vx * vx + vy * vy || 1e-9;
      const u = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / L));
      const cx = a[0] + vx * u; const cy = a[1] + vy * u; const d = fastHypot(x - cx, y - cy);
      if (d < half + pad && (!best || d - half < best.d - best.half)) best = { cx, cy, d, half };
    }
    return best;
  };
  const insideBuilding = (() => {
    let grid = null; const C = 64;
    return (x, y) => {
      if (!grid) {
        grid = new Map();
        for (const b of terrainData.osmFeatures || []) {
          if (b.type !== 'building' || !(b.geometry?.length > 2)) continue;
          const ring = b.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0));
          let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
          for (const [px, py] of ring) { x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py); }
          const k = bldBoxes.push(ring) - 1;
          for (let gx = Math.floor(x0 / C); gx <= Math.floor(x1 / C); gx++) for (let gy = Math.floor(y0 / C); gy <= Math.floor(y1 / C); gy++) {
            const key = `${gx},${gy}`; if (!grid.has(key)) grid.set(key, []); grid.get(key).push(k);
          }
        }
      }
      for (const k of grid.get(`${Math.floor(x / C)},${Math.floor(y / C)}`) || []) {
        const r = bldBoxes[k]; let inside = false;
        for (let a = 0, b = r.length - 1; a < r.length; b = a++) if (((r[a][1] > y) !== (r[b][1] > y)) && (x < ((r[b][0] - r[a][0]) * (y - r[a][1])) / (r[b][1] - r[a][1]) + r[a][0])) inside = !inside;
        if (inside) return true;
      }
      return false;
    };
  })();
  for (let i = 0; i < tagFeatures.length; i++) {
    const f = tagFeatures[i]; const rule = tagObjectFor(f.tags);
    if (!rule || (tagObjectCounts[rule.id] || 0) >= (rule.cap ?? 2000)) continue;
    const pt = f.geometry[0];
    if (!Number.isFinite(pt?.lat) || !Number.isFinite(pt?.lng)) continue;
    let model = tagModel(rule.pick, biome, i);
    if (!model) continue;   // (no model for this region: a board whose text is another country's)
    const world = geoToWorldPoint(pt.lat, pt.lng, terrainData, squareSize, 0);
    // (sized to the one mapped: a wind turbine by its rotor:diameter or height, else to the gap to its nearest
    // neighbour, rotors never through each other. Tehachapi's old turbines stand 35 m apart, the model's rotor is 52)
    let fitScale = 1;
    if (rule.fit) {
      const rd = Number.parseFloat(f.tags[rule.fit.key || 'rotor:diameter']); const h = Number.parseFloat(f.tags.height);
      if (rd > 0) fitScale = rd / rule.fit.rotor; else if (h > 0) fitScale = h / rule.fit.hub;
      else {
        let nd = Infinity;
        for (const g of tagFeatures) { if (g === f || tagObjectFor(g.tags) !== rule) continue; const q = g.geometry[0]; const dx = (q.lng - pt.lng) * 111320 * Math.cos((pt.lat * Math.PI) / 180); const dy = (q.lat - pt.lat) * 110574; const dd = fastHypot(dx, dy); if (dd < nd) nd = dd; }
        if (Number.isFinite(nd)) fitScale = Math.min(1, (nd * 0.9) / rule.fit.rotor);
      }
      fitScale = Math.max(rule.fit.min ?? 0.35, Math.min(1.6, fitScale));
      if (fitScale !== 1) model = { ...model, scale: (model.scale || 1) * fitScale, lift: (model.lift || 0) * fitScale, size: model.size?.map((v) => v * fitScale), box: model.box?.map((v) => v * fitScale) };
    }
    // (a mast on a roof, toilets or bike stands mapped inside a building: they are part of it, not stood in it)
    if (rule.offBuildings && insideBuilding(world[0], world[1])) { tagObjectSkipped.inBuilding = (tagObjectSkipped.inBuilding || 0) + 1; continue; }
    const stand = standTagObject(rule, world[0], world[1], findNearestRoad(world[0], world[1], roads, MAX_ROAD_SEARCH_M), f.tags, i);
    // (its footprint clear of a building's wall: a statue's pedestal mapped against a facade stood half in it. Its
    // turned outline (corners and edge middles) moved out from the wall a quarter metre at a time, as far as its own
    // size; left out where that does not clear it)
    const reach = Math.max(0.3, fastHypot(model.size?.[0] ?? 1, model.size?.[1] ?? 1) / 2);
    if (rule.offBuildings) {
      const yaw = stand.facing + model.yawOffset; const cs = Math.cos(yaw); const sn = Math.sin(yaw);
      const b = model.box || [-(model.size?.[0] ?? 1) / 2, -(model.size?.[1] ?? 1) / 2, 0, (model.size?.[0] ?? 1) / 2, (model.size?.[1] ?? 1) / 2, 1];
      const local = [[b[0], b[1]], [b[3], b[1]], [b[3], b[4]], [b[0], b[4]], [(b[0] + b[3]) / 2, b[1]], [b[3], (b[1] + b[4]) / 2], [(b[0] + b[3]) / 2, b[4]], [b[0], (b[1] + b[4]) / 2]];
      const inside = (cx, cy) => local.map(([lx, ly]) => [cx + lx * cs - ly * sn, cy + lx * sn + ly * cs]).filter(([px, py]) => insideBuilding(px, py));
      let hit = inside(stand.x, stand.y);
      if (hit.length) {
        const mx = hit.reduce((s, q) => s + q[0], 0) / hit.length; const my = hit.reduce((s, q) => s + q[1], 0) / hit.length;
        let ux = stand.x - mx; let uy = stand.y - my; const ul = fastHypot(ux, uy);
        if (ul > 1e-6) { ux /= ul; uy /= ul; }
        let moved = 0;
        while (hit.length && ul > 1e-6 && moved < reach) { moved += 0.25; hit = inside(stand.x + ux * moved, stand.y + uy * moved); }
        if (hit.length || insideBuilding(stand.x + ux * moved, stand.y + uy * moved)) { tagObjectSkipped.atWall = (tagObjectSkipped.atWall || 0) + 1; continue; }
        stand.x += ux * moved; stand.y += uy * moved;
      }
    }
    // (off a footpath's surface too: a bike stand mapped on a park path stood across it. Moved out beside the path,
    // the side it is on, its own size clear)
    const onPath = nearestFootpath(stand.x, stand.y, reach);
    if (onPath) {
      let ux = stand.x - onPath.cx; let uy = stand.y - onPath.cy; const d = fastHypot(ux, uy);
      if (d < 0.05) { const a = (i * 2.399963) % (2 * Math.PI); ux = Math.cos(a); uy = Math.sin(a); } else { ux /= d; uy /= d; }
      const nx = onPath.cx + ux * (onPath.half + reach); const ny = onPath.cy + uy * (onPath.half + reach);
      if ((rule.offBuildings && insideBuilding(nx, ny)) || nearestFootpath(nx, ny, reach * 0.5)) { tagObjectSkipped.onPath = (tagObjectSkipped.onPath || 0) + 1; continue; }
      stand.x = nx; stand.y = ny;
    }
    // (one of a kind in a place: a stop mapped twice, as the stop and as its platform, had two shelters in one another)
    const keep = rule.fit ? Math.max(reach, (rule.fit.rotor * (model.scale || 1)) / 2 * 0.9) : reach;
    if (placedTagObjects.some((o) => o.item === rule.item && fastHypot(o.x - stand.x, o.y - stand.y) < Math.max(o.reach, keep))) { tagObjectSkipped.double = (tagObjectSkipped.double || 0) + 1; continue; }
    // (on a pier or deck: left out, as benches are; in the water: nowhere; under a deck that would cut through it: no)
    if (deckAt(stand.x, stand.y) !== null) continue;
    const z = getTerrainHeightAtWorldXY(stand.x, stand.y, terrainData, squareSize);
    if (z < seaZ || underDeck(stand.x, stand.y, z, z + (model.size?.[2] ?? 3) + 0.5)) continue;
    objects.push({
      __parent: 'street_furniture',
      class: 'TSStatic',
      name: `${rule.id}_${i}`,
      persistentId: generatePersistentId(),
      position: [roundTo(stand.x, 3), roundTo(stand.y, 3), roundTo(z + (model.lift || 0), 3)],
      rotationMatrix: rotationMatrixFromYaw(stand.facing + model.yawOffset),
      ...(model.scale && model.scale !== 1 ? { scale: [model.scale, model.scale, model.scale] } : {}),
      shapeName: model.shapeFile,
      useInstanceRenderData: true,
    });
    // (built of the game's own pieces, as its own levels build it: a wind turbine's tower and the rotor that turns on
    // it. The base stands in the picked model's place; the rotor at its offset, turned and sized with it)
    if (rule.assembly) {
      const placed = objects[objects.length - 1];
      const s = model.scale || 1; const yaw = stand.facing; const cs = Math.cos(yaw); const sn = Math.sin(yaw);
      placed.shapeName = part(rule.assembly.base).shapeFile;
      placed.position[2] = roundTo(z, 3);
      placed.rotationMatrix = rotationMatrixFromYaw(yaw);
      const rotor = part(rule.assembly.spin[i % rule.assembly.spin.length]);
      const [ox, oy, oz] = rotor.offset || [0, 0, 0];
      objects.push({
        __parent: 'street_furniture', class: 'TSStatic', name: `${rule.id}_${i}_rotor`, persistentId: generatePersistentId(),
        position: [roundTo(stand.x + (ox * cs - oy * sn) * s, 3), roundTo(stand.y + (ox * sn + oy * cs) * s, 3), roundTo(z + oz * s, 3)],
        rotationMatrix: rotationMatrixFromYaw(yaw),
        ...(s !== 1 ? { scale: [s, s, s] } : {}),
        shapeName: rotor.shapeFile, playAmbient: rotor.spins ? true : false, useInstanceRenderData: true,
      });
    }
    tagObjectCounts[rule.id] = (tagObjectCounts[rule.id] || 0) + 1;
    placedTagObjects.push({ item: rule.item, x: stand.x, y: stand.y, reach: keep });
  }
  if (Object.keys(tagObjectCounts).length) console.log(`[BeamNG Export] Mapped objects from the model picks: ${Object.entries(tagObjectCounts).map(([k, v]) => `${v} ${k}`).join(', ')}`);
  if (tagObjectSkipped.inBuilding || tagObjectSkipped.atWall || tagObjectSkipped.double || tagObjectSkipped.onPath) console.log(`[BeamNG Export] Mapped objects left out: ${tagObjectSkipped.inBuilding || 0} inside a building's outline (a roof's mast, a station's toilets), ${tagObjectSkipped.atWall || 0} against a wall with no room, ${tagObjectSkipped.double || 0} mapped twice in one place, ${tagObjectSkipped.onPath || 0} on a footpath with no room beside it`);
  objects.tagObjectCounts = tagObjectCounts;

  // Benches along major town streets (streetProps.js), facing the road.
  for (let i = 0; i < (props?.benches.length ?? 0) && benchCount < exportState.caps.benches; i++) {
    const b = props.benches[i];
    if (!benchModel?.shapeFile) break;
    objects.push({
      __parent: 'street_furniture',
      class: 'TSStatic',
      name: `bench_gen_${i}`,
      persistentId: generatePersistentId(),
      position: [roundTo(b.x, 3), roundTo(b.y, 3), roundTo(b.z, 3)],
      rotationMatrix: rotationMatrixFromYaw(b.yaw + (benchModel.yawOffset ?? 0)),
      shapeName: benchModel.shapeFile,
      useInstanceRenderData: true,
    });
    benchCount++;
  }

  // Wooden utility poles (cross-arm along the pole's yaw; the wires are a
  // separate mesh), a cobra-head lamp on every other town pole: its arm
  // reaches along local -x, over the road, with a dusk-to-dawn light at its end.
  let poleLamps = 0;
  for (let i = 0; i < (props?.poles.length ?? 0); i++) {
    const p = props.poles[i];
    const type = POLE_TYPES[p.type] || POLE_TYPES.wood_wide;
    objects.push({
      __parent: 'street_furniture',
      class: 'TSStatic',
      name: `utility_pole_${i}`,
      persistentId: generatePersistentId(),
      position: [roundTo(p.x, 3), roundTo(p.y, 3), roundTo(p.z, 3)],
      rotationMatrix: rotationMatrixFromYaw(p.yaw + (type.yawOffset || 0)),
      shapeName: PROP_SHAPES[type.shape].shapeFile,
      // (cars stop at a pole: its collision mesh, said outright)
      collisionType: 'Collision Mesh',
      useInstanceRenderData: true,
    });
    if (!p.lamp || type.lampZ == null || lampCount >= LAMP_LIMIT) continue;
    const lampZ = type.lampZ;
    objects.push({
      __parent: 'street_furniture',
      class: 'TSStatic',
      name: `pole_lamp_${i}`,
      persistentId: generatePersistentId(),
      position: [roundTo(p.x, 3), roundTo(p.y, 3), roundTo(p.z + lampZ, 3)],
      rotationMatrix: rotationMatrixFromYaw(p.yaw),
      shapeName: PROP_SHAPES.poleLamp.shapeFile,
      useInstanceRenderData: true,
      ...lampLink(`pole_lamp_${i}_light`),
    });
    objects.push(lampSpotLight(`pole_lamp_${i}_light`, 'street_furniture', [
      roundTo(p.x - Math.cos(p.yaw) * POLE_LAMP_REACH_M, 3),
      roundTo(p.y - Math.sin(p.yaw) * POLE_LAMP_REACH_M, 3),
      roundTo(p.z + lampZ - 0.3, 3),
    ], lampZ));
    lampCount++;
    poleLamps++;
  }

  if (lampCount + benchCount + (props?.poles.length ?? 0) > 0) {
    console.log(`[BeamNG Export] Street furniture: ${lampCount} lamps (+lights; ${generatedLamps.length} along lit streets, ${poleLamps} on utility poles), ${benchCount} benches, ${props?.poles.length ?? 0} utility poles`);
  }
  return objects;
}

// Cap to keep pathological inputs from exploding the scene file.
const MAX_PUMPS_PER_STATION = 8;

// Real fuel_pump nodes are assigned to their nearest station within this radius.
const PUMP_ASSOC_RADIUS_M = 60;

// Search radius for snapping a station's pumps to the nearest drivable road.
const FUEL_ROAD_SEARCH_M = 45;

// Stock BeamNG meshes referenced (via .link) from the always-installed East
// Coast USA level. eca_gastation_pumps is a multi-pump island (one per station);
// eca_charging_station is a single charger unit (one per pump). Their materials
// are bundled by the caller via getFuelStationRuntimeMaterialDefs().
const FUEL_PUMP_SHAPE = '/levels/east_coast_usa/art/shapes/buildings/eca_gastation_pumps.DAE';

const EV_CHARGER_SHAPE = '/levels/east_coast_usa/art/shapes/buildings/eca_charging_station.DAE';

/**
 * Derive BeamNG energyTypes from OSM fuel:* tags. Charging stations are electric;
 * everything else defaults to a normal gasoline/diesel station with an `unknown`
 * fallback (see Fuel-Station-Setup.md §energy-types).
 */
function deriveEnergyTypes(tags = {}) {
  if (tags.amenity === 'charging_station') return ['electricEnergy'];
  const types = new Set();
  if (tags['fuel:diesel'] === 'yes' || tags['fuel:HGV_diesel'] === 'yes') types.add('diesel');
  const hasOctane = Object.keys(tags).some((k) => k.startsWith('fuel:octane_'));
  if (hasOctane || tags['fuel:gasoline'] === 'yes' || tags['fuel:e10'] === 'yes' || tags['fuel:e5'] === 'yes') {
    types.add('gasoline');
  }
  if (tags['fuel:electricity'] === 'yes') types.add('electricEnergy');
  // No specific pump tags → assume a normal dual-fuel station.
  if (!types.has('gasoline') && !types.has('diesel')) {
    types.add('gasoline');
    types.add('diesel');
  }
  types.add('unknown');
  return [...types];
}

/**
 * Turn OSM fuel/charging stations into working BeamNG fuel stations.
 *
 * Each pump becomes a BeamNGGameplayArea (the interaction volume the vehicle
 * overlaps to refuel) paired with a BeamNGPointOfInterest (the in-world/minimap
 * icon), per Fuel-Station-Setup.md. The pairs are referenced from the level's
 * facilities.facilities.json, which this also builds.
 *
 * Pump placement: when OSM provides `man_made=fuel_pump` nodes we use their real
 * positions; otherwise (the common case — station mapped as a single node/area)
 * we synthesize two pumps just off the nearest road so a vehicle can actually
 * pull alongside the gameplay area.
 *
 * Returns { objects, facilities } where `objects` are scene items parented to the
 * `gasStations` SimGroup and `facilities` are the gasStations entries.
 */
// (a station mapped twice, as a point and as areas, the same brand within
// FUEL_SAME_STATION_M: the areas only, a stray island beside the road else)
const FUEL_SAME_STATION_M = 120;

const fuelStationFeatures = (features) => {
  const all = features.filter((f) => (
    f.type === 'fuel_station'
    && Array.isArray(f.geometry)
    && f.geometry.length === 1
    && Number.isFinite(f.geometry[0]?.lat)
    && Number.isFinite(f.geometry[0]?.lng)
  ));
  const brand = (f) => String(f.tags?.brand || f.tags?.name || '').trim().toLowerCase();
  const mapped = all.filter((f) => f.canopy || f.area);
  const m = (a, b) => fastHypot((a.lat - b.lat) * 111000, (a.lng - b.lng) * 111000 * Math.cos((a.lat * Math.PI) / 180));
  return all.filter((f) => f.canopy || f.area || !brand(f)
    || !mapped.some((o) => brand(o) === brand(f) && m(o.geometry[0], f.geometry[0]) <= FUEL_SAME_STATION_M));
};

// Each station's canopy (services/fuelStations.js), worked out once per
// export: the building pass leaves the canopies out, the station pass puts
// its pump islands under them.
const fuelLayoutCache = new WeakMap();

export function fuelLayout(terrainData, squareSize) {
  const hit = fuelLayoutCache.get(terrainData);
  if (hit) return hit;
  const features = terrainData.osmFeatures ?? [];
  const toW = (q) => { const p = geoToWorldPoint(q.lat, q.lng, terrainData, squareSize, 0); return [p[0], p[1]]; };
  const ring = (g) => (Array.isArray(g) && g.length >= 3 ? g.filter((q) => Number.isFinite(q?.lat)).map(toW) : null);
  const stations = fuelStationFeatures(features).slice(0, exportState.caps.fuelStations)
    .map((f) => ({ tags: f.tags || {}, pt: toW(f.geometry[0]), canopy: ring(f.canopy), area: ring(f.area) }));
  const buildings = features.filter((f) => f.type === 'building' && f.geometry?.length >= 3 && ['roof', 'canopy'].includes(f.tags?.building))
    .map((f) => ({ id: f.id, tags: f.tags, ring: ring(f.geometry) }));
  // (any building, for a station's grounds round its shop not to be taken as its canopy)
  const allRings = stations.some((st) => st.area) ? features.filter((f) => f.type === 'building' && f.geometry?.length >= 3 && !['roof', 'canopy'].includes(f.tags?.building)).map((f) => ring(f.geometry)) : [];
  const buildingAt = (x, y) => allRings.some((r) => inFuelRing(r, x, y));
  const out = stations.length ? stationCanopies(stations, buildings, { buildingAt }) : { canopies: [], used: new Set() };
  fuelLayoutCache.set(terrainData, out);
  return out;
}

export function buildFuelStations(terrainData, squareSize) {
  const features = terrainData.osmFeatures ?? [];
  const stations = fuelStationFeatures(features);
  if (stations.length === 0) return { objects: [], facilities: [] };
  const { canopies } = fuelLayout(terrainData, squareSize);
  // (buildings, for a road-side island to stand clear of)
  const buildingRings = features.filter((f) => f.type === 'building' && f.geometry?.length >= 3)
    .map((f) => f.geometry.map((q) => { const p = geoToWorldPoint(q.lat, q.lng, terrainData, squareSize, 0); return [p[0], p[1]]; }));

  // Project stations and pumps to world space once.
  const stationPts = stations.map((f) => geoToWorldPoint(f.geometry[0].lat, f.geometry[0].lng, terrainData, squareSize, 0));
  const pumpFeatures = features.filter((f) => (
    f.type === 'fuel_pump'
    && Array.isArray(f.geometry)
    && f.geometry.length === 1
    && Number.isFinite(f.geometry[0]?.lat)
    && Number.isFinite(f.geometry[0]?.lng)
  ));
  const pumpPts = pumpFeatures.map((f) => geoToWorldPoint(f.geometry[0].lat, f.geometry[0].lng, terrainData, squareSize, 0));

  // Assign each real pump to its nearest station within PUMP_ASSOC_RADIUS_M.
  const pumpsByStation = stations.map(() => []);
  for (let pi = 0; pi < pumpPts.length; pi++) {
    let bestSi = -1;
    let bestDist = PUMP_ASSOC_RADIUS_M;
    for (let si = 0; si < stationPts.length; si++) {
      const d = fastHypot(pumpPts[pi][0] - stationPts[si][0], pumpPts[pi][1] - stationPts[si][1]);
      if (d < bestDist) { bestDist = d; bestSi = si; }
    }
    if (bestSi >= 0) pumpsByStation[bestSi].push(pumpPts[pi]);
  }

  // Pre-project drivable roads for offsetting synthesized pumps toward the road.
  const roads = [];
  const isUrbanRoad = buildUrbanRoadClassifier(features);
  for (const feature of features) {
    if (feature.type !== 'road' || !Array.isArray(feature.geometry) || feature.geometry.length < 2) continue;
    const highway = feature.tags?.highway;
    if (!highway || ['footway', 'path', 'pedestrian', 'steps', 'cycleway', 'bridleway', 'corridor'].includes(highway)) continue;
    const isOneWay = isOneWayRoad(feature.tags || {});
    const halfWidth = estimateRoadCrossSection(feature.tags || {}, highway, isOneWay, {
      urban: isUrbanRoad(feature),
    }).carriagewayHalfWidth;
    const pts = feature.geometry
      .filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng))
      .map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0));
    if (pts.length >= 2) roads.push({ pts, halfWidth, service: highway === 'service' });
  }

  const objects = [];
  const facilities = [];

  const limit = Math.min(stations.length, exportState.caps.fuelStations);
  for (let si = 0; si < limit; si++) {
    const feature = stations[si];
    const tags = feature.tags || {};
    const anchor = stationPts[si];
    const energyTypes = deriveEnergyTypes(tags);
    const isElectric = energyTypes.length === 1 && energyTypes[0] === 'electricEnergy';
    const stationName = tags.name || tags.brand
      || (isElectric ? `Charging Station ${si + 1}` : `Fuel Station ${si + 1}`);
    const stationId = `fuel_${si + 1}`;

    // Determine pump world positions and a yaw to align bays with the road.
    const near = findNearestRoad(anchor[0], anchor[1], roads, FUEL_ROAD_SEARCH_M);
    const bayYaw = near ? Math.atan2(near.ty, near.tx) : 0;
    let pumpPositions = pumpsByStation[si].slice(0, MAX_PUMPS_PER_STATION);

    if (pumpPositions.length === 0) {
      // Synthesize two pumps just off the nearest road so a vehicle can reach the
      // gameplay area. With no road nearby, fall back to the station anchor.
      let baseX = anchor[0];
      let baseY = anchor[1];
      let tx = 1, ty = 0;
      if (near) {
        // Unit vector from road centerline toward the station (which side to use).
        let nx = anchor[0] - near.cx;
        let ny = anchor[1] - near.cy;
        const nlen = fastHypot(nx, ny) || 1;
        nx /= nlen; ny /= nlen;
        const offset = near.halfWidth + 3; // off the asphalt, onto the apron
        baseX = near.cx + nx * offset;
        baseY = near.cy + ny * offset;
        tx = near.tx; ty = near.ty;
      }
      pumpPositions = [
        [baseX - tx * 3, baseY - ty * 3],
        [baseX + tx * 3, baseY + ty * 3],
      ];
    }

    // a fuel station's islands: under its canopy, at its mapped pumps, else
    // beside the road clear of buildings; their bays where cars refuel
    let islands = null;
    let bays = null;
    if (!isElectric) {
      // (the drive lanes mapped under it: drivable ways, not the street)
      if (canopies[si]) islands = islandsUnder(canopies[si], roads.filter((r) => r.service).map((r) => r.pts));
      else if (pumpsByStation[si].length) {
        const cx = pumpPositions.reduce((s2, p) => s2 + p[0], 0) / pumpPositions.length;
        const cy = pumpPositions.reduce((s2, p) => s2 + p[1], 0) / pumpPositions.length;
        islands = [{ c: [cx, cy], yaw: bayYaw }];
      } else if (near) {
        const nx = anchor[0] - near.cx; const ny = anchor[1] - near.cy; const nl = fastHypot(nx, ny) || 1;
        // (only the roads and buildings within reach of where it may go)
        const R = 80;
        const nearRoads = roads.filter((r) => r.pts.some((q) => fastHypot(q[0] - anchor[0], q[1] - anchor[1]) < R + 200));
        const nearRings = buildingRings.filter((r) => r.some((q) => fastHypot(q[0] - anchor[0], q[1] - anchor[1]) < R));
        const blocked = (x, y) => nearRings.some((r) => inFuelRing(r, x, y)) || nearRoads.some((r) => !!findNearestRoad(x, y, [r], r.halfWidth + 0.5));
        islands = [islandBesideRoad(near, [nx / nl, ny / nl], blocked)];
      } else islands = [{ c: [anchor[0], anchor[1]], yaw: 0 }];
      if (!pumpsByStation[si].length) bays = islands.flatMap(islandBays);
    }

    const pumpRefs = [];
    const bayList = bays || pumpPositions.map(([px, py]) => ({ c: [px, py], yaw: bayYaw, scale: [5, 7, 4] }));
    for (let pi = 0; pi < bayList.length; pi++) {
      const [px, py] = bayList[pi].c;
      const ground = getTerrainHeightAtWorldXY(px, py, terrainData, squareSize);
      const areaName = `${stationId}_pump_area_${pi + 1}`;
      const iconName = `${stationId}_pump_icon_${pi + 1}`;

      objects.push({
        __parent: 'gasStations',
        class: 'BeamNGGameplayArea',
        name: areaName,
        persistentId: generatePersistentId(),
        position: [roundTo(px, 3), roundTo(py, 3), roundTo(ground + 1.5, 3)],
        rotationMatrix: rotationMatrixFromYaw(bayList[pi].yaw),
        scale: bayList[pi].scale.map((v) => roundTo(v, 3)),
        area2D: false,
      });
      objects.push({
        __parent: 'gasStations',
        class: 'BeamNGPointOfInterest',
        name: iconName,
        persistentId: generatePersistentId(),
        position: [roundTo(px, 3), roundTo(py, 3), roundTo(ground + 2.5, 3)],
        title: stationName,
        desc: isElectric ? 'Electric charging station' : 'Fuel station',
        type: 'gasStation',
      });
      pumpRefs.push([areaName, iconName]);
    }

    // Visible mesh. Charging stations use one charger unit per pump; fuel
    // stations use a single pump-island mesh centered on the pump cluster.
    if (isElectric) {
      for (let pi = 0; pi < pumpPositions.length; pi++) {
        const [px, py] = pumpPositions[pi];
        const g = getTerrainHeightAtWorldXY(px, py, terrainData, squareSize);
        objects.push({
          __parent: 'gasStations',
          class: 'TSStatic',
          name: `${stationId}_charger_${pi + 1}`,
          persistentId: generatePersistentId(),
          position: [roundTo(px, 3), roundTo(py, 3), roundTo(g, 3)],
          rotationMatrix: rotationMatrixFromYaw(bayYaw),
          shapeName: EV_CHARGER_SHAPE,
          useInstanceRenderData: true,
        });
      }
    } else {
      // (the island's middle on its spot: its origin sits 7 m off to one side)
      islands.forEach((isl, k) => {
        const [ox, oy] = islandOrigin(isl);
        const g = getTerrainHeightAtWorldXY(isl.c[0], isl.c[1], terrainData, squareSize);
        const scaled = (isl.sx ?? 1) !== 1 || (isl.sy ?? 1) !== 1;
        objects.push({
          __parent: 'gasStations',
          class: 'TSStatic',
          name: `${stationId}_pumps${k ? `_${k + 1}` : ''}`,
          persistentId: generatePersistentId(),
          position: [roundTo(ox, 3), roundTo(oy, 3), roundTo(g, 3)],
          rotationMatrix: rotationMatrixFromYaw(isl.yaw),
          ...(scaled ? { scale: [roundTo(isl.sx ?? 1, 3), roundTo(isl.sy ?? 1, 3), 1] } : {}),
          shapeName: FUEL_PUMP_SHAPE,
          useInstanceRenderData: true,
        });
      });
    }

    facilities.push({
      id: stationId,
      name: stationName,
      description: isElectric ? 'Electric charging station.' : 'Fuel station.',
      energyTypes,
      pumps: pumpRefs,
    });
  }

  return { objects, facilities };
}
