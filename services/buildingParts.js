// Simple 3D Buildings (the OSM wiki's page of that name): a building mapped in parts.
//
// A mapper draws the building's outline (building=*) and, inside it, its parts (building:part=*), each with its own
// height, the height it starts at (min_height, building:min_level), levels, roof and materials: a tower on a podium,
// a storey that oversails the pavement, a canopy. Where a building has parts, the parts are what is built and the
// outline is not (it stays the building for everything on the ground: the terrain under it, lawns, conflicts with
// roads). MapNG read no parts at all before (thecoachtoma, 2026-11-27: scratch/discord/2026-11-27/toma_s3db).
//
// Pure: features in, features out. Lengths in metres from each outline's own middle.

const PART_COVER_MIN = 0.5;       // parts must cover this much of an outline for the outline to give way to them
const LEVEL_M = 3;                // a level's height where only levels are mapped
const ROOF_PART_THICK_M = 0.4;    // building:part=roof with no depth of its own: a slab this thick under its height

const num = (v) => { const n = Number.parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
export const isBuildingPart = (tags = {}) => !!tags['building:part'] && tags['building:part'] !== 'no' && (!tags.building || tags.building === 'no');

const ringOf = (f) => (f.geometry || []).map((p) => [p.lng, p.lat]);
const boxOf = (r) => { let a = Infinity; let b = Infinity; let c = -Infinity; let d = -Infinity; for (const [x, y] of r) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; } return [a, b, c, d]; };
const inRing = (x, y, r) => { let k = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (((r[i][1] > y) !== (r[j][1] > y)) && (x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0])) k = !k; return k; };
// (areas compared within one outline: degrees squared with the longitude scaled at the outline's latitude)
const areaOf = (r, k) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * k * q[1] - q[0] * k * p[1]; }, 0)) / 2;
const middle = (r) => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];
// A point surely inside a ring: its vertex middle where that is inside, else the middle of the widest stretch of a
// row across it (an L-shaped part's vertex middle can lie outside it, and the part then matched no outline).
const insidePoint = (r) => {
  const m = middle(r); if (inRing(m[0], m[1], r)) return m;
  const [x0, y0, x1, y1] = boxOf(r); let best = null;
  for (let i = 1; i < 12; i++) {
    const y = y0 + ((y1 - y0) * i) / 12; const xs = [];
    for (let a = 0, b = r.length - 1; a < r.length; b = a++) { const [ax, ay] = r[a]; const [bx, by] = r[b]; if ((ay > y) !== (by > y)) xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay)); }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) if (!best || xs[k + 1] - xs[k] > best.w) best = { w: xs[k + 1] - xs[k], p: [(xs[k] + xs[k + 1]) / 2, y] };
  }
  return best ? best.p : m;
};

/**
 * A part's tags as the building code reads a building: its class (the outline's where the part says only "yes"), its
 * height measured from where it starts, and `mapng:part_base`, the metres above the ground it starts at.
 */
export function partTags(tags, outlineTags = null) {
  const t = { ...tags };
  const kind = String(tags['building:part']).toLowerCase();
  t.building = kind === 'yes' ? (outlineTags?.building && outlineTags.building !== 'no' ? outlineTags.building : 'yes') : kind;
  const minLevel = num(tags['building:min_level']);
  const base = num(tags.min_height) ?? (minLevel != null ? minLevel * LEVEL_M : 0);
  const height = num(tags.height) ?? num(tags['building:height']);
  const levels = num(tags['building:levels']);
  if (kind === 'roof') {
    // (a roof on its own: as thick as its roof:height, or a slab; it starts under its height)
    const top = height ?? (base > 0 ? base + ROOF_PART_THICK_M : 3);
    const from = base > 0 ? base : Math.max(0, top - (num(tags['roof:height']) || ROOF_PART_THICK_M));
    t.height = String(Math.max(0.2, top - from)); t['mapng:part_base'] = String(from); t.building = 'yes'; t['roof:shape'] = tags['roof:shape'] || 'flat';
    // (a roof slab is plain: no window strip round its edge)
    if (!t['building:material']) t['building:material'] = 'concrete';
    delete t['building:levels'];
  } else {
    if (height != null) t.height = String(Math.max(0.5, height - base));
    // (levels count from the ground in the mapping: those under the part's foot are not its own)
    if (levels != null && minLevel != null) t['building:levels'] = String(Math.max(1, levels - minLevel));
    if (base > 0) t['mapng:part_base'] = String(base);
  }
  t['mapng:part'] = kind;
  delete t.min_height; delete t['building:min_level'];
  return t;
}

/**
 * The buildings to build from a map's building features (outlines and parts together).
 * Returns { features, stats }: an outline whose parts cover at least half of it is left out and its parts are built
 * (copies with partTags); parts under an outline they do not cover enough are left out (the outline is built as
 * before); parts with no outline round them are built on their own.
 * stats: { parts, built, outlinesReplaced, partsDropped, orphanParts, raised }.
 * rewrite false: the parts as mapped (their own tags), for a reader that knows min_height itself (the 3D preview).
 */
export function resolveBuildingParts(features, { rewrite = true } = {}) {
  const stats = { parts: 0, built: 0, outlinesReplaced: 0, partsDropped: 0, orphanParts: 0, raised: 0 };
  const parts = []; const outlines = []; const rest = [];
  for (const f of features) {
    const t = f?.tags || {};
    if (f?.type === 'building' && (f.geometry?.length || 0) >= 3 && isBuildingPart(t)) parts.push(f);
    else if (f?.type === 'building' && (f.geometry?.length || 0) >= 3) outlines.push(f);
    else rest.push(f);
  }
  stats.parts = parts.length;
  if (!parts.length) return { features, stats };
  const out = [...rest];
  const o = outlines.map((f) => { const r = ringOf(f); return { f, r, box: boxOf(r), parts: [] }; });
  const orphans = [];
  // (a building mapped as a relation: its parts belong to its outline by membership, osm.js mapng:building_rel)
  const byRel = new Map(); for (const c of o) { const rel = c.f.tags?.['mapng:building_rel']; if (rel && c.f.tags['mapng:building_role'] === 'outline') byRel.set(rel, c); }
  for (const p of parts) {
    const relOutline = byRel.get(p.tags?.['mapng:building_rel']);
    if (relOutline) { relOutline.parts.push({ p, r: ringOf(p) }); relOutline.byRelation = true; continue; }
    const r = ringOf(p); const [mx, my] = insidePoint(r);
    // (the smallest outline holding the part's middle: a courtyard building inside a block's outline)
    let best = null;
    for (const c of o) { if (mx < c.box[0] || mx > c.box[2] || my < c.box[1] || my > c.box[3] || !inRing(mx, my, c.r)) continue; if (!best || (c.box[2] - c.box[0]) * (c.box[3] - c.box[1]) < (best.box[2] - best.box[0]) * (best.box[3] - best.box[1])) best = c; }
    if (best) best.parts.push({ p, r }); else orphans.push(p);
  }
  for (const c of o) {
    if (!c.parts.length) { out.push(c.f); continue; }
    const k = Math.cos((middle(c.r)[1] * Math.PI) / 180);
    const cover = c.parts.reduce((s, x) => s + areaOf(x.r, k), 0) / (areaOf(c.r, k) || 1);
    // (a relation says outright that the parts are the building: no cover test)
    if (cover < PART_COVER_MIN && !c.byRelation) { out.push(c.f); stats.partsDropped += c.parts.length; continue; }
    stats.outlinesReplaced++;
    // (the parts of one building share its look: walls, colours and roof cladding chosen once for the building, by
    // its outline. Each chose its own and one block came out in brick, render and cream side by side, thecoachtoma's
    // building 206; a part's own tags, building:material, colour, roof:material, still win)
    const lookSeed = c.f.tags?.['mapng:look_seed'] || `parts:${c.f.id}`;
    for (const { p } of c.parts) { const tags = { ...partTags(p.tags, c.f.tags), 'mapng:look_seed': lookSeed }; if (tags['mapng:part_base']) stats.raised++; out.push(rewrite ? { ...p, tags } : p); stats.built++; }
  }
  for (const p of orphans) { const tags = partTags(p.tags, null); if (tags['mapng:part_base']) stats.raised++; out.push(rewrite ? { ...p, tags } : p); stats.built++; stats.orphanParts++; }
  return { features: out, stats };
}
