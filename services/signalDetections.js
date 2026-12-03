// Traffic lights seen in street-level photos (Mapillary's map features: detections triangulated from its imagery,
// CC BY-SA 4.0), to put each approach's signal mast where the real one stands. OpenStreetMap says where a junction is
// signalled, not where its poles are; the far-side rule (beamngSignals.js) guesses the corner, and real junctions
// often differ (Cordova and King Street, St. Augustine: the user, Discord 2026-12-03). Detections are good to a few
// metres and each real head is seen several times, so they are used as evidence per approach, never placed as they
// are. With none near a junction the far-side rule stands.
//
// Downloaded at Generate (scripts/sweep/fetchMapillarySignals.mjs for test areas), kept with the terrain as
// terrainData.signalDetections = [{ lat, lng, kind: 'vehicle' | 'pedestrian', dir (degrees, the way it faces,
// clockwise from north) | null, seen (year last seen) }].

/** Mapillary's object values for traffic lights (the vehicle heads and the pedestrian signals). */
export const MAPILLARY_SIGNAL_VALUES = [
  'object--traffic-light--general-upright', 'object--traffic-light--general-upright-front', 'object--traffic-light--general-upright-side',
  'object--traffic-light--general-horizontal', 'object--traffic-light--general-horizontal-front', 'object--traffic-light--general-horizontal-side',
  'object--traffic-light--general-single', 'object--traffic-light--other',
  'object--traffic-light--pedestrians', 'object--traffic-light--pedestrians-front', 'object--traffic-light--pedestrians-side',
];

const year = (t) => {
  if (t == null) return null;
  const d = typeof t === 'number' || /^\d+$/.test(String(t)) ? new Date(Number(t)) : new Date(String(t));
  return Number.isFinite(d.getTime()) ? d.getUTCFullYear() : null;
};

/** Mapillary map features -> detections (other objects left out). */
export function parseMapillarySignals(features = []) {
  const out = [];
  for (const f of features) {
    const v = String(f?.object_value || '');
    if (!v.startsWith('object--traffic-light--')) continue;
    const c = f?.geometry?.coordinates;
    if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const dir = Number(f.aligned_direction);
    out.push({ lat: c[1], lng: c[0], kind: v.includes('pedestrian') ? 'pedestrian' : 'vehicle', dir: Number.isFinite(dir) ? ((dir % 360) + 360) % 360 : null, seen: year(f.last_seen_at) });
  }
  return out;
}

/**
 * Every traffic light detected in the bounds, asked a tile at a time (the API returns at most 2000 a request), one
 * request after another. fetchFn(url) -> parsed JSON. Returns detections.
 */
export async function fetchSignalDetections(bounds, { token, fetchFn, tileDeg = 0.005, pause = 250 } = {}) {
  const out = [];
  const seen = new Set();
  for (let s = bounds.south; s < bounds.north; s += tileDeg) {
    for (let w = bounds.west; w < bounds.east; w += tileDeg) {
      const bbox = [w, s, Math.min(bounds.east, w + tileDeg), Math.min(bounds.north, s + tileDeg)].map((v) => v.toFixed(6)).join(',');
      const url = `https://graph.mapillary.com/map_features?fields=id,object_value,geometry,aligned_direction,last_seen_at&object_values=${MAPILLARY_SIGNAL_VALUES.join(',')}&bbox=${bbox}&limit=2000`;
      const res = await fetchFn(url, token);
      const data = Array.isArray(res?.data) ? res.data : [];
      for (const f of data) { if (!seen.has(f.id)) { seen.add(f.id); out.push(f); } }
      if (pause) await new Promise((r) => setTimeout(r, pause));
    }
  }
  return parseMapillarySignals(out);
}

const RADIUS_M = 45;          // detections this near a junction's centre count for it
const FACING_COS = Math.cos((35 * Math.PI) / 180);   // a head faces an approach within this
const POLE_NEAR_M = 7;        // evidence of a pole at a corner: detections this near the kerb spot
const RECENT_YEARS = 4;       // detections last seen this long before the newest count fully; older ones a third

/** The detections in a projector's space: [{ x, y, kind, dv: [east, north] | null, seen }]. */
export function projectDetections(detections = [], projector) {
  return detections.map((d) => {
    const [x, y] = projector.project({ lat: d.lat, lng: d.lng });
    const a = Number.isFinite(d.dir) ? (d.dir * Math.PI) / 180 : null;
    return { x, y, kind: d.kind, dv: a == null ? null : [Math.sin(a), Math.cos(a)], seen: d.seen };
  });
}

/**
 * Where an approach's mast stands, from the detections, or null where they say nothing.
 * approach: { x, y (its stop point), d (unit, towards the junction), halfWidth }; center: [x, y].
 * Returns { side: 'right' | 'left' (of the approach's travel), along (metres from the stop point along d to the heads),
 * heads (weighted count facing it), evidence: { right, left } }.
 */
export function planMastFromDetections(approach, center, detections = []) {
  if (!detections.length) return null;
  const { x, y, d, halfWidth = 3.5 } = approach;
  const right = [d[1], -d[0]];
  const near = detections.filter((p) => Math.hypot(p.x - center[0], p.y - center[1]) <= RADIUS_M);
  if (!near.length) return null;
  const newest = Math.max(...near.map((p) => p.seen || 0));
  const weight = (p) => (!p.seen || p.seen >= newest - RECENT_YEARS ? 1 : 1 / 3);
  // the vehicle heads that face this approach's drivers, past its stop point
  let wSum = 0; let alongSum = 0;
  for (const p of near) {
    if (p.kind !== 'vehicle' || !p.dv) continue;
    if (-(p.dv[0] * d[0] + p.dv[1] * d[1]) < FACING_COS) continue;
    const along = (p.x - x) * d[0] + (p.y - y) * d[1];
    const lat = (p.x - x) * right[0] + (p.y - y) * right[1];
    if (along < -5 || Math.abs(lat) > halfWidth + 12) continue;
    const w = weight(p); wSum += w; alongSum += w * along;
  }
  if (wSum < 1) return null;
  const along = alongSum / wSum;
  // the corner with a pole: detections (pedestrian signals, heads mounted on the pole) near each kerb at the heads' line
  const score = (sign) => {
    const off = sign * (halfWidth + 1.2);
    const cx = x + d[0] * along + right[0] * off; const cy = y + d[1] * along + right[1] * off;
    let s = 0;
    for (const p of near) if (Math.hypot(p.x - cx, p.y - cy) <= POLE_NEAR_M) s += weight(p) * (p.kind === 'pedestrian' ? 1 : 0.5);
    return s;
  };
  const evidence = { right: score(1), left: score(-1) };
  // (the right kerb, the far-side rule's, unless the left has clearly more)
  const side = evidence.left >= 1 && evidence.left > evidence.right * 1.25 ? 'left' : 'right';
  return { side, along, heads: wSum, evidence };
}
