import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unpavedSurface, plazaSurface } from '../services/plazas.js';
test('unpaved surfaces are no paving; paved and unknown ones are', () => {
  for (const s of ['dirt', 'grass', 'gravel', 'sand', 'ground', 'Earth ']) assert.equal(unpavedSurface(s), true, s);
  for (const s of ['sett', 'paving_stones', 'asphalt', 'unhewn_cobblestone', '', undefined, 'tartan']) assert.equal(unpavedSurface(s), false, String(s));
  assert.equal(plazaSurface('unhewn_cobblestone'), 'cobble');
});
