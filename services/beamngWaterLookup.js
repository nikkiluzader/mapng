// Where the water is, for the structure solver: rivers, lakes, the coast and shipping channels as a lookup
// of what a bridge is over.
// Moved out of exportBeamNGLevel.js unchanged.
import { geoToWorldPoint } from './terrainLookup.js';
import { fastHypot } from './fastMath.js';

// Half widths (m) for linear waterways when deciding what a bridge is over.
export const WATERWAY_HALF_M = { river: 10, canal: 6, stream: 2, drain: 1, ditch: 1 };

// small waterways: wetAt gives MINOR_WET over them (water, but no clearance
// lift: a short bridge over a mountain stream is on its road's grade line)
const MINOR_WATERWAYS = new Set(['stream', 'drain', 'ditch']);

const MINOR_WET = 0.5;

// Within this far of an OSM coastline its side decides land or sea (OSM draws
// coastlines with the land on the left): river mouths and bays near the sea
// are often mapped as sea, with no water polygon (the St. Johns at Dames Point).
const COAST_REACH_M = 2000;

const COAST_CELL_M = 256;

// Water within this far of a ship-channel line (waterway tagged ship /
// deep_draft) is a ship channel.
const SHIP_CHANNEL_REACH_M = 150;

/**
 * wetAt(x, y): 0 on land, 0.5 over a stream / drain / ditch only, 1 over OSM water (areas, rivers by a
 * typical width, the sea by its coastline), 2 over a ship channel.
 */
const WATER_AREA_NATURAL = new Set(['strait', 'bay']);

export const ROAD_LAYER_MARGIN_M = 0.3;   // asphalt painted this far past a road's drawn edge

export const LAKE_KEEP_M = 4;             // no lake bed this far past a ground road's edge (sidewalk + quay)

export function buildWaterLookup(terrainData, squareSize) {
  const CELL = 64;
  const cells = new Map();
  const add = (box, item) => {
    for (let cx = Math.floor(box[0] / CELL); cx <= Math.floor(box[2] / CELL); cx++) {
      for (let cy = Math.floor(box[1] / CELL); cy <= Math.floor(box[3] / CELL); cy++) {
        const k = `${cx},${cy}`;
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(item);
      }
    }
  };
  for (const f of terrainData.osmFeatures || []) {
    // (a strait or bay is water too, though parsed as land cover: a river
    // mouth mapped as one, its banks off the map, had no water under its bridge)
    const openWater = WATER_AREA_NATURAL.has(f.tags?.natural);
    if ((f.type !== 'water' && !openWater) || !Array.isArray(f.geometry) || f.geometry.length < 2) continue;
    const xy = f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0));
    const waterway = openWater ? undefined : f.tags?.waterway;
    const half = WATERWAY_HALF_M[waterway];
    const closed = xy.length > 3 && fastHypot(xy[0][0] - xy[xy.length - 1][0], xy[0][1] - xy[xy.length - 1][1]) < 0.5;
    const pad = half ?? 0;
    const box = [
      Math.min(...xy.map((p) => p[0])) - pad, Math.min(...xy.map((p) => p[1])) - pad,
      Math.max(...xy.map((p) => p[0])) + pad, Math.max(...xy.map((p) => p[1])) + pad,
    ];
    const ship = f.tags?.deep_draft === 'yes' || f.tags?.ship === 'yes';
    // Polygons assembled from relations need not repeat their first point:
    // anything but an open waterway line is an area.
    // (a stream, drain or ditch: minor water, a bridge stays on its road's line over it)
    if (half != null && !closed) add(box, { line: xy, half, ship, minor: MINOR_WATERWAYS.has(waterway) });
    else if (xy.length >= 3) add(box, { ring: xy, ship, holes: (f.holes || []).map((h) => h.map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0))) });
  }
  // ship-channel lines, coastline segments and mapped land (islands in the
  // sea: a wood or a marsh with no coastline of its own), each in their grid
  const shipLines = [];
  const coast = new Map();
  const landCells = new Map();
  const LAND_NATURAL = new Set(['wood', 'scrub', 'grassland', 'heath', 'wetland', 'sand', 'beach', 'bare_rock', 'scree']);
  for (const f of terrainData.osmFeatures || []) {
    const t = f.tags || {};
    const isLand = (f.type === 'building' || (f.type === 'landuse' && (t.landuse || t.leisure || LAND_NATURAL.has(t.natural))))
      && !t.water && t.natural !== 'water';
    if (!isLand || !Array.isArray(f.geometry) || f.geometry.length < 3) continue;
    const ring = f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0));
    const xs = ring.map((p) => p[0]); const ys = ring.map((p) => p[1]);
    for (let cx = Math.floor(Math.min(...xs) / COAST_CELL_M); cx <= Math.floor(Math.max(...xs) / COAST_CELL_M); cx++) {
      for (let cy = Math.floor(Math.min(...ys) / COAST_CELL_M); cy <= Math.floor(Math.max(...ys) / COAST_CELL_M); cy++) {
        const k = `${cx},${cy}`;
        if (!landCells.has(k)) landCells.set(k, []);
        landCells.get(k).push(ring);
      }
    }
  }
  for (const f of terrainData.osmFeatures || []) {
    if (!Array.isArray(f.geometry) || f.geometry.length < 2) continue;
    const isShip = f.type === 'water' && f.tags?.waterway && (f.tags.deep_draft === 'yes' || f.tags.ship === 'yes');
    if (!isShip && f.type !== 'coastline') continue;
    const xy = f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0));
    if (isShip) { shipLines.push(xy); continue; }
    for (let i = 0; i + 1 < xy.length; i++) {
      const [ax, ay] = xy[i]; const [bx, by] = xy[i + 1];
      for (let cx = Math.floor(Math.min(ax, bx) / COAST_CELL_M); cx <= Math.floor(Math.max(ax, bx) / COAST_CELL_M); cx++) {
        for (let cy = Math.floor(Math.min(ay, by) / COAST_CELL_M); cy <= Math.floor(Math.max(ay, by) / COAST_CELL_M); cy++) {
          const k = `${cx},${cy}`;
          if (!coast.has(k)) coast.set(k, []);
          coast.get(k).push([ax, ay, bx, by]);
        }
      }
    }
  }
  const nearest = (x, y, segs) => {
    let best = null; let bestD = Infinity;
    for (const [ax, ay, bx, by] of segs) {
      const vx = bx - ax; const vy = by - ay;
      const L2 = vx * vx + vy * vy || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / L2));
      const d = fastHypot(ax + vx * t - x, ay + vy * t - y);
      if (d < bestD) { bestD = d; best = [ax, ay, bx, by]; }
    }
    return { seg: best, d: bestD };
  };
  const seaAt = (x, y) => {
    if (!coast.size) return false;
    const reach = Math.ceil(COAST_REACH_M / COAST_CELL_M);
    const cx = Math.floor(x / COAST_CELL_M); const cy = Math.floor(y / COAST_CELL_M);
    // the nearest coastline segment, searching outward ring by ring
    for (let r = 0; r <= reach; r++) {
      const segs = [];
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) segs.push(...(coast.get(`${cx + dx},${cy + dy}`) || []));
      }
      if (!segs.length) continue;
      const { seg, d } = nearest(x, y, segs);
      if (d > (r + 1) * COAST_CELL_M && r < reach) continue;   // something nearer may sit one ring out
      if (d > COAST_REACH_M) return false;
      const [ax, ay, bx, by] = seg;
      return (bx - ax) * (y - ay) - (by - ay) * (x - ax) < 0;   // right of the coastline: the sea
    }
    return false;
  };
  const nearShipChannel = (x, y) => shipLines.some((line) => {
    for (let i = 0; i + 1 < line.length; i++) {
      const vx = line[i + 1][0] - line[i][0]; const vy = line[i + 1][1] - line[i][1];
      const L2 = vx * vx + vy * vy || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - line[i][0]) * vx + (y - line[i][1]) * vy) / L2));
      if (fastHypot(line[i][0] + vx * t - x, line[i][1] + vy * t - y) < SHIP_CHANNEL_REACH_M) return true;
    }
    return false;
  });
  const inRing = (x, y, ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  return (x, y) => {
    let wet = 0;
    for (const item of cells.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) || []) {
      if (item.ring) {
        if (inRing(x, y, item.ring) && !item.holes.some((h) => inRing(x, y, h))) wet = Math.max(wet, item.ship ? 2 : 1);
        continue;
      }
      const q = item.line;
      for (let i = 0; i + 1 < q.length; i++) {
        const vx = q[i + 1][0] - q[i][0]; const vy = q[i + 1][1] - q[i][1];
        const L2 = vx * vx + vy * vy || 1e-9;
        const t = Math.max(0, Math.min(1, ((x - q[i][0]) * vx + (y - q[i][1]) * vy) / L2));
        if (fastHypot(q[i][0] + vx * t - x, q[i][1] + vy * t - y) < item.half) { wet = Math.max(wet, item.ship ? 2 : item.minor ? MINOR_WET : 1); break; }
      }
    }
    if (wet === 0 && seaAt(x, y)
      && !(landCells.get(`${Math.floor(x / COAST_CELL_M)},${Math.floor(y / COAST_CELL_M)}`) || []).some((r) => inRing(x, y, r))) wet = 1;
    if (wet === 1 && nearShipChannel(x, y)) wet = 2;
    return wet;
  };
}
