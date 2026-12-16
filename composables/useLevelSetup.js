import { ref, watch } from 'vue';
import { viewDistanceChoice } from '../services/viewDistance.js';
import { textureQuality } from '../services/buildingTexturePackStore.js';
import { backdropImageryId } from '../services/backdropImagery.js';
import { chunkMode } from '../services/chunkLayout.js';
import { readGameTextureBlend, writeGameTextureBlend, readGameTextureGround, writeGameTextureGround } from '../services/gameTextureBlend.js';

// The level's setup (the wizard's Setup step, step 0): the choices made once for the whole map, shared by the
// Setup step (components/panels/SetupStep.vue) and the Export step (ExportPanel.vue), which reads them when it
// exports. Kept under the keys the Export panel always used, so share codes, Modify and old settings carry over.
// reloadLevelSetup() reads them back after settings are applied (services/exportSettings.js applyStoredSettings).

const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode: not kept */ } };
const FOREST_DENSITY_KEYS = ['light', 'normal', 'dense', 'veryDense'];
const CURB_HEIGHTS = ['standard', 'low', 'flush'];

// [ref name, storage key, read(raw) -> value, write(value) -> raw]
const FIELDS = [
  ['buildingTextures', 'mapng_beamNGBuildingTextures', (r) => textureQuality(r) || 'off', String],
  ['viewDistance', 'mapng_beamNGViewDistance', (r) => viewDistanceChoice(r), (v) => String(viewDistanceChoice(v))],
  // (the old switch 'mapng_beamNGGeneratePbr' read once, when there is no newer choice)
  ['pbrSource', 'mapng_beamNGPbrSource', (r) => r ?? (get('mapng_beamNGGeneratePbr') === 'false' ? 'none' : 'osm'), String],
  ['forestDensity', 'mapng_beamNGForestDensity', (r) => (FOREST_DENSITY_KEYS.includes(r) ? r : 'normal'), String],
  ['roadSurface', 'mapng_beamNGRoadSurface', (r) => (r === 'hero' ? 'hero' : 'decal'), (v) => (v === 'hero' ? 'hero' : 'decal')],
  ['decalSidewalks', 'mapng_beamNGDecalSidewalks', (r) => r === 'true', String],
  ['curbHeight', 'mapng_beamNGCurbHeight', (r) => (CURB_HEIGHTS.includes(r) ? r : 'standard'), String],
  ['safeCaps', 'mapng_beamNGSafeCaps', (r) => r !== 'false', String],
  ['bundleOsm', 'mapng_beamNGBundleOsm', (r) => r !== 'false', String],
  ['groundModels', 'mapng_beamNGGroundModels', (r) => r === 'true', String],
  // (big square maps in chunks: auto, always or never; services/chunkLayout.js buildInChunks)
  ['chunkMode', 'mapng_beamNGChunkMode', (r) => chunkMode(r), (v) => chunkMode(v)],
  // (off unless switched on: since 0.3.1 a town street with no parking tags is built at its driving width)
  ['assumeParking', 'mapng_beamNGAssumeParking', (r) => r === 'true', String],
  ['followSurvey', 'mapng_beamNGFollowSurvey', (r) => r !== 'false', String],
  // (off unless switched on: the ground levelled under footpaths and cycleways, services/pathGround.js)
  ['levelPaths', 'mapng_beamNGLevelPaths', (r) => r === 'true', String],
  // (Setup > Extras: the whole map under snow, firs, Christmas lights; services/winterWonderland.js)
  ['winterWonderland', 'mapng_beamNGWinterWonderland', (r) => r === 'true', String],
  // (its parts, on unless switched off)
  ['winterIcyRoads', 'mapng_beamNGWinterIcyRoads', (r) => r !== 'false', String],
  ['winterSnowfall', 'mapng_beamNGWinterSnowfall', (r) => r !== 'false', String],
  ['lidarDecks', 'mapng_beamNGLidarDecks', (r) => r !== 'false', String],
  // (the backdrop: chosen in Setup and remembered; its tiles download right after Generate, services/exportData.js)
  ['backdropSource', 'mapng_beamNGBackdropSource', (r) => r || (get('mapng_beamNGIncludeBackdrop') === 'true' ? 'global30m' : 'off'), String],
  ['backdropImagery', 'mapng_beamNGBackdropImagery', (r) => backdropImageryId(r), String],
];

/** The keys these settings are stored under (Reset keeps them: services/setupKeys.js, checked by a test). */
export const LEVEL_SETUP_STORAGE_KEYS = FIELDS.map(([, key]) => key);

const state = Object.fromEntries(FIELDS.map(([name, key, read]) => [name, ref(read(get(key)))]));
for (const [name, key, , write] of FIELDS) watch(state[name], (v) => set(key, write(v)));

// The Game texture's satellite share and the ground under mapped areas (services/gameTextureBlend.js keeps them).
// After Generate the Export panel repaints the texture from them: live while the slider moves (gameTextureBlend),
// in full when it is let go (blendCommit counts the releases); it says how that goes in textureBusy.
state.gameTextureBlend = ref(readGameTextureBlend());
state.gameTextureGround = ref(readGameTextureGround());
watch(state.gameTextureGround, (v) => writeGameTextureGround(v));
state.blendCommit = ref(0);
state.textureBusy = ref('');   // '' | 'preparing' | 'repainting'
const commitGameTextureBlend = () => { writeGameTextureBlend(state.gameTextureBlend.value); state.blendCommit.value++; };

/** The settings read back from storage (after a share code, Modify or a reset wrote them). */
export function reloadLevelSetup() {
  for (const [name, key, read] of FIELDS) state[name].value = read(get(key));
  state.gameTextureBlend.value = readGameTextureBlend();
  state.gameTextureGround.value = readGameTextureGround();
}

export function useLevelSetup() {
  return { ...state, commitGameTextureBlend, reloadLevelSetup };
}
