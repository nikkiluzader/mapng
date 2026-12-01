// A hipped roof on any footprint (refs/output/buildings-plan.md, step 2b).
//
// A house with slanted walls or many small steps is neither one rectangle nor a few (services/roofParts.js), and
// kept a flat roof. Its straight skeleton gives a roof for any outline: every wall gets one face that rises at the
// roof's angle until it meets its neighbours' faces. The skeleton comes from the straight-skeleton package, version
// 1 (MIT, plain JavaScript; a port of reinterpretcat's C# library, Apache-2.0). Versions 2 and 3 of that package
// wrap CGAL (GPL) and must not be used.
//
// Pure geometry: metres in, metres out; no terrain, no materials.
import { SkeletonBuilder } from 'straight-skeleton';

const MIN_EDGE_M = 0.05;        // points nearer than this are one point
const MAX_POINTS = 64;          // (outline and holes together: a house, not a factory)
const AREA_TOL = 0.03;          // the faces together must cover the footprint to within this share

const area2 = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i]; const q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a; };

/** A ring without doubled points, points on a straight wall, or a closing point; null when under three are left. */
export function tidyRing(ring) {
  let r = ring.map((p) => [p[0], p[1]]);
  if (r.length > 1 && Math.hypot(r[0][0] - r[r.length - 1][0], r[0][1] - r[r.length - 1][1]) < MIN_EDGE_M) r.pop();
  for (let changed = true; changed && r.length >= 3;) {
    changed = false;
    const out = [];
    for (let i = 0; i < r.length; i++) {
      const a = out.length ? out[out.length - 1] : r[(i - 1 + r.length) % r.length]; const b = r[i]; const c = r[(i + 1) % r.length];
      const ab = Math.hypot(b[0] - a[0], b[1] - a[1]); const bc = Math.hypot(c[0] - b[0], c[1] - b[1]);
      if (ab < MIN_EDGE_M) { changed = true; continue; }
      // (b on the straight line from a to c: no corner)
      if (ab > 0 && bc > 0 && Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) < 1e-4 * ab * bc && (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) > 0) { changed = true; continue; }
      out.push(b);
    }
    r = out;
  }
  return r.length >= 3 ? r : null;
}

/**
 * ring: [[x, y], ...]; holes: rings (courtyards).
 * Returns { faces, maxD }: one face per wall, { edge: [[x, y], [x, y]] (the wall), pts: [[x, y, d], ...] (its outline;
 * d is the distance in from the walls: the roof's height there is d times the tangent of its angle) }; or null where
 * no sound skeleton comes out (the footprint is then roofed as before).
 */
export function skeletonRoof(ring, holes = []) {
  const outer = tidyRing(ring); if (!outer) return null;
  const inner = holes.map(tidyRing).filter(Boolean);
  if (outer.length + inner.reduce((n, h) => n + h.length, 0) > MAX_POINTS) return null;
  const footprint = Math.abs(area2(outer)) / 2 - inner.reduce((s, h) => s + Math.abs(area2(h)) / 2, 0);
  if (!(footprint > 1)) return null;
  // (round the footprint's own middle: the package works in plain doubles)
  const ox = outer.reduce((s, p) => s + p[0], 0) / outer.length; const oy = outer.reduce((s, p) => s + p[1], 0) / outer.length;
  const local = (r) => r.map(([x, y]) => [x - ox, y - oy]);
  let skeleton;
  try { skeleton = SkeletonBuilder.BuildFromGeoJSON([[local(outer), ...inner.map(local)]]); } catch { return null; }
  const faces = []; let covered = 0; let maxD = 0;
  for (const e of skeleton.Edges) {
    const pts = [];
    for (const p of e.Polygon) {
      const d = skeleton.Distances.get(p);
      if (!Number.isFinite(d) || !Number.isFinite(p.X) || !Number.isFinite(p.Y) || d < -1e-6) return null;
      pts.push([p.X + ox, p.Y + oy, Math.max(0, d)]); if (d > maxD) maxD = d;
    }
    if (pts.length < 3) return null;
    covered += Math.abs(area2(pts)) / 2;
    faces.push({ edge: [[e.Edge.Begin.X + ox, e.Edge.Begin.Y + oy], [e.Edge.End.X + ox, e.Edge.End.Y + oy]], pts });
  }
  if (!faces.length || Math.abs(covered - footprint) > AREA_TOL * footprint) return null;
  // (no point of a roof lies farther in than half the footprint's own width could be)
  if (maxD > Math.sqrt(footprint)) return null;
  return { faces, maxD };
}
