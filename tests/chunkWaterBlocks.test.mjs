// A chunk's lake blocks are cut to its core: a block bigger than the seam's margin, its middle in the next chunk,
// left a hole in a reservoir (2026-12-16).
import test from 'node:test';
import assert from 'node:assert/strict';
import { toNDJSON } from '../services/beamngLevelFiles.js';
import { exportState } from '../services/beamngExportState.js';

test('a chunk cuts a lake block to its core and keeps the part inside, whatever its middle', () => {
  // a 2304 px chunk at 1 m, its core pixels 128..2176 across and 0..2048 down: world x -1024..1024, y -896..1152
  const core = [128, 0, 2176, 2048]; const N = 2304;
  exportState.chunkOwns = (x, y) => { const px = x + N / 2; const py = N / 2 - y; return px >= core[0] && px < core[2] && py >= core[1] && py < core[3]; };
  exportState.chunkOwnsSpec = { core, N, sq: 1 };
  try {
    const block = (name, cx, cy, sx, sy) => ({ class: 'WaterBlock', name, position: [cx, cy, 80], scale: [sx, sy, 12] });
    const out = toNDJSON([
      block('inside', 0, 0, 100, 100),
      block('middle_outside', 1100, 0, 400, 100),   // x 900..1300: the part up to the seam stays
      block('all_outside', 1300, 0, 100, 100),
      { class: 'TSStatic', name: 'prop_outside', position: [1100, 0, 0] },
    ]).trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(out.map((o) => o.name), ['inside', 'middle_outside']);
    assert.deepEqual(out[0].scale, [100, 100, 12]);
    const m = out[1];
    assert.ok(Math.abs(m.position[0] - m.scale[0] / 2 - 900) < 1e-6, 'its inner edge where it was');
    assert.ok(Math.abs(m.position[0] + m.scale[0] / 2 - 1024.25) < 1e-6, 'its outer edge at the seam, a quarter metre over');
    assert.equal(m.position[2], 80);
  } finally { exportState.chunkOwns = null; exportState.chunkOwnsSpec = null; }
});
