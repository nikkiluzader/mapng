// twinCarriageways.js with placement and mapped lane widths (thecoachtoma's Pramonės pr., Discord 2026-11-29: two
// carriageways mapped along their median edges, placement=left_of:1, with width:lanes:start / :end, were capped to 6 m)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitTwinCarriageways } from '../services/twinCarriageways.js';

const lat0 = 54.92; const ky = 111320; const kx = ky * Math.cos((lat0 * Math.PI) / 180);
const P = (x, y) => ({ lat: lat0 + y / ky, lng: 23.97 + x / kx });
// two one-way lines 3 m apart running opposite ways (a narrow median), 300 m long
const pair = (tagsA, tagsB) => [
  { id: 'a', type: 'road', tags: { highway: 'primary', oneway: 'yes', lanes: '2', ...tagsA }, geometry: [P(0, 1.5), P(300, 1.5)] },
  { id: 'b', type: 'road', tags: { highway: 'primary', oneway: 'yes', lanes: '2', ...tagsB }, geometry: [P(300, -1.5), P(0, -1.5)] },
];
const capOf = (r, id) => r.features.find((f) => f.id === id).tags['mapng:carriageway_max'];

test('centred lines 3 m apart: both capped, as before', () => {
  const r = fitTwinCarriageways(pair({}, {}));
  assert.ok(capOf(r, 'a') && capOf(r, 'b'), JSON.stringify(r.fitted));
});

test('lines on the median edges (placement=left_of:1 on both, driving on the right): no overlap, no cap', () => {
  // (a runs east along y = -1.5: left_of:1 puts its line on its left edge, the road south of it; b runs west along
  // y = +1.5, its road north of it: both away from the median between the lines)
  const r = fitTwinCarriageways([
    { id: 'a', type: 'road', tags: { highway: 'primary', oneway: 'yes', lanes: '2', placement: 'left_of:1' }, geometry: [P(0, -1.5), P(300, -1.5)] },
    { id: 'b', type: 'road', tags: { highway: 'primary', oneway: 'yes', lanes: '2', placement: 'left_of:1' }, geometry: [P(300, 1.5), P(0, 1.5)] },
  ]);
  assert.equal(capOf(r, 'a'), undefined); assert.equal(capOf(r, 'b'), undefined);
});

test('mapped lane widths (width:lanes:start / :end): never capped', () => {
  const r = fitTwinCarriageways(pair({ 'width:lanes:start': '4.5|4.5', 'width:lanes:end': '3.75|3.75' }, { 'width:lanes': '3.5|3.5' }));
  assert.equal(capOf(r, 'a'), undefined); assert.equal(capOf(r, 'b'), undefined);
});

test('lines on the far edges, the roads reaching toward each other across a 12 m gap: capped to the share, not twice the overlap', () => {
  // a runs east along y = -6 with its line on its right edge (right_of:2 of 2): the road lies north of it, toward b;
  // b runs west along y = +6, its road south of it. Each 2 x 3.5 m lanes + rural extras; the space between is 12 m
  const r = fitTwinCarriageways([
    { id: 'a', type: 'road', tags: { highway: 'primary', oneway: 'yes', lanes: '2', placement: 'right_of:2' }, geometry: [P(0, -6), P(300, -6)] },
    { id: 'b', type: 'road', tags: { highway: 'primary', oneway: 'yes', lanes: '2', placement: 'right_of:2' }, geometry: [P(300, 6), P(0, 6)] },
  ]);
  const cap = Number(capOf(r, 'a'));
  // (each is 9 m wide with its shoulders and reaches 8 m toward the other (the line 1 m inside its far edge); it may
  // reach 5.9 m, so its width becomes 9 x 5.9 / 8 = 6.6 m. Twice the overlap off would have been 4.8 m)
  assert.ok(Math.abs(cap - 6.6) < 0.15, `cap ${cap}`);
});
