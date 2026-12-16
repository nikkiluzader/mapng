// The level's pictures: the terrain's base texture (fitted, masked outside a shaped level), the vegetation
// mask, the preview picture and the heightmap PNG.
// Moved out of exportBeamNGLevel.js unchanged.
import { chooseBaseTextureSize } from './baseTextureSize.js';
import { encode } from 'fast-png';
import { isVegetationColor } from './osmTerrainMaterials.js';
import { ensureTexture, hasTexture } from './textureOnDemand.js';
import { BEAMNG_EXPORT_SERVICE_LOG } from './beamngExportBase.js';

/**
 * Load a URL into a canvas and re-encode as a PNG Blob.
 * Required because BeamNG's GBitmap::readPNG rejects non-PNG streams
 * (satellite tiles are JPEG).
 */
async function urlToPngBlob(url) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
    img.src = url;
  });
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  canvas.getContext('2d').drawImage(img, 0, 0);
  return new Promise(r => canvas.toBlob(r, 'image/png'));
}

/**
 * Resize a PNG blob to an exact square pixel size.
 * Required so terrain.png always matches baseTexSize in the TerrainMaterialTextureSet.
 */
async function resizePngBlob(blob, targetSize, bmp = null) {
  if (!blob) return blob;
  bmp = bmp ?? await createImageBitmap(blob);
  if (bmp.width === targetSize && bmp.height === targetSize) {
    bmp.close();
    return blob;
  }
  const canvas = document.createElement('canvas');
  canvas.width = targetSize;
  canvas.height = targetSize;
  const ctx = canvas.getContext('2d');
  // 'high' filters downscales instead of point-sampling them (aliasing).
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, targetSize, targetSize);
  bmp.close();
  return new Promise(r => canvas.toBlob(r, 'image/png'));
}

/**
 * Size the base texture for a grid (chooseBaseTextureSize) and resize the
 * blob to exactly that square; returns { blob, size }. `allowFiner: false`
 * keeps the grid size (flat placeholder, procedural OSM texture).
 */
export async function fitBaseTexture(blob, gridSize, { allowFiner = true } = {}) {
  if (!blob) return { blob, size: gridSize };
  const bmp = await createImageBitmap(blob);
  const size = allowFiner ? chooseBaseTextureSize(bmp.width, gridSize) : gridSize;
  return { blob: await resizePngBlob(blob, size, bmp), size };
}

/**
 * A shaped level's base texture with everything outside the footprint painted out (a dark neutral): the texture is
 * the minimap's picture too, and the map should show the level's shape, not the box round it. rows: the footprint's
 * runs per grid row from the north (services/batchShape.js shapeRows), on a grid of `grid` squares; the texture may
 * be finer. Returns { blob, painted (texture pixels) } or null when left as it was (too big to redraw in one canvas).
 */
export const SHAPE_MASK_MAX_PX = 8192;

const SHAPE_MASK_COLOUR = '#1c1f25';

export async function paintTextureOutsideShape(blob, texSize, rows, grid) {
  if (!blob || !rows || texSize > SHAPE_MASK_MAX_PX) return null;
  const bmp = await createImageBitmap(blob);
  const canvas = document.createElement('canvas'); canvas.width = texSize; canvas.height = texSize;
  const ctx = canvas.getContext('2d');
  if (typeof ctx?.fillRect !== 'function' || typeof ctx?.drawImage !== 'function') { bmp.close?.(); return null; }
  ctx.drawImage(bmp, 0, 0, texSize, texSize); bmp.close?.();
  ctx.fillStyle = SHAPE_MASK_COLOUR;
  const k = texSize / grid; let painted = 0;
  // (rows with the same runs are painted as one band)
  const same = (a, b) => (!a && !b) || (!!a && !!b && a.length === b.length && a.every((r, i) => r[0] === b[i][0] && r[1] === b[i][1]));
  for (let y = 0; y < grid;) {
    let y1 = y + 1; while (y1 < grid && same(rows[y], rows[y1])) y1++;
    const top = Math.round(y * k); const h = Math.round(y1 * k) - top;
    let x = 0;
    for (const [a, b] of rows[y] || []) { if (a > x) { const x0 = Math.round(x * k); const w = Math.round(a * k) - x0; ctx.fillRect(x0, top, w, h); painted += w * h; } x = Math.max(x, b); }
    if (x < grid) { const x0 = Math.round(x * k); const w = texSize - x0; ctx.fillRect(x0, top, w, h); painted += w * h; }
    y = y1;
  }
  if (!painted) return null;
  return { blob: await new Promise((r) => canvas.toBlob(r, 'image/png')), painted };
}

/**
 * Vegetation mask (north-up, ≤ VEGETATION_MASK_MAX px a side) from a
 * satellite-based texture blob, for the OSM material painter: unmapped ground
 * that is green there gets Grass (osmTerrainMaterials isVegetationColor).
 * Decoded downscaled and read in strips so a 16k export allocates no
 * full-grid RGBA buffer. Null when the texture can't be decoded.
 */
const VEGETATION_MASK_MAX = 4096;

const VEGETATION_MASK_STRIP = 256;

export async function buildVegetationMask(blob) {
  if (!blob) return null;
  try {
    const probe = await createImageBitmap(blob);
    const size = Math.min(VEGETATION_MASK_MAX, probe.width);
    probe.close?.();
    const bmp = await createImageBitmap(blob, { resizeWidth: size, resizeHeight: size, resizeQuality: 'medium' });
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = VEGETATION_MASK_STRIP;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx?.getImageData) { bmp.close?.(); return null; }
    const data = new Uint8Array(size * size);
    for (let y0 = 0; y0 < size; y0 += VEGETATION_MASK_STRIP) {
      const rows = Math.min(VEGETATION_MASK_STRIP, size - y0);
      ctx.clearRect(0, 0, size, VEGETATION_MASK_STRIP);
      ctx.drawImage(bmp, 0, y0, size, rows, 0, 0, size, rows);
      const px = ctx.getImageData(0, 0, size, rows).data;
      for (let i = 0; i < size * rows; i++) {
        if (isVegetationColor(px[i * 4], px[i * 4 + 1], px[i * 4 + 2])) data[y0 * size + i] = 1;
      }
    }
    bmp.close?.();
    return { data, size };
  } catch (error) {
    console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Vegetation mask unavailable; unmapped ground keeps DefaultMaterial.`, error?.message || error);
    return null;
  }
}

/**
 * Return the terrain texture as a PNG Blob for the given textureType.
 *
 * textureType options:
 *   'none'            — flat neutral color
 *   'hybrid'          — satellite + road overlay (default)
 *   'satellite'       — plain satellite imagery
 *   'osm'             — procedural OSM texture
 *   'painted'         — user-touched-up texture from the paint editor
 *                       (falls back to the hybrid chain if missing)
 *
 * Falls back to the grey 64×64 placeholder if the requested texture is
 * unavailable. Always re-encodes as PNG.
 */
export async function getTerrainTextureBlob(terrainData, textureType = 'hybrid') {
  try {
    // (Generate paints only the ground texture chosen then; another one is painted here, from the map data and
    // the satellite picture the terrain already holds: services/textureOnDemand.js)
    if (!hasTexture(terrainData, textureType) && !(textureType === 'painted' && terrainData.paintedTextureBlob)) await ensureTexture(terrainData, textureType);
    if (textureType === 'none') {
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return new Promise(r => canvas.toBlob(r, 'image/png'));
    }
    if (textureType === 'painted' && terrainData.paintedTextureBlob) {
      return terrainData.paintedTextureBlob;
    }
    if (textureType === 'hybrid' || textureType === 'painted') {
      // Priority: raw canvas (lossless, direct) → pre-encoded blob → blob URL fallback.
      // The canvas may be null after the 3D preview frees it from terrainData, but the
      // blob is always kept alive since it's a compressed PNG (much smaller than the canvas).
      if (terrainData.hybridTextureCanvas) {
        return new Promise(r => terrainData.hybridTextureCanvas.toBlob(r, 'image/png'));
      }
      if (terrainData.hybridTextureBlob) return terrainData.hybridTextureBlob;
      if (terrainData.hybridTextureUrl) return await urlToPngBlob(terrainData.hybridTextureUrl);
    } else if (textureType === 'satellite') {
      if (terrainData.satelliteTextureUrl) return await urlToPngBlob(terrainData.satelliteTextureUrl);
    } else if (textureType === 'game') {
      if (terrainData.gameTextureCanvas) return new Promise(r => terrainData.gameTextureCanvas.toBlob(r, 'image/png'));
      if (terrainData.gameTextureBlob) return terrainData.gameTextureBlob;
      if (terrainData.gameTextureUrl) return await urlToPngBlob(terrainData.gameTextureUrl);
    } else if (textureType === 'osm') {
      if (terrainData.osmTextureCanvas) return new Promise(r => terrainData.osmTextureCanvas.toBlob(r, 'image/png'));
      if (terrainData.osmTextureBlob) return terrainData.osmTextureBlob;
      if (terrainData.osmTextureUrl) return await urlToPngBlob(terrainData.osmTextureUrl);
    }
  } catch (err) {
    console.warn(`[Base texture] The ${textureType} texture could not be made or read: ${err?.message || err}`);
  }

  // Fallback: try plain satellite, then grey placeholder
  // (said in the log: until 2026-12-16 a level asked for with the OSM texture could come out with the satellite
  // picture and nothing said why, mcct's report)
  const why = `the map holds no ${textureType} texture (${Array.isArray(terrainData.osmFeatures) && terrainData.osmFeatures.length ? 'painting it now did not give one' : 'and no map data to paint it from'})`;
  if (terrainData.satelliteTextureUrl) {
    try {
      const blob = await urlToPngBlob(terrainData.satelliteTextureUrl);
      console.warn(`[Base texture] Asked for ${textureType}: ${why}; the satellite picture is used instead.`);
      return blob;
    } catch (err) { console.warn(`[Base texture] The satellite picture could not be read either: ${err?.message || err}`); }
  }
  console.warn(`[Base texture] Asked for ${textureType}: ${why}, and no satellite picture; a plain grey texture is used.`);
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  canvas.getContext('2d').fillStyle = '#888';
  canvas.getContext('2d').fillRect(0, 0, 64, 64);
  return new Promise(r => canvas.toBlob(r, 'image/png'));
}

/**
 * The level's thumbnail in the game's level list: the MapNG logo, the name "MapNG" and the level's own name on a dark
 * card (user, 2026-11-23: "a MapNG Logo and text as the level thumbnail (no more satellite image)"). 16:9, with
 * everything inside the middle square, so a list that crops it square loses nothing.
 * Required: freeroamConfigurator.validateFiles() checks that the file listed in info.json["previews"] physically
 * exists; without it the level falls back to the default level (West Coast USA).
 */
export const PREVIEW_W = 1024;

export const PREVIEW_H = 576;

export async function generatePreviewBlob(title = '') {
  const W = PREVIEW_W; const H = PREVIEW_H;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  // the card: dark, a little lighter toward the top left
  const bg = ctx.createLinearGradient?.(0, 0, W, H);
  if (bg) { bg.addColorStop(0, '#2a2e36'); bg.addColorStop(1, '#14161a'); }
  ctx.fillStyle = bg || '#1c1f25'; ctx.fillRect(0, 0, W, H);
  // (a canvas that cannot draw paths or text, as a test's stand-in: the plain card; the file must exist all the same)
  if (typeof ctx.beginPath !== 'function' || typeof ctx.fillText !== 'function') {
    console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Thumbnail: this canvas draws no paths or text; the card is left plain.`);
    return new Promise((r) => canvas.toBlob(r, 'image/png'));
  }
  // faint height lines across the card
  ctx.strokeStyle = 'rgba(255,255,255,0.05)'; ctx.lineWidth = 2;
  for (let k = 0; k < 7; k++) {
    ctx.beginPath();
    for (let x = 0; x <= W; x += 16) { const y = H * (0.18 + k * 0.12) + Math.sin(x / 150 + k * 1.7) * 22 + Math.sin(x / 61 + k) * 7; if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
    ctx.stroke();
  }
  // the logo (public/favicon.svg, drawn here: no image to load): an orange tile with two white peaks
  const L = 200; const lx = W / 2 - L / 2; const ly = 70; const u = L / 100;
  const tile = (x, y, w, h, r) => { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); };
  ctx.fillStyle = '#FF6600'; tile(lx, ly, L, L, 16 * u); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  for (const tri of [[15, 75, 35, 35, 55, 75], [40, 75, 60, 25, 85, 75]]) { ctx.beginPath(); ctx.moveTo(lx + tri[0] * u, ly + tri[1] * u); ctx.lineTo(lx + tri[2] * u, ly + tri[3] * u); ctx.lineTo(lx + tri[4] * u, ly + tri[5] * u); ctx.closePath(); ctx.fill(); }
  ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 2 * u; ctx.beginPath(); ctx.moveTo(lx + 10 * u, ly + 80 * u); ctx.lineTo(lx + 90 * u, ly + 80 * u); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.lineWidth = 1.5 * u; ctx.beginPath(); ctx.moveTo(lx + 10 * u, ly + 85 * u); ctx.lineTo(lx + 90 * u, ly + 85 * u); ctx.stroke();
  // the texts, each made to fit the middle square
  // (the app's display font: asked for first, a canvas draws a fallback while a web font is still loading; the
  // desktop runner registers the same file, desktop/runner/browserShims.mjs)
  const FONT = '"Overpass Variable", "Overpass", "Noto Sans Variable", "Segoe UI", "Helvetica Neue", Arial, sans-serif';
  try { await Promise.all([800, 600, 400].map((w) => globalThis.document?.fonts?.load?.(`${w} 40px "Overpass Variable"`))); } catch { /* the fallback font */ }
  const fit = (text, px, weight, maxW) => { let size = px; do { ctx.font = `${weight} ${size}px ${FONT}`; size -= 2; } while (size > 14 && ctx.measureText(text).width > maxW); };
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffffff'; fit('MapNG', 92, 800, H - 60); ctx.fillText('MapNG', W / 2, 372);
  const name = String(title || '').trim();
  if (name) { ctx.fillStyle = '#FF8A3D'; fit(name, 44, 600, H - 60); ctx.fillText(name, W / 2, 436); }
  ctx.fillStyle = 'rgba(255,255,255,0.6)'; fit('Real-world map for BeamNG.drive', 26, 400, H - 60); ctx.fillText('Real-world map for BeamNG.drive', W / 2, name ? 490 : 436);
  return new Promise((r) => canvas.toBlob(r, 'image/png'));
}

/**
 * Generate a 16-bit grayscale heightmap PNG at the terrain's native resolution.
 * Written as {terrainName}.terrainheightmap.png alongside the .ter file.
 * Referenced by terrain.terrain.json as "heightmapImage" — used by BeamNG's
 * terrain system internally (minimap display, editor visualization).
 *
 * 16-bit matters: Terrain-Files.md §Heightmap import reads R16 images directly
 * as u16 height data, so we quantize with the SAME ceil-based scale as the .ter
 * writer (exportTer.js) — re-importing this image in the World Editor restores
 * the terrain losslessly. An 8-bit image would quantize a 500 m range to ~2 m
 * steps and produce visibly terraced terrain on re-import.
 */
export async function generateHeightmapPng(terrainData, maxSize = Number.POSITIVE_INFINITY) {
  const { width, height, heightMap, minHeight, maxHeight } = terrainData;
  const safeMaxSize = Number.isFinite(maxSize) && maxSize > 0 ? maxSize : Number.POSITIVE_INFINITY;
  const outW = Math.min(width, safeMaxSize);
  const outH = Math.min(height, safeMaxSize);
  const scaleX = width  / outW;
  const scaleY = height / outH;

  // Same quantization as exportTer.js: stored = (h - min) × 65536 / ceil(range),
  // matching the TerrainBlock decode stored × maxHeight / 65536.
  const range = maxHeight - minHeight;
  const blockMaxHeight = Math.max(1, Math.ceil(range));
  const heightScale = 65536 / blockMaxHeight;

  const data = new Uint16Array(outW * outH);
  for (let y = 0; y < outH; y++) {
    const srcY = Math.min(height - 1, Math.round(y * scaleY));
    for (let x = 0; x < outW; x++) {
      const srcX = Math.min(width - 1, Math.round(x * scaleX));
      let val = Math.floor((heightMap[srcY * width + srcX] - minHeight) * heightScale);
      if (!Number.isFinite(val)) val = 0;
      data[y * outW + x] = Math.max(0, Math.min(65535, val));
    }
  }

  // (the desktop app's own process writes it on many cores, desktop/runner/fastPng.mjs: 6 s to under 1 s at 8192)
  const pngData = typeof globalThis.__mapngEncodeGray16 === 'function'
    ? await globalThis.__mapngEncodeGray16(data, outW, outH)
    : encode({ width: outW, height: outH, data, depth: 16, channels: 1 });
  return new Blob([new Uint8Array(pngData)], { type: 'image/png' });
}

/**
 * The heightmap picture from heights already stored as terrain.ter holds them (u16, rows from the south: a level of
 * one terrain written from chunks, services/levelTerrain.js): the same picture generateHeightmapPng makes, rows from
 * the north.
 */
export async function heightmapPngFromStored(stored, N) {
  const data = new Uint16Array(N * N);
  for (let y = 0; y < N; y++) data.set(stored.subarray((N - 1 - y) * N, (N - y) * N), y * N);
  const pngData = typeof globalThis.__mapngEncodeGray16 === 'function'
    ? await globalThis.__mapngEncodeGray16(data, N, N)
    : encode({ width: N, height: N, data, depth: 16, channels: 1 });
  return new Blob([new Uint8Array(pngData)], { type: 'image/png' });
}
