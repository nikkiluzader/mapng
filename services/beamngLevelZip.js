// Writing the level's zip: entry dates, streaming to a file, and the browser's private file system.
// Moved out of exportBeamNGLevel.js unchanged.
import { BEAMNG_EXPORT_SERVICE_LOG } from './beamngExportBase.js';

/**
 * The time to stamp the level ZIP's entries with: the local clock, as ZIP
 * times are read (by BeamNG too), written through JSZip, which stores a
 * Date's UTC fields. Stamped with the UTC clock, west of Greenwich every mesh
 * stood hours newer than the shape cache the game writes at load
 * (temp/levels/<level>/…/*.cdae): until that wore off, all ~800 meshes were
 * imported again on every load (an 8 km level: 134 s, not 51 s).
 */
export function zipEntryDate(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000);
}

/**
 * Pump a JSZip internal stream into a writable stream with backpressure:
 * pause the zip stream while each chunk write is in flight so only one
 * chunk lives in the heap at a time.
 */
export async function streamZipToWritable(zip, writable, onPercent) {
  const stream = zip.generateInternalStream({
    type: 'uint8array',
    compression: 'DEFLATE',
    streamFiles: true,
  });
  await new Promise((resolve, reject) => {
    let chain = Promise.resolve();
    stream.on('data', (chunk, metadata) => {
      stream.pause();
      chain = chain
        .then(() => writable.write(chunk))
        .then(() => {
          onPercent?.(metadata?.percent, metadata?.currentFile);
          stream.resume();
        })
        .catch(reject);
    });
    stream.on('error', reject);
    stream.on('end', () => { chain.then(resolve, reject); });
    stream.resume();
  });
}

const OPFS_EXPORT_DIR = 'beamng_exports';

/**
 * Stream the level zip into the Origin Private File System and return the
 * resulting disk-backed File (a Blob subclass — drop-in for the in-memory
 * path, including URL.createObjectURL downloads). Returns null when OPFS is
 * unavailable or anything fails, so the caller can fall back to the
 * in-memory generateAsync path.
 *
 * Earlier exports are cleaned up on a 1-hour TTL rather than immediately:
 * a File handed to the UI reads from the OPFS entry lazily, so deleting an
 * entry too eagerly could break a download still in progress.
 */
export async function generateZipToOPFS(zip, filename, onPercent) {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(OPFS_EXPORT_DIR, { create: true });

    for await (const [name, handle] of dir.entries()) {
      if (name === filename) continue; // truncated by createWritable below
      try {
        const file = handle.kind === 'file' ? await handle.getFile() : null;
        if (!file || Date.now() - file.lastModified > 60 * 60 * 1000) {
          await dir.removeEntry(name, { recursive: true });
        }
      } catch { /* best-effort cleanup */ }
    }

    const fileHandle = await dir.getFileHandle(filename, { create: true });
    const writable = await fileHandle.createWritable();
    try {
      await streamZipToWritable(zip, writable, onPercent);
      await writable.close();
    } catch (e) {
      try { await writable.abort(); } catch { /* already failed */ }
      throw e;
    }
    return await fileHandle.getFile();
  } catch (e) {
    console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} OPFS zip streaming unavailable/failed — using in-memory zip:`, e?.message || e);
    return null;
  }
}
