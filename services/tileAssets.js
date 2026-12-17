// Asset files per tile for a map that was generated in chunks (services/chunkedGenerate.js). Such a map's own grid is
// only a coarse overview (at most OVERVIEW_MAX_SIDE px a side: five 5 km tiles spread over 21 x 49 km came out as one
// picture at 13 m/px instead of five at 1 m/px). A tile is a square on the level's lattice, so it is generated on its
// own, at the map's full resolution, from the data Generate downloaded: the same frame and squares as the chunks.
import { levelLattice } from './chunkLayout.js';
import { layoutGrid, tilesFromTerrain } from './tileLayout.js';

/**
 * The tiles of a chunked map on its full-resolution grid: [{ n, x, y, size, full: true }] (x, y the tile's top-left in
 * the level's pixels, rows from the north), or [] when the map is not chunked, has one tile, or its tiles do not make
 * the grid it was generated on.
 */
export function fullTileParts(td) {
  const ch = td?.chunked; const tl = tilesFromTerrain(td);
  if (!ch || !tl) return [];
  const R = tl.tilePx;
  const g = layoutGrid(tl.list.map((p) => ({ dx: Math.round(p.dx * R), dy: Math.round(p.dy * R) })), R);
  if (g.width !== Number(ch.W) || g.height !== Number(ch.H)) return [];
  return g.rects.map(([x, y], i) => ({ n: i + 1, x, y, size: R, full: true }));
}

/**
 * What to ask Generate for to make one tile of a chunked map: { center, size, bounds, options } (fetchTerrainData's
 * center, resolution and generationOptions). The options are the map's own (chunked.generationOptions) at its full
 * metres per pixel, without the tile list (the result is one square) and marked assetTile (the desktop app keeps the
 * map on screen and the level being modified as they are).
 */
export function tileRequest(chunked, part) {
  const { center, W, H, mpp, generationOptions } = chunked;
  const L = levelLattice(center, Number(mpp) || 1, W, H);
  const win = { x0: part.x, y0: part.y, size: part.size };
  const { tiles: _tiles, footprint: _footprint, chunked: _chunked, ...rest } = generationOptions || {};
  const bounds = L.chunkBounds(win);
  return { center: L.chunkCenter(win), size: part.size, bounds, options: { ...rest, processingMetersPerPixel: Number(mpp) || 1, targetBounds: bounds, assetTile: true } };
}
