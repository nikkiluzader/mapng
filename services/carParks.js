// Surface car parks as the export treats them: their aisles drawn by nothing but their invisible AI roads, the car
// park's own ground paint (asphalt, or gravel / dirt where mapped unpaved) their surface; no lines on unpaved ones; and a fast "is this point in one" test.
// Kept free of three.js: the game texture's painter reads it too.
//
// The user, 2026-12-03: an aisle's road decal painted over a car park clashed with it; car parks are the terrain's
// asphalt paint (it follows the ground; slabs as meshes added far too many triangles and were taken out again).

const UNPAVED_LOT = /^(unpaved|gravel|fine_gravel|compacted|pebblestone|dirt|ground|earth|mud|sand|grass|grass_paver|woodchips|rock)$/;

/** A surface car park (amenity=parking; parking=surface or untagged), paved or not. Decks, garages, rooftops,
 * underground, covered and street-side parking are not ground of their own. */
export function isSurfaceLot(f) {
  const t = f?.tags || {};
  if (t.amenity !== 'parking' || !(f?.geometry?.length >= 4)) return false;
  if (t.parking && t.parking !== 'surface') return false;
  return !((t.layer && t.layer !== '0') || t.indoor === 'yes' || t.location === 'underground' || t.building || t.covered === 'yes');
}
/** A surface car park mapped unpaved (gravel, dirt, grass ...): its ground is that, no lines painted on it. */
export const isUnpavedSurface = (surface) => UNPAVED_LOT.test(String(surface ?? '').trim().toLowerCase());
export const isUnpavedLot = (f) => isSurfaceLot(f) && isUnpavedSurface(f.tags.surface);
/** A paved surface car park (any surface but an unpaved one; untagged: asphalt, most car parks). */
export const isPavedSurfaceLot = (f) => isSurfaceLot(f) && !isUnpavedSurface(f.tags.surface);

/** The rings of the paved surface car parks, each point through toW (level coordinates, or canvas pixels). */
export const pavedLotRings = (features, toW) => (features || []).filter(isPavedSurfaceLot).map((f) => f.geometry.map(toW));
/** The same for the unpaved ones. */
export const unpavedLotRings = (features, toW) => (features || []).filter(isUnpavedLot).map((f) => f.geometry.map(toW));
/** Every surface car park's ring, paved or not. */
export const surfaceLotRings = (features, toW) => (features || []).filter(isSurfaceLot).map((f) => f.geometry.map(toW));

// A point inside any of the rings: a grid of their boxes first (cell size `cell`), then the exact test.
const ringIndexes = new WeakMap();
function ringIndex(rings, cell) {
  let idx = ringIndexes.get(rings);
  if (idx) return idx;
  idx = { cell, map: new Map() };
  for (const ring of rings) {
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (const p of ring) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
    const item = { ring, b: [x0, y0, x1, y1] };
    for (let cx = Math.floor(x0 / cell); cx <= Math.floor(x1 / cell); cx++) {
      for (let cy = Math.floor(y0 / cell); cy <= Math.floor(y1 / cell); cy++) {
        const k = `${cx},${cy}`; const list = idx.map.get(k); if (list) list.push(item); else idx.map.set(k, [item]);
      }
    }
  }
  ringIndexes.set(rings, idx);
  return idx;
}
export function inAnyRing(x, y, rings, cell = 50) {
  const idx = ringIndex(rings, cell);
  const list = idx.map.get(`${Math.floor(x / idx.cell)},${Math.floor(y / idx.cell)}`);
  if (!list) return false;
  for (const { ring: r, b } of list) {
    if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
    let k = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (((r[i][1] > y) !== (r[j][1] > y)) && (x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0])) k = !k;
    if (k) return true;
  }
  return false;
}
