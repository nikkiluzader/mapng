// services/spawnPoints.js pointsArea / pointInArea: the area points are exported from (glitter_shitter, Discord
// 2026-11-28: every point in road mode said "outside the map" though on the road)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pointsArea, pointInArea, pointInBounds } from '../services/spawnPoints.js';
import { frameBounds, frameLatLngAt } from '../services/mapFrame.js';

const C = { lat: 29.18, lng: -81.07 };
const ky = 111320; const kx = ky * Math.cos((C.lat * Math.PI) / 180);
const at = (x, y) => ({ lat: C.lat + y / ky, lng: C.lng + x / kx });

test('road mode: inside within the road width of the chosen stretch, outside past it', () => {
  // a 2 km road east-west, the stretch its middle 1 km, 150 m either side
  const road = { pts: [at(-1000, 0), at(1000, 0)], startM: 500, endM: 1500 };
  const area = pointsArea({ mode: 'road', road, roadHalfWidthM: 150 });
  assert.ok(area?.road, 'a road area');
  assert.equal(pointInArea(at(0, 0), area), true, 'on the road');
  assert.equal(pointInArea(at(200, 140), area), true, 'beside it, inside the width');
  assert.equal(pointInArea(at(0, 170), area), false, 'past the width');
  assert.equal(pointInArea(at(-800, 0), area), false, 'on the road but before the chosen stretch');
});

test('a turned tile: its corners of the box round it are outside', () => {
  const area = pointsArea({ mode: 'tiles', center: C, sizeM: 1000, angle: 45 });
  const b = area.bounds;
  assert.equal(pointInArea(frameLatLngAt(b, 0.5, 0.5), area), true);
  assert.equal(pointInArea(frameLatLngAt(b, 0.02, 0.98), area), true, 'just inside a turned corner');
  assert.equal(pointInArea({ lat: b.north - 1e-6, lng: b.west + 1e-6 }, area), false, "the box's corner, off the turned square");
});

test('north-up: the plain box test, unchanged', () => {
  const b = frameBounds(C, 1000, 1000);
  assert.equal(pointInBounds(at(400, -400), b), true);
  assert.equal(pointInBounds(at(600, 0), b), false);
  assert.equal(pointInArea(at(400, -400), pointsArea({ mode: 'tiles', center: C, sizeM: 1000 })), true);
});

test('no road picked, or no size: no area', () => {
  assert.equal(pointsArea({ mode: 'road', road: null }), null);
  assert.equal(pointsArea({ mode: 'tiles', center: C, sizeM: 0 }), null);
});
