// The terrain stages: the base texture, the terrain materials, the terrain file, the heightmap picture and
// the level's thumbnail.
// Stages of the level export (runBeamNGLevelExport in exportBeamNGLevel.js runs them in order). Each takes
// what it needs from the export's shared object and leaves on it what later stages need.
import { isWinter, buildIceNearWater, snowOverTexture, WINTER_TEXTURE_MAX_PX } from './winterWonderland.js';
import { isTurned } from './mapFrame.js';
import JSZip from 'jszip';
import { createZipCompressor } from './zipCompress.js';
import { exportTer } from './exportTer.js';
import { buildTerrainMaterials, buildSnowGround } from './osmTerrainMaterials.js';
import { winterSurface } from './beamngRoadStyles.js';
import { planPools, poolFootprints, squareOpens } from './pools.js';
import { planFountains, fountainFootprints } from './fountains.js';
import { planPitches, pitchFootprints } from './sportsFields.js';
import { garageExtras } from './beamngBuildings.js';
import { carveLakeBeds, lowerSeabed, planLakes } from './beamngWater.js';
import { satelliteGroundClasses } from './osmTexture.js';
import { stepHash, cachedStep, terrainFingerprint } from './stepCache.js';
import { geoToWorldPoint, terrainGroundAt } from './terrainLookup.js';
import { lowBoxSquareAt, tunnelReach, galleryRoofHalf, tunnelTubes } from './beamngTunnels.js';
import { buildCarriagewayIndex, isOnOtherCarriageway } from './roadMarkingCuts.js';
import { backdropImageryFetch } from './backdropImagery.js';
import { relaxSeams } from './terrainSeams.js';
import { fastHypot } from './fastMath.js';
import {
  roundTo, BEAMNG_EXPORT_SERVICE_LOG, getTerrainHeightAtWorldXY, generatePersistentId, inRingXY, formatNumber,
  formatBytes,
} from './beamngExportBase.js';
import { exportState } from './beamngExportState.js';
import {
  getTerrainTextureBlob, fitBaseTexture, paintTextureOutsideShape, SHAPE_MASK_MAX_PX, buildVegetationMask,
  generateHeightmapPng, generatePreviewBlob, PREVIEW_W, PREVIEW_H,
} from './beamngLevelImages.js';
import { coastLinesOf, pierAreasOf } from './beamngWaterObjects.js';
import { GARAGE_LIGHT_TEMPLATE } from './beamngStreetFurniture.js';
import { buildParkingSpots } from './beamngParking.js';
import { SEAM_ON_GROUND_M, SEAM_OFF_GROUND_M } from './beamngLevelFiles.js';
import { LAKE_KEEP_M, ROAD_LAYER_MARGIN_M } from './beamngWaterLookup.js';
import { heightMapEditor } from './beamngHeightEdits.js';
import { gradePitchGround, gradeDragStrips } from './beamngBridgeGrading.js';
import { gateWaysOf } from './beamngBarriers.js';
import { buildClearanceIndex, SEAM_ROAD_MARGIN_M } from './beamngVegetation.js';
import {
  GROUND_ANCHOR_SIZE, GROUND_ANCHOR_SQUARE_M, GROUND_ANCHOR_DEPTH_M, generateGroundModelDAEs,
} from './beamngGroundModels.js';
import { generateOSMObjectsDAE } from './beamngBuildingModels.js';
import { STEP_CACHE_VERSION, BACKDROP_CODE, generateTerrainBackdropDAE } from './beamngBackdrop.js';
import { byteSizeOf } from './beamngExportReport.js';
import { zipEntryDate } from './beamngLevelZip.js';
import { packForBuilding } from './buildingTexturePack.js';

// (the build, in the step cache keys of steps whose code spans many modules:
// a new build makes them again; no build constant (Node tests): those steps
// aren't cached unless options.stepCodeVersion names the code)
const STEP_CODE_BUILD = typeof __BUILD_HASH__ !== 'undefined' && typeof __BUILD_TIME__ !== 'undefined' ? `${__BUILD_HASH__}@${__BUILD_TIME__}` : null;

const jsonOf = (v) => JSON.stringify(v, (k, x) => (x instanceof Map ? [...x.values()] : x instanceof Set ? [...x] : x));

export async function exportBaseTexture(ex) {
  const {
    beginStep, baseTextureName, size, yield_, exportTerrainData, baseTexture, report, footprint, pbrSource,
    includeTrees, squareSize, decalRoads, keepOutOfBackground, includeBuildings,
  } = ex;
  beginStep('texture', `Generating the ${baseTextureName} base texture for the ${size}×${size} terrain…`);
  await yield_();
  // The base texture may be finer than the grid (2× up to 4096 grids, as
  // west_coast_usa: 2048 grid, 4096 base). Use that size only when the chosen
  // texture carries the detail; the OSM texture and older 1× textures stay at
  // the grid size. *BaseTexSize spans stay in grid squares either way.
  ex.texBlob = await getTerrainTextureBlob(exportTerrainData, baseTexture);
  report(`Fitting the base texture to the ${size}×${size} grid${ex.texBlob ? ` (${formatBytes(ex.texBlob.size)} source)` : ''}…`, 0.75);
  const fittedTexture = await fitBaseTexture(ex.texBlob, size, {
    allowFiner: baseTexture !== 'none' && baseTexture !== 'osm' && baseTexture !== 'game',
  });
  ex.texBlob = fittedTexture.blob;
  const terrainBaseTexSize = fittedTexture.size;
  // Winter Wonderland (winterWonderland.js): the picture under snow, before a shape's outside is painted out
  if (isWinter(exportTerrainData) && ex.texBlob) {
    try {
      const snowed = await snowOverTexture(ex.texBlob, terrainBaseTexSize);
      if (snowed?.blob) { ex.texBlob = snowed.blob; console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Winter Wonderland: the base texture (the ground seen from afar, and the minimap) put under snow at ${terrainBaseTexSize} px: its colours taken out, four fifths of the way to snow white, roads and roofs left a shade darker.`); }
      else console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Winter Wonderland: the base texture left as it is (${terrainBaseTexSize > WINTER_TEXTURE_MAX_PX ? `at ${terrainBaseTexSize} px it is over the ${WINTER_TEXTURE_MAX_PX} px this step paints` : 'no canvas to paint it on'}); the ground's materials are snow all the same.`);
    } catch (error) { console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Winter Wonderland: the base texture could not be put under snow:`, error); }
  }
  // (a shaped level: outside its footprint the texture, which is the minimap's picture too, is painted out)
  if (footprint?.rows && ex.texBlob) {
    try {
      const masked = await paintTextureOutsideShape(ex.texBlob, terrainBaseTexSize, footprint.rows, footprint.size);
      if (masked?.blob) { ex.texBlob = masked.blob; console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Shape: the base texture (and with it the minimap) painted out outside the footprint, ${formatNumber((100 * masked.painted) / (terrainBaseTexSize * terrainBaseTexSize), 1)}% of it.`); }
      else console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Shape: the base texture left as it is outside the footprint (${terrainBaseTexSize > SHAPE_MASK_MAX_PX ? `at ${terrainBaseTexSize} px it is too big to redraw` : 'nothing lies outside it, or this canvas cannot draw'}).`);
    } catch (e) { console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Shape: the base texture could not be painted out outside the footprint: ${e?.message || e}`); }
  }

  // Legacy image-based inference is no longer generated and now falls back to OSM.
  const imageCanvas = null;
  const effectivePbrSource = (pbrSource === 'image' && !imageCanvas) ? 'osm' : pbrSource;

  // Satellite-based textures show where unmapped ground is vegetated.
  // (the game map paints the ground it classified: its greens are the grass)
  const vegetationMask = effectivePbrSource === 'osm' && ['hybrid', 'satellite', 'painted', 'game'].includes(baseTexture)
    ? await buildVegetationMask(ex.texBlob)
    : null;

  // the satellite classified (the game texture's classes): green residential
  // yards for the Lawn paint here, tree crowns for the canopy trees later
  if (!exportTerrainData.groundClasses && exportTerrainData.satelliteTextureUrl && (includeTrees || effectivePbrSource === 'osm')) {
    try {
      exportTerrainData.groundClasses = await satelliteGroundClasses(exportTerrainData);
    } catch (e) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Satellite ground classes unavailable:`, e?.message || e);
    }
  }

  // parking spaces (city.sites.json) now: the terrain paints their bays
  const parkingSpots = buildParkingSpots(exportTerrainData, squareSize, decalRoads.carriageways || [], {
    crosswalkZones: decalRoads.crosswalkZones || [],
    leftHandTraffic: !!exportTerrainData.roadRules?.leftHandTraffic,
  });
  keepOutOfBackground(parkingSpots);
  // multi-storey car parks (beamngBuildings.js): a spot per bay on every
  // deck (their lines are painted in the mesh) and ceiling lights
  const garage = includeBuildings
    ? garageExtras(exportTerrainData.osmFeatures || [], (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0))
    : { spots: [], lights: [] };
  for (const g of garage.spots) {
    const spot = {
      name: `garage_parking_${parkingSpots.length + 1}`,
      pos: [roundTo(g.x, 3), roundTo(g.y, 3), roundTo(g.z, 3)],
      rot: [0, 0, roundTo(Math.sin(g.yaw / 2), 6), roundTo(Math.cos(g.yaw / 2), 6)],
      scl: [g.w, g.l, 3],
      color: [1, 1, 1],
      customFields: { names: {}, tags: {}, types: {}, values: {} },
      isMultiSpot: false,
      oldId: 100000 + parkingSpots.length,
    };
    Object.defineProperty(spot, 'unmarked', { value: true });
    parkingSpots.push(spot);
  }
  const garageLightObjects = garage.lights.map((l, i) => ({
    ...GARAGE_LIGHT_TEMPLATE,
    __parent: 'garage_lights',
    name: `garage_light_${i + 1}`,
    persistentId: generatePersistentId(),
    position: [roundTo(l.x, 3), roundTo(l.y, 3), roundTo(l.z, 3)],
  }));
  if (garage.spots.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Garages: ${garage.spots.length} deck spaces, ${garageLightObjects.length} ceiling lights.`);
  // (and the trees keep out of them)
  exportTerrainData.parkingBayRings = parkingSpots.filter((sp) => sp.ground).map((sp) => sp.ground.corners);

  // Tunnel roads in the open air, for the material painter (which leaves
  // tunnel ways out): each bore's line outside its portals, and the tunnel
  // ways left on the ground.
  {
    const tun = decalRoads.tunnels || {};
    const runs = [];
    for (const t of tun.tunnels || []) {
      const highway = t.osm?.[0]?.highway || 'unclassified';
      const halfM = Math.max(0, (t.W || 0) - 1);
      for (const [a, b] of [[0, t.iS], [t.iN, t.line.length - 1]]) {
        if (b - a >= 1) runs.push({ highway, halfM, pts: t.line.slice(a, b + 1).map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]) });
      }
    }
    const groundIds = [...new Set((tun.skipped || []).flatMap((sk) => (Array.isArray(sk.osm) ? sk.osm : [sk.osm])).map((o) => o?.id).filter((id) => id != null))];
    exportTerrainData.openTunnelRoads = { runs, groundIds };
  }
  Object.assign(ex, {
    terrainBaseTexSize, imageCanvas, effectivePbrSource, vegetationMask, parkingSpots, garageLightObjects,
  });
}

export async function exportTerrainMaterials(ex) {
  const {
    beginStep, effectivePbrSource, size, options, parkingSpots, exportTerrainData, worldSize, levelName, biome,
    terrainBaseTexSize, vegetationMask, imageCanvas, reusedSteps, includeWater, sidewalks, squareSize, seaLevelOffset,
    riverRoads, shapeExtras, decalRoads, sidewalkGroundIdx, includeBuildings, groundCarriageways, sourceHeightMap,
    groundWithRings, underDeck,
  } = ex;

  beginStep('materials', effectivePbrSource !== 'none'
    ? `Painting terrain materials from OSM land use (${size}×${size} layer map)…`
    : 'Writing the default terrain material…');
  // (kept in the step cache by everything it reads: the shaped terrain, the
  // level's name and look, the base texture's vegetation, the parking bays)
  const stepCode = options.stepCodeVersion || STEP_CODE_BUILD;
  const materialBays = parkingSpots.filter((sp) => sp.ground && !sp.ground.inLot).map((sp) => sp.ground);
  const materialsKey = effectivePbrSource !== 'none' && stepCode
    ? stepHash('materials', STEP_CACHE_VERSION, stepCode, terrainFingerprint(exportTerrainData), worldSize, levelName, jsonOf(biome), terrainBaseTexSize,
      effectivePbrSource, ArrayBuffer.isView(vegetationMask) ? vegetationMask : (vegetationMask?.data || vegetationMask?.mask || jsonOf(vegetationMask ?? null)), jsonOf(materialBays), jsonOf(exportTerrainData.openTunnelRoads), isWinter(exportTerrainData) ? 'winter' : '')
    : null;
  const { value: pbrResult, reused: materialsReused } = effectivePbrSource !== 'none'
    ? await cachedStep(options.stepCache || null, materialsKey, () => buildTerrainMaterials(exportTerrainData, worldSize, levelName, biome, terrainBaseTexSize, {
        pbrSource: effectivePbrSource,
        imageCanvas,
        vegetationMask,
        groundClasses: exportTerrainData.groundClasses,
        parkingBays: materialBays,
      }))
    : { value: null, reused: false };
  if (materialsReused) { reusedSteps.push('materials'); console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Terrain materials reused from the last export (step cache).`); }

  // Standing water planned before the terrain is written: lakes whose
  // ground the elevation data records at the water's surface get a bed
  // (the water showed nowhere over it), and the water blocks use this plan
  let lakePlan = null;
  // (the sea floor the water step lowered under the sea: sea, not a cut below it)
  let seaFloor = null;
  if (includeWater) {
    try {
      // (the paving built: the sea floor and the lake beds leave the ground under it, as under the roads; a harbour path
      // on a tile of its own floated 2 m over the dock dug under it)
      const pavedGround = sidewalks?.paved?.pavedAt || (() => false);
      // (a chunk of a level: which outlines are water, their levels and their beds come from the whole map,
      // services/levelWater.js; levels there are absolute, here world z over this chunk's own lowest point)
      const levelWater = ex.options?.levelWater || null;
      const zBase = Number(exportTerrainData.minHeight) || 0;
      lakePlan = planLakes({
        levelOf: levelWater ? (f) => { const v = levelWater.levelOf(f); return v == null ? v : v - zBase; } : null,
        features: exportTerrainData.osmFeatures || [],
        toWorld: (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0),
        heightAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
        // (lakes at or under the sea plane: the sea covers them)
        seaZ: -(Number(exportTerrainData.minHeight) || 0) + (Number(seaLevelOffset) || 0),
      });
      // (a test hook, as __MAPNG_STRUCT_DEBUG: the planned lakes)
      if (typeof globalThis.__MAPNG_LAKE_DEBUG === 'function') globalThis.__MAPNG_LAKE_DEBUG(lakePlan);
      // (no bed within LAKE_KEEP_M of a ground road's edge: its sidewalk and
      // quay stay on their ground)
      // (a deck's road no quay: the bed runs on under the bridge)
      const quayIndex = buildCarriagewayIndex(riverRoads().map((r) => ({ nodes: r.points, half: (r.half || 3) + LAKE_KEEP_M })));
      // (terrain shaping off: only the survey's flat water surface cut a
      // little under the water, as the sea floor below is: a measuring
      // artifact, not shaping; water and ground at one height flickered)
      const ownLakes = levelWater ? lakePlan.lakes.filter((lk) => !lk.planned) : lakePlan.lakes;
      const beds = carveLakeBeds(ownLakes, {
        heightMap: exportTerrainData.heightMap, width: exportTerrainData.width, height: exportTerrainData.height,
        worldSize: exportTerrainData.width * squareSize, minHeight: Number(exportTerrainData.minHeight) || 0,
      }, {
        // (and the ground under the paving: built over it, the bed dug under it left the slab floating)
        keep: (x, y) => isOnOtherCarriageway(quayIndex, x, y, 0, () => false) || pavedGround(x, y),
        // (reservoirs: deepest against their dam)
        dams: (exportTerrainData.osmFeatures || [])
          .filter((f) => (f.tags?.waterway === 'dam' || f.tags?.man_made === 'dam') && f.geometry?.length > 1)
          .map((f) => ({ line: f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)), height: f.tags.height ?? null })),
        shallow: !shapeExtras,
      });
      const hmLake = heightMapEditor(exportTerrainData);
      beds.apply((idx, v) => hmLake.set(idx, v));
      lakePlan.stats.bedPixels = beds.pixels;
      lakePlan.stats.lakeDepths = (beds.lakes || []).slice().sort((p, q) => q.depth - p.depth);
      if (levelWater) {
        // (the whole map's beds on this window: under this chunk's own ground only, its roads and paving kept)
        const Wc = exportTerrainData.width; const Hc = exportTerrainData.height; const wsC = Wc * squareSize;
        const keepIdx = (i) => { const c = i % Wc; const r = (i - c) / Wc; const x = ((c / Wc) - 0.5) * wsC; const y = (0.5 - (r + 1) / Hc) * wsC; return isOnOtherCarriageway(quayIndex, x, y, 0, () => false) || pavedGround(x, y); };
        const planned = levelWater.beds.apply((i, v) => { if (!(v < hmLake.at(i))) return false; hmLake.set(i, v); return true; }, keepIdx);
        lakePlan.stats.bedPixels += planned;
        lakePlan.stats.lakeDepths = [...lakePlan.stats.lakeDepths, ...levelWater.report.map((lk) => ({ ...lk, level: lk.level + levelWater.minHeight - zBase, planned: true }))].sort((p, q) => q.depth - p.depth);
        console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Lake beds from the level's plan: ${lakePlan.lakes.length - ownLakes.length} planned outline(s) here at the whole map's levels, ${planned} bed pixel(s) on this chunk's window; ${ownLakes.length} outline(s) without an OSM id judged here.`);
      }
      if (beds.lakes?.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Lake beds: ${beds.lakes.map((lk) => `${lk.name || 'lake'} ${lk.depth.toFixed(1)} m (${lk.source})`).slice(0, 8).join(', ')}.`);
      for (const lk of beds.lakes || []) {
        console.log(`${BEAMNG_EXPORT_SERVICE_LOG}   ${lk.name || 'lake'}: water level ${Number(lk.level).toFixed(2)} m${lk.river ? ', river area' : ''}${lk.loose ? ', surface not flat (cut by height over the level)' : ''}; `
          + `${lk.wetCells} of ${lk.cells} cell(s) water on a ${Number(lk.cell).toFixed(1)} m grid, ${lk.flawCells} of them dry ground taken for water`
          + `${lk.sheets?.length ? `; second water level(s) at ${lk.sheets.map((z) => z.toFixed(2)).join(', ')} m` : ''}; ${lk.islets || 0} low islet(s) with water all round taken for water (pontoons, boats), ${lk.strays || 0} stray pixel(s) and thin tongue(s) over the water cut with the bed; bed ${lk.depth.toFixed(1)} m deep.`);
      }
      // the sea floor under the sea plane where the survey recorded the
      // water's surface (any terrain choice: a measuring artifact, not shaping)
      const seabed = lowerSeabed({
        heightMap: exportTerrainData.heightMap, width: exportTerrainData.width, height: exportTerrainData.height,
        minHeight: Number(exportTerrainData.minHeight) || 0, worldSize: exportTerrainData.width * squareSize,
      }, exportTerrainData.landCover, -(Number(exportTerrainData.minHeight) || 0) + (Number(seaLevelOffset) || 0), { coarse: !!ex.terrainData?.coarseElevation, coast: coastLinesOf(exportTerrainData, squareSize), piers: pierAreasOf(exportTerrainData, squareSize), keep: (x, y) => isOnOtherCarriageway(quayIndex, x, y, 0, () => false) || pavedGround(x, y) });
      seabed.apply((idx, v) => hmLake.set(idx, v));
      if (seabed.pixels) seaFloor = seabed;
      lakePlan.stats.seabedPixels = seabed.pixels;
      lakePlan.stats.seabedCoarse = !!ex.terrainData?.coarseElevation;
      lakePlan.stats.pierAreaPixels = seabed.pierPixels || 0;
    } catch (err) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Lake beds skipped: ${err?.message || err}`);
      lakePlan = null;
    }
  }

  // Tunnel mouths: the lanes in front of a low box's face no higher than the
  // road going in, whatever was graded over them since
  if (decalRoads.tunnels?.mouth?.size) {
    const hmMouth = heightMapEditor(exportTerrainData);
    let capped = 0;
    for (const [idx, cap] of decalRoads.tunnels.mouth) if (hmMouth.at(idx) > cap + 0.02) { hmMouth.set(idx, cap); capped++; }
    if (capped) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Tunnel mouths: ${capped} grid point(s) brought back down to the road.`);
  }
  // ...and the ground standing in a low box's mouth opened again on the
  // terrain as it is now: the holes were found before the roads' ground was
  // composed, which ran a ramp from the road up to the lid through the first
  // metres of the box (0.3 to 0.9 m of ground across the lane 4 to 8 m in:
  // Tignes, Val Claret and Lavachet)
  {
    const lowBoxes = (decalRoads.tunnels?.tunnels || []).filter((t) => t.gradedCover);
    if (lowBoxes.length) {
      const W = exportTerrainData.width; const Hh = exportTerrainData.height; const hmap = exportTerrainData.heightMap;
      const mh0 = Number(exportTerrainData.minHeight) || 0;
      const holes = new Set(decalRoads.tunnels.holes || []);
      let opened = 0;
      // (past the mouth, ground a hand's width under the ceiling is the lid's:
      // raised onto the roof, not opened: beamngTunnels.js lowBoxSquareAt)
      const raises = new Map();
      const raiseTo = (i, z) => { if (!(raises.get(i) >= z)) raises.set(i, z); };
      for (const t of lowBoxes) {
        const [x0, y0, x1, y1] = tunnelReach(t);
        const c0 = Math.max(0, Math.floor(x0 / squareSize + W / 2) - 1); const c1 = Math.min(W - 2, Math.ceil(x1 / squareSize + W / 2) + 1);
        const r0 = Math.max(1, Math.floor(Hh / 2 - y1 / squareSize) - 1); const r1 = Math.min(Hh - 1, Math.ceil(Hh / 2 - y0 / squareSize) + 1);
        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            const idx = (Hh - 1 - r) * W + c;
            if (holes.has(idx)) continue;
            const x = (c + 0.5 - W / 2) * squareSize; const y = (Hh / 2 - r - 0.5) * squareSize;
            const corners = [hmap[r * W + c], hmap[r * W + c + 1], hmap[(r - 1) * W + c], hmap[(r - 1) * W + c + 1]];
            const what = lowBoxSquareAt(t, x, y, Math.min(...corners) - mh0);
            // (a square with a sidewalk's graded ground at a corner cannot be
            // raised without burying the slab: opened, as before the lid rule)
            const cornerIdx = [r * W + c, r * W + c + 1, (r - 1) * W + c, (r - 1) * W + c + 1];
            const underSidewalk = what?.raise != null && cornerIdx.some((i) => sidewalkGroundIdx.has(i));
            if (what === 'open' || underSidewalk) { holes.add(idx); opened++; t.holes = (t.holes || 0) + 1; }
            else if (what?.raise != null) { const z = what.raise + mh0; raiseTo(r * W + c, z); raiseTo(r * W + c + 1, z); raiseTo((r - 1) * W + c, z); raiseTo((r - 1) * W + c + 1, z); }
          }
        }
      }
      if (raises.size) {
        const hmLid = heightMapEditor(exportTerrainData);
        let raised = 0;
        // (never over a sidewalk's graded ground: a street running along a low
        // box, lower than its roof, had 50 m of sidewalk under up to 1.3 m of
        // ground at Val d'Isère. The squares there stay as they were.)
        for (const [i, z] of raises) if (!sidewalkGroundIdx.has(i) && hmLid.at(i) < z) { hmLid.set(i, z); raised++; }
        if (raised) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Tunnel lids: ${raised} grid point(s) just under a low box's ceiling raised onto its roof.`);
      }
      if (opened) {
        decalRoads.tunnels.holes = [...holes];
        console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Tunnel mouths: ${opened} more square(s) opened inside the low boxes' faces.`);
      }
    }
  }

  // Sports fields graded (terrain shaping on): the ground under each field to
  // its best-fit plane, blended back over FIELD_BLEND_M round it, the roads'
  // ground left (a field on a raw survey's undulations, or a survey older
  // than the field: the turf rolled over the bumps); off, the fields drape
  // on the ground as it is
  if (includeBuildings && shapeExtras) try {
    const feats = exportTerrainData.osmFeatures || [];
    const project = (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0);
    const pitches = planPitches(feats, project, { groundAt: terrainGroundAt(exportTerrainData, squareSize) });
    const graded = gradePitchGround(exportTerrainData, squareSize, pitches);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Sports fields: ${graded.fields} graded flat (${graded.pixels} px).`);
  } catch (err) {
    console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Field grading skipped: ${err?.message || err}`);
  }

  // Drag strips graded smooth: always, the shaping switches notwithstanding
  // (a laser-graded strip; the survey's centimetres of noise under one)
  let dragGrade = null;
  try {
    dragGrade = gradeDragStrips(exportTerrainData, squareSize, groundCarriageways.filter((cw) => cw.highway === 'raceway'));
    if (dragGrade.strips) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Drag strips: ${dragGrade.strips} graded smooth (${dragGrade.pixels} px; bumps ${(dragGrade.before * 100).toFixed(1)} -> ${(dragGrade.after * 100).toFixed(1)} cm rms).`);
  } catch (err) {
    console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Drag strip grading skipped: ${err?.message || err}`);
  }

  // The seams of the export's own terrain edits relaxed (services/terrainSeams.js): the jagged edges where the sea
  // floor, a lake bed, a road's cut or fill or a field meets the surveyed ground, smoothed as the World Editor's "Really
  // smooth" brush does, on the seams only. Held, never moved: roads and their margin (on 2 m lidar or finer the survey's
  // road is near perfect: the user's rule, 2026-11-20; kept on every survey), the ground graded under the paving, a
  // tunnel's own ground and mouths, ground under a deck.
  if (exportTerrainData.heightMap !== sourceHeightMap) try {
    const W = exportTerrainData.width; const H = exportTerrainData.height; const sq = squareSize;
    const onRoadHeld = groundWithRings.length ? buildClearanceIndex(groundWithRings.map((cw) => ({ points: cw.nodes, half: cw.half }))) : null;
    const tube = decalRoads.tunnels?.tube; const holes = decalRoads.tunnels?.holes ? new Set(decalRoads.tunnels.holes) : null;
    const held = (idx) => {
      if (sidewalkGroundIdx.has(idx) || tube?.has(idx) || holes?.has(idx)) return true;
      const r = (idx / W) | 0; const c = idx - r * W;
      const x = (c - W / 2) * sq; const y = (H - 1 - r - H / 2) * sq;
      return !!(onRoadHeld && onRoadHeld(x, y, SEAM_ROAD_MARGIN_M)) || underDeck(x, y, -1e4, 1e4, 0.5);
    };
    // (written straight into the export's heightmap: it differs from the source, so it is the export's own copy)
    // (the sea floor smoothed at any depth: lowered water, not a structure's ground. Held as deep, the sides of a beach's
    // groynes stayed stepped where the floor beside them goes 2 m down: kingst)
    const sm = relaxSeams({ heightMap: exportTerrainData.heightMap, source: sourceHeightMap, width: W, height: H, held, deepOk: (i) => !!seaFloor?.has(i) });
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Terrain seams: ${sm.seam} point(s) where the export's edits meet the surveyed ground, ${sm.band} in the band, `
      + `${sm.held} held (roads, paving, tunnels, under decks), ${sm.deep} in edits deeper than 1.5 m left as built; ${sm.moved} smoothed, up to ${sm.maxChange.toFixed(2)} m (mean ${(sm.meanChange * 100).toFixed(1)} cm), `
      + `${sm.big} by over 1 m${sm.maxAt >= 0 ? `; the most at (${(((sm.maxAt % W) - W / 2) * sq).toFixed(0)}, ${((H - 1 - ((sm.maxAt / W) | 0) - H / 2) * sq).toFixed(0)})` : ''}.`);
  } catch (err) {
    console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Terrain seams skipped: ${err?.message || err}`);
  }
  Object.assign(ex, { pbrResult, lakePlan, seaFloor, dragGrade });
}

export async function exportTerrainFile(ex) {
  const {
    beginStep, size, yield_, pbrResult, exportTerrainData, decalRoads, squareSize, groundWithRings, includeBuildings,
    groundAsModels,
  } = ex;

  beginStep('ter', `Writing the terrain binary (terrain.ter, ${size}×${size} heights + material layers)…`);
  await yield_();
  // Tunnel portals: their terrain squares open (layer 255, Terrain-Files.md
  // "Empty terrain / holes").
  let terLayerMap = pbrResult?.layerMap ?? null;
  // Under a gallery the road is on the ground (the painter leaves tunnel
  // roads out, as under a hill): asphalt there, not grass growing through it
  const asphaltLayer = (pbrResult?.materialNames || []).indexOf('asphalt');
  if (terLayerMap && asphaltLayer >= 0) {
    const n = exportTerrainData.width;
    for (const t of (decalRoads.tunnels?.tunnels || []).filter((q) => q.kind === 'gallery')) {
      // (every half square along the line, not only at its stations: 2 m
      // apart, they left every other row of a 1 m grid as grass, growing
      // in stripes across the road)
      const along = [];
      for (let i = 0; i + 1 < t.line.length; i++) {
        const a = t.line[i]; const b = t.line[i + 1];
        const steps = Math.max(1, Math.ceil(fastHypot(b.x - a.x, b.y - a.y) / (squareSize / 2)));
        for (let k = 0; k < steps; k++) along.push({ x: a.x + ((b.x - a.x) * k) / steps, y: a.y + ((b.y - a.y) * k) / steps, tx: a.tx, ty: a.ty });
      }
      along.push(t.line[t.line.length - 1]);
      for (const p of along) {
        for (let d = -t.W; d <= t.W; d += squareSize / 2) {
          const [x, y] = [p.x + d * p.ty, p.y - d * p.tx];
          const c = Math.round(x / squareSize + n / 2); const r = Math.round(y / squareSize + n / 2);
          if (c >= 0 && c < n && r >= 0 && r < n) terLayerMap[r * n + c] = asphaltLayer;
        }
        // the bank up to the roof on the uphill side: rock, no grass growing up through the roof
        const rockLayer = (pbrResult?.materialNames || []).indexOf('ROCK');
        if (rockLayer >= 0) {
          for (let d = t.W + squareSize / 2; d <= galleryRoofHalf(t); d += squareSize / 2) {
            const u = d * t.uphill;
            const [x, y] = [p.x + u * p.ty, p.y - u * p.tx];
            const c = Math.round(x / squareSize + n / 2); const r = Math.round(y / squareSize + n / 2);
            if (c >= 0 && c < n && r >= 0 && r < n) terLayerMap[r * n + c] = rockLayer;
          }
        }
      }
    }
  }
  // Under every paved road on the ground, asphalt to its drawn edge: ground
  // cover grows by terrain layer, not by what is drawn over it, and the
  // painter's road strips (from OSM) need not match the drawn carriageway
  // (parking lanes, solver widths): grass grew through the road's edges
  if (terLayerMap && asphaltLayer >= 0) {
    const n = exportTerrainData.width;
    const UNPAVED = new Set(['unpaved', 'gravel', 'fine_gravel', 'dirt', 'earth', 'ground', 'grass', 'sand', 'mud', 'compacted', 'pebblestone', 'woodchips']);
    let painted = 0;
    // (a road of snow or ice by its tags keeps the painter's ground, SnowPacked or Ice; a paved road is packed snow, not
    // asphalt, over the segments in permanent snow: osmTerrainMaterials.js buildSnowGround, the rule the painter used)
    const snowPackedLayer = (pbrResult?.materialNames || []).indexOf('SnowPacked');
    const snowGround = snowPackedLayer >= 0 ? buildSnowGround(exportTerrainData, n * squareSize) : null;
    let snowPainted = 0;
    // (Winter Wonderland: Ice under the roads beside mapped water, the grip of the ice drawn over them,
    // winterWonderland.js buildIceNearWater, the rule the road decals go by)
    const iceLayer = (pbrResult?.materialNames || []).indexOf('Ice');
    const iceNear = iceLayer >= 0 ? buildIceNearWater(exportTerrainData, n * squareSize) : null;
    let icePainted = 0;
    for (const cw of groundWithRings) {
      if (UNPAVED.has(String(cw.tags?.surface || '').toLowerCase()) || cw.highway === 'track' || cw.highway === 'path' || winterSurface(cw.tags || {})) continue;
      const nodes = cw.nodes || []; const reach = (cw.half || 3) + ROAD_LAYER_MARGIN_M;
      for (let i = 0; i + 1 < nodes.length; i++) {
        const [ax, ay] = nodes[i]; const [bx, by] = nodes[i + 1];
        const L = fastHypot(bx - ax, by - ay);
        if (L < 1e-6) continue;
        const ux = (bx - ax) / L; const uy = (by - ay) / L;
        const layer = iceNear && iceNear((ax + bx) / 2, (ay + by) / 2) ? iceLayer : snowGround && snowGround((ax + bx) / 2, (ay + by) / 2) ? snowPackedLayer : asphaltLayer;
        for (let s = 0; s <= L; s += squareSize / 2) {
          for (let d = -reach; d <= reach; d += squareSize / 2) {
            const x = ax + ux * s - uy * d; const y = ay + uy * s + ux * d;
            const c = Math.round(x / squareSize + n / 2); const r = Math.round(y / squareSize + n / 2);
            if (c >= 0 && c < n && r >= 0 && r < n && terLayerMap[r * n + c] !== layer) { terLayerMap[r * n + c] = layer; painted++; if (layer === snowPackedLayer) snowPainted++; else if (layer === iceLayer) icePainted++; }
          }
        }
      }
    }
    if (pbrResult) pbrResult.roadLayerPixels = painted;
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Road ground to the drawn edge: ${painted} square(s) painted under paved roads, ${snowPainted} of them packed snow (roads through permanent snow, or every road with Winter Wonderland on), ${icePainted} ice (Winter Wonderland: roads beside mapped water); roads of snow or ice by their tags keep the ground the painter gave them.`);
  }
  const tunnelHoles = decalRoads.tunnels?.holes || [];
  if (tunnelHoles.length > 0) {
    if (!terLayerMap) terLayerMap = new Uint8Array(exportTerrainData.width * exportTerrainData.height);
    // a square opens by its south-west sample; its other corners keep their
    // material, and ground cover grew from them into the opening (a gallery
    // window full of floating grass): rock there, which grows none
    const names = pbrResult?.materialNames || [];
    const bare = [names.indexOf('ROCK'), names.indexOf('asphalt')].find((i) => i >= 0);
    const n = exportTerrainData.width;
    const isHole = new Set(tunnelHoles);
    if (bare !== undefined) {
      for (const k of tunnelHoles) {
        for (const j of [k + 1, k + n, k + n + 1, k - 1, k - n, k - n - 1, k - n + 1, k + n - 1]) {
          if (j >= 0 && j < terLayerMap.length && !isHole.has(j)) terLayerMap[j] = bare;
        }
      }
    }
    for (const k of tunnelHoles) if (k >= 0 && k < terLayerMap.length) terLayerMap[k] = 255;
  }
  // Swimming pools: their terrain squares opened (the pool's walls and floor
  // are the building tiles' mesh, its deck covers the opening's edge); a bare
  // layer under the decks, fountain basins and splash pads (ground cover grew
  // up through them)
  // (the pools and fountains are the building tiles' meshes: none without them)
  if (includeBuildings) try {
    const feats = exportTerrainData.osmFeatures || [];
    const project = (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0);
    const { holes: poolHoles, paved } = poolFootprints(planPools(feats, project, { squareSize, groundAt: terrainGroundAt(exportTerrainData, squareSize) }));
    paved.push(...fountainFootprints(planFountains(feats, project)));
    paved.push(...pitchFootprints(planPitches(feats, project, { groundAt: terrainGroundAt(exportTerrainData, squareSize) })));
    if (poolHoles.length || paved.length) {
      if (!terLayerMap) terLayerMap = new Uint8Array(exportTerrainData.width * exportTerrainData.height);
      // the terrain's own grid: sample (i, j), counted from the south-west
      // corner, at ((i - W/2), (j - W/2)) squares (the TerrainBlock sits at
      // minus half its extent); its layer index j * W + i; a hole flag on it
      // opens the square to its north-east (Terrain-Files.md). (A grid of
      // (W - 1) spans, the heightmap's, drifted a square across the map:
      // ground left along the pools' walls, an opening past a deck.)
      const W = exportTerrainData.width; const H = exportTerrainData.height; const sq = squareSize;
      const at = (i, j) => [(i - W / 2) * sq, (j - H / 2) * sq];
      const box = (ring) => {
        let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
        for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
        return [Math.max(0, Math.floor(x0 / sq + W / 2) - 1), Math.max(0, Math.floor(y0 / sq + H / 2) - 1),
          Math.min(W - 2, Math.ceil(x1 / sq + W / 2) + 1), Math.min(H - 2, Math.ceil(y1 / sq + H / 2) + 1)];
      };
      const names = pbrResult?.materialNames || [];
      const bare = [names.indexOf('asphalt'), names.indexOf('ROCK')].find((i) => i >= 0);
      let barePixels = 0;
      if (bare !== undefined) {
        for (const ring of paved) {
          const [i0, j0, i1, j1] = box(ring);
          for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
            const k = j * W + i;
            if (terLayerMap[k] !== 255 && inRingXY(...at(i, j), ring)) { terLayerMap[k] = bare; barePixels++; }
          }
        }
      }
      // a square opens when it touches the pool (services/pools.js
      // squareOpens), then one square more all round, all under the deck
      let opened = 0;
      const corners = (i, j) => [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
      for (const hole of poolHoles) {
        const [i0, j0, i1, j1] = box(hole.open);
        const open = new Set();
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (squareOpens(corners(i, j), hole)) open.add(j * W + i);
        const grown = new Set(open);
        for (const k of open) {
          const j = Math.floor(k / W); const i = k % W;
          for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
            const ii = i + di; const jj = j + dj;
            if (ii < 0 || ii >= W - 1 || jj < 0 || jj >= H - 1 || grown.has(jj * W + ii)) continue;
            if (corners(ii, jj).every(([x, y]) => inRingXY(x, y, hole.cover))) grown.add(jj * W + ii);
          }
        }
        for (const k of grown) { terLayerMap[k] = 255; opened++; }
      }
      if (pbrResult) { pbrResult.poolHoleSquares = opened; pbrResult.pavedBarePixels = barePixels; }
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Pools: ${poolHoles.length} sunk (${opened} terrain squares opened); ${barePixels} px bare under decks / basins.`);
    }
  } catch (err) {
    console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Pool holes skipped: ${err?.message || err}`);
  }
  // The terrain's range after grading: tunnel trenches and roads sunk under
  // bridges reach below the source's lowest point on flat ground (Deck Park:
  // a 7 m trench, the whole city within 3 m), a portal's backfill over its
  // highest. Encoded from the old minimum they clamped to its floor; the
  // block moves down instead, everything else keeping its height.
  let gradedMin = Infinity; let gradedMax = -Infinity;
  for (const v of exportTerrainData.heightMap) { if (v < gradedMin) gradedMin = v; if (v > gradedMax) gradedMax = v; }
  const terrainBase = Math.min(exportTerrainData.minHeight, gradedMin);
  const terrainTop = Math.max(exportTerrainData.maxHeight, gradedMax);
  const terrainBlockZ = roundTo(terrainBase - exportTerrainData.minHeight, 3);
  const terrainBlockMaxHeight = Math.max(1, Math.ceil(terrainTop - terrainBase));
  const terData = { ...exportTerrainData, minHeight: terrainBase, maxHeight: terrainTop };
  // (the ground as models: terrain.ter is the small flat anchor terrain, GROUND_ANCHOR_SIZE a side, the first terrain
  // material over all of it)
  // (a chunk of a level with one real terrain (options.levelTerrainChunk, services/chunkedExport.js): the merge
  // writes the level's terrain.ter from every chunk's heights and layers, so the chunk's own file is the anchor too)
  const levelChunk = ex.options?.levelTerrainChunk === true;
  const anchorTer = groundAsModels || levelChunk
    ? { width: GROUND_ANCHOR_SIZE, height: GROUND_ANCHOR_SIZE, heightMap: new Float32Array(GROUND_ANCHOR_SIZE * GROUND_ANCHOR_SIZE), minHeight: 0, maxHeight: 1 }
    : null;
  const { blob: terBlob } = await exportTer(anchorTer || terData, {
    layerMap: anchorTer ? null : terLayerMap,
    materialNames: anchorTer ? [(pbrResult?.materialNames ?? ['DefaultMaterial'])[0]] : (pbrResult?.materialNames ?? null),
  });
  if (anchorTer && levelChunk && !groundAsModels) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Terrain: this chunk's terrain.ter is the flat ${GROUND_ANCHOR_SIZE}×${GROUND_ANCHOR_SIZE} anchor; its ${size}×${size} heights and material layers go to the merge, which writes the level's one terrain (services/levelTerrain.js).`);
  else if (anchorTer) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Anchor terrain: terrain.ter is a flat ${GROUND_ANCHOR_SIZE}×${GROUND_ANCHOR_SIZE} placeholder, ${(GROUND_ANCHOR_SIZE * GROUND_ANCHOR_SQUARE_M).toFixed(1)} m a side, ${GROUND_ANCHOR_DEPTH_M} m under the spawn (the game draws DecalRoads only while a TerrainBlock exists; the map screen frames its box with the roads); the ground itself is models.`);
  Object.assign(ex, { terLayerMap, terrainBase, terrainBlockZ, terrainBlockMaxHeight, terData, terBlob });
}

export async function exportHeightmapPicture(ex) {
  const { beginStep, size, yield_, terData } = ex;

  // (a chunk of a level with one real terrain: the merge writes the level's heightmap picture; the chunk's would be
  // dropped, so it is the anchor's, a few hundred bytes)
  if (ex.options?.levelTerrainChunk === true) {
    beginStep('heightmap', 'Heightmap PNG: left to the merge (a chunk of a level with one terrain)…');
    ex.heightmapBlob = await generateHeightmapPng({ width: GROUND_ANCHOR_SIZE, height: GROUND_ANCHOR_SIZE, heightMap: new Float32Array(GROUND_ANCHOR_SIZE * GROUND_ANCHOR_SIZE), minHeight: 0, maxHeight: 1 }, GROUND_ANCHOR_SIZE);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Heightmap PNG: none of its own (a chunk; the merge writes the level's)`);
    return;
  }
  beginStep('heightmap', `Encoding the 16-bit heightmap PNG (${size}×${size})…`);
  await yield_();
  ex.heightmapBlob = await generateHeightmapPng(terData, size);
}

export async function exportThumbnail(ex) {
  const {
    beginStep, yield_, previewTitle, levelDisplayName, chunkCore, exportTerrainData, seamBlend, squareSize, seamRoads,
    seamDebug, requestedLevelName, groundAsModels, terLayerMap, pbrResult, footprint, groundKeepSquare,
    groundMaxError, includeBackdrop, backdropElevationSource, size, terrainBase, terrainBlockMaxHeight, worldSize,
    backdropGpxzApiKey, terrainBlockZ, backdropImagery, backdropStitchLimit, options, report, reusedSteps, levelName,
    dragGrade, includeBuildings, decalRoads, groundCarriageways, liftedBuildings,
  } = ex;

  beginStep('thumbnail', 'Rendering the level preview thumbnail…');
  await yield_();
  ex.previewBlob = await generatePreviewBlob(previewTitle || levelDisplayName);
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Thumbnail: the MapNG card with the level's name (${PREVIEW_W}×${PREVIEW_H}); no satellite image.`);

  // (experimental) the ground as models: from the finished heights and the painted surfaces, holes included
  let groundModels = null;
  // (a chunk: its core's squares only; square (i, j), j from the south, is in when its middle is: the square lies
  // between rows j and j + 1 from the south, so its middle is N - j - 0.5 squares from the north edge)
  const chunkSquareFilter = (keep) => {
    if (!Array.isArray(chunkCore)) return keep;
    const N = exportTerrainData.width;
    return (i, j) => { const px = i + 0.5; const py = N - j - 0.5; const inCore = px >= chunkCore[0] && px < chunkCore[2] && py >= chunkCore[1] && py < chunkCore[3]; return inCore && (!keep || keep(i, j)); };
  };
  // a chunk: its ground blended toward its finished neighbours along their shared edges, so the ground models meet
  // exactly; dz kept for what stands on that ground (roads, objects, trees: toNDJSON and the forest)
  if (seamBlend?.target && seamBlend?.weight && exportTerrainData.heightMap.length === seamBlend.target.length) {
    const hm = exportTerrainData.heightMap; const T = seamBlend.target; const Wt = seamBlend.weight; const N = exportTerrainData.width;
    const delta = new Float32Array(hm.length); let moved = 0; let maxD = 0; let over5 = 0;
    for (let k = 0; k < hm.length; k++) {
      const w = Wt[k]; if (!(w > 0) || !Number.isFinite(T[k])) continue;
      const d = (T[k] - hm[k]) * w; hm[k] += d; delta[k] = d; moved++; if (Math.abs(d) > maxD) maxD = Math.abs(d); if (Math.abs(d) > 0.05) over5++;
    }
    const sqC = squareSize;
    // (x, y, z): how far what stands at (x, y) moves with the ground. Given its height z, only what stood ON the
    // ground moves (within SEAM_ON_GROUND_M of it, fading out over SEAM_OFF_GROUND_M): a road in a tunnel or on a
    // deck, a bridge's or a tunnel's model keep their heights, which the ground over or under them never set. (Every
    // road node moved with the ground: a tunnel road held at its neighbour's height stepped 5.9 m at the seam where
    // the two chunks' ground over it differed.)
    const zBase = exportTerrainData.minHeight; const moves = { ground: 0, part: 0, off: 0 }; const roadsHeld = !!seamRoads;
    exportState.chunkZAdjust = (x, y, z) => {
      const fx = Math.max(0, Math.min(N - 1.001, x / sqC + N / 2)); const fy = Math.max(0, Math.min(N - 1.001, N / 2 - 1 - y / sqC));   // (row r from the north is at (N / 2 - 1 - r) squares: the game's grid)
      const c0 = Math.floor(fx); const r0 = Math.floor(fy); const tx = fx - c0; const ty = fy - r0;
      const at = (a) => a[r0 * N + c0] * (1 - tx) * (1 - ty) + a[r0 * N + c0 + 1] * tx * (1 - ty) + a[(r0 + 1) * N + c0] * (1 - tx) * ty + a[(r0 + 1) * N + c0 + 1] * tx * ty;
      const d = at(delta);
      if (!Number.isFinite(z) || d === 0) return d;
      const off = Math.abs(z - (at(hm) - d - zBase));
      let f = off <= SEAM_ON_GROUND_M ? 1 : Math.max(0, 1 - (off - SEAM_ON_GROUND_M) / SEAM_OFF_GROUND_M);
      // (with the neighbours' road heights handed on, a road is already at the neighbour's height where the neighbour
      // has the say: not moved there. A street on a lid over
      // the neighbour's tunnel trench was taken 1.5 to 4.8 m down into the trench at the seam.)
      // (only what is at a neighbour's road height there: a path or a gutter laid on this chunk's own ground follows
      // the ground, as before; held all the same they stepped up to 2 m where four chunks meet)
      // (... and not moved at all, anywhere in the band: a tunnel road in its open cutting, 17 m from a join, was
      // lifted 4.3 m onto the neighbour's ground over the tunnel for 12 m)
      if (roadsHeld && seamRoads.heldAt(x, y, z + zBase)) f = 0;
      if (Math.abs(d) > 0.05) { if (f >= 1) moves.ground++; else if (f > 0) moves.part++; else moves.off++; }
      return d * f;
    };
    exportState.chunkZAdjust.moves = moves;
    seamDebug?.({ levelName: requestedLevelName, N, delta, weight: Wt, target: T, core: chunkCore });
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: seam blend after the terrain steps: ${moved} grid point(s) brought exactly onto the finished neighbours' heights, at most ${maxD.toFixed(3)} m, ${over5} of them by more than 5 cm (what this chunk's own terrain steps changed near the seam after it started on the neighbours' ground); roads, objects and trees standing on that ground move with it (a road in a tunnel or on a deck and a structure's model keep their heights), sidewalk and rail models built before this step do not.`);
  }
  if (groundAsModels) {
    beginStep('ground', 'Building the ground as models…');
    await yield_();
    const t0 = performance.now();
    groundModels = await generateGroundModelDAEs(exportTerrainData, squareSize, {
      layerMap: terLayerMap, materialNames: pbrResult?.materialNames, materialDefs: pbrResult?.materialDefs, keepSquare: chunkSquareFilter(footprint?.keepSquare || groundKeepSquare), maxError: groundMaxError,
      // (the edge wall stands where the level's ground ends, not where a chunk hands over to its neighbour)
      isLevelEdge: (i, j) => { const keep = footprint?.keepSquare || groundKeepSquare; return !keep || !keep(i, j); },
    });
    const gs = groundModels.summary;
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Ground edge: ${gs.skirtTriangles ? `${formatNumber(gs.skirtTriangles, 0)} triangles of wall, ${gs.skirtM} m down from the ground's cut edge (drawn only, no collision)` : 'no edge to wall in (none of this part\'s ground ends at the level\'s edge)'}.`);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Ground models: ${groundModels.tiles.length} tiles of ${gs.tile} squares, ${formatNumber(gs.triangles, 0)} triangles (${formatNumber((100 * gs.triangles) / Math.max(1, gs.fullTriangles), 1)}% of the full grid's ${formatNumber(gs.fullTriangles, 0)}), within ${gs.maxError} m of every grid point; full resolution kept at tile edges, holes and surface changes; ${gs.refinePasses} re-split pass(es) to hold the bound; ${gs.holeTriangles} triangle(s) left open at holes, ${gs.outsideTriangles} outside the grid or the shape; surfaces: ${groundModels.groundModels.join(', ') || 'none'}; ${formatNumber((performance.now() - t0) / 1000, 1)} s.`);
    for (const t of groundModels.tiles) console.log(`${BEAMNG_EXPORT_SERVICE_LOG}   ground_${t.key}: ${formatNumber(t.triangles, 0)} triangles, ${formatNumber((t.data.size ?? t.data.length ?? 0) / 1e6, 1)} MB.`);
  }

  // The surrounding backdrop is terrain too: built here, with the terrain
  // stage, from the finished heights (terrain.ter is written). It ran after
  // the trees, under "Planting nature" on the progress card.
  let backdropDaeBlob = null;
  let backdropTextureFiles = [];
  let backdropMaterialNames = [];
  let backdropDiagnostics = null;
  let backdropHeights = null;
  if (includeBackdrop && isTurned(exportTerrainData.bounds)) {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Backdrop: asked for, left out: the map is turned (${exportTerrainData.bounds.angle} degrees) and the surrounding tiles are still cut north-up (services/surroundingTiles.js); the level ends at the map's edge.`);
  } else if (includeBackdrop) {
    // (its tiles are in the download cache: the export's data step fetched them)
    beginStep('backdrop', `Building the surrounding backdrop (${backdropElevationSource === 'global30m' ? 'global 30 m' : backdropElevationSource.toUpperCase()} elevation + satellite imagery, 8 tiles)…`);
    await yield_();
    // The backdrop reads the map's footprint, its source and the terrain's
    // border (the seam strips): kept in the step cache by those, a re-export
    // that changed something else (trees, a name) reuses it
    const border = new Uint16Array(4 * size);
    for (let i = 0; i < size; i++) {
      const q = (idx) => Math.max(0, Math.min(65535, Math.floor((exportTerrainData.heightMap[idx] - terrainBase) * (65536 / terrainBlockMaxHeight))));
      border[i] = q(i); border[size + i] = q((size - 1) * size + i); border[2 * size + i] = q(i * size); border[3 * size + i] = q(i * size + size - 1);
    }
    const backdropKey = stepHash('backdrop', BACKDROP_CODE(), exportTerrainData.bounds, size, squareSize, worldSize, backdropElevationSource,
      backdropElevationSource === 'gpxz' ? String(backdropGpxzApiKey || '').length : 0, terrainBlockZ, terrainBlockMaxHeight, border,
      JSON.stringify(backdropImageryFetch({ quality: backdropImagery, bounds: exportTerrainData.bounds, stitchLimit: backdropStitchLimit })));
    const { value: backdropResult, reused: backdropReused } = await cachedStep(options.stepCache || null, backdropKey, () => generateTerrainBackdropDAE(exportTerrainData, worldSize, {
      elevationSource: backdropElevationSource,
      gpxzApiKey: backdropGpxzApiKey,
      imagery: backdropImagery,
      stitchLimit: backdropStitchLimit,
      onProgress: (text, fraction) => report(`Backdrop: ${String(text).replace(/\.\.\.$/, '…')}`, fraction),
      // (the terrain's border as terrain.ter encodes it, for the seam strips)
      seam: {
        width: size, height: size, squareSize,
        zAt: (i, r) => {
          const h = exportTerrainData.heightMap[r * size + i];
          const q = Math.max(0, Math.min(65535, Math.floor((h - terrainBase) * (65536 / terrainBlockMaxHeight))));
          return terrainBlockZ + (q * terrainBlockMaxHeight) / 65536;
        },
      },
    }));
    if (backdropReused) {
      reusedSteps.push('backdrop');
      report('Backdrop: the same as the last export\'s (nothing it reads changed)', 1);
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Backdrop reused from the last export (step cache).`);
    }
    backdropDaeBlob = backdropResult?.daeBlob ?? null;
    backdropTextureFiles = backdropResult?.textureFiles ?? [];
    backdropMaterialNames = backdropResult?.materialNames ?? [];
    backdropDiagnostics = backdropResult?.diagnostics ?? null;
    backdropHeights = backdropResult?.heights ?? null;
  }

  // The level ZIP, open from here: the big model files (building and sidewalk tiles) go in as each step makes
  // them, compressed in the background, and only their names and places are kept; held as text until the
  // end, a dense downtown's tiles were the export's memory peak (28 GB at 8 km, scratch/memprobe).
  const zip = new JSZip();
  // Entry sizes for the compression progress (JSZip keeps none it exposes).
  const zipEntryBytes = new Map();
  const addZipFile = zip.file.bind(zip);
  const entryDate = zipEntryDate();
  // Big entries compressed as they come, natively and in the background: a
  // city's model text (7 GB at 8 km) freed as the export goes on, not all
  // held for the zip at the end (its memory peak) and compressed then.
  const zipCompressor = await createZipCompressor(JSZip).catch(() => null);
  const EAGER_ZIP_BYTES = 1024 * 1024;
  // (arguments passed on as given: zip.file(name) alone reads an entry)
  zip.file = (...args) => {
    let bytes = 0;
    if (args.length > 1 && typeof args[0] === 'string') {
      bytes = byteSizeOf(args[1]);
      zipEntryBytes.set(args[0], bytes);
      args[2] = { date: entryDate, ...(args[2] || {}) };
    }
    const out = addZipFile(...args);
    if (zipCompressor && bytes >= EAGER_ZIP_BYTES) zipCompressor.add(zip.files[args[0]]);
    return out;
  };
  const base = `levels/${levelName}`;
  const toZipBinary = async (value) => {
    if (!value) return value;
    if (value instanceof Uint8Array || value instanceof ArrayBuffer) return value;
    if (typeof value.arrayBuffer === 'function') {
      return new Uint8Array(await value.arrayBuffer());
    }
    return value;
  };
  let osmDaeBlob = null;
  let buildingTileDaes = [];
  const buildingReport = { dragGrade };
  if (includeBuildings) {
    const damCount = (decalRoads.structureGraph?.dams || []).length;
    beginStep('buildings', `Building textured 3D buildings (${(exportTerrainData.osmFeatures || []).filter((f) => f.type === 'building').length} OSM footprints${damCount ? `, ${damCount} dam${damCount === 1 ? '' : 's'}` : ''})…`);
    await yield_();
    const buildingInputs = {
      raceways: groundCarriageways.filter((cw) => cw.highway === 'raceway'),
      gateRoads: gateWaysOf(exportTerrainData, groundCarriageways, squareSize),
      // (the dams the roads were pinned to: one crest for the road and the concrete)
      dams: decalRoads.structureGraph?.dams || null,
      replace: liftedBuildings,
      // (the optional texture pack, as the building step reads it: which sets there are and their sizes)
      texturePack: packForBuilding(options.buildingTexturePack),
      // (the built tunnels' tubes: a building mapped over one opens its walls over the tube)
      tubes: tunnelTubes(decalRoads.tunnels?.tunnels),
    };
    // (kept in the step cache by the shaped terrain and these: a re-export
    // that changed only trees or a name reuses the buildings)
    const stepCode = options.stepCodeVersion || STEP_CODE_BUILD;
    const buildingsKey = stepCode ? stepHash('buildings', STEP_CACHE_VERSION, stepCode, terrainFingerprint(exportTerrainData), worldSize, jsonOf(buildingInputs)) : null;
    // (each tile into the zip as its worker hands it over, compressed in the background; the step keeps only
    // its name, place and, for the step cache, its compressed bytes: services/zipCompress.js packedOf / putPacked)
    // (a line under the progress bar for each part, the bar by how long each took on a dense 8 km downtown)
    const BUILDING_PARTS = {
      choose: ['Choosing which buildings to build…', 0],
      tiles: ['Building 3D buildings: {done} of {n} groups…', 0.05],
      extras: ['Building fountains, pools, fields and stands…', 0.85],
      pack: ['Putting the building models into the level…', 0.93],
    };
    const buildingPart = (key, v = {}) => {
      const [text, at] = BUILDING_PARTS[key] || [];
      if (text && ex.currentStep?.phase === 'buildings') report(text.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? ''), at + (key === 'tiles' && v.n ? 0.8 * (v.done / v.n) : 0));
    };
    const tileName = (key) => `${base}/map_assets/custom_assets/osm_objects/buildings/bld_${key}.dae`;
    const onTile = zipCompressor ? (t) => {
      // (the model text comes as a Blob, which JSZip reads in Node only as bytes: handed over as their promise)
      const isBlob = typeof Blob !== 'undefined' && t.data instanceof Blob;
      zip.file(tileName(t.key), isBlob ? t.data.arrayBuffer().then((b) => new Uint8Array(b)) : t.data);
      if (isBlob) zipEntryBytes.set(tileName(t.key), t.data.size);
      zipCompressor.add(zip.files[tileName(t.key)]);
      return { key: t.key, origin: t.origin, handedOver: true };
    } : null;
    const { value: built, reused: buildingsReused } = await cachedStep(options.stepCache || null, buildingsKey, async () => {
      const stats = { dragGrade };
      const out = await generateOSMObjectsDAE(exportTerrainData, worldSize, stats, { ...buildingInputs, onTile, onStatus: buildingPart });
      let tiles = out?.tiles || [];
      if (onTile && tiles.some((t) => t.handedOver)) {
        buildingPart('pack');
        await zipCompressor.drain();
        let unpacked = 0;
        tiles = await Promise.all(tiles.map(async (t) => {
          if (!t.handedOver) return t;
          const kept = await zipCompressor.keepableOf(zip.files[tileName(t.key)]);
          if (!kept.packed) unpacked++;
          return { key: t.key, origin: t.origin, ...kept, inZip: true };
        }));
        console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Building tiles kept for the step cache: ${tiles.length - unpacked} compressed, ${unpacked} as plain bytes (small or not compressed).`);
      }
      return out ? { data: out.data || null, tiles, report: stats } : { data: null, tiles: [], report: stats };
    });
    const osm = built;
    Object.assign(buildingReport, built?.report || {});
    {
      // (for the report, written before the level's files: the sets used and what their files weigh)
      const pack = options.buildingTexturePack; const used = Object.keys(built?.report?.stats?.packSets || {}).filter((id) => pack?.sets?.[id]);
      buildingReport.texturePack = pack ? { quality: pack.quality || null, version: pack.version || null, sets: used.length, bytes: used.reduce((n, id) => n + pack.sets[id].files.reduce((m, f) => m + (f.size || 0), 0), 0) } : null;
    }
    if (buildingsReused) { reusedSteps.push('buildings'); console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Buildings reused from the last export (step cache).`); }
    osmDaeBlob = osm?.data || null;
    buildingTileDaes = [];
    for (const t of osm?.tiles || []) {
      const name = tileName(t.key);
      // (put in already as it was made; from the step cache: its compressed bytes, or its text)
      if (!(t.inZip && !buildingsReused && zip.files[name])) {
        if (t.packed && zipCompressor) { zipCompressor.putPacked(zip, name, t.packed); zipEntryBytes.set(name, t.packed.size); }
        else if (t.data) { zip.file(name, await toZipBinary(t.data)); zipCompressor?.add(zip.files[name]); }
      }
      buildingTileDaes.push({ key: t.key, origin: t.origin });
    }
    buildingReport.tiles = buildingTileDaes.length;
  } else {
    await yield_();
  }
  Object.assign(ex, {
    groundModels, backdropDaeBlob, backdropTextureFiles, backdropMaterialNames, backdropDiagnostics, backdropHeights,
    zip, zipEntryBytes, zipCompressor, base, toZipBinary, osmDaeBlob, buildingTileDaes, buildingReport,
  });
}
