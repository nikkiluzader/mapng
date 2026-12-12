// The helper processes of a level export: a large square map's chunks made several at a time (services/chunkedExport.js
// takes this as its pool; each helper is chunkJob.mjs). How many: what the free memory holds, no more than the cores
// can drive (services/chunkWaves.js chunkPoolSize), and no more than MAPNG_CHUNKS_AT_ONCE: unset, one at a time (no helper).
import { fork } from 'node:child_process';
import os from 'node:os';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { chunkPoolSize } from '../../services/chunkWaves.js';
import { send } from './common.mjs';

const SCRIPT = fileURLToPath(new URL('./chunkJob.mjs', import.meta.url));
// (messages a helper sends that are this pool's own; the rest go on to the app: the addresses it asks, for Help >
// Network Activity)
const OWN = new Set(['ready', 'done', 'error', 'progress', 'memory', 'flush', 'api-fetch']);

/** Free memory as the system counts what a new program could have (Linux: MemAvailable; elsewhere what is unused). */
const freeBytes = () => (typeof process.availableMemory === 'function' ? Math.min(process.availableMemory(), os.totalmem()) : os.freemem());

/**
 * { size({ chunkPx, waveMost }) -> n, run(key) -> Promise, stop(), why, memory() }.
 * dir: the chunk store's folder; sources, strict: the export's source recorder settings, for the helpers' own.
 */
export function createChunkPool({ dir, sources = null, strict = false, log = (m) => console.log(m) }) {
  const helpers = []; let stopped = false; let seq = 0;
  const cap = Number(process.env.MAPNG_CHUNKS_AT_ONCE);
  const waiting = new Map();   // an /api request relayed to the app: its id there -> { helper, id }
  process.on('message', (msg) => {
    if (msg?.type !== 'api-fetch-result' || typeof msg.id !== 'string') return;
    const w = waiting.get(msg.id); if (!w) return;
    waiting.delete(msg.id);
    if (w.helper.child.connected) w.helper.child.send({ ...msg, id: w.id });
  });

  function start() {
    const n = ++seq;
    const child = fork(SCRIPT, [dir], {
      execArgv: process.execArgv, serialization: 'json', stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
      env: { ...process.env, MAPNG_CHUNK_JOB: JSON.stringify({ sources, strict }) },
    });
    const h = { n, child, ready: null, job: null, memory: null, gone: false };
    // (its log lines into this process's own, marked: several helpers write at once)
    for (const [stream, out] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
      readline.createInterface({ input: stream }).on('line', (line) => out.write(`[helper ${n}${h.job ? ` chunk ${h.job.key}` : ''}] ${line}\n`));
    }
    h.ready = new Promise((resolve, reject) => { h.onReady = resolve; h.onFail = reject; });
    child.on('message', (msg) => {
      if (!msg || typeof msg.type !== 'string') return;
      if (msg.type === 'ready') h.onReady();
      else if (msg.type === 'memory') h.memory = msg;
      else if (msg.type === 'done' && h.job?.key === msg.key) { const j = h.job; h.job = null; j.resolve(msg); }
      else if (msg.type === 'error') {
        const e = new Error(msg.message || 'the helper process failed'); if (msg.stack) e.stack = msg.stack;
        if (h.job && (msg.key === h.job.key || msg.key == null)) { const j = h.job; h.job = null; j.reject(e); } else h.onFail(e);
      } else if (msg.type === 'api-fetch') {
        // (its mapng.com /api/* requests are made by the app, as this process's own: common.mjs appApiFetch)
        if (!process.send) { if (child.connected) child.send({ type: 'api-fetch-result', id: msg.id, error: 'no app to ask' }); return; }
        const id = `helper${n}:${msg.id}`; waiting.set(id, { helper: h, id: msg.id });
        process.send({ ...msg, id });
      } else if (!OWN.has(msg.type)) send(msg);
    });
    child.on('exit', (code, signal) => {
      h.gone = true; h.memory = null;
      const e = new Error(stopped ? 'the export was stopped' : `the helper process ended (${signal || `code ${code}`})${code === 134 || signal === 'SIGABRT' || signal === 'SIGKILL' ? ': most likely out of memory' : ''}`);
      if (stopped) e.name = 'AbortError';
      h.onFail(e);
      if (h.job) { const j = h.job; h.job = null; j.reject(e); }
    });
    h.ready.catch(() => {});
    helpers.push(h);
    return h;
  }

  const pool = {
    why: '',
    /** How many chunks to make at once for a wave of waveMost chunks of chunkPx a side. */
    size({ chunkPx, waveMost }) {
      // (one at a time unless MAPNG_CHUNKS_AT_ONCE asks for more: the side-by-side run has not been checked against the
      // one-at-a-time level at 8192 yet, held back 2026-12-12 by the machine's memory; docs/open-items.md)
      const asked = Number.isFinite(cap) && cap > 0;
      const r = chunkPoolSize({ freeBytes: freeBytes(), cores: os.availableParallelism?.() || os.cpus().length, chunkPx, most: asked ? cap : 1, waveMost });
      pool.why = `${(freeBytes() / 2 ** 30).toFixed(1)} GB free, about ${(r.perChunkBytes / 2 ** 30).toFixed(1)} GB a chunk: ${r.byMemory} by memory, ${r.byCores} by cores${asked ? `, ${cap} asked for` : ', one at a time unless MAPNG_CHUNKS_AT_ONCE asks for more'}; ${r.n} (${r.why})`;
      log(`[Chunk pool] ${pool.why}`);
      return r.n;
    },
    /** One chunk exported by a free helper (one more started when all are busy) and kept in the chunk store. */
    async run(key) {
      if (stopped) { const e = new Error('the export was stopped'); e.name = 'AbortError'; throw e; }
      const h = helpers.find((q) => !q.gone && !q.job && !q.taken) || start();
      h.taken = true;
      try {
        await h.ready;
        const done = new Promise((resolve, reject) => { h.job = { key, resolve, reject }; });
        h.child.send({ type: 'chunk', key });
        return await done;
      } finally { h.taken = false; }
    },
    /** Every helper ended (an error, a cancel, the level finished). */
    async stop() {
      stopped = true;
      for (const h of helpers) if (!h.gone) { try { h.child.kill(); } catch { /* gone */ } }
    },
    /** The helpers' memory and busy cores together, for the app's monitor (common.mjs startMemoryReports). */
    memory() {
      const sum = { rss: 0, heapUsed: 0, external: 0, arrayBuffers: 0, cores: 0, helpers: 0 };
      for (const h of helpers) if (!h.gone && h.memory) { sum.helpers++; for (const k of ['rss', 'heapUsed', 'external', 'arrayBuffers', 'cores']) sum[k] += Number(h.memory[k]) || 0; }
      return sum;
    },
  };
  return pool;
}
