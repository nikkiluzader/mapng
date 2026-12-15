import test from 'node:test';
import assert from 'node:assert/strict';

import { generateJunctionMarkingDecals } from '../services/beamngJunctionPaint.js';
import { generateTurnArrowDecals } from '../services/beamngTurnArrows.js';
import { buildCarriagewayIndex } from '../services/roadMarkingCuts.js';

const W = 256;
const SQUARE_SIZE = 2; // 512 m world
const CENTER_LAT = 30.0;
const CENTER_LNG = -81.5;

function makeTerrainData(osmFeatures) {
  const halfM = (W * SQUARE_SIZE) / 2;
  const dLat = halfM / 111320;
  const dLng = halfM / (111320 * Math.cos((CENTER_LAT * Math.PI) / 180));
  return {
    width: W,
    height: W,
    heightMap: new Float32Array(W * W).fill(5),
    minHeight: 5,
    bounds: {
      north: CENTER_LAT + dLat,
      south: CENTER_LAT - dLat,
      east: CENTER_LNG + dLng,
      west: CENTER_LNG - dLng,
    },
    osmFeatures,
  };
}

const point = (lat, lng, tags) => ({ id: 'n1', type: 'poi', geometry: [{ lat, lng }], tags });

test('stop node paints a bar on the approach half; crossing paints two lines', () => {
  const lat = CENTER_LAT;
  const dLng = 0.001; // ~96 m steps along x
  // A cross street 0.2 · dLng (~19 m) past the stop: the stop applies there.
  const junctionLng = CENTER_LNG + 1.2 * dLng;
  const road = {
    id: 'w1', type: 'road',
    tags: { highway: 'residential' },
    geometry: [...[-2, -1, 0, 1].map((k) => ({ lat, lng: CENTER_LNG + k * dLng })), { lat, lng: junctionLng }, { lat, lng: CENTER_LNG + 2 * dLng }],
  };
  const cross = {
    id: 'w2', type: 'road', tags: { highway: 'secondary' },
    geometry: [{ lat: lat - 0.001, lng: junctionLng }, { lat, lng: junctionLng }, { lat: lat + 0.001, lng: junctionLng }],
  };
  const stop = point(lat, CENTER_LNG + dLng, { highway: 'stop', direction: 'forward' });
  const crossing = point(lat, CENTER_LNG - dLng, { highway: 'crossing', crossing: 'marked' });

  const decals = generateJunctionMarkingDecals(makeTerrainData([road, cross, stop, crossing]), SQUARE_SIZE);

  const bars = decals.filter((d) => d.name.startsWith('jm_stopline'));
  const cw = decals.filter((d) => d.name.startsWith('jm_crosswalk'));
  assert.equal(bars.length, 1);
  assert.equal(cw.length, 2, 'transverse crosswalk = two lines');

  const bar = bars[0];
  assert.equal(bar.class, 'DecalRoad');
  assert.equal(bar.material, 'm_line_white');
  assert.equal(bar.nodes.length, 2);
  assert.equal(bar.nodes[0][3], 0.45, 'stop bar thickness');
  // Road runs west→east; forward approach right side is south (negative world Y).
  assert.ok(bar.nodes.every((n) => n[1] <= 0.01), 'bar on the approach (south) half');
  const span = Math.hypot(bar.nodes[1][0] - bar.nodes[0][0], bar.nodes[1][1] - bar.nodes[0][1]);
  assert.ok(span > 1 && span < 4, `bar spans the approach lanes (got ${span.toFixed(2)} m)`);

  // Crosswalk lines are perpendicular to the road (constant x per line) and
  // straddle the crossing node 2.4 m apart along it.
  const xs = cw.map((d) => (d.nodes[0][0] + d.nodes[1][0]) / 2).sort((a, b) => a - b);
  assert.ok(Math.abs(xs[1] - xs[0] - 2.4) < 0.05, `lines 2.4 m apart (got ${(xs[1] - xs[0]).toFixed(2)})`);
});

test('a crossing mapped with its paved outline is painted once, in the line\'s style', () => {
  // A road along x (y = 0, 8 m wide); a crossing line across it at x = 0
  // tagged lines, and the same crossing's area:highway outline round it.
  const td = makeTerrainData([]);
  const m = (W * SQUARE_SIZE) / 2;
  const ll = (x, y) => ({
    lat: td.bounds.south + ((y + m) / (2 * m)) * (td.bounds.north - td.bounds.south),
    lng: td.bounds.west + ((x + m) / (2 * m)) * (td.bounds.east - td.bounds.west),
  });
  const line = { id: 'w3', type: 'road', tags: { highway: 'footway', footway: 'crossing', 'crossing:markings': 'lines' }, geometry: [ll(0, -7), ll(0, 0), ll(0, 7)] };
  const area = { id: 'w4', type: 'area', tags: { 'area:highway': 'footway', footway: 'crossing' }, geometry: [ll(-1.5, -7), ll(1.5, -7), ll(1.5, 7), ll(-1.5, 7), ll(-1.5, -7)] };
  const road = { id: 'w5', type: 'road', tags: { highway: 'residential' }, geometry: [ll(-60, 0), ll(0, 0), ll(60, 0)] };
  td.osmFeatures = [road, line, area];
  const carriageways = buildCarriagewayIndex([{ owner: 'r', half: 4, nodes: [[-60, 0, 5, 8], [60, 0, 5, 8]] }]);
  const decals = generateJunctionMarkingDecals(td, SQUARE_SIZE, { carriageways });
  assert.equal(decals.filter((d) => d.name.startsWith('jm_zebra')).length, 0, 'no zebra from the outline');
  assert.equal(decals.filter((d) => d.name.startsWith('jm_crosswalk')).length, 2);
});

test('a signal on the junction node paints a bar on every approach, outside the junction', () => {
  const lat = CENTER_LAT;
  const dLng = 0.001;
  const dLat = 0.001;
  const roadA = {
    id: 'wa', type: 'road', tags: { highway: 'residential' },
    geometry: [-1, 0, 1].map((k) => ({ lat, lng: CENTER_LNG + k * dLng })),
  };
  const roadB = {
    id: 'wb', type: 'road', tags: { highway: 'residential' },
    geometry: [-1, 0, 1].map((k) => ({ lat: lat + k * dLat, lng: CENTER_LNG })),
  };
  // Signal mapped on the junction node itself (common older mapping).
  const junctionSignal = point(lat, CENTER_LNG, { highway: 'traffic_signals' });
  // Unmarked crossing → no crosswalk.
  const unmarked = point(lat, CENTER_LNG + dLng, { highway: 'crossing', crossing: 'unmarked' });

  const decals = generateJunctionMarkingDecals(
    makeTerrainData([roadA, roadB, junctionSignal, unmarked]),
    SQUARE_SIZE,
  );
  const bars = decals.filter((d) => d.name.startsWith('jm_stopline'));
  assert.equal(bars.length, 4, 'one stop bar per approach');
  assert.equal(decals.filter((d) => d.name.startsWith('jm_crosswalk')).length, 0);
  for (const bar of bars) {
    const mid = [(bar.nodes[0][0] + bar.nodes[1][0]) / 2, (bar.nodes[0][1] + bar.nodes[1][1]) / 2];
    assert.ok(Math.hypot(...mid) >= 6, 'bar stands outside the junction (world origin)');
  }
});

test('turn:lanes places one arrow per lane, ordered left-to-right across travel', () => {
  const lat = CENTER_LAT;
  const dLng = 0.001;
  // West→east one-way approach ending at a junction with a cross road.
  const approach = {
    id: 'w1', type: 'road',
    tags: { highway: 'primary', oneway: 'yes', lanes: '3', 'turn:lanes': 'left|through|right' },
    geometry: [-2, -1, 0].map((k) => ({ lat, lng: CENTER_LNG + k * dLng })),
  };
  const cross = {
    id: 'w2', type: 'road', tags: { highway: 'residential' },
    geometry: [{ lat: lat - 0.001, lng: CENTER_LNG }, { lat, lng: CENTER_LNG }, { lat: lat + 0.001, lng: CENTER_LNG }],
  };

  const arrows = generateTurnArrowDecals(makeTerrainData([approach, cross]), SQUARE_SIZE);
  assert.equal(arrows.length, 3);

  // Travel is +x; driver-right is -y (south). Leftmost lane (left arrow)
  // sits at the largest y.
  const sorted = [...arrows].sort((a, b) => b[4] - a[4]); // by world Y desc
  assert.deepEqual(sorted.map((a) => a[0]), [0, 2, 1], 'left, through, right across the roadway');
  // All set back from the junction end (junction at x=0).
  assert.ok(arrows.every((a) => a[3] < -2), 'arrows sit before the junction');
  // Tangent = driver-LEFT = +y (the stencil renders its "up" along
  // −(normal × tangent); driver-right tangents drew arrows 180° rotated).
  assert.ok(arrows.every((a) => a[10] > 0.99), 'tangent points driver-left');

  // No arrows when the tagged end is a dead end.
  const deadEnd = { ...approach, id: 'w3', geometry: approach.geometry.map((p) => ({ ...p, lat: p.lat + 0.01 })) };
  assert.equal(generateTurnArrowDecals(makeTerrainData([deadEnd]), SQUARE_SIZE).length, 0);
});

test('on the drawn carriageway the arrows stand in the lanes its lines divide, behind the stop bar', () => {
  // a two-way street along x, 12 m driving width, two lanes each way (lanes:forward 2), its forward end at x = 0;
  // turn:lanes:forward left|through; a stop bar 10 m back from the junction
  const lat = CENTER_LAT;
  const dLng = 0.001;
  const street = {
    id: 'w1', type: 'road',
    tags: { highway: 'secondary', lanes: '4', 'lanes:forward': '2', 'lanes:backward': '2', 'turn:lanes:forward': 'left|through' },
    geometry: [-2, -1, 0].map((k) => ({ lat, lng: CENTER_LNG + k * dLng })),
  };
  const cross = {
    id: 'w2', type: 'road', tags: { highway: 'residential' },
    geometry: [{ lat: lat - 0.001, lng: CENTER_LNG }, { lat, lng: CENTER_LNG }, { lat: lat + 0.001, lng: CENTER_LNG }],
  };
  const nodes = []; for (let x = -190; x <= 0.01; x += 2) nodes.push([x, 0, 0, 6]);
  const carriageways = [{ wayId: 'w1', nodes, half: 6, drivingHalf: 6, laneShift: 0, highway: 'secondary', tags: street.tags, trimEnd: 4, trimStart: 0 }];
  const stops = [{ x: -10, y: -3, dir: [1, 0] }];
  const arrows = generateTurnArrowDecals(makeTerrainData([street, cross]), SQUARE_SIZE, { carriageways, stops });
  assert.equal(arrows.length, 2);
  // the lines: edge offset 6 - 0.3 = 5.7, the centre line at 0, the forward lanes on the right (-y): [-5.7, -2.85], [-2.85, 0]
  const left = arrows.find((a) => a[0] === 0); const through = arrows.find((a) => a[0] === 2);
  assert.ok(Math.abs(left[4] - -1.425) < 0.05, `left arrow in the lane next to the centre line: y ${left[4]}`);
  assert.ok(Math.abs(through[4] - -4.275) < 0.05, `through arrow in the kerb lane: y ${through[4]}`);
  // behind the stop bar: the tip (centre + size / 2) at least 1.5 m before x = -10
  for (const a of arrows) assert.ok(a[3] + a[1] / 2 <= -10 - 1.49, `tip behind the stop bar: x ${a[3]}, size ${a[1]}`);
  // the stencil at most a little wider than its lane (the glyph is a third of it)
  for (const a of arrows) assert.ok(a[1] <= 2.85 * 1.35 + 0.01);
});

// thecoachtoma, Discord 2026-12-14 (Savanoriu pr.): four forward lanes, the fourth narrowing to nothing, the centre line
// drawn at the mapped lane widths; the arrows stood in four equal lanes and one landed on the double centre line.
test('with the lanes\' painted boundaries on the carriageway, each arrow stands between its own lane\'s lines', () => {
  const lat = CENTER_LAT; const dLng = 0.001;
  const street = {
    id: 'w1', type: 'road',
    tags: { highway: 'primary', lanes: '7', 'lanes:forward': '4', 'lanes:backward': '3', 'turn:lanes:forward': 'through|through|right|' },
    geometry: [-2, -1, 0].map((k) => ({ lat, lng: CENTER_LNG + k * dLng })),
  };
  const cross = {
    id: 'w2', type: 'road', tags: { highway: 'residential' },
    geometry: [{ lat: lat - 0.001, lng: CENTER_LNG }, { lat, lng: CENTER_LNG }, { lat: lat + 0.001, lng: CENTER_LNG }],
  };
  const nodes = []; for (let x = -190; x <= 0.01; x += 2) nodes.push([x, 0, 0, 12]);
  // boundaries from the right edge: the fourth forward lane (outermost) 0.4 m wide, three of 3.5 m, the centre line at
  // y 0.4, three backward lanes of 3.5 m
  const row = [-10.5, -10.1, -6.6, -3.1, 0.4, 3.9, 7.4, 10.9];
  const carriageways = [{ wayId: 'w1', nodes, half: 12, drivingHalf: 12, laneShift: 0, highway: 'primary', tags: street.tags, trimEnd: 4, trimStart: 0, laneBounds: nodes.map(() => row), laneBoundsNF: 4, laneBoundsOneWay: false }];
  const arrows = generateTurnArrowDecals(makeTerrainData([street, cross]), SQUARE_SIZE, { carriageways, stops: [] });
  // through, through, right; the empty fourth has none
  assert.equal(arrows.length, 3);
  const ys = arrows.map((a) => a[4]).sort((p, q) => q - p);
  for (const [i, want] of [-1.35, -4.85, -8.35].entries()) assert.ok(Math.abs(ys[i] - want) < 0.05, `arrow ${i} at y ${ys[i]}, its lane's middle ${want}`);
  // none on the centre line (y 0.4): the nearest 1.75 m from it
  for (const a of arrows) assert.ok(Math.abs(a[4] - 0.4) > 1.5);
  // without the boundaries: four equal lanes, as before
  const plain = generateTurnArrowDecals(makeTerrainData([street, cross]), SQUARE_SIZE, { carriageways: [{ ...carriageways[0], laneBounds: undefined }], stops: [] });
  assert.equal(plain.length, 3);
});

// Two ways of the same tags are drawn as one road; the first one's end, where its turn lanes are tagged to, lies along
// that road. No carriageway was found for it and the arrows were set out from the way's own line and a guessed width:
// on a way mapped along its centre line (placement) the left arrow stood on that line (thecoachtoma 2026-12-14).
test('a way joined into a longer drawn road: its arrows stand on that road\'s lanes where the way ends', () => {
  const lat = CENTER_LAT;
  const mLng = 1 / (111320 * Math.cos((CENTER_LAT * Math.PI) / 180));
  const tags = { highway: 'primary', lanes: '4', 'lanes:forward': '2', 'lanes:backward': '2', 'turn:lanes:forward': 'left|through' };
  const first = { id: 'wA', type: 'road', tags, geometry: [-200, -150, -100].map((x) => ({ lat, lng: CENTER_LNG + x * mLng })) };
  const second = { id: 'wB', type: 'road', tags: { ...tags, 'turn:lanes:forward': undefined }, geometry: [-100, -50, 0].map((x) => ({ lat, lng: CENTER_LNG + x * mLng })) };
  // the drawn road: both ways, its surface's middle 2 m south of the ways' line (the ways mapped along the centre line)
  const nodes = []; for (let x = -200; x <= 0.01; x += 2) nodes.push([x, -2, 0, 7]);
  const row = [-6.7, -3.35, 2, 4.35, 6.7];   // the centre line at +2 from the surface's middle: on the ways' line
  const carriageways = [{ wayId: 'wB', wayIds: ['wA', 'wB'], nodes, half: 7, drivingHalf: 7, laneShift: 0, highway: 'primary', tags, trimEnd: 0, trimStart: 0, laneBounds: nodes.map(() => row), laneBoundsNF: 2, laneBoundsOneWay: false }];
  const arrows = generateTurnArrowDecals(makeTerrainData([first, second]), SQUARE_SIZE, { carriageways, stops: [] });
  assert.equal(arrows.length, 2);
  const left = arrows.find((a) => a[0] === 0); const through = arrows.find((a) => a[0] === 2);
  // lanes [2, -3.35] and [-3.35, -6.7] off the surface's middle at y -2: their middles at y -2.675 and -7.025
  assert.ok(Math.abs(left[4] - -2.675) < 0.05, `left arrow in the lane beside the centre line: y ${left[4]}`);
  assert.ok(Math.abs(through[4] - -7.025) < 0.05, `through arrow in the kerb lane: y ${through[4]}`);
  // before the first way's end at x -100, not at the drawn road's end
  for (const a of arrows) assert.ok(a[3] < -100 && a[3] > -110, `x ${a[3]}`);
});

// thecoachtoma's Kaunas, 2026-12-14: where an entry runs into another road at a shallow angle the two surfaces overlap
// before the node and the entry's arrows stood on the other road. A road beside it that does not meet it at that end
// (the other half of a divided road) moves nothing.
test('arrows stand back clear of a road running into theirs; a road that only lies beside moves nothing', () => {
  const lat = CENTER_LAT; const dLng = 0.001; const m = 1 / 111320;
  const tags = { highway: 'secondary', oneway: 'yes', lanes: '2', 'turn:lanes': 'left|through' };
  const entry = { id: 'e', type: 'road', tags, geometry: [-2, -1, 0].map((k) => ({ lat, lng: CENTER_LNG + k * dLng })) };
  // the other road: through the entry's end at about 17 degrees
  const other = { id: 'o', type: 'road', tags: { highway: 'primary', oneway: 'yes' }, geometry: [{ lat: lat - 60 * 0.3 * m, lng: CENTER_LNG - dLng }, { lat, lng: CENTER_LNG }, { lat: lat + 60 * 0.3 * m, lng: CENTER_LNG + dLng }] };
  const nodes = []; for (let x = -150; x <= 0.01; x += 2) nodes.push([x, 0, 0, 7]);
  const oNodes = []; for (let t = -40; t <= 40.01; t += 2) oNodes.push([t, t * 0.3, 0, 8]);
  const mk = (oId) => [
    { owner: 0, wayId: 'e', nodes, half: 3.5, drivingHalf: 3.5, laneShift: 0, highway: 'secondary', tags, trimEnd: 0, trimStart: 0, oneWay: true },
    { owner: 1, wayId: oId, nodes: oNodes, half: 4, drivingHalf: 4, laneShift: 0, highway: 'primary', tags: other.tags, oneWay: true },
  ];
  const run = (oId) => generateTurnArrowDecals(makeTerrainData([entry, other]), SQUARE_SIZE, { carriageways: mk(oId), stops: [] });
  const meets = run('o'); const beside = run('elsewhere');
  assert.equal(meets.length, 2); assert.equal(beside.length, 2);
  const xOf = (list) => Math.max(...list.map((a) => a[3]));
  assert.ok(xOf(meets) < xOf(beside) - 3, `moved back: ${xOf(meets).toFixed(1)} against ${xOf(beside).toFixed(1)}`);
  // clear of the other road's surface: over 4 m from its middle line (y = 0.3 x)
  for (const a of meets) assert.ok(Math.abs(a[4] - 0.3 * a[3]) / Math.hypot(1, 0.3) > 4, `arrow at ${a[3]}, ${a[4]} on the other road`);
});

// OSM way 1224790972 (Kaunas, Taikos pr.): lanes:forward=3 with turn:lanes:forward=reverse|through|through|through;right.
test('turn lanes not as many as the lanes mapped for that direction: no arrows on that approach', () => {
  const lat = CENTER_LAT; const dLng = 0.001;
  const tags = { highway: 'primary', lanes: '7', 'lanes:forward': '3', 'lanes:backward': '4', 'turn:lanes:forward': 'reverse|through|through|through;right' };
  const street = { id: 'w1', type: 'road', tags, geometry: [-2, -1, 0].map((k) => ({ lat, lng: CENTER_LNG + k * dLng })) };
  const cross = { id: 'w2', type: 'road', tags: { highway: 'residential' }, geometry: [{ lat: lat - 0.001, lng: CENTER_LNG }, { lat, lng: CENTER_LNG }, { lat: lat + 0.001, lng: CENTER_LNG }] };
  const nodes = []; for (let x = -190; x <= 0.01; x += 2) nodes.push([x, 0, 0, 12]);
  const carriageways = [{ wayId: 'w1', nodes, half: 12, drivingHalf: 12, laneShift: 0, highway: 'primary', tags, trimEnd: 4, trimStart: 0 }];
  assert.equal(generateTurnArrowDecals(makeTerrainData([street, cross]), SQUARE_SIZE, { carriageways, stops: [] }).length, 0);
  // the same with the count put right: four arrows
  const right = { ...tags, 'lanes:forward': '4', 'lanes:backward': '3' };
  assert.equal(generateTurnArrowDecals(makeTerrainData([{ ...street, tags: right }, cross]), SQUARE_SIZE, { carriageways: [{ ...carriageways[0], tags: right }], stops: [] }).length, 4);
});

test('a crossing node tagged as a zebra paints the zebra bars, in the Americas too (coverage level, 2026-11-24)', () => {
  const lat = CENTER_LAT; const dLng = 0.001;
  const road = { id: 'w1', type: 'road', tags: { highway: 'residential' }, geometry: [-2, -1, 0, 1, 2].map((k) => ({ lat, lng: CENTER_LNG + k * dLng })) };
  for (const tags of [{ highway: 'crossing', crossing: 'zebra' }, { highway: 'crossing', crossing_ref: 'zebra' }, { highway: 'crossing', 'crossing:markings': 'zebra' }]) {
    const decals = generateJunctionMarkingDecals(makeTerrainData([road, point(lat, CENTER_LNG, tags)]), SQUARE_SIZE);
    assert.equal(decals.filter((d) => d.name.startsWith('jm_zebra')).length, 1, `zebra bars for ${JSON.stringify(tags)}`);
    assert.equal(decals.filter((d) => d.name.startsWith('jm_crosswalk')).length, 0, 'no lines then');
  }
  const plain = generateJunctionMarkingDecals(makeTerrainData([road, point(lat, CENTER_LNG, { highway: 'crossing', crossing: 'marked' })]), SQUARE_SIZE);
  assert.equal(plain.filter((d) => d.name.startsWith('jm_crosswalk')).length, 2, 'unsaid, the Americas\' two lines');
});

import { parseOverpassResponse } from '../services/osm.js';
test('a crossing mapped only as a node on the road is read, and painted (coverage level, 2026-11-24)', () => {
  const lat = CENTER_LAT; const dLng = 0.001;
  const b = makeTerrainData([]).bounds;
  const els = [-2, -1, 0, 1, 2].map((k, i) => ({ type: 'node', id: 100 + i, lat, lon: CENTER_LNG + k * dLng }));
  els[2].tags = { highway: 'crossing', crossing: 'marked' };
  els.push({ type: 'way', id: 9, nodes: els.map((e) => e.id), geometry: els.map((e) => ({ lat: e.lat, lon: e.lon })), tags: { highway: 'residential' } });
  const features = parseOverpassResponse({ elements: els }, b);
  assert.equal(features.filter((f) => f.type === 'crossing').length, 1, 'the node is kept');
  const decals = generateJunctionMarkingDecals(makeTerrainData(features), SQUARE_SIZE);
  assert.equal(decals.filter((d) => d.name.startsWith('jm_crosswalk')).length, 2, 'and painted');
});
