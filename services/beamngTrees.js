/**
 * Regional tree choice for BeamNG exports.
 *
 * Every tree used to be the biome's single "default" model (a West Coast USA
 * export of Phoenix: 1,240 identical aspens). Trees now come from groups of
 * stock models with measured heights (services/beamngTreeLibrary.js, after
 * BeamNG.Earth, MIT) and the group follows the place, after BeamNG.Earth's
 * vegetation.regional():
 *
 *   - OSM says what it knows first: palms, conifers (leaf_type, genus,
 *     species), broadleaves; otherwise a regional conifer share decides;
 *   - the West Coast: radiata pines (redwoods only in Northern California)
 *     and coast oaks / eucalyptus for the smaller broadleaves;
 *   - the dry West: irrigated broadleaves in towns, junipers and desert
 *     bushes in open country, pines in its forests (Flagstaff's ponderosa);
 *   - hot desert towns (Phoenix, Tucson, Las Vegas): many palms;
 *   - warm coasts and the tropics: palms, tropical trees for tall broadleaves.
 *
 * A tree's OSM height picks the model nearest it and scales it to match;
 * without one a hash of the position picks the model and a small scale jitter,
 * so the same tree always comes out the same.
 *
 * The biome still shows: its own signature models (Italy's olives and
 * cypresses, the jungle's tropical trees) join the candidates.
 */
import { TREE_GROUPS, TREE_ITEMS } from './beamngTreeLibrary.js';
import { kindFromMix, speciesKind } from './treeSpecies.js';

export const TREE_GROUP_NAMES = Object.keys(TREE_GROUPS);

// a tree whose size is mapped (height=*, diameter_crown=*): the mapper's measure wins over the models' range, within
// what still reads as a tree of that model (thecoachtoma, 2026-12-02: street trees tagged one size, built one size)
const MAPPED_SCALE_MIN = 0.5;
const MAPPED_SCALE_MAX = 1.6;

export function hash01(...parts) {
  let h = 2166136261;
  const s = parts.join('|');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

// ── Coarse climate from the position (until a species / land-cover map) ─────

const northAmerica = (lat, lon) => lat > 24 && lon > -170 && lon < -50;

export function treeClimate(lat, lon) {
  const westCoast = lon < -114 && lat > 32 && lat < 49.5;
  const dryWest = lon < -102 && lat > 25 && lat < 46 && !(lon < -121 && lat > 37);
  const tropics = Math.abs(lat) < 23.5;
  const warmCoast = (lat < 30.5 && lon > -100 && lon < -79) || (lat < 34.6 && lon < -114 && lat > 20);
  // Low hot deserts inland (Phoenix, Tucson, Las Vegas, El Paso); the warm coast
  // (Los Angeles, Palm Springs) has its own, higher palm share.
  const hotDesert = dryWest && lat < 36.5 && !warmCoast;
  const norCal = westCoast && lat > 36.5;
  // the US South-East (Texas to the Carolinas): oak and pine country
  const humidSouth = lat > 24 && lat < 36.5 && lon > -100 && lon < -75;
  return { westCoast, dryWest, tropics, warmCoast, hotDesert, norCal, humidSouth };
}

/** Regional share of conifers among untagged trees (BeamNG.Earth _conifer_share). */
export function coniferShare(lat, lon) {
  const alat = Math.abs(lat);
  if (northAmerica(lat, lon)) {
    const share = lon < -100 ? 0.7 : 0.2;
    return alat > 45 ? Math.max(share, 0.6) : share;
  }
  if (lat > 30 && lat < 46 && lon > -10 && lon < 40) return 0.3;   // Mediterranean pines
  if (alat < 23.5) return 0.02;
  if (alat < 35) return 0.08;
  if (alat <= 45) return 0.2;
  return 0.6;
}

/**
 * Summer-dry (Mediterranean-type) coasts, where scrub is chaparral / maquis:
 * California's coast, the Mediterranean, central Chile, the Cape and south /
 * south-west Australia.
 */
export function summerDry(lat, lon) {
  // California west of the deserts: the south coast (LA, San Diego, Santa
  // Barbara), the central coast and Bay Area, the Sacramento Valley foothills
  if (lat > 32 && lat < 36.5 && lon < -117 && lon > -121) return true;
  if (lat > 34 && lat < 42 && lon < -121 && lon > -125) return true;
  if (lat >= 36.5 && lat < 40.5 && lon < -120.5 && lon > -122) return true;
  if (lat > 30 && lat < 45 && lon > -10 && lon < 40) return true;              // Mediterranean basin
  if (lat < -30 && lat > -38 && lon > -74 && lon < -70) return true;           // central Chile
  if (lat < -32 && lat > -35 && lon > 17 && lon < 24) return true;             // Western Cape
  if (lat < -30 && lat > -39 && ((lon > 114 && lon < 120) || (lon > 135 && lon < 146))) return true;   // SW / S Australia
  return false;
}

/**
 * The plants under the trees of a wood here ('fern' | 'tropical_understory'),
 * or null where its floor is grass or bare (the dry West, summer-dry coasts).
 */
export function understoryGroup(lat, lon) {
  const c = treeClimate(lat, lon);
  if (c.dryWest || c.hotDesert || summerDry(lat, lon)) return null;
  if (c.tropics) return 'tropical_understory';
  return 'fern';
}

/**
 * The height above the sea from which untagged trees are conifers, by
 * latitude (null: no such line, the tropics' montane forests are broadleaf):
 * the subalpine spruce, fir, larch and pine belt. ~1,400 m in the Alps, the
 * Pyrenees and the Appalachians' spruce-fir; higher towards the subtropics
 * (Atlas, Himalaya foothills), lower towards the boreal north.
 */
export function montaneConiferLine(lat) {
  const a = Math.abs(lat);
  if (a < 25) return null;
  const pts = [[25, 2200], [35, 1500], [45, 1400], [55, 1000], [65, 400], [90, 0]];
  for (let i = 1; i < pts.length; i++) {
    if (a <= pts[i][0]) {
      const [a0, z0] = pts[i - 1]; const [a1, z1] = pts[i];
      return z0 + ((a - a0) / (a1 - a0)) * (z1 - z0);
    }
  }
  return 0;
}
// (the belt fades in over this many metres below the line)
const MONTANE_BLEND_M = 300;

// ── What OSM says about a tree ───────────────────────────────────────────────

// (a scientific name's kind, treeSpecies.js, as a group hint)
const KIND_HINT = { broadleaf: 'deciduous', mangrove: 'tropical' };

export function treeHintFromTags(tags = {}) {
  // the scientific name first: its genus says the kind (Quercus virginiana: a live oak)
  for (const name of [tags.species, tags.taxon, tags.genus]) {
    const kind = speciesKind(name);
    if (kind) return KIND_HINT[kind] ?? kind;
  }
  const species = `${tags.species || ''} ${tags['species:en'] || ''} ${tags.taxon || ''}`.toLowerCase();
  const genus = String(tags.genus || '').toLowerCase();
  const leafType = String(tags.leaf_type || '').toLowerCase();
  const wood = String(tags.wood || '').toLowerCase();
  if (species.includes('palm') || /phoenix|washingtonia|syagrus|cocos|roystonea|sabal|arecaceae/.test(genus) || leafType === 'palm') return 'palm';
  if (species.includes('olive') || genus.includes('olea')) return 'olive';
  if (species.includes('cypress') || genus.includes('cupress')) return 'cypress';
  if (leafType === 'needleleaved' || wood === 'coniferous'
    || /pine|fir|spruce|cedar|juniper|redwood|sequoia/.test(species)
    || /pinus|abies|picea|cedrus|juniperus|sequoia|pseudotsuga|thuja/.test(genus)) return 'conifer';
  if (leafType === 'broadleaved' || wood === 'deciduous') return 'deciduous';
  return null;
}

// a length tag in metres (feet when it says so: "30 ft", 30'); null outside lo..hi
function parseMetres(value, lo, hi) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return null;
  const n = Number.parseFloat(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  const m = /ft|'/.test(raw) ? n * 0.3048 : n;
  return m >= lo && m <= hi ? m : null;
}
function parseHeight(tags = {}) {
  return parseMetres(tags.height ?? tags.est_height, 0.5, 120);
}
// diameter_crown=* (OSM wiki Tag:natural=tree: the foliage's width, metres when no unit)
function parseCrown(tags = {}) {
  return parseMetres(tags.diameter_crown, 0.3, 60);
}

/**
 * A model and scale for a tree of mapped size (height=* and/or diameter_crown=*), or null when neither is mapped.
 * With both, the model whose shape (crown over height) is nearest, scaled to the mean of the two fits; with one, the
 * model nearest that measure. list: [{ type, height, crown }]; a model with no measured crown is judged by height.
 */
export function fitMappedSize(list, tags = {}) {
  const height = parseHeight(tags); const crown = parseCrown(tags);
  if (height == null && crown == null) return null;
  let best = null;
  for (const it of list) {
    // (a model with no measured height, a biome's own with a guessed one, is never fitted: a 10 m tag matched the
    // 10 m guess exactly and kept scale 1, coverage level 2026-12-03)
    if (it.guess) continue;
    const c = it.crown ?? treeItemCrown(it.type);
    let err; let scale;
    if (height != null && crown != null && c) {
      // (one scale for the whole model: the geometric mean of the height's and the crown's, and the error both leave)
      scale = Math.sqrt((height / it.height) * (crown / c));
      err = Math.abs(Math.log((scale * it.height) / height)) + Math.abs(Math.log((scale * c) / crown));
    } else if (height != null) {
      scale = height / it.height; err = Math.abs(Math.log(scale));
    } else if (c) {
      scale = crown / c; err = Math.abs(Math.log(scale));
    } else continue;
    if (!best || err < best.err) best = { type: it.type, scale, err };
  }
  if (!best) return null;
  return { type: best.type, scale: Math.min(MAPPED_SCALE_MAX, Math.max(MAPPED_SCALE_MIN, best.scale)), mappedSize: true };
}

// ── Group choice ─────────────────────────────────────────────────────────────

/**
 * The tree group for one tree / bush.
 * kind: 'tree' | 'shrub'; area: true inside a mapped wood / forest polygon.
 */
// A kind (treeSpecies.js) as a library group, for the climate here.
function groupOfKind(kind, c) {
  if (kind === 'broadleaf') return c.tropics ? 'tropical' : 'deciduous';
  if (kind === 'conifer') return c.westCoast || c.dryWest ? 'pine_west' : 'conifer';
  if (kind === 'oak' && c.westCoast) return 'oak_west';
  return kind;
}

/**
 * The library group for one tree. mix: the kinds recorded growing around the
 * export (treeSpecies.fetchTreeSpeciesMix), drawn from for a tree OSM says
 * nothing about; without one, the climate rule.
 */
export function chooseTreeGroup({ kind = 'tree', tags = {}, lat, lon, urban = false, area = false, height = null, seed = '', mix = null, elevation = null }) {
  const c = treeClimate(lat, lon);
  const u = hash01(seed, 'group');
  // High in the mountains an untagged tree is a conifer, whatever grows in
  // the lowlands around (Tignes, 2,000 m: oaks, aspens and holm oaks came out
  // of the region's climate and records, where the forest is larch and spruce)
  const line = kind === 'tree' && Number.isFinite(elevation) ? montaneConiferLine(lat) : null;
  if (line !== null && !treeHintFromTags(tags)) {
    const over = elevation - line;
    if (over >= 0 || (over > -MONTANE_BLEND_M && hash01(seed, 'montane') < 1 + over / MONTANE_BLEND_M)) {
      return c.westCoast || c.dryWest ? 'pine_west' : 'conifer';
    }
  }
  if (kind === 'shrub') {
    if (summerDry(lat, lon)) return 'shrub_west';
    if (c.dryWest || (!northAmerica(lat, lon) && Math.abs(lat) < 42 && c.hotDesert)) return 'desert_shrub';
    if (c.tropics) return 'tropical_understory';
    return 'shrub';
  }
  const hint = treeHintFromTags(tags);
  if (hint && !['palm', 'conifer', 'deciduous'].includes(hint)) return groupOfKind(hint, c);
  // (OSM silent: what grows here, as recorded)
  if (!hint && mix) {
    const drawn = kindFromMix(mix, hash01(seed, 'mix'));
    if (drawn) return groupOfKind(drawn, c);
  }
  let g;
  if (hint === 'palm') g = 'palm';
  else if (hint === 'conifer') g = 'conifer';
  else if (hint === 'deciduous') g = 'deciduous';
  else g = u < coniferShare(lat, lon) * (urban ? 0.5 : 1) ? 'conifer' : 'deciduous';

  if (g === 'palm') return g;
  // Towns of the dry West are irrigated broadleaves far more than conifers.
  if (c.dryWest && urban && g === 'conifer' && !hint && hash01(seed, 'dwt') < 0.8) g = 'deciduous';
  // The West Coast's pines and oaks.
  if (c.westCoast && g === 'conifer') g = 'pine_west';
  if (c.westCoast && g === 'deciduous' && (height == null || height < 11)) g = 'oak_west';
  // Dry open country: junipers; its forests: pines (ponderosa stand-in).
  if (c.dryWest && !urban && !area && (height == null || height < 9) && !hint) g = 'juniper';
  if (c.dryWest && g === 'conifer') g = 'pine_west';
  // Palms: hot desert towns, warm coasts and the tropics.
  const palmShare = c.hotDesert ? (urban ? 0.35 : 0.05) : (c.warmCoast || c.tropics) ? (urban ? 0.6 : 0.2) : 0;
  if (!hint && palmShare > 0 && hash01(seed, 'palm') < palmShare) return 'palm';
  if (c.tropics && g === 'deciduous' && (height == null || height >= 12) && !hint) g = 'tropical';
  // the warm, humid South-East (no local records): oaks, live oaks near the
  // coast, and pines, not aspens, beeches and Douglas firs
  if (c.humidSouth && !hint) {
    if (g === 'deciduous') g = (c.warmCoast ? hash01(seed, 'sel') < 0.6 : hash01(seed, 'sel') < 0.3) ? 'live_oak' : 'oak';
    else if (g === 'conifer') g = 'pine_west';
  }
  return g;
}

/** The tree kinds a user can leave out (Fine-tuning's tree table): the groups an untagged tree can come out as. */
export const TREE_KIND_IDS = ['deciduous', 'conifer', 'pine_west', 'oak_west', 'palm', 'juniper', 'tropical', 'live_oak', 'oak', 'eucalyptus', 'cypress', 'olive'];
/** A stored list of kinds left out: known ids only, and never every kind. */
export const sanitizeTreeKindsOff = (list) => {
  const off = [...new Set((Array.isArray(list) ? list : []).filter((id) => TREE_KIND_IDS.includes(id)))];
  return off.length >= TREE_KIND_IDS.length ? [] : off;
};
/** Stored swaps, "from>to": known kinds, a kind swapped once, never for itself. As a Map with asMap. */
export const sanitizeTreeSwaps = (list) => {
  const out = new Map();
  for (const item of Array.isArray(list) ? list : []) {
    const [from, to] = String(item).split('>');
    if (TREE_KIND_IDS.includes(from) && TREE_KIND_IDS.includes(to) && from !== to && !out.has(from)) out.set(from, to);
  }
  return [...out].map(([from, to]) => `${from}>${to}`);
};
export const treeSwapMap = (list) => new Map(sanitizeTreeSwaps(list).map((s) => s.split('>')));
/** Stored tree models left out: plain model names, at most 300. */
export const sanitizeTreeModelsOff = (list) => [...new Set((Array.isArray(list) ? list : []).map(String).filter((t) => /^[\w.-]{1,80}$/.test(t)))].slice(0, 300);

const KIND_FALLBACK = ['deciduous', 'conifer', 'oak', 'pine_west', 'juniper', 'palm'];

/**
 * chooseTreeGroup with some kinds left out (the user's choice in
 * Fine-tuning): a tree that would be one of them is drawn again, so the
 * kinds left keep their shares among themselves; after a few tries, the
 * first kind still allowed. A tree whose species the map names is not
 * redrawn: it keeps its species.
 */
export function chooseTreeGroupAllowed(params, off = null, swaps = null) {
  const first = chooseTreeGroup(params);
  if ((params.kind || 'tree') !== 'tree' || treeHintFromTags(params.tags || {})) return first;
  // (a kind swapped for another: every tree of it is the other, whatever grows here)
  const to = swaps?.get?.(first);
  if (to && !(off && off.has(to))) return to;
  if (!off || !off.size || !off.has(first)) return first;
  for (let k = 1; k <= 8; k++) {
    // (a tree drawn again can come out as a kind that is swapped: it is the other kind too)
    const drawn = chooseTreeGroup({ ...params, seed: `${params.seed}:alt${k}` });
    // (unless the other kind is itself left out: then the swap does nothing, as for a first draw)
    const other = swaps?.get?.(drawn);
    const again = other && !off.has(other) ? other : drawn;
    if (!off.has(again)) return again;
  }
  return KIND_FALLBACK.find((g) => !off.has(g)) || TREE_KIND_IDS.find((g) => !off.has(g)) || first;
}

// ── Model choice ─────────────────────────────────────────────────────────────

// groups made from the library's own (live oaks: the West Coast's broad
// oaks; the deciduous oaks alone; eucalyptus; a cypress or olive the biome
// doesn't ship: junipers and broad oaks)
const DERIVED_GROUPS = {
  live_oak: () => TREE_GROUPS.oak_west.filter(([type]) => /oak_[a-d]$/.test(type)),
  oak: () => TREE_GROUPS.deciduous.filter(([type]) => type.includes('_oak_')),
  eucalyptus: () => TREE_GROUPS.oak_west.filter(([type]) => type.includes('eucalyptus')),
  cypress: () => TREE_GROUPS.juniper.filter(([type]) => type.includes('tree')),
  olive: () => TREE_GROUPS.oak_west.filter(([type]) => /oak_[a-d]$/.test(type)),
};

function candidates(group, { lat, lon, extra = [] }) {
  const c = treeClimate(lat, lon);
  const source = TREE_GROUPS[group] || DERIVED_GROUPS[group]?.() || TREE_GROUPS.deciduous;
  let list = (source.length ? source : TREE_GROUPS.deciduous).map(([type, height, crown]) => ({ type, height, crown }));
  // Redwoods only where they grow (Northern California's coast); firs stay out
  // of hot desert towns (their pines: the radiata / scots pine models).
  if (!c.norCal) list = list.filter(({ type }) => !type.includes('redwood'));
  if (c.hotDesert && group === 'pine_west') list = list.filter(({ type }) => !type.includes('douglasfir'));
  return [...list, ...extra];
}

/**
 * { type, scale } for one tree: the model nearest its mapped size when known (fitMappedSize),
 * else a hashed model with a small scale jitter.
 * extra: biome signature models [{ type, height }] joining the candidates.
 */
export function chooseTreeItem(group, { tags = {}, lat, lon, seed = '', extra = [], modelsOff = null } = {}) {
  let list = candidates(group, { lat, lon, extra });
  // (models the user leaves out in Fine-tuning; a kind is never left with none)
  if (modelsOff?.size) { const kept = list.filter(({ type }) => !modelsOff.has(type)); if (kept.length) list = kept; }
  if (list.length === 0) return null;
  const fit = fitMappedSize(list, tags);
  if (fit) return fit;
  const pick = list[Math.min(list.length - 1, Math.floor(hash01(seed, 'item') * list.length))];
  return { type: pick.type, scale: 0.85 + 0.3 * hash01(seed, 'scale') };
}

/** Every model a kind can be drawn as here: [{ type, height }] (Fine-tuning lists them to switch on and off). */
export const treeModelsOf = (group, { lat, lon } = {}) => candidates(group, { lat, lon });

/** Crown diameter of a library item (m, measured from its mesh), or null. */
// (a biome's own item names the same shape as the library's "mapng_tree_<shape>": its measures are that one's)
const libraryRow = (type) => {
  for (const members of Object.values(TREE_GROUPS)) for (const row of members) if (row[0] === type || row[0] === `mapng_tree_${type}`) return row;
  return null;
};
export const treeItemCrown = (type) => libraryRow(type)?.[2] ?? null;

/** Height of a library item (m), or null. */
export const treeItemHeight = (type) => libraryRow(type)?.[1] ?? null;

/** How far a library item's mesh stands out from its own axis below 4.5 m (m at scale 1, measured: roots, a leaning
 *  trunk, low boughs, a bush's whole body), or null. */
export const treeItemLowReach = (type) => libraryRow(type)?.[3] ?? null;

/** The same below 2 m (m at scale 1): the trunk, its roots, a bough on the ground: what a car would hit. Or null. */
export const treeItemTrunkReach = (type) => libraryRow(type)?.[4] ?? null;

/**
 * For a tree that must stand where it is (a mapped one by a road) and whose model reaches over the driving surface
 * below 2 m: another model of its own group(s) whose trunk-level reach keeps within `room` (m) at the scale that
 * keeps the tree's height (held to 0.5-1.6 as a mapped size is), the nearest in height: { type, scale, reach,
 * fits: true }. With none that fits, the one reaching least, if less than the tree's own (fits: false). Null for a
 * type the library does not know or a kind with nothing slimmer.
 */
export function slimmerTreeItem(type, scale = 1, room = 0) {
  const own = libraryRow(type); if (!own || own[4] == null) return null;
  const h = own[1] * scale; const ownReach = own[4] * scale;
  let best = null; let slim = null; const seen = new Set();
  for (const members of Object.values(TREE_GROUPS)) {
    if (!members.includes(own)) continue;
    for (const row of members) {
      if (row === own || row[4] == null || seen.has(row[0])) continue;
      seen.add(row[0]);
      const sc = Math.max(0.5, Math.min(1.6, h / row[1])); const reach = row[4] * sc; const off = Math.abs(row[1] * sc - h);
      if (reach <= room) { if (!best || off < best.off) best = { type: row[0], scale: sc, reach, off, fits: true }; }
      else if (reach < ownReach && (!slim || reach < slim.reach)) slim = { type: row[0], scale: sc, reach, off, fits: false };
    }
  }
  return best || slim;
}

export const isTreeLibraryItem = (type) => Object.prototype.hasOwnProperty.call(TREE_ITEMS, type);
