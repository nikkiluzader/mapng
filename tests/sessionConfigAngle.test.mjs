// A turned square's angle travels in a share code (services/sessionConfig.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSessionConfig, sanitizeSessionConfig, sanitizeAngle } from '../services/sessionConfig.js';

const store = (o) => ({ getItem: (k) => (k in o ? o[k] : null), setItem() {}, removeItem() {}, key: () => null, length: 0 });

test('one square turned 37 degrees: the code carries areaAngle', () => {
  const c = buildSessionConfig({ center: { lat: 29.18, lng: -81.07 }, resolution: 1024 }, store({ mapng_area_angle: '37' }));
  assert.equal(c.areaAngle, 37);
  assert.equal(sanitizeSessionConfig(c).areaAngle, 37);
});

test('north-up, or tiles / a road: no areaAngle', () => {
  assert.equal(buildSessionConfig({ center: { lat: 1, lng: 1 }, resolution: 512 }, store({})).areaAngle, undefined);
  const tiles = { mode: 'tiles', tiles: { list: [{ dx: 0, dy: 0 }, { dx: 1, dy: 0 }] } };
  assert.equal(buildSessionConfig({ center: { lat: 1, lng: 1 }, resolution: 512 }, store({ mapng_area_angle: '37' }), { area: tiles }).areaAngle, undefined);
});

test('a pasted code: junk angles dropped', () => {
  assert.equal(sanitizeAngle('abc'), 0); assert.equal(sanitizeAngle(999), 0); assert.equal(sanitizeAngle(-30.4), -30);
  assert.equal(sanitizeSessionConfig({ areaAngle: 1e9 }).areaAngle, undefined);
});
