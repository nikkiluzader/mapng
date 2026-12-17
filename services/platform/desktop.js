// The desktop app (desktop/): the level export handed to a full Node process
// instead of run in the page. Null on the web, where nothing changes.
//
// The terrain data goes over as files of a job (desktop/runner/jobFormat.mjs
// reads them back): the OSM features as JSON, typed arrays as their bytes,
// canvases and images as PNGs, the rest inline in job.json.
import { MAP_PART_GONE } from '../errorText.js';
import { jsonArrayChunks, jsonArrayReader } from '../bigJson.js';
import { getLoadedOsmFile } from '../osmFile.js';
import { toRaw } from 'vue';

export const desktopApp = (typeof window !== 'undefined' && window.mapngDesktop) || null;

// where the website sends people for the desktop app (Windows, Linux)
export const DESKTOP_DOWNLOAD_URL = 'https://github.com/nikkiluzader/mapng/releases/latest';

// (one IPC message each: well under Chromium's message size limit)
const TERRAIN_FILE_URL = /^app:\/\/mapng\/__terrain\/([\w-]+)\/([\w.-]+)$/;
const mimeOf = (file) => ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', json: 'application/json' }[file.split('.').pop().toLowerCase()] || '');
const CHUNK_BYTES = 64 * 1024 * 1024;

async function sendBytes(jobId, name, bytes) {
  if (bytes.byteLength === 0) { await desktopApp.writeJobFile(jobId, name, new Uint8Array(0), false); return; }
  for (let o = 0; o < bytes.byteLength; o += CHUNK_BYTES) {
    await desktopApp.writeJobFile(jobId, name, bytes.subarray(o, Math.min(o + CHUNK_BYTES, bytes.byteLength)), o > 0);
  }
}

async function sendBlob(jobId, name, blob) {
  if (blob.size === 0) { await sendBytes(jobId, name, new Uint8Array(0)); return; }
  for (let o = 0; o < blob.size; o += CHUNK_BYTES) {
    const piece = new Uint8Array(await blob.slice(o, o + CHUNK_BYTES).arrayBuffer());
    await desktopApp.writeJobFile(jobId, name, piece, o > 0);
  }
}

const isCanvas = (v) => (typeof HTMLCanvasElement !== 'undefined' && v instanceof HTMLCanvasElement)
  || (typeof OffscreenCanvas !== 'undefined' && v instanceof OffscreenCanvas);
const isBitmap = (v) => (typeof ImageBitmap !== 'undefined' && v instanceof ImageBitmap)
  || (typeof HTMLImageElement !== 'undefined' && v instanceof HTMLImageElement);

function canvasBlob(canvas) {
  if (typeof canvas.convertToBlob === 'function') return canvas.convertToBlob({ type: 'image/png' });
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas to PNG failed'))), 'image/png'));
}

async function bitmapBlob(img) {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth || img.width;
  c.height = img.naturalHeight || img.height;
  c.getContext('2d').drawImage(img, 0, 0);
  return canvasBlob(c);
}

/** A value made ready for job.json: big and binary parts sent as files. */
async function pack(value, key, job) {
  value = toRaw(value);
  if (value == null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'function' || typeof value === 'symbol') return undefined;
  const name = () => `${String(key).replace(/[^\w-]+/g, '_')}_${++job.files}`;
  if (typeof value === 'string') {
    // (a generated terrain's file: linked into the job where it already is)
    const terrainFile = value.match(TERRAIN_FILE_URL);
    if (terrainFile) {
      const file = name();
      await desktopApp.linkTerrainFile(job.id, file, terrainFile[1], terrainFile[2]);
      return { $file: file, as: 'blobUrl', type: mimeOf(terrainFile[2]) };
    }
    // (images by blob:/data: URL: the URL dies with the page, so the image goes)
    if (/^(blob|data):/.test(value)) {
      // (a link that no longer leads anywhere fails as "Failed to fetch", which names nothing: say which value)
      const blob = await fetch(value).then((r) => r.blob()).catch((e) => { throw new Error(`${MAP_PART_GONE}: "${key}" (${e?.message || e})`); });
      const file = name();
      await sendBlob(job.id, file, blob);
      return { $file: file, as: 'blobUrl', type: blob.type };
    }
    return value;
  }
  if (ArrayBuffer.isView(value)) {
    const file = name();
    await sendBytes(job.id, file, new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    return { $file: file, as: value.constructor.name };
  }
  if (value instanceof ArrayBuffer) {
    const file = name();
    await sendBytes(job.id, file, new Uint8Array(value));
    return { $file: file, as: 'Uint8Array' };
  }
  if (value instanceof Blob && terrainBlobUrls.has(value)) {
    const [, terrainId, terrainFile] = terrainBlobUrls.get(value).match(TERRAIN_FILE_URL);
    const file = name();
    await desktopApp.linkTerrainFile(job.id, file, terrainId, terrainFile);
    return { $file: file, as: 'blob', type: value.type };
  }
  if (value instanceof Blob) {
    const file = name();
    await sendBlob(job.id, file, value);
    return { $file: file, as: 'blob', type: value.type };
  }
  if (isCanvas(value) || isBitmap(value)) {
    const file = name();
    await sendBlob(job.id, file, isCanvas(value) ? await canvasBlob(value) : await bitmapBlob(value));
    return { $file: file, as: 'canvas' };
  }
  if (Array.isArray(value)) {
    const out = [];
    for (let i = 0; i < value.length; i++) out.push(await pack(value[i], key, job));
    return out;
  }
  if (value instanceof Map || value instanceof Set) return undefined;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    const packed = await pack(v, k, job);
    if (packed !== undefined) out[k] = packed;
  }
  return out;
}

async function packTerrainData(terrainData, job) {
  const td = toRaw(terrainData);
  const out = {};
  for (const [k, v] of Object.entries(td)) {
    if (k === 'osmFeatures' && Array.isArray(v)) {
      // (the biggest value by far: one JSON file, not walked value by value)
      const file = `osmFeatures_${++job.files}.json`;
      // (a piece at a time, each added to the file: services/bigJson.js)
      let first = true;
      for (const chunk of jsonArrayChunks(toRaw(v))) {
        const bytes = new TextEncoder().encode(chunk);
        for (let o = 0; o < bytes.byteLength; o += CHUNK_BYTES) { await desktopApp.writeJobFile(job.id, file, bytes.subarray(o, Math.min(o + CHUNK_BYTES, bytes.byteLength)), !first); first = false; }
      }
      out[k] = { $file: file, as: 'json' };
    } else if (k === 'sourceGeoTiffs') {
      // (the GeoTIFF readers stay behind; the export reads only their source)
      if (v?.source) out[k] = { source: v.source };
    } else {
      const packed = await pack(v, k, job);
      if (packed !== undefined) out[k] = packed;
    }
  }
  return out;
}

/**
 * exportBeamNGLevel's work done by the desktop app: the level written into
 * the BeamNG mods folder. Resolves { path, filename, size }, or
 * { cancelled: true } when the user picked no folder.
 */
export async function exportLevelOnDesktop(terrainData, center, options, { signal } = {}) {
  const { onProgress, ...rest } = options;
  const jobId = await desktopApp.beginJob();
  const onAbort = () => desktopApp.cancelJob(jobId);
  signal?.addEventListener?.('abort', onAbort, { once: true });
  try {
    return await runDesktopExport(jobId, terrainData, center, rest, onProgress, signal);
  } catch (error) {
    if (signal?.aborted) { await desktopApp.cleanupJob(jobId); return { cancelled: true }; }
    // ("Error invoking remote method 'job:run': Error: <reason> [log: <file>]")
    const message = String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    const log = message.match(/\s*\[log: (.+)\]$/);
    throw Object.assign(new Error(log ? message.slice(0, log.index) : message), { logPath: log?.[1] || null });
  } finally {
    signal?.removeEventListener?.('abort', onAbort);
  }
}

async function runDesktopExport(jobId, terrainData, center, rest, onProgress, signal) {
  const job = { id: jobId, files: 0 };
  onProgress?.({ step: 'Handing the map to the desktop exporter…', pct: 0 });
  const packedTerrain = await packTerrainData(terrainData, job);
  const info = await desktopApp.info().catch(() => ({}));
  const packedOptions = await pack({ ...rest, appVersion: info?.version || null, platform: 'desktop' }, 'options', job);
  if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
  const result = await desktopApp.runJob(jobId, { center: toRaw(center), terrainData: packedTerrain, options: packedOptions }, onProgress);
  await desktopApp.cleanupJob(jobId);
  // (the levels sidebar lists it)
  if (!result?.cancelled) window.dispatchEvent(new CustomEvent('mapng:levels-changed'));
  return result;
}

/**
 * The export's data step on the desktop (services/exportData.js run): the
 * downloads fetched by a runner into the app's download cache, which the
 * export job reads. A terrain the desktop didn't generate has no saved
 * session: its export downloads what it needs (and logs it).
 */
export async function prefetchExportDataOnDesktop(terrainData, options, onProgress) {
  const terrainId = toRaw(terrainData)?.desktopTerrainId;
  if (!desktopApp?.prefetchExportData || typeof terrainId !== 'string') return { skipped: 'not a desktop terrain' };
  const plain = JSON.parse(JSON.stringify(toRaw(options) || {}));
  const r = await desktopApp.prefetchExportData(terrainId, plain, (p) => onProgress?.(p?.text || '', p?.fraction || 0));
  const result = r?.result ?? r;
  // (the backdrop's preview copies the runner kept, in the terrain's own folder: services/exportData.js reads them)
  return result?.previewTiles ? { ...result, previewBase: `app://mapng/__terrain/${terrainId}` } : result;
}

// ---- Generate Data in Node --------------------------------------------------

// (the page's settings the terrain services read: desktop/runner/common.mjs)
function settingsSnapshot() {
  const out = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith('mapng')) out[k] = localStorage.getItem(k);
    }
  } catch { /* none */ }
  return out;
}

// (Blobs read from a generated terrain's files: an export links the file)
const terrainBlobUrls = new WeakMap();

const TYPED_ARRAYS = {
  Float32Array, Float64Array, Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array,
};

/** terrain.json's value read back in the page: images stay files, by URL. */
async function reviveTerrainValue(value, base) {
  if (Array.isArray(value)) return Promise.all(value.map((v) => reviveTerrainValue(v, base)));
  if (!value || typeof value !== 'object') return value;
  if (typeof value.$file === 'string') {
    const url = `${base}/${value.$file}`;
    if (value.as === 'blobUrl' || value.as === 'canvas') return url;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`terrain file ${value.$file}: ${r.status}`);
    if (value.as === 'json') {
      if (!r.body?.getReader) return r.json();
      const reader = jsonArrayReader(); const stream = r.body.getReader();
      for (;;) { const { done, value: bytes } = await stream.read(); if (done) break; reader.push(bytes); }
      return reader.end();
    }
    if (value.as === 'blob') {
      const blob = new Blob([await r.arrayBuffer()], { type: value.type || '' });
      terrainBlobUrls.set(blob, url);
      return blob;
    }
    const Typed = TYPED_ARRAYS[value.as];
    if (!Typed) throw new Error(`unknown terrain value kind ${value.as}`);
    return new Typed(await r.arrayBuffer());
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = await reviveTerrainValue(v, base);
  return out;
}

/**
 * services/terrain.js fetchTerrainData's work done by the desktop app in a
 * Node process (same arguments): no 4 GB window limit on the fetching and
 * processing. The terrain's images come back as app:// file URLs, not
 * copies; an export links those files instead of sending them back.
 */
// ("Modify" in My Levels: while the map stays on the level's area, size and
// detail, Generate Data makes its terrain from its saved sources, offline,
// instead of fetching the area; e.g. again after ticking Raw terrain)
let modifyingLevel = null;   // { levelName, lat, lng, resolution, mpp }
// (a size: a number, or { width, height } for tiles and roads: compared as text, Number() of the object was NaN and a
// tiled level's Modify never replayed its saved downloads)
const sizeKey = (r) => (r && typeof r === 'object' ? `${Math.round(r.width)}x${Math.round(r.height)}` : String(Number(r)));
export function generateNextFromLevel(levelName, { center, resolution, mpp, angle } = {}) {
  modifyingLevel = levelName ? { levelName, lat: Number(center?.lat), lng: Number(center?.lng), resolution: sizeKey(resolution), mpp: Number(mpp) || 1, angle: Number(angle) || 0 } : null;
}
// (the turn too: a level turned differently is another area, with other downloads)
const levelBeingModified = (center, resolution, mpp, angle = 0) => {
  const m = modifyingLevel;
  if (!m) return null;
  const same = Math.abs(Number(center?.lat) - m.lat) < 1e-5 && Math.abs(Number(center?.lng) - m.lng) < 1e-5
    && sizeKey(resolution) === m.resolution && (Number(mpp) || 1) === m.mpp && (Number(angle) || 0) === m.angle;
  if (!same) modifyingLevel = null;   // (moved on: a new area is fetched as usual)
  return same ? m.levelName : null;
};

export async function fetchTerrainDataOnDesktop(center, resolution, includeOSM, useUSGS, useGPXZ, useKRON86, gpxzApiKey, onProgress, signal, generationOptions = {}) {
  if (signal?.aborted) throw new DOMException('Terrain generation cancelled', 'AbortError');
  let terrainId = null;
  const onAbort = () => { if (terrainId) desktopApp.cancelTerrain(terrainId); };
  signal?.addEventListener?.('abort', onAbort, { once: true });
  try {
    // (one tile of the map on screen, made for its asset files (services/tileAssets.js): no level's saved data is
    // replayed for it, and the level being modified stays the one it is)
    const fromLevel = generationOptions?.assetTile ? null : levelBeingModified(toRaw(center), resolution, generationOptions?.processingMetersPerPixel, generationOptions?.angle);
    const result = await desktopApp.generateTerrain({
      center: toRaw(center), resolution, includeOSM, useUSGS, useGPXZ, useKRON86, gpxzApiKey,
      generationOptions: JSON.parse(JSON.stringify(toRaw(generationOptions) || {})),
      localStorage: settingsSnapshot(),
      // (an OSM file the user loaded: read there instead of fetching, like here)
      ...(includeOSM && getLoadedOsmFile() ? { osmFile: { name: getLoadedOsmFile().name, text: getLoadedOsmFile().text } } : {}),
      ...(fromLevel ? { fromLevel } : {}),
    }, {
      onStarted: (id) => { terrainId = id; if (signal?.aborted) desktopApp.cancelTerrain(id); },
      onProgress,
    });
    if (result?.cancelled || signal?.aborted) throw new DOMException('Terrain generation cancelled', 'AbortError');
    const base = `app://mapng/__terrain/${result.id}`;
    const stored = await (await fetch(`${base}/terrain.json`)).json();
    const data = await reviveTerrainValue(stored, base);
    data.desktopTerrainId = result.id;
    return data;
  } finally {
    signal?.removeEventListener?.('abort', onAbort);
  }
}
