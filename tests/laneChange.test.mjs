// Lane change lines from OSM change:lanes (thecoachtoma, Discord 2026-11-29)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLineMarkingLayers, laneChangeCrossing } from '../services/exportBeamNGLevel.js';

const seps = (layers) => layers.filter((l) => l.name.startsWith('line_sep_')).map((l) => ({ name: l.name, m: l.material, o: +l.offset.toFixed(2) })).sort((a, b) => a.o - b.o);

test('untagged: every divider dashed, as before', () => {
  const s = seps(buildLineMarkingLayers('primary', { highway: 'primary', oneway: 'yes', lanes: '3' }, 5.25, { style: 'white' }));
  assert.equal(s.length, 2); assert.ok(s.every((l) => l.m === 'm_line_white_discontinue'));
});

test('one-way, change:lanes=no|no|no: solid dividers', () => {
  const s = seps(buildLineMarkingLayers('primary', { highway: 'primary', oneway: 'yes', lanes: '3', 'change:lanes': 'no|no|no' }, 5.25, { style: 'white' }));
  assert.equal(s.length, 2); assert.ok(s.every((l) => l.m === 'm_line_white'));
});

test('one-way, not_right|yes: the divider crossed from the right lane only (a solid and dashed pair)', () => {
  // lanes left to right: L = not_right (may only move left: nowhere), R = yes. The divider: R may cross toward L
  // (moving left), L may not cross toward R. In the frame the left lane is the + side: crossed from - only
  const c = laneChangeCrossing({ oneway: 'yes', 'change:lanes': 'not_right|yes' }, { oneWay: true, lanes: 2 })(1);
  assert.deepEqual(c, { fromPlus: false, fromMinus: true });
  const s = seps(buildLineMarkingLayers('primary', { highway: 'primary', oneway: 'yes', lanes: '2', 'change:lanes': 'not_right|yes' }, 3.5, { style: 'white' }));
  // (a pair: the dashed on the - side (the right lane's, which may cross), the solid on the + side)
  assert.equal(s.length, 2);
  assert.equal(s[0].m, 'm_line_white_discontinue'); assert.equal(s[1].m, 'm_line_white'); assert.ok(s[0].o < s[1].o);
});

test('two-way, change:lanes:forward / :backward each read in their own direction', () => {
  const t = { highway: 'primary', lanes: '4', 'lanes:forward': '2', 'lanes:backward': '2', 'change:lanes:forward': 'yes|no', 'change:lanes:backward': 'no|no' };
  const c = laneChangeCrossing(t, { oneWay: false, lanes: 4, nF: 2, nB: 2 });
  // forward divider (k 1): its left lane yes (may move right), its right lane no
  assert.deepEqual(c(1), { fromPlus: true, fromMinus: false });
  // backward divider (k 3): both no
  assert.deepEqual(c(3), { fromPlus: false, fromMinus: false });
  assert.equal(c(2), null, 'the centre is not a lane divider');
});

test('reversed one-way: the list read against the node order', () => {
  const c = laneChangeCrossing({ oneway: '-1', 'change:lanes': 'yes|no' }, { oneWay: true, lanes: 2 });
  // driving against the nodes, the driver's left lane is the frame's - side: it may move right (toward +)
  assert.deepEqual(c(1), { fromPlus: false, fromMinus: true });
});

test('a lane count that does not match, or plain change for every lane', () => {
  assert.equal(laneChangeCrossing({ oneway: 'yes', 'change:lanes': 'no|no' }, { oneWay: true, lanes: 3 }), null);
  const c = laneChangeCrossing({ oneway: 'yes', change: 'no' }, { oneWay: true, lanes: 3 });
  assert.deepEqual(c(1), { fromPlus: false, fromMinus: false });
});
