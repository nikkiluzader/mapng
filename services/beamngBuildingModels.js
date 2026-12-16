// Building models: built on workers, written in tiles, with the collision model.
// Moved out of exportBeamNGLevel.js unchanged.
import { isWinter } from './winterWonderland.js';
import * as THREE from 'three';
import { resolveBuildingParts } from './buildingParts.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createOSMGroup, SCENE_SIZE } from './export3d.js';
import { buildTexturedBuildings, buildingContext, screenBuilding, ringOwned, BUILDING_TILE_M } from './beamngBuildings.js';
import { isCarportFeature } from './beamngCarports.js';
import { ColladaExporter } from './ColladaExporter.js';
import { writeDae } from './daeWorker.js';
import { geoToWorldPoint, terrainDrape, terrainGroundAt } from './terrainLookup.js';
import { buildingTileScene } from './buildingTiles.js';
import { parallelMap, parallelThreads } from './parallel.js';
import { part } from './tagModels.js';
import { exportState } from './beamngExportState.js';
import { fuelLayout } from './beamngStreetFurniture.js';
import { writeDaes } from './beamngModelFiles.js';

// (the export report's building stats from several shares: counts added,
// min and max kept, lists joined)
function mergeBuildingStats(into, from) {
  for (const [k, v] of Object.entries(from || {})) {
    if (typeof v === 'number') {
      if (k === 'min') into[k] = Math.min(into[k] ?? Infinity, v);
      else if (k === 'max') into[k] = Math.max(into[k] ?? -Infinity, v);
      else into[k] = (into[k] || 0) + v;
    } else if (Array.isArray(v)) into[k] = [...(into[k] || []), ...v];
    else if (v && typeof v === 'object') into[k] = mergeBuildingStats(into[k] && typeof into[k] === 'object' ? into[k] : {}, v);
    else if (into[k] === undefined) into[k] = v;
  }
  return into;
}

// below this many buildings the threads cost more than they save
const PARALLEL_BUILDINGS_FROM = 1500;

// the extras' tasks carry every feature, this many to a JSON string
const EXTRAS_FEATURES_PER_STRING = 20000;

/**
 * The buildings built and written on worker threads (services/buildingWorker.js)
 * where the platform has them: the shared context made here once, the
 * footprints chosen under the cap here (the same ones, in the same order,
 * as one builder would), each tile's buildings a task; fountains, pools,
 * fields, stands and racetracks built here, in tiles of their own. Null
 * where it runs in one thread (the web page), or for a few buildings.
 */
async function buildBuildingsOnWorkers(terrainData, features, project, options) {
  const buildingFeatures = features.filter((f) => f?.type === 'building').length;
  if (buildingFeatures < PARALLEL_BUILDINGS_FROM || (await parallelThreads()) <= 1) return null;
  const ctx = buildingContext(features, project, options.raceways);
  // the footprints that will be built, as the builder would choose them
  const skipped = { badGeometry: 0, tiny: 0, oversize: 0, noGround: 0, overCap: 0 };
  const groups = new Map();   // tile key → features
  let footprints = 0; let chosen = 0; let otherChunk = 0;
  for (const f of ctx.features) {
    if (f?.type !== 'building') continue;
    footprints++;
    if (chosen >= options.maxBuildings) { skipped.overCap++; continue; }
    const sc = screenBuilding(f, project, ctx.businessTags);
    if (sc.skip) { skipped[sc.skip] = (skipped[sc.skip] || 0) + 1; continue; }
    // (a chunk: the building is its own when its ring's middle is in the core; the next chunk builds the rest)
    if (!ringOwned(options.ownsSpec, sc.ring)) { otherChunk++; continue; }
    chosen++;
    // (the builder's own tile: its ring's mean point)
    let cx = 0; let cy = 0;
    for (const [x, y] of sc.ring) { cx += x; cy += y; }
    const key = `${Math.floor(cx / sc.ring.length / options.tileM)}_${Math.floor(cy / sc.ring.length / options.tileM)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }
  const hotelOf = new Map([...ctx.hotelMain].map(([name, { f }]) => [f, name]));
  // (each task one JSON string: structured-cloning 51k features' objects
  // into the workers took 7 s of this thread)
  const items = [...groups.values()].map((list) => JSON.stringify({
    features: list,
    hints: list.map((f) => ctx.levelsHints.get(f) ?? null),
    business: list.map((f) => ctx.businessTags.get(f) || null),
    hotelMain: list.map((f) => hotelOf.get(f) || null),
  }));
  // the extras a task of their own, first: one thread, the longest task
  // (they ran half as fast here beside the busy workers)
  const slimRaceways = (options.raceways || []).map((cw) => ({ highway: cw.highway, nodes: cw.nodes, half: cw.half, tags: cw.tags, wayId: cw.wayId, oneWay: cw.oneWay }));
  // (all the features go with them, a piece at a time: as one JSON string a 33 km city's 990,000 features
  // were past the longest string the engine makes, "Invalid string length", and the export stopped here)
  const featureChunks = [];
  for (let i = 0; i < ctx.features.length; i += EXTRAS_FEATURES_PER_STRING) featureChunks.push(JSON.stringify(ctx.features.slice(i, i + EXTRAS_FEATURES_PER_STRING)));
  for (const part of ['water', 'fields']) {
    items.unshift({
      head: JSON.stringify({
        extras: part, raceways: slimRaceways, gateRoads: options.gateRoads || [], dams: options.dams || null,
        maxBuildings: options.maxBuildings, buildingKeys: [...groups.keys()],
      }),
      featureChunks,
    });
  }
  // (the heightmap in shared memory: every worker reads the same one)
  const hm = terrainData.heightMap;
  const shm = new Float32Array(new SharedArrayBuffer(hm.length * 4)); shm.set(hm);
  const shared = {
    terrain: { bounds: terrainData.bounds, width: terrainData.width, height: terrainData.height, minHeight: terrainData.minHeight, heightMap: shm },
    squareSize: options.squareSize, tileM: options.tileM,
    roads: ctx.features.filter((f) => f?.type === 'road'),
    passages: ctx.streets.passages,
    texturePack: options.texturePack || null,
    ownsSpec: options.ownsSpec || null,
    tubes: options.tubes || null,
    winterLights: options.winterLights === true,
  };
  // (options.onTile: each finished tile handed over as its share comes back, and only what it returns kept:
  // collected whole, a downtown's tiles were all in memory at once at the end of this step)
  let sharesDone = 0;
  options.onStatus?.('tiles', { done: 0, n: items.length });
  const handOver = (sh) => { if (options.onTile && sh?.tiles) sh.tiles = sh.tiles.map((t) => (t.data ? options.onTile(t) : t)); };
  const shares = await parallelMap(items, {
    local: (item, sh) => import('./buildingWorker.js').then((m) => m.buildBuildingShare(item, sh)),
    module: new URL('./buildingWorker.js', import.meta.url).href, fn: 'buildBuildingShare', shared,
    // (the first two are the extras: scenes, written below)
    onResult: (i, sh) => { if (i >= 2) handOver(sh); sharesDone++; options.onStatus?.('tiles', { done: sharesDone, n: items.length }); },
  });
  // (the extras' stats first, as one builder would have them)
  const stats = {}; let count = 0; let meshes = 0; let triangles = 0;
  for (const sh of [shares[1], shares[0], ...shares.slice(2)]) {
    mergeBuildingStats(stats, sh.stats);
    count += sh.count; meshes += sh.meshes; triangles += sh.triangles;
  }
  stats.footprints = footprints;
  // (the workers built only chosen footprints: the skips are all counted here)
  stats.skipped = skipped;
  // (the buildings left to other chunks here, plus the fountains, pools, fields and stands the extras left)
  stats.otherChunk = (stats.otherChunk || 0) + otherChunk;
  // (the extras' tiles last, as before: water, then fields; they come as
  // scenes, written now on every thread)
  const extraTiles = [...shares[1].tiles, ...shares[0].tiles];
  options.onStatus?.('extras');
  const extraData = await parallelMap(extraTiles.map((t) => t.scene), {
    local: writeDae, module: new URL('./daeWorker.js', import.meta.url).href, fn: 'writeDae',
  });
  const kept = (t) => t.data || t.handedOver;
  const extraDaes = extraTiles.map(({ scene, ...meta }, i) => ({ ...meta, data: extraData[i] })).filter((t) => t.data);
  const tileDaes = [
    ...shares.slice(2).flatMap((sh) => sh.tiles.filter(kept)),
    ...(options.onTile ? extraDaes.map(options.onTile) : extraDaes),
  ];
  stats.tiles = tileDaes.length;
  return { count, stats, tileDaes, meshes, triangles };
}

export async function generateOSMObjectsDAE(terrainData, worldSize, reportStats = null, { raceways = [], gateRoads = [], dams = null, replace = null, onTile = null, onStatus = null, texturePack = null, tubes = null } = {}) {
  onStatus?.('choose');
  if (!terrainData.osmFeatures?.length) return null;

  // Buildings: textured walls / roofs from BeamNG's own trim sheets, built
  // straight in world space (services/beamngBuildings.js).
  const squareSize = worldSize / terrainData.width;
  // (carports are open roofs on posts: native carport models, not walls)
  // (a filling station's canopy: the game's pump island brings its own)
  const mapFeatures = terrainData.osmFeatures.filter((f) => !isCarportFeature(f) && !fuelLayout(terrainData, squareSize).used.has(f.id))
    // (copies with export-only tags: a bridge's tower houses on their decks)
    .map((f) => replace?.get(f) || f);
  // Buildings mapped in parts (Simple 3D Buildings): the parts are built in place of an outline they cover
  const { features, stats: partStats } = resolveBuildingParts(mapFeatures);
  console.log(`[BeamNG Export Service] Building parts (building:part): ${partStats.parts ? `${partStats.parts} mapped; ${partStats.built} built in place of ${partStats.outlinesReplaced} outline(s) (${partStats.raised} start above the ground, ${partStats.orphanParts} with no outline round them); ${partStats.partsDropped} left out under an outline they cover less than half of (the outline is built)` : 'none mapped here'}.`);
  const project = (lat, lng) => geoToWorldPoint(lat, lng, terrainData, squareSize, 0);
  const buildOptions = { winterLights: isWinter(terrainData), texturePack, tubes, onTile, onStatus, ownsSpec: exportState.chunkOwnsSpec, maxBuildings: exportState.caps.buildings, tileM: buildingTileSize(worldSize), squareSize, groundAt: terrainGroundAt(terrainData, squareSize), drape: terrainDrape(terrainData, squareSize), raceways, gateRoads, dams };
  const parallel = await buildBuildingsOnWorkers(terrainData, features, project, buildOptions);
  let buildingCount; let buildingStats; let tileDaes; let meshCount; let triangles;
  if (parallel) {
    ({ count: buildingCount, stats: buildingStats, tileDaes, meshes: meshCount, triangles } = parallel);
  } else {
    const built = buildTexturedBuildings(features, project, buildOptions);
    buildingCount = built.count; buildingStats = built.stats; meshCount = built.meshes.length;
    triangles = built.meshes.reduce((n, m) => n + (m.geometry.index?.count ?? m.geometry.getAttribute('position')?.count ?? 0) / 3, 0);
    // (the buildings are their own tile shapes: buildBuildingTileDAEs)
    tileDaes = await buildBuildingTileDAEs(built.tiles || []);
    if (onTile) tileDaes = tileDaes.map(onTile);
  }
  console.log(`[BeamNG Export Service] Buildings over tunnels: ${tubes?.length || 0} built tube(s) looked at; ${buildingStats?.details?.overTunnels || 0} stretch(es) of wall standing in a tube start on its roof instead of the ground under it.`);
  if (exportState.chunkOwnsSpec) console.log(`[BeamNG Export Service] Chunk: ${buildingStats?.otherChunk || 0} building(s), fountain(s), pool(s), field(s) and stand(s) whose middle is outside its core left to their own chunks (each mesh built once).`);
  if (isWinter(terrainData)) {
    const wl = buildingStats?.winterLights || { buildings: 0, strings: 0, metres: 0, asked: 0 };
    console.log(`[BeamNG Export Service] Winter Wonderland, lights on buildings: ${wl.buildings} of ${wl.asked} building(s) with a string of lights in swags along their eaves (${wl.strings} wall(s), ${Math.round(wl.metres)} m; houses 45%, shops 35%, the rest 25%, drawn per building; parts of buildings and outlines over 320 m round left bare), in the building tiles' full detail level. Snow lies on every roof (the game's roof materials written as snow; a texture pack's own roof sets keep their look).`);
  }
  if (reportStats) {
    reportStats.built = buildingCount;
    reportStats.stats = buildingStats;
    reportStats.meshes = meshCount;
    reportStats.triangles = triangles;
  }

  // Barriers are exported as native TSStatic objects in BeamNG scene JSON,
  // not baked into the generic OSM DAE mesh.
  const osmGroup = createOSMGroup(terrainData, {
    includeBuildings: false,
    includeVegetation: false,
    includeBarriers: false,
    // Signs are placed as native BeamNG sign assets (see roadSigns.js),
    // so don't bake the procedural sign boxes into the generic OSM mesh.
    includeSigns: false,
    // Street furniture (lamps, benches, bollards) is 3D-preview-only geometry;
    // lamps and benches ship as native game assets (buildStreetFurnitureObjects).
    includeStreetFurniture: false,
    // Keep exact building footprints in exported levels.
    simplifyBuildingFootprints: false,
  });

  // Verify there is at least one mesh child — an empty group means no features
  // were of a type that produces geometry (e.g. only road centrelines).
  let hasMesh = false;
  osmGroup.traverse(c => { if (c.isMesh) hasMesh = true; });
  if (!hasMesh) return { data: null, tiles: tileDaes };

  // Transform: scene-space (Y-up, normalised) → BeamNG world-space (Z-up, metres)
  const s = worldSize / SCENE_SIZE;
  const transformMatrix = new THREE.Matrix4().set(
    s,  0,  0,  0,   // beamX = sceneX * s
    0,  0, -s,  0,   // beamY = -sceneZ * s
    0,  s,  0,  0,   // beamZ = sceneY * s
    0,  0,  0,  1,
  );

  let buildingCollisionMesh = null;

  osmGroup.traverse(child => {
    if (!child.isMesh) return;

    // Bake the coordinate transform into each geometry's vertex data first.
    // applyMatrix4 handles positions and derives the correct normal matrix.
    child.geometry.applyMatrix4(transformMatrix);

    // Strip texture maps (3D-preview assets) and name materials for BeamNG.
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    mats.forEach(m => {
      if (!m) return;
      m.map = null;
      m.normalMap = null;
      m.roughnessMap = null;
      m.metalnessMap = null;
      m.name = 'osm_object';
    });

    // Clone the already-transformed building geometry as the collision mesh.
    // Must be cloned AFTER applyMatrix4 so it is in BeamNG world coordinates.
    // BeamNG identifies collision geometry by the <geometry id> starting with "Col".
    const isBuildingMesh = String(child.name || '').toLowerCase() === 'buildings';
    if (isBuildingMesh && !buildingCollisionMesh) {
      const collisionGeom = child.geometry.clone();
      collisionGeom.name = 'Colmesh-1';
      buildingCollisionMesh = new THREE.Mesh(
        collisionGeom,
        new THREE.MeshBasicMaterial({ name: 'osm_object', color: 0xffffff }),
      );
      buildingCollisionMesh.name = 'Colmesh-1';
    }
  });

  // Always wrap in the BeamNG scene hierarchy:
  // Working BeamNG structure (matches flag reference asset):
  //   base00 > start01 > [visual meshes] + Colmesh-1
  // base00 must be the TOP-LEVEL node directly inside <visual_scene>.
  // Passing a THREE.Scene to the exporter would wrap base00 in an extra
  // unnamed node, breaking BeamNG's strict node-depth requirements.
  const base00 = new THREE.Group();
  base00.name = 'base00';
  const start01 = new THREE.Group();
  start01.name = 'start01';
  start01.add(osmGroup);
  if (buildingCollisionMesh) start01.add(buildingCollisionMesh);
  base00.add(start01);

  // Compute world matrices with base00 as the root (not a Scene).
  base00.updateMatrixWorld(true);

  // (the browser gets the thread back between building the meshes and
  // writing them: together ~15 s for Manhattan's 51k buildings)
  await new Promise((r) => setTimeout(r, 0));
  // Pass base00 directly so it becomes the top-level node in <visual_scene>,
  // matching the reference flag asset structure.
  const result = new ColladaExporter().parse(base00, undefined, { version: '1.4.1', upAxis: 'Z_UP' });
  return { data: result?.data || null, tiles: tileDaes };
}

// Building tiles (beamngBuildings.js): the map's width over this, at least
// BUILDING_TILE_M (a 16 km map: ~1000 shapes of 512 m, not 4000 of 256 m)
const BUILDING_TILES_ACROSS = 32;

export const buildingTileSize = (worldSize) => Math.max(BUILDING_TILE_M, worldSize / BUILDING_TILES_ACROSS);

/**
 * One Collada shape per building tile: base00 > start01 > the full meshes
 * (detail size from the tile's radius: shown nearer than about
 * BUILDING_LITE_FROM_M), the lite meshes (down to LITE_DOWN_TO_PX) and the
 * lite geometry again as the collision mesh (Colmesh-1). Positions relative
 * to the tile's origin. Returns [{ key, origin: [x, y], data }].
 */
async function buildBuildingTileDAEs(tiles, { cloneLite = () => true } = {}) {
  const scenes = [];
  for (const t of tiles) {
    scenes.push(buildingTileScene(t, { cloneLite: cloneLite(t) }));
    // (the thread back between tiles: a city is hundreds of them)
    await new Promise((r) => setTimeout(r, 0));
  }
  const data = await writeDaes(scenes.map((sc) => sc.root));
  return scenes.map((sc, i) => ({ ...sc.meta, data: data[i] })).filter((t) => t.data);
}

/**
 * Generate a collision-only Collada (.dae) for OSM buildings.
 *
 * BeamNG can be picky when visual + collision meshes are mixed in a single
 * object graph. This emits a dedicated Colmesh-only DAE and is referenced by a
 * hidden TSStatic collision object in the level scene.
 */
async function generateOSMBuildingsCollisionDAE(terrainData, worldSize) {
  if (!terrainData?.osmFeatures?.length) return null;

  const buildings = terrainData.osmFeatures.filter((feature) => (
    feature?.type === 'building' && Array.isArray(feature.geometry) && feature.geometry.length >= 3
  ));
  if (buildings.length === 0) return null;

  const parseHeightMeters = (tags = {}) => {
    const parseNum = (value) => {
      if (value === undefined || value === null) return NaN;
      const raw = String(value).trim().toLowerCase();
      if (!raw) return NaN;
      if (raw.includes('ft')) {
        const ft = Number.parseFloat(raw.replace('ft', '').trim());
        return Number.isFinite(ft) && ft > 0 ? ft * 0.3048 : NaN;
      }
      const m = Number.parseFloat(raw.replace('m', '').trim());
      return Number.isFinite(m) && m > 0 ? m : NaN;
    };

    const explicitHeight = parseNum(tags.height);
    if (Number.isFinite(explicitHeight)) return Math.min(220, Math.max(2.5, explicitHeight));

    const levels = Number.parseFloat(tags['building:levels'] ?? tags.levels);
    if (Number.isFinite(levels) && levels > 0) {
      const roof = Number.parseFloat(tags['roof:levels'] ?? tags['building:roof:levels'] ?? 0);
      return Math.min(220, Math.max(2.5, (levels + Math.max(0, roof)) * 3.1));
    }

    const type = String(tags.building || '').toLowerCase();
    if (['industrial', 'warehouse', 'retail', 'commercial'].includes(type)) return 10;
    if (['garage', 'hut', 'shed'].includes(type)) return 4;
    return 7.5;
  };

  const proxyGeometries = [];
  const maxCollisionProxies = 12000;
  const squareSize = worldSize / terrainData.width;

  for (let i = 0; i < buildings.length && proxyGeometries.length < maxCollisionProxies; i++) {
    const feature = buildings[i];
    const geometry = Array.isArray(feature.geometry) ? feature.geometry : [];
    if (geometry.length < 3) continue;

    let ring = geometry;
    if (geometry.length > 3) {
      const first = geometry[0];
      const last = geometry[geometry.length - 1];
      if (first?.lat === last?.lat && first?.lng === last?.lng) {
        ring = geometry.slice(0, -1);
      }
    }
    if (ring.length < 3) continue;

    const worldPoints = ring.map((pt) => geoToWorldPoint(pt.lat, pt.lng, terrainData, squareSize, 0));

    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let minTerrainZ = Number.POSITIVE_INFINITY;

    for (let p = 0; p < worldPoints.length; p++) {
      const [x, y, z] = worldPoints[p];
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      minTerrainZ = Math.min(minTerrainZ, z);
    }

    if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(minTerrainZ)) continue;

    const spanX = Math.max(0.8, maxX - minX);
    const spanY = Math.max(0.8, maxY - minY);
    const heightZ = parseHeightMeters(feature.tags || {});
    const centerX = (minX + maxX) * 0.5;
    const centerY = (minY + maxY) * 0.5;
    const centerZ = minTerrainZ + (heightZ * 0.5);

    // BoxGeometry axes are X/Y/Z; we map directly to BeamNG world X/Y/Z.
    const box = new THREE.BoxGeometry(spanX, spanY, heightZ);
    box.translate(centerX, centerY, centerZ);
    proxyGeometries.push(box.index ? box.toNonIndexed() : box);
  }

  if (proxyGeometries.length === 0) return null;

  const mergedCollisionGeometry = mergeGeometries(proxyGeometries, false);
  proxyGeometries.forEach((g) => g.dispose());
  if (!mergedCollisionGeometry) return null;

  // Name the geometry so ColladaExporter generates id="Colmesh-1-mesh" —
  // BeamNG identifies collision geometry by the <geometry> element's id
  // starting with "Col" (matches the same convention as the node name).
  mergedCollisionGeometry.name = 'Colmesh-1';

  const collisionMesh = new THREE.Mesh(
    mergedCollisionGeometry,
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
  );
  collisionMesh.name = 'Colmesh-1';
  collisionMesh.material.name = 'osm_object';

  const base00 = new THREE.Group();
  base00.name = 'base00';
  const collisionMarker = new THREE.Group();
  collisionMarker.name = 'collision-1';
  const start01 = new THREE.Group();
  start01.name = 'start01';
  start01.add(collisionMesh);
  base00.add(collisionMarker);
  base00.add(start01);

  const scene = new THREE.Scene();
  scene.add(base00);
  scene.updateMatrixWorld(true);

  const result = new ColladaExporter().parse(scene, undefined, { version: '1.4.1', upAxis: 'Z_UP' });
  if (!result?.data) return null;
  return result.data;
}
