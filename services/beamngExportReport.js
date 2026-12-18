// The export report: what was built, from what, with which settings, and the export's log, as text,
// Markdown and JSON; and the weights of the export's phases for the progress bar.
// Moved out of exportBeamNGLevel.js unchanged.
import { SURVEY_MOSTLY_MISSING } from './surveyGap.js';
import { sanitizeTreeKindsOff, sanitizeTreeModelsOff, sanitizeTreeSwaps } from './beamngTrees.js';
import { spawnReportLines } from './spawnPoints.js';
import { geoToWorldPoint } from './terrainLookup.js';
import { BUILDING_LITE_FROM_M } from './buildingTiles.js';
import { viewDistanceChoice } from './viewDistance.js';
import { readGameTextureGround, readGameTextureBlend } from './gameTextureBlend.js';
import { appendAll } from './keepInPlace.js';
import { CURB_HEIGHTS_M } from './beamngSidewalks.js';
import { LINING_M } from './beamngTunnels.js';
import { fastHypot } from './fastMath.js';
import {
  pathLength, isClosedRing, formatNumber, formatBytes, formatIsoTimestamp, formatDurationMs, metersToKm2, formatBool,
} from './beamngExportBase.js';
import { SAFE_CAPS } from './beamngExportState.js';
import { DRAG_PROFILE_M } from './beamngBridgeGrading.js';
import { forestDensityMultiplier, UNDERWATER_ROAD_M, UNDERWATER_KEEP } from './beamngVegetation.js';

/**
 * Summarize OSM feature counts by feature type and basic geometry shape.
 */
function summarizeOsmFeatures(features = []) {
  const summary = {
    total: 0,
    roads: 0,
    buildings: 0,
    water: 0,
    vegetation: 0,
    landuse: 0,
    points: 0,
    lines: 0,
    polygons: 0,
  };

  for (const feature of features) {
    summary.total += 1;
    if (feature?.type === 'road') summary.roads += 1;
    if (feature?.type === 'building') summary.buildings += 1;
    if (feature?.type === 'water') summary.water += 1;
    if (feature?.type === 'vegetation') summary.vegetation += 1;
    if (feature?.type === 'landuse') summary.landuse += 1;

    const pointCount = Array.isArray(feature?.geometry) ? feature.geometry.length : 0;
    if (pointCount <= 1) summary.points += 1;
    else if (isClosedRing(feature.geometry)) summary.polygons += 1;
    else summary.lines += 1;
  }

  return summary;
}

/**
 * Build a human-readable elevation source label for export reports.
 */
/** What the chosen source did not cover, for the report's elevation line ('' when it covered everything). */
export function surveyGapNote(terrainData) {
  const g = terrainData?.surveyGap; const k = terrainData?.kron86Sheets; const parts = [];
  if (g && g.filled > 0) parts.push(`${(g.share * 100).toFixed(g.share < 0.1 ? 1 : 0)}% of the map had no heights in it and is the global 30 m${g.share >= SURVEY_MOSTLY_MISSING ? ' (nearly all of it: shaped as 30 m terrain)' : ''}`);
  if (k && (k.failed?.length || k.yearsUnread?.length)) parts.push(`${k.read} of ${k.wanted} survey sheets read${k.failed?.length ? `, ${k.failed.length} failed (${k.failed.slice(0, 6).join(', ')}${k.failed.length > 6 ? ', …' : ''})` : ''}${k.yearsUnread?.length ? `; the index of ${k.yearsUnread.join(', ')} could not be read` : ''}`);
  return parts.length ? `; ${parts.join('; ')}` : '';
}

function resolveElevationSourceLabel(terrainData, selectedElevationSource) {
  // (the chosen source had nothing here and the fallback gave the elevation: elevationFallback.js)
  if (terrainData?.elevationFallbackUsed && !terrainData.__labelling) {
    const names = { mapterhorn: 'Mapterhorn', kron86: 'NMT EVRF2007 (Poland)', usgs: 'USGS', gpxz: 'GPXZ' };
    const chosen = names[String(selectedElevationSource || '').toLowerCase()] || String(selectedElevationSource || 'The chosen source');
    return `${chosen} had no data here; the fallback was used: ${resolveElevationSourceLabel({ ...terrainData, elevationFallbackUsed: null, usgsFallback: false, kron86Fallback: false }, terrainData.elevationFallbackUsed)}`;
  }
  const explicit = typeof selectedElevationSource === 'string' ? selectedElevationSource.trim() : '';
  const normalized = explicit.toLowerCase();
  const sourceGeoTiffsSource = terrainData?.sourceGeoTiffs?.source;

  if (normalized === 'usgs') {
    return terrainData?.usgsFallback ? 'USGS requested, fell back to default/WGS84 source' : 'USGS';
  }
  if (normalized === 'gpxz') return 'GPXZ';
  if (normalized === 'mapterhorn') {
    const mh = terrainData?.mapterhornInfo;
    if (!mh || mh.fallbackReason) return `Best free (Mapterhorn): ${mh?.fallbackReason === 'no_lidar' ? 'no lidar here' : 'Mapterhorn not reachable'}, global 30 m (AWS Terrain Tiles) used`;
    return `Best free: Mapterhorn lidar, z${mh.zoom} (~${Number(mh.metersPerPixel).toFixed(1)} m), on ${Math.round(mh.lidarFraction * 100)}% of the area; global 30 m (AWS Terrain Tiles) elsewhere (© Mapterhorn and its open-data sources, mapterhorn.com/attribution)`;
  }
  if (normalized === 'kron86') {
    return terrainData?.kron86Fallback ? 'NMT EVRF2007 requested, fell back to default/WGS84 source' : 'NMT EVRF2007 (Poland)';
  }
  if (normalized === 'default') {
    return sourceGeoTiffsSource ? `Global 30 m (${String(sourceGeoTiffsSource).toUpperCase()})` : 'Global 30 m (AWS Terrain Tiles)';
  }
  if (explicit) return explicit;
  if (sourceGeoTiffsSource) return String(sourceGeoTiffsSource).toUpperCase();
  return 'Default/WGS84';
}

/**
 * Count valid vs no-data elevation samples from terrainData.heightMap.
 */
function summarizeTerrainSamples(terrainData) {
  const heightMap = terrainData?.heightMap;
  if (!heightMap || typeof heightMap.length !== 'number') {
    return {
      total: 0,
      valid: 0,
      noData: 0,
      noDataRatio: NaN,
      allInvalid: false,
    };
  }

  let valid = 0;
  let noData = 0;
  for (let i = 0; i < heightMap.length; i++) {
    const h = heightMap[i];
    if (Number.isFinite(h) && h > -10000) valid += 1;
    else noData += 1;
  }

  const total = valid + noData;
  const noDataRatio = total > 0 ? noData / total : NaN;
  return {
    total,
    valid,
    noData,
    noDataRatio,
    allInvalid: total > 0 && valid === 0,
  };
}

// Rough share of an export's run time per phase, in seconds, fitted to timed
// exports (Salt Lake County 16k: backdrop downloads 180 s, ZIP ~80 s, heightmap
// PNG 23 s, vegetation 18 s; Cottonwood Heights 4k: ZIP 25 s for 1,038 files,
// sidewalks 7 s for 1,329 roads, buildings 1.3 s for 3,399 footprints). Grid
// work scales with the pixel count, road work with the roads, the ZIP with
// its file count (≈ the roads: one folder per named road) and the backdrop's
// downloads with the area, so the bar follows the time actually spent.
export function exportPhaseWeights({ size, osmFeatureCount, roadCount, buildingCount, includeBackdrop, fineDetail = false, bridgeLidar = false }) {
  // Seconds, fitted 2026-11-19 to 281 timed exports of the current code (the sweep's matrix and the 4 km benchmarks:
  // scratch/speed/fitweights.py), each phase a + b·px + c·roads + d·buildings + e·features. The speed work had made
  // the old weights wrong by several times (roads and sidewalks far faster, the thumbnail nearly free), and the bar
  // jumped through some phases and crawled through others. Compression is not in the reports: weighted from a timed
  // 8 km export in the app (55 s against the roads' 159 s). The progress card paces each phase by this run's speed.
  const px = (size / 4096) ** 2;
  const r = roadCount; const b = buildingCount; const f = osmFeatureCount;
  return {
    prepare: 0.05 + 0.08 * px + 0.00005 * r + 0.00007 * b,
    detail: fineDetail ? 0.08 + 0.87 * px : 0,
    // (measured bridge heights: a few seconds of downloads and decodes, not refitted)
    lidar: bridgeLidar ? 3 : 0,
    roads: 0.2 + 4.7 * px + 0.0017 * r,
    sidewalks: 0.3 + 0.0015 * r + 0.00012 * b + 0.000018 * f,
    props: 0.03 + 0.13 * px + 0.00004 * r,
    texture: 0.03 + 0.29 * px + 0.00002 * r + 0.00005 * b,
    materials: 0.05 + 3.7 * px + 0.00002 * r + 0.00004 * b,
    ter: 0.03 + 0.8 * px + 0.00008 * r + 0.00005 * b,
    heightmap: 0.04 + 1.37 * px,
    thumbnail: 0.01 + 0.02 * px,
    // (the surroundings' downloads and resampling: not in the fitted runs, kept)
    backdrop: includeBackdrop ? 4 + 15 * px : 0,
    buildings: 0.2 + 0.00024 * r + 0.00036 * b,
    water: 0.02 + 0.35 * px,
    furniture: 0.2 + 0.23 * px + 0.00036 * r + 0.00015 * b + 0.000014 * f,
    vegetation: 0.03 + 0.42 * px + 0.0000084 * f,
    assets: 0.03,
    zip: 0.01 + 0.13 * px + 0.00002 * r,
    // (the archive's writing, ~a file a named road: 5.5 s for 781 files / 2343 roads at 1024 in the browser)
    compress: 0.5 + 2 * px + 0.0015 * r,
  };
}

// Compression cost of one ZIP entry (s): JSZip + the OPFS write per file, and
// DEFLATE per MB (4k export: ~20 ms a file, ~46 ms a MB).
export const ZIP_FILE_COST_S = 0.02;

export const ZIP_MB_COST_S = 0.046;

export const byteSizeOf = (data) => {
  if (typeof data === 'string') return data.length;
  return Number(data?.byteLength ?? data?.size) || 0;
};

const JOB_LOG_MAX_LINES = 20000;

const JOB_LOG_MAX_ARG_CHARS = 2000;

// Mirror console output into a timestamped list while an export runs. Large
// arrays and typed arrays are summarized, not serialized.
export function captureConsole() {
  const startedAt = performance.now();
  const lines = [];
  let dropped = 0;
  const replacer = (key, value) => {
    if (ArrayBuffer.isView(value)) return `[${value.constructor.name} ${value.length}]`;
    if (Array.isArray(value) && value.length > 50) return `[Array ${value.length}]`;
    return value;
  };
  const format = (arg) => {
    if (typeof arg === 'string') return arg;
    if (arg instanceof Error) return `${arg.name}: ${arg.message}`;
    let text;
    try { text = JSON.stringify(arg, replacer); } catch { text = String(arg); }
    if (text === undefined) text = String(arg);
    return text.length > JOB_LOG_MAX_ARG_CHARS ? `${text.slice(0, JOB_LOG_MAX_ARG_CHARS)}…` : text;
  };
  const originals = {};
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    const original = console[level];
    originals[level] = original;
    console[level] = (...args) => {
      if (lines.length < JOB_LOG_MAX_LINES) {
        const t = ((performance.now() - startedAt) / 1000).toFixed(2).padStart(8);
        lines.push(`[${t}s] ${level.toUpperCase().padEnd(5)} ${args.map(format).join(' ')}`);
      } else {
        dropped++;
      }
      original.apply(console, args);
    };
  }
  return {
    lines,
    get dropped() { return dropped; },
    restore() { for (const [level, fn] of Object.entries(originals)) console[level] = fn; },
  };
}

// The map data a level was built from, for bug reports: the export's input features (as Generate left them) and the
// map's centre, size, metres per pixel and bounds, as the sweep's test areas keep them (scripts/sweep/exportArea.mjs;
// scripts/sweep/areaFromReport.mjs makes one from a report), with a checksum of the features. It goes into the JSON
// report (export_report.json), never the Markdown one. Returns null when there is none.
export const SOURCE_DATA_DIR = 'mapng_source';

export const MAP_DATA_LICENSE = 'osm features: data from OpenStreetMap, (c) OpenStreetMap contributors, under the Open Database License (ODbL) 1.0: https://opendatacommons.org/licenses/odbl/1-0/ (www.openstreetmap.org/copyright). Building heights and outlines may include Overture Maps data (overturemaps.org), under its own licences.';

export function sourceMapData({ features, terrainData, center, levelName }) {
  if (!Array.isArray(features) || !features.length) return null;
  const text = JSON.stringify(features);
  return {
    meta: {
      name: levelName,
      center: { lat: Number(center?.lat), lng: Number(center?.lng) },
      size: terrainData?.width, mpp: Number(terrainData?.processingMetersPerPixel) || 1,
      bounds: terrainData?.bounds, fetchBounds: terrainData?.bounds,
      preprocessed: true,
    },
    features, count: features.length, bytes: text.length, checksum: cyrb53(text), license: MAP_DATA_LICENSE,
  };
}

// The export report in Markdown, from its text: underlined titles as headings, the plain section names over their
// lists as headings (one level down past the first underlined section), each bridge and tunnel its own heading, and
// the job's console log as a code block.
export function reportToMarkdown(text) {
  const lines = String(text || '').split('\n'); const out = []; let underlined = false;
  const esc = (l) => l.replace(/<(?=[A-Za-z/])/g, '\\<');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]; const nx = lines[i + 1] ?? '';
    if (l && /^=+$/.test(nx)) { out.push(`# ${esc(l)}`); i++; continue; }
    if (l && /^-{3,}$/.test(nx)) { out.push(`## ${esc(l)}`); underlined = true; i++; continue; }
    if (/^\[\s*[\d.]+s\]/.test(l)) {
      out.push('```text');
      while (i < lines.length && /^\[\s*[\d.]+s\]/.test(lines[i])) out.push(lines[i++]);
      out.push('```'); i--; continue;
    }
    if (l && !/^[-\s\[]/.test(l) && !l.endsWith(':') && /^\s*- /.test(nx)) {
      out.push(`${/^(Bridge b|Tunnel t)\d+/.test(l) ? '###' : underlined ? '###' : '##'} ${esc(l)}`); continue;
    }
    out.push(esc(l));
  }
  return out.join('\n');
}

// The export report as JSON, the one to send: every check as data, the options (no keys), the timeline, the console
// log, the Markdown report and the map data (mapData, when the Fine-tuning switch leaves it in).
const SECRET_KEY_RE = /key|token|secret|password|auth|cookie/i;

export function buildReportJson({ levelName, center, terrainData, osmRequest, options, structureChecks, processingLog, reportMarkdown, jobLog, mapData }) {
  const clean = (o) => JSON.parse(JSON.stringify(o ?? null, (k, v) => {
    if (typeof v === 'function') return undefined;
    if (k && SECRET_KEY_RE.test(k)) return undefined;
    if (ArrayBuffer.isView(v)) return `[${v.constructor.name} ${v.length}]`;
    if (Array.isArray(v) && v.length > 500 && k !== 'features') return `[Array ${v.length}]`;
    return v;
  }));
  return {
    format: 'mapng-export-report', version: 1,
    build: typeof __BUILD_HASH__ !== 'undefined' ? __BUILD_HASH__ : null,
    generatedAt: new Date().toISOString(),
    level: levelName, sessionCode: typeof options?.sessionCode === 'string' ? options.sessionCode : null,
    center: { lat: Number(center?.lat), lng: Number(center?.lng) },
    terrain: { width: terrainData?.width, height: terrainData?.height, mpp: Number(terrainData?.processingMetersPerPixel) || null, bounds: terrainData?.bounds ?? null, minHeight: terrainData?.minHeight ?? null, maxHeight: terrainData?.maxHeight ?? null },
    options: clean({ ...options, sessionCode: undefined, zipSink: undefined, onProgress: undefined }),
    osmRequest: clean(osmRequest),
    processingLog: clean(processingLog),
    structureChecks: clean(structureChecks),
    jobLog: Array.isArray(jobLog?.lines) ? jobLog.lines : [],
    report: reportMarkdown,
    mapData: mapData ?? null,
  };
}

// (53-bit string hash, cyrb53 by bryc (public domain): fast, synchronous in the browser too, as 14 hex digits)
function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed; let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/**
 * Detailed troubleshooting sections for export_report.txt: what the export
 * built (roads, bridges, buildings, furniture, vegetation, water, terrain
 * materials), the machine it ran on, and the job's console output.
 */
const onOff = (v) => (v ? 'on' : 'OFF');

/**
 * The terrain-shaping and structure switches, what each one covers and what
 * it did in this export, for export_report.txt. `section(title)` writes a
 * section heading into the caller's lines; returns the lines below it.
 */
function shapingReportLines(sh, section) {
  section('Terrain Shaping and Structures');
  const lines = [];
  const unchanged = !sh.rawTerrain && sh.includeBridges && sh.includeTunnels && sh.master && sh.roads && sh.bridges && sh.overpasses && sh.tunnels && sh.extras;
  lines.push(unchanged
    ? '- All defaults: the terrain was shaped for roads, bridges, overpasses, tunnels, sidewalks and lakes as usual.'
    : '- Some terrain shaping was switched off (advanced mode). Off means the export left those heights exactly as generated.');
  lines.push('', 'Data generation (before the export)');
  lines.push(`- Raw terrain: ${sh.rawTerrain ? 'on (no height blur, road snapping or road smoothing/levelling at generation; road curves kept)' : 'off (roads snapped, smoothed and levelled into the terrain at generation)'}`);
  if (sh.rawAreas) lines.push('- No smoothing areas: drawn (in those areas the heights were kept as downloaded at generation, eased in over 20 m at their edges, and the export held the roads on that ground)');
  lines.push('', 'Structures built');
  lines.push(`- Bridges & overpasses: ${onOff(sh.includeBridges)}${sh.includeBridges ? ` (${sh.decksBuilt} deck(s) built)` : ' (bridge roads drawn on the ground; no road lifted over another)'}`);
  lines.push(`- Tunnels: ${onOff(sh.includeTunnels)}${sh.includeTunnels ? ` (${sh.tunnelsBuilt} built)` : ' (tunnel roads drawn over the ground)'}`);
  lines.push('', 'Terrain shaping at export');
  lines.push(`- Master switch: ${onOff(sh.master)}${sh.master ? '' : ' (every switch below off)'}`);
  lines.push(`- Under roads (ground levelled to each road's smoothed profile, with side slopes): ${onOff(sh.roads)}`);
  lines.push(`- At bridges over water and valleys (approach embankments, abutment fill, ground kept clear under the deck): ${onOff(sh.bridges)}`);
  lines.push(`- At overpasses over roads (the same, for decks over another road): ${onOff(sh.overpasses)}`);
  lines.push(`- At tunnels (portal cuttings, headwall backfill, cut-and-cover cover): ${onOff(sh.tunnels)} (portal holes always open: they change no height)`);
  lines.push(`- Sidewalks, lake beds and car parks (ground under curbs and slabs, lake beds deepening away from the shore, multi-storey car park decks): ${onOff(sh.extras)}`);
  lines.push('', 'What the switches did here');
  const p = sh.plan;
  if (p) {
    const pct = p.stations ? ` (${((100 * p.fixedStations) / p.stations).toFixed(1)}%)` : '';
    lines.push(`- Road stations held exactly on the ground: ${p.fixedStations} of ${p.stations}${pct}; ordinary roads ${p.byRole.road}, bridge approaches ${p.byRole.bridge}, overpass approaches ${p.byRole.overpass}, tunnel roads and approaches ${p.byRole.tunnel}`);
    if (p.rawAreaStations) lines.push(`- Of those, in No smoothing areas: ${p.rawAreaStations}`);
    lines.push(`- Bridge/overpass roads built as plain decks (no embankment or abutment fill; deck wherever the road is ${'>'}0.1 m over the ground, its ends on the ground): ${p.rawDecks} road(s), ${sh.rawDeckParts} deck stretch(es)`);
    const spans = p.spans || [];
    if (spans.length) {
      lines.push(`- Plain decks spanning a dip rim to rim (straight from where the road leaves the ground to where it meets it again, past the OSM bridge's ends where the dip runs on): ${spans.length}`);
      for (const sp of spans.slice(0, 20)) {
        const at = (q) => `(${formatNumber(q[0], 0)}, ${formatNumber(q[1], 0)}) at ${formatNumber(q[2], 1)} m`;
        lines.push(`  - ${formatNumber(sp.length, 0)} m from ${at(sp.from)} to ${at(sp.to)}; OSM's bridge ${formatNumber(sp.osmLength, 0)} m`);
      }
      if (spans.length > 20) lines.push(`  - … ${spans.length - 20} more`);
    }
    if (p.rawDecks > spans.length) lines.push(`- Plain decks with no dip under them (flat ground or an overpass whose embankments the elevation lacks): ramped up within their own length, at up to twice the class grade`);
  } else {
    lines.push('- Road stations held on the ground: none (every road shaped as usual)');
  }
  if (sh.composedPixels != null) lines.push(`- Terrain grid points shaped for roads and structures: ${sh.composedPixels}${sh.skippedPieces ? `; ${sh.skippedPieces} road piece(s) left unshaped` : ''}`);
  if (sh.tunnelsNotFitting?.length) {
    lines.push(`- Tunnels left as roads on the ground because they don't fit the ground without shaping: ${sh.tunnelsNotFitting.length}`);
    for (const t of sh.tunnelsNotFitting.slice(0, 15)) {
      const names = [...new Set((t.osm || []).map((o) => o?.name || (o?.id != null ? `way ${o.id}` : null)).filter(Boolean))];
      lines.push(`  - ${names.join(', ') || 'unnamed'} (${formatNumber(t.length, 0)} m): ${t.reason}`);
    }
    if (sh.tunnelsNotFitting.length > 15) lines.push(`  - … ${sh.tunnelsNotFitting.length - 15} more`);
  }
  lines.push(`- Ground under sidewalks graded: ${sh.sidewalkGroundPixels} grid point(s)`);
  if (sh.lakeBedPixels != null) lines.push(`- Lake bed grid points dug: ${sh.lakeBedPixels}${sh.extras ? '' : ' (shaping off: only the survey\'s flat water surface, at most 1.5 m under the water, so the water shows over it)'}`);
  for (const lk of (sh.lakeDepths || []).slice(0, 12)) {
    lines.push(`  - ${lk.name || 'Unnamed lake'}: ${formatNumber(lk.depth, 1)} m at its deepest (${lk.source === 'osm' ? 'its OSM depth tag' : lk.source === 'dam' ? 'a reservoir: against its dam, the floor rising away from it' : lk.source === 'slope' ? `the shore's slope ${formatNumber(lk.slope * 100, 0)}% carried under the water` : 'no shore to read: the shallow bed'}), ${formatNumber(lk.reach, 0)} m from the nearest shore there`);
  }
  if (sh.seabedPixels) lines.push(`- Sea floor grid points lowered under the sea (WorldCover water at the sea's surface${sh.seabedCoarse ? ', and on the global 30 m data the ground it carries out over the sea: up to 6 m, and up to 40 m on the sea side of a mapped coastline' : ': the survey recorded the water\'s surface'}): ${sh.seabedPixels}`);
  if (sh.pierAreaPixels) lines.push(`- Piers, breakwaters and quays mapped as areas stood up 1.5 m over the sea where the elevation has them at or under it: ${sh.pierAreaPixels} grid points`);
  if (sh.lidar === null || sh.lidar === undefined) lines.push('- Measured bridge heights (US lidar): off');
  else if (sh.lidar.skipped) lines.push(`- Measured bridge heights (US lidar): not used, ${sh.lidar.skipped}`);
  else {
    const d = sh.lidar.datum;
    lines.push(`- Measured bridge heights (US lidar, USGS 3DEP ${sh.lidar.dataset}): ${sh.lidar.pinned} of ${sh.lidar.bridges} bridge stretches pinned at ${sh.lidar.stations} stations; ${sh.lidar.bridged ?? 0} more (movable spans, or measured along under 60% of their length) laid straight between measured neighbours, ${sh.lidar.partlyPinned ?? 0} more pinned along their measured runs clear of the ground (5 stations or more, 2 m over it), the rest kept the inferred profile`);
    lines.push(`  - Survey: ${sh.lidar.nodes} octree nodes, ${(sh.lidar.bytes / 1e6).toFixed(1)} MB, ${sh.lidar.points} points; tied to the terrain from its ground points: ${d.scale === 1 ? 'metres' : 'feet'}, ${d.offset >= 0 ? '+' : ''}${d.offset.toFixed(2)} m, spread ${d.spread.toFixed(2)} m over ${d.n} samples`);
    if (sh.lidar.partial.length) lines.push(`  - Not pinned (OSM way, stations measured/total): ${sh.lidar.partial.slice(0, 20).join(', ')}${sh.lidar.partial.length > 20 ? ', …' : ''}`);
  }
  if (sh.levelledUnderDecks) lines.push(`- Ground under bridge decks levelled to the ground beside them (the elevation data held the deck's own shape): ${sh.levelledUnderDecks} grid points`);
  if (sh.underDeckBedPixels) lines.push(`- Hidden water beds dug (under bridge decks, where the elevation data held the deck: a dam; along outlined rivers where the ground stood over the water): ${sh.underDeckBedPixels} grid points`);
  if (p && sh.residual) {
    lines.push(`- Worst left unmet with roads held on the ground: clearance short by ${formatNumber(sh.residual.crossing, 2)} m, water clearance short by ${formatNumber(sh.residual.water, 2)} m, grade ${formatNumber(sh.residual.grade * 100, 1)}% over the class limit, junction step ${formatNumber(sh.residual.joint, 2)} m (0 = met)`);
    lines.push('  (a plain deck must climb within its own length: it may ramp up to twice its class grade, and where even that can\'t reach the clearance, the clearance gives way)');
  }
  return lines;
}

function buildDetailedReportSections(d) {
  const lines = [];
  const section = (title) => { lines.push('', title, '-'.repeat(title.length)); };
  const countBy = (items, keyOf) => {
    const m = new Map();
    for (const it of items) { const k = keyOf(it) ?? 'n/a'; m.set(k, (m.get(k) || 0) + 1); }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const listCounts = (entries, limit = 25) => {
    for (const [k, n] of entries.slice(0, limit)) lines.push(`  - ${k}: ${n}`);
    if (entries.length > limit) lines.push(`  - … ${entries.length - limit} more`);
  };
  const td = d.terrainData;
  const minH = Number(td?.minHeight) || 0;
  const toWorld = (p) => geoToWorldPoint(p.lat, p.lng, td, d.squareSize, 0);
  const polylineLength = (pts) => {
    let L = 0;
    for (let i = 1; i < pts.length; i++) L += fastHypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    return L;
  };
  const shapeName = (o) => String(o?.shapeName || o?.class || 'n/a').split('/').pop();

  // ── Environment ────────────────────────────────────────────────────────────
  section('Environment');
  lines.push(`- MapNG build: ${typeof __BUILD_HASH__ !== 'undefined' ? __BUILD_HASH__ : 'n/a'} (${typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : 'n/a'})`);
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  lines.push(`- Browser: ${nav?.userAgent ?? 'n/a'}`);
  lines.push(`- CPU threads: ${nav?.hardwareConcurrency ?? 'n/a'}, device memory: ${nav?.deviceMemory ? `${nav.deviceMemory} GB` : 'n/a'}`);
  const mem = typeof performance !== 'undefined' ? performance.memory : null;
  lines.push(`- JS heap at report time: ${mem ? `${formatBytes(mem.usedJSHeapSize)} used of ${formatBytes(mem.jsHeapSizeLimit)} limit` : 'n/a'}`);
  lines.push(`- Disk streaming for the ZIP (OPFS): ${typeof nav?.storage?.getDirectory === 'function' ? 'available' : 'unavailable (in-memory ZIP)'}`);

  // ── Terrain shaping ────────────────────────────────────────────────────────
  if (d.shaping) lines.push(...shapingReportLines(d.shaping, section));

  // ── Roads ──────────────────────────────────────────────────────────────────
  section('Roads');
  const roadFeatures = (td?.osmFeatures || []).filter((f) => f.type === 'road' && f.geometry?.length > 1);
  {
    const measuredRoads = roadFeatures.filter((f) => f.tags?.['mapng:carriageway_width']);
    lines.push(`- Street widths measured between the buildings along them (no width tag in OSM): ${measuredRoads.length} of ${roadFeatures.length} roads${measuredRoads.length ? `; median ${formatNumber(measuredRoads.map((f) => Number(f.tags['mapng:carriageway_width'])).sort((a, b) => a - b)[Math.floor(measuredRoads.length / 2)], 1)} m curb to curb (lanes keep their class width; parking and shoulders give way or grow)` : ''}`);
  }
  const byClass = new Map();
  for (const f of roadFeatures) {
    const k = f.tags?.highway || 'n/a';
    const e = byClass.get(k) || { n: 0, m: 0, bridges: 0, tunnels: 0 };
    e.n++;
    e.m += polylineLength(f.geometry.map(toWorld));
    if (f.tags?.bridge && f.tags.bridge !== 'no') e.bridges++;
    if (f.tags?.tunnel && f.tags.tunnel !== 'no') e.tunnels++;
    byClass.set(k, e);
  }
  lines.push(`- OSM road ways in the map: ${roadFeatures.length}`);
  for (const [k, e] of [...byClass.entries()].sort((a, b) => b[1].m - a[1].m)) {
    lines.push(`  - ${k}: ${e.n} ways, ${formatNumber(e.m / 1000, 2)} km${e.bridges ? `, ${e.bridges} bridge` : ''}${e.tunnels ? `, ${e.tunnels} tunnel` : ''}`);
  }
  // generateDecalRoads returns one SimGroup per road name (and one for the
  // junction markings) with the DecalRoads inside
  const groups = d.decalRoads || [];
  const decals = [];
  const collect = (items) => {
    for (const it of items || []) {
      if (it?.class === 'DecalRoad') decals.push(it);
      else if (Array.isArray(it?.__items)) collect(it.__items);
    }
  };
  collect(groups);
  lines.push(`- Road groups (one per road name): ${groups.length}`);
  lines.push(`- DecalRoad objects: ${decals.length} (drivable, in the AI road graph: ${decals.filter((r) => Number(r.drivability) > 0).length})`);
  lines.push(`- DecalRoad nodes: ${decals.reduce((n, r) => n + (r.nodes?.length || 0), 0)}`);
  lines.push('- DecalRoads by material:');
  listCounts(countBy(decals, (r) => r.material));
  lines.push(`- Carriageways (paint cut / sidewalk input): ${(groups.carriageways || []).length}`);
  lines.push(`- Crosswalk zones: ${(groups.crosswalkZones || []).length}`);
  const footpathCount = (groups.footpaths || []).length;
  const serviceCount = groups.serviceRoads?.count || 0;
  lines.push(`- Pedestrian streets drawn (highway=pedestrian, no traffic): ${(groups.pedestrianStreets || []).length - footpathCount - serviceCount} piece(s)`);
  lines.push(`- Service roads drawn (driveways, parking aisles, alleys): ${serviceCount} piece(s), ${formatNumber((groups.serviceRoads?.length || 0) / 1000, 2)} km; in the AI road graph by ${groups.serviceRoads?.nav || 0} invisible nav road(s) along them (drivability 0.6, below the streets; driveways and private ones gated and hidden from the navigation display)`);
  if (groups.sidewalkStrips?.count) lines.push(`- Sidewalks drawn as decals (flat strips beside the lanes, no curbs): ${groups.sidewalkStrips.count} strip(s), ${formatNumber(groups.sidewalkStrips.length / 1000, 2)} km`);
  lines.push(`- Footpaths, cycleways and trails drawn (beside a street's raised sidewalk left out): ${footpathCount} piece(s), ${formatNumber((groups.footpaths || []).reduce((n, f) => n + pathLength(f.nodes), 0) / 1000, 2)} km`);
  lines.push('- Stone and brick paving (surface=sett/cobblestone/unhewn_cobblestone/paving_stones/bricks) is laid in strips about one texture tile wide: mapng_road_* materials, art/roads/main.materials.json.');

  // ── Structure checks ───────────────────────────────────────────────────────
  const sc = d.structureChecks;
  if (sc) {
    section('Structure checks');
    lines.push('- How well roads, bridges and tunnels fit together and the terrain around them. 0 is the goal for every count; "at" is world x, y in metres (F11 world editor coordinates).');
    const at = (w) => (w ? ` at (${w.at.join(', ')})` : '');
    const j = sc.joints;
    lines.push(`- Steps where roads meet (ends > ${0.1} m apart in height): ${j.steps} of ${j.joints} joints${j.worst ? `; worst ${formatNumber(j.worst.dz, 2)} m between ${j.worst.roads.join(' and ')}${at(j.worst)}` : ''}`);
    const g = sc.grades;
    const gl = (o, what) => `${o.count} stretch(es) on ${what}${o.worst ? `; worst ${formatNumber(o.worst.grade * 100, 1)}% (limit ${formatNumber(o.worst.limit * 100, 0)}%) on ${o.worst.road}${at(o.worst)}` : ''}`;
    lines.push(`- Steeper than the road class allows: ${gl(g.structure, 'bridges/tunnels')}; ${gl(g.ground, 'ground roads')}`);
    const c = sc.crossings;
    lines.push(`- Grade-separated crossings short of their clearance (6.5 m, or a tunnel's roof under a street; deck top over the road under it): ${c.short} of ${c.crossings}${c.worst ? `; worst ${formatNumber(c.worst.gap, 2)} m between ${c.worst.roads.join(' and ')}${at(c.worst)}` : ''}`);
    if (sc.groundGaps) {
      const gg = sc.groundGaps;
      lines.push(`- Ground road nodes floating over / buried in the terrain (> 0.5 m): ${gg.off} of ${gg.nodes}${gg.worst ? `; worst ${formatNumber(gg.worst.dz, 2)} m on ${gg.worst.road}${at(gg.worst)}` : ''}`);
    }
    if (sc.throughDecks) {
      const td = sc.throughDecks;
      lines.push(`- Terrain over a deck's road surface or up into its clear underside: ${td.through} of ${td.samples} samples${td.worst ? `; worst ${formatNumber(td.worst.by, 2)} m on ${td.worst.deck}${at(td.worst)}` : ''}`);
    }
    const sp = sc.spikes;
    lines.push(`- Terrain spikes / pits near structures (> 2 m off their 3×3 median): ${sp.spikes} of ${sp.pixels} pixels${sp.worst ? `; worst ${formatNumber(sp.worst.off, 2)} m${at(sp.worst)}` : ''}`);
    const rs = sc.surface;
    if (rs) {
      lines.push('- Road surface (the terrain the road smoothing left under ground roads):');
      lines.push(`  - Bumps / dips along roads (grade changing more than the class allows within 6 m): ${rs.kinks.count} of ${rs.kinks.points} points${rs.kinks.worst ? `; worst ${formatNumber(rs.kinks.worst.kink * 100, 1)}% (limit ${formatNumber(rs.kinks.worst.limit * 100, 0)}%) on ${rs.kinks.worst.road}${at(rs.kinks.worst)}` : ''}`);
      lines.push(`  - Tilted (> 8%) or humped (> 0.2 m) across the road: ${rs.cross.count} of ${rs.cross.points} cross-sections${rs.cross.worst ? `; worst tilt ${formatNumber(rs.cross.worst.tilt * 100, 1)}%, hump ${formatNumber(rs.cross.worst.hump, 2)} m on ${rs.cross.worst.road}${at(rs.cross.worst)}` : ''}`);
      lines.push(`  - Junction centres bumped or dipped (> 0.25 m off the roads 12 m out): ${rs.junctions.count} of ${rs.junctions.checked} junctions${rs.junctions.worst ? `; worst ${formatNumber(rs.junctions.worst.bump, 2)} m at ${rs.junctions.worst.roads}${at(rs.junctions.worst)}` : ''}`);
      lines.push(`  - Creases just outside road edges (ground slope changing > 30% between 1-4 m and 4-8 m out): ${rs.creases.count} of ${rs.creases.points} points${rs.creases.worst ? `; worst ${formatNumber(rs.creases.worst.change * 100, 0)}% on ${rs.creases.worst.road}${at(rs.creases.worst)}` : ''}`);
    }
    // the worst places of each check, to fly to (F11 world editor or free camera)
    const places = [
      ['Steps where roads meet (m)', sc.joints.top],
      ['Too steep on bridges/tunnels (grade)', sc.grades.structure.top],
      ['Too steep on ground roads (grade)', sc.grades.ground.top],
      ['Crossings short of clearance (m short)', sc.crossings.top],
      ['Ground roads off the terrain (m)', sc.groundGaps?.top],
      ['Terrain through decks (m)', sc.throughDecks?.top],
      ['Terrain spikes / pits (m)', sc.spikes.top],
      ['Road bumps / dips (grade change)', sc.surface?.kinks.top],
      ['Road tilted / humped across', sc.surface?.cross.top],
      ['Junction centre bumps / dips (m)', sc.surface?.junctions.top],
      ['Creases beside roads (slope change)', sc.surface?.creases.top],
    ].filter(([, list]) => list?.length);
    if (places.length) {
      lines.push('- Worst places per check (value, world x, y, what):');
      for (const [title, list] of places) {
        lines.push(`  - ${title}:`);
        for (const p of list) lines.push(`    - ${p.value} at (${p.at.join(', ')}) ${p.what}`);
      }
    }
    const sg = d.decalRoads?.structureGraph?.stats;
    if (sg) {
      lines.push(`- Structure solver graph: ${sg.nodes} nodes, ${sg.edges} edges (${sg.bridgeEdges} bridge, ${sg.tunnelEdges} tunnel), ${sg.stations} stations; ${sg.joints} joints where a road goes onto a bridge, into a tunnel or changes layer, ${sg.junctions} junctions (${sg.multiLevelJunctions} mixing layers), ${sg.ends} dead ends, ${sg.edgeOfMap} roads leaving the map`);
      const cx = d.decalRoads.structureGraph.crossings?.stats;
      if (cx) lines.push(`- Structure solver crossings: ${cx.crossings} grade-separated (${cx.byLayer} by OSM layer, ${cx.byBridge} by bridge tag, ${cx.byTunnel} by tunnel tag), ${cx.unjoined} ground roads crossing level that OSM did not join; ${cx.waterRuns} bridge run(s) over water (${cx.channels} ship channel)`);
      const pf = d.decalRoads.structureGraph.profile; const pv = d.decalRoads.structureGraph.previewChecks;
      const cl = d.decalRoads.structureGraph.classes?.stats;
      if (cl?.lengthByKind) {
        const order = ['deck', 'embankment', 'boredTunnel', 'cutAndCover', 'cutting'];
        const label = { deck: 'deck', embankment: 'embankment', boredTunnel: 'bored tunnel', cutAndCover: 'cut-and-cover', cutting: 'cutting' };
        const parts = order.filter((k) => cl.byKind[k]).map((k) => `${label[k]} ${cl.byKind[k]} (${formatNumber(cl.lengthByKind[k] / 1000, 2)} km)`);
        lines.push(`- Structure solver classes: ${parts.join(', ') || 'all ground'}; ${cl.culverts} bridge tag(s) over nothing (culverts), ${cl.untaggedDecks} untagged stretch(es) that need a deck, ${cl.openTunnels} tunnel tag(s) too shallow for a roof (open cutting)`);
      }
      const vt = d.decalRoads.structureGraph.terrain;
      if (vt) {
        const su = vt.surface;
        lines.push(`- Structure solver v2 TERRAIN APPLIED (test switch): ${vt.pixels} pixels, ${vt.capped} held under decks, ${vt.wallPixels} on retaining-wall steps, ${vt.roadUnderDeckTooLow} road-core pixels under a deck too low over them (not dug), ${vt.ms} ms; under the solver's roads: ${su.kinks.count} bumps/dips, ${su.cross.count} tilted/humped cross-sections, ${su.junctions.count} of ${su.junctions.checked} junction centres off`);
        for (const [title, list] of [['bumps/dips', su.kinks.top], ['cross-sections', su.cross.top], ['junctions', su.junctions.top]]) {
          if (list?.length) lines.push(`  - v2 worst ${title}: ${list.slice(0, 5).map((p) => `${p.value} at (${p.at.join(', ')}) ${p.what}`).join('; ')}`);
        }
      }
      if (pf && pv) {
        lines.push(`- Structure solver profile (${pf.rounds} rounds, ${pf.ms} ms): steps ${pv.joints.steps}, too steep ${pv.grades.structure.count + pv.grades.ground.count}, short crossings ${pv.crossings.short} of ${pv.crossings.crossings}; remaining violations: joints ${pf.residual.joint} m, crossings ${pf.residual.crossing} m, grade +${pf.residual.grade}, water ${pf.residual.water} m, tunnel cover ${pf.residual.cover} m`);
      }
    }
    lines.push(`- Checked in ${sc.ms} ms.`);
  }

  // ── Structures (solver) ───────────────────────────────────────────────────
  const sgr = d.decalRoads?.structureGraph;
  if (sgr?.built && sgr.classes && sgr.profile) {
    section('Structures (solver)');
    lines.push('- Every road\'s height solved at once (joints level, crossings cleared, grade limits per class, bridges over water, tunnel cover), then each stretch classed from its height over the ground and its tags; the terrain is composed once from the result.');
    const cl = sgr.classes.stats;
    const label = { deck: 'deck', embankment: 'embankment', boredTunnel: 'bored tunnel', cutAndCover: 'cut-and-cover', cutting: 'cutting', external: 'tunnel (today\'s builder)', dam: 'on a dam (the dam its structure)' };
    for (const k of ['deck', 'embankment', 'cutting', 'cutAndCover', 'boredTunnel', 'external', 'dam']) {
      if (cl.byKind[k]) lines.push(`  - ${label[k]}: ${cl.byKind[k]} stretch(es), ${formatNumber((cl.lengthByKind[k] || 0) / 1000, 2)} km`);
    }
    lines.push(`- Bridge tags over nothing (culverts, no deck): ${cl.culverts}; approaches carried on as decks where a fill would reach a road below: ${cl.carried || 0} station(s); untagged stretches that needed a deck: ${cl.untaggedDecks}${cl.untaggedBy ? ` (over water ${cl.untaggedBy.water}, over a road or railway ${cl.untaggedBy.road}, a fill would reach a road below ${cl.untaggedBy.carried}, only high over plain ground ${cl.untaggedBy.height}: ${cl.untaggedLengthBy.height} m)` : ''}`);
    const r = sgr.profile.residual;
    lines.push(`- Left unmet by the solve (0 is the goal): joints ${r.joint} m, crossings ${r.crossing} m short, grades +${r.grade} over the limit, water clearance ${r.water} m short, tunnel cover ${r.cover} m short`);
    const t = sgr.terrain;
    if (t) lines.push(`- Terrain: ${t.pixels} pixels composed in ${t.ms} ms, ${t.capped} held under decks, ${t.despiked || 0} despiked, ${t.wallPixels} on retaining-wall steps, ${t.roadUnderDeckTooLow} road-core pixels under a deck too low over them`);
    const decksList = d.bridges?.decks || [];
    if (decksList.length) {
      lines.push('- Decks (b###, parts, length, highest over the ground):');
      decksList.forEach((deck, i) => {
        let len = 0; let hi = 0;
        for (const p of deck.parts) {
          for (let k = 1; k < p.xy.length; k++) len += fastHypot(p.xy[k][0] - p.xy[k - 1][0], p.xy[k][1] - p.xy[k - 1][1]);
          const e = sgr.edges[p.edge];
          if (e) for (let k = 0; k < e.s.length; k++) if (e.s[k] >= p.s0 && e.s[k] <= p.s1) hi = Math.max(hi, sgr.profile.z[p.edge][k] - e.g[k]);
        }
        lines.push(`  - b${String(i + 1).padStart(3, '0')}: ${deck.parts.length} part(s), ${formatNumber(len, 0)} m, up to ${formatNumber(hi, 1)} m${deck.parts.some((p) => !sgr.edges[p.edge]?.bridge) ? ' (includes untagged / carried stretches)' : ''}`);
      });
    }
  }

  // ── Bridges ────────────────────────────────────────────────────────────────
  section('Bridges');
  const bridges = d.bridges;
  const decks = bridges?.decks || [];
  const partInfo = bridges?.partInfo || [];
  lines.push(`- Bridge decks: ${decks.length}, approach embankments built: ${bridges?.ramps ?? 0}`);
  lines.push(`- Decks carried on along their approach roads to climb what they cross (walled ramps): ${bridges?.carried ?? 0}`);
  lines.push(`- Roads sunk into a cutting under a deck that could not clear them: ${bridges?.sunk ?? 0}`);
  lines.push(`- Overpasses baked into the elevation, cut out under the deck: ${(bridges?.humps || []).length}${(bridges?.humps || []).length ? ` (the ground stood ${(bridges.humps).map((h) => `${formatNumber(h.lift, 1)} m`).join(', ')} over the roads under them)` : ''}`);
  lines.push('- Heights are absolute (m above sea level); "ground" is the exported terrain under the point.');
  lines.push('- An abutment far from its ground means the deck meets its road above/below the terrain: look there first.');
  const daeByKey = new Map((d.bridgeDaes || []).map((b) => [b.key, b]));
  decks.forEach((deck, i) => {
    const key = `b${String(i + 1).padStart(3, '0')}`;
    const infos = deck.parts.map((p) => partInfo[p.index] || {});
    const named = infos.filter((x) => !x.landing);
    const names = [...new Set(named.map((x) => `${x.name || 'unnamed'} [${x.highway || '?'}]`))].join(', ') || 'n/a';
    const ways = [...new Set(named.map((x) => String(x.id ?? '?').replace(/_seg_\d+$/, '')))].join(', ');
    const landings = infos.filter((x) => x.landing).length;
    const carriedOn = infos.filter((x) => x.carried).length;
    const length = deck.parts.reduce((n, p) => n + polylineLength(p.xy), 0);
    let maxGap = -Infinity; let minGap = Infinity; let sumGap = 0; let nGap = 0;
    for (const p of deck.parts) {
      p.xy.forEach(([x, y], k) => {
        const g = d.groundAtWorld(x, y);
        const gap = p.z[k] - g;
        maxGap = Math.max(maxGap, gap); minGap = Math.min(minGap, gap); sumGap += gap; nGap++;
      });
    }
    const minRoadGap = Math.min(...deck.parts.map((p) => p.minGap ?? Infinity));
    const structure = [...new Set(infos.map((x) => x.structure).filter(Boolean))].join(', ') || 'beam (default)';
    const dae = daeByKey.get(key);
    lines.push('');
    lines.push(`Bridge ${key}: ${names}`);
    lines.push(`  - OSM way(s): ${ways || 'n/a'}${landings ? `; ${landings} part(s) carried on over the approach road (lidar gap)` : ''}${carriedOn ? `; ${carriedOn} part(s) carried on along the approach to climb (walled ramp)` : ''}`);
    lines.push(`  - Length ${formatNumber(length, 1)} m in ${deck.parts.length} part(s), width ${formatNumber(2 * Math.max(...deck.parts.map((p) => p.half)), 1)} m, structure ${structure}, depth ${formatNumber(Math.max(...deck.parts.map((p) => p.depth ?? 0)), 2)} m, layer ${deck.layer ?? 'n/a'}`);
    lines.push(`  - Crosses: ${deck.crossed?.roads ?? 'n/a'} road(s), ${deck.crossed?.water ?? 'n/a'} water run(s)${deck.crossed?.nav ? `, ship channel clearance ${deck.crossed.nav} m` : ''}`);
    (deck.abutments || []).forEach(([ax, ay], j) => {
      let z = null;
      for (const p of deck.parts) {
        for (const k of [0, p.xy.length - 1]) if (fastHypot(p.xy[k][0] - ax, p.xy[k][1] - ay) < 0.6) z = p.z[k];
      }
      const g = d.groundAtWorld(ax, ay);
      const fit = typeof bridges.endHeight === 'function' ? bridges.endHeight(ax, ay) : null;
      lines.push(`  - Abutment ${j + 1} at (${formatNumber(ax, 1)}, ${formatNumber(ay, 1)}): deck ${formatNumber((z ?? NaN) + minH, 2)} m, ground ${formatNumber(g + minH, 2)} m (${z == null ? 'n/a' : `${z - g >= 0 ? '+' : ''}${formatNumber(z - g, 2)} m`}), approach road fit ${fit == null ? 'n/a' : `${formatNumber(fit + minH, 2)} m`}`);
    });
    lines.push(`  - Deck over ground: max ${formatNumber(maxGap, 2)} m, mean ${formatNumber(sumGap / Math.max(1, nGap), 2)} m, min ${formatNumber(minGap, 2)} m`);
    lines.push(`  - Lowest clearance over a crossed road: ${Number.isFinite(minRoadGap) ? `${formatNumber(minRoadGap, 2)} m` : 'n/a'}; clearance shortfall over roads: ${formatNumber(deck.roadShortfall ?? 0, 2)} m, overall (water too): ${formatNumber(deck.shortfall ?? 0, 2)} m`);
    lines.push(`  - Objects: bridge_${key}.dae + bridge_${key}_deck.dae (the road surface)${(dae?.extras || []).map((e) => ` + bridge_${key}_${e.kind}.dae`).join('')}${dae ? `, ${Math.round(dae.triangles)} triangles, origin (${dae.origin.map((v) => formatNumber(v, 1)).join(', ')})` : ' (not written: no geometry)'}`);
    if (dae?.style) lines.push(`  - Style: ${dae.style.type}${dae.style.type === 'arch' ? ' (a steel arch over the deck from 250 m in one span, else deck arches)' : ''}, ${dae.style.paint} paint${dae.style.material ? `, ${dae.style.material}` : ''}; from its ${dae.style.source}${dae.style.corridor > 1 ? `, shared by the ${dae.style.corridor} decks side by side` : ''}; ${dae.style.spans.length} span(s): ${dae.style.spans.map((sp) => `${formatNumber(sp.s1 - sp.s0, 0)} m`).join(', ')}`);
    else if (dae) lines.push('  - Style: a plain deck (no bridge type in the map: its road or outline)');
  });

  // ── Tunnels ────────────────────────────────────────────────────────────────
  section('Tunnels');
  const tun = d.tunnels;
  const bored = tun?.tunnels || [];
  const left = tun?.skipped || [];
  lines.push(`- Tunnels built: ${bored.length} (${bored.filter((t) => t.kind === 'cutcover').length} cut and cover, ${bored.filter((t) => t.kind === 'gallery').length} galleries); tunnel=yes roads left on the ground: ${left.length}; portal hole squares: ${(tun?.holes || []).length}`);
  lines.push('- Drivable tunnel=yes and tunnel=avalanche_protector roads are built (building passages, culverts and covered ways stay as they were).');
  lines.push('- A bored tunnel needs the ground over its road by the tube height + 1.5 m along most of it; short dips are filled over the tube.');
  lines.push('- One mapped under flat ground (a city deck, an underpass) is cut and cover: a box 0.8 m under the street, its approaches in trenches.');
  lines.push('- On a hillside without the rock over it (and tunnel=avalanche_protector) a gallery: a roof on valley-side columns, the hillside brought up to the roof as its back (backfilled where the slope is lower), the road where it is.');
  lines.push('- Ramps joining inside a tunnel share its bore: it widens on their side to the portal; past the shared cutting they climb out in their own trench.');
  if (bored.length) lines.push(`- Ceiling lights every ${formatNumber(d.tunnelLightSpacing ?? 8, 1)} m (every 4 m within 30 m of a portal), on day and night`);
  const describe = (osm) => [...new Set((osm || []).map((o) => `${o.name || 'unnamed'} [${o.highway || '?'}]`))].join(', ') || 'n/a';
  const ways = (osm) => [...new Set((osm || []).map((o) => String(o.id ?? '?').replace(/_seg_\d+$/, '')))].join(', ');
  const tunnelDaesByTunnel = new Map();
  for (const dae of d.tunnelDaes || []) {
    if (!tunnelDaesByTunnel.has(dae.tunnel)) tunnelDaesByTunnel.set(dae.tunnel, []);
    tunnelDaesByTunnel.get(dae.tunnel).push(dae);
  }
  for (const t of bored) {
    const a = t.line[t.iS]; const b = t.line[t.iN];
    let minCover = Infinity; let maxCover = -Infinity;
    for (let i = t.iS; i <= t.iN; i++) {
      const c = t.line[i].g - t.line[i].z;
      minCover = Math.min(minCover, c); maxCover = Math.max(maxCover, c);
    }
    const daes = tunnelDaesByTunnel.get(t.key) || [];
    lines.push('');
    lines.push(`Tunnel ${t.key}: ${describe(t.osm)}`);
    lines.push(`  - OSM way(s): ${ways(t.osm) || 'n/a'}`);
    lines.push(`  - ${t.kind === 'cutcover' ? 'Cut-and-cover box' : t.low ? 'Low box (a flat roof at the road\'s own level, the ground over it its lid)' : t.kind === 'gallery' ? `Gallery (hillside ${t.uphill > 0 ? 'right' : 'left'} up to the roof, columns on the valley side)` : 'Bore'} ${formatNumber(t.tubeLength, 1)} m of ${formatNumber(t.length, 1)} m mapped; inside width ${formatNumber(2 * t.W, 1)} m${t.maxExtra > 0 ? ` (up to ${formatNumber(2 * t.W + t.maxExtra, 1)} m where ramps join)` : ''}, crown ${formatNumber(t.crown, 2)} m over the road`);
    if (t.kind === 'gallery' && Number.isFinite(t.unbenched)) lines.push(`  - Road height: from the survey at ${t.line.length - t.unbenched} of ${t.line.length} station(s), carried through between them at ${t.unbenched}${t.roofSeen > 0 ? `; ${t.roofSeen} level stretch(es) in the survey taken for the roof, not the road` : ''}`);
    for (const br of t.branches || []) lines.push(`  - Ramp ${describe(br.osm)}: in the bore and its cutting for ${formatNumber(br.absorbed, 0)} m${br.trench > 0 ? `, then its own trench ${formatNumber(br.trench, 0)} m` : ''}`);
    // (a gallery's ends are open: the road runs on out of it, no portal; 'edge' there is not the map's edge)
    const kind = t.kind === 'gallery' ? { cut: 'open end', bridge: 'meets a bridge', edge: 'open end' } : { cut: 'cutting + wingwalls', bridge: 'meets a bridge', edge: 'map edge, no portal' };
    lines.push(`  - ${t.kind === 'gallery' ? 'End' : 'Portal'} A (${kind[t.portalKind[0]]}) at (${formatNumber(a.x, 1)}, ${formatNumber(a.y, 1)}) road ${formatNumber(a.z + minH, 2)} m; ${t.kind === 'gallery' ? 'end' : 'portal'} B (${kind[t.portalKind[1]]}) at (${formatNumber(b.x, 1)}, ${formatNumber(b.y, 1)}) road ${formatNumber(b.z + minH, 2)} m`);
    lines.push(`  - Ground over the road (before grading): ${formatNumber(minCover, 1)} to ${formatNumber(maxCover, 1)} m`);
    for (const dip of t.dips || []) lines.push(`  - Dip in the cover ${formatNumber(dip.length, 0)} m long at ${formatNumber(dip.s - t.line[t.iS].s, 0)} m in: filled up to ${formatNumber(dip.depth, 1)} m over the tube`);
    for (const [s0, s1, kind] of (t.exposed || []).filter((e) => e[2] === 'air')) lines.push(`  - Standing in the open for ${formatNumber(s1 - s0, 0)} m (too little ground over it to cover: a gallery on a ledge; no cover made up, openings where the open air is beside it)`);
    for (const [s0, s1] of (t.exposed || []).filter((e) => e[2] !== 'air')) lines.push(`  - Exposed tube ${formatNumber(s1 - s0, 0)} m (thin cover where it meets a bridge; terrain opened, not filled)`);
    if (t.arcades?.length) lines.push(`  - Gallery stretches (a flat roof on columns, open to the valley; the rest bored): ${t.arcades.map((g) => `${formatNumber(g.s0 - t.line[t.iS].s, 0)} to ${formatNumber(g.s1 - t.line[t.iS].s, 0)} m in (${g.side > 0 ? 'right' : 'left'} side open)`).join(', ')}`);
    if (t.windows?.length) lines.push(`  - Gallery windows: ${t.windows.length} (the cliff face close beside the bore), at ${t.windows.map((w) => `${formatNumber(w.s - t.line[t.iS].s, 0)} m (${w.side > 0 ? 'right' : 'left'}, ${formatNumber(w.face - t.W - LINING_M, 1)} m of rock)`).join(', ')}`);
    lines.push(`  - Terrain: ${t.gradedPixels ?? 0} grid points graded (cuttings, headwall backfill, cover), ${t.holes ?? 0} square(s) opened at the portals`);
    lines.push(`  - Lights: ${t.lights ?? 0}, zones: ${t.zones ?? 0}`);
    lines.push(`  - Objects: ${daes.map((x) => `tunnel_${x.key}.dae (${Math.round(x.triangles)} tris)`).join(', ') || 'none'}`);
  }
  if (left.length) {
    lines.push('');
    lines.push('Left on the ground (drawn over the terrain as before):');
    for (const k of left) lines.push(`  - ${describe(k.osm)} (way ${ways(k.osm) || 'n/a'}, ${formatNumber(k.length ?? 0, 0)} m): ${k.reason}`);
  }

  // ── Railways ───────────────────────────────────────────────────────────────
  const rw = d.railways?.stats;
  section('Railways');
  if (!rw) {
    lines.push('- No railway built (none in the map data, or the structure solver off). Lines of railway=rail, light_rail, subway (above ground), tram, narrow_gauge, monorail and funicular are built, and disused, preserved and abandoned lines as the kind they were (each can be left out in What to build); razed, construction and proposed ones are not.');
  } else {
    lines.push('- Each line\'s height is solved with the roads (grade limits per kind: rail 2.5 %, narrow gauge and subway 4 %, light rail 6 %, tram 7 %, funicular none), bridges and tunnels from its tags and what it crosses; the track (rails, concrete or timber sleepers, gravel ballast) is laid on the solved profile, its formation shaped into the terrain.');
    lines.push(`- Lines: ${rw.lines}; track: ${formatNumber(rw.trackKm, 2)} km (every track of a multi-track line counted), ${rw.sleepers} sleepers, ${rw.triangles} triangles in ${d.railways.daes.length} object(s)`);
    for (const [kind, v] of Object.entries(rw.byKind)) {
      const steep = rw.steepest[kind];
      lines.push(`  - ${kind.replace(/_/g, ' ')}: ${v.lines} line(s), ${formatNumber(v.km, 2)} km, ${formatNumber(v.bridgeKm, 2)} km on bridges, ${formatNumber(v.tunnelKm, 2)} km in tunnels${steep ? `; steepest ${formatNumber(steep.grade * 100, 1)} % at (${formatNumber(steep.x, 0)}, ${formatNumber(steep.y, 0)})` : ''}`);
    }
    const sk = rw.structureKm || {};
    lines.push(`- Along the lines: ${['ground', 'embankment', 'cutting', 'deck', 'external', 'boredTunnel', 'cutAndCover'].filter((k) => sk[k]).map((k) => `${{ ground: 'on the ground', embankment: 'embankment', cutting: 'cutting', deck: 'bridge', external: 'tunnel', boredTunnel: 'tunnel (unbuilt)', cutAndCover: 'cut and cover (unbuilt)' }[k]} ${formatNumber(sk[k], 2)} km`).join(', ') || 'n/a'}`);
    lines.push(`- Rail bridges: ${rw.bridgeRuns} deck run(s)${rw.bridgeNames.length ? ` (${rw.bridgeNames.slice(0, 12).join(', ')}${rw.bridgeNames.length > 12 ? ', ...' : ''})` : ''}; their decks are listed under Bridges with [railway:<kind>]`);
    lines.push(`- Rail tunnels: ${rw.tunnelRuns} run(s)${rw.tunnelNames.length ? ` (${rw.tunnelNames.slice(0, 12).join(', ')})` : ''}; built ones are listed under Tunnels. A light rail, tram or monorail line in a tunnel (a city's metro tunnel) is not built, nor a subway below ground.`);
    lines.push(`- Level crossings: ${rw.roadCrossings} with roads, ${rw.pathCrossings} with paths (the road and the rails at one height, the crossing surfaced with the game's tram-rail decal); ${rw.unjoinedCrossings} where a road and a line pass through each other with no shared node (laid level, no ballast across the road)`);
    lines.push(`- Trams in their streets (drawn on the street with the tram-rail decal, no track bed): ${rw.streetTramLines} line(s), ${formatNumber(rw.streetTramKm, 2)} km`);
  }

  // ── Buildings ──────────────────────────────────────────────────────────────
  section('Buildings');
  const br = d.buildingReport || {};
  const st = br.stats;
  if (!st) {
    lines.push('- No buildings exported (none in the map, or buildings off).');
  } else {
    lines.push(`- OSM building footprints: ${st.footprints}, built: ${br.built}`);
    lines.push(`- Skipped: invalid geometry ${st.skipped.badGeometry}, under 4 m² ${st.skipped.tiny}, over 50,000 m² (non-industrial) ${st.skipped.oversize}, no terrain under them ${st.skipped.noGround}, over the building cap ${st.skipped.overCap}, bridge piers / towers mapped as buildings (drawn by the bridges) ${st.skipped.bridgeParts || 0}`);
    if (st.otherChunk) lines.push(`- Left to the neighbouring chunks (their middle is outside this chunk's core): ${st.otherChunk}`);
    lines.push(`- Shapes: ${br.tiles ?? 0} building tile(s) (each a full detail level near the camera and a lite one from about ${BUILDING_LITE_FROM_M} m: no laid-over windows, soffits or small details), ${br.meshes} full mesh(es), ${Math.round(br.triangles)} triangles; collision: the lite walls and roofs`);
    const avg = (a) => (br.built ? a.sum / br.built : NaN);
    lines.push(`- Floors: min ${br.built ? st.floors.min : 'n/a'}, mean ${formatNumber(avg(st.floors), 1)}, max ${st.floors.max}`);
    lines.push(`- Eave height: min ${br.built ? formatNumber(st.height.min, 1) : 'n/a'} m, mean ${formatNumber(avg(st.height), 1)} m, max ${formatNumber(st.height.max, 1)} m`);
    const hs = st.heightSource || {};
    lines.push(`- Heights from: OSM tags ${hs.tagged || 0}, Overture (Microsoft / Google ML) ${hs.overture || 0}, the median of tagged neighbours of the same kind within 120 m ${hs.neighbours || 0}, estimated from class and size ${hs.estimated || 0}`);
    lines.push(`- On sloping ground: ${st.groundSpread.over3m} footprint(s) span more than 3 m of terrain (max ${formatNumber(st.groundSpread.max, 1)} m; their plinth reaches the lowest corner)`);
    lines.push(`- Shop fronts: ${st.shopFronts}, offices: ${st.offices}, courtyards (inner rings): ${st.withHoles}`);
    const dt = st.details || {};
    lines.push(`- Details: parapets ${dt.parapets || 0}, shop awnings / fascias ${dt.shopfronts || 0}, verandas ${dt.veranda || 0}, door hoods ${dt.hood || 0}, front steps ${dt.steps || 0}, chimneys ${dt.chimneys || 0}, roof plant pieces ${dt.roofPlant || 0}, church towers ${dt.towers || 0}, domes ${dt.domes || 0}, silos / tanks ${dt.silos || 0}, passage openings ${dt.passages || 0}, castles / forts ${dt.forts || 0} (merlons ${dt.merlons || 0}, sentry boxes ${dt.sentryBoxes || 0}, corner towers ${dt.cornerTowers || 0}, gates ${dt.gates || 0})`);
    if (dt.overTunnels) lines.push(`- Walls standing in a tunnel's tube (a building mapped over the tunnel): ${dt.overTunnels} stretch(es) start on the tube's roof`);
    lines.push(`- Roofs on houses that are not one rectangle (an L, a T, a U: a main roof and a cross gable over each wing, where the footprint is a few rectangles along its own walls): ${dt.multiRoofs || 0} house(s), ${dt.crossGables || 0} wing roof(s); any other shape up to 1,200 m2, courtyards too, a hipped roof from its straight skeleton: ${dt.skeletonRoofs || 0}`);
    {
      const tp = br.texturePack; const ps = st.packSets || {};
      lines.push(tp
        ? `- Building texture pack (${tp.quality || '?'}, version ${tp.version || '?'}): ${tp.sets} set(s) used, ${formatNumber(tp.bytes / 1048576, 1)} MB copied into the level. Per set, the buildings that take it: ${Object.entries(ps).sort((a, b) => b[1] - a[1]).map(([id, n]) => `${id} ${n}`).join(', ') || 'none'}`
        : '- Building texture pack: off');
    }
    if (st.uses || dt.historic) lines.push(`- Building uses with their own look (from the building's tags or a point inside it): ${Object.entries(st.uses || {}).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}; historic ${dt.historic || 0}. Hotel canopies ${dt.hotelCanopies || 0}, flags ${dt.hotelFlags || 0}, rooftop signs ${dt.hotelSigns || 0}; pub signs ${dt.pubSigns || 0}; café signs ${dt.cafeSigns || 0}; string courses ${dt.courses || 0}`);
    if (br.sportsLights && Object.keys(br.sportsLights).length) lines.push(`- Floodlights (poles by kind of venue, grandstand downlights; OSM lit=no respected, road courses and off-road tracks only with lit=yes): ${Object.entries(br.sportsLights).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    if (br.dragGrade?.strips) lines.push(`- Drag strips graded smooth (always, whatever the shaping switches: a real strip is laser-graded): ${br.dragGrade.strips}, ${br.dragGrade.pixels} terrain points; bumps along the centre line ${formatNumber(br.dragGrade.before * 100, 1)} cm rms before, ${formatNumber(br.dragGrade.after * 100, 1)} cm after (the strip's own grade kept, smoothed over ±${DRAG_PROFILE_M} m)`);
    if (dt.racing) lines.push(`- Racetracks (highway=raceway by kind: kerbs round paved bends, kart tyre walls, a dirt oval's wall and catch fence, a drag strip's light tree and walls; area=yes raceways as surfaces): ${Object.entries(dt.racing).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    if (dt.pitches) lines.push(`- Sports fields (OSM leisure=pitch / track by sport=*: surface by surface=* or the sport's usual one, regulation markings scaled to the mapped size, goals, posts, hoops, nets, fences): ${Object.entries(dt.pitches).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    if (dt.seating) lines.push(`- Seating (building=grandstand, leisure=bleachers: tiered seats facing the nearest field): ${Object.entries(dt.seating).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    if (dt.pools) lines.push(`- Swimming pools (OSM leisure=swimming_pool, outdoors: sunk in the ground with a deck, its terrain squares opened; lane pools, wading pools, above-ground pools): ${Object.entries(dt.pools).map(([k, v]) => `${k} ${v}`).join(', ')}; shapes (free-form outlines smoothed, the rest as mapped): ${Object.entries(dt.poolShapes || {}).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    if (dt.dams?.length) lines.push(`- Dams (OSM waterway=dam, concrete over the gap the elevation data left; the terrain as the data has it): ${dt.dams.map((d) => `${d.name || 'unnamed'} (up to ${d.gap} m tall over the ground)`).join(', ')}`);
    if (dt.fountains) lines.push(`- Fountains (OSM amenity=fountain / drinking_water, by kind from fountain=* and shape: stone basins with water, bowls, jets, obelisks, pools, wall spouts, splash pads, drinking posts): ${Object.entries(dt.fountains).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    const sorted = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]);
    lines.push('- Kinds:'); listCounts(sorted(st.kinds));
    lines.push('- OSM building=* classes:'); listCounts(sorted(st.classes), 30);
    lines.push('- Roofs:'); listCounts(sorted(st.roofs));
    lines.push('- Wall materials:'); listCounts(sorted(st.walls));
  }
  const bc = d.buildingConflicts;
  if (bc) {
    lines.push(`- Buildings on roads (each footprint checked against the roads' driving lanes; tunnels, building passages, covered ways, bridges, driveways and parking aisles never count):`);
    lines.push(`  - Machine-learned / cadastre outlines (Overture, no OSM source) on a road, left out: ${bc.dropped.length}`);
    lines.push(`  - OSM buildings reaching into the lanes, cut back along the lanes' edge: ${bc.clipped.length} (OSM buildings are never left out)`);
    lines.push(`  - OSM buildings largely on a road, kept as mapped: ${bc.flagged.length}${bc.flagged.length ? ' (check these in the map data: a misplaced footprint, or a road through a passage not tagged tunnel=building_passage)' : ''}`);
    for (const x of bc.flagged.slice(0, 25)) lines.push(`    - ${x.id}: ${Math.round(x.share * 100)}% of it on the lanes`);
    if (bc.flagged.length > 25) lines.push(`    - … ${bc.flagged.length - 25} more`);
  }

  // ── Sidewalks and street furniture ─────────────────────────────────────────
  section('Sidewalks and Street Furniture');
  const sw = d.sidewalks || {};
  lines.push(`- Sidewalk curb runs: ${(sw.runs || []).length}, raised walkways away from the curb: ${(sw.walkRuns || []).length}, piers and footbridges: ${(sw.deckRuns || []).length}, gangways: ${sw.gangways?.ramp ?? 0} ramps + ${sw.gangways?.stairs ?? 0} stairs, meshes: ${(sw.meshes || []).length}, triangles (with medians): ${sw.triangles ?? 0}`);
  const swg = d.structureChecks?.sidewalks;
  if (swg) lines.push(`- Sidewalks on the terrain: ${swg.floating} of ${swg.samples} samples floating, ${swg.buried} buried; ground graded under them: ${sw.groundPixels ?? 0} pixels${swg.worst ? `; worst ${swg.worst.gap} m at (${swg.worst.at.join(', ')}) on a ${swg.worst.road}` : ''}`);
  const medianRuns = sw.medianRuns || [];
  const medianM = medianRuns.reduce((n, r) => n + polylineLength(r.points), 0);
  lines.push(`- Divided-road medians: ${medianRuns.length} island run(s), ${formatNumber(medianM / 1000, 2)} km of curb, on ${new Set(medianRuns.map((r) => r.owner)).size} carriageway(s)`);
  const sp = d.streetProps || {};
  const mp = d.mappedStreetProps || {};
  lines.push(`- Street props placed: ${(sp.hydrants || []).length} hydrants, ${(sp.bins || []).length} bins, ${(sp.benches || []).length} benches, ${(sp.poles || []).length} utility poles (${(sp.poles || []).filter((p) => p.type === 'tower').length} of them lattice towers on high-voltage lines), ${(sp.wires || []).length} power line spans`);
  if (sp.countryPoles === false) lines.push('- Utility poles: only the ones OpenStreetMap maps. Pole lines along country roads are added where they are the norm (North America, Japan, Australia, New Zealand), not here.');
  lines.push(`- Mapped in OSM: ${(mp.hydrants || []).length} hydrants, ${(mp.bins || []).length} bins`);
  const sig = d.signalData || {};
  lines.push(`- Traffic signals: ${(sig.instances || []).length} signal instances, ${(sig.controllers || []).length} controllers, ${(sig.sequences || []).length} sequences, ${(d.trafficSignalObjects || []).length} signal objects`);
  lines.push(`- Road signs: ${(d.signObjects || []).length}`);
  listCounts(countBy(d.signObjects || [], (o) => String(o.name || '').replace(/^sign_/, '').replace(/_\d+$/, '')));
  lines.push(`- Barriers / fences: ${(d.barrierObjects || []).length}`);
  listCounts(countBy(d.barrierObjects || [], shapeName), 15);
  lines.push(`- Lamps, benches and other furniture: ${(d.streetFurnitureObjects || []).length}`);
  { const c = d.streetFurnitureObjects?.tagObjectCounts || {}; lines.push(`- Mapped objects placed from the model picks (bus stops with and without a shelter, post boxes, picnic tables, flagpoles, recycling bins, information boards): ${Object.keys(c).length ? Object.entries(c).map(([k, v]) => `${v} ${k}`).join(', ') : 'none mapped here'}`); }
  listCounts(countBy(d.streetFurnitureObjects || [], shapeName), 15);
  lines.push(`- Fuel / charging station objects: ${(d.fuelStationObjects || []).length}`);
  if (d.barrierObjects?.gateStats?.length) lines.push(`- Open gates and openings: ${d.barrierObjects.gateStats.map(([k, v]) => `${v} ${k}`).join(', ')}`);
  const bp = d.bollardPlacement;
  if (bp) lines.push(`- Bollards (OSM barrier=bollard): ${bp.bollards.length} placed (${bp.bollards.filter((b) => b.material === 'concrete').length} concrete), ${bp.skipped.onRoad} on drawn roads left out, ${bp.skipped.blocked} under bridges`);
  const cv = d.curveWarnings;
  if (cv) lines.push(`- Curve warnings from road geometry: ${cv.props.length} signs${cv.props.length ? ` (${Object.entries(cv.counts).map(([k, v]) => `${v} ${k}`).join(', ')})` : ''}`);
  const cm = d.calming || {};
  lines.push(`- Traffic calming placed: ${Object.entries(cm.counts || {}).map(([k, v]) => `${v} ${k}`).join(', ') || 'none'} (${(d.trafficCalmingObjects || []).length} objects, ${(cm.chevrons || []).length} chevron decals, ${(cm.signs || []).length} warning signs)`);
  if (cm.skipped && Object.values(cm.skipped).some(Boolean)) {
    lines.push(`- Traffic calming skipped: ${cm.skipped.offRoad || 0} not on a drawn or service road, ${cm.skipped.unsupported || 0} of other kinds (dips, islands, chokers...)`);
  }

  // ── Vegetation ─────────────────────────────────────────────────────────────
  section('Vegetation');
  const forest = [...(d.forestPlacements || new Map()).entries()].map(([type, list]) => [type, list.length]).sort((a, b) => b[1] - a[1]);
  lines.push(`- Forest item types: ${forest.length}, placements: ${forest.reduce((n, [, c]) => n + c, 0)}`);
  listCounts(forest, 60);
  lines.push(`- Ground cover objects: ${(d.groundCoverObjects || []).length}`);
  for (const g of d.groundCoverObjects || []) lines.push(`  - ${g.name || 'n/a'} (material ${g.material || 'n/a'})`);

  // ── Water ──────────────────────────────────────────────────────────────────
  section('Water');
  lines.push(`- Water objects: ${(d.waterObjects || []).length}`);
  listCounts(countBy(d.waterObjects || [], (o) => o.class));
  const ws = d.waterObjects?.stats;
  if (ws?.sea?.blocks != null) lines.push(`- Sea: ${ws.sea.blocks} WaterBlocks in place of the sea-level plane (ground or a cut below sea level the open sea doesn't reach stays dry; no water in a tunnel's trenches, none deeper than its roof over the tube)`);
  if (ws?.pools?.poolBlocks || ws?.pools?.fountainBlocks) lines.push(`- Pool and fountain water: ${ws.pools.poolBlocks} WaterBlocks in ${ws.pools.pools} pools, ${ws.pools.fountainBlocks} in ${ws.pools.fountains} fountains (clear, pale blue, slow ripples; each reaching under its coping or rim)`);
  if (ws?.backdrop) lines.push(`- Water over the backdrop (the lakes, ponds and rivers round the map): ${ws.backdrop.blocks} lake WaterBlocks in ${ws.backdrop.lakes} lakes, ${ws.backdrop.rivers} rivers`);
  if (ws?.lakes?.riverAreas) lines.push(`- Wide or tidal rivers as area water (WaterBlocks at the river's level, no River ribbon in them): ${ws.lakes.riverAreas}`);
  if (ws?.lakes?.clippedOverTunnels) lines.push(`- Lake tiles held over a tunnel's roof: ${ws.lakes.clippedOverTunnels}`);
  if (ws?.rivers?.nodesClippedOverTunnels) lines.push(`- River nodes held over a tunnel's roof (or left out over its trench): ${ws.rivers.nodesClippedOverTunnels}`);

  // ── Terrain materials ──────────────────────────────────────────────────────
  section('Terrain Materials');
  const names = d.pbrResult?.materialNames || ['DefaultMaterial'];
  const layerMap = d.pbrResult?.layerMap;
  if (layerMap?.length) {
    const counts = new Float64Array(256);
    for (let i = 0; i < layerMap.length; i++) counts[layerMap[i]]++;
    names.forEach((n, i) => lines.push(`  - ${i}: ${n} — ${formatNumber((counts[i] / layerMap.length) * 100, 2)}% of the terrain`));
  } else {
    names.forEach((n, i) => lines.push(`  - ${i}: ${n}`));
  }

  // ── Console ────────────────────────────────────────────────────────────────
  section('Job Console Log');
  const log = d.jobLog;
  if (!log) {
    lines.push('- n/a');
  } else {
    lines.push(`- ${log.lines.length} line(s) from the start of the export to this report (ZIP compression follows it)${log.dropped ? `; ${log.dropped} later line(s) dropped over the ${JOB_LOG_MAX_LINES}-line cap` : ''}.`);
    lines.push('');
    for (const line of log.lines) lines.push(line);
  }
  return lines;
}

/**
 * Build the plaintext export diagnostics report bundled in the level zip.
 */
export function buildBeamNGExportReport({
  terrainData,
  originalTerrainData,
  center,
  options,
  levelName,
  levelDisplayName,
  biome,
  squareSize,
  satelliteTexSize,
  worldSize,
  exportStartedAt,
  reportGeneratedAt,
  processingLog,
  effectivePbrSource,
  waterObjects,
  barrierObjects,
  barrierMeshSplineGroups,
  decalRoadCount,
  forestPlacements,
  forestFiles,
  groundCoverObjects,
  osmDaeBlob,
  backdropDaeBlob,
  backdropTextureFiles,
  backdropDiagnostics,
  mapngFlagFiles,
  didCropToSquare,
  detail = null,
  spawnReport = null,
}) {
  const minHeight = Number(terrainData?.minHeight);
  const maxHeight = Number(terrainData?.maxHeight);
  const heightDiff = maxHeight - minHeight;
  const totalAreaM2 = worldSize * worldSize;
  const bounds = terrainData?.bounds ?? {};
  const selectedResolution = Number(options?.requestedResolution);
  const requestedProcessingMpp = Number(options?.requestedProcessingMetersPerPixel);
  const sourceProcessingMpp = Number(originalTerrainData?.processingMetersPerPixel);
  const terrainSampleSummary = summarizeTerrainSamples(terrainData);
  const osmSummary = summarizeOsmFeatures(terrainData?.osmFeatures);
  const originalOsmSummary = summarizeOsmFeatures(originalTerrainData?.osmFeatures);
  const forestPlacementCount = Array.from(forestPlacements.values()).reduce((sum, placements) => sum + placements.length, 0);
  const terrainMaterialCount = Array.isArray(options?.terrainMaterialNames) ? options.terrainMaterialNames.length : 0;
  const startedMs = exportStartedAt instanceof Date ? exportStartedAt.getTime() : NaN;
  const reportGeneratedMs = reportGeneratedAt instanceof Date ? reportGeneratedAt.getTime() : NaN;
  const totalDurationMs = reportGeneratedMs - startedMs;
  const reportLines = [
    'MapNG BeamNG Level Export Report',
    '================================',
    '',
    'Summary',
    `- Level display name: ${levelDisplayName}`,
    `- Level folder name: ${levelName}`,
    // (nobody picks it any more: worked out from the place, services/beamngRegion.js)
    `- Regional look (worked out from the place; the ground textures, lamps, rocks and ground cover follow it): ${biome?.label || biome?.name || biome?.id || 'n/a'}`,
    `- Export started (UTC): ${formatIsoTimestamp(exportStartedAt)}`,
    `- Report generated (UTC): ${formatIsoTimestamp(reportGeneratedAt)}`,
    `- Processing time before ZIP compression: ${formatDurationMs(totalDurationMs)}`,
    // (the whole control panel as one line: paste it into MapNG to get these settings)
    ...(typeof options?.sessionCode === 'string' && options.sessionCode ? [`- Session config (paste into MapNG): ${options.sessionCode}`] : []),
    '',
    'Terrain',
    `- Requested resolution: ${Number.isFinite(selectedResolution) ? `${selectedResolution} px` : 'n/a'}`,
    `- Requested processing resolution: ${Number.isFinite(requestedProcessingMpp) ? `${formatNumber(requestedProcessingMpp, 3)} m/px` : 'n/a'}`,
    `- Source processing resolution used: ${Number.isFinite(sourceProcessingMpp) ? `${formatNumber(sourceProcessingMpp, 3)} m/px` : 'n/a'}`,
    `- Exported terrain size: ${terrainData?.width ?? 'n/a'} x ${terrainData?.height ?? 'n/a'} px`,
    `- Terrain texture size: ${satelliteTexSize} x ${satelliteTexSize} px`,
    `- Height range min/max: ${formatNumber(minHeight, 2)} m / ${formatNumber(maxHeight, 2)} m`,
    `- Height difference: ${formatNumber(heightDiff, 2)} m`,
    // (the game's terrain holds heights in 16 bits: the map's relief / 65535 is the smallest step it can
    // make. Past about 10 mm every road is a fine staircase a force-feedback wheel feels: tester report)
    `- Terrain height step: ${formatNumber((heightDiff / 65535) * 1000, 1)} mm (the game stores terrain heights in 16 bits, so the smallest step is the map's height difference / 65,535${heightDiff / 65535 > 0.01 ? '; over about 10 mm roads feel finely rough through a steering wheel: a map with less height difference, a smaller area or one without its highest peaks, is smoother' : ''})`,
    `- Scale: ${formatNumber(squareSize, 3)} m/px`,
    `- World size: ${formatNumber(worldSize, 2)} m x ${formatNumber(worldSize, 2)} m`,
    `- Total area: ${formatNumber(totalAreaM2, 2)} m^2 (${metersToKm2(totalAreaM2)} km^2)`,
    `- Center coordinates: ${formatNumber(center?.lat, 6)}, ${formatNumber(center?.lng, 6)}`,
    `- Bounds north/south/east/west: ${formatNumber(bounds.north, 6)}, ${formatNumber(bounds.south, 6)}, ${formatNumber(bounds.east, 6)}, ${formatNumber(bounds.west, 6)}${bounds.angle ? ' (the box round the turned map)' : ''}`,
    ...(bounds.angle ? [`- Turned: the level's up points ${bounds.angle} degrees east of true north (map ${Math.round(bounds.frame?.wM || 0)} x ${Math.round(bounds.frame?.hM || 0)} m along its own axes); the sun, moon and stars turned to match on load`] : []),
    `- Elevation source used: ${resolveElevationSourceLabel(originalTerrainData, options?.elevationSource)}${surveyGapNote(originalTerrainData)}`,
    ...(originalTerrainData?.groundFilterInfo ? [`- Ground under buildings (global 30 m): ${(() => { const g = originalTerrainData.groundFilterInfo;
      if (g.applied) return `taken out: ${(g.share * 100).toFixed(0)}% of the area lowered, mean ${g.meanCut.toFixed(1)} m, up to ${g.maxCut.toFixed(1)} m (rooftop signal ${g.dsmSlope.toFixed(2)}; GEDTM30, OpenGeoHub, CC-BY 4.0${g.copMixed ? '; averaged with Copernicus GLO-30, DLR e.V. / Airbus, EU and ESA, via Mapterhorn' : ''})`;
      return { bare_earth_already: 'not needed, the elevation here is bare earth already', gedtm_unavailable: 'skipped, GEDTM30 not reachable', error: 'skipped after an error', no_fit: 'skipped, not enough map data' }[g.reason] || `skipped (${g.reason})`; })()}`] : []),
    `- Source GeoTIFF source: ${originalTerrainData?.sourceGeoTiffs?.source ? String(originalTerrainData.sourceGeoTiffs.source).toUpperCase() : 'n/a'}`,
    `- Normalized terrain size for BeamNG (square power-of-two): ${formatBool(didCropToSquare)}`,
    `- Terrain samples (valid/no-data/total): ${terrainSampleSummary.valid}/${terrainSampleSummary.noData}/${terrainSampleSummary.total}`,
    `- Terrain no-data ratio: ${Number.isFinite(terrainSampleSummary.noDataRatio) ? `${formatNumber(terrainSampleSummary.noDataRatio * 100, 2)}%` : 'n/a'}`,
    `- Terrain sample warning: ${terrainSampleSummary.allInvalid ? 'ALL_ELEVATION_SAMPLES_INVALID (export likely unreliable)' : 'none'}`,
    '',
    'Selected Export Options',
    // (the Setup step's choices made before Generate: the terrain and the map data were made with them)
    ...(options?.workflow ? [`- Made for: ${{ level: 'a BeamNG level', assets: 'assets for creators', both: 'a BeamNG level and assets' }[options.workflow] || options.workflow}`] : []),
    ...(options?.terrainMode ? [`- Terrain choice: ${{ ready: 'Ready to drive', custom: 'Custom', untouched: 'Untouched' }[options.terrainMode] || options.terrainMode}`] : []),
    ...(typeof options?.measureRoadWidths === 'boolean' ? [`- Road widths measured from the satellite picture (at Generate): ${formatBool(options.measureRoadWidths)}`] : []),
    ...(typeof options?.osmLinesAsDrawn === 'boolean' ? [`- Map lines kept as drawn (at Generate): ${options.osmLinesAsDrawn ? 'Yes (every line point to point)' : 'No (road, railway and path corners rounded)'}`] : []),
    ...(typeof options?.pavedAreasRounded === 'boolean' ? [`- Paved area outlines rounded (at Generate): ${formatBool(options.pavedAreasRounded)}`] : []),
    `- Base texture: ${options?.baseTexture ?? 'n/a'}`,
    // (how the Game texture painted the ground under mapped areas; it is painted at Generate, so its own log line is in
    // the browser's console, not here: services/gameTextureBlend.js, osmTexture.js groundPaintedAsMapped)
    ...(options?.baseTexture === 'game' ? [`- Game texture, ground under mapped areas: ${(options?.gameTextureGround || readGameTextureGround()) === 'map' ? 'OSM only (every mapped area as mapped)' : 'OSM and satellite (green areas and small or narrow ones as mapped; large woods, fields and land use from the satellite picture)'}; satellite detail ${Number.isFinite(Number(options?.gameTextureBlend)) ? Number(options.gameTextureBlend) : readGameTextureBlend()} %`] : []),
    `- Include buildings: ${formatBool(options?.includeBuildings)}`,
    `- Include bridges & overpasses: ${formatBool(options?.includeBridges !== false)}`,
    `- Include tunnels: ${formatBool(options?.includeTunnels !== false)}`,
    `- Terrain shaping at export (master): ${formatBool(options?.shapeTerrain !== false)}`,
    `- Shape terrain under roads / at bridges / at overpasses / at tunnels / sidewalks+lakes+car parks / fine ground detail (global 30 m): ${[options?.shapeRoads, options?.shapeBridges, options?.shapeOverpasses, options?.shapeTunnels, options?.shapeExtras, options?.shapeDetail].map((v) => (options?.shapeTerrain !== false && v !== false ? 'Yes' : 'No')).join(' / ')}`,
    `- Raw terrain at data generation: ${formatBool(!!originalTerrainData?.raw)}`,
    '  (details: "Terrain Shaping and Structures" below)',
    `- Include backdrop: ${formatBool(options?.includeBackdrop)}`,
    `- PBR materials: ${effectivePbrSource === 'none' ? 'No' : 'Yes'}`,
    `- PBR source requested: ${options?.requestedPbrSource ?? 'n/a'}`,
    `- PBR source used: ${effectivePbrSource}`,
    `- Include water: ${formatBool(options?.includeWater)}`,
    `- Measured bridge heights (US lidar): ${formatBool(options?.lidarDecks !== false)}`,
    `- Include native barriers: ${formatBool(options?.includeNativeBarriers)}`,
    `- Safe caps on content: ${options?.safeCaps === false ? 'No (everything in the map built)' : `Yes (at most ${Object.entries(SAFE_CAPS).map(([k, v]) => `${v} ${k}`).join(', ')})`}`,
    `- Include trees/bushes: ${formatBool(options?.includeTrees)}`,
    `- Forest density: ${options?.forestDensity || 'normal'} (×${forestDensityMultiplier(options?.forestDensity)} the base tree rates; woods ~${Math.round(36 * forestDensityMultiplier(options?.forestDensity))} trees/ha)`,
    ...(sanitizeTreeKindsOff(options?.treeKindsOff).length ? [`- Tree kinds left out (Fine-tuning): ${sanitizeTreeKindsOff(options.treeKindsOff).join(', ')} (trees with a species in the map keep it)`] : []),
    ...(sanitizeTreeSwaps(options?.treeSwaps).length ? [`- Tree kinds swapped (Fine-tuning): ${sanitizeTreeSwaps(options.treeSwaps).map((s) => s.replace('>', ' planted as ')).join('; ')}`] : []),
    ...(sanitizeTreeModelsOff(options?.treeModelsOff).length ? [`- Tree models left out (Fine-tuning): ${sanitizeTreeModelsOff(options.treeModelsOff).join(', ')}`] : []),
    `- Include rocks: ${formatBool(options?.includeRocks)}`,
    `- Street parking assumed where none is mapped: ${formatBool(options?.assumeParking === true)}`,
    `- Winter Wonderland (Setup > Extras: snow over everything, ice on bridges and beside water, firs, Christmas lights; needs BeamNG 0.41): ${formatBool(options?.winterWonderland === true)}`,
    ...(options?.winterWonderland === true ? [`- Winter Wonderland, icy roads (bridge decks, roads beside water): ${formatBool(options?.winterIcyRoads !== false)}`, `- Winter Wonderland, snowfall: ${formatBool(options?.winterSnowfall !== false)}`] : []),
    `- Ground levelled under footpaths and cycleways: ${options?.levelPaths === true ? (options?.shapeTerrain === false || options?.shapeExtras === false ? 'asked for, not done (terrain shaping for sidewalks, lakes and car parks is off)' : 'Yes') : 'No'}`,
    `- Map data bundled for bug reports (in export_report.json): ${formatBool(options?.bundleOsm !== false)}`,
    `- Roads follow the lidar survey's slope: ${originalTerrainData?.coarseElevation ? 'no (coarse elevation here: class grades)' : options?.roadsFollowSurvey !== false ? 'every road but motorways and trunk roads, 35% at most' : 'tertiary roads and smaller, 35% at most; main roads keep their class grade (switched off)'}`,
    `- View distance: ${viewDistanceChoice(options?.viewDistance) === 'auto' ? 'auto (the map\'s width, 4 km at least, 16 km at most)' : `${viewDistanceChoice(options?.viewDistance)} m`} (LevelInfo visibleDistance)`,
    `- Road surfaces: ${options?.roadSurface === 'hero' ? 'Hero Roads (experimental): built by a script when the level loads, over MapNG\'s decal roads (hidden under them, kept for traffic); editable in the World Editor > Hero Road, rebuilt from MapNG\'s roads at each load' : options?.roadSurface === 'mesh' ? 'Mesh Roads (experimental): a MeshRoad deck saved in the level under each paved road on the ground, MapNG\'s decal roads drawn on it (and kept for traffic)' : 'decal roads'}`,
    `- Include sidewalks: ${formatBool(options?.includeSidewalks !== false)}${options?.includeSidewalks !== false ? ` (${options?.sidewalkStyle === 'decal' ? 'as decals: flat strips on the ground, no curbs' : `as meshes: raised slabs with curbs, ${Math.round((CURB_HEIGHTS_M[options?.curbHeight] ?? CURB_HEIGHTS_M.standard) * 100)} cm high`})` : ''}`,
    ...(() => {
      // What to build (services/buildContent.js): the features switched off and the OSM left out for them
      const cf = options?.contentFilter;
      if (!cf || (!cf.off.length && !cf.tags.length)) return ['- What to build: everything'];
      const top = Object.entries(cf.byTag || {}).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `${k} ${n}`).join(', ');
      return [
        `- What to build, switched off: ${cf.off.length ? cf.off.join(', ') : 'none'}`,
        ...(cf.userTags.length ? [`- OSM tags left out one by one: ${cf.userTags.join(', ')}`] : []),
        `- OSM features left out for them: ${cf.removed}${top ? ` (${top})` : ''}`,
      ];
    })(),
    '',
    'Generated Content',
    `- Terrain materials written: ${terrainMaterialCount}`,
    `- DecalRoad groups (one per road name; DecalRoads under Roads below): ${decalRoadCount}`,
    `- Barrier folders: ${barrierMeshSplineGroups.length}`,
    `- Barrier TSStatic objects: ${barrierObjects.length}`,
    `- Water objects generated: ${waterObjects.length}`,
    `- Forest placement groups: ${forestPlacements.size}`,
    `- Forest placement files: ${forestFiles.length}`,
    `- Forest placements total: ${forestPlacementCount}`,
    // (trees OSM maps one by one: always built, beamngVegetation.js MAPPED_TREE_PLACEMENTS)
    ...(forestPlacements?.roadReach ? [`- Trees and bushes by roads: each keeps its own model's low reach (roots, trunk and boughs below 4.5 m) off roads, sidewalks and railways: ${forestPlacements.roadReach.cleared} more left out than the plain 2 m margin would${forestPlacements.roadReach.cleared ? ` (widest clearance ${forestPlacements.roadReach.widest.toFixed(1)} m)` : ''}`] : []),
    ...(forestPlacements?.mappedTrees ? [`- Mapped trees (natural=tree points): ${forestPlacements.mappedTrees.placed} built where they are mapped${forestPlacements.mappedStanding ? `, ${forestPlacements.mappedStanding.road} of them on or by a road, sidewalk or railway and ${forestPlacements.mappedStanding.deck} under a bridge deck, where an unmapped tree would be left out${forestPlacements.mappedStanding.slimmer ? `, ${forestPlacements.mappedStanding.slimmer} by a road drawn as a slimmer model of their kind` : ''}${forestPlacements.mappedStanding.onAsphalt ? `, ${forestPlacements.mappedStanding.onAsphalt} mapped on a road's driving surface and built there` : ''}` : ''}${forestPlacements.mappedTrees.onOpenGround ? `; ${forestPlacements.mappedTrees.onOpenGround} on a court, pitch or pool` : ''}${forestPlacements.mappedTrees.noModel ? `; ${forestPlacements.mappedTrees.noModel} with no model in this biome` : ''}; ${forestPlacements.mappedTrees.sized ?? 0} sized from their mapped height or crown diameter${forestPlacements.mappedTrees.sizeClamped ? ` (${forestPlacements.mappedTrees.sizeClamped} held at half or 1.6 times their model)` : ''}`] : []),
    ...(forestPlacements?.underwater ? [`- Left out under water (below the sea plane or a lake's surface): ${forestPlacements.underwater.dropped} trees, bushes and plants; ${forestPlacements.underwater.kept} kept, within ${UNDERWATER_ROAD_M} m of a road (one in ${UNDERWATER_KEEP})`] : []),
    ...(forestPlacements?.landCover ? [forestPlacements.landCover.used
      ? `- Left out by land cover (${forestPlacements.landCover.attribution}): ${forestPlacements.landCover.dropped.wood} trees (of mapped woods, or seen as canopy in the imagery) where it sees no tree cover, ${forestPlacements.landCover.dropped.bush} bushes on rock, snow or water, ${forestPlacements.landCover.dropped.scatter} scattered trees on bare ground`
      : '- Land cover (ESA WorldCover): unavailable, trees follow OSM alone'] : []),
    `- Ground cover objects: ${groundCoverObjects.length}`,
    `- OSM DAE written: ${formatBool(!!osmDaeBlob)}`,
    `- Backdrop DAE written: ${formatBool(!!backdropDaeBlob)}`,
    `- Backdrop textures written: ${backdropTextureFiles.length}`,
    `- MapNG flag asset written: ${formatBool(mapngFlagFiles.length > 0)}`,
  ];

  if (backdropDiagnostics) {
    reportLines.push('');
    reportLines.push('Surrounding Backdrop Diagnostics');
    reportLines.push(`- Requested surrounding tiles: ${backdropDiagnostics.requestedTiles ?? 'n/a'}`);
    reportLines.push(`- Built surrounding tiles: ${backdropDiagnostics.builtTiles ?? 'n/a'}`);
    reportLines.push(`- Direct elevation tiles: ${backdropDiagnostics.directTiles ?? 'n/a'}`);
    reportLines.push(`- Flat-fallback tiles: ${backdropDiagnostics.flatFallbackTiles ?? 'n/a'}`);
    reportLines.push(`- Skipped tiles: ${backdropDiagnostics.skippedTiles ?? 'n/a'}`);
    reportLines.push(`- Flat-fallback threshold (no-data ratio): ${Number.isFinite(backdropDiagnostics.maxNoDataRatio) ? `${formatNumber(backdropDiagnostics.maxNoDataRatio * 100, 2)}%` : 'n/a'}`);

    const perTile = backdropDiagnostics.tiles && typeof backdropDiagnostics.tiles === 'object'
      ? Object.entries(backdropDiagnostics.tiles)
      : [];
    for (const [tileKey, tileDiag] of perTile) {
      const ratioPct = Number.isFinite(tileDiag?.noDataRatio)
        ? `${formatNumber(tileDiag.noDataRatio * 100, 2)}%`
        : 'n/a';
      reportLines.push(
        `- Tile ${tileKey}: mode=${tileDiag?.mode ?? 'unknown'}, valid=${tileDiag?.validSamples ?? 'n/a'}, no-data=${tileDiag?.noDataSamples ?? 'n/a'}, total=${tileDiag?.totalSamples ?? 'n/a'}, no-data ratio=${ratioPct}`
      );
    }
  }

  reportLines.push(...spawnReportLines(spawnReport));
  reportLines.push('');
  reportLines.push('OSM Analysis');
  reportLines.push(`- Source OSM features before bounds filter: ${originalOsmSummary.total}`);
  reportLines.push(`- OSM features after export filter: ${osmSummary.total}`);
  reportLines.push(`- Roads: ${osmSummary.roads}`);
  reportLines.push(`- Buildings: ${osmSummary.buildings}`);
  reportLines.push(`- Water features: ${osmSummary.water}`);
  reportLines.push(`- Vegetation points/features: ${osmSummary.vegetation}`);
  reportLines.push(`- Landuse features: ${osmSummary.landuse}`);
  reportLines.push(`- Point/line/polygon split: ${osmSummary.points}/${osmSummary.lines}/${osmSummary.polygons}`);
  reportLines.push('');
  reportLines.push('Processing Timeline');
  reportLines.push('- duration, share of the time so far, and where the progress bar stood when the step began');
  const timelineTotalMs = processingLog.reduce((sum, entry) => sum + (entry.durationMs || 0), 0);
  for (const entry of processingLog) {
    const share = timelineTotalMs > 0 ? `${formatNumber((entry.durationMs / timelineTotalMs) * 100, 1)}%` : 'n/a';
    reportLines.push(`- ${entry.step}: ${formatDurationMs(entry.durationMs)} (${share} of the time; bar at ${entry.pct}%)`);
  }

  if (originalTerrainData?.osmRequestInfo) {
    reportLines.push('');
    reportLines.push('OSM Request Metadata');
    for (const [key, value] of Object.entries(originalTerrainData.osmRequestInfo)) {
      reportLines.push(`- ${key}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`);
    }
  }

  if (detail) appendAll(reportLines, buildDetailedReportSections({ terrainData, squareSize, worldSize, ...detail }));

  return reportLines.join('\n') + '\n';
}
