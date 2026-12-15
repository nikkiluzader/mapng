// A DecalRoad's nodes: resampling a road's line to an even spacing, easing tight bends, trimming ends,
// dropping spikes and doubled nodes, clipping at the level's edge, and the DecalRoad object itself.
// Moved out of exportBeamNGLevel.js unchanged.
import { frameUV } from './mapFrame.js';
import { fastHypot } from './fastMath.js';
import { generatePersistentId, lbClip, lerpLatLng } from './beamngExportBase.js';
import { exportState } from './beamngExportState.js';

/**
 * Clip an OSM geometry polyline to the terrain's safe inner boundary (minus
 * ROAD_EDGE_MARGIN on each side).  Returns an array of sub-polylines; each
 * sub-polyline has ≥ 2 points and lies entirely within the margin.
 * Segments that cross the boundary are split and the crossing point added,
 * so roads meet the edge cleanly rather than jumping inward.
 */
export function clipGeometryToMargin(geometry, bounds, margin = exportState.roadEdgeMargin) {
  const lo = margin, hi = 1 - margin;
  // (along a turned map's own axes: the clip is to the turned square, services/mapFrame.js frameUV)
  const uvOf = pt => { const q = frameUV(bounds, pt.lat, pt.lng); return [q.u, q.v]; };
  const inside = (u, v) => u >= lo && u <= hi && v >= lo && v <= hi;

  const segments = [];
  let current = [];

  for (let i = 0; i < geometry.length; i++) {
    const pt = geometry[i];
    const [u, v] = uvOf(pt);
    const inNow = inside(u, v);

    if (i === 0) {
      if (inNow) current.push(pt);
      continue;
    }

    const prev  = geometry[i - 1];
    const [pu, pv] = uvOf(prev);
    const inPrev = inside(pu, pv);

    if (inPrev && inNow) {
      // Both inside — normal case.
      current.push(pt);
    } else if (inPrev && !inNow) {
      // Exiting: add the exit point on the margin boundary, then break.
      const clip = lbClip(pu, pv, u, v, lo, hi);
      if (clip) current.push(lerpLatLng(prev, pt, clip[1]));
      if (current.length >= 2) segments.push(current);
      current = [];
    } else if (!inPrev && inNow) {
      // Entering: start new segment at the entry point on the margin boundary.
      const clip = lbClip(pu, pv, u, v, lo, hi);
      current = [clip ? lerpLatLng(prev, pt, clip[0]) : pt, pt];
    } else {
      // Both outside: the segment might still pass through the box.
      const clip = lbClip(pu, pv, u, v, lo, hi);
      if (clip) {
        if (current.length >= 2) segments.push(current);
        segments.push([lerpLatLng(prev, pt, clip[0]), lerpLatLng(prev, pt, clip[1])]);
        current = [];
      }
    }
  }

  if (current.length >= 2) segments.push(current);
  return segments;
}

/**
 * Split a polyline (array of points) into chunks of at most maxNodes nodes.
 * Adjacent chunks overlap by one node so there is no visible gap between the
 * resulting DecalRoad objects.
 */
// 250 nodes (~500 m at ROAD_NODE_SPACING_M): official roads run to 170-429
// nodes (West Coast USA, Italy), and at DECAL_ROAD_DETAIL a piece samples as
// many points as the old 50-node pieces did at the engine's 0.1.
//
// (ease tight nodes below, before a road is cut into pieces)
//
// A wide road is cut shorter still: the engine captures the terrain triangles
// under each piece and caps what one piece holds, so past it the rest of a
// long wide piece silently drew nothing (a 12 m drag strip in 500 m pieces
// on 1 m terrain lost its asphalt midway while its narrow lines drew; the
// DecalRoad docs: split long, wide roads). DECAL_PIECE_AREA_M2 a piece.
const DECAL_PIECE_AREA_M2 = 2400;

export function chunkPolyline(points, maxNodes = 250, { widthM = 0, spacingM = 0 } = {}) {
  if (widthM > 0 && spacingM > 0) maxNodes = Math.max(20, Math.min(maxNodes, Math.floor(DECAL_PIECE_AREA_M2 / (widthM * spacingM)) + 1));
  if (points.length <= maxNodes) return [points];
  const chunks = [];
  for (let i = 0; i < points.length - 1; i += maxNodes - 1) {
    chunks.push(points.slice(i, i + maxNodes));
  }
  return chunks;
}

// A road node bending tighter than its half width folds the strip's inner edge
// and the engine drops those slices: wedges of missing road, widest on the
// outside of the bend. Nodes bending under TIGHT_FACTOR half widths are pulled
// toward their neighbours until they don't (the road's ends stay, it meets its
// junctions as before). Measured on the node's own turn: over any longer span
// a one-node kink hides.
const TIGHT_FACTOR = 1.5;

const TIGHT_PASSES = 40;

export function easeTightNodes(points, halfWidthM, { pinned = null } = {}) {
  if (!(points?.length >= 3) || !(halfWidthM > 0)) return points;
  const lat0 = points[0].lat; const mx = 111320 * Math.cos((lat0 * Math.PI) / 180); const my = 111320;
  const xy = points.map((p) => [p.lng * mx, p.lat * my]);
  const limit = TIGHT_FACTOR * halfWidthM;
  const radiusAt = (i) => {
    const a = xy[i - 1]; const b = xy[i]; const c = xy[i + 1];
    const u = [b[0] - a[0], b[1] - a[1]]; const v = [c[0] - b[0], c[1] - b[1]];
    const lu = Math.hypot(...u); const lv = Math.hypot(...v);
    const turn = Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]));
    return turn > 1e-3 ? (lu + lv) / 2 / turn : Infinity;
  };
  let moved = false;
  for (let pass = 0; pass < TIGHT_PASSES; pass++) {
    const tight = [];
    for (let i = 1; i < xy.length - 1; i++) if (radiusAt(i) < limit) tight.push(i);
    if (!tight.length) break;
    moved = true;
    // the node and its neighbours toward the mean of theirs (the ends pinned)
    const next = new Map();
    // (pinned nodes stay: a junction in the middle of the road)
    for (const t of tight) for (let i = Math.max(1, t - 2); i <= Math.min(xy.length - 2, t + 2); i++) if (!pinned?.[i]) next.set(i, [(xy[i - 1][0] + xy[i + 1][0]) / 2, (xy[i - 1][1] + xy[i + 1][1]) / 2]);
    if (!next.size) break;
    for (const [i, q] of next) xy[i] = [xy[i][0] * 0.5 + q[0] * 0.5, xy[i][1] * 0.5 + q[1] * 0.5];
  }
  return moved ? points.map((p, i) => ({ ...p, lat: xy[i][1] / my, lng: xy[i][0] / mx })) : points;
}

/**
 * Resample a lat/lng polyline to a uniform arc-length spacing (in metres).
 *
 * Distances are measured with a local equirectangular approximation at the
 * polyline's mean latitude — accurate to well under a centimetre over the few
 * kilometres an exported tile spans.  The first vertex is always preserved and
 * the exact final vertex is appended (so the road reaches its real endpoints);
 * every interior point is placed `spacingM` metres along the path.  Densifies
 * sparse straightaways AND thins over-dense urban geometry in one pass.
 *
 * Input/return: array of { lat, lng } (any extra fields on points are dropped).
 */
const RESAMPLE_END_MERGE_M = 0.3;   // a last step shorter than this is merged into the step before it
export function resampleGeometryToSpacing(geometry, spacingM) {
  if (!Array.isArray(geometry) || geometry.length < 2 || !(spacingM > 0)) return geometry;

  const meanLat = geometry.reduce((sum, p) => sum + p.lat, 0) / geometry.length;
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * Math.cos((meanLat * Math.PI) / 180);
  const dist = (a, b) => fastHypot(
    (b.lng - a.lng) * mPerDegLng,
    (b.lat - a.lat) * mPerDegLat,
  );

  const out = [{ lat: geometry[0].lat, lng: geometry[0].lng }];
  let prev = geometry[0];
  let distSinceLast = 0; // metres accumulated since the last emitted point

  for (let i = 1; i < geometry.length; i++) {
    const curr = geometry[i];
    let segLen = dist(prev, curr);
    while (distSinceLast + segLen >= spacingM) {
      const need = spacingM - distSinceLast; // distance from `prev` to the new point
      const t = segLen > 1e-9 ? need / segLen : 0;
      const np = {
        lat: prev.lat + (curr.lat - prev.lat) * t,
        lng: prev.lng + (curr.lng - prev.lng) * t,
      };
      out.push(np);
      prev = np;
      segLen = dist(prev, curr);
      distSinceLast = 0;
    }
    distSinceLast += segLen;
    prev = curr;
  }

  // The exact final vertex. Where the last point laid lands on it or just short of it, that point becomes the final
  // vertex: a road as long as a whole number of steps (16.002 m at 2 m) ended in two nodes 2 mm apart, and every
  // step after this that reads a direction from two neighbouring nodes (a placed way's move off its line, the lines
  // laid beside the road) read noise there; the painted lines jumped across the road at such ends (thecoachtoma,
  // Discord 2026-12-13 and 12-14, "knots": 14 such ends in one 1 km square of Kaunas).
  const last = geometry[geometry.length - 1];
  const tail = dist(out[out.length - 1], last);
  if (out.length > 1 && tail < Math.min(RESAMPLE_END_MERGE_M, spacingM / 4)) out[out.length - 1] = { lat: last.lat, lng: last.lng };
  else if (tail > 1e-6) out.push({ lat: last.lat, lng: last.lng });
  return out;
}

export function trimNodesByDistance(nodes, trimStartM = 0, trimEndM = 0) {
  if (!Array.isArray(nodes) || nodes.length < 2) return [];
  const totalTrim = Math.max(0, trimStartM) + Math.max(0, trimEndM);
  if (totalTrim <= 0) return nodes;

  const segLen = [];
  const cumLen = [0];
  let total = 0;
  for (let i = 1; i < nodes.length; i++) {
    const dx = nodes[i][0] - nodes[i - 1][0];
    const dy = nodes[i][1] - nodes[i - 1][1];
    const len = fastHypot(dx, dy);
    segLen.push(len);
    total += len;
    cumLen.push(total);
  }

  if (total <= totalTrim + 0.25) return [];

  const startD = Math.max(0, trimStartM);
  const endD = Math.max(startD, total - Math.max(0, trimEndM));

  const sampleAtDistance = (dist) => {
    if (dist <= 0) return [...nodes[0]];
    if (dist >= total) return [...nodes[nodes.length - 1]];
    for (let i = 1; i < nodes.length; i++) {
      if (cumLen[i] < dist) continue;
      const prevDist = cumLen[i - 1];
      const local = segLen[i - 1] > 1e-6 ? (dist - prevDist) / segLen[i - 1] : 0;
      return [
        nodes[i - 1][0] + (nodes[i][0] - nodes[i - 1][0]) * local,
        nodes[i - 1][1] + (nodes[i][1] - nodes[i - 1][1]) * local,
        nodes[i - 1][2] + (nodes[i][2] - nodes[i - 1][2]) * local,
        nodes[i - 1][3] + (nodes[i][3] - nodes[i - 1][3]) * local,
      ];
    }
    return [...nodes[nodes.length - 1]];
  };

  const trimmed = [sampleAtDistance(startD)];
  for (let i = 1; i < nodes.length - 1; i++) {
    const d = cumLen[i];
    if (d > startD && d < endD) trimmed.push(nodes[i]);
  }
  trimmed.push(sampleAtDistance(endD));

  // Interior nodes are already uniformly spaced; only the two endpoints were
  // resampled to the trim distances, so return as-is (no decimation).
  return trimmed;
}

// Minimum XY spacing between consecutive road nodes. Near-duplicate nodes
// (clip points landing on an original vertex, the resampler's exact-endpoint
// append, junction trim endpoints — all then rounded to mm) give BeamNG's
// improvedSpline a ~zero-length segment; the tangent math divides by it and
// the batch builder logs "packed position exceeded supported local range …
// by inf m" and drops that batch. The community MapNG guide documents the
// same glitch and fixes it in-editor by deleting the too-close node.
const MIN_ROAD_NODE_SPACING_M = 0.15;

/**
 * Drop non-finite road nodes and collapse consecutive nodes closer than
 * minSpacing in XY. The true endpoint is preserved: a too-close final node
 * replaces the previously kept one instead of being dropped. Works for any
 * node arity ([x,y,z,width] DecalRoads, 8-value MeshRoads). Returns [] when
 * fewer than 2 usable nodes remain.
 */
// A node where the path reverses onto itself (≈180° hairpin) is never a real
// 2 m-spaced roadway — it is degenerate data, and improvedSpline's normal math
// collapses on it the same way it does on zero-length segments.
const SPIKE_REVERSAL_DOT = -0.99;

function collapseCloseNodes(nodes, minSpacing) {
  const out = [nodes[0]];
  for (let i = 1; i < nodes.length; i++) {
    const node = nodes[i];
    const prev = out[out.length - 1];
    const spacing = fastHypot(node[0] - prev[0], node[1] - prev[1]);
    if (spacing >= minSpacing) {
      out.push(node);
    } else if (i === nodes.length - 1 && out.length >= 2) {
      // Keep the road's real terminus; the previously kept node was within
      // minSpacing of it and is the one that gets dropped.
      out[out.length - 1] = node;
    }
  }
  return out;
}

function removeSpikeNodes(nodes) {
  if (nodes.length <= 2) return nodes;
  const out = [nodes[0]];
  for (let i = 1; i < nodes.length - 1; i++) {
    const prev = out[out.length - 1];
    const curr = nodes[i];
    const next = nodes[i + 1];
    const inX = curr[0] - prev[0];
    const inY = curr[1] - prev[1];
    const outX = next[0] - curr[0];
    const outY = next[1] - curr[1];
    const lenIn = fastHypot(inX, inY);
    const lenOut = fastHypot(outX, outY);
    if (lenIn > 1e-9 && lenOut > 1e-9) {
      const dot = (inX * outX + inY * outY) / (lenIn * lenOut);
      if (dot <= SPIKE_REVERSAL_DOT) continue; // drop the hairpin node
    }
    out.push(curr);
  }
  out.push(nodes[nodes.length - 1]);
  return out;
}

export function sanitizeRoadNodes(nodes, minSpacing = MIN_ROAD_NODE_SPACING_M) {
  if (!Array.isArray(nodes)) return [];
  let out = nodes.filter((n) => Array.isArray(n) && n.every((v) => Number.isFinite(v)));

  // Removing a spike can leave its neighbors inside minSpacing and vice versa,
  // so alternate the two passes until stable (bounded — each pass only drops).
  for (let pass = 0; pass < 5 && out.length >= 2; pass++) {
    const collapsed = collapseCloseNodes(out, minSpacing);
    const despiked = removeSpikeNodes(collapsed);
    const stable = despiked.length === out.length;
    out = despiked;
    if (stable) break;
  }
  return out.length >= 2 ? out : [];
}

// Spline sampling step between nodes (docs: 0.1 = every 10 %). The engine's
// 0.1 sampled our 2 m-spaced nodes every 20 cm, and many roads vanished in-game;
// 0.5 (the midpoint only) draws them (in-game, 2026-10-22). West Coast USA's
// own roads mostly use 0.2-1.
export const DECAL_ROAD_DETAIL = 0.5;

/**
 * Build one BeamNG DecalRoad object from prepared spline nodes and style props.
 */
export function makeRoadDecal(nodes, name, parentName, props, materialOverride) {
  const cleanNodes = sanitizeRoadNodes(nodes);
  if (cleanNodes.length < 2) return null;
  const decal = {
    name,
    class: 'DecalRoad',
    persistentId: generatePersistentId(),
    __parent: parentName || 'Decal_roads',
    position: [cleanNodes[0][0], cleanNodes[0][1], cleanNodes[0][2]],
    improvedSpline: true,
    material: materialOverride || props.material,
    nodes: cleanNodes,
    breakAngle: props.breakAngle,
    renderPriority: props.renderPriority,
    textureLength: props.textureLength,
  };
  if (Array.isArray(props.startEndFade)) decal.startEndFade = props.startEndFade;
  if (Array.isArray(props.distanceFade)) decal.distanceFade = props.distanceFade;
  if (Number.isFinite(props.drivability)) decal.drivability = props.drivability;
  decal.detail = Number.isFinite(props.detail) ? props.detail : DECAL_ROAD_DETAIL;
  return decal;
}

export function maybeReverseDecalNodes(nodes, layer) {
  if (!Array.isArray(nodes) || nodes.length < 2) return nodes;
  if (!layer?.mirrorByReversingNodes) return nodes;
  return [...nodes].reverse();
}
