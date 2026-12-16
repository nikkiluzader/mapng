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
// (its two parts with a switch of their own, both on unless switched off: ice on bridge decks and on roads beside
// water; the falling snow. Asked for by the user, 2026-12-15. Frozen lakes are not "icy roads": they stay.)
export const winterIcyRoads = (x) => isWinter(x) && x?.winterIcyRoads !== false;
export const winterSnowfall = (x) => isWinter(x) && x?.winterSnowfall !== false;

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

/** Every material of the winter folder (map_assets/custom_assets/winter): the strings, the lakes' ice, the props. */
export function getWinterMaterialDefs() {
  return {
    ...getWinterLightMaterialDefs(),
    // (the roads' ice look, beamngRoadStyles.js: the snow ground tinted ice blue over Gridmap's ice normal map)
    mapng_lake_ice: {
      name: 'mapng_lake_ice', mapTo: 'mapng_lake_ice', class: 'Material', version: 1.5, annotation: 'WATER', groundType: 'ICE',
      Stages: [{
        baseColorFactor: [0.72, 0.84, 0.93, 1], baseColorMap: '/assets/materials/tileable/snow/t_snow_ground/t_snow_ground_b.color.png',
        metallicFactor: 0.15, normalMap: '/assets/materials/tileable/soil/m_gm_ice/t_gm_ice_nm.normal.png', normalMapStrength: 0.4, roughnessFactor: 0.18,
      }, {}, {}, {}],
    },
    ...getWinterDecorMaterialDefs(),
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

// A tree's string: a spiral from the lowest branches to nine tenths of the way up, on the tree's own outline.
// FIR_OUTLINES: how far each fir model's branches reach from its trunk, in ten bands of its height, bottom to top
// (metres at the model's own height; the 85th percentile of its vertices, measured from the game's models with
// scratchpad firprofile.py, 2026-12-15). The string runs just inside that. A cone from a third of the way up left
// the lower branches dark (the user, in game, 2026-12-15); a model with no outline here gets a cone on its crown width.
export const FIR_OUTLINES = {
  tree_douglasfir_small_a: [12.8, [1.62, 1.52, 2.32, 1.87, 1.75, 1.66, 1.41, 1.14, 0.8, 0.85]],
  tree_douglasfir_small_b: [11.0, [2.5, 1.99, 1.7, 1.52, 1.6, 1.38, 1.07, 0.86, 0.84, 0.65]],
  tree_douglasfir_large_a: [19.4, [2.87, 2.77, 3.08, 2.97, 2.88, 2.5, 2.14, 1.71, 0.99, 0.85]],
  tree_douglasfir_large_b: [21.1, [1.8, 3.0, 2.66, 2.37, 2.01, 1.75, 1.6, 1.17, 0.92, 0.69]],
  tree_douglasfir_large_c: [18.7, [0.43, 1.81, 2.1, 2.11, 2.67, 2.3, 2.53, 1.77, 1.24, 0.89]],
  tree_douglasfir_large_d: [21.4, [1.82, 1.81, 2.1, 2.31, 2.16, 3.34, 3.03, 2.33, 1.29, 0.91]],
};
const outlineOf = (type) => FIR_OUTLINES[String(type || '').replace(/^mapng_tree_/, '')] || null;
export const TREE_LIGHT_MAX_H_M = 24;      // taller trees are left dark (a string does not reach)
export const TREE_LIGHT_SHARE = 0.5;       // of the trees near a road
export const TREE_LIGHT_ROAD_M = 25;       // "near a road": this far from its edge
export const TREE_LIGHT_CAP = 3000;        // strings a level (a chunk)
const TREE_TURN_RISE_M = 1.3;
const TREE_STRIP_H_M = 0.26;
const TREE_PERIOD_M = 2.5;
const TREE_TURN_STEPS = 10;
const TREE_START = 0.14;                   // of the tree's height: the lowest branches
const TREE_INSIDE = 0.9;                   // of the outline: the string lies on the branch tips, not past them

/** Strips winding round one tree: base [x, y, z], its height and crown width (both scaled), a seed, its model. */
export function treeLightStrips(base, height, crown, seed = '', type = '') {
  const row = LIGHT_ROWS[LIGHT_ROW_NAMES[Math.floor(hash01(seed, 'row') * LIGHT_ROW_NAMES.length)]];
  const outline = outlineOf(type);
  const f0 = outline ? TREE_START : 0.35;
  const z0 = base[2] + Math.max(1.2, height * f0); const z1 = base[2] + height * 0.9;
  const turns = Math.max(2, Math.round((z1 - z0) / TREE_TURN_RISE_M));
  const steps = turns * TREE_TURN_STEPS;
  const r0 = Math.max(0.4, (crown / 2) * 0.5); const r1 = Math.max(0.12, r0 * 0.1);
  // (the outline at a share of the height: between its bands' middles, scaled with the tree)
  const reach = (f) => {
    const [h0, bands] = outline; const k = f * bands.length - 0.5;
    const i = Math.max(0, Math.min(bands.length - 1, Math.floor(k))); const j = Math.min(bands.length - 1, i + 1);
    const w = Math.max(0, Math.min(1, k - i));
    return Math.max(0.25, (bands[i] + (bands[j] - bands[i]) * w) * (height / h0) * TREE_INSIDE);
  };
  const a0 = hash01(seed, 'turn') * Math.PI * 2;
  const at = (i) => {
    const t = i / steps; const z = z0 + (z1 - z0) * t;
    const r = outline ? reach((z - base[2]) / height) : r0 + (r1 - r0) * t;
    const a = a0 + t * turns * Math.PI * 2;
    return [base[0] + Math.cos(a) * r, base[1] + Math.sin(a) * r, z];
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
  if (!winterIcyRoads(terrainData)) return null;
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

// --- Frozen still water ------------------------------------------------------------------------------------------
// Lakes, ponds, reservoirs and basins freeze over: a sheet of ice to drive on in place of their water. Rivers (as
// ribbons or as areas), lagoons and the sea stay open, as moving and salt water does; pools and fountains stay too.
export const LAKE_ICE_MATERIAL = 'mapng_lake_ice';
const OPEN_WATER_KINDS = new Set(['river', 'lagoon', 'salt_pool', 'wastewater']);
export const waterFreezes = (kind) => !OPEN_WATER_KINDS.has(String(kind || 'lake'));
const ICE_SHEET_CELL_M = 32;      // a quad no larger than this (collision on long thin triangles is poor)
const ICE_SHEET_TEXTURE_M = 9;
const ICE_SHEET_LIFT_M = 0.03;

/** Lake tiles ({ cx, cy, sx, sy, z }, the WaterBlocks' rectangles) as quads of ice at the water's level. */
export function iceSheetQuads(tiles = []) {
  const out = [];
  for (const t of tiles) {
    const nx = Math.max(1, Math.ceil(t.sx / ICE_SHEET_CELL_M)); const ny = Math.max(1, Math.ceil(t.sy / ICE_SHEET_CELL_M));
    const x0 = t.cx - t.sx / 2; const y0 = t.cy - t.sy / 2; const z = t.z + ICE_SHEET_LIFT_M;
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      const xa = x0 + (t.sx * i) / nx; const xb = x0 + (t.sx * (i + 1)) / nx;
      const ya = y0 + (t.sy * j) / ny; const yb = y0 + (t.sy * (j + 1)) / ny;
      const u = (x) => x / ICE_SHEET_TEXTURE_M;
      // (counter-clockwise seen from above: the face looks up)
      out.push({ pos: [xa, ya, z, xb, ya, z, xb, yb, z, xa, yb, z], uv: [u(xa), u(ya), u(xb), u(ya), u(xb), u(yb), u(xa), u(yb)] });
    }
  }
  return out;
}

// --- Snow on sidewalks and squares -------------------------------------------------------------------------------
// The raised sidewalks, corner fills and the squares' paving are models with materials of their own: with the extra
// on, those materials are written as trodden snow (the curbs stay concrete), names kept, so no model changes.
const SNOW_GROUND = '/assets/materials/tileable/snow/t_snow_ground/t_snow_ground';
/** defs with the materials named in `names` given the snow ground's look and packed snow's grip. */
export function snowOverSurfaceDefs(defs, names) {
  const out = { ...defs }; let n = 0;
  for (const name of names) {
    if (!out[name]) continue;
    out[name] = {
      ...out[name], groundType: 'SNOW_PACKED',
      Stages: [{ baseColorMap: `${SNOW_GROUND}_b.color.png`, normalMap: `${SNOW_GROUND}_nm.normal.png`, roughnessMap: `${SNOW_GROUND}_r.data.png`, ambientOcclusionMap: `${SNOW_GROUND}_ao.data.png`, baseColorFactor: [0.93, 0.95, 0.98, 1] }, {}, {}, {}],
    };
    n++;
  }
  return Object.defineProperty(out, 'snowed', { value: n, enumerable: false });
}

// --- Falling snow ------------------------------------------------------------------------------------------------
// The game's own snow datablock (Snow_menu, art/datablocks: its flake texture) in a box that follows the camera.
// The figures: tried in game on St. Augustine, 2026-12-15 (at 0.12 m a flake was not seen; 70 m wide, too thin).
export function buildSnowfallObject() {
  return {
    class: 'Precipitation', name: 'winter_snowfall', dataBlock: 'Snow_menu', position: [0, 0, 0],
    numDrops: 5000, boxWidth: 40, boxHeight: 25, dropSize: 0.5, minSpeed: 0.1, maxSpeed: 0.2, minMass: 0.5, maxMass: 1.2,
    useTurbulence: true, maxTurbulence: 0.2, turbulenceSpeed: 0.3, followCam: true, doCollision: false, hitVehicles: false,
    useLighting: true, fadeDist: 14, fadeDistEnd: 20,
  };
}

// --- Christmas props ---------------------------------------------------------------------------------------------
// The game's old winter models (art/shapes/winter), for which 0.41 has no materials left (they draw orange): the
// level brings materials mapped onto the models' own names, over the textures that still ship beside them. The
// plain candy cane is left out: the game still has an empty material of its name, which a level's would fight.
const W = '/art/shapes/winter';
export const DECOR_SHAPES = {
  tree: `${W}/christmas_tree_decorated.dae`,      // 3.5 m
  present: [`${W}/present_1x1x1.dae`, `${W}/present_1x1x2.dae`, `${W}/present_1x2x1.dae`],
  cane: `${W}/candycane_b.dae`,                   // 3.5 m
  snowman: `${W}/snowman.dae`,
  santa: `${W}/Santa_claus.DAE`,
};
// (the tree is cut out by the alpha of its own colour map: with christmas_tree_alpha_a.dds as the opacity map the whole
// tree was cut away, in game 2026-12-15. So the cut reads the opacity map's alpha channel.)
export function getWinterDecorMaterialDefs() {
  const mat = (name, mapTo, stage, extra = {}) => [name, { name, mapTo, class: 'Material', Stages: [{ roughnessFactor: 0.7, ...stage }, {}, {}, {}], version: 1.5, ...extra }];
  return Object.fromEntries([
    mat('mapng_xmas_tree', 'christmas_tree_alpha_alt', { baseColorMap: `${W}/christmas_tree_alpha_d.dds`, normalMap: `${W}/christmas_tree_alpha_n.dds`, opacityMap: `${W}/christmas_tree_alpha_d.dds` },
      { alphaTest: true, alphaRef: 90, doubleSided: true, translucent: true, translucentBlendOp: 'None' }),
    mat('mapng_xmas_tree_trunk', 'christmas_tree_trunk', { baseColorMap: `${W}/christmas_tree_trunk_d.dds`, normalMap: `${W}/christmas_tree_trunk_n.dds` }),
    mat('mapng_xmas_present_1', 'present_1', { baseColorMap: `${W}/present1_d.dds`, normalMap: `${W}/present1_n.dds`, roughnessFactor: 0.45 }),
    mat('mapng_xmas_present_2', 'present_2', { baseColorMap: `${W}/present2_d.dds`, normalMap: `${W}/present2_n.dds`, roughnessFactor: 0.45 }),
    mat('mapng_xmas_present_3', 'present_3', { baseColorMap: `${W}/present3_d.dds`, normalMap: `${W}/present3_n.dds`, roughnessFactor: 0.45 }),
    mat('mapng_xmas_candycane', 'candycane_b', { baseColorMap: `${W}/candycane_b_d.dds`, normalMap: `${W}/candycane_n.dds`, roughnessFactor: 0.35 }),
    mat('mapng_xmas_snowman', 'snowman', { baseColorMap: '/assets/materials/baked_props/m_snowman/snowman_d.dds', normalMap: '/assets/materials/baked_props/m_snowman/snowman_n.dds' }),
    mat('mapng_xmas_santa', 'santa_claus', { baseColorMap: `${W}/Santa_Claus_d.dds`, normalMap: `${W}/Santa_Claus_n.dds` }),
  ]);
}

export const DECOR_TREE_CAP = 60;
export const DECOR_SNOWMAN_CAP = 250;
const SNOWMAN_AREA_M2 = 2000;       // one snowman a park's 2,000 m2, five at most
const TREE_AREA_TAGS = (t) => (t.place === 'square' || t.amenity === 'marketplace' || (t.highway === 'pedestrian' && t.area !== 'no') ? 'square'
  : ['park', 'garden', 'common'].includes(t.leisure) || t.landuse === 'village_green' ? 'park' : null);
const SNOWMAN_AREA_TAGS = (t) => ['park', 'garden', 'common', 'playground', 'pitch'].includes(t.leisure) || t.landuse === 'village_green' || t.landuse === 'recreation_ground'
  || ['school', 'kindergarten'].includes(t.amenity);
const inRing = (x, y, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; } return c; };
const ringArea = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return Math.abs(a) / 2; };
const boxOf = (r) => { let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity; for (const [x, y] of r) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return [x0, y0, x1, y1]; };

/**
 * Where the Christmas props go, by what is mapped: a decorated tree with presents and candy canes round it in the
 * middle of each square, market place, pedestrian area and park; snowmen in parks, gardens, playgrounds and school
 * grounds; one Santa by the first square's tree. Never in a building, in water or within 3 m of a road.
 *   features: OSM features ({ tags, geometry: [{ lat, lng }] }); toWorld(lat, lng) -> [x, y]; groundAt(x, y) -> z;
 *   nearRoad(x, y, m) -> true within m of a road's edge; half: half the map's side (m); avoid: [[x, y]] of lamps,
 *   signs and benches a tree keeps 2.5 m from (a lamp post stood through the first square's tree).
 * Returns { items: [{ kind, shape, pos, yaw, scale }], stats }.
 */
export function planWinterDecor({ features = [], toWorld, groundAt, nearRoad = null, half = Infinity, avoid = [] }) {
  const closed = (f) => f?.geometry?.length >= 4 && f.geometry[0].lat === f.geometry[f.geometry.length - 1].lat && f.geometry[0].lng === f.geometry[f.geometry.length - 1].lng;
  const ringOf = (f) => f.geometry.map((p) => { const w = toWorld(p.lat, p.lng); return [w[0], w[1]]; });
  const solid = [];   // buildings and water: [ring, box]
  const areas = [];
  for (const f of features) {
    const t = f?.tags || {};
    if (!closed(f)) continue;
    const isBuilding = f.type === 'building' || (t.building && t.building !== 'no');
    const isWater = f.type === 'water' || t.natural === 'water' || t.leisure === 'swimming_pool';
    const tree = !isBuilding && !isWater ? TREE_AREA_TAGS(t) : null; const snowman = !isBuilding && !isWater && SNOWMAN_AREA_TAGS(t);
    if (!isBuilding && !isWater && !tree && !snowman) continue;
    const ring = ringOf(f); const box = boxOf(ring);
    if (isBuilding || isWater) solid.push([ring, box]);
    else areas.push({ ring, box, area: ringArea(ring), tree, snowman, id: String(f.id ?? `${ring[0][0].toFixed(1)},${ring[0][1].toFixed(1)}`) });
  }
  const edge = half - 6;
  const free = (x, y, clear) => Math.abs(x) < edge && Math.abs(y) < edge && !(nearRoad && nearRoad(x, y, clear))
    && !avoid.some(([px, py]) => Math.abs(px - x) < clear + 1 && Math.abs(py - y) < clear + 1)
    && !solid.some(([r, b]) => x >= b[0] - clear && x <= b[2] + clear && y >= b[1] - clear && y <= b[3] + clear && (inRing(x, y, r) || r.some(([px, py]) => Math.hypot(px - x, py - y) < clear)));
  // a free point inside an area: its middle first, then seeded tries
  const spot = (a, seed, clear, tries = 14, middleFirst = true) => {
    const cx = (a.box[0] + a.box[2]) / 2; const cy = (a.box[1] + a.box[3]) / 2;
    for (let k = 0; k < tries; k++) {
      const x = k === 0 && middleFirst ? cx : a.box[0] + hash01(seed, 'x', k) * (a.box[2] - a.box[0]);
      const y = k === 0 && middleFirst ? cy : a.box[1] + hash01(seed, 'y', k) * (a.box[3] - a.box[1]);
      if (inRing(x, y, a.ring) && free(x, y, clear)) return [x, y];
    }
    return null;
  };
  const items = []; const stats = { areas: areas.length, trees: 0, presents: 0, canes: 0, snowmen: 0, santa: 0, noRoom: 0, capped: 0 };
  const put = (kind, shape, x, y, yaw, scale) => { const z = groundAt(x, y); if (!Number.isFinite(z)) return false; items.push({ kind, shape, pos: [x, y, z], yaw, scale }); stats[kind === 'tree' ? 'trees' : kind === 'present' ? 'presents' : kind === 'cane' ? 'canes' : kind === 'snowman' ? 'snowmen' : 'santa']++; return true; };
  // (squares before parks, the larger first: the cap leaves out the smallest gardens)
  const treeAreas = areas.filter((a) => a.tree && a.area >= (a.tree === 'square' ? 150 : 400)).sort((a, b) => (a.tree === b.tree ? b.area - a.area : a.tree === 'square' ? -1 : 1));
  for (const a of treeAreas) {
    if (stats.trees >= DECOR_TREE_CAP) { stats.capped++; continue; }
    const at = spot(a, `tree:${a.id}`, 2.5);
    if (!at) { stats.noRoom++; continue; }
    const s = a.tree === 'square' ? 2 : 1.5;      // 7 m on a square, 5 m in a park
    if (!put('tree', DECOR_SHAPES.tree, at[0], at[1], hash01(a.id, 'yaw') * 360, s)) continue;
    a.treeAt = at;
    const presents = 4 + Math.floor(hash01(a.id, 'n') * 3);
    for (let k = 0; k < presents; k++) {
      const ang = ((k + hash01(a.id, 'pa', k) * 0.6) / presents) * Math.PI * 2; const r = s * (0.95 + hash01(a.id, 'pr', k) * 0.5);
      const x = at[0] + Math.cos(ang) * r; const y = at[1] + Math.sin(ang) * r;
      if (free(x, y, 0.5)) put('present', DECOR_SHAPES.present[Math.floor(hash01(a.id, 'pk', k) * 3)], x, y, hash01(a.id, 'py', k) * 360, 0.45 + hash01(a.id, 'ps', k) * 0.3);
    }
    if (a.tree === 'square') {
      for (let k = 0; k < 4; k++) {
        const ang = (k / 4) * Math.PI * 2 + Math.PI / 4; const x = at[0] + Math.cos(ang) * s * 1.9; const y = at[1] + Math.sin(ang) * s * 1.9;
        if (free(x, y, 0.5)) put('cane', DECOR_SHAPES.cane, x, y, (ang * 180) / Math.PI + 90, 0.45);
      }
      if (!stats.santa) { const x = at[0] + s * 1.5; const y = at[1] - s * 1.5; if (free(x, y, 0.5)) put('santa', DECOR_SHAPES.santa, x, y, 180, 1); }
    }
  }
  for (const a of areas) {
    if (!a.snowman || a.area < 120) continue;
    const n = Math.max(1, Math.min(5, Math.round(a.area / SNOWMAN_AREA_M2)));
    for (let k = 0; k < n; k++) {
      if (stats.snowmen >= DECOR_SNOWMAN_CAP) { stats.capped++; break; }
      const at = spot(a, `snowman:${a.id}:${k}`, 1.5, 10, false);
      // (not in the tree's presents)
      if (!at || (a.treeAt && Math.hypot(at[0] - a.treeAt[0], at[1] - a.treeAt[1]) < 6)) { if (!at) stats.noRoom++; continue; }
      put('snowman', DECOR_SHAPES.snowman, at[0], at[1], hash01(a.id, 'sy', k) * 360, 0.9 + hash01(a.id, 'ss', k) * 0.4);
    }
  }
  return { items, stats };
}
