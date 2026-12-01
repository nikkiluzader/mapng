// Raw failures turned into plain reasons (services/errorText.js).
import test from 'node:test';
import assert from 'node:assert/strict';
test('Windows refusing to start the helper program is recognised (reports MR-HJ3MPX, MR-RYBVAC, MR-V82NW6)', async () => {
  const { isHelperBlocked } = await import('../services/errorText.js');
  assert.ok(isHelperBlocked('spawn EPERM'));
  assert.ok(isHelperBlocked("Error invoking remote method 'terrain:generate': Error: spawn EPERM"));
  assert.ok(isHelperBlocked('could not start terrain generation (C:\\MapNG\\resources\\node\\node.exe): spawn UNKNOWN'));
  assert.ok(!isHelperBlocked('EPERM: operation not permitted, unlink'), 'a file BeamNG holds is another matter');
});
