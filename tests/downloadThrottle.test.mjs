import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBucket, throttledResponse, bucketFromEnv } from '../desktop/runner/throttle.mjs';

// Setup > Downloads and storage: the download speed limit (desktop runners, desktop/runner/throttle.mjs).

test('the bucket lets a second of bytes through at once, then makes the rest wait at the rate', async () => {
  let clock = 0; const waits = [];
  const b = makeBucket(1000, { now: () => clock, wait: async (ms) => { waits.push(ms); clock += ms; } });
  await b.take(1000);
  assert.deepEqual(waits, [], 'the first second is saved up');
  await b.take(500);
  assert.equal(Math.round(waits[0]), 500, 'half a second for 500 more bytes at 1000/s');
  clock += 2000; waits.length = 0;
  await b.take(3000);
  assert.equal(Math.round(waits[0]), 2000, 'a big chunk: one second saved up, two waited for');
});

test('a throttled body arrives whole, with its status and headers', async () => {
  const bytes = new Uint8Array(4096).map((_, i) => i % 251);
  const res = new Response(bytes, { status: 203, headers: { 'content-type': 'application/x-test' } });
  const out = throttledResponse(res, makeBucket(1e9));
  assert.equal(out.status, 203);
  assert.equal(out.headers.get('content-type'), 'application/x-test');
  assert.deepEqual(new Uint8Array(await out.arrayBuffer()), bytes);
});

test('no limit set: no bucket, and responses pass untouched', () => {
  assert.equal(bucketFromEnv({}), null);
  assert.equal(bucketFromEnv({ MAPNG_DOWNLOAD_KBPS: '0' }), null);
  assert.equal(bucketFromEnv({ MAPNG_DOWNLOAD_KBPS: '2048' }).rate, 2048 * 1024);
  const res = new Response('x');
  assert.equal(throttledResponse(res, null), res);
});
