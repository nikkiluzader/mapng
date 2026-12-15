import test from 'node:test';
import assert from 'node:assert/strict';
import { ownMapAvailable, OWN_MAP_ARCHIVE } from '../services/ownBaseMap.js';
import { OSM_TILES_KEY_RE } from '../worker/index.js';

const answer = (status, bytes) => async () => ({ ok: status >= 200 && status < 300, status, arrayBuffer: async () => new Uint8Array(bytes).buffer });
const HEADER = [...'PMTiles'].map((c) => c.charCodeAt(0)).concat([3, 0, 0, 0, 0, 0, 0, 0, 0]);

test('the own map is there only when its archive answers with a PMTiles header', async () => {
  assert.equal(await ownMapAvailable(answer(206, HEADER)), true);
  assert.equal(await ownMapAvailable(answer(404, [])), false);
  assert.equal(await ownMapAvailable(answer(200, [...'<!doctype html>'].map((c) => c.charCodeAt(0)))), false);   // a page served in its place
  assert.equal(await ownMapAvailable(async () => { throw new Error('offline'); }), false);
});

test('the worker serves the basemap archive by the same rule as the map data archives, and nothing else', () => {
  assert.ok(OSM_TILES_KEY_RE.test(OWN_MAP_ARCHIVE));
  assert.ok(OSM_TILES_KEY_RE.test('osm-all/planet-3-4-2-2026-11-12.pmtiles'));
  for (const bad of ['basemap/../crash-reports/x.pmtiles', 'asset-page/data.json', 'basemap/a/b.pmtiles', 'crash-reports/a.pmtiles', 'basemap/x.json']) assert.ok(!OSM_TILES_KEY_RE.test(bad), bad);
});

test('street map styles: the chosen one when known, else light or dark with the app', async () => {
  const { OWN_MAP_STYLES, ownMapStyle } = await import('../services/ownBaseMap.js');
  assert.deepEqual(OWN_MAP_STYLES, ['light', 'dark', 'white', 'grayscale', 'black']);
  assert.equal(ownMapStyle('', false), 'light'); assert.equal(ownMapStyle('', true), 'dark'); assert.equal(ownMapStyle(null, true), 'dark');
  assert.equal(ownMapStyle('grayscale', true), 'grayscale'); assert.equal(ownMapStyle('black', false), 'black');
  assert.equal(ownMapStyle('neon', false), 'light', 'an unknown stored value is ignored');
  const fs = await import('node:fs');
  for (const lang of ['en', 'de', 'es', 'fr', 'it', 'pl', 'ru']) { const t = JSON.parse(fs.readFileSync(new URL(`../locales/${lang}.json`, import.meta.url), 'utf8')).mapSelector.streetStyle; for (const s of OWN_MAP_STYLES) assert.ok(t?.[s], `${lang}: ${s}`); }
});

test('street map labels: room for every tile a large window shows (the renderer\'s own 16 hangs a wide window)', async () => {
  const { labelledTilesFor, roomForLabels, LABEL_TILES_MIN } = await import('../services/ownBaseMap.js');
  // (tiles are 256 px: what the window shows, a ring round it, twice)
  const shown = (w, h) => Math.ceil(w / 256) * Math.ceil(h / 256);
  for (const [w, h] of [[1280, 720], [1920, 1080], [3440, 1440], [5120, 1440], [7680, 4320]]) assert.ok(labelledTilesFor(w, h) >= 2 * shown(w, h), `${w} x ${h}`);
  assert.ok(labelledTilesFor(3440, 1440) > 16 * 10);
  assert.equal(labelledTilesFor(0, 0), labelledTilesFor(1920, 1080), 'no size known: an ordinary screen');
  assert.equal(labelledTilesFor(300, 200), LABEL_TILES_MIN);
  // (the layer's labels are started with that room, and again whenever the layer starts them afresh)
  class Labelers { constructor(scratch, rules, cap, callback) { Object.assign(this, { scratch, rules, cap, callback }); } }
  const layer = { scratch: 's', labelRules: 'r', onTilesInvalidated: 'cb', labelers: { cap: 16 }, clearLayout() { this.labelers = { cap: 16 }; } };
  assert.equal(roomForLabels(layer, Labelers, 300), layer);
  assert.deepEqual({ ...layer.labelers }, { scratch: 's', rules: 'r', cap: 300, callback: 'cb' });
  const first = layer.labelers; layer.clearLayout();
  assert.notEqual(layer.labelers, first); assert.equal(layer.labelers.cap, 300);
});

test('street map labels: the renderer still takes its label room where MapNG sets it', async () => {
  // (protomaps-leaflet keeps the count in its Labelers, made in the layer's constructor and in clearLayout: if an
  // update moves it, roomForLabels no longer reaches it and wide windows hang again)
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../node_modules/protomaps-leaflet/dist/esm/index.js', import.meta.url), 'utf8');
  assert.match(src, /as Labelers\b/);
  assert.match(src, /this\.labelers\s*=\s*new \w+\(this\.scratch,\s*this\.labelRules,\s*16,\s*this\.onTilesInvalidated\)/);
  assert.match(src, /this\.maxLabeledTiles/);
});
