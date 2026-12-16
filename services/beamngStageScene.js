// The level's scene tree: every object written into its folder of the MissionGroup.
// Stages of the level export (runBeamNGLevelExport in exportBeamNGLevel.js runs them in order). Each takes
// what it needs from the export's shared object and leaves on it what later stages need.
import { winterSnowfall, buildSnowfallObject } from './winterWonderland.js';
import { viewDistanceMeters, fogDensityFor } from './viewDistance.js';
import { appendAll } from './keepInPlace.js';
import {
  buildLampGlowDAE, lampGlowMaterialDef, LAMP_GLOW_SHAPE, buildFloodGlowDAE, floodGlowMaterialDef, FLOOD_GLOW_SHAPE,
} from './lampGlow.js';
import { validateBeamNGZipStructure } from './beamngExportConformance.js';
import { getGlobalEnvironmentMap } from './beamngBiomeCatalog.js';
import {
  roundTo, BEAMNG_EXPORT_SERVICE_LOG, generatePersistentId, rotationMatrixFromYaw,
} from './beamngExportBase.js';
import { toNDJSON, writeSimGroupTree } from './beamngLevelFiles.js';
import {
  GROUND_ANCHOR_SIZE, GROUND_ANCHOR_SQUARE_M, GROUND_ANCHOR_DEPTH_M, groundAnchorPosition, GROUND_MODEL_DIR,
  groundModelMaterialDefs,
} from './beamngGroundModels.js';
import { GRASS_CLUMP_DIR } from './grassClumps.js';
import { ZIP_FILE_COST_S, ZIP_MB_COST_S } from './beamngExportReport.js';

export async function exportSceneTree(ex) {
  const {
    zip, base, forestFiles, groundCoverObjects, barrierFolderItems, signObjects, streetFurnitureObjects,
    trafficSignalObjects, trafficCalmingObjects, fuelStationObjects, carportObjects, garageLightObjects, decalRoads,
    parkingStopObjects = [],
    tunnelGroups, linkRegistry, levelName, buildingReport, toZipBinary, fuelStationFacilities, options, worldSize,
    useUniversalCubemap, biome, center, skyDate, civilTime, cloudObjects, groundModels, halfExtent, terrainBlockZ,
    squareSize, terrainBlockMaxHeight, size, terrainBinaryVirtualPath, pbrResult, minimapImageRel, buildingTileDaes,
    osmDaeBlob, sidewalkTileDaes, bridgeDaes, railways, powerWireDaes, backdropDaeBlob, mapngFlagFiles,
    mapngFlagPosition, waterObjects, managedForestItemData, spawnPlan, maxHeight, zipEntryBytes,
  } = ex;

  // ── main/items.level.json ──────────────────────────────────────────────────
  zip.file(`${base}/main/items.level.json`,
    toNDJSON([{ class: 'SimGroup', name: 'MissionGroup', persistentId: generatePersistentId() }])
  );

  // ── main/MissionGroup/items.level.json ─────────────────────────────────────
  const missionGroupItems = [
    { __parent: 'MissionGroup', class: 'SimGroup', name: 'sky_and_sun', persistentId: generatePersistentId() },
    { __parent: 'MissionGroup', class: 'SimGroup', name: 'level_objects', persistentId: generatePersistentId() },
    { __parent: 'MissionGroup', class: 'SimGroup', name: 'PlayerDropPoints', persistentId: generatePersistentId() },
    { __parent: 'MissionGroup', class: 'SimGroup', name: 'AIWaypointsGroup', persistentId: generatePersistentId() },
    { __parent: 'MissionGroup', class: 'SimGroup', name: 'AIDecalWaypointsGroup', persistentId: generatePersistentId() },
    { __parent: 'MissionGroup', class: 'SimGroup', name: 'CameraBookmarks', persistentId: generatePersistentId() },
    { __parent: 'MissionGroup', class: 'SimGroup', name: 'Water', persistentId: generatePersistentId() },
    ...((forestFiles.length > 0 || groundCoverObjects.length > 0) ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'vegetation',
      persistentId: generatePersistentId(),
    }] : []),
    ...(barrierFolderItems.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'barriers',
      persistentId: generatePersistentId(),
    }] : []),
    ...(signObjects.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'signs',
      persistentId: generatePersistentId(),
    }] : []),
    ...(streetFurnitureObjects.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'street_furniture',
      persistentId: generatePersistentId(),
    }] : []),
    ...(trafficSignalObjects.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'traffic_signals',
      persistentId: generatePersistentId(),
    }] : []),
    ...(trafficCalmingObjects.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'traffic_calming',
      persistentId: generatePersistentId(),
    }] : []),
    ...(fuelStationObjects.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'gasStations',
      persistentId: generatePersistentId(),
    }] : []),
    ...(carportObjects.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'carports',
      persistentId: generatePersistentId(),
    }] : []),
    ...(parkingStopObjects.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'parking_stops',
      persistentId: generatePersistentId(),
    }] : []),
    ...(garageLightObjects.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'garage_lights',
      persistentId: generatePersistentId(),
    }] : []),
    ...(decalRoads.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'Decal_Roads',
      persistentId: generatePersistentId(),
    }] : []),
    ...(tunnelGroups.items.length > 0 ? [{
      __parent: 'MissionGroup',
      class: 'SimGroup',
      name: 'tunnels',
      persistentId: generatePersistentId(),
    }] : []),
  ];
  zip.file(`${base}/main/MissionGroup/items.level.json`, toNDJSON(missionGroupItems));

  const rewriteForLinks = (value) => linkRegistry.rewriteObjectPathsDeep(value);
  const rewrittenBarrierFolderItems = rewriteForLinks(barrierFolderItems);
  const rewrittenSignObjects = rewriteForLinks(signObjects);

  // ── main/MissionGroup/barriers/items.level.json ─────────────────────────
  if (barrierFolderItems.length > 0) {
    zip.file(`${base}/main/MissionGroup/barriers/items.level.json`, toNDJSON(rewrittenBarrierFolderItems));
  }

  // ── main/MissionGroup/signs/items.level.json ────────────────────────────
  // Native BeamNG sign meshes (TSStatic + .link) for OSM stop/give_way nodes.
  if (signObjects.length > 0) {
    zip.file(`${base}/main/MissionGroup/signs/items.level.json`, toNDJSON(rewrittenSignObjects));
  }

  // ── main/MissionGroup/street_furniture/items.level.json ─────────────────
  // Native lamp/bench TSStatics + nightLight PointLights for OSM
  // street_lamp/bench nodes. rewriteForLinks registers .link files for the
  // level-scoped meshes (core /art/shapes paths pass through untouched).
  if (streetFurnitureObjects.length > 0) {
    // each street lamp's glow seen from afar at night (lampGlow.js): one
    // shared shape at the lamp head, night emissive, no collision
    const glowObjects = streetFurnitureObjects
      .filter((o) => o.class === 'SpotLight' && o.nightLight === '1' && /^(street_lamp|pole_lamp)/.test(o.name))
      .map((l) => ({
        __parent: 'street_furniture', class: 'TSStatic', name: `lamp_glow_${l.name.replace(/_light$/, '')}`, persistentId: generatePersistentId(),
        shapeName: `/levels/${levelName}/map_assets/custom_assets/lamp_glow/${LAMP_GLOW_SHAPE}`,
        position: [l.position[0], l.position[1], roundTo(l.position[2] - 0.15, 3)],
        collisionType: 'None', decalType: 'None', nightEmissive: '1',
        nightEmissiveColor: [1, 0.86, 0.66, 1], instanceColor: [0, 0, 0, 1],
      }));
    // a floodlight's bank of lamps, night only
    const floodGlows = (buildingReport.sportsGlows || []).map((g) => ({
      __parent: 'street_furniture', class: 'TSStatic', name: `flood_glow_${g.i}`, persistentId: generatePersistentId(),
      shapeName: `/levels/${levelName}/map_assets/custom_assets/lamp_glow/${FLOOD_GLOW_SHAPE}`,
      position: [roundTo(g.x, 3), roundTo(g.y, 3), roundTo(g.z, 3)], rotationMatrix: rotationMatrixFromYaw(g.yaw), scale: [g.scale, g.scale, g.scale],
      collisionType: 'None', decalType: 'None', nightEmissive: '1',
      nightEmissiveColor: [0.9, 0.95, 1, 1], instanceColor: [0, 0, 0, 1],
    }));
    if (floodGlows.length) {
      const dae = buildFloodGlowDAE();
      if (dae) {
        zip.file(`${base}/map_assets/custom_assets/lamp_glow/${FLOOD_GLOW_SHAPE}`, await toZipBinary(dae));
        appendAll(streetFurnitureObjects, floodGlows);
      }
    }
    if (glowObjects.length || floodGlows.length) {
      const flood = floodGlowMaterialDef(); const lamp = lampGlowMaterialDef();
      zip.file(`${base}/map_assets/custom_assets/lamp_glow/main.materials.json`, JSON.stringify({ [lamp.name]: lamp, [flood.name]: flood }, null, 2));
    }
    if (glowObjects.length) {
      const glowDae = buildLampGlowDAE();
      if (glowDae) {
        zip.file(`${base}/map_assets/custom_assets/lamp_glow/${LAMP_GLOW_SHAPE}`, await toZipBinary(glowDae));
        appendAll(streetFurnitureObjects, glowObjects);
        ex.lampGlowCount = glowObjects.length;
        console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Lamp glows: ${ex.lampGlowCount} (night only, seen from afar)`);
      }
    }
    zip.file(`${base}/main/MissionGroup/street_furniture/items.level.json`, toNDJSON(rewriteForLinks(streetFurnitureObjects)));
  }

  // ── main/MissionGroup/traffic_signals/items.level.json ──────────────────
  // Signal posts + heads; each head names its signals.json instance
  // (signalInstance) so core_trafficSignals lights it with the AI's phase.
  if (trafficSignalObjects.length > 0) {
    zip.file(`${base}/main/MissionGroup/traffic_signals/items.level.json`, toNDJSON(rewriteForLinks(trafficSignalObjects)));
  }

  if (garageLightObjects.length > 0) {
    zip.file(`${base}/main/MissionGroup/garage_lights/items.level.json`, toNDJSON(garageLightObjects));
  }

  // ── main/MissionGroup/carports/items.level.json ─────────────────────────
  if (carportObjects.length > 0) {
    zip.file(`${base}/main/MissionGroup/carports/items.level.json`, toNDJSON(rewriteForLinks(carportObjects)));
  }

  // ── main/MissionGroup/parking_stops/items.level.json ────────────────────
  if (parkingStopObjects.length > 0) {
    zip.file(`${base}/main/MissionGroup/parking_stops/items.level.json`, toNDJSON(rewriteForLinks(parkingStopObjects)));
  }

  // ── main/MissionGroup/traffic_calming/items.level.json ──────────────────
  // Speed bumps / cushions (Driver Training modules) and humps / tables
  // (Gridmap pieces); rewriteForLinks registers their .link files.
  if (trafficCalmingObjects.length > 0) {
    zip.file(`${base}/main/MissionGroup/traffic_calming/items.level.json`, toNDJSON(rewriteForLinks(trafficCalmingObjects)));
  }

  // ── main/MissionGroup/gasStations/items.level.json + facilities ──────────
  // Working fuel/charging stations: BeamNGGameplayArea + BeamNGPointOfInterest
  // pairs (the in-world pumps) plus the facilities file that ties them together
  // so the engine actually refuels vehicles (Fuel-Station-Setup.md).
  if (fuelStationObjects.length > 0) {
    // rewriteForLinks rewrites the ECA mesh shapeNames and registers .link files.
    zip.file(`${base}/main/MissionGroup/gasStations/items.level.json`, toNDJSON(rewriteForLinks(fuelStationObjects)));
    zip.file(
      `${base}/facilities/facilities.facilities.json`,
      JSON.stringify({ gasStations: fuelStationFacilities }, null, 2)
    );
  }

  // ── main/MissionGroup/Decal_Roads/items.level.json ────────────────────────
  if (decalRoads.length > 0) {
    writeSimGroupTree(zip, `${base}/main/MissionGroup/Decal_Roads`, decalRoads);
  }

  // ── main/MissionGroup/tunnels/… ─────────────────────────────────────────
  // One SimGroup per tunnel: tube pieces + portals, ceiling lights (wcusa
  // fixture, .link registered by rewriteForLinks), Zones / Portals / ambience.
  if (tunnelGroups.items.length > 0) {
    zip.folder(`${base}/main/MissionGroup/tunnels`);
    writeSimGroupTree(zip, `${base}/main/MissionGroup/tunnels`, rewriteForLinks(tunnelGroups.items));
  }


  // Base maps include these groups even when empty.
  zip.file(
    `${base}/main/MissionGroup/AIWaypointsGroup/items.level.json`,
    ''
  );
  zip.file(`${base}/main/MissionGroup/AIDecalWaypointsGroup/items.level.json`, '');

  const skyAndSunItems = [
      {
        __parent: 'sky_and_sun',
        class: 'LevelInfo',
        name: 'theLevelInfo',
        persistentId: generatePersistentId(),
        canvasClearColor: [0, 0, 0, 1],
        fogAtmosphereHeight: 1000,
        fogDensity: fogDensityFor(viewDistanceMeters(options?.viewDistance, worldSize)),
        fogDensityOffset: 0,
        globalEnviromentMap: useUniversalCubemap
          ? 'cubemap_Universal_cubemap_reflection'
          : getGlobalEnvironmentMap(biome),
        gravity: -9.81,
        nearClip: 0.1,
        // (the export panel's View distance: services/viewDistance.js)
        visibleDistance: viewDistanceMeters(options?.viewDistance, worldSize),
        // Depth bias tuned with visibleDistance to keep DecalRoad markings from
        // z-fighting the terrain (LevelInfo.md §decalBias).
        decalBias: 0.0005,
        // Global audio environment + attenuation model (LevelInfo.md). The engine
        // falls back to AudioAmbienceDefault if unset; declare it explicitly.
        soundAmbience: 'AudioAmbienceDefault',
        soundDistanceModel: 'Logarithmic',
        // Time→temperature curve in °C (noon=0, midnight=0.5, wraps at 1).
        temperatureCurveC: [0, 16, 0.25, 22, 0.5, 13, 0.75, 11, 1, 16],
      },
      {
        __parent: 'sky_and_sun',
        class: 'TimeOfDay',
        name: 'tod',
        persistentId: generatePersistentId(),
        startTime: 0.15,
        time: 0.15,
        play: false,
        latitude: roundTo(center.lat, 6),
        longitude: roundTo(center.lng, 6),
        ...skyDate,
        // (the docs' own example writes it as text)
        ...(civilTime ? { utcOffset: String(civilTime.utcOffset) } : {}),
      },
      {
        __parent: 'sky_and_sun',
        class: 'ScatterSky',
        name: 'sunsky',
        persistentId: generatePersistentId(),
        ambientScaleGradientFile: 'art/sky_gradients/default/gradient_ambient.png',
        colorizeGradientFile: 'art/sky_gradients/default/gradient_colorize.png',
        enableFogFallBack: false,
        fogScaleGradientFile: 'art/sky_gradients/default/gradient_fog.png',
        shadowDistance: 1500,
        skyBrightness: 40,
        sunScaleGradientFile: 'art/sky_gradients/default/gradient_sunscale.png',
        texSize: 2048,
      },
      ...cloudObjects,
  ];
  const rewrittenSkyAndSunItems = rewriteForLinks(skyAndSunItems);

  // ── main/MissionGroup/sky_and_sun/items.level.json ───────────────────────
  zip.file(`${base}/main/MissionGroup/sky_and_sun/items.level.json`, toNDJSON(rewrittenSkyAndSunItems));

  // ── main/MissionGroup/level_objects/items.level.json ──────────────────────
  // TerrainBlock referencing the .ter file and the PBR material texture set.
  // - squareSize:        real-world meters per terrain grid square
  // - maxHeight:         elevation range in meters (maps ter 0→65535 to 0→maxHeight)
  // - baseTexSize:       resolution of the base color texture (matches satellite pixel size)
  // - terrainFile:       leading-slash path (BeamNG vanilla convention)
  // - materialTextureSet: links to the TerrainMaterialTextureSet for PBR atlas sizing
  // - minimapImage:      left empty; filled in by the World Editor when a minimap is baked
  //
  // TSStatic (optional): OSM 3D objects DAE, placed at world origin.
  // The DAE geometry is already in BeamNG world-space — no rotation or scale
  // needed on the TSStatic. Collada up_axis is declared Z_UP in the file.
  const levelObjectItems = [{
    __parent: 'level_objects',
    class: 'TerrainBlock',
    name: 'theTerrain',
    persistentId: generatePersistentId(),
    // (the ground as models: the anchor terrain, flat and small, out of sight under the spawn: GROUND_ANCHOR_SIZE)
    position: groundModels ? groundAnchorPosition(ex.spawnPosition) : [-halfExtent, -halfExtent, terrainBlockZ],
    squareSize: groundModels ? GROUND_ANCHOR_SQUARE_M : squareSize,
    maxHeight: groundModels ? 1 : terrainBlockMaxHeight,
    baseTexSize: groundModels ? GROUND_ANCHOR_SIZE : size,
    terrainFile: terrainBinaryVirtualPath,
    materialTextureSet: pbrResult?.textureSetName ?? '',
    // Point the terrain block's minimap at the base color texture (north-up
    // top-down). BeamNG convention: leading "levels/…", no leading slash.
    minimapImage: `levels/${levelName}/${minimapImageRel}`,
  }];

  // (experimental) the ground models: one TSStatic a tile at the origin (their points are in level coordinates), the
  // visible mesh its collision and what decals lie on
  if (groundModels) {
    for (const t of groundModels.tiles) {
      zip.file(`${base}/${GROUND_MODEL_DIR}/ground_${t.key}.dae`, await toZipBinary(t.data));
      levelObjectItems.push({
        __parent: 'level_objects',
        class: 'TSStatic',
        name: `ground_${t.key}`,
        persistentId: generatePersistentId(),
        position: [0, 0, 0],
        shapeName: `/levels/${levelName}/${GROUND_MODEL_DIR}/ground_${t.key}.dae`,
        collisionType: 'Collision Mesh',
        decalType: 'Collision Mesh',
        prebuildCollisionData: 0,
        useInstanceRenderData: true,
      });
    }
    const terrainDefs = new Map(Object.values(pbrResult?.materialDefs || {}).filter((d) => d?.internalName).map((d) => [d.internalName, d]));
    zip.file(`${base}/${GROUND_MODEL_DIR}/main.materials.json`, JSON.stringify(groundModelMaterialDefs(levelName, groundModels.groundModels, terrainDefs, worldSize), null, 2));
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Ground models written: ${groundModels.tiles.length} TSStatic(s) in level_objects; the TerrainBlock is only the small flat anchor at ${groundAnchorPosition(ex.spawnPosition).map((v) => v.toFixed(1)).join(', ')} (${GROUND_ANCHOR_DEPTH_M} m under the spawn).`);
  }

  // the building tiles: lit windows at night as the old single shape had them
  for (const t of buildingTileDaes) {
    levelObjectItems.push({
      __parent: 'level_objects',
      class: 'TSStatic',
      name: `buildings_${t.key}`,
      persistentId: generatePersistentId(),
      position: [roundTo(t.origin[0], 3), roundTo(t.origin[1], 3), 0],
      shapeName: `/levels/${levelName}/map_assets/custom_assets/osm_objects/buildings/bld_${t.key}.dae`,
      collisionType: 'Collision Mesh',
      decalType: 'Collision Mesh',
      prebuildCollisionData: 0,
      useInstanceRenderData: true,
      instanceColor: [0, 0, 0, 1],
      nightEmissive: '1',
      nightEmissiveColor: '255 214 160',
    });
  }

  if (osmDaeBlob) {
    levelObjectItems.push({
      __parent: 'level_objects',
      class: 'TSStatic',
      name: 'osm_objects',
      persistentId: generatePersistentId(),
      position: [0, 0, 0],
      shapeName: `/levels/${levelName}/map_assets/custom_assets/osm_objects/osm_objects.dae`,
      collisionType: 'Collision Mesh',
      decalType: 'Collision Mesh',
      prebuildCollisionData: 0,
      useInstanceRenderData: true,
      // lit windows at night (beamngBuildings.js NIGHT_WINDOWS): the
      // environment sets instanceColor to this warm interior light at dusk
      instanceColor: [0, 0, 0, 1],
      nightEmissive: '1',   // (a string, as official levels write it: JSON true or 1 is dropped)
      nightEmissiveColor: '255 214 160',
    });
  }



  // Curbs collide; decals don't project onto them (edge blends stay on the ground).
  for (const t of sidewalkTileDaes) {
    levelObjectItems.push({
      __parent: 'level_objects',
      class: 'TSStatic',
      name: `sidewalks_${t.key}`,
      persistentId: generatePersistentId(),
      position: [0, 0, 0],
      shapeName: `/levels/${levelName}/map_assets/custom_assets/sidewalks/sidewalks_${t.key}.dae`,
      collisionType: 'Collision Mesh',
      decalType: 'None',
      prebuildCollisionData: 0,
      useInstanceRenderData: true,
    });
  }

  // Bridge decks, two objects per bridge, both colliding: the road surface,
  // which the road decals project onto, and the rest (parapets, sides,
  // girders, piers), which they must not smear down (decalType: None).
  for (const { key, origin, data, deckData, extras } of bridgeDaes) {
    if (data) {
      levelObjectItems.push({
        __parent: 'level_objects',
        class: 'TSStatic',
        name: `bridge_${key}`,
        persistentId: generatePersistentId(),
        position: origin,
        shapeName: `/levels/${levelName}/map_assets/custom_assets/bridges/bridge_${key}.dae`,
        collisionType: 'Collision Mesh',
        decalType: 'None',
        prebuildCollisionData: 0,
        useInstanceRenderData: true,
      });
    }
    for (const e of extras || []) {
      levelObjectItems.push({
        __parent: 'level_objects', class: 'TSStatic', name: `bridge_${key}_${e.kind}`, persistentId: generatePersistentId(), position: origin,
        shapeName: `/levels/${levelName}/map_assets/custom_assets/bridges/bridge_${key}_${e.kind}.dae`,
        collisionType: 'Collision Mesh', decalType: 'None', prebuildCollisionData: 0, useInstanceRenderData: true,
      });
    }
    if (deckData) {
      levelObjectItems.push({
        __parent: 'level_objects',
        class: 'TSStatic',
        name: `bridge_${key}_deck`,
        persistentId: generatePersistentId(),
        position: origin,
        shapeName: `/levels/${levelName}/map_assets/custom_assets/bridges/bridge_${key}_deck.dae`,
        collisionType: 'Collision Mesh',
        prebuildCollisionData: 0,
        useInstanceRenderData: true,
      });
    }
  }

  // Railway track, one object per tile (railTrack.js): ballast and rails
  // collide; no decal projects onto it.
  for (const { key, origin } of railways?.daes || []) {
    levelObjectItems.push({
      __parent: 'level_objects', class: 'TSStatic', name: `railway_track_${key}`, persistentId: generatePersistentId(), position: origin,
      shapeName: `/levels/${levelName}/map_assets/custom_assets/railways/track_${key}.dae`,
      collisionType: 'Collision Mesh', decalType: 'None', prebuildCollisionData: 0, useInstanceRenderData: true,
    });
  }

  // Strings of Christmas lights (Winter Wonderland): one object per tile.
  for (const { key } of ex.winterLightDaes || []) {
    levelObjectItems.push({
      __parent: 'level_objects', class: 'TSStatic', name: `winter_lights_${key}`, persistentId: generatePersistentId(), position: [0, 0, 0],
      shapeName: `/levels/${levelName}/map_assets/custom_assets/winter/lights_${key}.dae`,
      collisionType: 'None', decalType: 'None', useInstanceRenderData: true,
    });
  }

  // (the frozen lakes' ice, to drive on; the Christmas props; the falling snow)
  for (const { key } of ex.winterIceDaes || []) {
    levelObjectItems.push({
      __parent: 'level_objects', class: 'TSStatic', name: `winter_ice_${key}`, persistentId: generatePersistentId(), position: [0, 0, 0],
      shapeName: `/levels/${levelName}/map_assets/custom_assets/winter/ice_${key}.dae`,
      collisionType: 'Visible Mesh', decalType: 'Visible Mesh', useInstanceRenderData: true,
    });
  }
  (ex.winterDecor || []).forEach((d, i) => {
    levelObjectItems.push({
      __parent: 'level_objects', class: 'TSStatic', name: `winter_${d.kind}_${i}`, persistentId: generatePersistentId(),
      position: d.pos.map((v) => roundTo(v, 3)), rotationMatrix: rotationMatrixFromYaw((d.yaw * Math.PI) / 180), scale: [d.scale, d.scale, d.scale].map((v) => roundTo(v, 3)),
      shapeName: d.shape, collisionType: 'Collision Mesh', decalType: 'None', useInstanceRenderData: true,
    });
  });
  if (winterSnowfall(options)) levelObjectItems.push({ __parent: 'level_objects', persistentId: generatePersistentId(), ...buildSnowfallObject() });

  // Overhead wires, one object per tile so the engine culls them by tile.
  for (const { key } of powerWireDaes) {
    levelObjectItems.push({
      __parent: 'level_objects',
      class: 'TSStatic',
      name: `power_wires_${key}`,
      persistentId: generatePersistentId(),
      position: [0, 0, 0],
      shapeName: `/levels/${levelName}/map_assets/custom_assets/power_lines/wires_${key}.dae`,
      collisionType: 'None',
      decalType: 'None',
      useInstanceRenderData: true,
    });
  }

  if (backdropDaeBlob) {
    levelObjectItems.push({
      __parent: 'level_objects',
      class: 'TSStatic',
      name: 'terrain_backdrop',
      persistentId: generatePersistentId(),
      position: [0, 0, 0],
      shapeName: `/levels/${levelName}/map_assets/custom_assets/terrain_backdrop/terrain_backdrop.dae`,
      // (drivable: the DAE has no collision mesh, so the default "Collision Mesh"
      // left it with none; ~260k triangles in all, cheap enough as its own)
      collisionType: 'Visible Mesh',
      decalType: 'Visible Mesh',
      useInstanceRenderData: true,
    });
  }

  if (mapngFlagFiles.length > 0) {
    levelObjectItems.push({
      __parent: 'level_objects',
      class: 'TSStatic',
      name: 'mapng_flag_marker',
      persistentId: generatePersistentId(),
      position: mapngFlagPosition,
      shapeName: `/levels/${levelName}/map_assets/custom_assets/mapng_flag/flagng.dae`,
      useInstanceRenderData: true,
    });
  }

  const rewrittenLevelObjectItems = rewriteForLinks(levelObjectItems);
  const rewrittenWaterObjects = linkRegistry.rewriteObjectPathsDeep(waterObjects, { textures: true });

  zip.file(`${base}/main/MissionGroup/level_objects/items.level.json`,
    toNDJSON(rewrittenLevelObjectItems)
  );

  zip.file(`${base}/main/MissionGroup/Water/items.level.json`,
    toNDJSON(rewrittenWaterObjects)
  );

  const vegetationItems = [
    ...(forestFiles.length > 0 ? [{
      __parent: 'vegetation',
      class: 'Forest',
      name: 'theForest',
      persistentId: generatePersistentId(),
      lodReflectScalar: 0,
    }, {
      // Global directional wind so placed forest items actually sway (Forest.md
      // §ForestWindEmitter). Without an active emitter the trees are static —
      // base levels always ship one. radialEmitter:false makes it level-wide so
      // position is irrelevant. Values are deliberately gentle: the wind sim
      // runs every frame for every visible forest item, and the original
      // strength-1 / gustFrequency-3 / turbulenceFrequency-2 combination kept
      // GPUs/CPUs working hard near dense tree coverage.
      __parent: 'vegetation',
      class: 'ForestWindEmitter',
      name: 'forest_wind',
      persistentId: generatePersistentId(),
      position: [0, 0, 0],
      windEnabled: true,
      radialEmitter: false,
      strength: 0.3,
      gustStrength: 0.15,
      gustFrequency: 0.5,
      gustYawAngle: 5,
      gustYawFrequency: 1,
      turbulenceStrength: 0.1,
      turbulenceFrequency: 0.5,
    }] : []),
    ...groundCoverObjects,
  ];
  const rewrittenVegetationItems = rewriteForLinks(vegetationItems);
  const rewrittenManagedForestItemData = rewriteForLinks(managedForestItemData);

  if (vegetationItems.length > 0) {
    zip.file(`${base}/main/MissionGroup/vegetation/items.level.json`, toNDJSON(rewrittenVegetationItems));
    if (forestFiles.length > 0) {
      zip.file(`${base}/art/forest/managedItemData.json`, JSON.stringify(rewrittenManagedForestItemData, null, 2));
      for (const forestFile of forestFiles) {
        zip.file(`${base}/${forestFile.path}`, forestFile.contents);
      }
      // grass on models: the clump models and their materials (services/grassClumps.js)
      if (ex.grassClumps?.daes?.length) {
        for (const d of ex.grassClumps.daes) zip.file(`${base}/${GRASS_CLUMP_DIR}/${d.name}.dae`, await toZipBinary(d.data));
        zip.file(`${base}/${GRASS_CLUMP_DIR}/main.materials.json`, JSON.stringify(ex.grassClumps.materialDefs, null, 2));
      }
    }
  }

  const linkFiles = linkRegistry.getLinkFiles();
  if (linkFiles.length > 0) {
    for (const linkFile of linkFiles) {
      zip.file(linkFile.path, linkFile.contents);
    }
  }

  // ── main/MissionGroup/PlayerDropPoints/items.level.json ───────────────────
  // Spawn position: midpoint of nearest road to terrain center (or center
  // fallback), 3 m above the terrain surface at that point.
  // rotationMatrix: 9-element flat row-major matrix aligning the vehicle with
  // the road tangent direction at the spawn point.
  // The user's points add a sphere each (spawnPlan, by info.json); the
  // default one is always spawn_default.
  const playerDropPointItems = spawnPlan.spheres.map((sp) => ({
      __parent: 'PlayerDropPoints',
      class: 'SpawnSphere',
      dataBlock: 'SpawnSphereMarker',
      name: sp.name,
      persistentId: generatePersistentId(),
      position: sp.position,
      rotationMatrix: sp.rotationMatrix,
      radius: 5,
    }));

  zip.file(`${base}/main/MissionGroup/PlayerDropPoints/items.level.json`, toNDJSON(playerDropPointItems));

  // ── main/MissionGroup/CameraBookmarks/items.level.json ─────────────────────
  // Editor camera bookmarks (CameraBookmark.md; every official level ships a
  // CameraBookmarks group). One bookmark frames the whole map from the south,
  // one frames the spawn area — useful starting viewpoints for first-time
  // editing and screenshot workflows. Matrices: row0=right, row1=forward,
  // row2=up; forward tilted down toward +Y (north).
  const PITCH_DOWN_45 = [1, 0, 0, 0, 0.707107, -0.707107, 0, 0.707107, 0.707107];
  const PITCH_DOWN_30 = [1, 0, 0, 0, 0.866025, -0.5, 0, 0.5, 0.866025];
  const cameraBookmarkItems = [
    {
      __parent: 'CameraBookmarks',
      class: 'CameraBookmark',
      dataBlock: 'CameraBookmarkMarker',
      name: 'map_overview',
      internalName: 'map_overview',
      persistentId: generatePersistentId(),
      position: [0, roundTo(-worldSize * 0.35, 1), roundTo(maxHeight + worldSize * 0.35, 1)],
      rotationMatrix: PITCH_DOWN_45,
    },
    {
      __parent: 'CameraBookmarks',
      class: 'CameraBookmark',
      dataBlock: 'CameraBookmarkMarker',
      name: 'spawn_area',
      internalName: 'spawn_area',
      persistentId: generatePersistentId(),
      position: [
        ex.spawnPosition[0],
        roundTo(ex.spawnPosition[1] - 25, 1),
        roundTo(ex.spawnPosition[2] + 15, 1),
      ],
      rotationMatrix: PITCH_DOWN_30,
    },
  ];
  zip.file(`${base}/main/MissionGroup/CameraBookmarks/items.level.json`, toNDJSON(cameraBookmarkItems));

  // NOTE: no main.level.json is written. The modern `main/` folder tree is the
  // preferred level entry point (Level-Metadata.md §Level discovery); official
  // levels ship only `main/`. The legacy monolithic file used to be emitted as a
  // "fallback" but drifted from the folder tree (it lacked Decal_Roads, roads,
  // and AIWaypointsGroup), risking a silently degraded level if a loader ever
  // preferred it over `main/`.

  validateBeamNGZipStructure(zip, base, {
    requiresVegetation: vegetationItems.length > 0,
    requiresBarriers: barrierFolderItems.length > 0,
    requiresSigns: signObjects.length > 0,
    requiresDecalRoads: decalRoads.length > 0,
    groundAsModels: !!groundModels,
  });

  // JSZip's percent counts files, so one 1 GB terrain.ter held it at 5 %
  // for over a minute: weigh each entry by its cost (per file + per MB).
  const zipEntries = Object.values(zip.files).filter((f) => !f.dir);
  const entryCost = (name) => ZIP_FILE_COST_S + ((zipEntryBytes.get(name) || 0) / 1048576) * ZIP_MB_COST_S;
  const zipTotalBytes = zipEntries.reduce((n, f) => n + (zipEntryBytes.get(f.name) || 0), 0);
  const zipTotalCost = zipEntries.reduce((n, f) => n + entryCost(f.name), 0);
  Object.assign(ex, { zipEntries, entryCost, zipTotalBytes, zipTotalCost });
}
