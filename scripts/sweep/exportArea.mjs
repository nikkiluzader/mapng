#!/usr/bin/env node
// Export one test area headless, the way the app does (roads conditioned into
// the terrain as terrain.js does, then exportBeamNGLevel).
//
//   node scripts/sweep/exportArea.mjs <area> [gpxz|t30|mh] [levelName] [--out dir] [--title text] [--fix-stubs]
//
// Writes <out>/<levelName>.zip (default scratch/sweep) and, beside it,
// <levelName>.checks.json (the export's structure checks). EXPORT_OPTS (JSON)
// adds export options (structures, terrain shaping); PREPROCESSED=1 takes the OSM as the app's
// data step left it (an area made from the desktop app's terrain cache); RAW=1 skips the data
// pull's road snapping and smoothing (the app's raw terrain); NOWIDTH=1 skips
// the street widths measured between the buildings (an A/B check). --fix-stubs puts
// real images where the headless canvas left stubs, so the level loads clean
// in game. STRUCT=v1|v2|v2-terrain picks the structure solver.
// Spawn and quicktravel points go in EXPORT_OPTS too, as the app's step 1
// keeps them (services/spawnPoints.js): EXPORT_OPTS='{"points":[{"name":"Pit",
// "lat":..,"lng":..,"heading":90,"isDefault":true}]}'. SHIMS=1 draws with the
// desktop runner's real canvas (as BACKDROP=1 does) so their preview photos
// are real JPEGs, not stubs.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { exportBeamNGLevel } from '../../services/exportBeamNGLevel.js';
import { fetchTreeSpeciesMix } from '../../services/treeSpecies.js';
import { isGroundLevelRoad, smoothRoadsInHeightmap } from '../../services/roadSmoother.js';
import { snapRoadsToTerrain } from '../../services/roadSnap.js';
import { measureBenchWidths } from '../../services/benchWidths.js';
import { measureStreetWidths } from '../../services/streetWidths.js';
import { measureKerbWidths, kerbWidthsSummary } from '../../services/kerbWidths.js';
import { roundRoadCorners } from '../../services/roadCurves.js';
import { roundPavedAreas } from '../../services/areaCurves.js';
import { withRegionalWidths } from '../../services/regionalWidths.js';
import { fitTwinCarriageways } from '../../services/twinCarriageways.js';
import { installCanvasPolyfill } from './polyfill.mjs';
import { AREAS_DIR, OUT_DIR, REPO } from './env.mjs';

const args = process.argv.slice(2);
const pos = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--out' && args[i - 1] !== '--title');
const [area, dem = 'gpxz', levelName = `sw_${area}`] = pos;
const outDir = args.includes('--out') ? args[args.indexOf('--out') + 1] : OUT_DIR;
// (the level's title in the game's list and on its thumbnail card; the level name when not given)
const title = args.includes('--title') ? args[args.indexOf('--title') + 1] : null;
if (!area) { console.error('usage: exportArea.mjs <area> [gpxz|t30|mh] [levelName] [--out dir] [--title text] [--fix-stubs]'); process.exit(2); }
const dir = path.join(AREAS_DIR, area);
if (!fs.existsSync(path.join(dir, `${dem}.f32`))) { console.error(`no ${dem}.f32 in ${dir} (fetch it: scripts/sweep/fetchArea.mjs)`); process.exit(2); }

installCanvasPolyfill();
// (BACKDROP=1: the backdrop loads images, so the desktop export runner's browser shims, as the app)
if (process.env.BACKDROP === '1' || process.env.SHIMS === '1') {
  const { installBrowserShims } = await import('../../desktop/runner/browserShims.mjs');
  installBrowserShims({ assetsDir: new URL('../../public', import.meta.url).pathname });
}
let meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json')));
let osmFeatures = JSON.parse(fs.readFileSync(path.join(dir, 'osm.json')));
let heightMap = new Float32Array(fs.readFileSync(path.join(dir, `${dem}.f32`)).buffer.slice(0));
// ANGLE=<degrees> [TURN_SIZE=<px>]: a turned map (refs/output/rotation-plan.md) cut from the area: the area's north-up
// grid read at the turned grid's samples (bilinear, through services/mapFrame.js), the map data clipped to the turned
// square as Generate's parse does (osm.js clipFeaturesToBounds). The area must be big enough to hold the turned square
// (side x (|cos| + |sin|)); TURN_SIZE defaults to half the area's size
const TURN = Number(process.env.ANGLE) || 0;
if (TURN) {
  const { frameBounds, vertexLatLng, gridPosition } = await import('../../services/mapFrame.js');
  const { clipFeaturesToBounds } = await import('../../services/osm.js');
  const N = meta.size; const out = Number(process.env.TURN_SIZE) || N / 2;
  const c = { lat: (meta.bounds.north + meta.bounds.south) / 2, lng: (meta.bounds.east + meta.bounds.west) / 2 };
  const tb = frameBounds(c, out * meta.mpp, out * meta.mpp, TURN);
  const src = heightMap; const hm = new Float32Array(out * out);
  for (let r = 0; r < out; r++) {
    for (let col = 0; col < out; col++) {
      const p = vertexLatLng(tb, out, out, col, r); const g = gridPosition(meta.bounds, N, N, p.lat, p.lng);
      const x = Math.max(0, Math.min(N - 1.001, g.gx)); const y = Math.max(0, Math.min(N - 1.001, g.gy - 1));
      const x0 = Math.floor(x); const y0 = Math.floor(y); const fx = x - x0; const fy = y - y0;
      const v = (cc, rr) => src[rr * N + cc];
      hm[r * out + col] = (v(x0, y0) * (1 - fx) + v(x0 + 1, y0) * fx) * (1 - fy) + (v(x0, y0 + 1) * (1 - fx) + v(x0 + 1, y0 + 1) * fx) * fy;
    }
  }
  heightMap = hm;
  osmFeatures = clipFeaturesToBounds(osmFeatures, tb);
  meta = { ...meta, size: out, bounds: tb, turned: TURN };
  console.log(`turned ${TURN} degrees: a ${out} px map cut from the ${N} px area, ${osmFeatures.length} features inside the turned square`);
}
// as the app: fine terrain: roads onto its cut, then the light fine-mode
// smoothing; coarse (30 m): the full smoothing
// (RAW=1: as the app's raw terrain, the elevation left as fetched)
// (GPXZ outside its lidar: the app smooths it as 30 m, and it is coarse)
const fine = (dem === 'gpxz' && !meta.gpxzSmooth) || (dem === 'mh' && !(meta.mh?.metersPerPixel > 4));
const raw = !!process.env.RAW;
// (as the app's data pull: street widths from the buildings along them)
// (corners rounded into arcs first, as terrain.js shapeRoads: without it wide
// roads kinked at every OSM vertex and lost wedges of asphalt there)
// (PREPROCESSED=1: the OSM is the app's own data-step output, corners, widths and twin carriageways already done)
// (the widths usual outside the Americas, before anything is shaped: as Generate does, terrain.js)
await withRegionalWidths(osmFeatures, meta.bounds);
// (PREPROCESSED, or a level's bundled map data, mapng_source/meta.json preprocessed: the roads already as Generate left them)
// (PAVED_ROUND=1, or the area's meta pavedRounded (the coverage level): Map data > Round paved area outlines on)
const roundedLines = process.env.PREPROCESSED || meta.preprocessed ? osmFeatures : roundRoadCorners(osmFeatures).features;
const rounded = !(process.env.PREPROCESSED || meta.preprocessed) && (process.env.PAVED_ROUND === '1' || meta.pavedRounded) ? (() => { const r = roundPavedAreas(roundedLines); console.log('[Area curves]', JSON.stringify(r.stats)); return r.features; })() : roundedLines;
let osmRoads = process.env.NOWIDTH || process.env.PREPROCESSED ? rounded : (() => { const k = measureKerbWidths(rounded); console.log(kerbWidthsSummary(k)); return fitTwinCarriageways(measureStreetWidths(k.features).features).features; })();
// (how far the lidar road snap moved the roads goes into the checks: a snap that wanders shows there)
let snapStats = null;
if (fine && !raw && !process.env.NOBENCH) { const b = measureBenchWidths(heightMap, meta.size, meta.size, meta.bounds, osmRoads, meta.mpp); osmRoads = b.features; console.log(`[Roads] Dam crests: ${b.stats.dams || 0} mapped dam(s), ${(b.stats.crests || []).map((c) => `${c.id} ${c.before.toFixed(1)} -> ${c.road.toFixed(1)} m (${c.surveyed ? 'surveyed' : 'usual crest road'})`).join('; ') || 'no crest road of no tagged width'}`); if (b.stats.measured) console.log(`[Roads] ${b.stats.measured} hillside road(s) at their bench's width (median ${b.stats.medianM.toFixed(1)} m), of ${b.stats.roads}`); }
if (fine && !raw) { const snapped = snapRoadsToTerrain(heightMap, meta.size, meta.size, meta.bounds, osmRoads, meta.mpp, isGroundLevelRoad); osmRoads = snapped.features; snapStats = snapped.stats; }
if (!raw) smoothRoadsInHeightmap(heightMap, meta.size, meta.size, meta.bounds, osmRoads, meta.mpp, { skipTracks: fine, fine });
let minHeight = Infinity; let maxHeight = -Infinity;
for (const v of heightMap) { if (v < minHeight) minHeight = v; if (v > maxHeight) maxHeight = v; }
// (the land cover, as the app attaches at Generate: WorldCover, cached beside the area's data)
// (a turned cut: its own land cover file, read along the turned axes)
const landCoverFile = path.join(dir, TURN ? `landcover_t${TURN}_${meta.size}.bin` : 'landcover.bin');
const lcN = Math.ceil(meta.size * meta.mpp / 10);
if (!fs.existsSync(landCoverFile)) {
  try { const { fetchWorldCoverGrid } = await import('../../services/worldCover.js'); fs.writeFileSync(landCoverFile, await fetchWorldCoverGrid(meta.bounds, lcN, lcN)); } catch (e) { console.warn('no land cover:', e?.message || e); }
}
const landCover = fs.existsSync(landCoverFile) ? { grid: new Uint8Array(fs.readFileSync(landCoverFile)), n: lcN } : null;
const terrainData = {
  width: meta.size, height: meta.size, minHeight, maxHeight, bounds: meta.bounds, heightMap, osmFeatures: osmRoads,
  processingMetersPerPixel: meta.mpp, raw,
  coarseElevation: !fine && !raw,
  landCover,
};

// the base texture: the app's Game Texture (the recommended one users get),
// painted in Node by the app's own generateGameTexture (gametexnode.mjs, a
// real canvas: NAPI_CANVAS = @napi-rs/canvas) once per area, cached beside
// the area's data; BASE=none for none
// (a turned cut: no base texture unless asked; the area's cached one is the north-up box's)
const baseTexture = process.env.BASE || (TURN ? 'none' : 'game');
if (baseTexture === 'game') {
  const png = path.join(dir, 'gametex.png');
  if (!fs.existsSync(png)) execFileSync('node', [path.join(REPO, 'scripts/sweep/gametexnode.mjs'), area, png], { stdio: 'inherit' });
  terrainData.gameTextureBlob = new Blob([fs.readFileSync(png)], { type: 'image/png' });
}

// the local tree mix (services/treeSpecies.js): asked of iNaturalist once
// per area, cached beside its data (the sweep stays offline and repeatable;
// TREEMIX=climate for the climate rule alone)
let treeSpeciesMix = null;
if (process.env.TREEMIX !== 'climate') {
  const cache = path.join(dir, 'tree_mix.json');
  if (fs.existsSync(cache)) treeSpeciesMix = JSON.parse(fs.readFileSync(cache, 'utf8'));
  else {
    treeSpeciesMix = await fetchTreeSpeciesMix(meta.bounds);
    if (treeSpeciesMix) fs.writeFileSync(cache, JSON.stringify(treeSpeciesMix, null, 1));
  }
}

const t0 = Date.now();
// (BACKDROP=1: the water round the map too, as the app's data step fetches it; cached beside the area)
let surroundingWater = null;
if (process.env.BACKDROP === '1') {
  const f = path.join(dir, 'backdrop_water.json');
  if (fs.existsSync(f)) surroundingWater = JSON.parse(fs.readFileSync(f, 'utf8'));
  else {
    try {
      const { fetchOsmWater } = await import('../../services/osm.js');
      const { backdropBounds } = await import('../../services/exportData.js');
      const { exportDataInputs } = await import('../../services/beamngLidarDecks.js');
      surroundingWater = await fetchOsmWater(backdropBounds(exportDataInputs(terrainData).terrainData.bounds));
      fs.writeFileSync(f, JSON.stringify(surroundingWater));
    } catch (e) { console.warn('no backdrop water:', e?.message || e); }
  }
}
// (STEP_CACHE=<dir>: the desktop runner's step cache, so a second run reuses what it can)
const stepCache = process.env.STEP_CACHE ? (await import('../../desktop/runner/diskStepCache.mjs')).diskStepCache(process.env.STEP_CACHE) : null;
const { blob, structureChecks, steps: stepTimes } = await exportBeamNGLevel(terrainData, meta.center, {
  treeSpeciesMix, stepCache, ...(stepCache ? { stepCodeVersion: 'sweep' } : {}), ...(surroundingWater ? { surroundingWater } : {}),
  baseTexture, pbrSource: 'osm', roadType: 'decal', includeBackdrop: process.env.BACKDROP === '1',
  includeBuildings: true, includeWater: true, seaLevelOffset: 0,
  includeTrees: true, includeRocks: false, includeNativeBarriers: true,
  ...(process.env.STRUCT ? { structureSolver: process.env.STRUCT } : {}),
  // (GROUND_MODELS=1: the experimental ground as models, no TerrainBlock)
  ...(process.env.GROUND_MODELS === '1' ? { groundAsModels: true, ...(process.env.GROUND_ERROR ? { groundMaxError: Number(process.env.GROUND_ERROR) } : {}) } : {}),
  // (GROUND_SHAPE='[[x,y,w,h],...]': a shaped level on this grid's pixels, rows from the north; the ground as models)
  ...(process.env.GROUND_SHAPE ? { groundShape: { size: meta.size, rects: JSON.parse(process.env.GROUND_SHAPE) } } : {}),
  // measured bridge heights (US lidar): LIDAR=1 (off by default: the sweep stays offline and repeatable);
  // survey downloads cached under the sweep output's ept-cache
  lidarDecks: process.env.LIDAR === '1',
  ...(process.env.LIDAR === '1' ? { lidarProvider: async () => {
    const { createLazPerf } = await import('laz-perf');
    const cache = path.join(OUT_DIR, 'ept-cache');
    const fetchImpl = async (url) => {
      const file = path.join(cache, String(url).replace(/^https?:\/\//, '').replace(/[^\w.\-/]/g, '_'));
      if (fs.existsSync(file)) { const b = fs.readFileSync(file); return { ok: true, json: async () => JSON.parse(b), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) }; }
      const r = await fetch(url);
      if (!r.ok) return r;
      const b = Buffer.from(await r.arrayBuffer());
      fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, b);
      return { ok: true, json: async () => JSON.parse(b), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) };
    };
    const index = JSON.parse(fs.readFileSync(path.join(REPO, 'public/ept-index.json'))).datasets;
    return { index, lp: await createLazPerf(), fetchImpl };
  } } : {}),
  // the optional building texture pack from a local folder (PACK=<dir with manifest.json and its files>, as
  // scripts/build-building-texture-pack.py writes one quality)
  ...(process.env.PACK ? { buildingTexturePack: { ...JSON.parse(fs.readFileSync(path.join(process.env.PACK, 'manifest.json'), 'utf8')),
    getFile: async (name) => { const p = path.join(process.env.PACK, name); return fs.existsSync(p) ? new Uint8Array(fs.readFileSync(p)) : null; } } } : {}),
  // (the area's own export options: a synthetic test level whose scene needs an option that is off by default,
  // scripts/coverage/testLevels.mjs)
  ...(meta.exportOptions || {}),
  // extra export options as JSON, e.g. EXPORT_OPTS='{"shapeTerrain":false}'
  // (or EXPORT_OPTS=@file.json: the options in a file)
  // (an area's own options, meta.json exportOpts: the winter test level's Winter Wonderland; EXPORT_OPTS over them)
  ...(meta.exportOpts || {}),
  ...(process.env.EXPORT_OPTS ? JSON.parse(process.env.EXPORT_OPTS.startsWith('@') ? fs.readFileSync(process.env.EXPORT_OPTS.slice(1), 'utf8') : process.env.EXPORT_OPTS) : {}),
  levelName, previewTitle: title, elevationSource: 'upload', requestedResolution: meta.size, requestedProcessingMetersPerPixel: meta.mpp,
  onProgress: ({ step, pct }) => { if (process.stderr.isTTY) process.stderr.write(`\r[${pct}%] ${String(step).slice(0, 70).padEnd(70)}`); },
});
if (process.stderr.isTTY) process.stderr.write('\n');
fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, `${levelName}.zip`);
fs.writeFileSync(out, Buffer.from(await blob.arrayBuffer()));
if (structureChecks) fs.writeFileSync(out.replace(/\.zip$/, '.checks.json'), JSON.stringify({ ...structureChecks, ...(snapStats ? { roadSnap: snapStats } : {}) }, null, 1));
if (args.includes('--fix-stubs')) execFileSync('node', [new URL('./fixStubs.mjs', import.meta.url).pathname, out], { stdio: 'inherit' });
console.log(`exported ${area} (${dem}) in ${((Date.now() - t0) / 1000).toFixed(1)} s: ${out}`);
// (STEPS=1: each export step's time)
if (process.env.STEPS === '1') for (const st of stepTimes || []) console.log(`step ${(st.ms / 1000).toFixed(2).padStart(7)} s  ${st.step.slice(0, 90)}`);
