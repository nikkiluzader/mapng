// One real terrain for a level exported in chunks (refs/output/chunked-pipeline-plan.md "Phase 2"). The merge holds
// the level's heights (u16) and material layers (u8) as terrain.ter stores them, and each chunk writes its core into
// them as it finishes; its holes (255) go in from its whole window, so a tunnel mouth cut near a core's edge is kept
// whichever chunk cut it. Materials are matched by name: a chunk's layer index becomes the level's index for the same
// name, new names appended (at most 254: 255 is the hole). The file is the same version 9 terrain.ter that
// services/exportTer.js writes for one grid.
//
// Memory: N^2 x 3 bytes (768 MB at 16384), held from the first chunk to the zip; nothing grows per chunk.

export const HOLE = 255;
const MAX_MATERIALS = 254;

/**
 * N: the level's side (a power of two); base: the height stored as 0 (metres); maxHeight: the TerrainBlock's
 * maxHeight (a whole number of metres, the stored range). A chunk whose core reaches outside the range widens it (the
 * export sinks ground under water, roads and tunnels below the map's lowest point: Lake Michigan's beds, a trench), the
 * heights already stored requantized to the new range (a step's rounding, ~range / 65536); terrain.base and
 * terrain.maxHeight are read after the last chunk. Only heights no number can hold (NaN) are clamped, and counted.
 */
export function createLevelTerrain(N, { base: base0, maxHeight: maxHeight0, materialNames = ['DefaultMaterial'] } = {}) {
  let base = base0; let maxHeight = maxHeight0;
  if (!(N > 0) || (N & (N - 1)) !== 0) throw new Error(`a level terrain is a power of two a side (${N})`);
  if (!Number.isFinite(base0) || !(maxHeight0 >= 1)) throw new Error(`a level terrain needs a base and a range (${base}, ${maxHeight})`);
  const heights = new Uint16Array(N * N);   // rows from the south, as terrain.ter stores them
  const layers = new Uint8Array(N * N);     // rows from the south (terrain space), 255 a hole
  const names = materialNames.slice(0, MAX_MATERIALS);
  const index = new Map(names.map((n, i) => [n, i]));
  let scale = 65536 / maxHeight;
  const stats = { cores: 0, clampedLow: 0, clampedHigh: 0, lowest: Infinity, highest: -Infinity, holes: 0, widened: 0, droppedMaterials: new Set() };

  // (the range made to hold lo..hi: the stored heights moved to it)
  function widen(lo, hi) {
    const nb = Math.min(base, Math.floor(lo)); const nm = Math.max(1, Math.ceil(Math.max(base + maxHeight, hi) - nb));
    if (nb === base && nm === maxHeight) return;
    const k = scale; const ns = 65536 / nm; const off = (base - nb) * ns; const r = ns / k;
    for (let i = 0; i < heights.length; i++) heights[i] = Math.min(65535, Math.floor(heights[i] * r + off));
    stats.widened++; base = nb; maxHeight = nm; scale = ns;
  }

  function materialIndex(name) {
    let i = index.get(name);
    if (i !== undefined) return i;
    if (names.length >= MAX_MATERIALS) { stats.droppedMaterials.add(name); return 0; }
    i = names.length; names.push(name); index.set(name, i);
    return i;
  }

  /**
   * A chunk's part. win: { x0, y0, size } its window on the level grid (pixels, y from the north); core: [cx0, cy0,
   * cx1, cy1] on the level grid; heightMap: its finished heights (size^2, rows from the north, metres); layerMap: its
   * layers (size^2, rows from the south), with chunkNames its material names.
   */
  function putChunk({ win, core, heightMap, layerMap = null, chunkNames = null }) {
    const { x0, y0, size } = win;
    const [cx0, cy0, cx1, cy1] = core;
    if (cx0 < x0 || cy0 < y0 || cx1 > x0 + size || cy1 > y0 + size || cx0 < 0 || cy0 < 0 || cx1 > N || cy1 > N) {
      throw new Error(`a chunk's core (${core.join(', ')}) must lie in its window (${x0}, ${y0}, ${size}) and the level (${N})`);
    }
    if (heightMap.length < size * size) throw new Error(`a chunk's heights are undersized (${heightMap.length} for ${size}^2)`);
    const remap = layerMap ? Uint8Array.from((chunkNames || ['DefaultMaterial']).map(materialIndex)) : null;
    let lo = Infinity; let hi = -Infinity;
    for (let gy = cy0; gy < cy1; gy++) {
      const src = (gy - y0) * size - x0;
      for (let gx = cx0; gx < cx1; gx++) { const h = heightMap[src + gx]; if (h < lo) lo = h; if (h > hi) hi = h; }
    }
    if (lo < base || hi > base + maxHeight) {
      if (lo < stats.lowest) stats.lowest = lo; if (hi > stats.highest) stats.highest = hi;
      widen(lo, hi);
    }
    for (let gy = cy0; gy < cy1; gy++) {
      const src = (gy - y0) * size - x0;                 // chunk row from the north
      const dst = (N - 1 - gy) * N;                      // level row from the south
      const lsrc = (size - 1 - (gy - y0)) * size - x0;   // chunk layer row from the south
      for (let gx = cx0; gx < cx1; gx++) {
        const h = heightMap[src + gx];
        let v = Math.floor((h - base) * scale);
        if (!(v >= 0)) { if (v < 0) stats.clampedLow++; v = 0; } else if (v > 65535) { stats.clampedHigh++; v = 65535; }
        heights[dst + gx] = v;
        if (remap) { const l = layerMap[lsrc + gx]; layers[dst + gx] = l === HOLE ? HOLE : (remap[l] ?? 0); }
      }
    }
    // holes from the whole window: the cutter's, wherever they fall
    if (layerMap) {
      for (let r = 0; r < size; r++) {
        const gy = y0 + size - 1 - r; if (gy < 0 || gy >= N) continue;
        const row = r * size; const dst = (N - 1 - gy) * N;
        for (let c = 0; c < size; c++) {
          if (layerMap[row + c] !== HOLE) continue;
          const gx = x0 + c; if (gx < 0 || gx >= N) continue;
          if (layers[dst + gx] !== HOLE) { layers[dst + gx] = HOLE; stats.holes++; }
        }
      }
    }
    stats.cores++;
  }

  /** The finished terrain.ter (version 9) as bytes, for a zip writer (one copy of the arrays). */
  async function toBytes() { return new Uint8Array(await toBlob().arrayBuffer()); }

  /** The finished terrain.ter (version 9). */
  function toBlob() {
    const enc = new TextEncoder();
    const encoded = names.map((n) => enc.encode(n));
    const parts = [];
    const head = new DataView(new ArrayBuffer(5)); head.setUint8(0, 9); head.setUint32(1, N, true);
    parts.push(head.buffer);
    // (u16 little-endian: the platforms the app runs on are little-endian, so the array's bytes are the file's)
    parts.push(heights.buffer, layers.buffer);
    let namesBytes = 4; for (const b of encoded) namesBytes += (b.length < 255 ? 1 : 3) + b.length;
    const tail = new Uint8Array(namesBytes); const tv = new DataView(tail.buffer);
    let o = 0; tv.setUint32(o, names.length, true); o += 4;
    for (const b of encoded) {
      if (b.length < 255) { tv.setUint8(o, b.length); o += 1; } else { tv.setUint8(o, 0xff); tv.setUint16(o + 1, b.length, true); o += 3; }
      tail.set(b, o); o += b.length;
    }
    parts.push(tail);
    return new Blob(parts, { type: 'application/octet-stream' });
  }

  return { N, get base() { return base; }, get maxHeight() { return maxHeight; }, heights, layers, materialNames: names, putChunk, toBlob, toBytes, stats };
}
