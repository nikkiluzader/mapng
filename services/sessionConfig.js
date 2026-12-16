// The whole control panel as one shareable config: the data part (location,
// area, elevation source ... : services/runConfiguration.js, schemaVersion 1)
// plus `export`, every export-panel setting. Older MapNG versions read the
// data part and ignore `export`. Never holds keys or tokens.
//
// Shared three ways: as JSON (Save / Load), as a one-line code
// "mapng:1:<deflated base64url>" (Copy / Paste, Ctrl+V on the map, export and
// crash reports), and as a short send code (worker/shareCodes.js).
import { PERSONAL_STORAGE_KEYS, withoutPersonal } from './personalKeys.js';
import { sanitizePoints, pointLabel } from './spawnPoints.js';
import { sanitizeContentOff, sanitizeExcludeTags, PRESET_IDS } from './buildContent.js';
import { sanitizeTreeKindsOff, sanitizeTreeModelsOff, sanitizeTreeSwaps } from './beamngTrees.js';
import { simplifyPts, cumulative, stretchBetween } from './roadPick.js';
import { cleanTileAnchor } from './tileLayout.js';

// ---- the area: tiles or a road (refs/output/tiles-step2-plan.md D, road-mode-plan.md) ----
const MAX_CODE_TILES = 64;
const MAX_CODE_ROAD_POINTS = 2000;
// (a pasted road is someone else's data: more points or more road than the app itself ever makes is refused, not
// worked through. The app follows at most 6,000 points and adds 20 km a drop.)
const MAX_CODE_ROAD_RAW_POINTS = 20000;
const MAX_CODE_ROAD_KM = 300;
// (a number, or a string that is one: null, '', true and the rest are not, and never count as 0)
const num = (v, lo, hi) => { if (typeof v !== 'number' && !(typeof v === 'string' && v.trim() !== '')) return null; const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : null; };
const shortTexts = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x).slice(0, 5).map((x) => x.slice(0, 80)) : []);
/**
 * A config's area, checked (a pasted code is someone else's data): { mode: 'tiles', tiles: { list, together, snap } }
 * or { mode: 'road', road: { pts, startM, endM, halfWidthM, names, refs, highway } }; null for one tile (the default).
 */
/** A turned square's angle from a code: whole degrees, -179..180; 0 for anything else. */
export const sanitizeAngle = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > -180 && n <= 180 ? n : 0; };
export function sanitizeArea(a) {
  if (!a || typeof a !== 'object') return null;
  if (a.mode === 'road' && a.road && Array.isArray(a.road.pts)) {
    if (a.road.pts.length > MAX_CODE_ROAD_RAW_POINTS) return null;
    const pts = [];
    for (const p of a.road.pts) { const lat = num(p?.lat, -85.06, 85.06); const lng = num(p?.lng, -180, 180); if (lat === null || lng === null) return null; pts.push({ lat, lng }); }
    if (pts.length < 2) return null;
    // the stretch itself, cut at its ends on the line as given (the distances are along THAT line), then simplified:
    // the ends come back where they were. (The ends used to be applied to the simplified line, which is shorter.)
    const given = cumulative(pts).at(-1);
    if (!(given > 0) || given > MAX_CODE_ROAD_KM * 1000) return null;
    const a0 = num(a.road.startM, 0, given) ?? 0; const a1 = num(a.road.endM, 0, given) ?? given;
    const stretch = Math.abs(a1 - a0) >= 1 ? stretchBetween(pts, a0, a1) : pts;
    const simple = simplifyPts(stretch, 0.5, MAX_CODE_ROAD_POINTS);
    if (simple.length < 2) return null;
    const total = cumulative(simple).at(-1);
    return { mode: 'road', road: { pts: simple, startM: 0, endM: total, halfWidthM: num(a.road.halfWidthM, 50, 2000) ?? 250, names: shortTexts(a.road.names), refs: shortTexts(a.road.refs), highway: typeof a.road.highway === 'string' ? a.road.highway.slice(0, 40) : 'road' } };
  }
  const list = Array.isArray(a.tiles?.list) ? a.tiles.list.slice(0, MAX_CODE_TILES).map((t) => ({ dx: num(t?.dx, -1000, 1000) ?? 0, dy: num(t?.dy, -1000, 1000) ?? 0 })) : [];
  if (list.length < 2) return null;
  list[0] = { dx: 0, dy: 0 };
  // (the anchor: a tile of the list or 'center'; anything else is tile 1, as codes made before it mean)
  return { mode: 'tiles', tiles: { list, anchor: cleanTileAnchor(a.tiles.anchor, list.length), together: a.tiles.together !== false, snap: a.tiles.snap !== false } };
}

/** Export-panel settings: [name in the config, localStorage key, kind, default]. */
export const EXPORT_FIELDS = [
  ['baseTexture', 'mapng_beamNGBaseTexture', ['satellite', 'osm', 'hybrid', 'game', 'none', 'painted'], 'game'],
  ['groundMaterials', 'mapng_beamNGPbrSource', ['osm', 'none'], 'osm'],
  ['roads', 'mapng_beamNGRoadType', ['decal', 'none'], 'decal'],
  ['buildings', 'mapng_beamNGIncludeBuildings', 'bool', true],
  ['water', 'mapng_beamNGIncludeWater', 'bool', true],
  ['trees', 'mapng_beamNGIncludeTrees', 'bool', true],
  ['forestDensity', 'mapng_beamNGForestDensity', ['light', 'normal', 'dense', 'veryDense'], 'normal'],
  ['gameTextureGround', 'mapng_gameTextureGround', ['mixed', 'map'], 'mixed'],   // the Game texture's ground under mapped areas: services/gameTextureBlend.js
  ['buildingTextures', 'mapng_beamNGBuildingTextures', ['off', '1k', '2k'], 'off'],   // the optional texture pack: services/buildingTexturePackStore.js
  ['viewDistance', 'mapng_beamNGViewDistance', ['auto', '2000', '4000', '8000', '12000', '16000'], 'auto'],   // metres: services/viewDistance.js
  ['rocks', 'mapng_beamNGIncludeRocks', 'bool', true],
  ['safeCaps', 'mapng_beamNGSafeCaps', 'bool', true],
  ['curbHeight', 'mapng_beamNGCurbHeight', ['standard', 'low', 'flush'], 'standard'],   // (raised sidewalks' height: beamngSidewalks.js CURB_HEIGHTS_M)
  ['roadSurface', 'mapng_beamNGRoadSurface', ['decal', 'mesh', 'hero'], 'decal'],   // (experimental: mesh, meshRoads.js; hero, heroRoadsLua.js)
  ['decalSidewalks', 'mapng_beamNGDecalSidewalks', 'bool', false],   // (on: sidewalks as flat decals, exportBeamNGLevel.js sidewalkStyle)
  ['bundleOsm', 'mapng_beamNGBundleOsm', 'bool', true],
  ['groundModels', 'mapng_beamNGGroundModels', 'bool', false],   // (experimental: the ground as models, no TerrainBlock)   // (on: the map data in the level for bug reports, exportBeamNGLevel.js addSourceData)
  ['chunkMode', 'mapng_beamNGChunkMode', ['auto', 'always', 'never'], 'auto'],   // (big square maps in chunks: services/chunkLayout.js buildInChunks)
  ['winterWonderland', 'mapng_beamNGWinterWonderland', 'bool', false],   // (Setup > Extras: snow, firs and Christmas lights, services/winterWonderland.js)
  ['winterIcyRoads', 'mapng_beamNGWinterIcyRoads', 'bool', true],
  ['winterSnowfall', 'mapng_beamNGWinterSnowfall', 'bool', true],
  ['levelPaths', 'mapng_beamNGLevelPaths', 'bool', false],   // (on: the ground levelled under footpaths and cycleways, services/pathGround.js)
  ['followSurvey', 'mapng_beamNGFollowSurvey', 'bool', true],   // (on: every road at the lidar survey's slope; off: tertiary and smaller only, structures/profileSolve.js)
  ['assumeParking', 'mapng_beamNGAssumeParking', 'bool', false],   // (on: a parking lane each side of town streets with no parking tags, services/roadWidth.js)
  ['bridges', 'mapng_beamNGIncludeBridges', 'bool', true],
  ['tunnels', 'mapng_beamNGIncludeTunnels', 'bool', true],
  ['measuredBridgeHeights', 'mapng_beamNGLidarDecks', 'bool', true],
  ['terrainEdits', 'mapng_beamNGShapeMode', ['all', 'custom', 'none'], 'all'],
  ['shapeTerrain', 'mapng_beamNGShapeTerrain', 'bool', true],
  ['shapeRoads', 'mapng_beamNGShapeRoads', 'bool', true],
  ['shapeBridges', 'mapng_beamNGShapeBridges', 'bool', true],
  ['shapeOverpasses', 'mapng_beamNGShapeOverpasses', 'bool', true],
  ['shapeTunnels', 'mapng_beamNGShapeTunnels', 'bool', true],
  ['shapeExtras', 'mapng_beamNGShapeExtras', 'bool', true],
  ['shapeDetail', 'mapng_beamNGShapeDetail', 'bool', true],
  ['backdrop', 'mapng_beamNGBackdropSource', ['off', 'global30m', 'mapterhorn', 'usgs1m', 'kron86', 'gpxz'], 'off'],
  ['seaLevelOffset', 'mapng_beamNGSeaLevelOffset', 'number', 0],
  // What to build (composables/useBuildContent.js): features switched off beyond the seven
  // above, OSM tags left out one by one, and the preset basic mode builds
  ['contentOff', 'mapng_beamNGContentOff', 'contentList', []],
  ['excludeTags', 'mapng_beamNGExcludeTags', 'tagList', []],
  ['treeKindsOff', 'mapng_beamNGTreeKindsOff', 'treeKindList', []],
  ['treeSwaps', 'mapng_beamNGTreeSwaps', 'treeSwapList', []],           // "from>to"
  ['treeModelsOff', 'mapng_beamNGTreeModelsOff', 'treeModelList', []],   // tree kinds left out in Fine-tuning (services/beamngTrees.js)
  ['basicPreset', 'mapng_beamNGBasicPreset', PRESET_IDS, 'all'],
];
const LIST_KINDS = { contentList: sanitizeContentOff, tagList: sanitizeExcludeTags, treeKindList: sanitizeTreeKindsOff, treeSwapList: sanitizeTreeSwaps, treeModelList: sanitizeTreeModelsOff };
/** Whether a field holds a list (stored as JSON; not counted in the settings stats). */
export const isListField = ([, , kind]) => Object.hasOwn(LIST_KINDS, kind);
// (not counted in the settings stats: public/data.html lists every counted setting)
const NOT_COUNTED = new Set(['winterWonderland', 'winterIcyRoads', 'winterSnowfall', 'pavedAreasRounded', 'gameTextureGround', 'buildingTextures', 'fallbackSource', 'contentOff', 'excludeTags', 'basicPreset', 'viewDistance', 'assumeParking', 'followSurvey', 'levelPaths', 'bundleOsm', 'groundModels', 'chunkMode', 'decalSidewalks', 'curbHeight']);
export const isCountedField = (field) => !NOT_COUNTED.has(field[0]) && !isListField(field);

/** Data-part settings kept outside the run configuration: [name, key, kind, default]. */
export const DATA_FIELDS = [
  ['gapFillSource', 'mapng_gapFillSource', 'string', ''],
  ['fallbackSource', 'mapng_elevationFallback', ['standard', 'mapterhorn', 'kron86', 'usgs', 'gpxz'], 'standard'],   // (services/elevationFallback.js)
  ['elevationUnitOverride', 'mapng_elevationUnitOverride', 'string', 'auto'],
  ['advancedMode', 'mapng_advanced_mode', 'bool', false],
  ['overtureBuildings', 'mapng_overtureBuildings', 'bool', true],
  ['measureRoadWidths', 'mapng_measureRoadWidths', 'bool', false],
  ['osmLinesAsDrawn', 'mapng_osmLinesAsDrawn', 'bool', false],   // (services/roadCurves.js)
  ['pavedAreasRounded', 'mapng_pavedAreasRounded', 'bool', false],   // (services/areaCurves.js)
  ['workflow', 'mapng_workflow', ['level', 'assets', 'both'], 'level'],   // (what is being made: composables/useWorkflow.js)
];

const CODE_PREFIX = 'mapng:1:';

const readKey = (storage, key) => { try { return storage.getItem(key); } catch { return null; } };

function readField(storage, [, key, kind, fallback]) {
  const raw = readKey(storage, key);
  if (raw == null || raw === '') return fallback;
  if (LIST_KINDS[kind]) { try { return LIST_KINDS[kind](JSON.parse(raw)); } catch { return fallback; } }
  if (kind === 'bool') return raw !== 'false' && raw !== '0';
  if (kind === 'number') { const n = Number(raw); return Number.isFinite(n) ? n : fallback; }
  if (Array.isArray(kind)) return kind.includes(raw) ? raw : fallback;
  return String(raw).slice(0, 80);
}

function validValue([, , kind], value) {
  if (LIST_KINDS[kind]) return Array.isArray(value);
  if (kind === 'bool') return typeof value === 'boolean';
  if (kind === 'number') return Number.isFinite(Number(value));
  if (Array.isArray(kind)) return kind.includes(value);
  return typeof value === 'string' && value.length <= 80;
}

/** The export panel's settings, as stored. */
export const readExportSettings = (storage = globalThis.localStorage) =>
  Object.fromEntries(EXPORT_FIELDS.map((f) => [f[0], readField(storage, f)]));

/** The data-part settings outside the run configuration. */
export const readDataSettings = (storage = globalThis.localStorage) =>
  Object.fromEntries(DATA_FIELDS.map((f) => [f[0], readField(storage, f)]));

/** Drop personal settings (keys, own servers, GPXZ account) anywhere in a config: services/personalKeys.js. */
export const withoutSecrets = withoutPersonal;

/**
 * The whole session config from a run configuration (the data part) and the
 * stored settings. Generated-terrain details (terrain, textureModes, osmQuery
 * ...) are left out: they describe a result, not a setting.
 */
// (a background-areas mask worth carrying: drawn on a box, not empty)
export const usableMask = (m) => !!(m && typeof m === 'object' && m.version && m.bounds
  && ['lines', 'shade', 'unshade', 'roads', 'paint', 'raw'].some((k) => Array.isArray(m[k]) && m[k].length));

export function buildSessionConfig(runConfiguration, storage = globalThis.localStorage, { backgroundMask = null, points = null, area = null } = {}) {
  const run = withoutSecrets(runConfiguration || {});
  const keep = ['schemaVersion', 'mode', 'center', 'zoom', 'resolution', 'includeOSM', 'elevationSource', 'useUSGS', 'useGPXZ', 'useKRON86', 'processingMetersPerPixel', 'rawTerrain'];
  const config = Object.fromEntries(keep.filter((k) => run[k] !== undefined).map((k) => [k, run[k]]));
  config.schemaVersion = 1;
  config.mode = 'single';
  Object.assign(config, readDataSettings(storage));
  config.export = readExportSettings(storage);
  // the background areas drawn in step 1 (lines, shaded areas, kept roads,
  // Unmask and No smoothing strokes): they belong to this exact box
  if (usableMask(backgroundMask)) config.backgroundMask = JSON.parse(JSON.stringify(backgroundMask));
  // the spawn and quicktravel points (services/spawnPoints.js): geographic,
  // so they travel with or without a box
  const kept = sanitizePoints(points);
  if (kept.length) config.points = kept;
  // the area: tiles or a road, when it is not the single square
  const a = sanitizeArea(area);
  if (a) config.area = a;
  // (one square turned off north, refs/output/rotation-plan.md: its angle, whole degrees clockwise)
  if (!a) { const t = sanitizeAngle(storage?.getItem?.('mapng_area_angle')); if (t) config.areaAngle = t; }
  return config;
}

/** A config's points, checked (a pasted code is someone else's data), or null when it has none. */
export const configPoints = (config) => (Array.isArray(config?.points) ? sanitizePoints(config.points) : null);

/**
 * The code for mapng.com's short send codes, which hold up to `limit`
 * characters: a big background-areas drawing is left out first, then the
 * points. Returns { code, dropped: [...names left out] }.
 */
export async function encodeSessionCodeWithin(config, limit = 16000) {
  let cfg = config;
  let code = await encodeSessionCode(cfg);
  const dropped = [];
  for (const key of ['backgroundMask', 'points']) {
    if (code.length <= limit) break;
    if (cfg[key] === undefined) continue;
    const { [key]: _drop, ...rest } = cfg;
    cfg = rest;
    dropped.push(key);
    code = await encodeSessionCode(cfg);
  }
  return { code, dropped };
}

/** Put a config's `export` (and data extras) into storage: the panels read it from there. */
export function applyStoredSettings(config, storage = globalThis.localStorage) {
  const write = (key, value) => {
    if (PERSONAL_STORAGE_KEYS.includes(key)) return;   // (never someone else's keys)
    try { storage.setItem(key, String(value)); } catch { /* private mode */ }
  };
  const exp = config?.export && typeof config.export === 'object' ? config.export : null;
  if (exp) {
    for (const field of EXPORT_FIELDS) {
      if (!(field[0] in exp) || !validValue(field, exp[field[0]])) continue;
      write(field[1], LIST_KINDS[field[2]] ? JSON.stringify(LIST_KINDS[field[2]](exp[field[0]])) : exp[field[0]]);
      // (a code that asks for a backdrop: kept for the next terrain, services/exportSettings.js)
      if (field[1] === 'mapng_beamNGBackdropSource') { if (exp[field[0]] !== 'off') write('mapng_beamNGBackdropApplied', '1'); else { try { storage.removeItem?.('mapng_beamNGBackdropApplied'); } catch { /* private mode */ } } }
    }
  }
  for (const field of DATA_FIELDS) {
    if (field[0] in (config || {}) && validValue(field, config[field[0]])) write(field[1], config[field[0]]);
  }
  return !!exp;
}

// ---- one-line codes ------------------------------------------------------

const toBase64Url = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromBase64Url = (text) => {
  const b = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};
async function pipe(bytes, stream) {
  const out = await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer();
  return new Uint8Array(out);
}

const MAX_CODE_TEXT_CHARS = 4 * 1024 * 1024;
const MAX_CONFIG_BYTES = 16 * 1024 * 1024;
/** The bytes a deflated code unpacks to; throws once they pass `max`. */
async function inflateCapped(bytes, max) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); throw new Error('too large'); }
    parts.push(value);
  }
  const out = new Uint8Array(size); let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out;
}

/** "mapng:1:…" for a config. */
export async function encodeSessionCode(config) {
  const json = new TextEncoder().encode(JSON.stringify(withoutSecrets(config)));
  return CODE_PREFIX + toBase64Url(await pipe(json, new CompressionStream('deflate-raw')));
}

export const looksLikeSessionCode = (text) => String(text || '').trim().startsWith(CODE_PREFIX);

/** A pasted code or JSON (a session config, an old run configuration, a level's mapng.json) → config, or throws. */
export async function parseSessionText(text) {
  const t = String(text || '').trim();
  if (!t) throw new Error('empty');
  let value;
  // (a code from someone else is only so big: one that unpacks into gigabytes would take the page down)
  if (t.length > MAX_CODE_TEXT_CHARS) throw new Error('too large');
  if (t.startsWith(CODE_PREFIX)) {
    const bytes = await inflateCapped(fromBase64Url(t.slice(CODE_PREFIX.length).replace(/\s+/g, '')), MAX_CONFIG_BYTES);
    value = JSON.parse(new TextDecoder().decode(bytes));
  } else {
    value = JSON.parse(t);
  }
  const config = value?.runConfiguration || value?.sessionConfig || value;
  if (!config || typeof config !== 'object') throw new Error('not a config');
  const hasArea = config.center && Number.isFinite(Number(config.center.lat)) && Number.isFinite(Number(config.center.lng));
  if (!hasArea && !config.export) throw new Error('not a config');
  return sanitizeSessionConfig(withoutSecrets(config));
}

// ---- a config from someone else: only values the app itself could have made ----

const ELEVATION_UNITS = ['auto', 'meters', 'feet', 'us_survey_feet'];
const MAX_MASK_CHARS = 2 * 1024 * 1024;
const MAX_MASK_ITEMS = 20000;
/**
 * The config with out-of-range values removed or brought into range (a new object). A code is
 * text anyone can write: a place off the Earth, a scale of a million metres a pixel or a
 * background drawing of a million strokes would otherwise be applied, and saved, as given.
 */
export function sanitizeSessionConfig(config) {
  const c = { ...config };
  if (c.area != null) { const a = sanitizeArea(c.area); if (a) c.area = a; else delete c.area; }
  if (c.areaAngle != null) { const t = sanitizeAngle(c.areaAngle); if (t && !c.area) c.areaAngle = t; else delete c.areaAngle; }
  if (c.center != null) {
    const lat = Number(c.center?.lat); const lng = Number(c.center?.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 85.06 && Math.abs(lng) <= 180) c.center = { ...c.center, lat, lng };
    else delete c.center;
  }
  if (c.processingMetersPerPixel != null) {
    const mpp = Number(c.processingMetersPerPixel);
    if (Number.isFinite(mpp) && mpp > 0) c.processingMetersPerPixel = Math.min(64, Math.max(0.1, mpp));
    else delete c.processingMetersPerPixel;
  }
  if (c.zoom != null) {
    const zoom = Number(c.zoom);
    if (Number.isFinite(zoom)) c.zoom = Math.min(22, Math.max(1, zoom)); else delete c.zoom;
  }
  if (c.elevationUnitOverride != null && !ELEVATION_UNITS.includes(c.elevationUnitOverride)) delete c.elevationUnitOverride;
  if (c.backgroundMask != null) {
    const m = c.backgroundMask;
    let ok = m && typeof m === 'object' && !Array.isArray(m);
    if (ok) {
      for (const k of ['lines', 'shade', 'unshade', 'roads', 'paint', 'raw']) if (m[k] != null && (!Array.isArray(m[k]) || m[k].length > MAX_MASK_ITEMS)) ok = false;
      try { if (ok && JSON.stringify(m).length > MAX_MASK_CHARS) ok = false; } catch { ok = false; }
    }
    if (!ok) delete c.backgroundMask;
  }
  return c;
}

// ---- what a config would change, for the confirm dialog ------------------

// (the fields of a config that have a row of their own in the dialog; the rest are counted)
const OTHER_TOP_FIELDS = ['zoom', 'gapFillSource', 'fallbackSource', 'elevationUnitOverride', 'overtureBuildings', 'workflow'];
const DESCRIBED_EXPORT_FIELDS = new Set(['winterWonderland', 'winterIcyRoads', 'winterSnowfall', 'baseTexture', 'buildings', 'water', 'trees', 'rocks', 'roads', 'basicPreset', 'contentOff', 'excludeTags', 'forestDensity', 'assumeParking', 'followSurvey', 'levelPaths', 'bundleOsm', 'decalSidewalks', 'curbHeight', 'chunkMode', 'viewDistance', 'bridges', 'tunnels', 'measuredBridgeHeights', 'terrainEdits', 'shapeRoads', 'shapeBridges', 'shapeOverpasses', 'shapeTunnels', 'shapeExtras', 'shapeDetail', 'backdrop', 'safeCaps', 'roadSurface']);

/**
 * Rows [{ section, label, value, warn? }] describing a config, with label and
 * value as i18n keys/params resolved by the dialog: `t(row.label)`,
 * `row.value` (plain) or `t(row.valueKey, row.params)`.
 */
export function describeSessionConfig(config, { hasGpxzKey = false } = {}) {
  const rows = [];
  const add = (section, label, value, extra = {}) => rows.push({ section, label, ...value, ...extra });
  const c = config || {};
  if (c.center && Number.isFinite(Number(c.center.lat))) {
    add('data', 'config.location', { value: `${Number(c.center.lat).toFixed(5)}, ${Number(c.center.lng).toFixed(5)}` });
  }
  if (Number.isFinite(Number(c.resolution))) {
    const mpp = Number(c.processingMetersPerPixel) > 0 ? Number(c.processingMetersPerPixel) : 1;
    const km = (Number(c.resolution) * mpp) / 1000;
    add('data', 'config.area', { valueKey: 'config.areaValue', params: { px: Number(c.resolution), mpp, km: km >= 10 ? km.toFixed(1) : km.toFixed(2) } });
  }
  // (the area beyond one square: the tiles, or the road)
  if (c.area?.mode === 'tiles' && c.area.tiles?.list?.length > 1) add('data', 'config.tiles', { valueKey: 'config.tilesValue', params: { n: c.area.tiles.list.length } });
  if (c.area?.mode === 'road' && c.area.road?.pts?.length > 1) {
    const r = c.area.road; const name = [...(r.refs || []), ...(r.names || [])].join(' / ');
    add('data', 'config.road', { valueKey: name ? 'config.roadValue' : 'config.roadValueUnnamed', params: { name, km: (Math.abs(r.endM - r.startM) / 1000).toFixed(2), m: r.halfWidthM } });
  }
  if (c.elevationSource) {
    add('data', 'config.elevation', { valueKey: `config.source_${c.elevationSource}`, warn: c.elevationSource === 'gpxz' && !hasGpxzKey ? 'config.needsGpxzKey' : null });
  }
  if (typeof c.includeOSM === 'boolean') add('data', 'config.osm', { valueKey: c.includeOSM ? 'config.on' : 'config.off' });
  if (typeof c.rawTerrain === 'boolean') add('data', 'config.rawTerrain', { valueKey: c.rawTerrain ? 'config.on' : 'config.off' });
  if (typeof c.advancedMode === 'boolean') add('data', 'config.advancedMode', { valueKey: c.advancedMode ? 'config.on' : 'config.off' });
  // (downloads extra satellite tiles at Generate: said when a config switches it on)
  if (c.measureRoadWidths === true) add('data', 'controlPanel.measureRoadWidths', { valueKey: 'config.on' });
  // (the lines' corners left as mapped: said when a config switches it on)
  if (c.osmLinesAsDrawn === true) add('data', 'controlPanel.osmLinesAsDrawn', { valueKey: 'config.on' });
  if (c.pavedAreasRounded === true) add('data', 'controlPanel.pavedAreasRounded', { valueKey: 'config.on' });
  if (usableMask(c.backgroundMask)) {
    const m = c.backgroundMask;
    add('data', 'config.backgroundAreas', { valueKey: 'config.backgroundAreasValue', params: { lines: (m.lines || []).length, areas: (m.shade || []).length, roads: (m.roads || []).length, strokes: (m.paint || []).length + (m.raw || []).length } });
  }

  const points = configPoints(c);
  if (points?.length) {
    const i = points.findIndex((p) => p.isDefault);
    add('data', 'config.points', i >= 0
      ? { valueKey: 'config.pointsValueDefault', params: { n: points.length, name: pointLabel(points[i], i) } }
      : { valueKey: 'config.pointsValue', params: { n: points.length } });
  }

  const e = c.export;
  if (e && typeof e === 'object') {
    if (e.baseTexture) add('export', 'config.baseTexture', { valueKey: `config.tex_${e.baseTexture}` });
    // (basic mode builds its preset: the advanced switches below only for an advanced config, or an old one that doesn't say)
    const advanced = c.advancedMode !== false;
    const content = ['buildings', 'water', 'trees', 'rocks', 'roads'].filter((k) => (k === 'roads' ? e.roads !== 'none' : e[k] !== false));
    if (advanced) add('export', 'config.content', { valueKey: 'config.list', params: { list: content.length ? content.map((k) => `config.c_${k}`) : ['config.nothing'] } });
    if (!advanced && e.basicPreset) add('export', 'config.basicPreset', { valueKey: `build.preset_${e.basicPreset}` });
    const offList = sanitizeContentOff(e.contentOff);
    if (advanced && offList.length) add('export', 'config.contentOff', { valueKey: 'config.list', params: { list: offList.map((id) => `build.item_${id}`) } });
    const tagList = sanitizeExcludeTags(e.excludeTags);
    if (advanced && tagList.length) add('export', 'config.excludeTags', { value: tagList.slice(0, 6).join(', ') + (tagList.length > 6 ? ` +${tagList.length - 6}` : '') });
    if (advanced && e.trees !== false && e.forestDensity && e.forestDensity !== 'normal') add('export', 'config.forestDensity', { valueKey: `exportPanel.ui.forestDensity_${e.forestDensity}` });
    if (advanced && e.assumeParking === true) add('export', 'config.assumeParking', { valueKey: 'config.on' });
    if (advanced && e.followSurvey === false) add('export', 'config.followSurvey', { valueKey: 'config.off' });
    if (advanced && e.levelPaths === true) add('export', 'config.levelPaths', { valueKey: 'config.on' });
    if (e.winterWonderland === true) add('export', 'config.winterWonderland', { valueKey: 'config.on' });
    if (e.winterWonderland === true && e.winterIcyRoads === false) add('export', 'config.winterIcyRoads', { valueKey: 'config.off' });
    if (e.winterWonderland === true && e.winterSnowfall === false) add('export', 'config.winterSnowfall', { valueKey: 'config.off' });
    if (advanced && e.bundleOsm === false) add('export', 'config.bundleOsm', { valueKey: 'config.off' });
    if (advanced && e.decalSidewalks === true) add('export', 'config.decalSidewalks', { valueKey: 'config.on' });
    if (advanced && e.decalSidewalks !== true && e.curbHeight && e.curbHeight !== 'standard') add('export', 'config.curbHeight', { valueKey: `exportPanel.ui.curbHeight_${e.curbHeight}` });
    if (advanced && e.chunkMode && e.chunkMode !== 'auto') add('export', 'config.chunkMode', { valueKey: `exportPanel.ui.chunkMode_${e.chunkMode}` });
    if (advanced && e.viewDistance && String(e.viewDistance) !== 'auto') add('export', 'config.viewDistance', { value: `${Number(e.viewDistance) / 1000} km` });
    const structures = ['bridges', 'tunnels', 'measuredBridgeHeights'].filter((k) => e[k] !== false);
    if (advanced) add('export', 'config.structures', { valueKey: 'config.list', params: { list: structures.length ? structures.map((k) => `config.c_${k}`) : ['config.nothing'] } });
    if (e.terrainEdits) {
      const custom = e.terrainEdits === 'custom'
        ? ['shapeRoads', 'shapeBridges', 'shapeOverpasses', 'shapeTunnels', 'shapeExtras', 'shapeDetail'].filter((k) => e[k] !== false).map((k) => `config.c_${k}`)
        : null;
      add('export', 'config.terrainEdits', custom
        ? { valueKey: 'config.customList', params: { list: custom.length ? custom : ['config.nothing'] } }
        : { valueKey: `config.edits_${e.terrainEdits}` });
    }
    if (e.backdrop) add('export', 'config.backdrop', { valueKey: e.backdrop === 'off' ? 'config.off' : `config.source_${e.backdrop}` });
    // (shown like the panel's "Build everything" box, the opposite of safe caps; with the limits
    // off it is always said, whatever the mode: that is the setting that can run a computer out of memory)
    if ((advanced && typeof e.safeCaps === 'boolean') || e.safeCaps === false) add('export', 'config.buildEverything', { valueKey: e.safeCaps ? 'config.off' : 'config.on' });
    // (the experimental road surfaces: always said)
    if (e.roadSurface && e.roadSurface !== 'decal') add('export', 'config.roadSurface', { valueKey: `exportPanel.ui.roadSurface_${['mesh', 'hero'].includes(e.roadSurface) ? e.roadSurface : 'decal'}` });
  }
  // Everything else the config sets and no row above names: said as a count, so nothing is applied unseen.
  const others = [...OTHER_TOP_FIELDS.filter((k) => c[k] !== undefined), ...(e && typeof e === 'object' ? Object.keys(e).filter((k) => !DESCRIBED_EXPORT_FIELDS.has(k)) : [])];
  if (others.length) add(e ? 'export' : 'data', 'config.otherSettings', { valueKey: 'config.otherSettingsValue', params: { n: others.length } });
  return rows;
}

// ---- short send codes (mapng.com /api/share: worker/shareCodes.js) --------------

const SHARE_CHARS = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const SHARE_ID_RE = /(?:^|#)([A-Za-z0-9]{4}-?[A-Za-z0-9]{4}|[A-Za-z0-9]{3}-?[A-Za-z0-9]{3})$/;
/** Whether a page address's "#…" part is a send code and nothing else. */
export const isShareHash = (hash) => /^#(?:[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}|[A-Za-z0-9]{3}-?[A-Za-z0-9]{3})$/.test(String(hash || ''));
/** "k7f2-9qxm", "K7F29QXM" or a "mapng.com/#K7F2-9QXM" link → "K7F29QXM" (an old six-character code too), or null. */
export function shareIdFrom(text) {
  const t = String(text || '').trim();
  const m = SHARE_ID_RE.exec(t);
  if (!m) return null;
  const id = m[1].toUpperCase().replace('-', '');
  return [...id].every((c) => SHARE_CHARS.includes(c)) ? id : null;
}
export const shareLink = (id) => `https://mapng.com/#${id}`;

/** Store a code for 24 hours: { id: "K7F2-9QXM", expiresAt }, or throws with the server's reason. */
export async function sendSessionCode(code, fetchImpl = globalThis.fetch) {
  const r = await fetchImpl('/api/share', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.id) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}

/** The code stored under a send code, or throws (expired / unknown / offline). */
export async function fetchSharedCode(id, fetchImpl = globalThis.fetch) {
  const r = await fetchImpl(`/api/share/${encodeURIComponent(id)}`);
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.code) throw new Error(d.error || `HTTP ${r.status}`);
  return d.code;
}
