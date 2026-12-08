// The chunk store's files in the browser's private storage (OPFS) (services/chunkWork.js): the site's own folder,
// not the user's files, kept between visits so a level that stopped starts again where it stopped.
const ROOT = 'mapng-chunks';

export function opfsAvailable() {
  return typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function';
}

export async function opfsChunkBackend() {
  const top = await navigator.storage.getDirectory();
  const root = await top.getDirectoryHandle(ROOT, { create: true });
  async function dirOf(name, create) {
    const parts = name.split('/'); const file = parts.pop();
    let d = root;
    for (const p of parts) d = await d.getDirectoryHandle(p, { create });
    return { d, file };
  }
  return {
    async write(name, bytes) {
      const { d, file } = await dirOf(name, true);
      const fh = await d.getFileHandle(file, { create: true });
      const w = await fh.createWritable(); await w.write(bytes); await w.close();
    },
    async read(name) {
      try { const { d, file } = await dirOf(name, false); const f = await (await d.getFileHandle(file)).getFile(); return new Uint8Array(await f.arrayBuffer()); } catch { return null; }
    },
    async remove(prefix) { try { const { d, file } = await dirOf(prefix, false); await d.removeEntry(file, { recursive: true }); } catch { /* not there */ } },
    async clear() { const names = []; for await (const k of root.keys()) names.push(k); for (const k of names) await root.removeEntry(k, { recursive: true }); },
    async free() { try { const e = await navigator.storage.estimate(); return Math.max(0, (e.quota || 0) - (e.usage || 0)); } catch { return null; } },
  };
}
