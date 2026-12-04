// The dead man's switch (decision 2026-12-04): its timeline (worker-dms/index.js) and the site's side
// (worker/dms.js): the handoff page stays hidden until the switch has triggered.
import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, run } from '../worker-dms/index.js';
import { DMS_FILE_RE, handleDmsPage, handleStatus, recordAdminCheckin } from '../worker/dms.js';

const DAY = 86400000;
const T0 = Date.parse('2026-01-01T00:00:00Z');
const iso = (d) => new Date(T0 + d * DAY).toISOString();

function bucket(files = {}) {
  const store = new Map(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return {
    store,
    async get(k) { return store.has(k) ? { body: store.get(k), text: async () => store.get(k), json: async () => JSON.parse(store.get(k)) } : null; },
    async put(k, v) { store.set(k, String(v)); },
  };
}
const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', ...headers } });

test('silence: reminders at 60, 75 and 85 days, the contact at 85, the trigger at 90, each once', () => {
  let s = { armed_at: iso(0), reminders: {} };
  const seen = [];
  for (let d = 0; d <= 120; d++) {
    const r = decide(s, { admin: null, github: null }, T0 + d * DAY + 3600e3);
    if (r.actions.length) seen.push(`${d}:${r.actions.join(',')}`);
    s = r.next;
  }
  assert.deepEqual(seen, ['60:remind-60', '75:remind-75', '85:remind-85,contact', '90:trigger']);
  assert.ok(s.triggered_at);
});

test('a check-in starts the count over; after a trigger it resets the switch', () => {
  let s = { armed_at: iso(0), reminders: {} };
  for (let d = 0; d <= 62; d++) s = decide(s, {}, T0 + d * DAY).next;
  assert.ok(s.reminders[60]);
  s = decide(s, { github: iso(63) }, T0 + 63 * DAY + 1).next;
  assert.deepEqual(s.reminders, {});
  assert.equal(s.last_source, 'github');
  for (let d = 64; d <= 160; d++) s = decide(s, { github: iso(63) }, T0 + d * DAY + 1).next;
  assert.ok(s.triggered_at);
  const r = decide(s, { github: iso(63), admin: iso(161) }, T0 + 161 * DAY + 1);
  assert.deepEqual(r.actions, ['reset']);
  assert.equal(r.next.triggered_at, null);
});

test('a source that does not answer keeps its last known time (a GitHub outage is not silence)', async () => {
  const OSM_TILES = bucket({ 'ops/dms/state.json': { armed_at: iso(0), reminders: {}, checkins: { github: iso(100) } } });
  const sent = [];
  const env = { OSM_TILES, MAIL: { send: async (m) => sent.push(m) }, MAIL_TO: 'dev@example.com', MAIL_FROM: 'r@example.com', GITHUB_REPO: 'x/y', GITHUB_USER: 'x' };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('down', { status: 503 });
  try {
    const r = await run(env, T0 + 120 * DAY);
    assert.equal(r.source, 'github');
    assert.equal(r.days, 20);
    assert.deepEqual(r.actions, []);
  } finally { globalThis.fetch = realFetch; }
});

test('/dms is hidden until the switch triggers, then serves only its own files', async () => {
  const files = { 'ops/dms/site/index.html': '<h1>guide</h1>', 'ops/dms/state.json': { triggered_at: null } };
  const env = { OSM_TILES: bucket(files) };
  const get = (p) => handleDmsPage(new Request(`https://mapng.com${p}`), new URL(`https://mapng.com${p}`), env);
  assert.equal((await get('/dms/')).status, 404);
  assert.equal((await (await handleStatus(null, env, json)).json()).mia, false);
  env.OSM_TILES.store.set('ops/dms/state.json', JSON.stringify({ triggered_at: iso(90) }));
  const page = await get('/dms/');
  assert.equal(page.status, 200);
  assert.equal(await page.text(), '<h1>guide</h1>');
  assert.match(page.headers.get('Content-Security-Policy'), /default-src 'none'/);
  assert.equal((await get('/dms')).status, 302);
  for (const bad of ['/dms/../state.json', '/dms/%2e%2e/state.json', '/dms/sub/x.html', '/dms/.env', '/dms/state.json.exe']) assert.equal((await get(bad)).status, 404, bad);
  const status = await (await handleStatus(null, env, json)).json();
  assert.deepEqual(status, { mia: true, since: iso(90), page: 'https://mapng.com/dms' });
  assert.ok(!DMS_FILE_RE.test('../x.html'));
});

test('a dashboard visit records a check-in, at most once an hour', async () => {
  const env = { OSM_TILES: bucket() };
  await recordAdminCheckin(env, T0);
  assert.equal(JSON.parse(env.OSM_TILES.store.get('ops/dms/checkin-admin.json')).at, iso(0));
  await recordAdminCheckin(env, T0 + 60e3);
  assert.equal(JSON.parse(env.OSM_TILES.store.get('ops/dms/checkin-admin.json')).at, iso(0));
  await recordAdminCheckin(env, T0 + 2 * 3600e3);
  assert.equal(JSON.parse(env.OSM_TILES.store.get('ops/dms/checkin-admin.json')).at, new Date(T0 + 2 * 3600e3).toISOString());
});
