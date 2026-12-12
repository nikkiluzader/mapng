// A square map's chunks kept on disk while it is exported in chunks (refs/output/chunked-pipeline-plan.md "Phase 2",
// decision 2026-12-07). Two things are kept:
//   - each chunk's input, cut from the finished map before the first chunk is exported: its heights, land cover, its
//     part of every texture and of the level's lake beds. The whole map's big arrays (a 16k heightmap is 1 GiB, each
//     decoded texture as much again) can then go, and each chunk reads only its own part back;
//   - each finished chunk: its level zip, its final heights, material layers and solved roads (what the merge and the
//     later chunks' seams take from it). A run that stops (a crash, a cancel, the machine off) starts again where it
//     stopped: the finished chunks are read back, not exported again.
// One folder per level being made: a run of another map or other settings clears it, a finished level deletes it.
//
// The backend is where the files go: the desktop runner's folder (desktop/runner/chunkWorkFs.mjs) or the browser's
// private storage (services/chunkWorkOpfs.js). Its calls: write(name, data), read(name) -> Uint8Array | null,
// remove(prefix), clear(), free() -> bytes free or null. Names are 'a/b' paths.

const VERSION = 4;   // (2: the level's water plan keyed by outline, not by OSM id; 3: the plan keeps the lakes at the map's edge for the backdrop, and chunks take the level's look; 4: the chunks are made in waves, not row by row: a kept run of an older kind is not read)

// (typed arrays as their bytes, and back)
const bytesOf = (a) => (a instanceof Uint8Array ? a : new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
const ARRAYS = { Float32Array, Float64Array, Uint8Array, Uint16Array, Int32Array };
function arrayFrom(bytes, type) {
  const T = ARRAYS[type] || Uint8Array;
  // (copied to an aligned buffer: a Node Buffer may sit at any offset in a shared pool)
  const copy = new Uint8Array(bytes.byteLength); copy.set(bytes);
  return new T(copy.buffer, 0, copy.byteLength / T.BYTES_PER_ELEMENT);
}
async function blobBytes(b) { return new Uint8Array(await b.arrayBuffer()); }
const isBlob = (v) => v && typeof v.arrayBuffer === 'function' && typeof v.size === 'number' && !ArrayBuffer.isView(v);

/** A short hash of a string (FNV-1a, 2 x 32 bits), for a fingerprint. */
export function hashText(s) {
  let a = 0x811c9dc5; let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193) >>> 0; b = Math.imul(b ^ c, 0x5bd1e995) >>> 0; }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/**
 * What a level is made from, as a short string: the map (its size, bounds, height range, a sample of its heights,
 * how many map features) and the export's settings (functions and the run's own plumbing left out). The same map and
 * settings give the same fingerprint; any change gives another, and the kept chunks are not reused.
 */
export function levelFingerprint(td, options = {}, extra = {}) {
  const hm = td.heightMap; const n = hm?.length || 0;
  const step = Math.max(1, Math.floor(n / 4093));
  let sample = '';
  for (let i = 0; i < n; i += step) sample += `${Math.round(hm[i] * 100)},`;
  const skip = new Set(['onProgress', 'zipSink', 'signal', 'stepCache', 'chunkWork', 'releaseMap', 'buildingTexturePack']);
  const opts = {};
  for (const k of Object.keys(options).sort()) {
    const v = options[k];
    if (skip.has(k) || typeof v === 'function' || isBlob(v)) continue;
    opts[k] = v;
  }
  let optText = '';
  try { optText = JSON.stringify(opts); } catch { optText = Object.keys(opts).join(','); }
  return hashText(JSON.stringify({
    v: VERSION, w: td.width, h: td.height, b: td.bounds, min: td.minHeight, max: td.maxHeight,
    f: td.osmFeatures?.length || 0, s: hashText(sample), o: hashText(optText), ...extra,
  }));
}

/**
 * The store over a backend for one level (fingerprint). open() first: it clears what another level left and says
 * which chunks are already finished.
 */
export function createChunkWork(backend, { fingerprint, log = () => {}, guest = false } = {}) {
  if (!backend) throw new Error('no backend for the chunk store');
  const enc = new TextEncoder(); const dec = new TextDecoder();
  // (typed arrays inside a field, such as a chunk's solved roads' stations, kept as typed arrays: plain JSON makes a
  // Float64Array an object with numeric keys, which reads back as an empty array)
  const replacer = (_k, v) => (ArrayBuffer.isView(v) && !(v instanceof DataView) ? { __typed: v.constructor.name, v: Array.from(v) } : v);
  const reviver = (_k, v) => (v && typeof v === 'object' && typeof v.__typed === 'string' && Array.isArray(v.v) ? (ARRAYS[v.__typed] || Float64Array).from(v.v) : v);
  const writeJson = (name, v) => backend.write(name, enc.encode(JSON.stringify(v, replacer)));
  const readJson = async (name) => { const b = await backend.read(name); if (!b) return null; try { return JSON.parse(dec.decode(b), reviver); } catch { return null; } };
  let written = 0;
  const put = async (name, data) => {
    const b = isBlob(data) ? await blobBytes(data) : typeof data === 'string' ? enc.encode(data) : bytesOf(data);
    await backend.write(name, b); written += b.byteLength;
    return b.byteLength;
  };

  // A record: its fields as JSON, the typed arrays and blobs beside it, meta.json written last (a record without it
  // was cut off mid-write and is not there).
  async function putRecord(dir, rec) {
    const meta = { fields: {}, arrays: {}, blobs: {}, texts: {} };
    let bytes = 0;
    for (const [k, v] of Object.entries(rec)) {
      if (v == null) { meta.fields[k] = v; continue; }
      if (ArrayBuffer.isView(v)) { bytes += await put(`${dir}/${k}.bin`, v); meta.arrays[k] = v.constructor.name; }
      else if (isBlob(v)) { bytes += await put(`${dir}/${k}.blob`, v); meta.blobs[k] = v.type || ''; }
      else if (typeof v === 'string' && v.length > 4096) { bytes += await put(`${dir}/${k}.txt`, v); meta.texts[k] = 1; }
      else meta.fields[k] = v;
    }
    await writeJson(`${dir}/meta.json`, meta);
    return bytes;
  }
  async function getRecord(dir, { blobsAsBytes = false, only = null } = {}) {
    const meta = await readJson(`${dir}/meta.json`);
    if (!meta) return null;
    // (only: the fields asked for, the others' files left unread: a finished chunk's zip is hundreds of MB)
    if (only) {
      const keep = new Set(only); const pick = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => keep.has(k)));
      meta.fields = pick(meta.fields); meta.arrays = pick(meta.arrays); meta.blobs = pick(meta.blobs); meta.texts = pick(meta.texts);
    }
    const rec = { ...meta.fields };
    for (const [k, type] of Object.entries(meta.arrays || {})) { const b = await backend.read(`${dir}/${k}.bin`); if (!b) return null; rec[k] = arrayFrom(b, type); }
    for (const [k, type] of Object.entries(meta.blobs || {})) {
      const b = await backend.read(`${dir}/${k}.blob`); if (!b) return null;
      rec[k] = blobsAsBytes || typeof Blob === 'undefined' ? b : new Blob([b], { type });
    }
    for (const k of Object.keys(meta.texts || {})) { const b = await backend.read(`${dir}/${k}.txt`); if (!b) return null; rec[k] = dec.decode(b); }
    return rec;
  }

  // (the run holding the store: a second export of the same level takes it over, and the first stops at its next
  // write rather than both writing the same chunks)
  const owner = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  async function ours() {
    // (a guest: a helper process of the run that holds the store, exporting chunks for it. It writes only the
    // chunks it is given, never the list of finished ones)
    if (guest) return;
    const m = await readJson('level.json');
    if (m?.owner !== owner) { const e = new Error('another export of this level took over its chunk store; this one stops'); e.name = 'ChunkStoreTakenError'; throw e; }
  }
  return {
    owner,
    get written() { return written; },
    /** Clears what another level (or an older store) left; returns { finished: Set of chunk keys }. */
    async open() {
      const m = await readJson('level.json');
      if (!m || m.fingerprint !== fingerprint || m.version !== VERSION) {
        if (m) log(`chunk store: what an earlier level left (${m.fingerprint}) cleared; this level is ${fingerprint}`);
        await backend.clear();
        await writeJson('level.json', { version: VERSION, fingerprint, owner, started: new Date().toISOString() });
        return { finished: new Set() };
      }
      await writeJson('level.json', { ...m, owner, resumed: new Date().toISOString() });
      const finished = new Set((await readJson('finished.json')) || []);
      log(`chunk store: this level (${fingerprint}) was started before; ${finished.size} chunk(s) finished then`);
      return { finished };
    },
    free: () => backend.free(),
    putMeta: async (name, v) => { await ours(); return writeJson(`${name}.json`, v); },
    getMeta: (name) => readJson(`${name}.json`),
    hasInput: async (key) => !!(await readJson(`in_${key}/meta.json`)),
    putInput: async (key, rec) => { await ours(); return putRecord(`in_${key}`, rec); },
    getInput: (key) => getRecord(`in_${key}`),
    dropInput: async (key) => { await ours(); return backend.remove(`in_${key}`); },
    /** A finished chunk: its record kept, then its key added to the finished list. */
    async putResult(key, rec, finishedKeys) {
      await ours();
      const bytes = await putRecord(`out_${key}`, rec);
      if (!guest && finishedKeys) await writeJson('finished.json', [...finishedKeys]);
      return bytes;
    },
    /** The list of finished chunks written (a chunk a helper process kept: its record is there already). */
    async markFinished(finishedKeys) { await ours(); return writeJson('finished.json', [...finishedKeys]); },
    getResult: (key) => getRecord(`out_${key}`, { blobsAsBytes: true }),
    /** Some fields of a finished chunk (its heights, its solved roads), the rest left on disk. */
    getResultFields: (key, only) => getRecord(`out_${key}`, { blobsAsBytes: true, only }),
    /** A named record with typed arrays and blobs (the level's plans for helper processes). */
    putPlan: async (name, rec) => { await ours(); return putRecord(`plan_${name}`, rec); },
    getPlan: (name) => getRecord(`plan_${name}`, { blobsAsBytes: true }),
    /** Empties the store, unless another run has taken it over (then it is that run's). */
    async clear() { try { await ours(); } catch { log('chunk store: left as it is: another export of this level holds it'); return; } await backend.clear(); },
  };
}

/** The level's lake bed on a chunk's window as an array (NaN where none), from bedsIn(win) (services/levelWater.js). */
export function bedWindow(beds, size) {
  const a = new Float32Array(size * size).fill(NaN);
  const n = beds.apply((i, v) => { a[i] = v; return true; });
  return n ? a : null;
}

/** bedsIn's { apply(set, keep) } over a kept window. */
export function bedsFromWindow(a) {
  return {
    apply(set, keep = () => false) {
      let n = 0;
      if (!a) return 0;
      for (let i = 0; i < a.length; i++) {
        const v = a[i];
        if (v !== v || keep(i)) continue;
        if (set(i, v) !== false) n++;
      }
      return n;
    },
  };
}
