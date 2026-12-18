import test from 'node:test';
import assert from 'node:assert/strict';
import { composeTerrain } from '../services/structures/terrainCompose.js';
import { findSideArms } from '../services/structures/sideArms.js';
import { generateDecalRoads } from '../services/beamngDecalRoads.js';
import { SCENE_SQUARE_SIZE as SQ, sceneTerrain, sceneWay } from './helpers/structureScenes.mjs';

// thecoachtoma, Kaunas, Parodos g. (Discord 2026-12-17, "bumps on lidar"): a main road down a 7.5 % hill, four lanes
// becoming five (the fifth on one side, the way's line kept between the directions: placement), a short driveway at
// the joint and another a little further on, which cuts the placed way into two drawn pieces.
const GRADE = 0.075;
const scene = () => {
  const td = sceneTerrain((x) => 200 - GRADE * x, [
    sceneWay(1, [[-300, 0], [-150, 0], [0, 0]], { highway: 'primary', name: 'Hill', lanes: '4' }),
    sceneWay(2, [[0, 0], [30, 0], [150, 0], [300, 0]], { highway: 'primary', name: 'Hill', lanes: '5', 'lanes:forward': '3', 'lanes:backward': '2', 'placement:forward': 'left_of:1' }),
    sceneWay(3, [[0, 0], [0, 19]], { highway: 'service', service: 'driveway' }),
    sceneWay(4, [[30, 0], [30, -19]], { highway: 'service', service: 'driveway' }),
  ]);
  const log = console.log; const lines = []; console.log = (...a) => lines.push(a.join(' '));
  let g; let composed;
  try {
    g = generateDecalRoads(td, SQ, { structureSolver: 'v2' }).structureGraph;
    composed = composeTerrain(g, { heightMap: td.heightMap, width: td.width, height: td.height, worldSize: td.width * SQ, minHeight: td.minHeight, skip: g.shaping?.skip || null });
  } finally { console.log = log; }
  return { g, composed, lines };
};

test('a placed way drawn in several pieces: each station of the road graph moved once', () => {
  const { g, lines } = scene();
  // (three forward lanes of 3 m on the right of the line, two backward on its left: the middle 1.5 m right of it.
  // Moved once per drawn piece, it lay 3 m off)
  let seen = 0;
  for (const e of g.edges) {
    if (!String(e.wayId).startsWith('2')) continue;
    for (let i = 0; i < e.y.length; i++) { seen++; assert.ok(Math.abs(Math.abs(e.y[i]) - 1.5) < 0.3, `a station of the placed way at y ${e.y[i].toFixed(2)} (x ${e.x[i].toFixed(1)})`); }
  }
  assert.ok(seen > 6);
  assert.ok(lines.some((l) => /Placement: .*1 of 1 placed way\(s\) drawn in several pieces/.test(l)), 'logged');
});

test('a main road down a hill, a lane beginning on one side at a driveway: no shelf or step across its lanes', () => {
  const { composed } = scene();
  // along the mapped line and along two lanes: every metre falls as the hill does
  for (const y of [0, -4, 4]) {
    let worst = 0; let at = 0;
    for (let x = -20; x < 50; x += 1) {
      const fall = composed.heightAt(x, y) - composed.heightAt(x + 1, y);
      if (Math.abs(fall - GRADE) > worst) { worst = Math.abs(fall - GRADE); at = x; }
    }
    assert.ok(worst < 0.04, `at y ${y}: the ground falls ${(worst * 100).toFixed(0)} cm more or less than the hill over the metre from x ${at}`);
  }
});

test('a short side road still under a wide through road\'s lanes at its middle is a side road all the same', () => {
  // a driveway 12 m long ending on a road 20 m wide: its middle is still under the lanes
  const edge = (x, y, half) => { const s = [0]; for (let i = 1; i < x.length; i++) s.push(s[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1])); return { x: Float64Array.from(x), y: Float64Array.from(y), s: Float64Array.from(s), half }; };
  const edges = [edge([-60, -40, -20, 0], [0, 0, 0, 0], 10), edge([0, 20, 40, 60], [0, 0, 0, 0], 10), edge([0, 0, 0, 0, 0], [0, 3, 6, 9, 12], 2)];
  const graph = { edges, nodes: new Map([['n', { edges: [{ edge: 0, end: 1 }, { edge: 1, end: 0 }, { edge: 2, end: 0 }] }]]) };
  const arms = findSideArms(graph);
  assert.equal(arms.length, 1);
  assert.equal(arms[0].edge, 2); assert.equal(arms[0].under, 2, 'up to its last station before its middle');
  assert.equal(arms.shortArms, 1);
});
