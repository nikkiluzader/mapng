// The themed synthetic test levels (asked for by the user, 2026-11-24): one level per kind of situation, made by the
// same plumbing as the coverage level (scripts/coverage/buildCoverageArea.mjs, the asset and tag coverage):
//
//   roads       flat ground: lane counts changing 4 -> 3 -> 2 -> 1 -> 4, carriageway splits (eight kinds), a one-way pair, a dual carriageway with
//               slip roads, every junction shape, roundabouts from mini to two-lane, turn lanes at signals, curve
//               radii, every road class with each sidewalk option, tagged widths, every surface, a car park
//   structures  a gorge and a wide river valley bridged by every structure type, a viaduct, a rail bridge, road
//               overpasses on the flat, a footbridge; a ridge with short, long, curved, graded, rail, twin and forked tunnels
//   terrain     a 350 m mountain with a switchback pass to a saddle and a ridge road, a steep street grid on a hill
//               side, a straight road across rolling hills (cuts and embankments), a valley road along a river
//
//   sidewalks   every sidewalk rule and past fault, one 200 m plot each (scripts/coverage/sidewalkScene.mjs)
//
//   winter      Winter Wonderland (Setup > Extras): everything the extra changes, labelled (scripts/coverage/winterScene.mjs)
//
//   node scripts/coverage/testLevels.mjs <roads|structures|terrain|sidewalks|winter|all> [region]
//
// Writes scratch/levelprobe/data/test_<suite>_<region>/ like the coverage area: export it with
// scripts/sweep/exportArea.mjs, label it with scripts/coverage/addLabels.py, tour it with the coverage tour.
import fs from 'node:fs';
import path from 'node:path';

globalThis.location ||= { protocol: 'https:' };
const store = new Map(); globalThis.localStorage ||= { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const AREAS = process.env.MAPNG_AREAS || path.join(REPO, 'scratch/levelprobe/data');
import { REGIONS } from './buildCoverageArea.mjs';

// ── the plumbing: OSM elements on a local metre grid (x east, y north from the centre) ──
export function makeBuilder(regionKey, size) {
  const R = REGIONS[regionKey]; if (!R) throw new Error(`unknown region ${regionKey}`);
  const half = size / 2;
  const kx = 111320 * Math.cos((R.lat * Math.PI) / 180); const ky = 111320;
  const ll = (x, y) => ({ lat: R.lat + y / ky, lon: R.lng + x / kx });
  const bounds = { north: R.lat + half / ky, south: R.lat - half / ky, east: R.lng + half / kx, west: R.lng - half / kx };
  let nid = 1; let wid = 1;
  const nodes = new Map(); const elements = []; const placed = [];
  const node = (x, y, tags) => {
    const k = `${x.toFixed(2)},${y.toFixed(2)}`;
    let n = nodes.get(k);
    if (!n) { n = { type: 'node', id: nid++, ...ll(x, y) }; nodes.set(k, n); elements.push(n); }
    if (tags) n.tags = { ...(n.tags || {}), ...tags };
    return n;
  };
  const way = (pts, tags) => {
    const ns = pts.map(([x, y, t]) => node(x, y, t));
    const w = { type: 'way', id: wid++, nodes: ns.map((n) => n.id), geometry: ns.map((n) => ({ lat: n.lat, lon: n.lon })), tags };
    elements.push(w); return w;
  };
  const area = (cx, cy, w, h, tags) => way([[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2], [cx - w / 2, cy - h / 2]], tags);
  // (a straight run as nodes every `step` m, ends included)
  // (through: points on the line it must include exactly, where another way joins it: evenly spaced nodes missed
  // them, and roads that should meet crossed without a junction)
  const run = (x0, y0, x1, y1, step = 20, through = []) => {
    const L = Math.hypot(x1 - x0, y1 - y0); const n = Math.max(1, Math.round(L / step)); const pts = [];
    for (let i = 0; i <= n; i++) pts.push([x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]);
    const t = ([x, y]) => (((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / (L * L || 1));
    for (const p of through) { const tp = t(p); const near = pts.findIndex((q) => Math.abs(t(q) - tp) * L < step / 3); if (near > 0 && near < pts.length - 1) pts[near] = [p[0], p[1]]; else if (near < 0) pts.push([p[0], p[1]]); }
    return pts.sort((a, b) => t(a) - t(b));
  };
  const circle = (cx, cy, r, n = 24) => { const pts = []; for (let i = 0; i <= n; i++) { const a = (i / n) * 2 * Math.PI; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } pts[n] = pts[0]; return pts; };
  // (what the level holds, for the labels, the report and the tour: tour = [camera distance, yaw])
  const label = (what, x, y, tour = [60, 0]) => placed.push({ what, kind: 'structure', at: [Math.round(x), Math.round(y)], tour });
  // (a driver's view for the tour, not a label: the camera at eye height on the road at (x, y), looking along
  // `heading` (radians, 0 = east); find: 'down' onto a deck or road from above, 'up' onto a tunnel floor from below)
  // (fromZ: where a downward ray starts, just over the deck, so it cannot land on a pylon or a cable above it)
  const drive = (what, x, y, heading, find = 'down', fromZ = null) => placed.push({ what, kind: 'driver', at: [Math.round(x * 10) / 10, Math.round(y * 10) / 10], heading, find, ...(fromZ != null ? { fromZ } : {}) });
  // (along a polyline: the point and heading at a fraction of its length)
  const along = (pts, f) => {
    const seg = []; let L = 0;
    for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(l); L += l; }
    let d = f * L;
    for (let i = 1; i < pts.length; i++) {
      if (d <= seg[i - 1] || i === pts.length - 1) { const t = Math.min(1, d / (seg[i - 1] || 1)); const [ax, ay] = pts[i - 1]; const [bx, by] = pts[i]; return [ax + (bx - ax) * t, ay + (by - ay) * t, Math.atan2(by - ay, bx - ax)]; }
      d -= seg[i - 1];
    }
    return [...pts.at(-1), 0];
  };
  return { R, half, bounds, node, way, area, run, circle, label, drive, along, elements, placed };
}

export async function writeLevelArea({ name, size, b, heightAt, landCover, meta = {} }) {
  const dir = path.join(AREAS, name); fs.mkdirSync(dir, { recursive: true });
  const { parseOverpassResponse } = await import('../../services/osm.js');
  const features = parseOverpassResponse({ elements: b.elements }, b.bounds);
  fs.writeFileSync(path.join(dir, 'osm.json'), JSON.stringify(features));
  const half = size / 2;
  const h = new Float32Array(size * size);
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) h[r * size + c] = heightAt(c + 0.5 - half, half - (r + 0.5));
  for (const f of ['mh.f32', 't30.f32']) fs.writeFileSync(path.join(dir, f), Buffer.from(h.buffer));
  const lcN = Math.ceil(size / 10); const lc = new Uint8Array(lcN * lcN);
  for (let r = 0; r < lcN; r++) for (let c = 0; c < lcN; c++) lc[r * lcN + c] = landCover ? landCover((c + 0.5) * 10 - half, half - (r + 0.5) * 10) : 30;
  for (const f of ['landcover.bin', `landcover_${lcN}.bin`]) fs.writeFileSync(path.join(dir, f), Buffer.from(lc));
  const KINDS = ['palm', 'live_oak', 'oak', 'broadleaf', 'conifer', 'juniper', 'eucalyptus', 'olive', 'cypress', 'tropical'];
  fs.writeFileSync(path.join(dir, 'tree_mix.json'), JSON.stringify({ shares: Object.fromEntries(KINDS.map((k) => [k, 1 / KINDS.length])), records: 1000 }, null, 1));
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ name, center: { lat: b.R.lat, lng: b.R.lng }, size, mpp: 1, fetchBounds: b.bounds, bounds: b.bounds, gpxzSmooth: false, mh: { zoom: 17, metersPerPixel: 1, lidarFraction: 1, tiles: 0 }, synthetic: true, ...meta }, null, 1));
  fs.writeFileSync(path.join(dir, 'coverage_plan.json'), JSON.stringify({ name, placed: b.placed }, null, 1));
  if (fs.existsSync(path.join(dir, 'gametex.png'))) fs.unlinkSync(path.join(dir, 'gametex.png'));
  console.log(`${name}: ${features.length} features, ${b.placed.length} labelled situations -> ${path.relative(REPO, dir)}`);
}

// ── roads: flat, every road situation our rules handle ──
function roads(regionKey) {
  const SIZE = 2048; const b = makeBuilder(regionKey, SIZE); const { way, node, run, circle, label, area, drive } = b;
  const heightAt = () => 4;
  // 1. lane counts down and back up (y = 850): 4 -> 3 -> 2 -> 1 -> 4, one way per count, sharing their nodes
  {
    const steps = [[4, -900, -550], [3, -550, -300], [2, -300, -50], [1, -50, 200], [4, 200, 550]];
    for (const [lanes, x0, x1] of steps) {
      // (one road: the same name throughout, as mapped; a second one below with no name at all)
      way(run(x0, 850, x1, 850, 25), { highway: 'primary', lanes: String(lanes), name: 'Lane change road', ...(lanes === 1 ? { oneway: 'yes' } : {}) });
      way(run(x0, 790, x1, 790, 25), { highway: 'primary', lanes: String(lanes), ...(lanes === 1 ? { oneway: 'yes' } : {}) });
      label(`lanes=${lanes}${lanes === 1 ? ' oneway' : ''}`, (x0 + x1) / 2, 850, [55, 0]);
    }
    for (const x of [-550, -300, -50, 200]) label(`lane change at x=${x}`, x, 850, [45, 0]);
    label('unnamed lane change road', -200, 790, [60, 0]);
    // driver's views through each lane change, both roads, 40 m before it
    for (const x of [-550, -300, -50, 200]) { drive(`driver: lane change at x=${x}`, x - 40, 850, 0); drive(`driver: unnamed lane change at x=${x}`, x - 40, 790, 0); }
  }
  // 1b. carriageway splits (thecoachtoma's Kaunas junctions, 2026-11-24): a two-way road dividing into two one-way
  // carriageways, the northbound one to the east (right-hand traffic), drawn as OSM does: three ways sharing one node
  // on the road's centre line. East end of the level: x 600-950, y 640-950 and x 420-950, y -760 -> -440.
  {
    const split = (x, y0, what, trunk, north, south, { sep = 14, run: R = 40, ring = false, merge = false, spread = 0 } = {}) => {
      const ys = y0 + 120; const h = sep / 2;
      const off = (k) => (spread ? h + (k - R) * Math.tan((spread * Math.PI) / 180) : h);
      // the branches: off the centre line over R metres, then parallel (or on at the spread angle) for 100 m
      const eastPts = [[x, ys], [x + h * 0.15, ys + R * 0.3], [x + h * 0.6, ys + R * 0.65], [x + h, ys + R], [x + off(R + 100), ys + R + 100]];
      const westPts = eastPts.map(([px, py]) => [2 * x - px, py]);
      if (merge) {
        // (two carriageways joining into one road going north: the split turned upside down)
        // (mirrored about the middle of the branches: they start apart in the south and meet at ym, the road on north)
        const mid = ys + R / 2 + 50; const flip = (pts) => pts.map(([px, py]) => [px, 2 * mid - py]); const ym = 2 * mid - ys;
        way(run(x, ym, x, ym + 120, 20), { highway: 'primary', lanes: '4', name: what });
        way(flip(eastPts).reverse(), { highway: 'primary', oneway: 'yes', lanes: '2', name: what });
        way(flip(westPts), { highway: 'primary', oneway: 'yes', lanes: '2', name: what });
        label(`split: ${what}`, x, ym, [55, 0]);
        drive(`driver: ${what}, northbound joining`, x + h, ym - 50, Math.PI / 2);
        drive(`driver: ${what}, southbound out of the joined road`, x, ym + 60, -Math.PI / 2);
        return;
      }
      way(run(x, y0, x, ys, 20), { name: what, ...trunk });
      way(eastPts, { name: what, oneway: 'yes', ...north });
      if (!ring) way([...westPts].reverse(), { name: what, oneway: 'yes', ...south });
      else {
        // (into a roundabout: the branches end on its ring, entering at its south-east, leaving at its south-west)
        const yc = ys + R + 100 + 17.3; const pts = []; for (let i = 0; i <= 24; i++) { const a = (i / 24) * 2 * Math.PI; pts.push([x + 20 * Math.cos(a), yc + 20 * Math.sin(a)]); } pts[24] = pts[0];
        way(pts, { highway: north.highway || 'primary', junction: 'roundabout', lanes: '2', name: `${what} roundabout` });
        eastPts[eastPts.length - 1] = [x + 10, yc - 17.32]; westPts[westPts.length - 1] = [x - 10, yc - 17.32];
        for (const ang of [0, 90, 180]) { const a2 = (ang * Math.PI) / 180; way([[x + 20 * Math.cos(a2), yc + 20 * Math.sin(a2)], [x + 60 * Math.cos(a2), yc + 60 * Math.sin(a2)]], { highway: 'secondary', name: `${what} arm ${ang}` }); }
        way([...westPts].reverse(), { name: what, oneway: 'yes', ...south });
      }
      label(`split: ${what}`, x, ys, [55, 0]);
      drive(`driver: ${what}, approaching the split`, x + 2, ys - 50, Math.PI / 2);
      drive(`driver: ${what}, on the northbound branch`, x + h, ys + R + 20, Math.PI / 2);
      drive(`driver: ${what}, southbound through the split`, x - h, ys + R + 40, -Math.PI / 2);
    };
    const P4 = { highway: 'primary', lanes: '4' }; const O2 = { highway: 'primary', lanes: '2' };
    split(620, 640, 'Split 4 to 2+2', P4, O2, O2);
    split(710, 640, 'Split 2 to 1+1', { highway: 'residential' }, { highway: 'residential', lanes: '1' }, { highway: 'residential', lanes: '1' }, { sep: 8, run: 30 });
    split(810, 640, 'Split 6 to 3+3', { highway: 'trunk', lanes: '6' }, { highway: 'trunk', lanes: '3' }, { highway: 'trunk', lanes: '3' }, { sep: 22, run: 60 });
    split(910, 640, 'Split 3 to 2+1', { highway: 'secondary', lanes: '3', 'lanes:forward': '2', 'lanes:backward': '1' }, { highway: 'secondary', lanes: '2' }, { highway: 'secondary', lanes: '1' }, { sep: 12 });
    split(480, -760, 'Split before a roundabout', P4, O2, O2, { sep: 14, run: 40, ring: true });
    split(620, -760, 'Carriageways joining', P4, O2, O2, { merge: true });
    split(760, -760, 'Fork at 40 degrees (a junction)', P4, O2, O2, { sep: 4, run: 6, spread: 40 });
    split(900, -760, 'Split 4 to 2+3 (lanes not adding up)', P4, O2, { highway: 'primary', lanes: '3' });
    // one-way roads forking and merging, their lanes shared out (thecoachtoma: "it's 4 lanes to 4 lanes total"): the
    // left branch takes the left lanes, the right one the right lanes. x 180-400, y -545 -> -305.
    const fork = (x, y0, what, trunkLanes, leftLanes, rightLanes, { merge = false, turn = null } = {}) => {
      const ys = y0 + 90; const sep = 18; const R = 40;
      const right = [[x, ys], [x + 1.5, ys + R * 0.35], [x + sep / 2 * 0.7, ys + R * 0.75], [x + sep / 2, ys + R], [x + sep / 2, ys + R + 60]];
      const left = right.map(([px, py]) => [2 * x - px, py]);
      const T = { highway: 'primary', oneway: 'yes', name: what };
      if (!merge) {
        way(run(x, y0, x, ys, 20), { ...T, lanes: String(trunkLanes), ...(turn ? { 'turn:lanes': turn } : {}) });
        way(left, { ...T, lanes: String(leftLanes) }); way(right, { ...T, lanes: String(rightLanes) });
        label(`fork: ${what}`, x, ys, [55, 0]);
        drive(`driver: ${what}, before the fork`, x, ys - 45, Math.PI / 2);
        drive(`driver: ${what}, on the left branch`, x - sep / 2, ys + R + 20, Math.PI / 2);
      } else {
        // (two one-way roads coming together into one, going north)
        const top = ys + R + 60; const flip = (pts) => pts.map(([px, py]) => [px, ys + top - py]).reverse();
        way(flip(left), { ...T, lanes: String(leftLanes) }); way(flip(right), { ...T, lanes: String(rightLanes) });
        way(run(x, top, x, top + 50, 10), { ...T, lanes: String(trunkLanes) });
        label(`merge: ${what}`, x, top, [55, 0]);
        drive(`driver: ${what}, joining from the left`, x - sep / 2, top - 50, Math.PI / 2);
      }
    };
    fork(190, -545, 'Fork 4 to 2+2 (one-way)', 4, 2, 2, { turn: 'left|left|through|through' });
    fork(290, -545, 'Fork 3 to 2+1 (an exit lane)', 3, 2, 1);
    fork(390, -545, 'Merge 2+2 to 4 (one-way)', 4, 2, 2, { merge: true });
  }
  // 2. a one-way pair, 3 lanes each (y = 700, 680)
  way(run(-900, 700, 550, 700, 25), { highway: 'secondary', oneway: 'yes', lanes: '3', name: 'One-way east' });
  way(run(550, 670, -900, 670, 25), { highway: 'secondary', oneway: 'yes', lanes: '3', name: 'One-way west' });
  label('one-way pair, 3 lanes each', -200, 685, [70, 0]);
  // 3. a dual carriageway (y = 520 / 490) with slip roads to a cross road at x = 0
  {
    way(run(-900, 520, 900, 520, 30), { highway: 'trunk', oneway: 'yes', lanes: '2', name: 'Dual east' });
    way(run(900, 490, -900, 490, 30), { highway: 'trunk', oneway: 'yes', lanes: '2', name: 'Dual west' });
    way([[-300, 520], [-150, 560], [-20, 580]], { highway: 'trunk_link', oneway: 'yes', name: 'Off slip' });
    way([[20, 580], [150, 560], [300, 520]], { highway: 'trunk_link', oneway: 'yes', name: 'On slip' });
    way(run(-200, 580, 200, 580, 20), { highway: 'secondary', name: 'Slip road street' });
    label('dual carriageway', 600, 505, [70, 0]); label('off slip road', -150, 560, [60, 0]); label('on slip road', 150, 560, [60, 0]);
  }
  // 4. junction shapes (y = 300), 300 m apart
  {
    const y = 300; const arm = 90;
    // T with a stop sign on the minor arm
    way(run(-900, y, -700, y, 15, [[-800, y]]), { highway: 'secondary', name: 'T main' });
    way([[-800, y - arm], [-800, y - 8, { highway: 'stop' }], [-800, y]], { highway: 'residential', name: 'T minor' });
    label('T junction, stop', -800, y, [55, 0]);
    // crossroads with signals
    way(run(-600, y, -400, y, 15, [[-500, y]]), { highway: 'secondary', name: 'Cross EW' });
    way(run(-500, y - arm, -500, y + arm, 15, [[-500, y]]), { highway: 'secondary', name: 'Cross NS' });
    node(-500, y, { highway: 'traffic_signals' }); label('crossroads, signals', -500, y, [55, 0]);
    // offset (staggered) crossroads
    way(run(-300, y, -100, y, 15, [[-220, y], [-180, y]]), { highway: 'tertiary', name: 'Stagger main' });
    way([[-220, y - arm], [-220, y]], { highway: 'residential', name: 'Stagger south' });
    way([[-180, y], [-180, y + arm]], { highway: 'residential', name: 'Stagger north' });
    label('staggered crossroads', -200, y, [55, 0]);
    // Y junction (acute fork)
    way(run(0, y - arm, 0, y, 15), { highway: 'tertiary', name: 'Y stem' });
    way([[0, y], [35, y + 60], [70, y + 120]], { highway: 'tertiary', name: 'Y right' });
    way([[0, y], [-35, y + 60], [-70, y + 120]], { highway: 'tertiary', name: 'Y left' });
    label('Y fork', 0, y + 20, [55, 0]);
    // five-way
    for (let k = 0; k < 5; k++) { const a = (k / 5) * 2 * Math.PI + 0.3; way([[300, y], [300 + arm * Math.cos(a), y + arm * Math.sin(a)]], { highway: 'tertiary', name: `Five ${k}` }); }
    label('five-way junction', 300, y, [60, 0]);
    // skewed crossroads (30 degrees)
    way(run(500, y, 700, y, 15, [[600, y]]), { highway: 'secondary', name: 'Skew main' });
    way([[600 - 45, y - 78], [600, y], [600 + 45, y + 78]], { highway: 'residential', name: 'Skew minor' });
    label('skewed crossroads (60 degrees)', 600, y, [55, 0]);
  }
  // 5. roundabouts (y = 80): a mini node, a small one, a large one, a two-lane one, each with four arms
  {
    const y = 80; const arm = 80;
    way(run(-900, y, -700, y, 15, [[-800, y]]), { highway: 'residential', name: 'Mini EW' });
    way(run(-800, y - arm, -800, y + arm, 15, [[-800, y]]), { highway: 'residential', name: 'Mini NS' });
    node(-800, y, { highway: 'mini_roundabout' }); label('mini roundabout', -800, y, [45, 0]);
    drive('driver: towards the mini roundabout', -835, y - 1.8, 0);
    for (const [cx, r, tags, what] of [[-450, 15, { lanes: '1' }, 'small roundabout r=15 m'], [-50, 40, { lanes: '1' }, 'large roundabout r=40 m'], [400, 35, { lanes: '2' }, 'two-lane roundabout r=35 m']]) {
      const ring = circle(cx, y, r, 32);
      way(ring, { highway: 'secondary', junction: 'roundabout', oneway: 'yes', ...tags, name: what });
      for (const k of [0, 8, 16, 24]) { const [px, py] = ring[k]; const dx = px - cx; const dy = py - y; const L = Math.hypot(dx, dy); way([[px, py], [px + (dx / L) * arm, py + (dy / L) * arm]], { highway: 'secondary', name: `${what} arm` }); }
      label(what, cx, y, [r * 2.2 + 30, 0]);
      drive(`driver: into the ${what}`, cx - r - 45, y - 1.8, 0);
    }
  }
  // 6. turn lanes at a signalled junction (y = -150)
  {
    const y = -150;
    way(run(-900, y, -620, y, 20), { highway: 'primary', lanes: '3', 'turn:lanes:forward': 'left|through|right', 'lanes:forward': '3', 'lanes:backward': '1', name: 'Turn lane approach' });
    way(run(-620, y, -400, y, 20), { highway: 'primary', lanes: '2', name: 'Turn lane exit' });
    way(run(-620, y - 90, -620, y + 90, 15), { highway: 'secondary', name: 'Turn lane cross' });
    node(-620, y, { highway: 'traffic_signals' }); label('turn lanes: left|through|right', -700, y, [55, 0]);
    // a pedestrian crossing, zebra and signalled
    way(run(-300, y, 100, y, 20), { highway: 'secondary', name: 'Crossing street', sidewalk: 'both' });
    node(-200, y, { highway: 'crossing', crossing: 'zebra' }); way([[-200, y - 20], [-200, y], [-200, y + 20]], { highway: 'footway', footway: 'crossing', crossing: 'zebra' });
    node(0, y, { highway: 'crossing', crossing: 'traffic_signals' }); way([[0, y - 20], [0, y], [0, y + 20]], { highway: 'footway', footway: 'crossing', crossing: 'traffic_signals' });
    label('zebra crossing', -200, y, [40, 0]); label('signalled crossing', 0, y, [40, 0]);
    drive('driver: towards the zebra crossing', -230, y - 1.8, 0); drive('driver: towards the signalled crossing', -30, y - 1.8, 0);
    // a level crossing on a two-lane road
    way(run(300, y, 700, y, 20).map(([x, yy]) => [x, yy, x === 500 ? { railway: 'level_crossing' } : undefined]), { highway: 'secondary', name: 'Level crossing road' });
    way(run(500, y - 200, 500, y + 100, 20).map(([x, yy]) => [x, yy, yy === y ? { railway: 'level_crossing' } : undefined]), { railway: 'rail', name: 'Crossing line' });
    label('level crossing', 500, y, [40, 0]);
  }
  // 6b. a wide signalled junction mapped the way downtown streets often are (Cordova and King Street, St. Augustine;
  // thecoachtoma and the user, Discord 2026-12-03: mast poles in the junction, arms crossing): a two-way primary meeting
  // a one-way one, a skewed two-lane street across, a signal node on the junction and on three approaches, and a
  // signalled crosswalk just past it. Each corner should have one pole, off the asphalt.
  {
    const cx = 300; const cy = -330;
    way([[230, cy], [250, cy], [270, cy], [290, cy, { highway: 'traffic_signals' }], [cx, cy, { highway: 'traffic_signals' }]], { highway: 'primary', lanes: '2', name: 'Wide signals west (two-way)' });
    way([[cx, cy], [315, cy], [330, cy], [350, cy], [370, cy]], { highway: 'primary', lanes: '2', oneway: 'yes', name: 'Wide signals east (one-way)' });
    way([[285, -400], [290, -377], [295, -353], [297.5, -341.5, { highway: 'traffic_signals' }], [cx, cy], [302.5, -318.5, { highway: 'traffic_signals' }], [306, -300], [312, -260]], { highway: 'residential', lanes: '2', name: 'Wide signals cross (skewed)' });
    way([[315, cy - 12], [315, cy], [315, cy + 12]], { highway: 'footway', footway: 'crossing', crossing: 'traffic_signals' });
    node(315, cy, { highway: 'crossing', crossing: 'traffic_signals' });
    label('wide signalled junction, signals mapped on each approach', cx, cy, [60, 0]);
  }
  // 7. curves (y = -400): radii 30, 60, 120, 250 m as half circles off a straight
  {
    let x = -900; const y = -500;
    for (const r of [30, 60, 120, 200]) {
      const pts = []; for (let i = 0; i <= 24; i++) { const a = Math.PI - (i / 24) * Math.PI; pts.push([x + r + r * Math.cos(a), y + r * Math.sin(a)]); }
      way(pts, { highway: 'secondary', name: `Curve r=${r}` }); label(`curve radius ${r} m`, x + r, y + r, [r + 40, 0]);
      x += 2 * r + 60;
    }
  }
  // 8. road classes and sidewalks (y = -620): short parallel pieces, 40 m apart, each class, then sidewalk options
  {
    const classes = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'track', 'pedestrian', 'cycleway', 'footway', 'path', 'bridleway', 'steps'];
    classes.forEach((c, i) => { const x = -900 + i * 40; way(run(x, -700, x, -560, 20), { highway: c, ...(c === 'motorway' ? { oneway: 'yes' } : {}), name: `Class ${c}` }); label(`highway=${c}`, x, -630, [40, 0]); });
    ['both', 'left', 'right', 'no', 'separate'].forEach((s, i) => { const x = -200 + i * 50; way(run(x, -700, x, -560, 20), { highway: 'residential', sidewalk: s, name: `Sidewalk ${s}` }); label(`sidewalk=${s}`, x, -630, [40, 0]); });
    [4, 6, 8, 12].forEach((w, i) => { const x = 100 + i * 50; way(run(x, -700, x, -560, 20), { highway: 'tertiary', width: String(w), name: `Width ${w}` }); label(`width=${w}`, x, -630, [40, 0]); });
    [['yes', 'lit'], ['no', 'unlit']].forEach(([lit, what], i) => { const x = 350 + i * 50; way(run(x, -700, x, -560, 20), { highway: 'residential', lit, name: what }); label(`lit=${lit}`, x, -630, [40, 0]); });
  }
  // 9. surfaces (y = -820)
  ['asphalt', 'concrete', 'paving_stones', 'sett', 'cobblestone', 'gravel', 'fine_gravel', 'compacted', 'dirt', 'ground', 'grass', 'sand', 'unpaved'].forEach((s, i) => {
    const x = -900 + i * 45; way(run(x, -900, x, -760, 20), { highway: 'unclassified', surface: s, name: `Surface ${s}` }); label(`surface=${s}`, x, -830, [40, 0]);
  });
  // 10. a car park with aisles (y = -830, x = 400)
  {
    area(500, -830, 160, 100, { amenity: 'parking', parking: 'surface', name: 'Coverage car park' });
    for (const yy of [-860, -830, -800]) way(run(430, yy, 570, yy, 20), { highway: 'service', service: 'parking_aisle' });
    way([[500, -880], [500, -930]], { highway: 'service', name: 'Car park entrance' });
    label('car park with aisles', 500, -830, [90, 0]);
  }
  // 11. placement: where the mapped line lies across the lanes (x 620-950, y -60..200; thecoachtoma's Kaunas
  // junctions, 2026-11-25: a turn lane added beside the line, the line not moved; services/lanePlacement.js)
  {
    const P = { highway: 'primary', oneway: 'yes' };
    // A: a left-turn lane added, the line staying between the two through lanes (right_of:2 of 3)
    way(run(620, 200, 780, 200, 20), { ...P, lanes: '2', name: 'Placement A' });
    way(run(780, 200, 940, 200, 20), { ...P, lanes: '3', 'turn:lanes': 'left|through|through', placement: 'right_of:2', name: 'Placement A' });
    label('placement=right_of:2: a left-turn lane added, the line kept', 860, 200, [45, 0]);
    // B: a right-turn lane added (right_of:1 of 3)
    way(run(620, 140, 780, 140, 20), { ...P, lanes: '2', name: 'Placement B' });
    way(run(780, 140, 940, 140, 20), { ...P, lanes: '3', 'turn:lanes': 'through|through|right', placement: 'right_of:1', name: 'Placement B' });
    label('placement=right_of:1: a right-turn lane added', 860, 140, [45, 0]);
    // C: a two-way road gaining a forward lane on its right, the line on the divider
    way(run(620, 80, 780, 80, 20), { highway: 'primary', lanes: '2', name: 'Placement C' });
    way(run(780, 80, 940, 80, 20), { highway: 'primary', lanes: '3', 'lanes:forward': '2', 'lanes:backward': '1', 'placement:forward': 'left_of:1', name: 'Placement C' });
    label('placement:forward=left_of:1: a two-way road gains a forward lane', 860, 80, [45, 0]);
    // D: the line moving from the left lane to the right lane along the way
    way(run(620, 20, 940, 20, 20), { ...P, lanes: '2', 'placement:start': 'middle_of:1', 'placement:end': 'middle_of:2', name: 'Placement D' });
    label('placement:start=middle_of:1, placement:end=middle_of:2', 780, 20, [45, 0]);
    // E: a way mapped along its left lane all the way, beside an untagged one for comparison
    way(run(620, -40, 940, -40, 20), { ...P, lanes: '2', placement: 'middle_of:1', name: 'Placement E' });
    label('placement=middle_of:1: the road to the right of the line', 780, -40, [45, 0]);
    // G: placement=transition (thecoachtoma, 2026-11-27): a short way linking two ways whose placements do not line up,
    // its line running across the lanes. Drawn on its line it was a diagonal stub; joined to its neighbours' drawn
    // roads it runs straight on (left_of:1 puts the road 3.5 m right of its line, right_of:2 3.5 m left of its own)
    way(run(740, -100, 840, -100, 20), { ...P, lanes: '2', placement: 'left_of:1', name: 'Placement G' });
    way([[840, -100], [860, -107]], { ...P, lanes: '2', placement: 'transition', name: 'Placement G' });
    way(run(860, -107, 950, -107, 20), { ...P, lanes: '2', placement: 'right_of:2', name: 'Placement G' });
    label('placement=transition between left_of:1 and right_of:2: one straight road', 845, -103, [45, 0]);
    drive('driver: placement A, the turn lane opening', 700, 198.4, 0);
  }
  // 12. placement with tagged widths and signals (x 620-950, y -960..-780; thecoachtoma's Savanoriu pr., 2026-11-25)
  {
    // F: a two-way six-lane road (width 24) with its line in the middle of the innermost backward lane, a seventh lane
    // beside a bus stop (width 28): one lane added on the right, the left edge straight on. (Its tagged width was held
    // to the class cap, the lanes squeezed and the road moved sideways at the stop instead)
    const F = { highway: 'primary', name: 'Placement F', 'placement:backward': 'middle_of:1' };
    way(run(630, -900, 730, -900, 20), { ...F, lanes: '6', 'lanes:forward': '3', 'lanes:backward': '3', width: '24' });
    way(run(730, -900, 830, -900, 20), { ...F, lanes: '7', 'lanes:forward': '4', 'lanes:backward': '3', width: '28' });
    way(run(830, -900, 940, -900, 20), { ...F, lanes: '6', 'lanes:forward': '3', 'lanes:backward': '3', width: '24' });
    node(780, -921, { highway: 'bus_stop', name: 'Placement F stop' });
    label('placement:backward=middle_of:1, width 24 -> 28 (a bus stop lane) -> 24', 780, -900, [55, 0]);
    drive('driver: placement F, past the bus stop lane', 680, -903, 0);
    // G: a signalled junction: a one-way three-lane road mapped along its left edge (placement=left_of:1) crossing a
    // two-way road; the lights stand off both roads where they are drawn (they stood in the moved road)
    way(run(640, -820, 940, -820, 20, [[860, -820]]), { highway: 'secondary', lanes: '2', name: 'Placement G cross' });
    // (and a zebra crossing on it 30 m before the junction: the stop bar and the zebra centred on the drawn road, not
    // across its mapped line (thecoachtoma, Discord 2026-11-26))
    way(run(860, -880, 860, -790, 20, [[860, -850], [860, -820]]), { highway: 'secondary', oneway: 'yes', lanes: '3', width: '12', placement: 'left_of:1', name: 'Placement G' });
    node(860, -820, { highway: 'traffic_signals' });
    node(860, -850, { highway: 'crossing', crossing: 'uncontrolled', 'crossing:markings': 'zebra' });
    label('placement=left_of:1 at signals: the lights off the drawn road, stop bar and zebra on it', 860, -820, [55, 0]);
    // H: per-lane widths (width:lanes:forward / :backward), copied from thecoachtoma's two Savanoriu pr. pieces: four
    // lanes back, three on, the line in the middle of backward lane 2; on the second piece the left-turn lane (backward
    // lane 1, by the centre line) narrows from 3.6 to 2 m. The left edge runs straight on, the right side comes in 1.6 m
    const H = { highway: 'primary', name: 'Placement H', lanes: '7', 'lanes:backward': '4', 'lanes:forward': '3', 'placement:backward': 'middle_of:2', 'turn:lanes:backward': 'left|through|through|through', 'width:lanes:forward': '3.9|3.6|4' };
    way(run(630, -955, 740, -955, 20), { ...H, 'width:lanes:backward': '3.6|3.6|4|3.6' });
    way(run(740, -955, 840, -955, 20), { ...H, 'width:lanes:backward': '2|3.6|4|3.6' });
    label('width:lanes: lanes of 2 to 4 m, the line in backward lane 2 (Savanoriu pr.)', 740, -955, [55, 0]);
    // I: as wide on both sides of a joint but shifted one lane sideways (the left lane ends as a right lane begins), the
    // mapped line straight on: placement=left_of:2 into left_of:1. Eased over a lane-change run, not a step with grass in
    // it (thecoachtoma, Discord 2026-11-26)
    const I = { highway: 'secondary', oneway: 'yes', lanes: '3', name: 'Placement I' };
    way(run(-650, -930, -450, -930, 20), { ...I, placement: 'left_of:2' });
    way(run(-450, -930, -250, -930, 20), { ...I, placement: 'left_of:1' });
    label('the road shifting one lane sideways at a joint: eased over the run', -450, -930, [55, 0]);
    drive('driver: placement I, through the sideways shift', -560, -930, 0);
    // J: lane widths changing along one way, width:lanes:start / :end (thecoachtoma, Discord 2026-11-26: 6,198 and
    // 3,121 uses worldwide). J1, one-way, mapped along its left edge: the right lane widening from 3 to 5.5 m, the left
    // edge straight on. J2, two-way: one forward lane narrowing from 3.5 to 2.5 m (width:lanes:forward:start / :end)
    way(run(-650, -965, -250, -965, 20), { highway: 'secondary', oneway: 'yes', lanes: '3', placement: 'left_of:1', 'width:lanes:start': '3|3|3', 'width:lanes:end': '3|3|5.5', name: 'Lane widths J1' });
    label('width:lanes:start 3|3|3 -> :end 3|3|5.5, placement=left_of:1: the right lane widening', -450, -965, [55, 0]);
    way(run(0, -930, 400, -930, 20), { highway: 'secondary', lanes: '4', 'lanes:forward': '2', 'lanes:backward': '2', 'width:lanes:backward': '3.5|3.5', 'width:lanes:forward:start': '3.5|3.5', 'width:lanes:forward:end': '3.5|2.5', name: 'Lane widths J2' });
    label('width:lanes:forward:start 3.5|3.5 -> :end 3.5|2.5: a forward lane narrowing', 200, -930, [55, 0]);
    // K: a bus bay mapped as a lane that opens and closes beside a two-way road (thecoachtoma, Draugystes g., Discord
    // 2026-12-17): a third forward lane of 2.4 m opening from 0 over 8 m, held for 20 m, closing over 4 m (steep, as
    // mapped), the line on the centre (placement:forward=left_of:1). The road's drawn middle runs at a slant over the
    // two short pieces: every lane line had a hook at both ends of each, and a wedge of ground showed across the road
    // at their joints. Lines straight through, the kerb line stepping out and back, no wedge.
    {
      const K = { highway: 'secondary', name: 'Bus bay K', 'placement:forward': 'left_of:1', 'width:lanes:backward': '3|3' };
      way(run(-230, -930, -170, -930, 20), { ...K, lanes: '4', 'width:lanes:forward': '3|3' });
      way([[-170, -930], [-162, -930]], { ...K, lanes: '5', 'lanes:forward': '3', 'width:lanes:forward:start': '3|3|0', 'width:lanes:forward:end': '3|3|2.4' });
      way(run(-162, -930, -142, -930, 10), { ...K, lanes: '5', 'lanes:forward': '3', 'width:lanes:forward': '3|3|2.4' });
      way([[-142, -930], [-138, -930]], { ...K, lanes: '5', 'lanes:forward': '3', 'width:lanes:forward:start': '3|3|2.4', 'width:lanes:forward:end': '3|3|0' });
      way(run(-138, -930, -80, -930, 20), { ...K, lanes: '4', 'width:lanes:forward': '3|3' });
      node(-152, -939, { highway: 'bus_stop', name: 'Bus bay K stop' });
      label('a bus bay: a 2.4 m lane opening from 0 and closing to 0 (width:lanes:forward:start / :end)', -152, -930, [45, 0]);
      drive('driver: bus bay K, past the bay', -215, -931.5, 0);
    }
    // L (x -885..-770, y -402..-368): links with a mapped placement at a wide road's end (thecoachtoma, Pramones pr. at VI forto ziedas, Discord
    // 2026-12-17): a five-lane two-way road ending at a node, two lanes arriving beside its line on one side, one lane
    // leaving on the other, a traffic island between them. The leaving link stays north of its line (it was swung
    // across to the road's far edge, over the arriving lanes), the wide road keeps its width to the node.
    {
      const L = { oneway: 'yes', placement: 'left_of:1' };
      way(run(-840, -380, -770, -380, 20), { highway: 'primary', name: 'Placed links L', lanes: '5', 'lanes:forward': '2', 'lanes:backward': '3', 'placement:forward': 'left_of:1', 'width:lanes:forward': '3.6|3.6', 'width:lanes:backward': '3.6|3.6|3.6' });
      way([[-885, -402], [-870, -390], [-855, -383], [-840, -380]], { ...L, highway: 'primary_link', name: 'Placed links L in', lanes: '2', 'width:lanes': '3.6|3.6' });
      way([[-840, -380], [-855, -379], [-870, -375], [-885, -368]], { ...L, highway: 'primary_link', name: 'Placed links L out', lanes: '1', 'width:lanes': '3.6' });
      area(-866, -382, 8, 5, { landuse: 'grass', name: 'Placed links L island' });
      label('placed links at a wide road\'s end: two lanes in, one out, an island between', -840, -380, [45, 0]);
      // M: a placed one-way ring bending 36 degrees at the node where a placed link leaves it (x -900..-825, y -280..-256):
      // no wedge at the bend
      way([[-900, -280], [-880, -280], [-860, -280], [-843.8, -268.2], [-827.6, -256.5]], { ...L, highway: 'primary', junction: 'roundabout', name: 'Fork M', lanes: '1', 'width:lanes': '3.6' });
      way([[-860, -280], [-840.3, -276.5], [-825.5, -273.9]], { ...L, highway: 'primary_link', name: 'Fork M exit', lanes: '1', 'width:lanes': '3.6' });
      label('a placed ring bending where a link leaves it: no wedge', -860, -280, [45, 0]);
    }
    // J3: a lane that closes and one that opens, mapped as 0 wide at one end of a way (thecoachtoma, Savanoriu pr.,
    // Discord 2026-12-01: a 0 in the list was refused, the way fell back to equal lanes and its ends were blended into
    // the next pieces). Three one-way pieces mapped along their left edge: four lanes, the right one closing to 0;
    // three lanes; then a fourth opening from 0 on the left. Every joint as mapped: no step, no second taper.
    {
      const J3 = { highway: 'primary', oneway: 'yes', placement: 'right_of:1', name: 'Lane widths J3' };
      way(run(100, -965, 210, -965, 20), { ...J3, lanes: '4', 'width:lanes:start': '3.5|3.5|3.5|3.4', 'width:lanes:end': '3.5|3.5|3.5|0' });
      way(run(210, -965, 310, -965, 20), { ...J3, lanes: '3', 'width:lanes': '3.5|3.5|3.5' });
      // (the new lane opens on the left, so the mapped line, the right edge of the old first lane, is now the second's)
      way(run(310, -965, 420, -965, 20), { ...J3, placement: 'right_of:2', lanes: '4', 'width:lanes:start': '0|3.5|3.5|3.5', 'width:lanes:end': '3.5|3.5|3.5|3.5' });
      label('width:lanes:end ...|0 then :start 0|...: a lane closing to nothing, another opening from nothing', 260, -965, [55, 0]);
    }
    // M: lane changes, change:lanes (thecoachtoma, Discord 2026-11-29): which dividers may be crossed and from which
    // side. M1 one-way, three lanes, no|not_right|yes: each divider crossed from its right-hand lane only (the middle lane
    // may only move left, the left lane not at all): two solid-and-dashed pairs. M2 two-way, change:lanes:forward yes|no
    // (a pair), :backward no|no (solid)
    way(run(-650, -1000, -250, -1000, 20), { highway: 'secondary', oneway: 'yes', lanes: '3', 'change:lanes': 'no|not_right|yes', name: 'Lane change M1' });
    label('change:lanes no|not_right|yes: each divider crossed from its right-hand lane only (solid + dashed pairs)', -450, -1000, [55, 0]);
    way(run(0, -1000, 400, -1000, 20), { highway: 'secondary', lanes: '4', 'lanes:forward': '2', 'lanes:backward': '2', 'change:lanes:forward': 'yes|no', 'change:lanes:backward': 'no|no', name: 'Lane change M2' });
    label('change:lanes:forward yes|no (solid + dashed), :backward no|no (solid)', 200, -1000, [55, 0]);
    // P: the line between the two directions (thecoachtoma, Discord 2026-12-01 and 2026-12-12: "solid / double solid /
    // dashed and their mixes on the lines"). overtaking=forward: a solid and a dashed line, the dashed on the forward
    // (eastbound) lanes' side; overtaking=no on four lanes: a double solid line; change=no on two lanes: no lane may be
    // left, one solid line; overtaking:forward=no + :backward=yes: the mixed pair the other way round. In the Americas
    // the lines are yellow, and the forbidden ones a double yellow as before.
    way(run(-280, -770, 20, -770, 20), { highway: 'secondary', lanes: '2', overtaking: 'forward', name: 'Centre line P1' });
    label('overtaking=forward: solid + dashed centre line, dashed on the eastbound side', -130, -770, [45, 0]);
    way(run(80, -770, 380, -770, 20), { highway: 'secondary', lanes: '4', 'lanes:forward': '2', 'lanes:backward': '2', overtaking: 'no', name: 'Centre line P2' });
    label('overtaking=no, four lanes: a double solid centre line', 230, -770, [45, 0]);
    way(run(-280, -840, 20, -840, 20), { highway: 'secondary', lanes: '2', change: 'no', name: 'Centre line P3' });
    label('change=no, two lanes: a solid centre line', -130, -840, [45, 0]);
    way(run(80, -840, 380, -840, 20), { highway: 'secondary', lanes: '2', 'overtaking:forward': 'no', 'overtaking:backward': 'yes', name: 'Centre line P4' });
    label('overtaking:forward=no, :backward=yes: solid + dashed, dashed on the westbound side', 230, -840, [45, 0]);
    for (const [x, y] of [[-130, -770], [230, -770], [-130, -840], [230, -840]]) drive(`driver: centre line at ${x},${y}`, x - 60, y - 1.6, 0);
    // O: a two-way road of 2 lanes forward (eastbound here) and 1 back, change:lanes:forward yes|no. Where traffic keeps
    // right the two forward lanes are the south pair and the centre line a third in from the north edge; where it keeps
    // left (the asia region's level) they are the north pair and the centre line a third in from the south edge. It
    // was laid out the right-hand way everywhere (review 2026-11-30)
    way(run(680, -1000, 960, -1000, 20), { highway: 'secondary', lanes: '3', 'lanes:forward': '2', 'lanes:backward': '1', 'change:lanes:forward': 'yes|no', name: 'Two and one O' });
    label('2 lanes forward + 1 back: the centre line by the single lane, on the side the country drives', 820, -1000, [55, 0]);
    // N: a lane gained to turn into a driveway (thecoachtoma's Savanoriu pr., Discord 2026-11-29): one way of 2 lanes, then
    // 3 (left|| at its end), then 2 again, the driveway meeting the joint from the side. The 3-lane piece runs full width
    // to the driveway and ends square there; it was narrowed into the next piece and the turn lane closed before the turn
    way(run(450, -1000, 500, -1000, 10), { highway: 'primary', oneway: 'yes', lanes: '2', name: 'Turn lane N' });
    way(run(500, -1000, 560, -1000, 10), { highway: 'primary', oneway: 'yes', lanes: '3', 'turn:lanes': 'left||', name: 'Turn lane N' });
    way(run(560, -1000, 620, -1000, 10), { highway: 'primary', oneway: 'yes', lanes: '2', name: 'Turn lane N' });
    way([[560, -1000], [560, -980]], { highway: 'service', service: 'driveway' });
    label('a lane gained to turn into a driveway: full width to it, ending square', 535, -1000, [55, 0]);
    // K: thecoachtoma's apartment-complex streets (Discord 2026-11-27). K1: a one-lane residential street tagged width=2.8,
    // drawn 2.8 m (the class's 4.4 m floor overrode the tag). K2: a service road off it, width=2.8 with sidewalk=left
    // (its own sidewalk, built as along a street). K3: a service road turning 90 degrees (drawn in two pieces at the
    // corner). All in the AI's road graph now (service roads were kept out of traffic before)
    way(run(440, -935, 620, -935, 20, [[520, -935], [600, -935]]), { highway: 'residential', lanes: '1', width: '2.8', name: 'Narrow K1' });
    way([[600, -935], [600, -962], [460, -962]], { highway: 'service', width: '2.8', sidewalk: 'left', 'sidewalk:surface': 'paving_stones' });
    way([[520, -935], [520, -980], [580, -980]], { highway: 'service' });
    label('one-lane residential width=2.8; service roads off it (width=2.8 + sidewalk=left; one turning 90 degrees), all in nav', 530, -950, [55, 0]);
    drive('driver: narrow K1, the 2.8 m street', 450, -935, 0);
    // L: one street mapped as three ways, the parking on its right switching perpendicular -> parallel -> perpendicular
    // (thecoachtoma's apartment-block street, Kaunas, Discord 2026-11-27: merged into one road it took the first way's
    // perpendicular parking all the way). Each way keeps its own: wide and striped at the ends, narrower in the middle
    const L = { highway: 'residential', lanes: '1', 'parking:right': 'street_side' };
    way(run(-220, -965, -140, -965, 20), { ...L, 'parking:right:orientation': 'perpendicular' });
    way(run(-140, -965, -40, -965, 20), { ...L, 'parking:right:orientation': 'parallel' });
    way(run(-40, -965, 40, -965, 20), { ...L, 'parking:right:orientation': 'perpendicular' });
    label('parking:right perpendicular | parallel | perpendicular on one street (three ways)', -90, -965, [55, 0]);
    drive('driver: parking L, past the parking switching sides', -210, -965, 0);
    // Q, R, S: thecoachtoma's 8192 map of Kaunas (Discord 2026-12-14), a row at y -895.
    // Q: "knots". Two short ways of a one-way road mapped along its left edge, the lanes' widths given at both ends,
    // meeting at a 3 degree bend (Savanoriu pr.): every painted line jumped to the far side of the road at the joint
    // and an edge line ran across all the lanes, a patch of bare ground beside it. The lines run straight through.
    {
      const Q = { highway: 'primary', oneway: 'yes', lanes: '3', placement: 'left_of:1', name: 'Knot Q' };
      // (each short way a whole number of node steps long, plus a few centimetres, whatever the step: 24.04 m and 12.04 m.
      // Laid out at 2 m steps such a way ended in two nodes centimetres apart, which is where the lines jumped)
      const d1 = [Math.cos(0.05), Math.sin(0.05)]; const p1 = [300 + 24.04 * d1[0], -895 + 24.04 * d1[1]];
      const p2 = [p1[0] + 12.04, p1[1]]; const mid = (a, b2, t) => [a[0] + (b2[0] - a[0]) * t, a[1] + (b2[1] - a[1]) * t];
      way(run(240, -898, 300, -895, 10), { ...Q, 'width:lanes': '3.4|3.5|3.4' });
      way([[300, -895], p1], { ...Q, 'width:lanes:start': '3.4|3.5|3.4', 'width:lanes:end': '3.5|3.8|3.5' });
      way([p1, p2], { ...Q, 'width:lanes:start': '3.5|3.8|3.5', 'width:lanes:end': '3.4|3.4|3.4' });
      way(run(p2[0], p2[1], 400, p2[1] - 3, 10), { ...Q, 'width:lanes': '3.4|3.4|3.4' });
      label('short ways with width:lanes:start / :end meeting at a slight bend: no line across the road ("knots")', 320, -895, [40, 0]);
      drive('driver: knot Q, through the short pieces', 250, -897.5, 0);
    }
    // R: a 14 m road (three lanes, their widths measured) meeting a 10 m one, a driveway joining 12 m before the joint
    // and cutting the road there (V. Kreves pr.): the 4 m of narrowing was squeezed into 5 m of that last piece, the edge
    // line stepping back on itself. The taper runs on through the piece before the driveway.
    way(run(-300, -895, -150, -895, 20, [[-162, -895]]), { highway: 'secondary', lanes: '3', 'lanes:forward': '2', 'placement:forward': 'left_of:1', 'width:lanes:backward': '5', 'width:lanes:forward': '5|4', name: 'Taper R' });
    way(run(-150, -895, -20, -895, 20), { highway: 'secondary', lanes: '2', width: '10', name: 'Taper R' });
    way([[-162, -895], [-162, -875]], { highway: 'service', service: 'driveway' });
    label('14 m into 10 m, a driveway 12 m before the joint: one long taper through both pieces', -150, -895, [55, 0]);
    drive('driver: taper R, through the lane drop', -260, -897, 0);
    // S: 3.8 m of road with measured lanes (width:lanes, 8.5 m) between a measured way and one with no width at all
    // (Pramones pr.): the short piece was narrowed to the default 6 m within 1.8 m, its lines turning 65 degrees. The
    // road of default width widens to the measured one instead; the measured pieces keep their widths.
    {
      const S = { highway: 'primary', oneway: 'yes', lanes: '2', 'placement:forward': 'left_of:1', name: 'Widen S' };
      way(run(40, -895, 120, -895, 20), { ...S, 'width:lanes:start': '4.2|4.3', 'width:lanes:end': '4.3|4.2' });
      way([[120, -895], [123.8, -895]], { ...S, 'width:lanes': '4.3|4.2' });
      way(run(123.8, -895, 200, -895, 20), S);
      label('measured lanes (8.5 m) into a road with no width: the unmeasured road widens to them', 122, -895, [45, 0]);
    }
    // T, U, V: the rest of thecoachtoma's report of 2026-12-14, a row at y -255 (the free band south of the junctions).
    // T: turn arrows where the lanes' widths are mapped (Savanoriu pr.): three forward lanes of 3 m, the first opening
    // from nothing, against two of 5 m the other way. The centre line is painted at those widths, 2.4 m off the middle
    // of five equal lanes, and the left arrow stood on it. Each arrow stands between its own lane's lines.
    way(run(-560, -255, -380, -255, 20), { highway: 'primary', lanes: '5', 'lanes:forward': '3', 'lanes:backward': '2', 'turn:lanes:forward': 'left|through|through;right',
      'width:lanes:forward:start': '0|3|3', 'width:lanes:forward:end': '3|3|3', 'width:lanes:backward': '5|5', name: 'Arrows T' });
    way(run(-380, -282, -380, -232, 10, [[-380, -255]]), { highway: 'secondary', lanes: '2', name: 'Arrows T cross' });
    label('turn:lanes with width:lanes (3 m lanes against 5 m ones): each arrow in its own painted lane, none on the centre line', -470, -255, [40, 0]);
    drive('driver: arrows T, up to the junction', -460, -258, 0);
    // U: a road mapped in pieces of 8 and 10 m where its lanes change (Pramones pr.): the centre line and the lane
    // lines were gone for 5 m at each joint, cut by the piece two joints on (its end reaches its half width back along
    // the road). The lines run through all four pieces.
    {
      const U = { highway: 'primary', lanes: '4', 'lanes:forward': '2', name: 'Pieces U' };
      const w = (a, b2) => ({ 'width:lanes:forward:start': `${a}|${a}`, 'width:lanes:forward:end': `${b2}|${b2}`, 'width:lanes:backward:start': `${a}|${a}`, 'width:lanes:backward:end': `${b2}|${b2}` });
      way(run(-340, -255, -260, -255, 20), { ...U, ...w(3.5, 3.5) });
      way([[-260, -255], [-252, -255]], { ...U, ...w(3.5, 3.6) });
      way([[-252, -255], [-242, -255]], { ...U, ...w(3.6, 3.7) });
      way(run(-242, -255, -160, -255, 20), { ...U, ...w(3.7, 3.7) });
      label('one road in pieces of 8 m and 10 m: its centre line and lane lines run through the joints', -251, -255, [40, 0]);
      drive('driver: pieces U, across the short pieces', -300, -257, 0);
    }
    // V: paved pads of 6 m² drawn by hand along a street, as between street trees (Savanoriu pr.): under 12 m² they
    // were left out, bare ground in a row. Each is laid as drawn.
    way(run(-120, -255, 60, -255, 20), { highway: 'residential', name: 'Pads V' });
    for (let i = 0; i < 6; i++) area(-90 + i * 24, -248.5, 3, 2, { highway: 'pedestrian', area: 'yes', surface: 'paving_stones' });
    area(0, -262.5, 12, 4, { highway: 'pedestrian', area: 'yes', surface: 'paving_stones' });
    label('paved areas of 6 m² drawn beside a street (highway=pedestrian, area=yes): each laid, as the 48 m² one opposite', -30, -255, [40, 0]);
    // W, X, Y: found on thecoachtoma's Kaunas map, 2026-12-14; a row along the north edge (y 935 to 975).
    // W: a street at an angle to the grid, a walk mapped in paving stones 8 m from its middle (footway=sidewalk), the
    // paved band between walk and kerb plain slab (Taikos pr.): each 4 m triangle took one paving whole and the edge
    // between the two was teeth 4 m long. The edge is one straight line along the walk.
    {
      const d = [Math.cos(0.24), Math.sin(0.24)]; const at = (t, off) => [-880 + d[0] * t + d[1] * off, 932 + d[1] * t - d[0] * off];
      way(run(...at(0, 0), ...at(180, 0), 20), { highway: 'secondary', lanes: '2', 'sidewalk:right': 'separate', 'sidewalk:left': 'no', name: 'Paving edge W' });
      way(run(...at(0, 8), ...at(180, 8), 20), { highway: 'footway', footway: 'sidewalk', surface: 'paving_stones', width: '3' });
      label('a walk in paving stones beside plain slab, the street at an angle to the grid: a straight edge between them, no teeth', ...at(90, 0), [40, 0]);
    }
    // X: two one-way roads running into one, each with turn lanes (a roundabout's entry; Kovo 11-osios g., Siaures
    // pr.): their surfaces overlap before the node and each road's arrows stood in the overlap, on the other's edge
    // line. Each row stands back where its own road is clear of the other.
    way(run(-640, 960, -520, 960, 20), { highway: 'primary', oneway: 'yes', lanes: '2', 'turn:lanes': 'through|through;right', name: 'Merge X' });
    way(run(-590, 905, -520, 960, 15), { highway: 'secondary', oneway: 'yes', lanes: '2', 'turn:lanes': 'left|through', name: 'Entry X' });
    way(run(-520, 960, -440, 960, 20), { highway: 'primary', oneway: 'yes', lanes: '3', name: 'Merge X' });
    label('two one-way roads with turn lanes running into one: each row of arrows on its own road, clear of the other', -560, 955, [40, 0]);
    drive('driver: merge X, along the main road', -630, 960, 0);
    // Y: four turn lanes tagged where three lanes are mapped for that direction (OSM way 1224790972, Taikos pr.): the
    // tags disagree, the approach gets no arrows and the log names the way. The same road with the count right beside it.
    {
      const Y = { highway: 'primary', lanes: '7', 'turn:lanes:forward': 'reverse|through|through|through;right' };
      way(run(-400, 960, -300, 960, 20), { ...Y, 'lanes:forward': '3', 'lanes:backward': '4', name: 'Lane count Y1' });
      way(run(-300, 935, -300, 985, 10, [[-300, 960]]), { highway: 'residential', name: 'Lane count Y cross' });
      way(run(-300, 960, -200, 960, 20), { ...Y, 'lanes:forward': '4', 'lanes:backward': '3', name: 'Lane count Y2' });
      way(run(-200, 935, -200, 985, 10, [[-200, 960]]), { highway: 'residential', name: 'Lane count Y cross' });
      label('turn:lanes with four lanes on lanes:forward=3: no arrows (tags disagree); with lanes:forward=4: four arrows', -300, 960, [40, 0]);
    }
  }
  // a village street of no tagged width with one house standing inside the class default (mcct 2026-12-16,
  // Pilchowice: 14 houses a third and more on such streets): the street is capped to clear the wall, the house whole
  {
    way(run(-410, -55, -210, -55, 20), { highway: 'residential', name: 'Village street' });
    area(-320, -48.8, 20, 8, { building: 'house', name: 'house at the street edge' });   // its front 2.2 m from the road's line
    area(-270, -72, 14, 9, { building: 'house' });                                          // one well back: changes nothing
    label('village street, no width tag, a house 2.2 m from its line: the street narrowed to pass it, the house whole', -320, -55, [35, 0]);
    drive('driver: the village street past the house at its edge', -380, -55, 0);
  }
  return { b, size: SIZE, heightAt };
}

// ── structures: bridges over a gorge and a wide valley, overpasses on the flat, tunnels through a ridge ──
function structures(regionKey) {
  const SIZE = 2048; const b = makeBuilder(regionKey, SIZE); const { way, run, label, drive, along } = b;
  const GORGE_X = -450; const VALLEY_X = 150; const RIDGE_X = 700; const BANK_X = -820;
  const heightAt = (x, y) => {
    let h = 60;
    const dg = Math.abs(x - GORGE_X); if (dg < 90) h -= 45 * Math.max(0, 1 - (dg / 90) ** 4);        // a steep 45 m gorge
    const dv = Math.abs(x - VALLEY_X); if (dv < 260) h -= 20 * Math.max(0, 1 - (dv / 260) ** 2);      // a wide 20 m valley
    const dr = Math.abs(x - RIDGE_X); if (dr < 220) h += 110 * Math.cos((Math.PI * dr) / 440) ** 2;    // a 110 m ridge
    // a road embankment on the flat (x = BANK_X, y = 100 .. 400): 6 m high, 12 m across its top, sides 1 in 1.5,
    // ramps of 80 m at both ends; footpath underpasses go through it
    { const dx = Math.abs(x - BANK_X); const along = Math.max(0, Math.min(1, (y - 100) / 80, (400 - y) / 80)); if (dx < 15 && along > 0) h += 6 * along * Math.min(1, (15 - dx) / 9); }
    return h;
  };
  way(run(GORGE_X, 1000, GORGE_X, -1000, 25), { waterway: 'stream', name: 'Gorge stream' });
  way(run(VALLEY_X, 1000, VALLEY_X, -1000, 25), { waterway: 'river', name: 'Valley river', width: '25' });
  // bridges across the gorge (west to east), one structure per row, 140 m apart
  const types = [[null, 'beam'], ['truss', 'truss'], ['arch', 'arch'], ['suspension', 'suspension'], ['cable-stayed', 'cable-stayed'], ['humpback', 'humpback (stone arch)'], ['viaduct', 'viaduct']];
  types.forEach(([st, what], i) => {
    const y = 840 - i * 140; const x0 = GORGE_X - 180; const x1 = GORGE_X + 180; const a = GORGE_X - 100; const c = GORGE_X + 100;
    way(run(x0, y, a, y, 20), { highway: 'secondary', name: `Gorge road ${what}` });
    way(run(a, y, c, y, 20), { highway: 'secondary', bridge: st === 'viaduct' ? 'viaduct' : 'yes', layer: '1', ...(st && st !== 'viaduct' ? { 'bridge:structure': st } : {}), name: `Gorge bridge ${what}` });
    way(run(c, y, x1, y, 20), { highway: 'secondary', name: `Gorge road ${what}` });
    label(`gorge bridge: ${what}`, GORGE_X, y, [120, -60]);
    label(`bridge end west (${what})`, a, y, [30, 60]); label(`bridge end east (${what})`, c, y, [30, -120]);
    // driver's views: 40 m before each end looking onto the deck, both ways, and mid-span
    drive(`driver: eastbound onto ${what}`, a - 40, y, 0); drive(`driver: westbound onto ${what}`, c + 40, y, Math.PI);
    // (on the deck: the ray from 8 m over the gorge's rim, under a pylon's top and the cables)
    const deckZ = heightAt(a, y) + 8;
    drive(`driver: on ${what}, mid-span east`, GORGE_X, y, 0, 'down', deckZ); drive(`driver: eastbound off ${what}`, c - 30, y, 0, 'down', deckZ);
    drive(`driver: westbound off ${what}`, a + 30, y, Math.PI, 'down', deckZ);
  });
  // a bridge whose way is mapped along its left edge, placement=left_of:1 on the bridge and both approaches (review
  // 2026-11-30): the deck stands under the road as drawn, half the road's width to the right of the mapped line; the
  // road was moved and the deck left on the line, half the asphalt hanging over one parapet
  {
    const y = -140; const x0 = GORGE_X - 180; const x1 = GORGE_X + 180; const a = GORGE_X - 100; const c = GORGE_X + 100;
    const P = { highway: 'primary', oneway: 'yes', lanes: '2', placement: 'left_of:1' };
    way(run(x0, y, a, y, 20), { ...P, name: 'Placed bridge road' });
    way(run(a, y, c, y, 20), { ...P, bridge: 'yes', layer: '1', name: 'Placed bridge' });
    way(run(c, y, x1, y, 20), { ...P, name: 'Placed bridge road' });
    label('bridge mapped on its left edge (placement=left_of:1): the deck under the road', GORGE_X, y, [120, -60]);
    drive('driver: eastbound onto the placed bridge', a - 40, y - 3.5, 0);
  }
  // a long viaduct across the wide valley, a rail bridge beside it, a footbridge over the river
  {
    const a = VALLEY_X - 230; const c = VALLEY_X + 230;
    for (const [y, tags, what] of [[700, { highway: 'trunk', lanes: '2' }, 'valley viaduct (road)'], [600, { railway: 'rail' }, 'valley rail bridge'], [300, { highway: 'footway' }, 'footbridge over the river']]) {
      const x0 = what.startsWith('foot') ? VALLEY_X - 40 : a; const x1 = what.startsWith('foot') ? VALLEY_X + 40 : c;
      way(run(x0 - 80, y, x0, y, 20), { ...tags });
      way(run(x0, y, x1, y, 20), { ...tags, bridge: 'yes', layer: '1', name: what });
      way(run(x1, y, x1 + 80, y, 20), { ...tags });
      label(what, VALLEY_X, y, [what.startsWith('foot') ? 50 : 160, -60]);
      label(`${what}: west end`, x0, y, [30, 60]); label(`${what}: east end`, x1, y, [30, -120]);
    }
  }
  // overpasses on the flat (x = 450 .. 600 is the ridge's foot: on the flat west of the valley instead, x = -850)
  {
    const X = -800;
    way(run(X - 150, -300, X + 150, -300, 20), { highway: 'primary', name: 'Under road' });
    way(run(X, -450, X, -360, 20), { highway: 'secondary', name: 'Over road' });
    way(run(X, -360, X, -240, 20), { highway: 'secondary', bridge: 'yes', layer: '1', name: 'Overpass' });
    way(run(X, -240, X, -150, 20), { highway: 'secondary', name: 'Over road' });
    label('road overpass on the flat', X, -300, [70, 60]);
    label('overpass south end', X, -360, [30, 60]); label('overpass north end', X, -240, [30, -120]);
    way(run(X - 150, -650, X + 150, -650, 20), { highway: 'motorway', oneway: 'yes', lanes: '3', name: 'Motorway under' });
    way(run(X, -800, X, -700, 20), { highway: 'tertiary', name: 'Motorway bridge road' });
    way(run(X, -700, X, -600, 20), { highway: 'tertiary', bridge: 'yes', layer: '1', name: 'Motorway overbridge' });
    way(run(X, -600, X, -500, 20), { highway: 'tertiary', name: 'Motorway bridge road' });
    label('bridge over a motorway', X, -650, [70, 60]);
  }
  // footpath and cycleway underpasses through a road embankment (Discord 2026-12-05, "pedestrian bridges and tunnels
  // don't generate"): a footway and a cycleway mapped tunnel=yes under the road on the embankment, each a small
  // concrete box at the path's own level, the path drawn through on its floor; and a footway mapped as a tunnel on
  // flat ground with nothing over it, which is left out as before
  {
    way(run(BANK_X, 60, BANK_X, 440, 20), { highway: 'tertiary', name: 'Embankment road' });
    for (const [y, tags, what] of [[270, { highway: 'footway', surface: 'asphalt' }, 'footway underpass'], [225, { highway: 'cycleway' }, 'cycleway underpass']]) {
      way(run(BANK_X - 70, y, BANK_X - 14, y, 14), tags);
      way(run(BANK_X - 14, y, BANK_X + 14, y, 7), { ...tags, tunnel: 'yes', layer: '-1', name: what });
      way(run(BANK_X + 14, y, BANK_X + 70, y, 14), tags);
      label(`${what} through the embankment`, BANK_X, y, [60, 60]);
      label(`${what}: west mouth`, BANK_X - 12, y, [14, 20]); label(`${what}: east mouth`, BANK_X + 12, y, [14, 200]);
      // (walker's views: into each mouth from 12 m out, and from the middle both ways)
      drive(`walker east: ${what} entrance`, BANK_X - 26, y, 0); drive(`walker west: ${what} entrance`, BANK_X + 26, y, Math.PI);
      drive(`walker east: ${what} middle`, BANK_X, y, 0, 'up'); drive(`walker west: ${what} middle`, BANK_X, y, Math.PI, 'up');
    }
    label('road on the embankment over the underpasses', BANK_X, 250, [45, 150]);
    way(run(BANK_X - 70, 480, BANK_X - 14, 480, 14), { highway: 'footway' });
    way(run(BANK_X - 14, 480, BANK_X + 14, 480, 7), { highway: 'footway', tunnel: 'yes', layer: '-1', name: 'footway tunnel on flat ground' });
    way(run(BANK_X + 14, 480, BANK_X + 70, 480, 14), { highway: 'footway' });
    label('footway mapped as a tunnel with no ground over it (left out)', BANK_X, 480, [35, 60]);
  }
  // tunnels through the ridge (x = RIDGE_X): short, long (diagonal), curved, graded, rail, twin
  {
    const tun = (pts, tags, what, inside) => {
      // pts: approach / tunnel / approach split at indexes inside[0], inside[1]
      way(pts.slice(0, inside[0] + 1), tags);
      way(pts.slice(inside[0], inside[1] + 1), { ...tags, tunnel: 'yes', layer: '-1', name: what });
      way(pts.slice(inside[1]), tags);
      const [ax, ay] = pts[inside[0]]; const [bx, by] = pts[inside[1]];
      label(what, (ax + bx) / 2, (ay + by) / 2, [200, 0]);
      // (named by where they lie: a westbound line's first portal is its east one)
      const [wx, wy, ex, ey] = ax <= bx ? [ax, ay, bx, by] : [bx, by, ax, ay];
      label(`${what}: west portal`, wx, wy, [35, 60]); label(`${what}: east portal`, ex, ey, [35, -120]);
      // driver's views both ways: the entrance portal (from 30 m out), 25 %, 50 %, 75 % in, the exit portal
      const tube = pts.slice(inside[0], inside[1] + 1);
      for (const [dirName, line] of [['forward', tube], ['back', [...tube].reverse()]]) {
        const [sx, sy, sh] = along(line, 0); drive(`driver ${dirName}: ${what} entrance portal`, sx - 30 * Math.cos(sh), sy - 30 * Math.sin(sh), sh, 'down');
        for (const f of [0.25, 0.5, 0.75]) { const [x, y, h] = along(line, f); drive(`driver ${dirName}: ${what} ${f * 100} %`, x, y, h, 'up'); }
        // (the exit from 90 % in: nearer the portal the upward ray missed the tube's floor)
        const [ex, ey, eh] = along(line, 0.9); drive(`driver ${dirName}: ${what} exit portal`, ex, ey, eh, 'up');
      }
    };
    const line = (y, x0, x1) => run(x0, y, x1, y, 20);
    { const p = line(800, RIDGE_X - 300, RIDGE_X + 300); tun(p, { highway: 'secondary' }, 'short tunnel', [p.findIndex(([x]) => x >= RIDGE_X - 60), p.findIndex(([x]) => x >= RIDGE_X + 60)]); }
    { const p = run(RIDGE_X - 320, 400, RIDGE_X + 320, 640, 20); tun(p, { highway: 'primary', lanes: '2' }, 'long diagonal tunnel', [p.findIndex(([x]) => x >= RIDGE_X - 160), p.findIndex(([x]) => x >= RIDGE_X + 160)]); }
    { const p = []; for (let i = 0; i <= 40; i++) { const t = i / 40; p.push([RIDGE_X - 320 + 640 * t, 150 + 120 * Math.sin(Math.PI * t)]); } tun(p, { highway: 'secondary' }, 'curved tunnel', [10, 30]); }
    { const p = line(-100, RIDGE_X - 320, RIDGE_X + 320); tun(p, { highway: 'secondary', incline: '4%' }, 'graded tunnel', [p.findIndex(([x]) => x >= RIDGE_X - 150), p.findIndex(([x]) => x >= RIDGE_X + 150)]); }
    { const p = line(-300, RIDGE_X - 320, RIDGE_X + 320); tun(p, { railway: 'rail' }, 'rail tunnel', [p.findIndex(([x]) => x >= RIDGE_X - 150), p.findIndex(([x]) => x >= RIDGE_X + 150)]); }
    for (const [y, dir] of [[-520, 'east'], [-545, 'west']]) {
      const p = dir === 'east' ? line(y, RIDGE_X - 320, RIDGE_X + 320) : line(y, RIDGE_X + 320, RIDGE_X - 320);
      const i0 = p.findIndex(([x]) => Math.abs(x - (RIDGE_X + (dir === 'east' ? -150 : 150))) < 11);
      const i1 = p.findIndex(([x]) => Math.abs(x - (RIDGE_X + (dir === 'east' ? 150 : -150))) < 11);
      tun(p, { highway: 'motorway', oneway: 'yes', lanes: '2' }, `twin tunnel ${dir}bound`, [i0, i1]);
    }
    // a building mapped over the rail tunnel's west mouth, its wings down beside the cutting: its foot lies under the
    // tube's floor, and its wall across the tunnel's line stood in the tube as a wall across the track (Chicago's
    // blocks over the Carroll Avenue tracks, 2026-12-11). The wall opens over the tube and starts on its roof.
    way([[RIDGE_X - 160, -316], [RIDGE_X - 115, -316], [RIDGE_X - 115, -284], [RIDGE_X - 160, -284], [RIDGE_X - 160, -290], [RIDGE_X - 127, -290], [RIDGE_X - 127, -310], [RIDGE_X - 160, -310], [RIDGE_X - 160, -316]],
      { building: 'commercial', 'building:levels': '6', name: 'building over the rail tunnel mouth' });
    label('building over the rail tunnel mouth (its wall opens over the tube)', RIDGE_X - 121, -300, [70, 0]);
    // three single-track rail tunnels side by side, 5.5 m apart, their covered stretches of different lengths
    // (Chicago's tracks south of Union Station, 2026-12-11: each solved alone, they stood in each other, a headwall
    // across a neighbour's track). Tubes that would cut into each other are one tube.
    for (const [k, [y, x0, x1]] of [[-930, -150, 150], [-935.5, -110, 110], [-941, -70, 70]].entries()) {
      const p = line(y, RIDGE_X - 320, RIDGE_X + 320);
      tun(p, { railway: 'rail' }, `side-by-side rail tunnel ${k + 1}`, [p.findIndex(([x]) => x >= RIDGE_X + x0), p.findIndex(([x]) => x >= RIDGE_X + x1)]);
    }
    // a tunnel whose two carriageways part and meet again inside it, a service tunnel joining at the east fork
    // (Chicago's North Garvey Court under Wacker Drive, 2026-12-07: the longest path through the joined ways ran
    // along the service drive, down one carriageway to the west fork and back up the other; the tube built on it
    // folded back on itself, 22 m wide at a portal). The main tunnel runs straight through one carriageway; the
    // other carriageway and the service tunnel are its branches.
    {
      const Y = -760; const tags = { highway: 'secondary', name: 'forked tunnel' }; const t = { ...tags, tunnel: 'yes', layer: '-1' };
      way(run(RIDGE_X - 320, Y, RIDGE_X - 150, Y, 20), tags);
      way(run(RIDGE_X - 150, Y, RIDGE_X - 60, Y, 15), t);
      // (the two one-way carriageways, 9 m apart at the middle: east-bound on the south side, as on the right)
      const half = (dy) => [[RIDGE_X - 60, Y], [RIDGE_X - 40, Y + dy], [RIDGE_X, Y + dy], [RIDGE_X + 40, Y + dy], [RIDGE_X + 60, Y]];
      way(half(-4.5), { ...t, oneway: 'yes', name: 'forked tunnel (east-bound carriageway)' });
      way(half(4.5).reverse(), { ...t, oneway: 'yes', name: 'forked tunnel (west-bound carriageway)' });
      way(run(RIDGE_X + 60, Y, RIDGE_X + 150, Y, 15), t);
      way(run(RIDGE_X + 150, Y, RIDGE_X + 320, Y, 20), tags);
      // the service tunnel: from the east fork away to the south-east, longer than the main tunnel's east part
      // (a street class the export lays in a tunnel: a highway=service way is drawn by the service roads' own step,
      // which builds no tunnels)
      const svc = { highway: 'unclassified', name: 'forked tunnel service drive' };
      way([[RIDGE_X + 60, Y], [RIDGE_X + 90, Y - 30], [RIDGE_X + 130, Y - 60], [RIDGE_X + 170, Y - 70]], { ...svc, tunnel: 'yes', layer: '-1' });
      way(run(RIDGE_X + 170, Y - 70, RIDGE_X + 320, Y - 70, 20), svc);
      label('forked tunnel (two carriageways part and meet inside)', RIDGE_X, Y, [200, 0]);
      label('forked tunnel: west portal', RIDGE_X - 150, Y, [35, 60]); label('forked tunnel: east portal', RIDGE_X + 150, Y, [35, -120]);
      label('forked tunnel: service drive portal', RIDGE_X + 170, Y - 70, [35, -120]);
      // driver's views both ways along the main line, and from the service drive into the fork
      const main = run(RIDGE_X - 150, Y, RIDGE_X + 150, Y, 15);
      for (const [dirName, line] of [['forward', main], ['back', [...main].reverse()]]) {
        const [sx, sy, sh] = along(line, 0); drive(`driver ${dirName}: forked tunnel entrance portal`, sx - 30 * Math.cos(sh), sy - 30 * Math.sin(sh), sh, 'down');
        for (const f of [0.25, 0.75]) { const [x, y, h] = along(line, f); drive(`driver ${dirName}: forked tunnel ${f * 100} % (at a fork)`, x, y, h, 'up'); }
        const [ex, ey, eh] = along(line, 0.9); drive(`driver ${dirName}: forked tunnel exit portal`, ex, ey, eh, 'up');
      }
      drive('driver: forked tunnel, east-bound carriageway mid', RIDGE_X, Y - 4.5, 0, 'up');
      drive('driver: forked tunnel, west-bound carriageway mid', RIDGE_X, Y + 4.5, Math.PI, 'up');
      drive('driver: forked tunnel, service drive into the fork', RIDGE_X + 130, Y - 60, Math.atan2(30, -40), 'up');
      drive('driver: forked tunnel, service drive portal', RIDGE_X + 200, Y - 70, Math.PI, 'down');
    }
  }
  const landCover = (x) => (Math.abs(x - RIDGE_X) < 200 ? 10 : 30);
  return { b, size: SIZE, heightAt, landCover };
}

// ── terrain: a mountain pass, a ridge road, steep streets, cuts and embankments, a valley road ──
function terrain(regionKey) {
  const SIZE = 2048; const b = makeBuilder(regionKey, SIZE); const { way, run, label } = b;
  const MTN = { x: 350, y: 350, r: 330, h: 350 };
  const PATHS = { x0: -900, x1: -600, y0: 480, y1: 880 };
  const LAKE = { x: -290, y: -310, rx: 130, ry: 80, level: 27, boats: [[-250, -340], [-330, -280], [-220, -300]], rock: [-240, -275] };
  // an even 7.5 % slope for the main road with a lane beginning at a driveway (west of the mountain)
  const LANE_HILL = { x0: -490, x1: -250, y0: 610, y1: 690, fade: 40, grade: 0.075 };
  const heightAt = (x, y) => {
    let h = 30;
    h += MTN.h * Math.exp(-((x - MTN.x) ** 2 + (y - MTN.y) ** 2) / (2 * MTN.r * MTN.r));
    // a saddle: a second peak north-east, the pass between them
    h += 280 * Math.exp(-((x - 800) ** 2 + (y - 800) ** 2) / (2 * 220 * 220));
    // a hillside for the steep streets (west), rising 120 m over 600 m to the north
    // (blended in over 150 m: a hard edge at x = -400 was a 120 m cliff)
    h += Math.max(0, Math.min(1, (-400 - x) / 150)) * Math.max(0, Math.min(120, (y + 300) * 0.2));
    // a valley along y = -880 with a river, its floor falling 10 m west to east (a river runs downhill: on a level
    // floor crossed by the rolling hills it lay buried under every hump, its surface held at the lowest point so far)
    const dv = Math.abs(y + 880);
    // rolling hills (south), faded out before the valley
    h += Math.max(0, Math.min(1, (-350 - y) / 150)) * Math.max(0, Math.min(1, (dv - 140) / 100)) * 18 * Math.sin(x / 70) * Math.cos(y / 90);
    if (dv < 120) h -= 15 * (1 - (dv / 120) ** 2);
    if (dv < 240) h -= 0.005 * (x + 1000) * (1 - (dv / 240) ** 2);
    // a rough field for the paths (north-west, on the hillside's level top): tilted 15 % to the east, with the
    // bumps a fine survey leaves (15 to 25 cm, a few metres long), faded out over 40 m round it
    const inField = Math.max(0, Math.min(1, (Math.min(x - (PATHS.x0 - 40), (PATHS.x1 + 40) - x, y - (PATHS.y0 - 40), (PATHS.y1 + 40) - y)) / 40));
    if (inField > 0) h += inField * (-0.15 * (x - PATHS.x0) + 0.2 * Math.sin(x / 1.7) * Math.cos(y / 2.3) + 0.1 * Math.sin((x + y) / 0.9));
    { const L = LANE_HILL; const w = Math.max(0, Math.min(1, 1 + Math.min(x - L.x0, L.x1 - x, y - L.y0, L.y1 - y) / L.fade)); if (w > 0) { const t = w * w * (3 - 2 * w); h += (55 + L.grade * (x - L.x0) - h) * t; } }
    // a lake as a fine survey holds it (mcct 2026-12-16, Jezioro Pilchowickie): its surface dead level, and on it what
    // the survey took for ground: a floating jetty's slab, a boat moored to the bank, single pixels of boats; and a
    // rock that is ground
    const e = Math.hypot((x - LAKE.x) / LAKE.rx, (y - LAKE.y) / LAKE.ry);
    if (e < 1.35) {
      const bank = Math.max(h, LAKE.level + 1.5);
      if (e > 1) { const t = (e - 1) / 0.35; h = LAKE.level + (bank - LAKE.level) * t * t * (3 - 2 * t); } else {
        h = LAKE.level;
        if (Math.abs(x - LAKE.x) <= 20 && Math.abs(y - LAKE.y) <= 5) h = LAKE.level + 0.6;                         // the jetty's slab, 40 m by 10 m
        if (x < LAKE.x - LAKE.rx + 14 && Math.abs(y - LAKE.y) <= 1) h = LAKE.level + 1.5;                           // a boat at the west bank
        for (const [bx, by] of LAKE.boats) if (Math.abs(x - bx) <= 0.6 && Math.abs(y - by) <= 0.6) h = LAKE.level + 2;   // single pixels
        if (Math.hypot(x - LAKE.rock[0], y - LAKE.rock[1]) <= 4) h = LAKE.level + 4;                                // a rock: stays
      }
    }
    return h;
  };
  // the pass: switchbacks up the mountain's south face to the saddle between the two peaks
  {
    const pts = []; let y = -200; let dir = 1; const legs = 9; const R = 18;
    for (let k = 0; k < legs; k++) {
      const x0 = dir > 0 ? 150 : 550; const x1 = dir > 0 ? 550 : 150;
      for (let i = k === 0 ? 0 : 1; i <= 10; i++) pts.push([x0 + ((x1 - x0) * i) / 10, y]);
      // the hairpin: a half circle bulging outward, up to the next leg (2 R further north)
      if (k < legs - 1) for (let i = 1; i < 8; i++) { const a = -Math.PI / 2 + (i / 8) * Math.PI; pts.push([x1 + dir * R * Math.cos(a), y + R + R * Math.sin(a)]); }
      y += 2 * R; dir = -dir;
    }
    // on to the saddle
    for (let i = 1; i <= 15; i++) pts.push([pts.at(-1)[0] + 25, pts.at(-1)[1] + 25]);
    way(pts, { highway: 'secondary', name: 'Mountain pass' });
    // driver's views up the pass and back down: every 8 % of its length, hairpins included
    for (let f = 0.02; f < 1; f += 0.08) { const [x, y, h] = b.along(pts, f); b.drive(`driver up the pass ${Math.round(f * 100)} %`, x, y, h); }
    const down = [...pts].reverse();
    for (let f = 0.06; f < 1; f += 0.16) { const [x, y, h] = b.along(down, f); b.drive(`driver down the pass ${Math.round(f * 100)} %`, x, y, h); }
    label('pass: bottom', 150, -200, [60, 0]); label('pass: hairpins', 550, -128, [70, 0]); label('pass: top hairpins', 150, 70, [70, 0]);
    label('pass: up the east shoulder', pts.at(-1)[0] - 150, pts.at(-1)[1] - 150, [80, 0]);
  }
  // a ridge road from the summit west along the mountain's shoulder
  way(run(350, 350, -300, 500, 25), { highway: 'tertiary', name: 'Ridge road' }); label('steep ridge road (about 35 %)', 0, 430, [80, 0]);
  { const r = run(350, 350, -300, 500, 25); for (const f of [0.1, 0.4, 0.7]) { const [x, y, h] = b.along(r, f); b.drive(`driver down the ridge road ${f * 100} %`, x, y, h); } }
  // a main road down an even 7.5 % hill, four lanes becoming five at a driveway (the fifth lane on one side, the way's
  // line kept between the directions: placement), a second driveway 30 m on cutting the placed way into two drawn
  // pieces (thecoachtoma 2026-12-17, Kaunas, Parodos g.: the ground under the placed way was shaped 3 m off its line
  // where the asphalt lay 1.5 m off it, and each piece's level end stood across the next piece's lanes: a shelf and a
  // step of 0.3 m across the road at both driveways). Expected: the lanes fall evenly through both junctions
  {
    const y = 650;
    way(run(-480, y, -380, y, 20), { highway: 'primary', name: 'Hill road, four lanes', lanes: '4' });
    way(run(-380, y, -260, y, 10, [[-350, y]]), { highway: 'primary', name: 'Hill road, five lanes', lanes: '5', 'lanes:forward': '3', 'lanes:backward': '2', 'placement:forward': 'left_of:1' });
    way([[-380, y], [-380, y + 19]], { highway: 'service', service: 'driveway', name: 'Driveway at the lane change' });
    way([[-350, y], [-350, y - 19]], { highway: 'service', service: 'driveway', name: 'Driveway on the placed way' });
    label('lane begins at a driveway on a 7.5 % hill: no step', -365, y, [45, 0]);
    const up = run(-470, y - 3, -270, y - 3, 10); for (const f of [0.3, 0.42, 0.55]) { const [dx, dy, dh] = b.along(up, f); b.drive(`driver up the hill road ${Math.round(f * 100)} %`, dx, dy, dh); }
  }
  // steep streets: a grid on the western hillside (slope 20 %)
  {
    const xs = []; for (let x = -950; x <= -500; x += 90) xs.push(x); const ys = []; for (let y = -300; y <= 300; y += 100) ys.push(y);
    for (const x of xs) way(run(x, -300, x, 300, 20, ys.map((y) => [x, y])), { highway: 'residential', name: `Steep street ${x}`, sidewalk: 'both' });
    for (const y of ys) way(run(-950, y, -500, y, 20, xs.map((x) => [x, y])), { highway: 'residential', name: `Contour street ${y}`, sidewalk: 'both' });
    label('steep street grid (20 %)', -725, 0, [150, 0]);
  }
  // a straight road across rolling hills: cuts and embankments
  way(run(-950, -600, 950, -600, 20), { highway: 'primary', lanes: '2', name: 'Rolling road' }); label('road across rolling hills', 0, -600, [120, 90]);
  way(run(-950, -480, 950, -480, 20), { highway: 'unclassified', name: 'Rolling lane' }); label('lane across rolling hills', 300, -480, [80, 90]);
  // a valley road along a river
  way(run(-1000, -880, 1000, -880, 25), { waterway: 'river', name: 'Valley river' });
  way(run(-950, -840, 950, -840, 20), { highway: 'secondary', name: 'Valley road' }); label('valley road beside the river', 0, -850, [80, 0]);
  // the lake with a floating jetty, boats and a rock in its survey; a dam on its east shore with a service road of
  // no tagged width along the crest (the survey holds no crest: the usual crest road, 5.5 m, not 3.6 m)
  {
    const ring = []; for (let i = 0; i <= 48; i++) { const a = (i / 48) * 2 * Math.PI; ring.push([LAKE.x + LAKE.rx * Math.cos(a), LAKE.y + LAKE.ry * Math.sin(a)]); } ring[48] = ring[0];
    way(ring, { natural: 'water', water: 'reservoir', name: 'Survey lake' });
    const xd = LAKE.x + LAKE.rx + 6;
    way(run(xd, LAKE.y - 40, xd, LAKE.y + 40, 20), { waterway: 'dam', name: 'Survey lake dam' });
    way(run(xd, LAKE.y - 60, xd, LAKE.y + 60, 20), { highway: 'service', name: 'Dam crest road' });
    label('lake: a floating jetty (40 m slab, 0.6 m over the water), a boat at the west bank and single pixels in the survey are water; the rock stays', LAKE.x, LAKE.y, [150, 0]);
    label('dam crest road, no width tag: 5.5 m, not a 3.6 m service road', xd, LAKE.y, [50, 0]);
    b.drive('driver: along the dam crest road', xd, LAKE.y - 50, Math.PI / 2);
  }
  // paths on rough ground: the level is exported with "Level the ground under paths" on (meta.exportOptions), so
  // the terrain under each is smooth along it and level across it; the field beside them keeps its bumps
  // (services/pathGround.js; asked for on the Discord 2026-12-05). A footway along the contour (the cross slope
  // under it), a cycleway straight down the slope, a path diagonally, a street across all of them (its ground
  // is the road's own: the paths meet it at its height), and a dirt trail.
  {
    const { x0, x1, y0, y1 } = PATHS; const mx = (x0 + x1) / 2; const my = (y0 + y1) / 2;
    const street = run(x0 - 20, my, x1 + 20, my, 20, [[mx - 60, my], [mx + 60, my], [mx, my]]);
    way(street, { highway: 'residential', name: 'Street across the paths' });
    const foot = run(mx - 60, y0, mx - 60, y1, 20, [[mx - 60, my]]);
    way(foot, { highway: 'footway', surface: 'asphalt', name: 'Footway along the contour' });
    const cycle = run(x0 + 20, y0 + 60, x1 - 20, y0 + 60, 20, [[mx - 60, y0 + 60], [mx + 60, y0 + 60]]);
    way(cycle, { highway: 'cycleway', name: 'Cycleway down the slope' });
    const diag = run(mx + 60, y0, mx + 60, y1, 20, [[mx + 60, my], [mx + 60, y0 + 60]]);
    way(diag, { highway: 'path', surface: 'compacted', name: 'Path along the contour' });
    way(run(x0 + 20, y1 - 60, x1 - 20, y1 - 200, 20), { highway: 'footway', name: 'Trail across the slope' });
    label('paths on rough ground: levelled under each path', mx, my + 80, [120, 0]);
    label('footway along the contour: level across, the field tilted beside it', mx - 60, y0 + 140, [25, 0]);
    label('cycleway down the slope: smooth along, no bumps', mx - 20, y0 + 60, [25, 90]);
    label('path meets the street at the street\'s height', mx + 60, my, [25, 0]);
    label('trail across the slope', mx, y1 - 130, [30, 30]);
    for (const f of [0.15, 0.45, 0.8]) { const [x, y, h] = b.along(foot, f); b.drive(`walker along the footway ${Math.round(f * 100)} %`, x, y, h); }
    for (const f of [0.2, 0.6]) { const [x, y, h] = b.along(cycle, f); b.drive(`rider down the cycleway ${Math.round(f * 100)} %`, x, y, h); }
  }
  // Snow and ice (BeamNG 0.41's ground models SNOW, SNOW_PACKED, ICE; added 2026-12-15, no scene had any):
  //   the summit's cap is permanent snow in the land cover (class 70 above 330 m): the ground Snow, white in the base
  //     texture; the ridge road and the pass's last metres run into it: packed snow under them and snow laid over the
  //     asphalt with a ploughed bank along each edge, only inside the cap;
  //   a mapped glacier on the second peak, where the land cover is bare rock: Snow all the same;
  //   a winter road over it (winter_road=yes, no surface): a road of packed snow, whole;
  //   on the flat east: a road tagged surface=snow, and an ice road (ice_road=yes): ice, the slipperiest ground.
  {
    b.area(800, 830, 200, 140, { natural: 'glacier', name: 'Glacier on the second peak' });
    const winter = run(680, 830, 920, 830, 20);
    way(winter, { highway: 'track', winter_road: 'yes', name: 'Winter road over the glacier' });
    const snowRoad = run(700, -250, 950, -250, 20);
    way(snowRoad, { highway: 'unclassified', surface: 'snow', name: 'Snow road' });
    const iceRoad = run(700, -150, 950, -150, 20);
    way(iceRoad, { highway: 'unclassified', ice_road: 'yes', name: 'Ice road' });
    way(run(700, -250, 700, -150, 20), { highway: 'unclassified', name: 'Lane between the snow and ice roads' });
    label('snow cap (land cover): Snow ground, ridge road under snow with ploughed banks', MTN.x, MTN.y, [120, 0]);
    label('where the ridge road leaves the snow: asphalt again', MTN.x - 185, MTN.y + 43, [40, 0]);
    label('mapped glacier on bare rock: Snow; a winter road across it', 800, 830, [90, 0]);
    label('snow road (surface=snow)', 825, -250, [30, 90]); label('ice road (ice_road=yes)', 825, -150, [30, 90]);
    for (const [name, line] of [['winter road over the glacier', winter], ['snow road', snowRoad], ['ice road', iceRoad]]) {
      for (const f of [0.1, 0.6]) { const [x, y, h] = b.along(line, f); b.drive(`driver along the ${name} ${f * 100} %`, x, y, h); }
    }
  }
  // BeamNG 0.41's shared models (added 2026-12-15, no scene had any): snow stakes along the snow, ice and winter
  //   roads and the ridge road inside the cap (roadSigns.js); North America's signs the old set lacked, mapped along
  //   a road of their own south of the snow road: icy road (hazard=ice), dead end (US:W14-1), side road (US:W2-2),
  //   truck crossing (US:W11-10); a one-way street off it with DO NOT ENTER at its far end; a fire lookout
  //   (man_made=tower + emergency=fire_lookout) and a notice board (tourism=information, information=board).
  {
    const { node } = b;
    // (on the clear flat south of the snow road: y -290 to -350)
    const signRoad = run(560, -350, 800, -350, 20);
    way(signRoad, { highway: 'unclassified', name: 'Sign road' });
    [[680, { traffic_sign: 'hazard', hazard: 'ice' }], [710, { traffic_sign: 'US:W14-1' }], [740, { traffic_sign: 'US:W2-2' }], [770, { traffic_sign: 'US:W11-10' }]]
      .forEach(([x, tags]) => node(x, -350, { ...tags, direction: 'forward' }));
    way(run(640, -290, 640, -350, 20), { highway: 'residential', oneway: 'yes', name: 'One-way street south' });
    way(run(560, -290, 640, -290, 20), { highway: 'residential', name: 'One-way street feeder' });
    node(700, -310, { man_made: 'tower', emergency: 'fire_lookout', name: 'Fire lookout' });
    node(720, -338, { tourism: 'information', information: 'board' });
    label('0.41 signs: ice, dead end, side road, trucks; one-way street; fire lookout; notice board', 700, -350, [40, 180]);
    { const [x, y, h] = b.along(signRoad, 0.4); b.drive('driver along the sign road', x, y, h); }
  }
  const landCover = (x, y) => (heightAt(x, y) > 330 ? 70 : heightAt(x, y) > 250 ? 60 : heightAt(x, y) > 150 ? 20 : y < -350 ? 40 : 10);
  return { b, size: SIZE, heightAt, landCover, meta: { exportOptions: { levelPaths: true } } };
}

import { sidewalks } from './sidewalkScene.mjs';
import { winter } from './winterScene.mjs';
export const SUITES = { roads, structures, terrain, sidewalks: (region) => sidewalks(region, makeBuilder), winter: (region) => winter(region, makeBuilder) };

if (import.meta.url === `file://${process.argv[1]}`) {
  const which = process.argv[2] || 'all'; const region = process.argv[3] || 'na_east';
  for (const s of which === 'all' ? Object.keys(SUITES) : [which]) {
    const { b, size, heightAt, landCover, meta } = SUITES[s](region);
    await writeLevelArea({ name: `test_${s}_${region}`, size, b, heightAt, landCover, meta: { suite: s, ...(meta || {}) } });
  }
  process.exit(0);
}
