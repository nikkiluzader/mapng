// Road widths from the bench the survey holds.
//
// A mountain road is a bench cut into its hillside, and 1 m lidar shows it:
// a flat strip the road's real width, the slope rising on one side and
// falling on the other. OSM rarely tags the width, so every road of a class
// got the same default: a 4 m village lane climbing in hairpins came out 8 m
// wide (two 3 m lanes and shoulders), cut 2 m into the hill above and filled
// 2 m over the slope below, all along; where two arms of a hairpin lie close,
// the upper arm's fill met the lower arm's cut in a wall of ground between
// them (Tignes: Montée de la Trinité, a tester's "undrivable hairpins").
//
// Every STEP_M along a road with no width or lane count in the map, on a
// hillside (the same test as roadSnap.js: a bench exists only there), the
// widest level strip near the line is found: the ground within LEVEL_M (plus
// CROSSFALL per metre out) of the strip's middle, the same distance each
// side. The road's width is the lower-middle of those (PERCENTILE: a lay-by
// or a junction's apron widens some sections, nothing narrows one), written
// as mapng:carriageway_width (roadWidth.js fits it onto the default lanes:
// the shoulders give way first, then the lanes) when the sections agree and
// it is clearly narrower than the default. Never wider: flat ground beside a
// road is not road. No sidewalk is drawn along a lane the bench leaves no
// room for.
//
// A road along a dam's crest is the clearest bench there is: the survey's
// level strip is the crest, water on one side and the air on the other. A
// road with no width in the map that runs on a mapped dam (waterway=dam) for
// DAM_SHARE of its length takes the crest's width less a parapet each side,
// wider or narrower than its default; where the survey shows no crest (a
// ground model with the dam taken out), DAM_ROAD_M at least (mcct 2026-12-16: the Pilchowice dam's
// crest, 7 m of asphalt between its railings, came out a 3.6 m service road
// between two kerbs, a pickup's width).
//
// Only for rasters fine enough to show a bench (as roadSnap.js). Pure:
// features in, features out.
import { createGridProjector } from './geoUtils.js';
import { estimateRoadCrossSection, isOneWayRoad } from './roadWidth.js';
import { fastHypot } from './fastMath.js';

const NO_DATA_VALUE = -99999;
const MAX_GRID_MPP = 2;
const STEP_M = 6;
const END_SKIP_M = 8;            // clear of a road's ends (junctions: wider aprons)
const SEARCH_M = 8;              // the bench's middle looked for this far off the line
const SEARCH_STEP_M = 0.5;
const REACH_M = 12;              // a strip followed at most this far each side
const LEVEL_M = 0.25;            // ground within this of the strip's middle is on it ...
const CROSSFALL = 0.03;          // ... plus this per metre out (a road's crossfall, a banked bend)
const HILLSIDE_REACH_M = 16;
const HILLSIDE_MIN_SLOPE = 0.08;
const MIN_SAMPLES = 5;
const HILLSIDE_SHARE = 0.6;      // of a road's sections on a hillside: a hillside road
const PERCENTILE = 0.35;
const AGREE_M = 2.5;             // the sections' widths agree: their quartiles within this
const NARROWER_M = 1;            // only a bench this much narrower than the default counts
export const BENCH_MIN_M = 3;    // no road narrower than this
const SIDEWALK_ROOM_M = 1.5;     // room past the carriageway a sidewalk needs, each side
const DAM_SHARE = 0.5;           // of a road's sections on a dam: the crest's road
const DAM_PARAPET_M = 0.5;       // the crest's strip less this each side (railings, a parapet)
const DAM_CREST_MAX_M = 10;      // no crest road wider than this
const DAM_PROUD_M = 1;           // the crest stands this far over the ground ...
const DAM_PROUD_OUT_M = 3;       // ... this far past its edges, on both sides
const DAM_ROAD_M = 5.5;          // a crest road where the survey shows no crest: at least this (crests carry service lorries; 5 to 8 m is usual)
const DAM_LINE_HALF_M = 4;       // a dam drawn as a line: this far each side of it (dams.js LINE_WIDTH_M)
const MEASURED = new Set(['residential', 'living_street', 'unclassified', 'tertiary', 'secondary', 'primary', 'service', 'track']);

const hasOwnWidth = (t) => !!(t.width || t['width:carriageway'] || t.lanes || t['lanes:forward'] || t['lanes:backward'] || t['mapng:carriageway_width']);
const isStructure = (t) => (t.bridge && t.bridge !== 'no') || (t.tunnel && t.tunnel !== 'no') || t.covered === 'yes' || t.junction === 'roundabout';

/**
 * features with mapng:carriageway_width on the hillside roads whose bench is
 * narrower than their default. heightMap: the fetched elevation (row-major,
 * width x height), bounds its lat/lng box, metersPerPixel its grid.
 * Returns { features, stats: { roads, measured, medianM } }.
 */
export function measureBenchWidths(heightMap, width, height, bounds, osmFeatures, metersPerPixel) {
  const stats = { roads: 0, measured: 0, medianM: 0 };
  if (!osmFeatures?.length || !(metersPerPixel > 0) || metersPerPixel > MAX_GRID_MPP || !heightMap) return { features: osmFeatures, stats };
  const project = createGridProjector(bounds, width, height);
  const px = 1 / metersPerPixel;
  const at = (x, y) => {
    if (x < 0 || y < 0 || x > width - 1 || y > height - 1) return NaN;
    const x0 = Math.min(width - 2, Math.floor(x)); const y0 = Math.min(height - 2, Math.floor(y));
    const fx = x - x0; const fy = y - y0; const i = y0 * width + x0;
    const a = heightMap[i]; const b = heightMap[i + 1]; const c = heightMap[i + width]; const d = heightMap[i + width + 1];
    if (a <= NO_DATA_VALUE || b <= NO_DATA_VALUE || c <= NO_DATA_VALUE || d <= NO_DATA_VALUE) return NaN;
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  };
  // every eligible way's sections; then one width per road (the ways of one
  // name and class joined end to end: OSM cuts a road at every junction and
  // tag change, and the road smoothing takes the widest of the pieces it
  // merges, so a width on some pieces only was no width)
  const keyOf = (g) => `${g.lat.toFixed(7)},${g.lng.toFixed(7)}`;
  // (the mapped dams, in pixels: outlines, and lines with their boxes)
  const dams = [];
  for (const f of osmFeatures) {
    if (f?.tags?.waterway !== 'dam' || !Array.isArray(f.geometry) || f.geometry.length < 2) continue;
    const pts = f.geometry.map((g) => project(g.lat, g.lng));
    const closed = pts.length > 3 && Math.abs(pts[0].x - pts[pts.length - 1].x) < 1e-6 && Math.abs(pts[0].y - pts[pts.length - 1].y) < 1e-6;
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (const q of pts) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
    const pad = closed ? 0 : DAM_LINE_HALF_M * px;
    dams.push({ pts, closed, x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad });
  }
  const onDam = (x, y) => {
    for (const d of dams) {
      if (x < d.x0 || x > d.x1 || y < d.y0 || y > d.y1) continue;
      const p = d.pts;
      if (d.closed) {
        let inside = false;
        for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i].y > y) !== (p[j].y > y) && x < ((p[j].x - p[i].x) * (y - p[i].y)) / (p[j].y - p[i].y) + p[i].x) inside = !inside;
        if (inside) return true;
      } else {
        for (let i = 1; i < p.length; i++) {
          const ax = p[i - 1].x; const ay = p[i - 1].y; const bx = p[i].x - ax; const by = p[i].y - ay; const L2 = bx * bx + by * by || 1;
          const t = Math.max(0, Math.min(1, ((x - ax) * bx + (y - ay) * by) / L2));
          if (fastHypot(x - ax - bx * t, y - ay - by * t) <= DAM_LINE_HALF_M * px) return true;
        }
      }
    }
    return false;
  };
  const ways = [];
  osmFeatures.forEach((f, index) => {
    const t = f?.tags || {};
    if (f?.type !== 'road' || !MEASURED.has(t.highway) || !Array.isArray(f.geometry) || f.geometry.length < 2) return;
    if (hasOwnWidth(t) || isStructure(t) || t.area === 'yes') return;
    stats.roads++;
    const pts = f.geometry.map((g) => project(g.lat, g.lng));
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += fastHypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y) * metersPerPixel;
    const found = []; const crest = [];
    let sections = 0; let hill = 0; let damSections = 0;
    let run = 0; let next = Math.min(END_SKIP_M, total / 2);
    const last = Math.max(next, total - END_SKIP_M);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]; const b = pts[i];
      const L = fastHypot(b.x - a.x, b.y - a.y) * metersPerPixel;
      if (!(L > 1e-6)) continue;
      const tx = (b.x - a.x) / (L * px); const ty = (b.y - a.y) / (L * px);   // unit, in pixels per pixel
      const nx = -ty; const ny = tx;
      for (; next <= run + L && next <= last; next += STEP_M) {
        const s = (next - run) * px;
        const cx = a.x + tx * s; const cy = a.y + ty * s;
        sections++;
        // a hillside: the ground falls across the road, measured wide
        const zl = at(cx + nx * HILLSIDE_REACH_M * px, cy + ny * HILLSIDE_REACH_M * px);
        const zr = at(cx - nx * HILLSIDE_REACH_M * px, cy - ny * HILLSIDE_REACH_M * px);
        const dam = dams.length > 0 && onDam(cx, cy);
        if (!dam) {
          if (!Number.isFinite(zl) || !Number.isFinite(zr)) continue;
          if (Math.abs(zl - zr) / (2 * HILLSIDE_REACH_M) < HILLSIDE_MIN_SLOPE) continue;
          hill++;
        }
        let best = 0; let bestO = 0;
        for (let o = -SEARCH_M; o <= SEARCH_M + 1e-9; o += SEARCH_STEP_M) {
          const z0 = at(cx + nx * o * px, cy + ny * o * px);
          if (!Number.isFinite(z0)) continue;
          let half = 0;
          for (let u = SEARCH_STEP_M; u <= REACH_M; u += SEARCH_STEP_M) {
            const tol = LEVEL_M + CROSSFALL * u;
            const zp = at(cx + nx * (o + u) * px, cy + ny * (o + u) * px);
            const zm = at(cx + nx * (o - u) * px, cy + ny * (o - u) * px);
            if (!(Math.abs(zp - z0) < tol) || !(Math.abs(zm - z0) < tol)) break;
            half = u;
          }
          if (2 * half > best + 1e-9) { best = 2 * half; bestO = o; }
        }
        if (dam) {
          damSections++;
          // (a crest only where the strip stands proud: the ground DAM_PROUD_M lower on both sides, DAM_PROUD_OUT_M past
          // its edges. Poland's ground model holds no dam at all, the lake's level surface running straight into the
          // slope of the gorge: there the "strip" was noise, 3 m)
          const zc = at(cx + nx * bestO * px, cy + ny * bestO * px);
          const zp = at(cx + nx * (bestO + best / 2 + DAM_PROUD_OUT_M) * px, cy + ny * (bestO + best / 2 + DAM_PROUD_OUT_M) * px);
          const zm = at(cx + nx * (bestO - best / 2 - DAM_PROUD_OUT_M) * px, cy + ny * (bestO - best / 2 - DAM_PROUD_OUT_M) * px);
          if (best > 0 && zc - zp >= DAM_PROUD_M && zc - zm >= DAM_PROUD_M) crest.push(best);
        } else if (best > 0) found.push(best);
      }
      run += L;
    }
    ways.push({ index, f, t, found, crest, damSections, sections, hill, a: keyOf(f.geometry[0]), b: keyOf(f.geometry[f.geometry.length - 1]), road: `${t.highway}|${t.name || t.ref || ''}` });
  });
  const parent = ways.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const ends = new Map();
  ways.forEach((w, i) => { for (const k of [w.a, w.b]) { const key = `${w.road}@${k}`; if (ends.has(key)) parent[find(i)] = find(ends.get(key)); else ends.set(key, i); } });
  const chains = new Map();
  ways.forEach((w, i) => { const r = find(i); if (!chains.has(r)) chains.set(r, []); chains.get(r).push(w); });
  const widths = [];
  const out = osmFeatures.slice();
  // (a dam's crest road: each way on its own, its width the crest's)
  const onCrest = new Set();
  stats.dams = dams.length; stats.crests = [];
  for (const w of ways) {
    if (w.damSections < MIN_SAMPLES || w.damSections < DAM_SHARE * w.sections) continue;
    const standard = 2 * (estimateRoadCrossSection(w.t, w.t.highway, isOneWayRoad(w.t))?.carriagewayHalfWidth || 0);
    // (the crest as surveyed where most of the dam's sections show one; else the usual crest road, never narrower
    // than the road's own default)
    const surveyed = w.crest.length >= MIN_SAMPLES && w.crest.length >= DAM_SHARE * w.damSections;
    const c = w.crest.slice().sort((p, q) => p - q);
    const strip = surveyed ? c[Math.min(c.length - 1, Math.floor(c.length * PERCENTILE))] : null;
    const road = surveyed ? Math.min(DAM_CREST_MAX_M, Math.max(BENCH_MIN_M, strip - 2 * DAM_PARAPET_M)) : Math.max(standard, DAM_ROAD_M);
    if (!surveyed && road <= standard) continue;
    onCrest.add(w);
    stats.crests.push({ id: w.f.id ?? null, highway: w.t.highway, strip, road, before: standard, sections: w.damSections, surveyed });
    out[w.index] = { ...w.f, tags: { ...w.t, 'mapng:carriageway_width': road.toFixed(1), 'mapng:width_source': 'dam_crest', ...(w.t.sidewalk ? {} : { sidewalk: 'no' }) } };
  }
  for (const chain of chains.values()) {
    const found = chain.flatMap((w) => w.found).sort((p, q) => p - q);
    const sections = chain.reduce((n, w) => n + w.sections, 0); const hill = chain.reduce((n, w) => n + w.hill, 0);
    if (found.length < MIN_SAMPLES || hill < sections * HILLSIDE_SHARE) continue;
    const q = (share) => found[Math.min(found.length - 1, Math.floor(found.length * share))];
    if (q(0.5) - q(0.15) > AGREE_M) continue;
    const bench = Math.max(BENCH_MIN_M, q(PERCENTILE));
    for (const w of chain) {
      if (onCrest.has(w)) continue;
      const standard = 2 * (estimateRoadCrossSection(w.t, w.t.highway, isOneWayRoad(w.t))?.carriagewayHalfWidth || 0);
      if (!(standard > 0) || bench > standard - NARROWER_M) continue;
      stats.measured++;
      widths.push(bench);
      const tags = { ...w.t, 'mapng:carriageway_width': bench.toFixed(1), 'mapng:width_source': 'bench' };
      // (no room for a sidewalk the map does not name: the bench is the road)
      if (!w.t.sidewalk && !w.t['sidewalk:left'] && !w.t['sidewalk:right'] && !w.t['sidewalk:both'] && q(0.5) < bench + 2 * SIDEWALK_ROOM_M) tags.sidewalk = 'no';
      out[w.index] = { ...w.f, tags };
    }
  }
  const features = out;
  if (widths.length) { widths.sort((p, q) => p - q); stats.medianM = widths[widths.length >> 1]; }
  return { features, stats };
}
