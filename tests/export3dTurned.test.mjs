// The 3D preview and the 3D model export place map features in a turned map's own frame (services/export3d.js):
// they used the north-up box round it, so every object stood off its ground (a user's report, 2026-11-30).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createOSMGroup, SCENE_SIZE, computeMetersPerUnit } from '../services/export3d.js';
import { frameBounds, frameUV, offsetLatLng } from '../services/mapFrame.js';

const C = { lat: 54.9235, lng: 23.9762 };
const N = 64;
const level = (angle, building) => ({
  bounds: frameBounds(C, 512, 512, angle), width: N, height: N, heightMap: new Float32Array(N * N).fill(10), minHeight: 10, maxHeight: 10,
  osmFeatures: [{ id: 1, type: 'building', tags: { building: 'yes', height: '9' }, geometry: building }],
});
// a 20 m square building whose middle is 120 m east and 80 m north of the map's middle
const ring = [[-10, -10], [10, -10], [10, 10], [-10, 10], [-10, -10]].map(([x, y]) => offsetLatLng(C, 120 + x, 80 + y));
const middleOf = (group) => { const box = new THREE.Box3().setFromObject(group); return box.getCenter(new THREE.Vector3()); };

for (const angle of [0, 30, -70]) {
  test(`a building stands where the map's frame has it, turned ${angle} degrees`, () => {
    const data = level(angle, ring);
    const group = createOSMGroup(data, {});
    const m = middleOf(group);
    const { u, v } = frameUV(data.bounds, offsetLatLng(C, 120, 80).lat, offsetLatLng(C, 120, 80).lng);
    const want = { x: u * SCENE_SIZE - SCENE_SIZE / 2, z: v * SCENE_SIZE - SCENE_SIZE / 2 };
    const metre = SCENE_SIZE / 512;
    assert.ok(Math.abs(m.x - want.x) < 0.5 * metre && Math.abs(m.z - want.z) < 0.5 * metre, `middle ${m.x.toFixed(2)}, ${m.z.toFixed(2)} against ${want.x.toFixed(2)}, ${want.z.toFixed(2)}`);
    // (and the scene's scale is the map's own width, not the box round a turned map)
    assert.ok(Math.abs(computeMetersPerUnit({ bounds: data.bounds, width: N }) - 512 / SCENE_SIZE) < 1e-6 * 512);
  });
}
