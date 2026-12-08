// River surfaces across the seams of a level exported in chunks (services/chunkedExport.js). A river's surface is
// planned along its whole line and never rises downstream (services/beamngWater.js planRivers), so what a chunk
// plans depends on the ground upstream of it, which it does not hold: each chunk judged its own, and the same river
// stood at two heights either side of a seam (Chicago's South Branch: 4.39 m north of y 0, 3.14 m south of it). Every
// finished chunk hands on the surfaces it planned (finalRivers: [x, y, absolute surface, kind, chain, index along it],
// its own metres); the chunks after it take them where they meet, as they take the roads' heights
// (services/chunkSeamRoads.js).

import { frameUV, isTurned } from './mapFrame.js';

const CELL_M = 32;
export const SEAM_RIVER_REACH_M = 15;   // the same river planned in two chunks: its two lines lie within this of each other

/**
 * The finished neighbours' river surfaces for one chunk. neighbours: [{ key, rivers, dx, dy, owns(x, y) }] (rivers:
 * finalRivers, [x, y, absolute surface, kind, chain, index along the chain]; dx, dy: the neighbour's centre from this
 * chunk's, metres; owns: whether a point in this chunk's metres lies in the neighbour's core). Returns null or
 * lookup(x, y, kind) -> the absolute surface read between the neighbour's two nodes of that kind nearest the point,
 * or NaN where no neighbour planned a river there. Matched by place, not by node: a chunk holds only the map data
 * that touches its window, so the same river is cut into different lines, with different nodes, in each chunk. A
 * point in a neighbour's core takes that neighbour's line, else the nearest.
 */
export function seamRiverLookup(neighbours) {
  const grid = new Map(); let n = 0;
  const cell = (cx, cy) => `${cx},${cy}`;
  for (const nb of neighbours) {
    const list = nb.rivers || [];
    for (let k = 0; k + 1 < list.length; k++) {
      const a = list[k]; const b = list[k + 1];
      // (two nodes one after the other on one chain)
      if (a[3] !== b[3] || a[4] !== b[4] || b[5] !== a[5] + 1) continue;
      const ax = a[0] + nb.dx; const ay = a[1] + nb.dy; const bx = b[0] + nb.dx; const by = b[1] + nb.dy;
      const seg = { ax, ay, bx, by, az: a[2], bz: b[2], kind: a[3], owned: nb.owns ? nb.owns((ax + bx) / 2, (ay + by) / 2) : false };
      for (let cx = Math.floor((Math.min(ax, bx) - SEAM_RIVER_REACH_M) / CELL_M); cx <= Math.floor((Math.max(ax, bx) + SEAM_RIVER_REACH_M) / CELL_M); cx++) {
        for (let cy = Math.floor((Math.min(ay, by) - SEAM_RIVER_REACH_M) / CELL_M); cy <= Math.floor((Math.max(ay, by) + SEAM_RIVER_REACH_M) / CELL_M); cy++) {
          let l = grid.get(cell(cx, cy)); if (!l) { l = []; grid.set(cell(cx, cy), l); }
          l.push(seg);
        }
      }
      n++;
    }
  }
  if (!n) return null;
  const lookup = (x, y, kind) => {
    let best = Infinity; let z = NaN; let owned = false;
    for (const s of grid.get(cell(Math.floor(x / CELL_M), Math.floor(y / CELL_M))) || []) {
      if (s.kind !== kind || (owned && !s.owned)) continue;
      const ux = s.bx - s.ax; const uy = s.by - s.ay; const L2 = ux * ux + uy * uy;
      const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - s.ax) * ux + (y - s.ay) * uy) / L2)) : 0;
      const d = (s.ax + ux * t - x) ** 2 + (s.ay + uy * t - y) ** 2;
      if (d > SEAM_RIVER_REACH_M ** 2 || (owned === s.owned && d >= best)) continue;
      best = d; z = s.az + (s.bz - s.az) * t; owned = s.owned;
    }
    return z;
  };
  lookup.segments = n;
  return lookup;
}

/**
 * What planRivers needs in a chunk. windowM: the chunk's window's side; levelSizeM: the level's; levelCentreXY: the
 * level's centre in the chunk's metres; seamRivers: seamRiverLookup's; chunkMin: the height the chunk's z = 0 stands
 * for. known(x, y): the chunk holds the ground one grid would read there (a point outside the level, which the map
 * data cut to the level leaves none of, is read at the level's edge and counts where that lies in the window).
 */
export function chunkRiverRules({ windowM, levelSizeM, levelCentreXY, seamRivers = null, chunkMin = 0 }) {
  const h = windowM / 2; const L = levelSizeM / 2; const [cx, cy] = levelCentreXY;
  return {
    known: (x, y) => {
      const X = Math.min(cx + L, Math.max(cx - L, x)); const Y = Math.min(cy + L, Math.max(cy - L, y));
      return Math.abs(X) <= h && Math.abs(Y) <= h;
    },
    pinOf: seamRivers ? (x, y, kind) => seamRivers(x, y, kind) - chunkMin : null,
  };
}

/**
 * A chunk's world metres for a place, also outside its window (services/terrainLookup.js geoToWorldPoint clamps to
 * the terrain's bounds: right for one grid, whose map data is cut to the map; a chunk holds the whole level's map
 * data, and a river's points beyond its window all landed on the window's edge). [x, y] only.
 */
export function freeProjection(terrainData, squareSize) {
  const { bounds, width } = terrainData; const ws = width * squareSize;
  return (lat, lng) => {
    const uv = isTurned(bounds) ? frameUV(bounds, lat, lng) : null;
    const u = uv ? uv.u : (lng - bounds.west) / (bounds.east - bounds.west);
    const v = uv ? uv.v : (bounds.north - lat) / (bounds.north - bounds.south);
    return [(u - 0.5) * ws, (0.5 - v) * ws];
  };
}
