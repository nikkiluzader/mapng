// The chunk store's files in a folder (services/chunkWork.js): the desktop runner's, kept between runs so a level
// that stopped starts again where it stopped. Only this folder is ever cleared.
import fs from 'node:fs';
import path from 'node:path';

export function fsChunkBackend(dir) {
  const root = path.resolve(dir);
  const at = (name) => {
    const p = path.resolve(root, name);
    if (p !== root && !p.startsWith(root + path.sep)) throw new Error(`chunk store: ${name} is outside its folder`);
    return p;
  };
  fs.mkdirSync(root, { recursive: true });
  return {
    root,
    async write(name, bytes) {
      const p = at(name); fs.mkdirSync(path.dirname(p), { recursive: true });
      // (written beside, then renamed: a file cut off mid-write is never read as whole)
      const tmp = `${p}.part`; fs.writeFileSync(tmp, bytes); fs.renameSync(tmp, p);
    },
    async read(name) { try { return fs.readFileSync(at(name)); } catch { return null; } },
    async remove(prefix) { fs.rmSync(at(prefix), { recursive: true, force: true }); },
    async clear() { for (const e of fs.readdirSync(root)) fs.rmSync(path.join(root, e), { recursive: true, force: true }); },
    async free() { try { const s = fs.statfsSync(root); return Number(s.bavail) * Number(s.bsize); } catch { return null; } },
  };
}
