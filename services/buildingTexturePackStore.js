// Where the optional building texture pack is kept once downloaded, and the download itself
// (refs/output/buildings-plan.md, step 3; worker/buildingTextures.js serves it).
//
// A pack is a manifest per quality ('1k', '2k') and files addressed by their content's SHA-256, so a new pack
// downloads only the files that changed. Kept for good, apart from the download cache (which drops its oldest):
//   - the desktop app's runners: a folder (MAPNG_TEXTURE_PACK_DIR, in the app's data folder);
//   - the website: the browser's Cache storage;
//   - anywhere else (tests): memory.
// ensureTexturePack downloads (the export's data step, never the export); openTexturePack only reads what is there
// and gives the export its `{ quality, version, sets, getFile(name) }`.

export const TEXTURE_QUALITIES = ['1k', '2k'];
// The texture packs the app offers, and whom each is by (shown as links under the choice when a pack is chosen).
// One today, "Open Source": CC0 sets from ambientCG and patterns MapNG draws itself. Written as a list because packs
// made by others are to come, each with its maker's name and link (the user, 2026-12-01: "later, we will have the
// 'lominsa' pack with a link to credit lominsa"): a new pack is an entry here, its own folder on the server and its
// own values in the choice.
export const TEXTURE_PACKS = {
  'open-source': {
    label: 'Open Source', qualities: ['1k', '2k'],
    credits: [{ name: 'ambientCG', url: 'https://ambientcg.com/', licence: 'CC0 1.0' }, { name: 'MapNG', url: 'https://github.com/nikkiluzader/mapng', licence: 'MIT' }],
  },
};
/** The pack a choice's value belongs to ('1k' and '2k' are the Open Source pack's): its entry, or null for off. */
export const texturePackOf = (value) => (textureQuality(value) ? TEXTURE_PACKS['open-source'] : null);
export const textureQuality = (v) => (TEXTURE_QUALITIES.includes(String(v)) ? String(v) : null);
const CACHE_NAME = 'mapng-building-textures';
const FILE_URL = (sha) => `/api/building-textures/file/${sha}`;
const MANIFEST_URL = (quality) => `/api/building-textures/${quality}`;
const PARALLEL = 4;   // (MapNG's own server: a few files at a time)

const memory = new Map();
async function backend() {
  const dir = typeof process !== 'undefined' ? process.env?.MAPNG_TEXTURE_PACK_DIR : null;
  if (dir) {
    const fs = await import('node:fs'); const path = await import('node:path');
    fs.mkdirSync(dir, { recursive: true });
    return {
      kind: 'folder',
      has: async (key) => fs.existsSync(path.join(dir, key)),
      get: async (key) => (fs.existsSync(path.join(dir, key)) ? new Uint8Array(fs.readFileSync(path.join(dir, key))) : null),
      // (written beside and renamed: a stopped download leaves no half file under the real name)
      put: async (key, bytes) => { const tmp = path.join(dir, `${key}.part`); fs.writeFileSync(tmp, bytes); fs.renameSync(tmp, path.join(dir, key)); },
    };
  }
  if (typeof caches !== 'undefined' && typeof Response !== 'undefined' && typeof location !== 'undefined') {
    const cache = await caches.open(CACHE_NAME); const url = (key) => `/__mapng_textures/${key}`;
    return {
      kind: 'browser',
      has: async (key) => !!(await cache.match(url(key))),
      get: async (key) => { const r = await cache.match(url(key)); return r ? new Uint8Array(await r.arrayBuffer()) : null; },
      put: async (key, bytes) => { await cache.put(url(key), new Response(bytes, { headers: { 'Content-Length': String(bytes.byteLength) } })); },
    };
  }
  return { kind: 'memory', has: async (key) => memory.has(key), get: async (key) => memory.get(key) || null, put: async (key, bytes) => { memory.set(key, bytes); } };
}

const manifestKey = (quality) => `manifest-${quality}.json`;
const filesOf = (manifest) => Object.values(manifest?.sets || {}).flatMap((s) => s.files || []);
const text = (bytes) => new TextDecoder().decode(bytes);

async function sha256Hex(bytes) {
  const d = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// One file, tried up to three times with a pause between: a dropped connection or a file cut short on the way is
// common enough over a download of hundreds of files (a 2K download ended at its 54th file on one
// ERR_NETWORK_CHANGED, 2026-12-01). What was kept before stays kept, so a later try goes on from there.
const RETRY_PAUSE_MS = [1500, 5000];
async function fetchFile(f, fetchImpl, signal) {
  let last = null;
  for (let attempt = 0; attempt <= RETRY_PAUSE_MS.length; attempt++) {
    if (signal?.aborted) break;
    try {
      const r = await fetchImpl(FILE_URL(f.sha256), { signal });
      if (!r.ok) throw new Error(`building textures: ${f.name} could not be downloaded (HTTP ${r.status})`);
      const bytes = new Uint8Array(await r.arrayBuffer());
      if ((await sha256Hex(bytes)) !== f.sha256) throw new Error(`building textures: ${f.name} arrived damaged (its hash does not match)`);
      return bytes;
    } catch (err) {
      last = err;
      if (attempt < RETRY_PAUSE_MS.length) { console.warn(`[Building textures] ${f.name}: ${err?.message || err}; trying again (${attempt + 2} of ${RETRY_PAUSE_MS.length + 1})`); await new Promise((res) => setTimeout(res, globalThis.__MAPNG_NO_RETRY_PAUSE ? 0 : RETRY_PAUSE_MS[attempt])); }
    }
  }
  throw last || new Error(`building textures: ${f.name} was not downloaded`);
}

/**
 * Download a quality's pack: its manifest, then every file not kept yet (checked against its hash). The manifest is
 * kept last, so a stopped download leaves the pack as it was. onProgress(text, fraction).
 * Resolves { quality, version, sets, files, downloaded, bytes } (bytes: downloaded now).
 */
export async function ensureTexturePack(quality, { onProgress, fetchImpl = globalThis.fetch, signal } = {}) {
  const q = textureQuality(quality); if (!q) throw new Error(`no such texture quality: ${quality}`);
  const store = await backend();
  onProgress?.('Building textures: reading the list…', 0);
  const res = await fetchImpl(MANIFEST_URL(q), { cache: 'no-store', signal });
  if (!res.ok) throw new Error(`building textures: the list could not be read (HTTP ${res.status})`);
  const manifest = await res.json();
  const files = filesOf(manifest);
  const want = []; const seen = new Set();
  for (const f of files) { if (!seen.has(f.sha256)) { seen.add(f.sha256); if (!(await store.has(f.sha256))) want.push(f); } }
  const total = want.reduce((n, f) => n + (f.size || 0), 0); let got = 0; let done = 0;
  const mb = (n) => (n / 1048576).toFixed(0);
  const say = () => onProgress?.(`Building textures (${q.toUpperCase()}): ${done} of ${want.length} files, ${mb(got)} of ${mb(total)} MB…`, total ? got / total : 1);
  let next = 0;
  const worker = async () => {
    while (next < want.length) {
      const f = want[next++];
      const bytes = await fetchFile(f, fetchImpl, signal);
      await store.put(f.sha256, bytes);
      got += bytes.byteLength; done++; say();
    }
  };
  say();
  await Promise.all(Array.from({ length: Math.min(PARALLEL, want.length) }, worker));
  await store.put(manifestKey(q), new TextEncoder().encode(JSON.stringify(manifest)));
  console.log(`[Building textures] ${q}: version ${manifest.version}, ${Object.keys(manifest.sets || {}).length} sets, ${seen.size} files; ${want.length} downloaded now (${mb(got)} MB), the rest were kept (${store.kind}).`);
  return { quality: q, version: manifest.version || null, sets: Object.keys(manifest.sets || {}).length, files: seen.size, downloaded: want.length, bytes: got };
}

/**
 * The pack as the export takes it, from what is kept: { quality, version, sets, getFile(name) }, or null when that
 * quality was never downloaded. Downloads nothing.
 */
export async function openTexturePack(quality) {
  const q = textureQuality(quality); if (!q) return null;
  const store = await backend();
  const raw = await store.get(manifestKey(q)); if (!raw) return null;
  let manifest; try { manifest = JSON.parse(text(raw)); } catch { return null; }
  const byName = new Map(filesOf(manifest).map((f) => [f.name, f.sha256]));
  return { quality: q, version: manifest.version || null, sets: manifest.sets || {}, getFile: async (name) => { const sha = byName.get(name); return sha ? store.get(sha) : null; } };
}

/** Whether a quality's pack is kept, and its version: { version, sets } or null. */
export async function texturePackState(quality) {
  const pack = await openTexturePack(quality);
  return pack ? { version: pack.version, sets: Object.keys(pack.sets).length } : null;
}
