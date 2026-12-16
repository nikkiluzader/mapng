// A level's saved export options (its desktop project, or mapng.json) put
// back into the export panel's stored settings, for "Modify" in My Levels:
// the panel reads these when it appears, so after the level's terrain is
// generated again the export panel shows exactly what the level was made
// with, ready to change. Keys: components/panels/ExportPanel.vue.
import { setBaseTexture } from '../composables/useBaseTexture.js';
import { reloadTerrainSettings } from '../composables/useTerrainMode.js';
import { reloadContentSettings } from '../composables/useBuildContent.js';
import { reloadLevelSetup } from '../composables/useLevelSetup.js';
import { sanitizeContentOff, sanitizeExcludeTags } from './buildContent.js';
import { viewDistanceChoice } from './viewDistance.js';
import { sanitizeTreeKindsOff, sanitizeTreeModelsOff, sanitizeTreeSwaps } from './beamngTrees.js';

export const PENDING_LEVEL_NAME_KEY = 'mapng_pendingLevelName';

const SHAPE_EDITS = [
  ['shapeRoads', 'mapng_beamNGShapeRoads'],
  ['shapeBridges', 'mapng_beamNGShapeBridges'],
  ['shapeOverpasses', 'mapng_beamNGShapeOverpasses'],
  ['shapeTunnels', 'mapng_beamNGShapeTunnels'],
  ['shapeExtras', 'mapng_beamNGShapeExtras'],
  ['shapeDetail', 'mapng_beamNGShapeDetail'],
];

/** The localStorage entries the export panel would hold for these options. */
export function exportSettingsFor(options = {}) {
  const on = (v) => String(v !== false);
  const out = {
    mapng_beamNGPbrSource: options.pbrSource === 'none' ? 'none' : 'osm',
    mapng_beamNGRoadType: options.roadType === 'none' ? 'none' : 'decal',
    mapng_beamNGBackdropSource: options.includeBackdrop ? (options.backdropElevationSource || 'global30m') : 'off',
    mapng_beamNGIncludeBuildings: on(options.includeBuildings),
    mapng_beamNGIncludeWater: on(options.includeWater),
    mapng_beamNGIncludeTrees: on(options.includeTrees),
    mapng_beamNGForestDensity: ['light', 'normal', 'dense', 'veryDense'].includes(options.forestDensity) ? options.forestDensity : 'normal',
    mapng_beamNGViewDistance: String(viewDistanceChoice(options.viewDistance)),
    mapng_beamNGIncludeRocks: on(options.includeRocks),
    mapng_beamNGSafeCaps: on(options.safeCaps),
    mapng_beamNGAssumeParking: String(options.assumeParking === true),   // (off unless switched on)
    mapng_beamNGFollowSurvey: String(options.roadsFollowSurvey !== false),   // (on unless switched off)
    mapng_beamNGLevelPaths: String(options.levelPaths === true),   // (off unless switched on)
    mapng_beamNGWinterWonderland: String(options.winterWonderland === true),   // (an extra: off unless switched on)
    mapng_beamNGWinterIcyRoads: String(options.winterIcyRoads !== false),   // (its parts: on unless switched off)
    mapng_beamNGWinterSnowfall: String(options.winterSnowfall !== false),
    mapng_beamNGBundleOsm: String(options.bundleOsm !== false),   // (on unless switched off)
    mapng_beamNGDecalSidewalks: String(options.sidewalkStyle === 'decal'),
    mapng_beamNGCurbHeight: ['standard', 'low', 'flush'].includes(options.curbHeight) ? options.curbHeight : 'standard',
    mapng_beamNGIncludeBridges: on(options.includeBridges),
    mapng_beamNGIncludeTunnels: on(options.includeTunnels),
    mapng_beamNGLidarDecks: on(options.lidarDecks),
    // (newer options: a level saved before them keeps the defaults)
    mapng_beamNGBuildingTextures: ['1k', '2k'].includes(options.buildingTextures) ? options.buildingTextures : 'off',
    mapng_beamNGRoadSurface: options.roadSurface === 'hero' ? 'hero' : 'decal',
    mapng_beamNGGroundModels: String(options.groundAsModels === true),
    mapng_beamNGBackdropImagery: typeof options.backdropImagery === 'string' && options.backdropImagery ? options.backdropImagery : 'standard',
  };
  // What to build: the features off beyond the seven above, and the OSM tags left out one by one
  const OWN_KEYS = new Set(['roadSurfaces', 'buildings', 'trees', 'rocks', 'bridges', 'tunnels']);
  out.mapng_beamNGContentOff = JSON.stringify(sanitizeContentOff(options.contentOff).filter((id) => !OWN_KEYS.has(id)));
  out.mapng_beamNGExcludeTags = JSON.stringify(sanitizeExcludeTags(options.excludeTags));
  out.mapng_beamNGTreeKindsOff = JSON.stringify(sanitizeTreeKindsOff(options.treeKindsOff));
  out.mapng_beamNGTreeSwaps = JSON.stringify(sanitizeTreeSwaps(options.treeSwaps));
  out.mapng_beamNGTreeModelsOff = JSON.stringify(sanitizeTreeModelsOff(options.treeModelsOff));
  if (Number.isFinite(Number(options.seaLevelOffset))) out.mapng_beamNGSeaLevelOffset = String(Number(options.seaLevelOffset));
  // Terrain edits: none, all, or the chosen ones
  const edits = SHAPE_EDITS.map(([k]) => options[k] !== false);
  out.mapng_beamNGShapeTerrain = on(options.shapeTerrain);
  out.mapng_beamNGShapeMode = options.shapeTerrain === false ? 'none' : edits.every(Boolean) ? 'all' : 'custom';
  SHAPE_EDITS.forEach(([, key], i) => { out[key] = String(edits[i]); });
  return out;
}

// Set when settings that ask for a backdrop are applied (a level's, a share code's):
// the one case where a new terrain does not start with the backdrop off.
export const BACKDROP_APPLIED_KEY = 'mapng_beamNGBackdropApplied';

/** Store the options for the export panel, and the level's name for its name box. */
export function applyExportSettings(options = {}, levelName = '') {
  for (const [key, value] of Object.entries(exportSettingsFor(options))) {
    try { localStorage.setItem(key, value); } catch { /* private mode */ }
  }
  // (a level's own backdrop is asked for: the export panel keeps it for the next terrain,
  // where it otherwise starts every terrain with the backdrop off)
  try {
    if (options.includeBackdrop) localStorage.setItem(BACKDROP_APPLIED_KEY, '1'); else localStorage.removeItem(BACKDROP_APPLIED_KEY);
  } catch { /* private mode */ }
  // (the level's terrain edits: the Terrain choice reads them back)
  reloadTerrainSettings();
  reloadContentSettings();
  // (the Setup step's choices are one shared state: read back from what was just stored, composables/useLevelSetup.js)
  reloadLevelSetup();
  // (a touched-up texture isn't kept with the level: its source look instead)
  const base = options.baseTexture === 'painted' ? 'hybrid' : options.baseTexture;
  if (base) setBaseTexture(base);
  const name = String(levelName || options.levelName || '').trim();
  try {
    if (name) localStorage.setItem(PENDING_LEVEL_NAME_KEY, name);
    else localStorage.removeItem(PENDING_LEVEL_NAME_KEY);
  } catch { /* private mode */ }
}
