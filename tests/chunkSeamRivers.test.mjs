import { test } from 'node:test';
import assert from 'node:assert/strict';

import { planRivers, RIVER_SEAM_RAMP_M } from '../services/beamngWater.js';
import { seamRiverLookup, chunkRiverRules } from '../services/chunkSeamRivers.js';

// World metres = (lng, lat). A river runs east along y = 0 from x = -600 to 600 over ground falling 1 m per km,
// with a dip 2 m deep at x = -300 (a bridge's cut): downstream of it one grid's surface stays at the dip's level
// until the ground falls under it.
const toWorld = (lat, lng) => [lng, lat];
const line = (pts, tags) => ({ type: 'water', tags, geometry: pts.map(([x, y]) => ({ lat: y, lng: x })) });
const river = (pts = [[-600, 0], [600, 0]]) => [line(pts, { waterway: 'river' })];
const ground = (x) => 20 - x * 0.001 - (Math.abs(x + 300) < 15 ? 2 : 0);
// (a chunk's lookup clamps to its window: outside it, the window's edge)
const windowed = (x0, x1, f = ground) => (x) => f(Math.min(x1, Math.max(x0, x)));
const zAt = (rivers, x) => { let best = null; for (const r of rivers) for (const n of r.nodes) if (!best || Math.abs(n[0] - x) < Math.abs(best[0] - x)) best = n; return best[2]; };

test('one grid is planned as before when no chunk rule is given', () => {
  const a = planRivers({ features: river(), toWorld, heightAt: (x) => ground(x) });
  assert.equal(a.surfaces.length, 0, 'no surfaces handed on outside a chunk');
  assert.ok(Math.abs(zAt(a.rivers, -100) - zAt(a.rivers, -280)) < 0.05, 'the dip carries downstream');
});

test('a later chunk downstream takes the finished chunk\'s surface at the seam', () => {
  const one = planRivers({ features: river(), toWorld, heightAt: (x) => ground(x) });
  // west chunk: window x -600..100 (core to 0); east chunk: window -100..600 (core from 0), centred at x 250
  const west = planRivers({ features: river(), toWorld, heightAt: windowed(-600, 100), known: (x) => x <= 100 });
  assert.ok(west.surfaces.length > 20 && west.surfaces.every((s) => s[0] <= 100 + 1e-6), 'only nodes in its window are handed on');
  // alone, the east chunk does not know the dip upstream: its surface at the seam stands over the west chunk's
  const alone = planRivers({ features: river(), toWorld, heightAt: windowed(-100, 600), known: (x) => x >= -100 });
  assert.ok(zAt(alone.rivers, 20) - zAt(west.rivers, -20) > 0.5, `a step without the neighbour: ${zAt(alone.rivers, 20)} vs ${zAt(west.rivers, -20)}`);
  // with the west chunk's surfaces (the east chunk's own metres are the same here: dx 0)
  const lookup = seamRiverLookup([{ key: 'w', rivers: west.surfaces, dx: 0, dy: 0, owns: (x) => x <= 0 }]);
  const east = planRivers({ features: river(), toWorld, heightAt: windowed(-100, 600), known: (x) => x >= -100, pinOf: lookup });
  assert.ok(east.stats.surfacesPinned > 0);
  for (const x of [20, 100, 200, 400, 550]) assert.ok(Math.abs(zAt(east.rivers, x) - zAt(one.rivers, x)) < 0.02, `as one grid at x ${x}: ${zAt(east.rivers, x)} vs ${zAt(one.rivers, x)}`);
  assert.ok(Math.abs(zAt(east.rivers, -40) - zAt(west.rivers, -40)) < 1e-6, 'the shared band is the finished chunk\'s');
  // (a chunk holds only the ways that touch its window: the same river as another line, its nodes elsewhere)
  const cut = planRivers({ features: river([[-93, 0], [600, 0]]), toWorld, heightAt: windowed(-100, 600), known: (x) => x >= -100, pinOf: lookup });
  assert.ok(cut.stats.surfacesPinned > 0, 'matched by place');
  for (const x of [20, 200, 550]) assert.ok(Math.abs(zAt(cut.rivers, x) - zAt(one.rivers, x)) < 0.02, `the river cut differently, as one grid at x ${x}: ${zAt(cut.rivers, x)} vs ${zAt(one.rivers, x)}`);
});

test('a later chunk upstream rises to the finished chunk\'s surface where the ground allows', () => {
  // the east chunk finished first, not knowing the dip; the west chunk comes after and holds the dip
  const east = planRivers({ features: river(), toWorld, heightAt: windowed(-100, 600), known: (x) => x >= -100 });
  const lookup = seamRiverLookup([{ key: 'e', rivers: east.surfaces, dx: 0, dy: 0, owns: (x) => x >= 0 }]);
  const west = planRivers({ features: river(), toWorld, heightAt: windowed(-600, 100), known: (x) => x <= 100, pinOf: lookup });
  assert.ok(west.stats.surfacesRamped > 0, 'nodes before the neighbour\'s raised toward it');
  // the last node of its own before the neighbour's stands within a node's share of the ramp of it, not 2 m under
  const pinnedFrom = Math.min(...east.surfaces.map((s) => s[0]));
  const before = west.rivers.flatMap((r) => r.nodes).filter((n) => n[0] < pinnedFrom - 1).sort((a, b) => b[0] - a[0])[0];
  assert.ok(zAt(west.rivers, pinnedFrom + 1) - before[2] < 0.5, `no step: ${before[2]} to ${zAt(west.rivers, pinnedFrom + 1)}`);
  // and never over the ground across the channel
  for (const n of west.rivers.flatMap((r) => r.nodes)) if (n[0] < pinnedFrom - 1) assert.ok(n[2] <= ground(n[0]) + 0.3, `not floating at x ${n[0]}: ${n[2]} over ${ground(n[0])}`);
  assert.ok(RIVER_SEAM_RAMP_M >= 50);
});

test('seamRiverLookup reads a neighbour\'s surface by place along its line, the core\'s owner first', () => {
  const lookup = seamRiverLookup([
    // (chain 0: three nodes 20 m apart falling 1 m each; chain 1 starts at index 0 again)
    { key: 'a', rivers: [[10, 0, 5, 'river', 0, 3], [30, 0, 4, 'river', 0, 4], [50, 0, 3, 'river', 0, 5], [50, 40, 9, 'river', 1, 0]], dx: 100, dy: 0, owns: () => false },
    { key: 'b', rivers: [[105, 4, 7, 'river', 0, 0], [125, 4, 7, 'river', 0, 1]], dx: 0, dy: 0, owns: () => true },
  ]);
  assert.equal(lookup(115, 0, 'river'), 7, 'the owner\'s line, though the other is nearer');
  assert.equal(lookup(140, 2, 'river'), 3.5, 'read between two nodes, wherever this chunk\'s own node falls');
  assert.ok(Number.isNaN(lookup(150, 20, 'river')), 'no line between two chains');
  assert.ok(Number.isNaN(lookup(140, 0, 'stream')), 'another kind: none');
  assert.ok(Number.isNaN(lookup(140, 30, 'river')), 'too far to the side: none');
  assert.equal(seamRiverLookup([{ rivers: [[0, 0, 1, 'river', 0, 0]], dx: 0, dy: 0 }]), null, 'a lone node is no line');
});

test('chunkRiverRules: known where one grid would read this chunk\'s ground', () => {
  // a chunk 400 m wide at the level's north-west: the level 1000 m wide, its centre 300 m east and south of the chunk's
  const { known, pinOf } = chunkRiverRules({ windowM: 400, levelSizeM: 1000, levelCentreXY: [300, -300], chunkMin: 10, seamRivers: () => 12.5 });
  assert.ok(known(0, 0) && known(199, -199));
  assert.ok(!known(250, 0), 'east of the window, inside the level: another chunk\'s ground');
  assert.ok(known(-900, 50), 'west of the level: read at the level\'s edge, which lies in this window');
  assert.ok(!known(-900, -400), 'west of the level but south of the window: the edge there is another chunk\'s');
  assert.equal(pinOf(0, 0, 'river'), 2.5, 'a neighbour\'s absolute surface in this chunk\'s z');
});
