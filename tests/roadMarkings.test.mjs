import test from 'node:test';
import assert from 'node:assert/strict';

import { buildLineMarkingLayers } from '../services/beamngRoadLayers.js';

const mats = (layers) => layers.map((l) => l.material).sort();
const byName = (layers, name) => layers.filter((l) => l.name.startsWith(name));

test('one-way major road: no center line, dashed separators, yellow travel-left edge', () => {
  const layers = buildLineMarkingLayers('trunk', { oneway: 'yes', lanes: '3' }, 5.55);

  assert.equal(byName(layers, 'line_center').length, 0, 'one-way roads must not get a center line');
  assert.ok(!mats(layers).includes('m_line_yellow_double'), 'no double-yellow on a one-way carriageway');

  const seps = byName(layers, 'line_sep_');
  assert.equal(seps.length, 2, '3 lanes → 2 separators');
  assert.ok(seps.every((l) => l.material === 'm_line_white_discontinue'));

  // Travel-left (positive offset for forward digitization) edge is yellow.
  const yellow = layers.find((l) => l.material === 'm_line_yellow');
  const white = layers.find((l) => l.material === 'm_line_white');
  assert.ok(yellow && white, 'one yellow and one white edge line');
  assert.ok(yellow.offset > 0, 'yellow edge on travel-left (positive offset)');
  assert.ok(white.offset < 0, 'white edge on travel-right (negative offset)');
});

test('oneway=-1 flips the yellow edge to the negative-offset side', () => {
  const layers = buildLineMarkingLayers('trunk', { oneway: '-1', lanes: '2' }, 5);
  const yellow = layers.find((l) => l.material === 'm_line_yellow');
  assert.ok(yellow.offset < 0, 'reverse one-way: travel-left is the negative-offset side');
});

test('two-way major road: double-yellow center, per-direction separators, white edges', () => {
  const layers = buildLineMarkingLayers('trunk', { lanes: '4' }, 7.4);

  const center = byName(layers, 'line_center');
  assert.equal(center.length, 1);
  assert.equal(center[0].material, 'm_line_yellow_double');
  assert.ok(Math.abs(center[0].offset) < 1e-9, 'symmetric lanes → center divider at offset 0');

  assert.equal(byName(layers, 'line_sep_').length, 2, '2 lanes per direction → 1 separator each side');

  const edges = layers.filter((l) => l.material === 'm_line_white' && (l.name === 'line_left' || l.name === 'line_right'));
  assert.equal(edges.length, 2, 'major two-way roads keep both white edge lines');
});

test('asymmetric lanes shift the center divider toward the minority side', () => {
  const E = 5 - 0.3; // edge lines 0.3 m inside the carriageway
  const layers = buildLineMarkingLayers('primary', { lanes: '3', 'lanes:forward': '2', 'lanes:backward': '1' }, 5);
  const center = byName(layers, 'line_center')[0];
  // Forward lanes ride the negative-offset side; 2-of-3 lanes forward puts the
  // divider at +E/3.
  assert.ok(Math.abs(center.offset - E / 3) < 1e-9, `expected ${E / 3}, got ${center.offset}`);
});

test('minor two-way road: centre line only — yellow in the Americas, dashed white elsewhere', () => {
  const americas = buildLineMarkingLayers('tertiary', {}, 4);
  assert.equal(americas.length, 1);
  assert.equal(americas[0].name, 'line_center');
  assert.equal(americas[0].material, 'm_line_yellow_double');

  const white = buildLineMarkingLayers('tertiary', {}, 4, { style: 'white' });
  assert.equal(white.length, 1);
  assert.equal(white[0].material, 'm_line_white_discontinue');
});

test('overtaking tags pick dashed or solid centre lines', () => {
  const centre = (tags, style) => buildLineMarkingLayers('primary', tags, 4, { style })
    .find((l) => l.name === 'line_center').material;
  assert.equal(centre({ overtaking: 'yes' }, 'americas'), 'm_line_yellow_discontinue');
  assert.equal(centre({}, 'americas'), 'm_line_yellow_double');
  assert.equal(centre({ overtaking: 'no' }, 'white'), 'm_line_white');
  assert.equal(centre({}, 'white'), 'm_line_white_discontinue');
});

test('narrow two-way roads get no centre line', () => {
  assert.equal(buildLineMarkingLayers('tertiary', {}, 2.5).length, 0);
});

test('urban streets with sidewalks get no edge lines; rural ones do', () => {
  const edges = (opts, tags = {}) => buildLineMarkingLayers('primary', tags, 4, opts)
    .filter((l) => l.name === 'line_left' || l.name === 'line_right').length;
  assert.equal(edges({ urban: true }, { sidewalk: 'both' }), 0);
  assert.equal(edges({ urban: true }, {}), 2, 'no sidewalk tagged: keep edge lines');
  assert.equal(edges({ urban: false }, { sidewalk: 'both' }), 2);
});

test('one-way main road: median edge yellow in the Americas, white elsewhere', () => {
  const median = (style) => buildLineMarkingLayers('trunk', { oneway: 'yes', lanes: '2' }, 4, { style })
    .find((l) => l.name === 'line_right').material;
  assert.equal(median('americas'), 'm_line_yellow');
  assert.equal(median('white'), 'm_line_white');
});

test('roundabout (implied one-way, minor class): no markings at default lane count', () => {
  const layers = buildLineMarkingLayers('tertiary', { junction: 'roundabout' }, 4);
  assert.equal(layers.length, 0, 'single default lane, non-major: nothing to paint');
});

test('absurd lane counts are capped', () => {
  const layers = buildLineMarkingLayers('trunk', { oneway: 'yes', lanes: '12' }, 9);
  assert.equal(byName(layers, 'line_sep_').length, 6);
});

// Left-hand traffic (review 2026-11-30): the forward lanes are left of the way's node order
import { markingLaneCounts as mlc, laneChangeCrossing as lcc } from '../services/beamngRoadLayers.js';
test('left-hand traffic: 2 forward + 1 backward puts the centre line a lane right of the middle, not left', () => {
  const tags = { lanes: '3', 'lanes:forward': '2', 'lanes:backward': '1' };
  const centre = (opts) => buildLineMarkingLayers('primary', tags, 5.25, opts).find((l) => l.name === 'line_center').offset;
  const rh = centre({ style: 'white' }); const lh = centre({ style: 'white', leftHand: true });
  // (offsets: positive is left of the node order. Right-hand: forward lanes on the right, the centre line left of the
  // middle; left-hand: mirrored)
  assert.ok(rh > 0.5, `right-hand ${rh}`);
  assert.ok(Math.abs(lh + rh) < 1e-9, `left-hand ${lh} mirrors ${rh}`);
  assert.deepEqual(mlc('primary', tags, true), { oneWay: false, lanes: 3, nF: 1, nB: 2, fwd: 2, back: 1, leftHand: true });
  assert.deepEqual(mlc('primary', tags), { oneWay: false, lanes: 3, nF: 2, nB: 1 });
});
test('left-hand traffic: mapped lane widths and lane changes read in their own direction', () => {
  // forward lanes 3 | 4 m (left to right as driven), backward 5 m: left-hand, the forward pair is on the left
  const tags = { lanes: '3', 'lanes:forward': '2', 'lanes:backward': '1', 'width:lanes:forward': '3|4', 'width:lanes:backward': '5', 'change:lanes:forward': 'yes|no' };
  const L = buildLineMarkingLayers('primary', tags, 6, { style: 'white', leftHand: true });
  const e = 6 - 0.3; const at = (name) => L.filter((l) => l.name.startsWith(name)).map((l) => +l.offset.toFixed(3));
  // from the right edge: 5 m backward lane, then the centre line; then forward lanes, the kerb-side one (3 m) outermost
  // on the left, the 4 m lane by the centre
  const total = 12; const centre = -e + 2 * e * (5 / total); const sep = -e + 2 * e * (9 / total);
  // (the centre: a solid and a dashed line either side of it, since the forward lane next to it is tagged 'no')
  const cl = at('line_center'); assert.equal(cl.length, 2);
  assert.ok(Math.abs((cl[0] + cl[1]) / 2 - centre) < 1e-3, `centre ${cl} want ${centre}`);
  const seps = at('line_sep_'); assert.ok(seps.every((o) => Math.abs(o - sep) < 0.1), `divider ${seps} want ${sep}`);
  // the forward divider: the left lane (kerb side, 'yes') may move right across it, the right lane ('no') may not.
  // Driven with the node order on the left half: the kerb lane is the frame's plus side
  const c = lcc(tags, mlc('primary', tags, true));
  assert.deepEqual(c(2), { fromPlus: true, fromMinus: false });
  assert.equal(c(1), null, 'the centre line');
});

test('overtaking one way only, or forbidden on a road of four lanes: a mixed or a double centre line', () => {
  const centre = (tags, opts) => buildLineMarkingLayers('primary', tags, 4, opts).filter((l) => l.name.startsWith('line_center'));
  // forward only (traffic keeps right: the forward lanes on the minus side): dashed on their side, solid on the other
  const fwd = centre({ overtaking: 'forward' }, { style: 'white' });
  assert.deepEqual(fwd.map((l) => l.material).sort(), ['m_line_white', 'm_line_white_discontinue']);
  const dash = fwd.find((l) => l.material === 'm_line_white_discontinue'); const solid = fwd.find((l) => l.material === 'm_line_white');
  assert.ok(dash.offset < solid.offset, 'the dashed line on the forward lanes\' side');
  // the same by the per-direction keys, and mirrored for the other direction and for left-hand traffic
  const back = centre({ 'overtaking:forward': 'no', 'overtaking:backward': 'yes' }, { style: 'white' });
  assert.ok(back.find((l) => l.material === 'm_line_white_discontinue').offset > back.find((l) => l.material === 'm_line_white').offset);
  const lh = centre({ overtaking: 'forward' }, { style: 'white', leftHand: true });
  assert.ok(lh.find((l) => l.material === 'm_line_white_discontinue').offset > lh.find((l) => l.material === 'm_line_white').offset);
  // yellow where the centre line is yellow
  assert.deepEqual(centre({ overtaking: 'backward' }, { style: 'americas' }).map((l) => l.material).sort(), ['m_line_yellow', 'm_line_yellow_discontinue']);
  // forbidden: one solid line on a road of one lane each way, a double one where each way has two
  assert.equal(centre({ overtaking: 'no' }, { style: 'white' }).length, 1);
  const four = centre({ overtaking: 'no', lanes: '4' }, { style: 'white' });
  assert.equal(four.length, 2); assert.ok(four.every((l) => l.material === 'm_line_white'));
  assert.equal(centre({ overtaking: 'both' }, { style: 'white' })[0].material, 'm_line_white_discontinue');
});

test('lane-change tags of the lane next to the centre set the centre line where overtaking is not mapped', () => {
  const centre = (tags, opts = { style: 'white' }) => buildLineMarkingLayers('primary', tags, 4, opts).filter((l) => l.name.startsWith('line_center'));
  // change=no on a road of one lane each way: no lane may be left, a solid line
  assert.deepEqual(centre({ change: 'no' }).map((l) => l.material), ['m_line_white']);
  // forbidden for the forward lanes only: mixed, the dashed line on the backward lanes' side
  const mixed = centre({ 'change:lanes:forward': 'not_left|yes', lanes: '3', 'lanes:forward': '2', 'lanes:backward': '1' });
  assert.equal(mixed.length, 2);
  assert.ok(mixed.find((l) => l.material === 'm_line_white_discontinue').offset > mixed.find((l) => l.material === 'm_line_white').offset);
  // a "yes" says nothing of the centre; the region's habit stays
  assert.deepEqual(centre({ change: 'yes' }).map((l) => l.material), ['m_line_white_discontinue']);
  // overtaking comes first
  assert.deepEqual(centre({ change: 'no', overtaking: 'yes' }).map((l) => l.material), ['m_line_white_discontinue']);
  // left-hand traffic: the lane next to the centre is the last of its list
  assert.deepEqual(centre({ 'change:lanes:forward': 'yes|not_right', 'change:lanes:backward': 'yes|no', lanes: '4' }, { style: 'white', leftHand: true }).map((l) => l.material), ['m_line_white', 'm_line_white']);
});

test('nothing tagged: a two-way road of two lanes or more each way has a double solid centre line, not one more dashed lane line', () => {
  const centre = (tags, half = 9) => buildLineMarkingLayers('primary', tags, half, { style: 'white' }).filter((l) => l.name.startsWith('line_center'));
  const six = centre({ lanes: '6' });
  assert.equal(six.length, 2); assert.ok(six.every((l) => l.material === 'm_line_white'));
  assert.equal(centre({ lanes: '4' }).length, 2);
  // (one lane each way, and two against one: the region's dashed line as before)
  assert.deepEqual(centre({ lanes: '2' }, 4).map((l) => l.material), ['m_line_white_discontinue']);
  assert.deepEqual(centre({ lanes: '3', 'lanes:forward': '2', 'lanes:backward': '1' }, 6).map((l) => l.material), ['m_line_white_discontinue']);
  // (said otherwise in the data: as tagged)
  assert.deepEqual(centre({ lanes: '4', overtaking: 'yes' }).map((l) => l.material), ['m_line_white_discontinue']);
});
