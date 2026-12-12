import test from 'node:test';
import assert from 'node:assert/strict';
import { levelGroundUnderPaths, PATH_MAX_CHANGE_M } from '../services/pathGround.js';

// a 128 m square at 1 m a point; point (c, r) at (c - 64, 63 - r)
const W = 128;
const gridOf = (heightAt, minHeight = 100) => {
  const heightMap = new Float32Array(W * W);
  for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) heightMap[r * W + c] = heightAt(c - 64, 63 - r) + minHeight;
  return { heightMap, width: W, height: W, worldSize: W, minHeight };
};
const apply = (grid, e) => { const hm = grid.heightMap.slice(); for (let k = 0; k < e.idx.length; k++) hm[e.idx[k]] = e.z[k]; return hm; };
const at = (hm, x, y, minHeight = 100) => hm[(63 - y) * W + (x + 64)] - minHeight;

test('a path along a hillside: level across, the hill\'s own height on its line, eased back beside it', () => {
  // the ground climbs 0.3 m a metre northwards; the path runs east-west along y = 0, 2 m wide
  const grid = gridOf((x, y) => 20 + 0.3 * y);
  const e = levelGroundUnderPaths([{ nodes: [[-40, 0], [40, 0]], half: 1 }], grid);
  const hm = apply(grid, e);
  for (const x of [-20, 0, 20]) {
    assert.ok(Math.abs(at(hm, x, 0) - 20) < 0.01, 'the centreline keeps its height');
    assert.ok(Math.abs(at(hm, x, 1) - 20) < 0.01 && Math.abs(at(hm, x, -1) - 20) < 0.01, `level across at x=${x}: ${at(hm, x, 1)}, ${at(hm, x, -1)}`);
    // beside it: between the path's level and the hillside, and the hillside itself a few metres out
    assert.ok(at(hm, x, 2) > 20 && at(hm, x, 2) < 20.6 + 1e-6);
    assert.ok(Math.abs(at(hm, x, 8) - (20 + 2.4)) < 1e-4, 'the hillside untouched 8 m out');
  }
  assert.equal(e.stats.paths, 1);
  assert.ok(e.stats.core > 150 && e.stats.changed > 0);
  assert.ok(e.stats.maxChange <= PATH_MAX_CHANGE_M);
});

test('bumps along the path go, its grade stays, and its ends keep their heights', () => {
  const bump = (x) => (Math.abs(x) % 4 < 2 ? 0.15 : -0.15);
  const grid = gridOf((x) => 30 + 0.05 * x + bump(x));
  const e = levelGroundUnderPaths([{ nodes: [[-40, 0], [40, 0]], half: 1 }], grid);
  const hm = apply(grid, e);
  let worst = 0;
  for (let x = -30; x <= 30; x++) worst = Math.max(worst, Math.abs(at(hm, x, 0) - (30 + 0.05 * x)));
  assert.ok(worst < 0.06, `the line within 6 cm of the grade (was 15 cm of bumps): ${worst}`);
  assert.ok(Math.abs(at(hm, -40, 0) - (30 - 2 + bump(-40))) < 1e-4, 'the end as surveyed');
});

test('kept ground is never moved, and the path meets it at its height', () => {
  // a road along x = 0, 6 m wide, 0.5 m over the field
  const road = (x) => Math.abs(x) <= 3;
  const grid = gridOf((x, y) => (road(x) ? 10.5 : 10 + 0.1 * Math.sin(y)));
  const before = grid.heightMap.slice();
  const e = levelGroundUnderPaths([{ nodes: [[-40, 0], [40, 0]], half: 1 }], grid, { keep: (x) => road(x) });
  const hm = apply(grid, e);
  for (let y = -6; y <= 6; y++) for (let x = -3; x <= 3; x++) assert.equal(at(hm, x, y), at(before, x, y), 'road ground as it was');
  assert.ok(e.stats.kept > 0 && e.stats.pinned > 2);
  // beside the road the path's line eases from the field up to the road's edge: between the two, no step past it
  assert.ok(at(hm, 4, 0) >= at(before, 4, 0) - 1e-4 && at(hm, 4, 0) < 10.5, `beside the road: ${at(hm, 4, 0)}`);
  assert.ok(Math.abs(at(hm, 12, 0) - 10) < 0.08, 'the field\'s own height further along');
});

test('no point moves more than the cap; nothing to do gives nothing', () => {
  // a 6 m wall of ground across the path
  const grid = gridOf((x) => (x > 0 && x < 3 ? 26 : 20));
  const e = levelGroundUnderPaths([{ nodes: [[-40, 0], [40, 0]], half: 1 }], grid);
  for (let k = 0; k < e.idx.length; k++) assert.ok(Math.abs(e.z[k] - grid.heightMap[e.idx[k]]) <= PATH_MAX_CHANGE_M / 2 + 1e-4);
  assert.ok(e.stats.capped > 0, 'ground at the cap or beyond is counted as left');
  assert.equal(levelGroundUnderPaths([], grid).idx.length, 0);
  assert.equal(levelGroundUnderPaths([{ nodes: [[500, 500], [600, 500]], half: 1 }], grid).stats.skipped, 1, 'a path off the map');
  const flat = gridOf(() => 12);
  assert.equal(levelGroundUnderPaths([{ nodes: [[-40, 0], [40, 0]], half: 1 }], flat).stats.changed, 0, 'flat ground stays');
});

test('a path along the top of a wall: the wall\'s foot stays where it is', () => {
  // the path at y = 2 on ground 6 m up; the ground falls to 0 at y < 0.5 (the wall's face under the path's edge strip)
  const grid = gridOf((x, y) => (y >= 0.5 ? 26 : 20));
  const before = Float32Array.from(grid.heightMap);
  const e = levelGroundUnderPaths([{ nodes: [[-40, 2], [40, 2]], half: 1.5 }], grid);
  const moved = new Map(); for (let k = 0; k < e.idx.length; k++) moved.set(e.idx[k], e.z[k]);
  for (const [i, z] of moved) if (before[i] === 20) assert.ok(Math.abs(z - 20) < 1e-4, `the wall's foot moved to ${z}`);
  assert.ok(e.stats.capped > 0, 'points at the foot within reach are counted as left');
});

test('the option is off by default; saved, shared and shown only when on, and not counted', async () => {
  globalThis.localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const { exportSettingsFor } = await import('../services/exportSettings.js');
  const { EXPORT_FIELDS, describeSessionConfig, isCountedField } = await import('../services/sessionConfig.js');
  const { summarizeExportSettings } = await import('../services/exportSettingsSummary.js');
  assert.equal(exportSettingsFor({ levelPaths: true }).mapng_beamNGLevelPaths, 'true');
  assert.equal(exportSettingsFor({}).mapng_beamNGLevelPaths, 'false');
  const field = EXPORT_FIELDS.find((f) => f[1] === 'mapng_beamNGLevelPaths');
  assert.ok(field && field[3] === false);
  assert.equal(isCountedField(field), false);
  const keys = (o) => summarizeExportSettings(o).flatMap((g) => g.rows).map((r) => r.key);
  assert.ok(keys({ levelPaths: true }).includes('levelPaths'));
  assert.ok(!keys({}).includes('levelPaths'));
  assert.ok(describeSessionConfig({ advancedMode: true, export: { levelPaths: true } }).some((r) => r.label === 'config.levelPaths'));
  assert.ok(!describeSessionConfig({ advancedMode: true, export: { levelPaths: false } }).some((r) => r.label === 'config.levelPaths'));
});
