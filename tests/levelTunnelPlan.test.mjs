// levelTunnelPlan.js: a long tunnel's line worked out once for a chunked level.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planLevelTunnels, tunnelsCutBy, verdictWindows } from '../services/levelTunnelPlan.js';
import { metresPerDegree } from '../services/mapFrame.js';

const center = { lat: 46.5, lng: 8.0 }; const k = metresPerDegree(center.lat);
const at = (x, y) => ({ lat: center.lat + y / k.lat, lng: center.lng + x / k.lng });
const way = (pts, tags = { tunnel: 'yes', highway: 'primary' }, type = 'road') => ({ type, tags, geometry: pts.map(([x, y]) => at(x, y)) });
// the ground: 1000 m at the west portal, 1060 m at the east one, a mountain of 1800 m between
const groundAt = (lat, lng) => { const x = (lng - center.lng) * k.lng; return Math.abs(x) > 1400 ? (x < 0 ? 1000 : 1060) : 1800; };

test('a tunnel of several ways is one line from portal to portal, at the straight grade between them', () => {
  const plan = planLevelTunnels([way([[-1500, 0], [-500, 0]]), way([[500, 0], [-500, 0]]), way([[500, 0], [1500, 0]]), way([[-1500, 50], [1500, 50]], { highway: 'primary' })], { center, groundAt });
  assert.equal(plan.tunnels.length, 1);
  assert.ok(Math.abs(plan.tunnels[0].length - 3000) < 0.01);
  const mid = at(0, 0); const quarter = at(-750, 1);
  assert.ok(Math.abs(plan.zAt(mid.lat, mid.lng) - 1030) < 0.05, 'the middle, under 770 m of mountain: on the line, not near the surface');
  assert.ok(Math.abs(plan.zAt(quarter.lat, quarter.lng) - 1015) < 0.05);
  // beside the tunnel (the open road 50 m north), or nowhere near: no plan
  const beside = at(0, 50); assert.equal(plan.zAt(beside.lat, beside.lng), null);
});

test('a tunnel cut at the level’s edge, a bridge, a short stub and another layer are left to the chunks', () => {
  const inLevel = (lat, lng) => Math.abs((lng - center.lng) * k.lng) < 1450;
  const cut = planLevelTunnels([way([[-1500, 0], [1500, 0]])], { center, groundAt, inLevel });
  assert.equal(cut.tunnels.length, 0);
  const none = planLevelTunnels([way([[-100, 0], [100, 0]], { tunnel: 'yes', bridge: 'yes' }), way([[-100, 9], [100, 9]], { tunnel: 'building_passage' }), way([[0, 20], [30, 20]])], { center, groundAt, minLength: 100 });
  assert.equal(none.tunnels.length, 0);
  // two tunnels on different layers meeting end to end are two lines; a road and a railway never chain
  const two = planLevelTunnels([way([[-1500, 0], [0, 0]], { tunnel: 'yes', layer: '-1' }), way([[0, 0], [1500, 0]], { tunnel: 'yes', layer: '-2' }), way([[-1500, 90], [1500, 90]], { tunnel: 'yes', railway: 'rail' }, 'railway')], { center, groundAt });
  assert.equal(two.tunnels.length, 3);
});

test('a tunnel a chunk’s grid cuts is found, and gets a window that holds it whole with its approaches', () => {
  const ways = [{ ...way([[-900, 0], [900, 0]]), id: '11' }, { ...way([[-600, 700], [-400, 700]]), id: '12' }, { ...way([[-900, -600], [-700, -600]]), id: '13' }];
  const plan = planLevelTunnels(ways, { center, groundAt });
  assert.equal(plan.tunnels.length, 3);
  // four chunk windows of 1128 m meeting at the centre with 128 m overlaps
  const windows = [[-1000, -1000], [-128, -1000], [-1000, -128], [-128, -128]].map(([x0, y0]) => ({ x0, y0, x1: x0 + 1128, y1: y0 + 1128 }));
  const cut = tunnelsCutBy(plan.tunnels, windows);
  // the long one crosses the seam; the other two lie whole in the one window that reaches them
  assert.deepEqual(cut.map((t) => t.ids[0]), ['11']);
  // (a tunnel that ends inside one window's overlap is cut by the other)
  const edge = planLevelTunnels([{ ...way([[-400, 300], [-50, 300]]), id: '14' }], { center, groundAt });
  assert.equal(tunnelsCutBy(edge.tunnels, windows).length, 1);
  const wins = verdictWindows(cut, { reachM: 350, maxM: 4096, lo: -1300, hi: 3000 });
  assert.equal(wins.length, 1);
  const w = wins[0];
  assert.ok(w.size >= 2500 && w.size <= 2501, 'the tunnel\'s 1800 m and 350 m at each end');
  // (centred it would start at -1250 on both axes: it stays on the map, and still holds the tunnel with its reach)
  assert.ok(w.x0 <= -900 - 350 && w.x0 + w.size >= 900 + 350, 'the tunnel and its approaches are inside');
  assert.ok(w.y0 >= -1300 && w.y0 + w.size <= 3000 && w.y0 <= -350 && w.y0 + w.size >= 350);
  // one too long for the largest window gets none; a shorter one inside another's window joins it
  const far = verdictWindows(cut, { reachM: 350, maxM: 2000 });
  assert.equal(far.length, 0); assert.equal(far.none.length, 1);
  const both = verdictWindows([...cut, ...edge.tunnels], { reachM: 350, maxM: 4096 });
  assert.equal(both.length, 1); assert.equal(both[0].tunnels.length, 2);
});

test('the level’s verdict: every piece of a tunnel left on the ground, or built on the whole solve’s own line', () => {
  const ways = [{ ...way([[-1500, 0], [0, 0]]), id: '21' }, { ...way([[0, 0], [1500, 0]]), id: '22' }, { ...way([[-1500, 400], [1500, 400]]), id: '23' }, { ...way([[-1500, 800], [1500, 800]]), id: '24' }];
  const plan = planLevelTunnels(ways, { center, groundAt });
  assert.equal(plan.tunnels.length, 3);
  assert.equal(plan.verdictForWays(['21_seg_0']), null, 'no verdict before a solve');
  // the solve: the first tunnel left (its pieces named as the export names them), the second built 12 m under the
  // straight grade, the third part built and part left
  const line = [[-1500, 400, 1000], [0, 400, 1018], [1500, 400, 1060]].map(([x, y, z]) => ({ ...at(x, y), z }));
  const n = plan.setVerdicts({
    built: [{ ids: ['23_seg_0'], kind: 'bored', line }, { ids: ['24_seg_0'], kind: 'bored', line: [] }],
    left: [{ ids: ['21_seg_0', '22_seg_1'], reason: 'a cut-and-cover box would dig 7.0 m' }, { ids: ['24_seg_1'], reason: 'short' }],
  });
  assert.equal(n, 2);
  const left = plan.verdictForWays(['22_seg_3']);
  assert.equal(left.built, false); assert.match(left.reason, /dig 7\.0 m/); assert.ok(Math.abs(left.length - 3000) < 0.01);
  assert.equal(plan.verdictForWays(['23']).built, true);
  assert.equal(plan.verdictForWays(['24']), null, 'part built and part left: no verdict');
  assert.equal(plan.verdictForWays(['99']), null);
  // the built one's height is the solve's own line, not the straight grade (1030 at the middle)
  const mid = at(0, 400); assert.ok(Math.abs(plan.zAt(mid.lat, mid.lng) - 1018) < 0.05);
  // ... and by way: the solve's height for that tunnel's ways only, null for another tunnel's or off its line
  assert.ok(Math.abs(plan.solvedZForWays(['23_seg_4'], mid.lat, mid.lng) - 1018) < 0.05);
  assert.equal(plan.solvedZForWays(['21'], mid.lat, mid.lng), null);
  const off = at(0, 430); assert.equal(plan.solvedZForWays(['23'], off.lat, off.lng), null);
  assert.equal(plan.verdictForWays(['23']).low, false);
  const q = at(-750, 400); assert.ok(Math.abs(plan.zAt(q.lat, q.lng) - 1009) < 0.05);
  // a tunnel without a solved line keeps the straight grade
  const other = at(0, 0); assert.ok(Math.abs(plan.zAt(other.lat, other.lng) - 1030) < 0.05);
  // only the tunnels a window was made for take its verdicts
  const p2 = planLevelTunnels(ways, { center, groundAt });
  assert.equal(p2.setVerdicts({ left: [{ ids: ['21'], reason: 'x' }, { ids: ['23'], reason: 'y' }], only: [p2.tunnels.find((t) => t.ids.includes('23'))] }), 1);
  assert.equal(p2.verdictForWays(['21']), null); assert.equal(p2.verdictForWays(['23']).built, false);
});

test('a tunnel the export never lays is planned but marked: it needs no verdict', () => {
  const ways = [{ ...way([[-900, 0], [900, 0]]), id: '31' }, { ...way([[-900, 300], [900, 300]], { tunnel: 'yes', highway: 'footway' }), id: '32' }];
  const plan = planLevelTunnels(ways, { center, groundAt, drawn: (f) => f.tags.highway !== 'footway' });
  assert.deepEqual(plan.tunnels.map((t) => [t.ids[0], t.drawn]), [['31', true], ['32', false]]);
  // (without the test every tunnel counts as laid)
  assert.ok(planLevelTunnels(ways, { center, groundAt }).tunnels.every((t) => t.drawn));
});
