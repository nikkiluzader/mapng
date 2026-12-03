import test from 'node:test';
import assert from 'node:assert/strict';

// The Setup step's choices (composables/useLevelSetup.js): one shared state for the Setup and Export steps, kept
// under the keys the Export panel always used (so share codes, Modify and old settings carry over), and read back
// after settings are applied.
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};
store.set('mapng_beamNGForestDensity', 'dense');
store.set('mapng_beamNGGeneratePbr', 'false');   // (the old PBR switch, read when there is no newer choice)
store.set('mapng_beamNGIncludeBackdrop', 'true');   // (the old backdrop switch)

const { nextTick } = await import('vue');
const { useLevelSetup, reloadLevelSetup } = await import('../composables/useLevelSetup.js');

test('the stored choices and the old keys come in; a change is kept under the same key', async () => {
  const s = useLevelSetup();
  assert.equal(s.forestDensity.value, 'dense');
  assert.equal(s.pbrSource.value, 'none');
  assert.equal(s.backdropSource.value, 'global30m');
  assert.equal(s.roadSurface.value, 'decal');
  assert.equal(s.safeCaps.value, true, 'capped unless switched off');
  assert.equal(s.groundModels.value, false, 'experimental: off unless switched on');
  s.curbHeight.value = 'low'; s.safeCaps.value = false; s.roadSurface.value = 'mesh';
  await nextTick();
  assert.equal(store.get('mapng_beamNGCurbHeight'), 'low');
  assert.equal(store.get('mapng_beamNGSafeCaps'), 'false');
  assert.equal(store.get('mapng_beamNGRoadSurface'), 'decal', 'stored as before: only Hero Roads is kept besides decal roads');
});

test('both steps share one state, and settings written from outside are read back', () => {
  const a = useLevelSetup(); const b = useLevelSetup();
  a.viewDistance.value = 8000;
  assert.equal(b.viewDistance.value, 8000);
  store.set('mapng_beamNGForestDensity', 'light');
  store.set('mapng_beamNGBackdropSource', 'mapterhorn');
  store.set('mapng_beamNGCurbHeight', 'nonsense');
  reloadLevelSetup();
  assert.equal(a.forestDensity.value, 'light');
  assert.equal(a.backdropSource.value, 'mapterhorn');
  assert.equal(a.curbHeight.value, 'standard', 'an unknown value falls back');
});

test('the Game texture slider: its release counts, for the Export step to repaint', () => {
  const s = useLevelSetup();
  const before = s.blendCommit.value;
  s.gameTextureBlend.value = 30;
  s.commitGameTextureBlend();
  assert.equal(s.blendCommit.value, before + 1);
});

test("Modify (a level's saved options) reaches the Setup step, newer options too", async () => {
  const { applyExportSettings } = await import('../services/exportSettings.js');
  const s = useLevelSetup();
  applyExportSettings({ forestDensity: 'veryDense', buildingTextures: '2k', roadSurface: 'hero', groundAsModels: true, backdropImagery: 'fine', includeBackdrop: true, backdropElevationSource: 'mapterhorn', safeCaps: false }, 'lvl');
  assert.equal(s.forestDensity.value, 'veryDense');
  assert.equal(s.buildingTextures.value, '2k');
  assert.equal(s.roadSurface.value, 'hero');
  assert.equal(s.groundModels.value, true);
  assert.equal(s.backdropSource.value, 'mapterhorn');
  assert.equal(s.safeCaps.value, false);
  applyExportSettings({}, 'old level');
  assert.equal(s.buildingTextures.value, 'off', 'a level saved before the option: the default');
  assert.equal(s.groundModels.value, false);
});
