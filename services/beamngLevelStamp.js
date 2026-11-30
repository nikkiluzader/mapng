// mapng.json: the MapNG version, area, size and settings a level was made with.
// Moved out of exportBeamNGLevel.js unchanged.
import { sanitizePoints } from './spawnPoints.js';

/**
 * Generate a complete BeamNG level .zip from terrainData and center coordinates.
 *
 * ZIP structure:
 *   {levelName}.zip/
 *   └── levels/{levelName}/
 *       ├── info.json
 *       ├── map.json
 *       ├── signals.json
 *       ├── main.decals.json
 *       ├── main.forestbrushes4.json
 *       ├── mainLevel.lua
 *       ├── preview.png
 *       ├── terrain.terrain.json
 *       ├── art/terrains/
 *       │   ├── terrain.ter
 *       │   ├── terrain.terrainheightmap.png
 *       │   ├── terrain.png
 *       │   └── main.materials.json        (TerrainMaterial + TerrainMaterialTextureSet)
 *       ├── art/shapes/                    (present when OSM features or backdrop exist)
 *       │   ├── osm_objects.dae            (buildings, street furniture — optional)
 *       │   ├── terrain_backdrop.dae       (surrounding terrain mesh — optional)
 *       │   └── main.materials.json        (Materials for all DAEs in this folder)
 *       └── main/
 *           └── MissionGroup/
 *               ├── items.level.json
 *               ├── sky_and_sun/items.level.json
 *               ├── level_objects/items.level.json
 *               ├── PlayerDropPoints/
 *               │   └── items.level.json
 *               ├── AIWaypointsGroup/items.level.json
 *               ├── AIDecalWaypointsGroup/items.level.json
 *               ├── Water/items.level.json
 *               └── vegetation/items.level.json (optional)
 *
 * @param {object} terrainData
 * @param {object} center        — { lat, lng }
 * @param {object} [options]
 * @param {string}  [options.baseTexture='hybrid']         — 'none' | 'hybrid' | 'satellite' | 'osm' | 'game' | 'painted'
 * @param {boolean} [options.includeBuildings=true]         — include generated OSM 3D objects (.dae)
 * @param {boolean} [options.includeSidewalks=true]         — raised curbs + sidewalks along drawn roads (.dae)
 * @param {boolean} [options.includeBackdrop=false]         — fetch and include surrounding terrain backdrop DAE
 * @param {boolean} [options.includeWater=true]             — emit native BeamNG inland water objects
 * @param {boolean} [options.includeNativeBarriers=true]    — emit native BeamNG TSStatic barrier objects from OSM barriers into MissionGroup/barriers
 * @param {boolean} [options.includeTrees=true]             — emit native BeamNG tree and bush forest instances
 * @param {boolean} [options.includeRocks=false]            — emit native BeamNG rock forest instances
 * @param {string}  [options.biomeId]                      — BeamNG official level biome id
 * @param {string}  [options.levelName]                     — custom user-facing/generated level name
 * @param {string}  [options.country]                       — optional BeamNG traffic country key (e.g. levels.common.country.usa)
 * @param {boolean} [options.rightHandDrive]                — set true for left-side road traffic behavior
 * @param {'osm'|'image'|'none'} [options.pbrSource='osm'] — layer map source: 'osm' uses OSM polygon data,
 *   'image' is accepted for backward compatibility and falls back to OSM inference, 'none' disables PBR materials.
 *   Legacy boolean option `generatePbrMaterials` is still accepted for backward compatibility.
 * @param {number}  [options.seaLevelOffset=0]              — offset in meters applied to exported sea-level WaterPlane Z
 * @param {'decal'|'none'} [options.roadType='decal'] — 'decal' writes layered DecalRoads (the
 *   only road system); 'none' writes no roads. Legacy 'architect' / 'mesh' mean 'decal'.
 */
// The export options worth keeping in mapng.json: plain settings only (no
// callbacks, keys, images or big data)
const STAMP_SKIP_OPTIONS = /^(on[A-Z]|.*(ApiKey|Key|Token|Secret)$|treeSpeciesMix$|appVersion$|platform$)/;

function stampOptions(options) {
  const out = {};
  for (const [k, v] of Object.entries(options || {})) {
    if (STAMP_SKIP_OPTIONS.test(k)) continue;
    if (v == null || ['string', 'number', 'boolean'].includes(typeof v)) out[k] = v;
    else if (Array.isArray(v) && v.length <= 32 && v.every((x) => x == null || ['string', 'number', 'boolean'].includes(typeof x))) out[k] = v;
  }
  // (the spawn and quicktravel points are objects, kept by name: Rebuild and
  // Modify in the desktop levels sidebar read them back from here)
  const points = sanitizePoints(options?.points);
  if (points.length) out.points = points;
  return out;
}

/** levels/<name>/mapng.json: the level's maker, version, area and settings. */
export function mapngLevelStamp({ terrainData, center, options = {}, levelName, worldSize }) {
  const td = terrainData || {};
  return {
    generator: 'MapNG',
    format: 1,
    appVersion: options.appVersion || null,
    platform: options.platform || 'web',
    build: typeof __BUILD_HASH__ !== 'undefined' ? __BUILD_HASH__ : null,
    buildTime: typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : null,
    exportedAt: new Date().toISOString(),
    levelName,
    center: center ? { lat: Number(center.lat), lng: Number(center.lng) } : null,
    bounds: td.bounds || null,
    resolution: td.width || null,
    metersPerPixel: td.processingMetersPerPixel || 1,
    sizeMeters: Math.round((worldSize || 0) * 100) / 100,
    elevationSource: options.elevationSource || (td.sourceGeoTiffs?.source ?? null),
    options: stampOptions(options),
  };
}
