// Houses on a street differ, the same way every export (refs/output/buildings-plan.md, step 1; services/beamngBuildings.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { planBuilding } from '../services/beamngBuildings.js';

const US = { lat: 29.89, lon: -81.31 };       // St. Augustine
const ALPS = { lat: 46.5, lon: 10.5 };
const house = (seed, tags = {}, at = US, extra = {}) => planBuilding({ building: 'house', ...tags }, { area: 120, seed, rectFill: 0.95, ...at, ...extra });
const street = (n, tags, at, extra) => Array.from({ length: n }, (_, i) => house(`way/${1000 + i}`, tags, at, extra));

test('the same house is planned the same way twice', () => {
  for (const seed of ['way/1', 'way/2', 'way/77']) assert.deepEqual(house(seed), house(seed));
});

test('a street of untagged houses differs: roof angles, colours, windows, trim', () => {
  const s = street(200);
  const pitched = s.filter((p) => p.roof !== 'flat');
  const pitches = pitched.map((p) => p.pitch);
  assert.ok(Math.max(...pitches) - Math.min(...pitches) > 8, 'roof angles spread over more than 8 degrees');
  assert.ok(pitches.every((p) => p >= 14 && p <= 52));
  const sided = s.filter((p) => p.wallFamily === 'siding');
  const colours = new Set(sided.map((p) => p.wallTint.map((v) => Math.round(v * 10)).join()));
  assert.ok(colours.size >= 8, `${colours.size} siding colours`);
  // (not all pale: some houses in a strong colour)
  assert.ok(sided.some((p) => Math.max(...p.wallTint) - Math.min(...p.wallTint) > 0.2));
  assert.ok(new Set(s.map((p) => `${p.look.winW}x${p.look.winH}`)).size >= 4, 'window sizes');
  const bays = s.map((p) => p.look.bay); assert.ok(Math.min(...bays) >= 2.9 && Math.max(...bays) <= 4.0 && Math.max(...bays) - Math.min(...bays) > 0.8);
  assert.ok(new Set(s.map((p) => p.look.trimTint.join())).size >= 3, 'trim colours');
});

test('shutters: about four houses in ten in the eastern US, hardly any in the north', () => {
  const share = (at) => street(400, {}, at).filter((p) => p.look.shutterTint).length / 400;
  const us = share(US); assert.ok(us > 0.3 && us < 0.5, `US ${us}`);
  const nordic = share({ lat: 60.4, lon: 5.3 }); assert.ok(nordic < 0.1, `nordic ${nordic}`);
  assert.ok(share(ALPS) > 0.35);
});

test('what the map says wins: colour, roof angle, levels', () => {
  for (let i = 0; i < 40; i++) {
    const p = house(`way/${i}`, { 'building:colour': '#336699', 'roof:angle': '40', 'building:levels': '3', 'roof:colour': 'red' }, US, { levelsHint: 1 });
    // (the tagged colour, within the small shade every building gets)
    assert.ok(Math.abs(p.wallTint[0] / p.wallTint[2] - 0x33 / 0x99) < 0.01 && p.wallTint[2] > 0.55 && p.wallTint[2] < 0.65);
    assert.equal(p.pitch, 40); assert.equal(p.floors, 3);
  }
});

test('storeys spread round the street\'s median, houses more than blocks', () => {
  const floors = street(300, {}, US, { levelsHint: 2 }).map((p) => p.floors);
  const share = (n) => floors.filter((f) => f === n).length / floors.length;
  assert.ok(share(1) > 0.2 && share(3) > 0.15 && share(2) > 0.35 && share(2) < 0.55, `1: ${share(1)} 2: ${share(2)} 3: ${share(3)}`);
});

test('only houses get a house look; a block keeps its region\'s roof angle', () => {
  const block = planBuilding({ building: 'apartments' }, { area: 900, seed: 'way/5', rectFill: 0.95, ...US });
  assert.equal(block.look, null);
});

test('a mapped height and level count agree on the storeys: no top storey stretched to the eaves', () => {
  const at = { area: 900, seed: 'way/364783907', rectFill: 0.95, lat: 29.89, lon: -81.31 };
  // 7 levels in 39.6 m: 5.7 m a storey is no storey; the rows come from the height, each the same
  const tall = planBuilding({ building: 'yes', 'building:levels': '7', height: '39.624' }, at);
  assert.ok(tall.floors >= 11 && tall.floors <= 14, `${tall.floors} rows`);
  assert.ok(Math.abs(tall.floors * tall.floorH - tall.eaveH) < 1e-9 && Math.abs(tall.eaveH - 39.624) < 1e-9);
  // 4 levels in 14 m: 3.5 m storeys, drawn at that height, the count kept
  const fine = planBuilding({ building: 'yes', 'building:levels': '4', height: '14' }, at);
  assert.equal(fine.floors, 4); assert.ok(Math.abs(fine.floorH - 3.5) < 1e-9);
  // a height alone: whole storeys that fill it
  const only = planBuilding({ building: 'yes', height: '10' }, at);
  assert.ok(Math.abs(only.floors * only.floorH - 10) < 1e-9);
  // no height: as before
  const none = planBuilding({ building: 'yes', 'building:levels': '5' }, at);
  assert.equal(none.floors, 5); assert.equal(none.floorH, 3); assert.equal(none.eaveH, 15);
});
