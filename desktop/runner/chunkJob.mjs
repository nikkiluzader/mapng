// A helper of a level export: the chunks of a large square map it is given, each exported in this process and kept
// in the export's chunk store (services/chunkGuest.js). Started by the export's own process, several at a time
// (chunkPool.mjs); never by the app.
//
//   node --max-old-space-size=<MB> chunkJob.mjs <chunk store dir>
//
// MAPNG_CHUNK_JOB: JSON { sources (the export's source recorder settings), strict }. Messages in: { type: 'chunk',
// key }, { type: 'exit' }. Out: 'ready', 'progress' { key, step }, 'done' { key, ms, bytes }, 'error' { key, message }.
import path from 'node:path';
import { installBrowserShims, installSourceRecorder } from './browserShims.mjs';
import { fsChunkBackend } from './chunkWorkFs.mjs';
import { appApiFetch, send, startMemoryReports, exitAfterSending } from './common.mjs';

installBrowserShims({
  assetsDir: path.resolve(process.env.MAPNG_ASSETS || new URL('../../public', import.meta.url).pathname),
  apiOrigin: process.env.MAPNG_API_ORIGIN || 'https://mapng.com',
  apiFetch: appApiFetch(),
});
const { exportBeamNGLevel } = await import('../../services/exportBeamNGLevel.js');
const { openChunkGuest } = await import('../../services/chunkGuest.js');

startMemoryReports();
// (the export ended or was cancelled: its channel closes, and this helper goes with it, whatever it is doing)
process.on('disconnect', () => process.exit(1));

async function main() {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: chunkJob.mjs <chunk store dir>');
  let cfg = {};
  try { cfg = JSON.parse(process.env.MAPNG_CHUNK_JOB || '{}'); } catch { cfg = {}; }
  // (the export's own cache of downloads, read the same way: a chunk downloads nothing the export would not)
  if (cfg.sources) {
    const sources = installSourceRecorder({ ...cfg.sources });
    sources.pinned = true;
    sources.strict = cfg.strict === true;
  }
  const guest = await openChunkGuest({
    backend: fsChunkBackend(dir),
    exportChunk: (td, center, options) => exportBeamNGLevel(td, center, options),
    log: (m) => console.log(`[Chunk helper] ${m}`),
  });
  let busy = false;
  process.on('message', async (msg) => {
    if (msg?.type === 'exit') { exitAfterSending(0); return; }
    if (msg?.type !== 'chunk' || typeof msg.key !== 'string') return;
    if (busy) { send({ type: 'error', key: msg.key, message: 'this helper is still exporting another chunk' }); return; }
    busy = true;
    try {
      let last = '';
      const r = await guest.run(msg.key, { onProgress: (p) => { if (p?.step && p.step !== last) { last = p.step; send({ type: 'progress', key: msg.key, step: p.step }); } } });
      send({ type: 'done', key: msg.key, ms: r.ms, bytes: r.bytes });
    } catch (error) {
      send({ type: 'error', key: msg.key, message: String(error?.message || error), stack: error?.stack });
    } finally { busy = false; }
  });
  send({ type: 'ready' });
}

main().catch((error) => { send({ type: 'error', key: null, message: String(error?.message || error), stack: error?.stack }); exitAfterSending(1); });
