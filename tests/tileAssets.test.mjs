// Asset files per tile for a map generated in chunks (services/tileAssets.js): the tiles on the full-resolution grid
// and what Generate is asked for to make one. The case: five 5 km tiles far apart (a 21 x 49 km box), which came out
// as one picture at 13 m/px.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fullTileParts, tileRequest } from '../services/tileAssets.js';
import { layoutGrid, tilesFrame } from '../services/tileLayout.js';
import { needsChunks, OVERVIEW_MAX_SIDE } from '../services/chunkedGenerate.js';

const R = 5461; const mpp = 1;
// (tile offsets in tiles, x east, y north: islands spread over a tall box)
const list = [{ dx: 0, dy: 0 }, { dx: 2.2, dy: -4.1 }, { dx: 2.9, dy: -4.6 }, { dx: 0.9, dy: -8.0 }, { dx: 1.6, dy: -7.3 }];
const anchor = { lat: 44.2, lng: 10.1 };
const px = list.map((t) => ({ dx: Math.round(t.dx * R), dy: Math.round(t.dy * R) }));
const g = layoutGrid(px, R);
const frame = tilesFrame(anchor, px, R, mpp, 0);
const overviewFactor = Math.ceil(Math.max(g.width, g.height) / OVERVIEW_MAX_SIDE);
const td = {
  width: Math.ceil(g.width / overviewFactor), height: Math.ceil(g.height / overviewFactor),
  tiles: { list, tilePx: R, anchor, anchorAt: 0, together: false, snap: true },
  chunked: { center: frame.center, W: g.width, H: g.height, mpp, overviewFactor, generationOptions: { raw: false, tiles: { list, tilePx: R }, generateOSMTextureAsset: true } },
};

test('the case is a chunked map with a coarse overview', () => {
  assert.ok(needsChunks(g.width, g.height));
  assert.ok(overviewFactor >= 10, `overview at ${overviewFactor} m/px`);
});

test('a chunked map of several tiles has its tiles on the full-resolution grid', () => {
  const parts = fullTileParts(td);
  assert.equal(parts.length, 5);
  parts.forEach((p, i) => {
    assert.equal(p.n, i + 1); assert.equal(p.size, R); assert.equal(p.full, true);
    assert.deepEqual([p.x, p.y], [g.rects[i][0], g.rects[i][1]]);
    assert.ok(p.x >= 0 && p.y >= 0 && p.x + R <= g.width && p.y + R <= g.height);
  });
});

test('no full-resolution tiles for a map that is not chunked, has one tile, or another grid', () => {
  assert.deepEqual(fullTileParts({ ...td, chunked: undefined }), []);
  assert.deepEqual(fullTileParts({ ...td, tiles: undefined }), []);
  assert.deepEqual(fullTileParts({ ...td, tiles: { ...td.tiles, list: [list[0]] } }), []);
  assert.deepEqual(fullTileParts({ ...td, chunked: { ...td.chunked, W: g.width + 1 } }), []);
  assert.deepEqual(fullTileParts(null), []);
});

test('a tile is asked for where it is drawn on the map, at the full metres per pixel', () => {
  const parts = fullTileParts(td);
  parts.forEach((p, i) => {
    const rq = tileRequest(td.chunked, p);
    assert.equal(rq.size, R);
    assert.equal(rq.options.processingMetersPerPixel, mpp);
    assert.equal(rq.options.assetTile, true);
    assert.equal(rq.options.tiles, undefined);
    assert.equal(rq.options.footprint, undefined);
    assert.equal(rq.options.generateOSMTextureAsset, true);
    assert.deepEqual(rq.options.targetBounds, rq.bounds);
    const box = frame.boxes[i];
    // (the tile's box on the map, to well under a hundredth of a pixel: 1e-9 degrees is about 0.1 mm)
    for (const k of ['north', 'south', 'east', 'west']) assert.ok(Math.abs(rq.bounds[k] - box[k]) < 1e-9, `tile ${i + 1} ${k}: ${rq.bounds[k]} vs ${box[k]}`);
    assert.ok(Math.abs(rq.center.lat - frame.centers[i].lat) < 1e-9 && Math.abs(rq.center.lng - frame.centers[i].lng) < 1e-9);
  });
});

test('the map\'s own options are left as they were', () => {
  tileRequest(td.chunked, fullTileParts(td)[1]);
  assert.ok(td.chunked.generationOptions.tiles);
  assert.equal(td.chunked.generationOptions.assetTile, undefined);
});
