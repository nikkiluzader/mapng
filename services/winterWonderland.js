// Winter Wonderland: an export extra (Setup > Extras). The whole map under snow, whatever the season and the land
// cover say: Snow on every ground that is not a road or too steep to hold it, packed snow on the roads with ploughed
// banks, ice on bridge decks and on the roads beside water, every tree a fir, and Christmas light strings (the game's
// own light-string texture, art/shapes/winter) along eaves, on bridge parapets and wound round some of the trees.
//
// This file holds what the steps share: the switch, where the ice lies, and the light strings' shapes. No THREE here:
// the shapes are plain numbers, written to Collada in beamngModelFiles.js (generateWinterLightDAEs) and, for eaves,
// into the building tiles themselves (beamngBuildings.js).
import { geoToTerrainPx } from './osmTerrainMaterials.js';

/** Is the extra switched on? Read from the export options, and from the terrain data the export stamps it on. */
export const isWinter = (x) => x?.winterWonderland === true;

// ── The light strings ────────────────────────────────────────────────────────────────────────────────────────────────
// The game's Christmas lights are flat 1 m strips over one row each of a shared 512 px texture, and the game no
// longer ships a material for them (0.41: art/shapes/winter/main.materials.json defines two others). The level
// brings its own material over that texture, and its own strips: along any length, on a tile's own mesh.
export const XMAS_LIGHTS_TEXTURE = '/art/shapes/winter/fairylights_d.dds';
export const XMAS_LIGHTS_MATERIAL = 'mapng_xmas_lights';
// A row's v range, bottom-up as Collada has it (measured from the game's own strips' UVs and the texture).
export const LIGHT_ROWS = {
  warm: [0.885, 0.995], redWhite: [0.785, 0.895], colours: [0.685, 0.795], sparkle: [0.58, 0.69], blue: [0.455, 0.58],
};
export const LIGHT_SWAGS = { warm: [0.3, 0.44], redWhite: [0.145, 0.29], colours: [0.005, 0.13] };
export const LIGHT_ROW_NAMES = Object.keys(LIGHT_ROWS);
export const LIGHT_SWAG_NAMES = Object.keys(LIGHT_SWAGS);
// One repeat of the texture is 16 bulbs: this long on the model (a bulb every 0.25 m: C9 strings are 0.3 m apart, the
// small ones 0.1 m).
export const LIGHT_PERIOD_M = 4.0;
export const LIGHT_STRIP_H_M = 0.42;    // a straight string's strip (the bulbs 0.2 m across it)
export const LIGHT_SWAG_H_M = 0.6;     // a swag's: how far it hangs

/** The stage of a light-string material: the texture as its colour and as its own light, day and night. */
// (opacityMap: a 1.5 material is cut out by its opacity map, not by its colour map's alpha: without one the strips
// came out as black bands with the bulbs on them, in game 2026-12-15. 1000 nits: at 2500 the far strings bloomed into
// white bars on the horizon by day.)
export const xmasLightStage = () => ({
  baseColorMap: XMAS_LIGHTS_TEXTURE, opacityMap: XMAS_LIGHTS_TEXTURE, emissive: true, emissiveMap: XMAS_LIGHTS_TEXTURE, emissiveFactor: [1, 1, 1],
  emissiveIntensityNits: 1000, roughnessFactor: 0.6,
});
// (cut out as the game's chain link is: translucent with no blending; both sides drawn, no shadow. A low cut, so a
// dim bulb is kept whichever channel the cut reads.)
export const XMAS_LIGHT_FLAGS = { alphaTest: true, alphaRef: 24, translucent: true, translucentBlendOp: 'None', doubleSided: true, castShadows: false };

export function getWinterLightMaterialDefs() {
  return {
    [XMAS_LIGHTS_MATERIAL]: {
      name: XMAS_LIGHTS_MATERIAL, mapTo: XMAS_LIGHTS_MATERIAL, class: 'Material', version: 1.5, annotation: 'BUILDINGS',
      Stages: [xmasLightStage(), {}, {}, {}], ...XMAS_LIGHT_FLAGS,
    },
  };
}

const hash01 = (...parts) => {
  let h = 2166136261;
  for (const ch of parts.join('|')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
};
export const winterHash = hash01;

/**
 * One strip hanging from the line a -> b ([x, y, z] each, its top edge): { pos: 12 numbers (a top, b top, b bottom,
 * a bottom), uv: 8 }. u0: where along the string the strip starts, in metres, so strips in a row carry the pattern on.
 */
export function lightStrip(a, b, drop, vRange, u0 = 0, period = LIGHT_PERIOD_M) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const ua = u0 / period; const ub = (u0 + L) / period;
  return {
    pos: [a[0], a[1], a[2], b[0], b[1], b[2], b[0], b[1], b[2] - drop, a[0], a[1], a[2] - drop],
    uv: [ua, vRange[1], ub, vRange[1], ub, vRange[0], ua, vRange[0]],
    length: L,
  };
}

/**
 * Swags along a wall's top a -> b: whole repeats of the swag fitted to the wall's length (a swag never cut in half),
 * one strip. Null when the wall is shorter than half a swag.
 */
export function eaveSwag(a, b, vRange, { drop = LIGHT_SWAG_H_M, period = LIGHT_PERIOD_M } = {}) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (L < period / 2) return null;
  const n = Math.max(1, Math.round(L / period));
  return {
    pos: [a[0], a[1], a[2], b[0], b[1], b[2], b[0], b[1], b[2] - drop, a[0], a[1], a[2] - drop],
    uv: [0, vRange[1], n, vRange[1], n, vRange[0], 0, vRange[0]],
    length: L, swags: n,
  };
}

// A tree's string: a spiral from a third of the way up to nine tenths, on a cone well inside the crown (at 0.78 of
// the crown's half width and from a fifth up, the string hung in the air round a pine's bare trunk: in game,
// St. Augustine, 2026-12-15), its bulbs smaller than the eaves'.
export const TREE_LIGHT_MAX_H_M = 24;      // taller trees are left dark (a string does not reach)
export const TREE_LIGHT_SHARE = 0.5;       // of the trees near a road
export const TREE_LIGHT_ROAD_M = 25;       // "near a road": this far from its edge
export const TREE_LIGHT_CAP = 3000;        // strings a level (a chunk)
const TREE_TURN_RISE_M = 1.3;
const TREE_STRIP_H_M = 0.26;
const TREE_PERIOD_M = 2.5;
const TREE_TURN_STEPS = 10;

/** Strips winding round one tree: base [x, y, z], its height and crown width (both scaled), a seed for the row. */
export function treeLightStrips(base, height, crown, seed = '') {
  const row = LIGHT_ROWS[LIGHT_ROW_NAMES[Math.floor(hash01(seed, 'row') * LIGHT_ROW_NAMES.length)]];
  const z0 = base[2] + Math.max(1.5, height * 0.35); const z1 = base[2] + height * 0.9;
  const turns = Math.max(2, Math.round((z1 - z0) / TREE_TURN_RISE_M));
  const steps = turns * TREE_TURN_STEPS;
  const r0 = Math.max(0.4, (crown / 2) * 0.5); const r1 = Math.max(0.12, r0 * 0.1);
  const a0 = hash01(seed, 'turn') * Math.PI * 2;
  const at = (i) => {
    const t = i / steps; const r = r0 + (r1 - r0) * t; const a = a0 + t * turns * Math.PI * 2;
    return [base[0] + Math.cos(a) * r, base[1] + Math.sin(a) * r, z0 + (z1 - z0) * t];
  };
  const out = []; let u = 0; let prev = at(0);
  for (let i = 1; i <= steps; i++) {
    const p = at(i);
    const s = lightStrip(prev, p, TREE_STRIP_H_M, row, u, TREE_PERIOD_M);
    u += s.length; out.push(s); prev = p;
  }
  return out;
}

/** Strips standing on a parapet's top between two points of it (the string along a bridge's railing). */
export function parapetLightStrips(p0, p1, seed = '', u0 = 0) {
  const row = LIGHT_ROWS[LIGHT_ROW_NAMES[Math.floor(hash01(seed, 'row') * LIGHT_ROW_NAMES.length)]];
  const up = LIGHT_STRIP_H_M + 0.02;
  return lightStrip([p0[0], p0[1], p0[2] + up], [p1[0], p1[1], p1[2] + up], LIGHT_STRIP_H_M, row, u0);
}

// Which buildings string lights along their eaves: more of the houses and the shops than of the rest.
export const EAVE_LIGHT_SHARE = { house: 0.45, shop: 0.35, other: 0.25 };
export const EAVE_LIGHT_MAX_PERIMETER_M = 320;   // (a factory hall's eaves stay bare)

// ── Ice ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Ice lies on every bridge deck (a deck freezes before the road does: cold air on both sides of it) and on the roads
// within ICE_NEAR_WATER_M of mapped water (spray and mist freeze on them).
export const ICE_NEAR_WATER_M = 14;
const ICE_CELL_M = 4;
const WATERWAY_HALF_M = { river: 8, canal: 5, stream: 1.5, ditch: 0.8, drain: 0.8 };
const UNDERGROUND = (tags = {}) => String(tags.tunnel || '').toLowerCase() === 'yes' || String(tags.tunnel || '').toLowerCase() === 'culvert'
  || String(tags.covered || '').toLowerCase() === 'yes' || Number.parseFloat(tags.layer) < 0;

/**
 * Where a road is iced over for the water beside it: (x, y) in level metres -> true. Null when the extra is off or
 * no water is mapped. A grid of ICE_CELL_M cells: the mapped water areas and waterways, grown by ICE_NEAR_WATER_M.
 * stats (optional) is filled with what was read.
 */
export function buildIceNearWater(terrainData, worldSize, stats = null) {
  if (!isWinter(terrainData)) return null;
  const { width: size, bounds, osmFeatures = [] } = terrainData || {};
  if (!(size > 0) || !bounds || !(worldSize > 0)) return null;
  const n = Math.max(8, Math.ceil(worldSize / ICE_CELL_M));
  const cell = worldSize / n;
  const grid = new Uint8Array(n * n);
  const toCell = (pt) => { const q = geoToTerrainPx(pt.lat, pt.lng, bounds, size); return [(q.px / size) * n, (q.py / size) * n]; };
  let areas = 0; let lines = 0;
  for (const f of osmFeatures) {
    const tags = f.tags || {};
    if (!(f.geometry?.length >= 2) || UNDERGROUND(tags)) continue;
    const ww = String(tags.waterway || '').toLowerCase();
    const closed = f.geometry.length >= 4 && f.geometry[0].lat === f.geometry[f.geometry.length - 1].lat && f.geometry[0].lng === f.geometry[f.geometry.length - 1].lng;
    if ((f.type === 'water' || tags.natural === 'water') && closed && !WATERWAY_HALF_M[ww]) {
      // an area of water: filled row by row (even-odd, its islands left out)
      const rings = [f.geometry, ...(f.holes || [])].map((r) => r.map(toCell));
      let y0 = Infinity; let y1 = -Infinity;
      for (const [, y] of rings[0]) { if (y < y0) y0 = y; if (y > y1) y1 = y; }
      for (let r = Math.max(0, Math.floor(y0)); r <= Math.min(n - 1, Math.ceil(y1)); r++) {
        const yc = r + 0.5; const xs = [];
        for (const ring of rings) {
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            if ((ring[i][1] > yc) !== (ring[j][1] > yc)) xs.push(ring[j][0] + ((yc - ring[j][1]) / (ring[i][1] - ring[j][1])) * (ring[i][0] - ring[j][0]));
          }
        }
        xs.sort((p, q) => p - q);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          for (let c = Math.max(0, Math.floor(xs[k])); c <= Math.min(n - 1, Math.floor(xs[k + 1])); c++) grid[r * n + c] = 1;
        }
      }
      areas++;
    } else if (WATERWAY_HALF_M[ww]) {
      // a waterway's line: its own half width either side
      const half = Math.max(0.5, (Number.parseFloat(tags.width) > 0 ? Number.parseFloat(tags.width) / 2 : WATERWAY_HALF_M[ww]) / cell);
      const pts = f.geometry.map(toCell);
      for (let i = 0; i + 1 < pts.length; i++) {
        const [ax, ay] = pts[i]; const [bx, by] = pts[i + 1];
        const L = Math.hypot(bx - ax, by - ay); const stepsN = Math.max(1, Math.ceil(L * 2));
        for (let s = 0; s <= stepsN; s++) {
          const x = ax + ((bx - ax) * s) / stepsN; const y = ay + ((by - ay) * s) / stepsN;
          for (let r = Math.max(0, Math.floor(y - half)); r <= Math.min(n - 1, Math.floor(y + half)); r++) {
            for (let c = Math.max(0, Math.floor(x - half)); c <= Math.min(n - 1, Math.floor(x + half)); c++) grid[r * n + c] = 1;
          }
        }
      }
      lines++;
    }
  }
  if (stats) Object.assign(stats, { areas, lines, cell });
  if (!areas && !lines) return null;
  // grown by the reach, a row pass and a column pass (a square reach: its corners a little farther, which is fine)
  const reach = Math.max(1, Math.round(ICE_NEAR_WATER_M / cell));
  const grow = (src, stride, count, lineStride) => {
    const out = new Uint8Array(src.length);
    for (let l = 0; l < n; l++) {
      let last = -Infinity; const base = l * lineStride;
      for (let i = 0; i < count; i++) { if (src[base + i * stride]) last = i; if (i - last <= reach) out[base + i * stride] = 1; }
      last = Infinity;
      for (let i = count - 1; i >= 0; i--) { if (src[base + i * stride]) last = i; if (last - i <= reach) out[base + i * stride] = 1; }
    }
    return out;
  };
  const near = grow(grow(grid, 1, n, n), n, n, 1);
  return (x, y) => {
    const c = Math.floor((x / worldSize + 0.5) * n); const r = Math.floor((y / worldSize + 0.5) * n);
    return c >= 0 && r >= 0 && c < n && r < n && near[r * n + c] === 1;
  };
}

// ── The base texture ─────────────────────────────────────────────────────────────────────────────────────────────────
// The picture the terrain shows from afar (and the minimap) under snow: its colours taken out and most of the way to
// snow white, what was dark (roads, roofs, water) left a shade darker so the map can still be read.
export const WINTER_TEXTURE_MAX_PX = 8192;
const SNOW_WHITE = '#f3f6fa';
const SNOW_COVER = 0.8;

/** A base texture blob under snow: { blob } or null when it could not be painted (too big, no canvas). */
export async function snowOverTexture(blob, texSize) {
  if (!blob || !(texSize > 0) || texSize > WINTER_TEXTURE_MAX_PX || typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null;
  const bmp = await createImageBitmap(blob);
  const canvas = document.createElement('canvas'); canvas.width = texSize; canvas.height = texSize;
  const ctx = canvas.getContext('2d');
  if (typeof ctx?.fillRect !== 'function' || typeof ctx?.drawImage !== 'function') { bmp.close?.(); return null; }
  ctx.drawImage(bmp, 0, 0, texSize, texSize); bmp.close?.();
  // (no pixel loop: two fills. 'saturation' with a grey takes the colour out and keeps light and dark.)
  ctx.globalCompositeOperation = 'saturation'; ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, texSize, texSize);
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = SNOW_COVER; ctx.fillStyle = SNOW_WHITE; ctx.fillRect(0, 0, texSize, texSize);
  ctx.globalAlpha = 1;
  const out = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  canvas.width = 0; canvas.height = 0;
  return out ? { blob: out } : null;
}
