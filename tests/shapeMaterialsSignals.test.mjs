import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// The signal heads' lamp material: West Coast USA's instanced 'trafficLight' (its palette lights the lamps the signal
// system switches). East Coast USA's pedestrian head binds a 'trafficLight' of its own (an animated cycle texture);
// a rebuild of public/beamng_shape_materials.json read it first and replaced the heads' own (2026-12-03). The
// pedestrian head ships its body material, eca_traffic_lights, beside it.
test('the signal heads keep West Coast USA\'s trafficLight; the pedestrian head\'s body material ships', () => {
  const lib = JSON.parse(fs.readFileSync(new URL('../public/beamng_shape_materials.json', import.meta.url), 'utf8')).prop_library;
  assert.ok(lib.trafficLight, 'trafficLight in the prop library set');
  assert.match(String(lib.trafficLight.Stages?.[0]?.baseColorMap), /instanced_trafficlight_lights/);
  assert.ok(lib.eca_traffic_lights, 'the pedestrian head\'s body material');
});
