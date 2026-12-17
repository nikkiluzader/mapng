import test from 'node:test';
import assert from 'node:assert/strict';
import { measureStreetWidths, splitRightOfWay, measurable, buildWalls, measureRightOfWay } from '../services/streetWidths.js';
import { estimateRoadCrossSection } from '../services/roadWidth.js';

// metres -> lat/lng near the equator (1e-5 deg ~ 1.11 m: scale so 1 unit = 1 m)
const K = 1 / 111320;
const P = (x, y) => ({ lat: y * K, lng: x * K });
const rect = (x0, y0, x1, y1) => [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)];
// a row of houses each side of a street along y = 0, their fronts `half` m from the centre
const walledStreet = (half, tags = {}) => {
  const feats = [{ id: 'way_s', type: 'road', tags: { highway: 'residential', ...tags }, geometry: [P(-100, 0), P(100, 0)] }];
  for (let x = -100; x < 100; x += 12) {
    feats.push({ type: "building", tags: { building: "house" }, geometry: rect(x, half, x + 11, half + 10) });
    feats.push({ type: "building", tags: { building: "house" }, geometry: rect(x, -half - 10, x + 11, -half) });
  }
  return feats;
};

test('split: sidewalks a fifth each within their limits, never a carriageway under 3 m', () => {
  assert.deepEqual(splitRightOfWay(20), { carriageway: 12, sidewalk: 4 });
  const narrow = splitRightOfWay(5);
  assert.ok(Math.abs(narrow.carriageway - 3) < 1e-9 && Math.abs(narrow.sidewalk - 1) < 1e-9);
  assert.equal(splitRightOfWay(3.5), null);
});

test('a street between building rows takes their face-to-face width; its sidewalks keep their own width', () => {
  const { features, measured } = measureStreetWidths(walledStreet(9));   // 18 m wall to wall
  assert.equal(measured.length, 1);
  const road = features.find((f) => f.id === 'way_s');
  assert.equal(road.tags['mapng:carriageway_width'], '10.8');            // 18 - 2 x 3.6
  assert.equal(road.tags['sidewalk:both:width'], undefined, 'room for sidewalks: their default width');
  assert.equal(road.tags.sidewalk, undefined);
  // drawn: the default 6 m of lanes kept, the parking a side grown to fill the rest
  const cs = estimateRoadCrossSection(road.tags, 'residential', false, { urban: true });
  assert.ok(Math.abs(2 * cs.carriagewayHalfWidth - 10.8) < 1e-9 && Math.abs(cs.drivingHalfWidth - 3) < 1e-9);
});

test('a Tokyo lane: 5 m between the houses gives a 3 m road, no sidewalks, under the class minimum', () => {
  const { features } = measureStreetWidths(walledStreet(2.5));
  const road = features.find((f) => f.id === 'way_s');
  assert.equal(road.tags['mapng:carriageway_width'], '3.0');
  assert.equal(road.tags.sidewalk, 'no');
  // the parking gone first, then the lanes down to the measured 3 m (under the class minimum)
  const cs = estimateRoadCrossSection(road.tags, 'residential', false, { urban: true });
  assert.ok(Math.abs(2 * cs.carriagewayHalfWidth - 3) < 1e-9 && cs.leftExtra === 0, `drawn ${2 * cs.carriagewayHalfWidth} m`);
});

test('open ground, one-sided rows and tagged widths are left to the defaults', () => {
  const open = [{ id: 'way_o', type: 'road', tags: { highway: 'residential' }, geometry: [P(-100, 0), P(100, 0)] }];
  assert.equal(measureStreetWidths(open).measured.length, 0);
  const oneSide = walledStreet(9).filter((f) => f.type === 'road' || f.geometry[0].lat > 0);
  assert.equal(measureStreetWidths(oneSide).measured.length, 0);
  assert.equal(measureStreetWidths(walledStreet(9, { width: '7' })).measured.length, 0);
  assert.equal(measureStreetWidths(walledStreet(9, { lanes: '4' })).measured.length, 0);
  assert.equal(measurable({ highway: 'primary', oneway: 'yes' }), false, 'one carriageway of a divided road');
  assert.equal(measurable({ highway: 'service' }), true, 'a plain service road (Tokyo maps lanes so)');
  assert.equal(measurable({ highway: 'service', service: 'parking_aisle' }), false);
  assert.equal(measurable({ highway: 'service', service: 'driveway' }), false);
  assert.equal(measurable({ highway: 'residential', junction: 'roundabout' }), false);
});

test('walls disagreeing along the street (front yards) are not a width, but its pinches cap the drawn road', () => {
  // houses alternately 5 m and 15 m back from the street: 10 m wall to wall at the pinches
  const feats = [{ id: 'way_y', type: 'road', tags: { highway: 'residential' }, geometry: [P(-100, 0), P(100, 0)] }];
  let k = 0;
  for (let x = -100; x < 100; x += 12, k++) {
    const h = k % 2 ? 5 : 15;
    feats.push({ type: 'building', tags: { building: 'house' }, geometry: rect(x, h, x + 11, h + 10) });
    feats.push({ type: 'building', tags: { building: 'house' }, geometry: rect(x, -h - 10, x + 11, -h) });
  }
  const { measured, features } = measureStreetWidths(feats);
  assert.equal(measured.length, 1);
  assert.equal(measured[0].capped, true);
  const road = features.find((f) => f.id === 'way_y');
  assert.equal(road.tags['mapng:carriageway_width'], '9.4');     // 10 - 2 x 0.3
  assert.equal(road.tags.sidewalk, undefined, 'a cap leaves the sidewalks alone');
  const cs = estimateRoadCrossSection(road.tags, 'residential', false, { urban: true });
  assert.ok(Math.abs(cs.drivingHalfWidth - 3) < 1e-9, 'the lanes keep their width; the parking gives way');
});

test('walls: a ray stops at the first wall', () => {
  const walls = buildWalls([[[5, -5], [6, -5], [6, 5], [5, 5]], [[9, -5], [10, -5], [10, 5], [9, 5]]]);
  assert.equal(walls.ray([0, 0], [1, 0]), 5);
  assert.equal(walls.ray([0, 0], [-1, 0]), null);
  assert.equal(measureRightOfWay([[0, -200], [0, 200]], walls), null, 'nothing on the other side');
});

// mcct 2026-12-16 (Pilchowice): village streets of no tagged width, 5.5 m by default, with a house here and there
// standing a third and more inside that width. No row of walls on both sides, so nothing was measured.
test('a house standing inside the default road on one side: the road is narrowed to clear it', () => {
  const dflt = 2 * estimateRoadCrossSection({ highway: 'residential' }, 'residential', false, { urban: true }).carriagewayHalfWidth;
  const street = (front) => [
    { id: 'way_v', type: 'road', tags: { highway: 'residential' }, geometry: [P(-100, 0), P(100, 0)] },
    // one house, its front `front` m from the road's line, 20 m long (several cross-sections meet it)
    { type: 'building', tags: { building: 'house' }, geometry: rect(-10, front, 10, front + 8) },
  ];
  const tight = measureStreetWidths(street(2.5));
  const road = tight.features.find((f) => f.id === 'way_v');
  assert.equal(tight.tightened, 1);
  assert.equal(road.tags['mapng:width_source'], 'walls');
  const w = Number(road.tags['mapng:carriageway_width']);
  assert.ok(w < dflt && w >= 3, `narrowed from ${dflt} to ${w}`);
  assert.ok(w / 2 < 2.5, `the road's edge (${w / 2} m) clear of the wall at 2.5 m`);
  // (never under 4 m: a way has one width, and a single wall is cut back locally instead)
  assert.equal(Number(measureStreetWidths(street(2)).features[0].tags['mapng:carriageway_width']), 4);
  // a house well back from the road changes nothing
  assert.equal(measureStreetWidths(street(dflt / 2 + 2)).measured.length, 0);
  // the line through or against the building (a passage, a line mapped off its place): no road edge, left alone
  assert.equal(measureStreetWidths(street(0.8)).measured.length, 0);
  // a tagged width is the mapper's: never narrowed
  const tagged = street(2); tagged[0].tags.width = '6';
  assert.equal(measureStreetWidths(tagged).measured.length, 0);
});

test('a cap between the walls never widens the road (out of town it is drawn narrower than the built-up default)', () => {
  const rural = estimateRoadCrossSection({ highway: 'residential' }, 'residential', false, { urban: false }).carriagewayHalfWidth;
  const capped = (w) => estimateRoadCrossSection({ highway: 'residential', 'mapng:carriageway_width': String(w), 'mapng:width_cap': 'yes' }, 'residential', false, { urban: false }).carriagewayHalfWidth;
  assert.equal(capped(2 * rural + 2), rural, 'a cap over the drawn width changes nothing');
  assert.ok(capped(2 * rural - 1.5) < rural, 'a cap under it narrows');
  const street = [
    { id: 'way_v', type: 'road', tags: { highway: 'residential' }, geometry: [P(-100, 0), P(100, 0)] },
    { type: 'building', tags: { building: 'house' }, geometry: rect(-10, 2, 10, 10) },
  ];
  assert.equal(measureStreetWidths(street).features[0].tags['mapng:width_cap'], 'yes');
});
