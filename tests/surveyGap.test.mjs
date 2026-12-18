// The chosen elevation source missing on part of a map: retries on the Polish survey's requests, and the map saying
// how much of it is the global 30 m (an 8192 map came out wholly on 30 m with every report line naming the survey).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchRetrying } from '../services/kron86.js';
import { surveyGapWorthTelling, SURVEY_MOSTLY_MISSING } from '../services/surveyGap.js';
import { surveyGapNote } from '../services/beamngExportReport.js';
import { blendGapFillIntoHoles } from '../services/resamplerWorker.js';

test('a request the network drops is tried again, twice, then given up', async () => {
  let calls = 0; const waited = [];
  const flaky = async () => { calls++; if (calls < 3) throw new TypeError('fetch failed: net::ERR_NETWORK_CHANGED'); return { ok: true, status: 200 }; };
  const r = await fetchRetrying('/x', {}, { fetchFn: flaky, sleep: async (ms) => { waited.push(ms); } });
  assert.equal(r.status, 200); assert.equal(calls, 3); assert.deepEqual(waited, [2000, 6000]);
  calls = 0;
  await assert.rejects(fetchRetrying('/x', {}, { fetchFn: async () => { calls++; throw new TypeError('down'); }, sleep: async () => {} }), /down/);
  assert.equal(calls, 3, 'the first try and two more');
});

test('a server\'s answer is never retried, and a cancel stops at once', async () => {
  let calls = 0;
  const r = await fetchRetrying('/x', {}, { fetchFn: async () => { calls++; return { ok: false, status: 503 }; }, sleep: async () => {} });
  assert.equal(r.status, 503); assert.equal(calls, 1);
  const c = new AbortController(); c.abort(); calls = 0;
  await assert.rejects(fetchRetrying('/x', { signal: c.signal }, { fetchFn: async () => { calls++; throw new DOMException('Aborted', 'AbortError'); }, sleep: async () => {} }));
  assert.equal(calls, 1);
});

test('the user is told when sheets failed or nearly all of the map is missing, not for a strip of sea', () => {
  assert.equal(surveyGapWorthTelling({ surveyGap: { filled: 0, total: 100, share: 0 } }), false);
  assert.equal(surveyGapWorthTelling({ surveyGap: { filled: 30, total: 100, share: 0.3 } }), false, 'a coast: sea has no survey');
  assert.equal(surveyGapWorthTelling({ surveyGap: { filled: 30, total: 100, share: 0.3 }, kron86Sheets: { wanted: 20, read: 14, failed: ['M-33-44-A-b-1-2'], yearsUnread: [] } }), true);
  assert.equal(surveyGapWorthTelling({ surveyGap: { filled: 30, total: 100, share: 0.3 }, kron86Sheets: { wanted: 20, read: 20, failed: [], yearsUnread: [2023] } }), true);
  assert.equal(surveyGapWorthTelling({ surveyGap: { filled: 100, total: 100, share: 1 } }), true);
  assert.ok(SURVEY_MOSTLY_MISSING > 0.5);
});

test('the report\'s elevation line says what the source did not cover', () => {
  assert.equal(surveyGapNote({ surveyGap: { filled: 0, total: 100, share: 0 } }), '');
  assert.equal(surveyGapNote({}), '');
  const all = surveyGapNote({ surveyGap: { filled: 100, total: 100, share: 1 } });
  assert.match(all, /100% of the map had no heights in it and is the global 30 m/); assert.match(all, /shaped as 30 m terrain/);
  const some = surveyGapNote({ surveyGap: { filled: 30, total: 100, share: 0.3 }, kron86Sheets: { wanted: 20, read: 14, failed: ['a', 'b'], yearsUnread: [2023] } });
  assert.match(some, /30% of the map/); assert.match(some, /14 of 20 survey sheets read, 2 failed \(a, b\)/); assert.match(some, /the index of 2023 could not be read/);
});

test('the gap fill counts the grid points it filled', () => {
  const N = -99999; const h = new Float32Array([1, N, N, 4]); const fill = new Float32Array([9, 2, 3, 9]);
  const r = blendGapFillIntoHoles(h, fill, 2, 2, N);
  assert.equal(r.filled, 2); assert.equal(r.holes, 2);
});
