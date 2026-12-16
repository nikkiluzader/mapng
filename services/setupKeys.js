// The Setup step's choices as stored (components/panels/SetupStep.vue): kept by Reset (services/resetApp.js), as
// the user asked (2026-12-03): they are made once and should survive starting over. tests/resetApp.test.mjs keeps
// this list in step with composables/useLevelSetup.js.
export const SETUP_STORAGE_KEYS = [
  'mapng_workflow',                                                              // what is being made
  // Terrain (composables/useTerrainMode.js): the choice and, for Custom, its edits
  'mapng_terrain_mode', 'mapng_beamNGShapeMode', 'mapng_beamNGShapeTerrain', 'mapng_beamNGShapeRoads', 'mapng_beamNGShapeBridges',
  'mapng_beamNGShapeOverpasses', 'mapng_beamNGShapeTunnels', 'mapng_beamNGShapeExtras', 'mapng_beamNGShapeDetail',
  'mapng_genGroundFilter', 'mapng_genLowerWater', 'mapng_genSmoothRoads',
  // the level's look
  'mapng_beamNGBaseTexture', 'mapng_gameTextureBlend', 'mapng_gameTextureGround', 'mapng_beamNGBuildingTextures', 'mapng_beamNGPbrSource', 'mapng_beamNGViewDistance',
  // what to build: the preset (Basic) and the features it switches (Advanced: composables/useBuildContent.js), forest density
  'mapng_beamNGBasicPreset', 'mapng_beamNGContentOff', 'mapng_beamNGContentDefaultsOff', 'mapng_beamNGExcludeTags', 'mapng_beamNGRoadType', 'mapng_beamNGIncludeBuildings',
  'mapng_beamNGIncludeTrees', 'mapng_beamNGIncludeRocks', 'mapng_beamNGIncludeBridges', 'mapng_beamNGIncludeTunnels', 'mapng_beamNGIncludeWater', 'mapng_beamNGForestDensity',
  // roads and the map's lines
  'mapng_beamNGRoadSurface', 'mapng_beamNGDecalSidewalks', 'mapng_beamNGCurbHeight', 'mapng_beamNGAssumeParking', 'mapng_beamNGWinterWonderland', 'mapng_beamNGWinterIcyRoads', 'mapng_beamNGWinterSnowfall', 'mapng_beamNGFollowSurvey', 'mapng_beamNGLevelPaths', 'mapng_beamNGLidarDecks',
  'mapng_measureRoadWidths', 'mapng_osmLinesAsDrawn', 'mapng_pavedAreasRounded',
  // surroundings and limits
  'mapng_beamNGBackdropSource', 'mapng_beamNGBackdropImagery', 'mapng_beamNGSafeCaps', 'mapng_beamNGBundleOsm', 'mapng_beamNGGroundModels', 'mapng_beamNGChunkMode',
];
