// The order a chunked level's chunks are exported in, and how many at a time (refs/output/chunked-pipeline-plan.md,
// "Parallel on the desktop"). A chunk blends its ground toward its finished neighbours and takes their roads' and
// rivers' heights along the seam, so two chunks that touch (edge or corner) are never made at the same time. Four
// waves by (a mod 2, b mod 2): in a wave no two chunks touch; each wave sees every earlier wave finished. The same
// order is used with one chunk at a time, so a level is the same however many are made at once.

/** The wave (0..3) of a chunk at column a, row b. */
export const waveOf = (c) => (c.a & 1) + 2 * (c.b & 1);

/** The chunks in four waves: [[chunk...], ...] (empty waves left out), each wave in the layout's own order. */
export function chunkWaves(chunks) {
  // (chunks without a column and row, a footprint's free layout: one wave each, the order given, one at a time)
  if (chunks.some((c) => !Number.isInteger(c.a) || !Number.isInteger(c.b))) return chunks.map((c) => [c]);
  const waves = [[], [], [], []];
  for (const c of chunks) waves[waveOf(c)].push(c);
  return waves.filter((w) => w.length);
}

/** Do two chunks' windows share ground? */
export function chunksTouch(p, q) {
  return Math.min(p.x0 + p.size, q.x0 + q.size) > Math.max(p.x0, q.x0) && Math.min(p.y0 + p.size, q.y0 + q.size) > Math.max(p.y0, q.y0);
}

// What one chunk's export needs at its peak, for the pool's size: measured on dense city chunks of 2304 px (Chicago,
// 2026-12: 4.5 to 6 GB with its worker threads), scaled by the chunk's pixels.
export const CHUNK_PEAK_BYTES_2304 = 6.5 * 2 ** 30;
const RESERVE_BYTES = 3 * 2 ** 30;   // left for the system, the app's window and the merging process

/**
 * How many chunks to export at once: what the free memory holds (each chunk in a process of its own), no more than
 * the cores can drive (a chunk's own steps use several threads) and no more than asked for.
 * { freeBytes, cores, chunkPx, most (the user's cap, or null), waveMost (the biggest wave) } -> { n, why }.
 */
export function chunkPoolSize({ freeBytes, cores, chunkPx = 2304, most = null, waveMost = Infinity }) {
  const per = CHUNK_PEAK_BYTES_2304 * (chunkPx / 2304) ** 2;
  const byMemory = Number.isFinite(freeBytes) ? Math.floor((freeBytes - RESERVE_BYTES) / per) : 1;
  const byCores = Math.max(1, Math.floor((Number(cores) || 1) / 4));
  const limits = [['memory', byMemory], ['cores', byCores], ['wave', waveMost]];
  if (Number.isFinite(most) && most > 0) limits.push(['setting', Math.floor(most)]);
  let n = Infinity; let why = '';
  for (const [name, v] of limits) if (v < n) { n = v; why = name; }
  n = Math.max(1, n);
  return { n, why, perChunkBytes: per, byMemory: Math.max(0, byMemory), byCores };
}
