// Road tunnels for BeamNG exports (refs/output/history.md, "Tunnels"): a bridge
// turned upside down. Where the bridge solver keeps a deck over the ground,
// this keeps the road under it: a profile between the two portals, held
// under the hill by the tube's height and some cover, no steeper than
// MAX_GRADE. The structure is what BeamNG's own levels and Road Architect
// (editor/roadArchitect/tunnelMesh.lua) do, as checked in game with the
// scratch/tunnelspike level:
//   - a tube (horseshoe lining, floor slab at road level) the road's
//     DecalRoads project onto (overObjects), sky light cut by Zone volumes
//   - terrain holes (layer 255) only at the portals, inside a deep headwall
//     that hides the jagged hole edge; the hill stays solid over the tube
//   - an approach cutting between wingwalls whose tops follow the hillside
//   - ceiling lights on all day (dayIntensity / nightIntensity, no `child`
//     link: a linked light is a night light, off all day)
//
// Pure: callers pass world-space geometry and ground lookups.

import * as THREE from 'three';
import { part } from './tagModels.js';
import { resample } from './beamngBridges.js';
import { fastHypot } from './fastMath.js';

export const STEP_M = 2;               // m between profile stations
export const MAX_GRADE = 0.06;         // tunnel road grade
export const MIN_COVER_M = 1.5;        // ground over the lining's crown for it to count as under ground
const MAX_FILL_M = 4;                  // cover made up with fill over the tube, at most ...
const NOTCH_M = 60;                    // ... but a dip this short (a gully the line crosses,
const NOTCH_FILL_M = 40;               // often just OSM a few m off a cliff face) is plugged this deep
const MAX_SHORT_SHARE = 0.4;           // more of the tube than this short of cover: not a tunnel here
const LEVEL_TUBE_SLACK_M = 20;           // ... when the level bore is no more than this much shorter than the dug one
const CUT_END_LAP_M = 8;                 // past a cutting's outer end, straight on, the road's width is kept clear this far
const GALLERY_SIDE_OPEN_M = 3;            // under a gallery's roof, ground beside the lining lower than this over the road is the open side
const GALLERY_ROOF_MIN_M = 4.5;          // past the bore's covered end, ground this far over the road ...
const GALLERY_ROOF_STEP_M = 1.5;         // ... holding one height to within this ...
const GALLERY_ROOF_LEAD = 5;             // (stations by the bore left out of that: the roof meeting the hill)
const GALLERY_ROOF_RUN_M = 30;           // ... for this long is a gallery's roof: the tube runs on under it
const DIG_FOR_COVER_M = 0.5;           // a bore's road is lowered under thin ground by this much at most before the cover is made up instead
const OPEN_RUN_BED_M = 1;             // a stretch too thinly covered to fill stands in the open as a gallery when the ground is this far over the road all along it
export const SEAM_EASE_MIN_M = 40;     // a chunked level: a tunnel's line eases from its neighbour's to its own over this at least
export const MIN_TUBE_M = 20;          // a shorter bore is left on the ground
const SMOOTH_SIGMA_M = 15;             // vertical curves on the profile
const PORTAL_CURVE_SIGMA_M = 8;        // ... and on the whole road with its approaches (no V at a portal)
const CURVE_COVER_M = 0.5;             // cover those curves may take in the tube
const JOIN_M = 0.5;
const FORK_TURN_MAX_DEG = 120;          // a tunnel's main path turns no sharper than this where tunnels fork
const FORK_TURN_COST_M = 15;             // ... and a right-angle turn between two parts counts as this much less length
const FORK_DIR_M = 3;                   // ... its direction there read over this length

// Cross-section (m): the road's carriageway + a walkway each side, walls,
// then an elliptical arch; the lining is LINING_M thick.
export const WALKWAY_M = 1;
export const WALL_M = 3.5;
export const LINING_M = 0.6;
const archRise = (W) => Math.min(5, Math.max(3.5, 0.7 * W));

// Portals
const HEAD_TOP_M = 10.5;               // headwall top over the road (bored)
const HEAD_BOTTOM_M = -1.5;
const HEAD_SIDE_M = 5;                 // headwall reaches this far past the lining
const BACKFILL_M = 8;                  // ground behind the headwall raised to its top this far in
const BACKFILL_FALL = 1;               // ... then falling away this steep (1:1) past the sides and the back
const FACE_SLOPE = 4;                  // the rock cut back over / beside a headwall: 4 up per 1 back,
const FACE_REACH_M = 60;               // to the natural ground (a cliff over a portal)
const WING_GAP_M = 1.5;                // trench floor past the lining before the wingwall
const WING_BOTTOM_M = -1;
const CUT_BACK_GENTLE_M = 4;           // over a wingwall the ground is cut back 1 to 1 this far out...
const CUT_BACK_STEEP = 2;              // ...then this steep (a rock face stays a rock face)
const WING_FLANK_M = 12;               // a wingwall this far out goes on only while the road itself is in a cut
const WING_MIN_M = 0.4;                // a wingwall lower than this ends
const TRENCH_MAX_M = 400;              // the cutting / fill runs out at most this far (bored)
const APPROACH_TREND_M = 20;           // the ground's own grade read this far ahead along an approach
const APPROACH_LAND_STATIONS = 3;       // stations on the ground kept at an approach's end (the trench meets the street over them)
const APPROACH_STUB = 2;                // stations of an approach kept at least (the portal's flanks)
const APPROACH_NEAR_GROUND_M = 1;      // an approach within this of the ground may follow it
const APPROACH_CATCH_UP = 0.04;        // on steep ground an approach runs this much steeper than it, to land on it
const APPROACH_FOLLOW_MAX = 0.14;      // an approach follows ground running up to this steep
const APPROACH_LAND_GRADE = 0.12;      // an approach still off the ground there lands at this grade
const UNDER_BRIDGE_M = 6.5;            // an approach under a bridge stays this far under the ground there ...
const UNDER_BRIDGE_HIGH_M = 3;         // a bridge that can reach this far over the ground at the crossing clears the road itself
const UNDER_BRIDGE_FLAT_M = 10;        // ... this far either side of it

// Gallery windows: where a bore runs this close behind a cliff face (the
// open air at the window's sill this far past the lining), openings in its
// wall look out through a short passage to the face (Zion–Mount Carmel's
// galleries onto Pine Creek canyon). OSM does not map them; the elevation
// shows where the rock is thin enough.
const ARCADE_ROCK_M = 3;               // an arcade: the open air this close past the lining ...
const ARCADE_COVER_M = 20;             // ... and the ground over the roof at most this much more than a bore needs
const ARCADE_SLOPE_ROCK_M = 9;          // or this close, where the roof is thin: a gallery's roof in a survey is a slope
const ARCADE_SLOPE_COVER_M = 6;        // smeared from its edge down to the road (bare-earth lidar draws no overhang)
const ARCADE_MIN_RUN_M = 24;           // ... for at least this far
const ARCADE_PITCH = 5;                // stations from one opening to the next (4 open, 1 pillar)
const ARCADE_FILL_CLEAR_M = 0;         // no cover made up this far past an arcade's ends either (0: the hill meets the gallery's end, the bore's arch never standing out over its roof)
const ARCADE_HOLE_PAD_M = 3;           // squares in the bore this far past an arcade's end open (the ground rising from the gallery's floor to the bore's cover crossed its mouth)
const ARCADE_FLOOR_UNDER_M = 0.15;      // the ground in a gallery kept this far under its floor slab (no holes there: holes past the slab's edge showed the void under it)
const ARCADE_FLOOR_PAST_M = 0.8;        // an arcade's floor slab reaches this far past its walls
const ARCADE_FOOT_LOOK_M = 3;          // the valley wall's foot: the lowest ground this far past the floor's edge ...
const ARCADE_FOOT_BURY_M = 2;          // ... and this far under it (structures run into the ground, not fitted to it)
const GAL_END_FLUSH_M = 2;             // a gallery's last metres: the ground at the road (not under the floor slab) and nothing opened, so the terrain meets the slab flush (a 15 cm dip past its end stood the slab's edge up in wedges, the road's lines broken over it)
const ARCADE_JOIN_M = 12;              // two arcades on one side this close together are one (a 4 m stub of tube between them stood up as a hump)
const WINDOW_ROCK_M = 12;              // rock between the lining and the open air, at most
const WINDOW_SPACING_M = 70;           // windows at least this far apart
const WINDOW_END_CLEAR_M = 40;         // ... and this far inside the portals
const WINDOW_VIEW_M = 6;               // the ground stays under the sill this far past the face
const WINDOW_PLATE_SIDE_M = 1.5;       // face plate past the opening each side ...
const WINDOW_PLATE_OVER_M = 1.5;       // ... and over it
const WINDOW_PLATE_UNDER_M = 1.5;      // ... and under its sill
const WINDOW_LEDGE_M = 3;              // the ground in front kept under the sill this far out (lowered only)
const WINDOW_CURB_M = 0.2;             // a gallery's step up from the road
// Two kinds: small windows (an opening in the wall, its sill over the
// parapet height, a short passage out), and one walk-in gallery, the one
// nearest a portal: floor at the road, an arched opening, a low wall at the
// face (Zion–Mount Carmel's big gallery near its west portal).
const WINDOW_KINDS = {
  window: { segments: 2, floor: 1.2, sill: 1.2, spring: 3, rise: 0 },
  gallery: { segments: 4, floor: 0, sill: 1, rise: 1.8 },   // spring: the tube's wall height
};
// the point at arc length u along stations
const stationXY = (st, u) => {
  let best = st[0];
  for (const q of st) if (Math.abs(q.s - u) < Math.abs(best.s - u)) best = q;
  return [best.x, best.y];
};

// Cut-and-cover: a tunnel OSM maps under flat ground (a city deck park, an
// underpass) is a box sunk below the street, its approaches in a trench.
// Elevation data shows no trench (Deck Park, Phoenix: flat at street level).
// A low box at the road's own level (solveTunnel): clear height LOW_WALL_M +
// LOW_ARCH_M under a slab, the surface right over it.
const LOW_WALL_M = 3.4;
const LOW_ARCH_M = 0.8;
const LOW_COVER_M = 0;
const LOW_MIN_CROWN_M = 3.8;           // a low box's headroom, fitted under the street, never lower than this ...
const MAXHEIGHT_PAD_M = 0.2;           // ... unless OSM's maxheight says lower: that much over it
const LOW_MOUTH_IN_M = 8;
const LOW_MOUTH_OUT_M = 8;
const LOW_CEILING_CLEAR_M = 0.3;        // ground this far under the ceiling or lower stands in the box
const LOW_LID_RAISE_M = 0.8;            // past the mouth, ground this close under the ceiling is the lid's own: raised onto the roof, not opened
const LOW_MOUTH_FILL_M = 1;            // ground this much under the road in a mouth is made up to it           // ... and this far out past its apron the carriageway is cleared to the road            // a low box's mouth: this far in from its face
// A footpath's or a cycleway's tunnel (an underpass, path.foot): a low box only, a person's height, where the survey
// shows a lid over the path. Never a bore, a gallery or a box dug under flat ground: with no lid in the survey the
// path's tunnel is left out, as it was before they were built at all.
const FOOT_WALL_M = 2.5;
const FOOT_ARCH_M = 0.2;
const FOOT_MIN_CROWN_M = 2.3;          // its headroom fitted under the lid, never lower than this
const FOOT_SIDE_M = 0.35;              // clear of the path's edge to each wall
const FOOT_MIN_TUBE_M = 5;             // a shorter one is left out
const FOOT_FILL_M = 0.6;               // a lid this much lower than the box is raised over it
const FOOT_MAX_FILL_M = 1.2;            // cover made up over it, at most
const FOOT_HEAD_SIDE_M = 1.5;           // its headwall reaches this far past the lining ...
const FOOT_HEAD_GROW_M = 1;             // ... and stands this much over the box (a road's low box: RAW_HEAD_GROW_M)
const FOOT_WING_GAP_M = 0.5;
const lowFillOf = (path) => (path.foot ? FOOT_FILL_M : LOW_FILL_M);
const LOW_FILL_M = 1.8;              // a lid this much lower than the box is raised over it (a long underpass under a thin lid: 0.8 left Val d'Isère's 335 m bus tunnel a road on top of its own roof)
const CC_WALL_M = 5;                   // box walls ...
const CC_ARCH_M = 0.8;                 // ... and a shallow vault
const CC_COVER_M = 0.8;                // ground over the roof
const CC_HEAD_OVER_M = 0.3;            // headwall top over the street
const CC_STREET_BEHIND_M = 16;         // the street behind a box's portal: its ground this far in
const TRENCH_DONE_M = 0.25;
const RAW_PORTAL_OPEN_M = 0.5;
const RAW_APRON_M = 4;                  // ...and an apron slab this far out in front of the face
const RAW_APRON_SQUARES = 4;
const CUT_APRON_M = 0.3;                // a cutting's portal on graded ground: a floor slab out in front of the face by this ...
const CUT_APRON_SQUARES = 0.75;         // ... and this much of a grid square (the reach of a square opened just inside the face)
const RAW_HEAD_GROW_M = 3;              // terrain shaping off: the headwall this much taller and wider each side           // terrain shaping off: a portal where the ground is no more than this over the road            // the approach meets the ground again within this
const APPROACH_FIT_M = [4, 40];        // approach road samples a portal's height is fitted to
const APPROACH_MAX_GRADE = 0.25;
const APPROACH_FAR_FIT_M = [20, 70];   // ... and the road further out, for an end under a roof the survey shows as ground
const APPROACH_ROOF_STEP_M = 1.5;      // the near fit this far over the far road's line carried in: a roof, the far line is the road

// Lights (wcusa ligtemitters_tunnels, castShadows off) and Zones
export const LIGHT_SPACING_M = 8;
export const LIGHT_THRESHOLD_SPACING_M = 4;
const THRESHOLD_M = 30;
export const TUNNEL_LIGHT_SHAPE = part('TUNNEL_LIGHT').shapeFile;
const ZONE_CHUNK_M = 40;
export const TUNNEL_AMBIENCE = 'Level_Tunnel_Closed_Dynamic';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r3 = (v) => Math.round(v * 1000) / 1000;

/** OSM tunnel ways that get a bored tunnel (the rest stay on the ground). */
export function isBoredTunnelTag(tags = {}) {
  const t = String(tags.tunnel ?? '').toLowerCase();
  return t === 'yes' || t === 'avalanche_protector';
}

/** An avalanche gallery: a roofed road on the hillside, open on the valley side. */
export const isGalleryTag = (tags = {}) => String(tags.tunnel ?? '').toLowerCase() === 'avalanche_protector';

/**
 * Tunnel parts joined end to end into simple paths: [{ idx: [part index in
 * path order], flip: [bool], xy }] and the chains that branch (skipped).
 */
export function chainTunnelParts(parts) {
  const key = (p) => `${Math.round(p[0] / JOIN_M)},${Math.round(p[1] / JOIN_M)}`;
  const ends = new Map();
  parts.forEach((p, i) => {
    for (const [e, at] of [[p.xy[0], 0], [p.xy[p.xy.length - 1], 1]]) {
      const k = key(e);
      if (!ends.has(k)) ends.set(k, []);
      ends.get(k).push({ i, at });
    }
  });
  const used = new Set();
  const paths = [];
  const branched = [];
  const trees = [];
  const degree = (k) => ends.get(k)?.length ?? 0;
  for (let i = 0; i < parts.length; i++) {
    if (used.has(i)) continue;
    // the parts connected to i
    const group = [];
    const stack = [i];
    used.add(i);
    while (stack.length) {
      const j = stack.pop();
      group.push(j);
      for (const e of [parts[j].xy[0], parts[j].xy[parts[j].xy.length - 1]]) {
        for (const { i: n } of ends.get(key(e)) || []) if (!used.has(n)) { used.add(n); stack.push(n); }
      }
    }
    const keys = group.flatMap((j) => [key(parts[j].xy[0]), key(parts[j].xy[parts[j].xy.length - 1])]);
    if (keys.some((k) => degree(k) > 2)) {
      const tree = splitBranches(parts, group, ends, key);
      if (tree) { trees.push(tree); for (const i of tree.leftover || []) branched.push([i]); } else branched.push(group);
      continue;
    }
    // walk from an end of degree 1 (or anywhere on a loop)
    let startKey = keys.find((k) => degree(k) === 1) ?? keys[0];
    const idx = [];
    const flip = [];
    const xy = [];
    const left = new Set(group);
    let k = startKey;
    while (left.size) {
      const next = (ends.get(k) || []).find(({ i: n }) => left.has(n));
      if (!next) break;
      left.delete(next.i);
      const pts = next.at === 0 ? parts[next.i].xy : [...parts[next.i].xy].reverse();
      idx.push(next.i);
      flip.push(next.at === 1);
      xy.push(...(xy.length ? pts.slice(1) : pts));
      k = key(pts[pts.length - 1]);
    }
    if (left.size) { branched.push(group); continue; }
    paths.push({ idx, flip, xy });
  }
  return { paths, branched, trees };
}

/**
 * A branching group of tunnel parts as its longest path (the main tunnel)
 * and the chains hanging off it: { main: path, branches: [path, its xy
 * starting at the junction], leftover: [part indices of loops and branches
 * off branches] }, or null.
 */
function splitBranches(parts, group, ends, key) {
  const CLASS_RANK = { motorway: 7, trunk: 6, primary: 5, secondary: 4, tertiary: 3, unclassified: 2, residential: 2, living_street: 2 };
  // (a link ranks with its road; a class not in the table, a railway's included, ranks lowest: all alike)
  const classRank = (i) => CLASS_RANK[String(parts[i].osm?.highway ?? '').replace(/_link$/, '')] ?? 1;
  const topRank = Math.max(...group.map(classRank));
  // (a ramp counts for half its length: the carriageway is the main tunnel)
  const len = (i) => {
    const xy = parts[i].xy;
    let L = 0;
    for (let k = 1; k < xy.length; k++) L += fastHypot(xy[k][0] - xy[k - 1][0], xy[k][1] - xy[k - 1][1]);
    // (... and so does a road of a lower class than the tunnel's highest: a service tunnel that leaves the tube is
    // a branch however long it is. Longer than the main tunnel's last part, it was taken as the main tunnel and the
    // real one's far end left on the ground over the hill: the structures test level's forked tunnel, 2026-12-11)
    return String(parts[i].osm?.highway ?? '').endsWith('_link') || classRank(i) < topRank ? L / 2 : L;
  };
  const inGroup = new Set(group);
  const nextAt = (k, used) => (ends.get(k) || []).filter(({ i }) => inGroup.has(i) && !used.has(i));
  const far = (i, at) => key(at === 0 ? parts[i].xy[parts[i].xy.length - 1] : parts[i].xy[0]);
  // the longest simple path between two group ends (groups are small)
  let best = null;
  // (simple in its junctions too, not only in its parts: a street's two carriageways that part inside the tunnel and
  // meet again made a "longest path" up one, across and back down the other through the junction it had left; one
  // tube folded back on itself at the portal, 22 m wide there. A path never comes back to a junction it has passed)
  // Nor does it turn back on itself at a fork: down one carriageway to the fork and up the other is two tunnels side
  // by side, not one (a turn of over FORK_TURN_MAX_DEG between the part it came by and the part it leaves by).
  const away = (o) => {   // a part's direction leaving the junction at its `at` end, over its first metres
    const xy = o.at === 0 ? parts[o.i].xy : [...parts[o.i].xy].reverse();
    let j = 1; while (j < xy.length - 1 && fastHypot(xy[j][0] - xy[0][0], xy[j][1] - xy[0][1]) < FORK_DIR_M) j++;
    const L = fastHypot(xy[j][0] - xy[0][0], xy[j][1] - xy[0][1]) || 1;
    return [(xy[j][0] - xy[0][0]) / L, (xy[j][1] - xy[0][1]) / L];
  };
  const turnsBack = (prev, o) => {
    if (!prev) return false;
    const a = away({ i: prev.i, at: prev.at === 0 ? 1 : 0 });   // back along the part it came by
    const b = away(o);
    return a[0] * b[0] + a[1] * b[1] > Math.cos(((180 - FORK_TURN_MAX_DEG) * Math.PI) / 180);
  };
  const walk = (k, used, path, L, seen = new Set([k])) => {
    const options = nextAt(k, used).filter((o) => !seen.has(far(o.i, o.at)) && !turnsBack(path[path.length - 1], o));
    if (!options.length && path.length && (!best || L > best.L)) best = { path: [...path], L };
    for (const o of options) {
      const to = far(o.i, o.at);
      used.add(o.i); seen.add(to);
      // (a turn costs length: round three sides of a block of short links is longer than straight through the
      // fourth, and was taken as the main tunnel, a 5 m jog in the tube)
      const prev = path[path.length - 1];
      let turn = 0;
      if (prev) { const a = away({ i: prev.i, at: prev.at === 0 ? 1 : 0 }); const b = away(o); turn = Math.acos(Math.max(-1, Math.min(1, -(a[0] * b[0] + a[1] * b[1])))); }
      path.push(o);
      walk(to, used, path, L + len(o.i) - FORK_TURN_COST_M * (turn / (Math.PI / 2)), seen);
      path.pop();
      used.delete(o.i); seen.delete(to);
    }
  };
  const groupKeys = [...new Set(group.flatMap((j) => [key(parts[j].xy[0]), key(parts[j].xy[parts[j].xy.length - 1])]))];
  for (const k of groupKeys) if ((ends.get(k) || []).filter(({ i }) => inGroup.has(i)).length === 1) walk(k, new Set(), [], 0);
  if (!best) return null;
  const asPath = (steps) => {
    const xy = [];
    for (const { i, at } of steps) {
      const pts = at === 0 ? parts[i].xy : [...parts[i].xy].reverse();
      xy.push(...(xy.length ? pts.slice(1) : pts));
    }
    return { idx: steps.map((o) => o.i), flip: steps.map((o) => o.at === 1), xy };
  };
  const main = asPath(best.path);
  const used = new Set(main.idx);
  const mainKeys = new Set(main.idx.flatMap((j) => [key(parts[j].xy[0]), key(parts[j].xy[parts[j].xy.length - 1])]));
  const branches = [];
  for (const k of mainKeys) {
    for (const o of nextAt(k, used)) {
      // a chain from the junction outwards, one part after the next
      const steps = [o];
      used.add(o.i);
      let at = far(o.i, o.at);
      for (;;) {
        // (back on the main tunnel: the chain has rejoined it and ends there. A carriageway that met the main one
        // again at a junction where a side tunnel leaves ran on down the side tunnel as one branch)
        if (mainKeys.has(at)) break;
        const nx = nextAt(at, used).filter((n) => !turnsBack(steps[steps.length - 1], n));
        if (!nx.length) break;
        // (a fork further on: the chain runs on along the part most in line with it; what else leaves the fork is
        // left over. It stopped at any fork before: a street's stem beyond the point where its two carriageways
        // meet was left on the ground)
        const back = away({ i: steps[steps.length - 1].i, at: steps[steps.length - 1].at === 0 ? 1 : 0 });
        const inLine = (n) => { const d = away(n); return -(back[0] * d[0] + back[1] * d[1]); };
        const next = nx.length === 1 ? nx[0] : nx.reduce((p, q) => (inLine(q) > inLine(p) ? q : p));
        steps.push(next);
        used.add(next.i);
        at = far(next.i, next.at);
      }
      branches.push(asPath(steps));
    }
  }
  // loops and branches off branches are left over (roads on the ground),
  // not the whole complex: a Monaco tunnel network with one loop in it
  // left every one of its tunnels unbuilt
  return { main, branches, leftover: group.filter((i) => !used.has(i)) };
}

/** A portal's height from the approach road's ground (Theil-Sen, as the bridges do). */
export function fitApproachHeight(approach, groundAt) {
  const all = fitApproachWindow(approach, groundAt, APPROACH_FIT_M);
  if (all == null) return null;
  // A roof or a lid in the survey right at the tunnel's end (an avalanche gallery's roof, a portal hood: fine
  // elevation shows their tops as the ground, and the road smoothing blends them into the road for 20 m out)
  // lifts the nearest samples off the road. The road further out says where it really is: when the near fit
  // stands well over the far road's own line carried in to the end, the far line is the road (the D 902's
  // tunnels along Lac du Chevril came out 2.5 and 3.5 m too high at their ends, the open road between them
  // dipping and climbing back).
  const far = fitApproachWindow(approach, groundAt, APPROACH_FAR_FIT_M);
  return far != null && all - far > APPROACH_ROOF_STEP_M ? far : all;
}

function fitApproachWindow(approach, groundAt, [from, to]) {
  if (!approach || approach.length < 2) return null;
  const samples = [];
  let s0 = 0;
  for (let i = 0; i + 1 < approach.length && s0 < to; i++) {
    const L = fastHypot(approach[i + 1][0] - approach[i][0], approach[i + 1][1] - approach[i][1]);
    for (let s = Math.ceil(Math.max(s0, from) / 2) * 2; s <= Math.min(s0 + L, to); s += 2) {
      const t = (s - s0) / (L || 1);
      samples.push([s, groundAt(approach[i][0] + (approach[i + 1][0] - approach[i][0]) * t, approach[i][1] + (approach[i + 1][1] - approach[i][1]) * t)]);
    }
    s0 += L;
  }
  if (samples.length < 4) return null;
  const slopes = [];
  for (let i = 0; i < samples.length; i++) {
    for (let j = i + 1; j < samples.length; j++) slopes.push((samples[j][1] - samples[i][1]) / (samples[j][0] - samples[i][0]));
  }
  const median = (v) => { const q = [...v].sort((m, n) => m - n); return q[q.length >> 1]; };
  const slope = clamp(median(slopes), -APPROACH_MAX_GRADE, APPROACH_MAX_GRADE);
  return median(samples.map(([d, z]) => z - slope * d));
}

// Gaussian smoothing of the deviation from the straight line between the
// ends (both ends stay put), odd-reflected past them.
/**
 * The highest line from one end's height to the other's that only ever bends upward (each stretch at least as steep
 * as the one before it) and stays under a ceiling: the straight grade where the ceiling allows it, else straight
 * runs between the few places the ceiling comes down to it. `drop` lowers the ceiling (room for the smoothing).
 */
export function steadyUnder(st, endZ, ceil, drop = 0) {
  const n = st.length;
  const y = (i) => (i === 0 ? endZ[0] : i === n - 1 ? endZ[1] : ceil[i] - drop);
  const hull = [];
  for (let i = 0; i < n; i++) {
    while (hull.length >= 2) {
      const a = hull[hull.length - 2];
      const b = hull[hull.length - 1];
      // b stays only if it lies under the line a -> i
      if ((y(b) - y(a)) * (st[i].s - st[a].s) >= (y(i) - y(a)) * (st[b].s - st[a].s)) hull.pop();
      else break;
    }
    hull.push(i);
  }
  const z = new Array(n);
  for (let k = 0; k < hull.length - 1; k++) {
    const a = hull[k];
    const b = hull[k + 1];
    for (let i = a; i <= b; i++) z[i] = y(a) + ((y(b) - y(a)) * (st[i].s - st[a].s)) / Math.max(1e-9, st[b].s - st[a].s);
  }
  if (n === 1) z[0] = endZ[0];
  return z;
}

function smoothPinned(z, step, sigmaM) {
  const n = z.length;
  if (n < 3) return z.slice();
  const line = (i) => z[0] + ((z[n - 1] - z[0]) * i) / (n - 1);
  const d = z.map((v, i) => v - line(i));
  const sig = sigmaM / step;
  const r = Math.max(1, Math.round(3 * sig));
  const at = (i) => {
    let sign = 1;
    while (i < 0 || i > n - 1) {
      if (i < 0) { i = -i; sign = -sign; }
      if (i > n - 1) { i = 2 * (n - 1) - i; sign = -sign; }
    }
    return sign * d[i];
  };
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    let w = 0;
    for (let k = -r; k <= r; k++) {
      const g = Math.exp(-(k * k) / (2 * sig * sig));
      acc += g * at(i + k);
      w += g;
    }
    out[i] = line(i) + acc / w;
  }
  out[0] = z[0];
  out[n - 1] = z[n - 1];
  return out;
}

/** Stations along a polyline every `step` m: [{ x, y, s, tx, ty }]. */
function stations(xy, step = STEP_M) {
  const pts = resample(xy, step);
  let s = 0;
  return pts.map(([x, y], i) => {
    if (i) s += fastHypot(x - pts[i - 1][0], y - pts[i - 1][1]);
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const L = fastHypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { x, y, s, tx: (b[0] - a[0]) / L, ty: (b[1] - a[1]) / L };
  });
}

/**
 * Solve one tunnel path.
 *   path: { xy: [[x, y]...], half } (half: the drawn carriageway's half width)
 *   groundAt(x, y): ground height (before any tunnel edits)
 *   approaches: [startApproach, endApproach], each null or { xy: [[x, y]...]
 *     from the tunnel's end outwards, deckZ? (a bridge meets the portal: its
 *     height, and no cutting) }
 *   isFreeEnd(x, y): the path runs on past the map's edge there (no portal)
 * Returns a tunnel ({ ok: true, line, iS, iN, W, wall, arch, ... }) or
 * { ok: false, reason }.
 */
export function solveTunnel(path, opts) {
  if (path.gallery) return solveGallery(path, opts);
  // (a footpath's tunnel: an underpass under the lid the survey shows, or nothing)
  if (path.foot) return solveTunnelAs(...overTheStep(path, opts), 'low');
  // (a chunk of a chunked level, on a tunnel the level solved whole: the kind the whole tunnel has there, tried
  // first. A chunk sees a part of it and its tests come out otherwise: a bore with a 60 m open cutting where the
  // whole tunnel is one low box, Chicago's Carroll Avenue. opts.levelMode: false a bore, 'low', true cut and cover)
  if (opts.levelMode !== undefined && opts.levelMode !== null) {
    const forced = opts.levelMode === 'low' ? solveTunnelAs(...overTheStep(path, opts), 'low') : solveTunnelAs(path, opts, opts.levelMode);
    if (forced.ok) return forced;
    // (why the level's kind could not be built here: kept for the log, with whatever the tries below come to)
    const r = solveTunnelFree(path, opts);
    r.askedReason = forced.reason;
    return r;
  }
  return solveTunnelFree(path, opts);
}

// A tunnel path solved with no kind asked for: a bore, a low box, a gallery or cut and cover, whichever it can be.
function solveTunnelFree(path, opts) {
  // A bore's road is the straight grade between its portals. It is dug deeper for cover only a little
  // (DIG_FOR_COVER_M): a road sagging 3.5 m under what the survey shows as ground was the D 902 along Lac du
  // Chevril, whose avalanche galleries' roofs are that ground (lidar-road 7 to 9 m for 150 m of a way tagged
  // tunnel=yes). What cover is still missing is made up over the tube, or the tube stands in the open as a
  // gallery, as for any dip. Only a tunnel that cannot be built that way is dug as deep as the cover asks.
  // (... and only where the level road is as much of a tunnel: under a city lid a little too thin all along
  // (Deck Park, Phoenix) the level solve bored 26 m of 818 and laid the rest open in a cutting through the park)
  const level = solveTunnelAs(path, opts, false, DIG_FOR_COVER_M);
  const dug = solveTunnelAs(path, opts, false);
  // (a tunnel the old solve would not build is not built this way either: a wider bore tried for a joining
  // ramp passed as a level 26 m stub where it used to be refused, and the narrower one never got its turn)
  const bored = level.ok && dug.ok && level.tubeLength >= dug.tubeLength - LEVEL_TUBE_SLACK_M ? level : dug;
  if (bored.ok || !/not under ground|bore only/.test(bored.reason)) return bored;
  // too little ground for a bore's arch, but a hump of a few metres all along
  // the road, at its own level: a concrete box under a ski piste, a lawn, a
  // square (fine elevation shows the lid's top as the ground: Tignes and Val
  // d'Isère's underpasses stand 5 to 8 m over their roads). A low box, the
  // road where it is, nothing dug
  const lowBox = solveTunnelAs(...overTheStep(path, opts), 'low');
  if (lowBox.ok) return lowBox;
  // mapped as a tunnel, but too little ground over it: on a hillside (the
  // 30 m elevation smooths a cliff road's rock away) a gallery; under flat
  // ground (a city) cut and cover
  if (!opts.streetsOver && crossSlope(path, opts.groundAt) > HILLSIDE_SLOPE) {
    const gal = solveGallery(path, opts);
    return gal.ok ? gal : bored;
  }
  const cc = solveTunnelAs(path, opts, true);
  return cc.ok ? cc : bored;
}

// Galleries: a roof on a wall on the uphill side and columns on the valley
// side, over the road where it is (on the surface); the hillside cut back
// behind the wall and over the roof.
const HILLSIDE_SLOPE = 0.12;           // ground across the road steeper than this: a hillside
const GAL_H = 5.2;                     // clear height under the roof
const GAL_ROOF_M = 0.7;
const GAL_WALL_T = 0.6;
const GAL_COLUMN_EVERY_M = 5;
const GAL_COLUMN_M = 0.6;
const GAL_RIB_M = 0.45;                // pilasters and roof beams stand out this far
const GAL_BENCH_SLOPE = 0.07;           // the survey level across the lanes within this: the road's bench is in it
const GAL_BENCH_OUT_M = 10;            // ...looked for this far outside each end too
const GAL_ROOF_SEEN_M = 2.5;           // a level stretch this far over the road carried through: the roof in the survey
const GAL_VERGE_M = 2;                 // the valley side's verge: level with the road this far out, then falling away
const GAL_VERGE_FALL = 0.5;            // ...at this slope at most (fill)
const GAL_VALLEY_CLEAR_M = 3;          // the valley side's ground kept down to the road this far past the columns

/** The ground's slope across a path (median over its stations, rise per metre). */
function crossSlope(path, groundAt) {
  const st = stations(path.xy, 4);
  const D = path.half + WALKWAY_M + 12;
  const v = st.map((p) => {
    const [xr, yr] = lateral(p, D); const [xl, yl] = lateral(p, -D);
    return Math.abs(groundAt(xr, yr) - groundAt(xl, yl)) / (2 * D);
  }).sort((a, b) => a - b);
  return v[v.length >> 1] ?? 0;
}

/** A gallery over a path (the road on the ground, smoothed): a tunnel of kind 'gallery'. */
// The lowest ground under a gallery's valley-side edge at a station: from a metre inside it to ARCADE_FOOT_LOOK_M out.
function galleryFootAt(q, side, edgeU, groundAt) {
  let lo = Infinity;
  for (let o = edgeU - 1; o <= edgeU + ARCADE_FOOT_LOOK_M; o += 0.5) { const [x, y] = lateral(q, side * o); lo = Math.min(lo, groundAt(x, y)); }
  return Number.isFinite(lo) ? lo : q.z;
}
export function solveGallery(path, { groundAt, squareSize = 1 }) {
  const st = stations(path.xy);
  const n = st.length;
  const L = st[n - 1].s;
  if (L < 10) return { ok: false, reason: `short (${Math.round(L)} m)`, length: L };
  const W = path.half + WALKWAY_M;
  const g = st.map((p) => groundAt(p.x, p.y));
  // the uphill side (+1 right of travel, -1 left): where the ground is higher
  const D = W + 12;
  let rise = 0;
  for (const p of st) {
    const [xr, yr] = lateral(p, D); const [xl, yl] = lateral(p, -D);
    rise += groundAt(xr, yr) - groundAt(xl, yl);
  }
  const uphill = rise >= 0 ? 1 : -1;
  // The road's height. Where the survey holds the road's bench (level across
  // the lanes) the road is where it is. Under a roof a fine survey often has
  // no bench: the roof is taken out of the ground model and the hillside
  // drawn straight through, from the slope above to the verge on the valley
  // side, 1 to 2 m over the real road at the centre line (Tignes, D 87A: a
  // cantilevered roof, the verge level with the road). There the height is
  // carried through from the stations that have a bench (the ends always),
  // kept between the valley-side ground and the centre line's.
  // (only where the survey shows the road at all: a bench at the gallery's
  // ends or just outside them. A coarse survey holds no bench anywhere, a
  // smooth slope through the road and its approaches alike: there the
  // centre line's height stays the road's, half in cut and half on fill)
  const lane = Math.max(1.5, path.half * 0.8);
  const level = (p) => {
    const [xr, yr] = lateral(p, lane); const [xl, yl] = lateral(p, -lane);
    return Math.abs(groundAt(xr, yr) - groundAt(xl, yl)) / (2 * lane) <= GAL_BENCH_SLOPE;
  };
  const outside = (p, sgn) => ({ ...p, x: p.x + sgn * p.tx * GAL_BENCH_OUT_M, y: p.y + sgn * p.ty * GAL_BENCH_OUT_M });
  const surveyed = level(st[0]) || level(st[n - 1]) || level(outside(st[0], -1)) || level(outside(st[n - 1], 1));
  const bench = st.map((p, i) => !surveyed || i === 0 || i === n - 1 || level(p));
  const zRaw = g.slice();
  // (a survey that kept the roof: level across the lanes like a bench, GAL_H and more over the road. Tignes'
  // Paravalanche des Pigettes: the roof read as the road at four stations, a 40 m gallery's road humped 4.3 m at
  // 30 %. An end standing on it takes the open road's height just outside; inside, a level stretch is the road's
  // only within GAL_ROOF_SEEN_M of the line carried between the benches already known, nearest ones first)
  let roofSeen = 0;
  if (surveyed) {
    for (const [i, sgn] of [[0, -1], [n - 1, 1]]) {
      const o = outside(st[i], sgn);
      const go = groundAt(o.x, o.y);
      if (level(o) && g[i] - go > GAL_ROOF_SEEN_M) { zRaw[i] = go; roofSeen++; }
    }
    const known = st.map((p, i) => i === 0 || i === n - 1);
    const carriedAt = (i) => {
      let a = i - 1; while (!known[a]) a--;
      let b = i + 1; while (!known[b]) b++;
      return zRaw[a] + ((zRaw[b] - zRaw[a]) * (st[i].s - st[a].s)) / (st[b].s - st[a].s);
    };
    // outward from the known stations, a step at a time: a bench next to a known one is judged against it
    for (let pass = 0, grew = true; grew && pass < n; pass++) {
      grew = false;
      for (const dir of [1, -1]) {
        for (let i = dir > 0 ? 1 : n - 2; i > 0 && i < n - 1; i += dir) {
          if (known[i] || !bench[i] || !known[i - dir]) continue;
          if (Math.abs(g[i] - carriedAt(i)) <= GAL_ROOF_SEEN_M) { known[i] = true; grew = true; }
        }
      }
    }
    // (benches with no known neighbour: judged against the carried line as it stands)
    for (let i = 1; i < n - 1; i++) {
      if (known[i] || !bench[i]) continue;
      if (Math.abs(g[i] - carriedAt(i)) <= GAL_ROOF_SEEN_M) known[i] = true;
      else { bench[i] = false; roofSeen++; }
    }
  }
  let unbenched = 0;
  for (let i = 1; i < n - 1; i++) {
    if (bench[i]) continue;
    unbenched++;
    let a = i - 1; while (!bench[a]) a--;
    let b = i + 1; while (!bench[b]) b++;
    const carried = zRaw[a] + ((zRaw[b] - zRaw[a]) * (st[i].s - st[a].s)) / (st[b].s - st[a].s);
    const [xv, yv] = lateral(st[i], -uphill * (W + GAL_VERGE_M));
    const valley = groundAt(xv, yv);
    zRaw[i] = Math.min(Math.max(carried, Math.min(valley, g[i])), g[i]);
  }
  // smoothed; its ends on the ground (it runs on over the terrain beyond them)
  const z = smoothPinned(zRaw, STEP_M, SMOOTH_SIGMA_M);
  const line = st.map((p, i) => ({ ...p, z: z[i], g: g[i], kind: 'tube', wl: W, wr: W }));
  // (the ground under the valley-side edge at each station, the lowest a few metres out: the gallery's valley wall
  // runs down into it. Filled up to the road instead, the Axenstrasse's stood on an embankment 15 m over the lake
  // shore out to 30 m)
  const foot = line.map((q) => galleryFootAt(q, -uphill, W + 0.5 + GAL_WALL_T, groundAt));
  return {
    ok: true, kind: 'gallery', line, iS: 0, iN: n - 1, foot,
    portals: [false, false], portalKind: ['edge', 'edge'],
    W, wall: GAL_H, arch: 0, crown: GAL_H, need: GAL_H + GAL_ROOF_M, headTop: GAL_H + GAL_ROOF_M,
    uphill, unbenched, roofSeen,
    length: L, tubeLength: L, fill: 0, short: 0, dips: [], exposed: [], squareSize,
    headDepth: 0, stepAt: 0, wingT: GAL_WALL_T, wingD: W, headHalf: W + GAL_WALL_T + 1,
    wings: { [-1]: new Map(), [1]: new Map() }, maxExtra: 0, cuts: [],
  };
}

// The ground a gallery wants. Under the roof: the road's floor. On the
// uphill side there is no wall: the hillside itself is the back of the
// gallery, coming up from the walkway's edge to the roof's top within
// GAL_BANK_M, level over the roof's edge, then eased back into the hillside
// over GAL_BLEND_M (filled where it stood lower: a gallery on a gentle slope
// is backfilled, never a roof standing on its own; where the rock stood far
// higher, cut back no steeper than FACE_SLOPE). Past either end the fill
// eases out along the road the same way. The valley side is only cut down
// (1:1) where it stands over the road.
const GAL_BANK_M = 1.2;                // the walkway's edge to the roof's top, sideways
const GAL_BLEND_M = 10;                // the backfill eased into the hillside over this
/** How far a gallery's roof reaches from its line (the wider, uphill side). */
export const galleryRoofHalf = (t) => t.W + 0.5 + GAL_BANK_M + GAL_WALL_T;
/** A gallery's (and an arcade's) roof top over its road. */
export const GALLERY_TOP_M = GAL_H + GAL_ROOF_M;
const galEnd = (t, n) => Math.min(n.s - t.line[0].s, t.line[t.line.length - 1].s - n.s) <= GAL_END_FLUSH_M;
function galleryGroundAt(t, x, y, h) {
  const n = nearestOnTunnel(t, x, y, t.W + GAL_WALL_T + 60);
  if (!n) return h;
  const inner = t.W + 0.5;
  const bankEnd = inner + GAL_BANK_M;
  const crest = bankEnd + GAL_WALL_T + 0.5;   // (level to here: the roof's edge buried)
  const ease = (f) => f * f * (3 - 2 * f);
  if (n.beyond) {
    // past an end: only the uphill fill, easing out along the road too
    const end = n.s <= t.line[0].s + 1e-6 ? 0 : t.line.length - 1;
    const p = t.line[end];
    const out = end === 0 ? -1 : 1;
    const along = ((x - p.x) * p.tx + (y - p.y) * p.ty) * out;
    const side = (x - p.x) * p.ty - (y - p.y) * p.tx;     // + right of travel (lateral()'s sign)
    if ((Math.sign(side) || 1) !== t.uphill || Math.abs(side) <= inner) return h;
    const top = p.z + t.headTop * Math.min(1, (Math.abs(side) - inner) / GAL_BANK_M);
    const f = ease(Math.min(1, (Math.max(0, Math.abs(side) - crest) + Math.max(0, along)) / GAL_BLEND_M));
    return Math.max(h, top + (h - top) * f);
  }
  const ad = Math.abs(n.d);
  if ((Math.sign(n.d) || 1) === t.uphill) {
    // (level under the wall and a square behind it: the bank rising from the
    // walkway's edge stood through the wall's foot in teeth on the terrain's grid)
    const foot = Math.min(bankEnd - 0.1, inner + (t.squareSize || 1) + 0.05);
    if (ad <= foot) return t.keepWall || galEnd(t, n) ? n.z : n.z - ARCADE_FLOOR_UNDER_M;
    const top = n.z + t.headTop;
    if (ad <= bankEnd) return n.z + t.headTop * ((ad - foot) / (bankEnd - foot));
    const over = Math.max(0, ad - crest);
    const face = Math.min(h, top + FACE_SLOPE * over);   // the rock cut back where it stands higher
    if (over >= GAL_BLEND_M) return face;
    return Math.max(top + (h - top) * ease(over / GAL_BLEND_M), face);
  }
  const edge = inner + GAL_WALL_T;
  if (ad <= edge) return t.keepWall || galEnd(t, n) ? n.z : n.z - ARCADE_FLOOR_UNDER_M;
  // valley side: no ground over the road showing between the columns; a
  // verge level with the road, then falling away (never a drop at the
  // lane's edge where the ground below was lower)
  // (nothing filled: the valley wall stands under the edge, down into the ground; a gallery with its terrain left
  // as it was, shaping off, keeps the old verge)
  const out = ad - edge;
  const clear = Math.min(h, n.z + Math.max(0, out - GAL_VALLEY_CLEAR_M));
  if (!t.keepWall) return clear;
  return Math.max(clear, n.z - Math.max(0, out - GAL_VERGE_M) * GAL_VERGE_FALL);
}

/** A gallery as triangles: roof slab, valley-side columns and beam (the hillside is its back); pieces like a tube's. */
function buildGalleryGeometry(t) {
  const T = makeTris();
  gallerySection(T, t, t.line, { up: t.uphill, keepWall: !!t.keepWall, floor: !t.keepWall, foot: t.keepWall ? null : t.foot });
  return [{ pos: T.pos, uv: T.uv, from: t.line[0].s, to: t.line[t.line.length - 1].s }];
}

/**
 * A gallery's section along `line` (stations as a tunnel's): the roof slab on
 * the uphill wall and the valley-side columns and beam, `up` the uphill side
 * (+1 right of travel). `floor`: a slab under the road as well (an arcade
 * along a bored tunnel stands where the terrain is opened for the tube: the
 * road decal lands on it, as on a tube's floor).
 */
function gallerySection(T, t, line, { up, keepWall = false, floor = false, foot = null }) {
  const inner = t.W + 0.5;
  const at = (p, u, v) => { const [x, y] = lateral(p, u); return [x, y, p.z + v]; };
  // a box-section strip along the line between offsets u0..u1 (right of
  // travel) and heights v0..v1: its four long faces, and end caps
  const strip = (u0, u1, v0, v1) => {
    const corners = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    const mid = [(u0 + u1) / 2, (v0 + v1) / 2];
    for (let i = 0; i + 1 < line.length; i++) {
      const p = line[i]; const q = line[i + 1];
      const c = at(p, mid[0], mid[1]);
      const want = (cc) => [cc[0] - c[0], cc[1] - c[1], cc[2] - c[2]];
      for (let k = 0; k < 4; k++) {
        const [ua, va] = corners[k]; const [ub, vb] = corners[(k + 1) % 4];
        const a = at(p, ua, va); const b = at(p, ub, vb); const cq = at(q, ua, va); const d = at(q, ub, vb);
        const U = [p.s / 4, q.s / 4];
        T.tri(a, b, cq, [[U[0], 0], [U[0], 1], [U[1], 0]], want);
        T.tri(b, d, cq, [[U[0], 1], [U[1], 1], [U[1], 0]], want);
      }
    }
    for (const [i, sgn] of [[0, -1], [line.length - 1, 1]]) {
      const p = line[i];
      const [a, b, c, d] = corners.map(([u, v]) => at(p, u, v));
      const want = () => [sgn * p.tx, sgn * p.ty, 0];
      T.tri(a, b, c, [[0, 0], [1, 0], [1, 1]], want);
      T.tri(a, c, d, [[0, 0], [1, 1], [0, 1]], want);
    }
  };
  // the roof, its uphill edge run into the bank (no wall: the hillside
  // is the gallery's back, galleryGroundAt); with the terrain left as it
  // was (shaping off: t.keepWall) a concrete wall instead
  const roofDown = inner + GAL_WALL_T;
  const roofUp = keepWall ? roofDown : inner + GAL_BANK_M + GAL_WALL_T;
  // (past the walls by ARCADE_FLOOR_PAST_M: over the squares the terrain opens under the gallery, their corners on a
  // diagonal included; on the uphill side it lies behind the wall and under the roof)
  if (floor) strip(-roofDown - ARCADE_FLOOR_PAST_M, roofDown + ARCADE_FLOOR_PAST_M, -LINING_M, 0);
  strip(up > 0 ? -roofDown : -roofUp, up > 0 ? roofUp : roofDown, GAL_H, GAL_H + GAL_ROOF_M);
  // the uphill wall: concrete from the road's edge to the roof, in front of
  // the bank (avalanche galleries stand on a retaining wall against the
  // slope, ribbed with pilasters that carry the roof's beams: Tignes D 87A)
  const wallU = up * (inner + GAL_WALL_T / 2);
  strip(wallU - GAL_WALL_T / 2, wallU + GAL_WALL_T / 2, -0.5, GAL_H);
  const beamU = -up * (inner + GAL_WALL_T / 2);
  strip(beamU - GAL_WALL_T / 2, beamU + GAL_WALL_T / 2, GAL_H - 0.8, GAL_H);             // valley beam
  // a box at a station: offsets u0..u1 across, ±h along, heights v0..v1 (its four sides and underside)
  const box = (p, u0, u1, h, v0, v1) => {
    const c = (a, u, v) => { const [x, y] = lateral(p, u); return [x + p.tx * a, y + p.ty * a, p.z + v]; };
    const o = c(0, (u0 + u1) / 2, (v0 + v1) / 2);
    const want = (cc) => [cc[0] - o[0], cc[1] - o[1], cc[2] - o[2]];
    const quad = (A, B, C, D) => { T.tri(A, B, C, [[0, 0], [1, 0], [1, 1]], want); T.tri(A, C, D, [[0, 0], [1, 1], [0, 1]], want); };
    quad(c(-h, u0, v0), c(h, u0, v0), c(h, u0, v1), c(-h, u0, v1));
    quad(c(h, u1, v0), c(-h, u1, v0), c(-h, u1, v1), c(h, u1, v1));
    quad(c(-h, u1, v0), c(-h, u0, v0), c(-h, u0, v1), c(-h, u1, v1));
    quad(c(h, u0, v0), c(h, u1, v0), c(h, u1, v1), c(h, u0, v1));
    quad(c(-h, u0, v0), c(-h, u1, v0), c(h, u1, v0), c(h, u0, v0));
  };
  // every GAL_COLUMN_EVERY_M: a column under the valley beam, a pilaster on
  // the wall and a beam under the roof between them
  const h = GAL_COLUMN_M / 2;
  const wallFace = up * inner;
  // the valley wall: under the valley edge (the floor slab's, or the columns' line), from the floor down to
  // ARCADE_FOOT_BURY_M under the ground there (foot: per station of `line`)
  if (foot) {
    const uo = -up * (floor ? roofDown + ARCADE_FLOOR_PAST_M : roofDown); const ui = uo + up * GAL_WALL_T;
    const top = floor ? -LINING_M : -0.5;
    const bot = (k) => Math.min(top - 0.3, (foot[k] ?? line[k].z) - ARCADE_FOOT_BURY_M - line[k].z);
    for (let k = 0; k + 1 < line.length; k++) {
      const p = line[k]; const q = line[k + 1]; const bp = bot(k); const bq = bot(k + 1);
      const c = at(p, (uo + ui) / 2, bp / 2);
      const want = (cc) => [cc[0] - c[0], cc[1] - c[1], cc[2] - c[2]];
      const quad = (A, B, C, Dd, uv) => { T.tri(A, B, C, [uv[0], uv[1], uv[2]], want); T.tri(A, C, Dd, [uv[0], uv[2], uv[3]], want); };
      const V0 = p.s / 4; const V1 = q.s / 4;
      for (const u of [uo, ui]) quad(at(p, u, top), at(q, u, top), at(q, u, bq), at(p, u, bp), [[V0, 0], [V1, 0], [V1, -bq / 4], [V0, -bp / 4]]);
      quad(at(p, ui, bp), at(q, ui, bq), at(q, uo, bq), at(p, uo, bp), [[V0, 0], [V1, 0], [V1, 0.15], [V0, 0.15]]);
    }
  }
  let next = line[0].s;
  for (const p of line) {
    if (p.s < next) continue;
    next = p.s + GAL_COLUMN_EVERY_M;
    box(p, beamU - h, beamU + h, h, -0.5, GAL_H - 0.8);
    box(p, Math.min(wallFace, wallFace - up * GAL_RIB_M), Math.max(wallFace, wallFace - up * GAL_RIB_M), h, -0.5, GAL_H - GAL_RIB_M);
    box(p, Math.min(wallFace, beamU), Math.max(wallFace, beamU), h, GAL_H - GAL_RIB_M, GAL_H);
  }
}

// A low box's lid often runs on past the end of the mapped tunnel way (the
// way ends inside the portal, or the lid's slab reaches out over the road):
// the survey's step down to the road lies a few metres out along the
// approach. The path taken out to just past that step, the approach
// shortened by as much, so the box's face stands where the ground comes down
// (left short, the approach road climbed the lid's edge: a mound in the mouth).
const LOW_STEP_REACH_M = 30;           // the step looked for this far out
const LOW_STEP_M = 1.5;                // ground this much over the lowest out there: still the lid
function overTheStep(path, opts) {
  const approaches = [...(opts.approaches || [null, null])];
  let xy = path.xy;
  for (const e of [0, 1]) {
    const a = approaches[e];
    if (a && (Number.isFinite(a.deckZ) || a.onBridge)) continue;
    // (no approach line, or a short one: the way ends at a junction under
    // the lid. The tunnel's own direction carried on: the box only follows
    // it while the lid stands over the road)
    let line = a?.xy?.length >= 2 ? a.xy : null;
    const reachOf = (pts) => { let L = 0; for (let i = 1; i < pts.length; i++) L += fastHypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return L; };
    const synthetic = !line || reachOf(line) < 8;
    if (synthetic) {
      const end = e === 0 ? xy[0] : xy[xy.length - 1];
      const back = e === 0 ? xy[Math.min(xy.length - 1, 2)] : xy[Math.max(0, xy.length - 3)];
      const L = fastHypot(end[0] - back[0], end[1] - back[1]);
      if (!(L > 0.5)) continue;
      const ux = (end[0] - back[0]) / L; const uy = (end[1] - back[1]) / L;
      line = [end, [end[0] + ux * LOW_STEP_REACH_M, end[1] + uy * LOW_STEP_REACH_M]];
    }
    const ap = stations(line).filter((p) => p.s <= LOW_STEP_REACH_M);
    if (ap.length < 3) continue;
    // (the highest ground across the carriageway: the data pull's road
    // smoothing has often cut a notch through the lid's edge along the
    // centre line, the lid still standing 3 to 5 m over the rest of the road)
    // (... and the middle one of five across, not the highest: an approach
    // in a trench has walls beside it all the way out, a lid covers the road)
    const side = Math.max(1.5, (path.half || 3) * 0.9);
    const g = ap.map((p) => [-1, -0.5, 0, 0.5, 1].map((f) => (f ? opts.groundAt(...lateral(p, f * side)) : opts.groundAt(p.x, p.y))).sort((u, v) => u - v)[2]);
    const ref = Math.min(...g);
    if (!(Math.max(g[0], g[1] ?? -Infinity) - ref > LOW_STEP_M)) continue;
    let k = 0;
    for (let i = 0; i < ap.length; i++) if (g[i] > ref + LOW_STEP_M) k = i;
    const cut = Math.min(ap.length - 1, k + 1);
    if (cut < 1) continue;
    // (the lid still up at the end of the reach: no step found, nothing added)
    if (k >= ap.length - 1) continue;
    const added = ap.slice(1, cut + 1).map((p) => [p.x, p.y]);
    xy = e === 0 ? [...added.reverse(), ...xy] : [...xy, ...added];
    // (the approach from the new end on: what is left of its line)
    const from = ap[cut];
    if (synthetic) { approaches[e] = null; continue; }
    const rest = a.xy.filter((q, i) => {
      let acc = 0;
      for (let j = 1; j <= i; j++) acc += fastHypot(a.xy[j][0] - a.xy[j - 1][0], a.xy[j][1] - a.xy[j - 1][1]);
      return acc > from.s + 1e-6;
    });
    approaches[e] = rest.length >= 1 ? { ...a, xy: [[from.x, from.y], ...rest] } : null;
  }
  return xy === path.xy ? [path, opts] : [{ ...path, xy }, { ...opts, approaches }];
}

// The lid over a low box where a street crosses it: the street's own ground beside the trench, read along the
// street's line just past the tunnel's corridor on each side and interpolated across it; -Infinity away from a
// street. (planar: the street's line from its nearest point to p, walked out both ways)
const MIN_LOW_UNDER_STREET_M = 8;  // a low box under a crossing street: covered this far at least
const STREET_LID_CLEAR_M = 2;     // past the tunnel's corridor by this much: the street's own ground
const STREET_LID_REACH_M = 60;    // looked for this far along the street each way
const STREET_LID_LOOK_M = 20;     // past the corridor, the highest ground within this far (until it stops rising)
const STREET_LID_CREST_M = 0.3;   // ground this much under the highest so far: past the crest
function streetLidOf(path, W, streets, groundAt) {
  const tube = path.xy;
  const distToTube = (x, y) => {
    let best = Infinity;
    for (let i = 0; i + 1 < tube.length; i++) {
      const [ax, ay] = tube[i]; const [bx, by] = tube[i + 1];
      const dx = bx - ax; const dy = by - ay; const L2 = dx * dx + dy * dy;
      const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)) : 0;
      const ex = ax + t * dx - x; const ey = ay + t * dy - y; const d = ex * ex + ey * ey;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  };
  const clear = W + STREET_LID_CLEAR_M;
  return (p) => {
    let lid = -Infinity;
    for (const s of streets) {
      const xy = s.xy;
      // nearest point on the street to p, as (segment, t) and its distance
      let bi = -1; let bt = 0; let bd = Infinity;
      for (let i = 0; i + 1 < xy.length; i++) {
        const [ax, ay] = xy[i]; const [bx, by] = xy[i + 1];
        const dx = bx - ax; const dy = by - ay; const L2 = dx * dx + dy * dy;
        const t = L2 > 0 ? Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / L2)) : 0;
        const ex = ax + t * dx - p.x; const ey = ay + t * dy - p.y; const d = ex * ex + ey * ey;
        if (d < bd) { bd = d; bi = i; bt = t; }
      }
      // (the street over any part of the tube's width: at a slant it covers the tube's side well past the centre line)
      if (bi < 0 || Math.sqrt(bd) > s.half + W) continue;
      // walk the street's line out each way to the first point clear of the tunnel's corridor
      const walk = (dir) => {
        let i = bi; let t = bt; let gone = 0; let best = null; let first = null;
        while (gone < STREET_LID_REACH_M) {
          const [ax, ay] = xy[i]; const [bx, by] = xy[i + 1];
          const segL = fastHypot(bx - ax, by - ay) || 1e-9;
          const step = 0.5 / segL;
          t += dir * step; gone += 0.5;
          if (t > 1) { if (i + 2 >= xy.length) return null; i++; t = 0; continue; }
          if (t < 0) { if (i <= 0) return null; i--; t = 1; continue; }
          const x = ax + t * (bx - ax); const y = ay + t * (by - ay);
          if (distToTube(x, y) < clear) continue;
          // (past the corridor, the highest ground along the street until it stops rising: the data pull's road
          // smoothing pulls a street's ground down toward the trench for some metres beyond it)
          if (first === null) first = gone;
          const zg = groundAt(x, y);
          if (!best || zg > best.z) best = { z: zg, gone };
          else if (zg < best.z - STREET_LID_CREST_M) return best;
          if (gone - first > STREET_LID_LOOK_M) return best;
        }
        return best;
      };
      const a = walk(-1); const b = walk(1);
      if (!a || !b) continue;
      const z = a.z + ((b.z - a.z) * a.gone) / (a.gone + b.gone);
      if (z > lid) lid = z;
    }
    return lid;
  };
}

// A long low box's road under its lid: lowered to the median over LOW_LID_MEDIAN_M of the lowest ground across the
// roof (gLow; a street's hump or a kiosk on the lid is not the box) less the box's depth and LOW_LID_UNDER_M, where
// the straight line would put the roof over it; never raised (a lid thicker than the box over a level road leaves the
// road level: the ceiling sits lower in it). Only where the lid (g) stands over the line, less what fill makes up:
// the open approach past the portal faces keeps the line. Held in a cone the grade allows from both pinned ends; the
// caller pins, grades and smooths it. A box shorter than LOW_FOLLOW_MIN_M keeps the straight line between its ends
// (they say more than its lid; its crown fits instead).
const LOW_LID_MEDIAN_M = 20;
const LOW_FOLLOW_MIN_M = 100;
const LOW_LID_UNDER_M = 0.5;    // ... its roof this far under that ground: a street over it rides on the ground, not
                                // on the slab's edge
function followLid(straight, g, gLow, st, need, maxGrade) {
  const n = straight.length;
  const L = st[n - 1].s;
  if (L < LOW_FOLLOW_MIN_M) return straight;
  const r = Math.max(1, Math.round(LOW_LID_MEDIAN_M / 2 / STEP_M));
  const gl = maxGrade * 0.97;
  const lidded = straight.map((v, i) => i > 0 && i < n - 1 && g[i] - v >= need - LOW_FILL_M);
  // (the lid's median over the lidded stations only: the open road's ground by a portal face is no lid)
  const want = new Array(n).fill(NaN);
  const win = [];
  for (let i = 0; i < n; i++) {
    if (!lidded[i]) continue;
    win.length = 0;
    for (let k = Math.max(0, i - r); k <= Math.min(n - 1, i + r); k++) if (lidded[k]) win.push(gLow[k]);
    win.sort((a, b) => a - b);
    want[i] = Math.min(straight[i], win[win.length >> 1] - need - LOW_LID_UNDER_M);
  }
  want[0] = straight[0]; want[n - 1] = straight[n - 1];
  // (the open stations between: a straight run from the last height known to the next, never over the line: the
  // approach climbing on its line to the face and the box's road stepping down under the lid there left a 0.2 m step)
  const out = want.slice();
  let prev = 0;
  for (let i = 1; i < n; i++) {
    if (!Number.isFinite(want[i])) continue;
    for (let k = prev + 1; k < i; k++) {
      const f = (st[k].s - st[prev].s) / (st[i].s - st[prev].s || 1);
      out[k] = Math.min(straight[k], want[prev] + (want[i] - want[prev]) * f);
    }
    prev = i;
  }
  for (let i = 0; i < n; i++) {
    const s = st[i].s;
    let v = Math.min(Math.max(out[i], straight[0] - gl * s), straight[0] + gl * s);
    v = Math.min(Math.max(v, straight[n - 1] - gl * (L - s)), straight[n - 1] + gl * (L - s));
    out[i] = v;
  }
  return out;
}

function solveTunnelAs(path, { groundAt, approaches = [null, null], isFreeEnd = () => false, squareSize = 1, raw = false, overStreets = [], knownZ = null, freeZ = null, levelTube = null }, mode, digMax = Infinity) {
  // mode: false a bore, true a cut-and-cover box sunk under the street, 'low' a low box at the road's own level
  // (a railway's own grade where its kind climbs steeper than a road: a funicular's tunnel climbs its mountain at
  // 50 % and more; held to a road's 6 % the Funival's ends, 768 m apart in height over 1.6 km, left it on the surface)
  const MAXG = Number.isFinite(path.grade) ? Math.max(MAX_GRADE, path.grade) : MAX_GRADE;
  const cutCover = mode === true;
  const low = mode === 'low';
  const st = stations(path.xy);
  const n = st.length;
  const L = st[n - 1].s;
  if (L < (path.foot ? FOOT_MIN_TUBE_M : MIN_TUBE_M)) return { ok: false, reason: `short (${Math.round(L)} m)`, length: L };
  const W = path.half + (path.foot ? FOOT_SIDE_M : WALKWAY_M);
  let wall = cutCover ? CC_WALL_M : low ? (path.foot ? FOOT_WALL_M : LOW_WALL_M) : WALL_M;
  const arch = cutCover ? CC_ARCH_M : low ? (path.foot ? FOOT_ARCH_M : LOW_ARCH_M) : archRise(W);
  let crown = wall + arch;                     // inner crown over the road
  let need = crown + LINING_M + (cutCover ? CC_COVER_M : low ? LOW_COVER_M : MIN_COVER_M); // ground over the road
  // (a low box: the lid as it stands across the lanes, the lower of its two sides
  // (or the centre line, if higher). The data pull's road smoothing cuts a notch through a lid's
  // end along the centre line, a few metres wide, and the box then stopped
  // short of the real portal, a street on the lid left hanging over the open
  // road)
  // (a lid stands on both sides of the lanes: a hillside, high on one side only, is not one)
  const lidAt = (p) => {
    const side = Math.max(1.5, (path.half || 3) * 0.9);
    const at = (f) => groundAt(...lateral(p, f * side));
    return Math.max(groundAt(p.x, p.y), Math.min(Math.max(at(-1), at(-0.5)), Math.max(at(0.5), at(1))));
  };
  // (a low box under a street: where the street crosses, its lid is the street's own ground beside the trench.
  // Ground models take a deck away: the D 87A's 24 m under the D 902 by the Tignes dam shows as the lower road's
  // open trench, 5 m under the D 902 on both sides; the lid read from the trench was missing and the road was left
  // on the ground, the D 902 1.8 m over it)
  const streetLid = low && overStreets.length ? streetLidOf(path, W, overStreets, groundAt) : null;
  const g = st.map((p) => (low ? Math.max(lidAt(p), streetLid ? streetLid(p) : -Infinity) : groundAt(p.x, p.y)));
  // (a chunked level: the road's height where a finished neighbouring chunk has already built it, see below)
  const kz = knownZ ? st.map((p) => knownZ(p.x, p.y)) : null;
  const known = (i) => !!kz && Number.isFinite(kz[i]);
  const free = [isFreeEnd(st[0].x, st[0].y), isFreeEnd(st[n - 1].x, st[n - 1].y)];
  // (onBridge: a bridge whose deck is solved after the tunnels, its height
  // still unknown: the portal's height from the ground as at a road end)
  const bridged = [0, 1].map((e) => Number.isFinite(approaches[e]?.deckZ) || !!approaches[e]?.onBridge);
  // a box sunk below a bridge's deck: no way down to it
  if (cutCover && (bridged[0] || bridged[1])) return { ok: false, reason: 'a bridge meets a cut-and-cover tunnel', length: L };
  const endZ = [0, n - 1].map((i, e) => {
    const a = approaches[e];
    if (a && Number.isFinite(a.deckZ)) return a.deckZ;
    // (onto a bridge: the ground out along it may be the river under the
    // deck; at least under the hill at the tunnel's end by the cover)
    if (a?.onBridge) return Math.max(fitApproachHeight(a.xy, groundAt) ?? -Infinity, g[i] - need);
    // (the road's own ground at the end, not the lid beside it)
    return fitApproachHeight(a?.xy, groundAt) ?? groundAt(st[i].x, st[i].y);
  });

  // At a free end (the map's edge cuts the tunnel) the road's height is not
  // known: under the ground there, no steeper than MAXG from the other
  // end (the ground at the edge can be a cliff top over the bore).
  const fromOther = (e) => {
    const zo = endZ[1 - e];
    return clamp(g[e ? n - 1 : 0] - need, zo - MAXG * L, zo + MAXG * L);
  };
  if (free[0] && free[1]) { endZ[0] = g[0] - need; endZ[1] = g[n - 1] - need; }
  else if (free[0]) endZ[0] = fromOther(0);
  else if (free[1]) endZ[1] = fromOther(1);
  // A chunked level (services/levelTunnelPlan.js): a free end is where this chunk's grid cuts the tunnel, not where
  // the tunnel ends, and the level knows the tunnel's whole line from portal to portal. The end takes its height
  // from that line. ("Under the ground there" put a tunnel under a mountain hundreds of metres over its real line.)
  for (const e of [0, 1]) if (free[e] && Number.isFinite(freeZ?.[e])) endZ[e] = freeZ[e];
  // No road climbs from one end to the other (mismatched OSM ends, or the
  // elevation data): left on the ground rather than a ramp inside the hill.
  const rise = Math.abs(endZ[1] - endZ[0]);
  if (!cutCover && rise > MAXG * 1.5 * L + 5) return { ok: false, reason: `ends ${Math.round(rise)} m apart in height over ${Math.round(L)} m`, length: L };
  let z;
  if (cutCover) {
    // the box under the street all along, no steeper than MAXG (the
    // highest such line: as shallow as it can be)
    const u = g.map((v) => v - need);
    z = u.slice();
    for (let i = 1; i < n; i++) z[i] = Math.min(z[i], z[i - 1] + MAXG * (st[i].s - st[i - 1].s));
    for (let i = n - 2; i >= 0; i--) z[i] = Math.min(z[i], z[i + 1] + MAXG * (st[i + 1].s - st[i].s));
    z = smoothPinned(z, STEP_M, SMOOTH_SIGMA_M).map((v, i) => Math.min(v, u[i]));
    // the cap cut steps back into the smoothed line where the street's
    // ground jumps (a flat landing inside the portal, then 0.3 m up in 2 m:
    // cars grounded on it): the grade limit again, by lowering only (more
    // cover; a hair under the limit, as the checks judge it)
    const g2 = MAXG * 0.97;
    for (let i = 1; i < n; i++) z[i] = Math.min(z[i], z[i - 1] + g2 * (st[i].s - st[i - 1].s));
    for (let i = n - 2; i >= 0; i--) z[i] = Math.min(z[i], z[i + 1] + g2 * (st[i + 1].s - st[i].s));
  } else {
    // The straight grade between the portals, lowered under the hill where it
    // would come too close to the surface, as far as the grade allows.
    z = st.map((p) => endZ[0] + ((endZ[1] - endZ[0]) * p.s) / (L || 1));
    // (a low box: the road where it is between its ends, never dug down for cover:
    // under flat ground that is cut and cover's job)
    // (... by digMax at most: see solveTunnel)
    if (!low) z = z.map((v, i) => Math.max(v - digMax, Math.min(v, g[i] - need)));
    // (a long low box: its road at a constant depth under the lid, as a cut-and-cover road under its street. The
    // straight line between the portals of Val d'Isère's 335 m Tunnel des Téléphériques stood 0.9 m too high where
    // the lid rises slower than the line near portal A: Rue du Cocor, on the roof there, climbed 15 % onto it)
    // (the lid as the lowest ground across the roof's width, edge to edge: a flat roof clears all of it. Read as the
    // lid beside the lanes, the roof stood 0.2 m out of the lower half where Rue du Cocor runs along it)
    if (low) {
      const edge = W + LINING_M;
      const gLow = st.map((p, i) => Math.min(g[i], ...[-1, -0.5, 0, 0.5, 1].map((f) => groundAt(...lateral(p, f * edge)))));
      z = followLid(z, g, gLow, st, need, MAXG);
    }
    z[0] = endZ[0];
    z[n - 1] = endZ[1];
    for (let i = 1; i < n; i++) z[i] = Math.max(z[i], z[i - 1] - MAXG * (st[i].s - st[i - 1].s));
    for (let i = n - 2; i >= 0; i--) z[i] = Math.max(z[i], z[i + 1] - MAXG * (st[i + 1].s - st[i].s));
    z = smoothPinned(z, STEP_M, SMOOTH_SIGMA_M);
    // (the lid followed: the smoothing's overshoot taken back to the grade, lowering only)
    if (low) {
      const gl = MAXG * 0.97;
      for (let i = 1; i < n; i++) z[i] = Math.min(z[i], z[i - 1] + gl * (st[i].s - st[i - 1].s));
      for (let i = n - 2; i >= 0; i--) z[i] = Math.min(z[i], z[i + 1] + gl * (st[i + 1].s - st[i].s));
    }
    // (a steep railway's tube kept under its cover after the smoothing, ends pinned: a funicular passing under a
    // gully at 48 % had the dip's bottom smoothed back up through the ground, and was left on the surface)
    if (MAXG > MAX_GRADE && !low) {
      // (one steady slope, not the surface's shape: the line is the straight grade bent only where the ground comes
      // down to it, as few times as that takes. Held under each station's own ground, the Perce-Neige funicular at
      // Tignes copied 650 m of the slope over it, grades from 4 to 52 %, and took a 50 % step under a hollow)
      // (the ends as before: a portal's end comes down to its tube, which is under cover from the first station on;
      // at the map's edge nothing joins the line, and its end goes where the slope takes it)
      const ceil = g.map((v) => v - need);
      const ends = endZ.slice();
      if (n >= 5) {
        // the steady line under the ground alone, carried out to each end at its own slope there
        const inner = st.slice(1, n - 1);
        const zi = steadyUnder(inner, [ceil[1], ceil[n - 2]], ceil.slice(1, n - 1));
        const out = [zi[0] - ((zi[1] - zi[0]) * (st[1].s - st[0].s)) / Math.max(1e-9, st[2].s - st[1].s),
          zi[n - 3] + ((zi[n - 3] - zi[n - 4]) * (st[n - 1].s - st[n - 2].s)) / Math.max(1e-9, st[n - 2].s - st[n - 3].s)];
        for (const e of [0, 1]) {
          const iE = e ? n - 1 : 0;
          if (known(iE) || (free[e] && Number.isFinite(freeZ?.[e]))) continue;
          ends[e] = free[e] ? out[e] : Math.min(endZ[e], out[e]);
          if (free[e]) endZ[e] = ends[e];
        }
      }
      // (the smoothing rounds each bend upward: the ground's hold lowered by what that takes, measured clear of the ends)
      const clearOfEnds = (i) => st[i].s >= 3 * SMOOTH_SIGMA_M && L - st[i].s >= 3 * SMOOTH_SIGMA_M;
      let drop = 0;
      for (let round = 0; round < 4; round++) {
        z = smoothPinned(steadyUnder(st, ends, ceil, drop), STEP_M, SMOOTH_SIGMA_M);
        let over = 0;
        for (let i = 1; i < n - 1; i++) if (clearOfEnds(i)) over = Math.max(over, z[i] - ceil[i]);
        if (over <= 0.02) break;
        drop += over;
      }
      for (let i = 1; i < n - 1; i++) z[i] = Math.min(z[i], ceil[i]);
      // (... and its grade limit again, by lowering only: the cover followed the surface's bumps, a 250 % kink at
      // the Funival's top end)
      const gl = MAXG * 0.97;
      for (let i = 1; i < n; i++) z[i] = Math.min(z[i], z[i - 1] + gl * (st[i].s - st[i - 1].s));
      for (let i = n - 2; i >= 0; i--) z[i] = Math.min(z[i], z[i + 1] + gl * (st[i + 1].s - st[i].s));
    }
  }

  // A chunked level (services/chunkSeamRoads.js): where a finished neighbouring chunk has built this road, the road is
  // at the neighbour's height, exactly; past it this solve's own line, moved by what the two differ where they part
  // and eased back to its own over a length the grade allows (the far portal stays where this solve has it). Two
  // chunks each solve their own cut of a long tunnel: its two halves met 7 m apart at the seam.
  let seamShift = 0;
  if (kz && kz.some(Number.isFinite)) {
    const own = z.slice();
    const diff = (i) => kz[i] - own[i];
    for (let i = 0; i < n; i++) {
      if (known(i)) { z[i] = kz[i]; continue; }
      let a = i - 1; while (a >= 0 && !known(a)) a--;
      let b = i + 1; while (b < n && !known(b)) b++;
      let c = 0;
      if (a >= 0 && b < n) c = diff(a) + ((diff(b) - diff(a)) * (st[i].s - st[a].s)) / (st[b].s - st[a].s || 1);
      else {
        const k = a >= 0 ? a : b; const d = diff(k);
        const room = a >= 0 ? L - st[k].s : st[k].s;
        const ease = Math.min(Math.max(SEAM_EASE_MIN_M, Math.abs(d) / (MAXG * 0.5)), Math.max(room, 1e-6));
        c = d * Math.max(0, 1 - Math.abs(st[i].s - st[k].s) / ease);
      }
      z[i] = own[i] + c;
      if (Math.abs(c) > Math.abs(seamShift)) seamShift = c;
    }
  }

  // Portals: where the ground is first over the bore by the cover, from each
  // end (OSM ends often sit a little out on the approach); at a free end the
  // tube runs on to the map's edge. Where a bridge meets the tunnel the bore
  // runs out to it (out of a cliff face onto the bridge): the stretch with
  // thin cover there is left exposed, never filled.
  // (a low box: a lid up to LOW_FILL_M lower than the box counts, made up with fill over it)
  // (a low box fits under the street the survey shows: its headroom what the lid leaves along its middle, between
  // LOW_MIN_CROWN_M (or OSM's maxheight, a little over it, where tagged lower) and the standard. At the standard
  // height the cover stood up to 1.4 m over the survey, a street over it humped 2 m (Val d'Isère's Tunnel des
  // Téléphériques) and a box's ends stood over the road beside them (the D 87A by the Tignes dam))
  if (low) {
    const lo = Math.floor(n * 0.1); const hi = Math.max(lo + 1, Math.ceil(n * 0.9));
    const clear = [];
    for (let i = lo; i < hi; i++) clear.push(g[i] - z[i] - LINING_M - LOW_COVER_M);
    clear.sort((a, b) => a - b);
    const mid = clear.length ? clear[Math.floor(clear.length / 2)] : crown;
    const lowest = path.foot ? FOOT_MIN_CROWN_M : LOW_MIN_CROWN_M;
    const floor = Number.isFinite(path.maxheight) && path.maxheight > 0 ? Math.min(lowest, path.maxheight + MAXHEIGHT_PAD_M) : lowest;
    const fit = clamp(mid, floor, crown);
    if (fit < crown) { wall = fit - arch; crown = fit; need = crown + LINING_M + LOW_COVER_M; }
  }
  // (a chunk of a chunked level, on a tunnel the level solved whole: the tube is where the whole tunnel has it.
  // A chunk's part with no cover of its own, a stretch the whole tunnel carries through as tube, was left on the
  // ground there against the level's verdict: Chicago's North Garvey Court, 2026-12-11)
  const lt = levelTube ? st.map((p) => levelTube(p.x, p.y)) : null;
  const covered = (i) => (lt && lt[i] != null ? lt[i] : g[i] - z[i] >= need - (low ? lowFillOf(path) : 0) - 1e-6);
  // (a chunked level: an end at the chunk's edge where the neighbour has this road in the open is no free end: the
  // tube starts where the road is first under cover, as at any portal, not at the chunk's edge)
  if (free[0] && known(0) && !covered(0)) free[0] = false;
  if (free[1] && known(n - 1) && !covered(n - 1)) free[1] = false;
  const c0 = z.findIndex((_, i) => covered(i));
  const c1 = n - 1 - [...z].reverse().findIndex((_, k) => covered(n - 1 - k));
  if (c0 < 0 || c1 <= c0) return { ok: false, reason: 'not under ground in the elevation data', length: L };
  let iS = free[0] || bridged[0] ? 0 : c0;
  let iN = free[1] || bridged[1] ? n - 1 : c1;
  // the terrain left as it is (terrain shaping off, fine elevation): the
  // tube runs on out to where the ground comes down to the road (the portal
  // face the survey has; its concrete stands out of the slope, the portal
  // holes keep the ground out of it) rather than a cutting dug to it
  // (a low box too, whatever the setting: the survey holds its portal faces, steps of 5 m at the lid's ends)
  if ((raw && !cutCover) || low) {
    while (iS > 0 && g[iS - 1] - z[iS - 1] > RAW_PORTAL_OPEN_M) iS--;
    while (iN < n - 1 && g[iN + 1] - z[iN + 1] > RAW_PORTAL_OPEN_M) iN++;
  }
  const roofed = [];
  // A roof on the way out: past the covered bore, a tagged tunnel whose ground stays a storey and more over
  // the road, flat, for a good stretch is under a gallery's roof (fine elevation shows the roof as ground: the
  // D 902 past Lac du Chevril, 6.5 m over the lane for 138 m, open on the valley side). A cutting dug through
  // it took the roof away and left the road between walls. The tube runs on under it, standing in the open:
  // no cover made up, the ground in it opened, windows where the open air is beside it.
  if (!cutCover && !low && !raw) {
    // (flat: a hillside coming down to its portal passes through the same heights on its way, steadily;
    // a roof holds one height. The first metres by the bore, where the roof meets the hill, are not judged)
    const run = (from, dir, stop) => {
      let k = from;
      while (k !== stop && g[k + dir] - z[k + dir] >= GALLERY_ROOF_MIN_M) k += dir;
      const covers = [];
      for (let i = from + dir * GALLERY_ROOF_LEAD; dir > 0 ? i <= k : i >= k; i += dir) covers.push(g[i] - z[i]);
      if (covers.length < 2 || Math.max(...covers) - Math.min(...covers) > GALLERY_ROOF_STEP_M) return from;
      return k;
    };
    if (iS === c0 && iS > 0) {
      const k = run(iS, -1, 0);
      if (st[iS].s - st[k].s >= GALLERY_ROOF_RUN_M) { roofed.push([st[k].s, st[iS].s, 'air']); iS = k; }
    }
    if (iN === c1 && iN < n - 1) {
      const k = run(iN, 1, n - 1);
      if (st[k].s - st[iN].s >= GALLERY_ROOF_RUN_M) { roofed.push([st[iN].s, st[k].s, 'air']); iN = k; }
    }
  }
  const tubeLength = st[iN].s - st[iS].s;
  // (a low box under a street crossing it: the street's width is its length, a real structure however short)
  const minTube = path.foot ? FOOT_MIN_TUBE_M : streetLid ? MIN_LOW_UNDER_STREET_M : MIN_TUBE_M;
  if (st[c1].s - st[c0].s < minTube) return { ok: false, reason: `bore only ${Math.round(st[c1].s - st[c0].s)} m under ground`, length: L };
  const exposed = [...roofed];
  if (bridged[0] && c0 > 0) exposed.push([st[0].s, st[c0].s]);
  if (bridged[1] && c1 < n - 1) exposed.push([st[c1].s, st[n - 1].s]);
  // dips: runs of the bore short of cover between its covered ends, each
  // filled over the tube
  let short = 0;
  let maxFill = 0;
  const dips = [];
  // (a chunk's part of a tunnel the level solved whole: c0 to c1 is where the whole tunnel is tube, which runs on
  // past its last covered station to its mouth (a low box's lid ends in a step, a raw portal stands out of the
  // slope). The whole tunnel's dips are counted between its covered ends, so this part's are too: between the
  // first and last station with cover of its own, where it has any. Counted to the mouth, the thinning cover
  // there was a "dip" 4.3 m deep and 116 m long, and a rail tunnel the whole map builds as a low box was left on
  // the ground by the chunk that held it: Chicago, 2026-12-11)
  let d0 = c0; let d1 = c1;
  if (lt) {
    const own = (i) => g[i] - z[i] >= need - (low ? lowFillOf(path) : 0) - 1e-6;
    let o0 = -1; let o1 = -1;
    for (let i = c0; i <= c1; i++) if (own(i)) { if (o0 < 0) o0 = i; o1 = i; }
    if (o0 >= 0 && o1 > o0) { d0 = o0; d1 = o1; }
  }
  for (let i = d0; i <= d1; i++) {
    const lack = need - (g[i] - z[i]);
    if (lack <= 0) continue;
    short++;
    maxFill = Math.max(maxFill, lack);
    const last = dips[dips.length - 1];
    if (last && last.to === i - 1) { last.to = i; last.depth = Math.max(last.depth, lack); }
    else dips.push({ from: i, to: i, depth: lack });
  }
  for (const dip of dips) dip.length = st[dip.to].s - st[dip.from].s + STEP_M;
  // (a footpath's underpass: no ground heaped metres high over a path, FOOT_MAX_FILL_M)
  const fillMost = path.foot ? FOOT_MAX_FILL_M : MAX_FILL_M;
  const tooDeep = dips.find((dip) => dip.depth > fillMost && (dip.length > NOTCH_M || dip.depth > NOTCH_FILL_M));
  // the profile, for diagnosing a tunnel left on the ground
  const profile = () => st.map((p, i) => ({ s: p.s, x: p.x, y: p.y, z: z[i], g: g[i] }));
  // (a low box under a lid a little lower than it all along is still under it: only a real gap counts)
  const shortCount = low ? dips.reduce((m, dip) => m + (dip.depth > lowFillOf(path) ? dip.to - dip.from + 1 : 0), 0) : short;
  // (a chunk's part of a tunnel the level solved whole and built: where the whole tunnel is tube, so is this part)
  const levelSaysTube = !!lt && lt.slice(c0, c1 + 1).filter((v) => v === true).length > (c1 - c0 + 1) / 2;
  if (!levelSaysTube && shortCount / (d1 - d0 + 1) > MAX_SHORT_SHARE) return { ok: false, reason: 'mostly not under ground in the elevation data', length: L, profile: profile() };
  // A stretch too thinly covered to fill, on a way that is a tunnel for most of
  // its length: one OSM way often runs through bores and galleries in turn
  // (the D 902 along Lac du Chevril: 1.3 km tagged tunnel=yes, 96 m of it a
  // ledge with 5 m of ground over the road). Throwing the whole way out left
  // the road drawn over the cliff. Where the road is still bedded in the
  // ground along such a stretch, the tube stands in the open there: no cover
  // made up, the ground in it opened, arcade openings where the open air is
  // beside it; the rest is built as before. A road hanging in the air along
  // the stretch (the data and the map disagree) is still left on the ground.
  const deepDip = (dip) => dip.depth > fillMost && (dip.length > NOTCH_M || dip.depth > NOTCH_FILL_M);
  if (tooDeep) {
    const bedded = (dip) => { for (let i = dip.from; i <= dip.to; i++) if (g[i] - z[i] < OPEN_RUN_BED_M) return false; return true; };
    const deep = dips.filter(deepDip);
    if (low || cutCover || !deep.every(bedded)) {
      return { ok: false, reason: `needs ${tooDeep.depth.toFixed(1)} m of fill over it for ${Math.round(tooDeep.length)} m`, length: L, profile: profile() };
    }
    for (const dip of deep) { dip.open = true; exposed.push([st[dip.from].s, st[dip.to].s, 'air']); }
    maxFill = dips.reduce((m, dip) => (dip.open ? m : Math.max(m, dip.depth)), 0);
  }

  // The line: approach cutting (from the outside in) + the path + the other
  // approach; z on the approaches eases from the portal height back to the
  // ground (cut or fill), no steeper than MAXG away from it.
  const line = st.map((p, i) => ({ ...p, z: z[i], g: g[i], kind: i < iS || i > iN ? 'cut' : 'tube' }));
  // a cut-and-cover trench runs out until the road is back at the street
  const trenchMax = cutCover ? need / MAXG + 60 : TRENCH_MAX_M;
  const extend = (e) => {
    const a = approaches[e];
    if (!a?.xy || a.xy.length < 2 || Number.isFinite(a.deckZ) || a.onBridge || free[e]) return [];
    const ap = stations(a.xy).slice(1);
    // (an approach shorter than one station has nothing to grade: with a bridge over it the height under that
    // bridge was read from no station at all and the export stopped, "reading 'x'": report MR-MFZMCA, New York)
    if (!ap.length) return [];
    const z0 = e === 0 ? z[0] : z[n - 1];
    const out = [];
    let calm = 0;
    // a bridge over the approach: the road stays a deck's clearance under the
    // ground there, then climbs (a depressed freeway goes on under the
    // ramps crossing it before it rises)
    // (terrain shaping off: the ground left as it is, the bridge clears the road on it)
    // (a bridge that can stand UNDER_BRIDGE_HIGH_M or more over the ground there, a viaduct or a raised deck: the
    // road stays a deck's clearance under the height the bridge reaches, which may be no limit at all. Held to
    // the ground's height, the approach dived away from its portal to pass under a deck 9 m overhead, and its
    // roads were laid 5 m over the trench dug for them.)
    const unders = (raw ? [] : a.under || []).map((u, k) => {
      const gHere = groundAt(...stationXY(ap, u));
      const reach = a.underReach?.[k];
      const top = Number.isFinite(reach) || reach === Infinity ? (reach - gHere >= UNDER_BRIDGE_HIGH_M ? reach : gHere) : gHere;
      return { s: u, cap: top - UNDER_BRIDGE_M };
    }).filter((u) => Number.isFinite(u.cap));
    // The road eases back to the ground no steeper than MAXG, measured
    // against the ground's own run: a mountain road climbing away from its
    // portal at 10 % is on the ground all the way, and a limit under that
    // left the "approach" ever deeper under the hillside, a cutting 250 m
    // long with a wall along it (Tunnel du Glattier). Where the ground ahead
    // runs steeper than MAXG the road may follow it (to APPROACH_FOLLOW_MAX).
    const grounds = ap.map((p) => groundAt(p.x, p.y));
    const ahead = Math.max(1, Math.round(APPROACH_TREND_M / STEP_M));
    let zPrev = z0; let sPrev = 0;
    for (let k = 0; k < ap.length; k++) {
      const p = ap[k];
      if (p.s > trenchMax) break;
      const gr = grounds[k];
      const j = Math.min(ap.length - 1, k + ahead);
      const trend = j > k ? Math.abs(grounds[j] - gr) / (ap[j].s - p.s) : 0;
      // (ground running steeper than the tunnel's grade: the road follows it,
      // and a little steeper still, to come back onto it; on gentler ground
      // it climbs out of its trench at MAXG as before)
      // (only a road near the ground: one deep in a trench of its own, the
      // hillside steep above it, climbs out at MAXG as before)
      const near = Math.abs(gr - zPrev) < APPROACH_NEAR_GROUND_M + MAXG * (p.s - sPrev);
      const limit = near && trend > MAXG ? Math.min(APPROACH_FOLLOW_MAX, trend + APPROACH_CATCH_UP) : MAXG;
      let zz = clamp(gr, zPrev - limit * (p.s - sPrev), zPrev + limit * (p.s - sPrev));
      if (Math.abs(zz - gr) < 1e-6) zz = gr;   // (on the ground exactly, not a rounding error off it)
      zPrev = zz; sPrev = p.s;
      for (const u of unders) zz = Math.min(zz, Math.max(u.cap + MAXG * Math.max(0, Math.abs(p.s - u.s) - UNDER_BRIDGE_FLAT_M), z0 - MAXG * p.s));
      out.push({ x: p.x, y: p.y, s: p.s, tx: p.tx, ty: p.ty, z: zz, g: gr, kind: 'cut' });
      calm = Math.abs(gr - zz) < TRENCH_DONE_M ? calm + 1 : 0;
      if (calm * STEP_M >= 10) break;
    }
    // Still off the ground at the end (a gully the road crosses on a fill,
    // a hillside it cuts into): the last stretch steepens to a road's grade
    // to land on it, rather than ending at a wall (Queen Creek: 33 m up)
    // (eased in along the whole approach: clamped near the end only, a
    // ground falling faster than that grade cut the road off at the portal)
    // (the stretch that proved the road is back on the ground is no cutting:
    // kept, its floor was dug a lane wider than the road into the hillside
    // beside a mountain road's bench; a short stub stays for the portal's flanks)
    let keepTo = out.length;
    while (keepTo > APPROACH_STUB && Math.abs(out[keepTo - 1].g - out[keepTo - 1].z) < TRENCH_DONE_M) keepTo--;
    // (a few stations on the ground kept: the trench meets the street over them)
    out.length = Math.max(Math.min(out.length, APPROACH_STUB), Math.min(out.length, keepTo + APPROACH_LAND_STATIONS));
    const last = out[out.length - 1];
    if (last && Math.abs(last.g - last.z) > TRENCH_DONE_M) {
      const miss = last.g - last.z;
      const from = Math.max(0, last.s - Math.abs(miss) / APPROACH_LAND_GRADE * 2);
      for (const q of out) {
        const f = clamp((q.s - from) / Math.max(1e-6, last.s - from), 0, 1);
        q.z += miss * f * f * (3 - 2 * f);
      }
    }
    return out;
  };
  const before = extend(0).reverse().map((p) => ({ ...p, tx: -p.tx, ty: -p.ty }));
  const after = extend(1);
  const all = [...before, ...line, ...after];
  // stations along the whole line, from the start of the first approach
  const s0 = before.length ? before[0].s : 0;
  all.forEach((p, k) => {
    if (k < before.length) p.s = s0 - p.s;
    else if (k < before.length + line.length) p.s = s0 + p.s;
    else p.s = s0 + L + p.s;
  });
  const off = before.length;
  // vertical curves over the whole road, approaches and tube together (the
  // tube and its cutting met in a V at the portal, 6 % down to 6 % up: cars
  // grounded on it); both far ends stay where they are
  // (in the tube the curve takes at most CURVE_COVER_M of the cover)
  if (all.length >= 3) {
    const zs = smoothPinned(all.map((p) => p.z), STEP_M, PORTAL_CURVE_SIGMA_M);
    all.forEach((p, k) => {
      const tube = k >= before.length + iS && k <= before.length + iN;
      // (raised at most to the cover's give, or where it already was: a
      // stretch exposed onto a bridge stays)
      p.z = tube ? Math.min(zs[k], Math.max(p.z, p.g - need + CURVE_COVER_M)) : zs[k];
    });
  }
  // (a chunked level: the neighbour's heights again, exactly, after the curves)
  let seamHeld = 0;
  if (kz) for (const p of all) { const h = knownZ(p.x, p.y); if (Number.isFinite(h)) { p.z = h; seamHeld++; } }
  // (a footpath's underpass: a smaller face round a person's opening)
  const headGrow = path.foot ? FOOT_HEAD_GROW_M : RAW_HEAD_GROW_M;
  const tunnel = {
    ok: true,
    ...(seamHeld ? { seam: { held: seamHeld, shift: seamShift } } : {}),
    line: all,
    iS: off + iS,
    iN: off + iN,
    // a portal (headwall) at each end but a free one; 'cut' portals have a
    // cutting, wingwalls and backfill, 'bridge' ones only the headwall
    portals: [!free[0], !free[1]],
    portalKind: [0, 1].map((e) => (free[e] ? 'edge' : bridged[e] ? 'bridge' : 'cut')),
    kind: cutCover ? 'cutcover' : 'bored',
    ...(low ? { low: true } : {}),
    // (a box from the surface down: a flat slab roof)
    ...(low || cutCover ? { flat: true } : {}),
    // (terrain shaping off: the ground as surveyed, no backfill; tunnelHoleAt
    // opens it wherever it dips into the tube)
    raw: (raw && !cutCover) || low,
    // (a low box with terrain shaping on: the survey's portal faces, but the
    // ground over it graded and closed as over any tube; holes at the mouths only)
    ...(low && !raw ? { gradedCover: true } : {}),
    W, wall, arch, crown, need,
    // headwall top over the road: a bore's tall face, a box's to the street
    // (a low box: its headwall just over the lid, not a bore's tall face standing out of a lawn)
    headTop: cutCover ? need + CC_HEAD_OVER_M : low ? need + CC_HEAD_OVER_M + headGrow : HEAD_TOP_M + (raw ? RAW_HEAD_GROW_M : 0),
    // per portal [start, end]: a box's headwall up to the street behind it
    // (Deck Park's east portals: the street 10.3 m over the road where the
    // freeway is sunk deeper; at the cover height the street behind was cut
    // down to a ragged wall of ground over the headwall)
    headTops: [0, 1].map((e) => {
      if (!cutCover && !low) return HEAD_TOP_M + (raw ? RAW_HEAD_GROW_M : 0);
      const i0 = e === 0 ? iS : iN; const step = e === 0 ? 1 : -1;
      const behind = [];
      for (let k = 1; k * STEP_M <= CC_STREET_BEHIND_M; k++) {
        const i = i0 + step * k;
        if (i < 0 || i >= n) break;
        behind.push(g[i] - z[i]);
      }
      // (the highest: OSM ends a tunnel a few metres out in front of the
      // street's edge, where the ground still steps up to it)
      const street = behind.length ? Math.max(...behind) : need;
      // (a low box too: up to the lid's ground behind its face, never taller than its old fixed height, need + 3 m.
      // At that height Val d'Isère's headwalls stood 2.4 m and more over the town's ground, square blocks round every
      // portal; the real portals are openings flush in a wall under the street, Mapillary. Under a lid higher than
      // that (Deck Park's), taller walls raised the backfill over the sidewalks on the street)
      if (low) return Math.min(need + CC_HEAD_OVER_M + headGrow, Math.max(need, street) + CC_HEAD_OVER_M);
      return Math.max(need, street) + CC_HEAD_OVER_M;
    }),
    length: L, tubeLength, fill: maxFill, short,
    dips: dips.filter((dip) => !dip.open).map((dip) => ({ s: st[dip.from].s + s0, length: dip.length, depth: dip.depth })),
    // ([from, to] along the line; a third entry 'air': a stretch standing in the open, not one meeting a bridge)
    exposed: exposed.map(([a, b, kind]) => (kind ? [a + s0, b + s0, kind] : [a + s0, b + s0])),
    squareSize,
  };
  // headwall / wingwall / hole sizes follow the terrain grid: the step from
  // the cutting floor to the hillside sits inside a wall's thickness
  // (deep enough for the climb from the ground held at the floor behind a face to the headwall's top: two squares' diagonals)
  tunnel.headDepth = Math.max(3, 2 * Math.SQRT2 * squareSize + 0.2);
  tunnel.stepAt = tunnel.headDepth / 2;
  // (two of a terrain square's diagonals and a little: the cutting's floor reaches half of it behind the face, so no
  // square between a floor point in front of the face and a raised one behind it crosses the face above the floor,
  // and the climb from the floor to the hillside lies inside the wall's body. At 1.5 m the squares crossing a
  // wall set at a slant to the grid stood up its face as dark triangles to two thirds of its height: Fizz_Mechanic's
  // portals by Lac du Chevril, the funicular's bottom portal)
  tunnel.wingT = Math.max(3, 2 * Math.SQRT2 * squareSize + 0.2);
  tunnel.wingD = W + LINING_M + (path.foot ? FOOT_WING_GAP_M : WING_GAP_M);
  tunnel.headHalf = Math.max(W + LINING_M + (path.foot ? FOOT_HEAD_SIDE_M : HEAD_SIDE_M), tunnel.wingD + tunnel.wingT + 1);
  // the terrain as surveyed: bigger holes round the tube, so a headwall
  // bigger all round (taller, wider, deeper) hides their ragged edges
  if (tunnel.raw) {
    tunnel.headHalf += headGrow;
    tunnel.headDepth *= 2;
    tunnel.stepAt = tunnel.headDepth / 2;
  }
  for (const q of tunnel.line) { q.wl = W; q.wr = W; }
  tunnel.maxExtra = 0;
  tunnel.cuts = [];
  tunnel.wings = wingTops(tunnel, groundAt);
  tunnel.windows = cutCover || low ? [] : findWindows(tunnel, groundAt);
  return tunnel;
}

/**
 * Gallery windows along a bored tunnel: stations where the open air at the
 * sill (and on past the face, a view, not a dimple) comes within
 * WINDOW_ROCK_M of the lining on one side, thinnest first, spaced out.
 * Each: { s, i (first station of the opening), j (last), side (+1 right of
 * travel), face (offset of the cliff face from the road's centre line),
 * z (road height at the opening's centre), grade, x, y, tx, ty }.
 */
function findWindows(t, groundAt) {
  const outer = t.W + LINING_M;
  const sS = t.line[t.iS].s; const sN = t.line[t.iN].s;
  const faceAt = (p, side, sill) => {
    for (let o = outer; o <= outer + WINDOW_ROCK_M; o += 0.5) {
      const [x, y] = lateral(p, side * o);
      if (groundAt(x, y) >= p.z + sill) continue;
      // the view: the ground stays under the sill on past the face
      for (let v = 1; v <= WINDOW_VIEW_M; v += 1) {
        const [vx, vy] = lateral(p, side * (o + v));
        if (groundAt(vx, vy) >= p.z + sill) return null;
      }
      return o;
    }
    return null;
  };
  // an opening of `segments` stations from i0, on a side: its face offset, or null
  const fits = (i0, side, kind) => {
    const { segments, sill } = WINDOW_KINDS[kind];
    const i1 = i0 + segments;
    if (i0 < t.iS || i1 > t.iN) return null;
    const run = t.line.slice(i0, i1 + 1);
    if (run.some((q) => q.s - sS < WINDOW_END_CLEAR_M || sN - q.s < WINDOW_END_CLEAR_M || inExposed(t, q.s))) return null;
    // the opening's stations all at the road's own width (no ramp joining)
    if (run.some((q) => (q.wl ?? t.W) !== t.W || (q.wr ?? t.W) !== t.W)) return null;
    const faces = run.map((q) => faceAt(q, side, sill));
    return faces.some((f) => f == null) ? null : Math.max(...faces);
  };
  const make = (i0, side, kind, face) => {
    const k = WINDOW_KINDS[kind];
    const a = t.line[i0]; const b = t.line[i0 + k.segments];
    const L = fastHypot(b.x - a.x, b.y - a.y) || 1;
    return {
      kind, i: i0, j: i0 + k.segments, side, face, s: (a.s + b.s) / 2,
      x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2,
      tx: (b.x - a.x) / L, ty: (b.y - a.y) / L, grade: (b.z - a.z) / (b.s - a.s || 1), halfLen: L / 2,
      floor: k.floor, sill: k.sill, spring: k.spring ?? t.wall, rise: k.rise,
    };
  };
  // Arcades: where the open air stands right beside the lining for a long
  // way (a road on a ledge over a lake, its "tunnel" in the map an avalanche
  // gallery for that stretch: a roof on columns, open to the valley), the
  // wall on that side is opened all along, a walk-in opening every
  // ARCADE_PITCH stations with a pillar between. Their stretches are kept as
  // t.arcades: no cover is made up over them (tunnelGroundAt), the box
  // stands out of the slope as a gallery does.
  const picked = [];
  t.arcades = [];
  const G = WINDOW_KINDS.gallery;
  // A side's open face for a gallery opening. Under a gallery's roof (a stretch standing in the open, 'air')
  // the open side is known for what it is: the ground beside the lining a storey under the roof is the open
  // air, whatever lies further out (the D 902's valley side: spoil mounds 1 to 3 m high past the edge, which
  // the view test read as rock, and the gallery came out as a closed tube).
  const inAir = (sAt) => (t.exposed || []).some(([a, b, kind]) => kind === 'air' && sAt >= a - 1e-6 && sAt <= b + 1e-6);
  const galleryFace = (q, side) => {
    const f = faceAt(q, side, G.sill);
    if (f != null || !inAir(q.s)) return f;
    for (let o = outer; o <= outer + ARCADE_ROCK_M; o += 0.5) {
      const [x, y] = lateral(q, side * o);
      if (groundAt(x, y) < q.z + GALLERY_SIDE_OPEN_M) return o;
    }
    return null;
  };
  for (const side of [-1, 1]) {
    const open = (i) => {
      if (i < t.iS || i > t.iN) return false;
      const q = t.line[i];
      // (not where the tube runs out onto a bridge; a stretch standing in the open is where a gallery's openings belong)
      if (inBridgeExposed(t, q.s) || (q.wl ?? t.W) !== t.W || (q.wr ?? t.W) !== t.W) return false;
      // (and little over the roof: a gallery stands on a ledge, its roof near
      // the surface. A bore deep in the rock with a cliff face beside it has
      // windows, a few, as before: Zion-Mount Carmel's six stayed six)
      if (!(q.g - q.z < t.need + ARCADE_COVER_M)) return false;
      const f = galleryFace(q, side);
      if (f == null) return false;
      if (f <= outer + ARCADE_ROCK_M) return true;
      // (a thin roof, the ground falling from it to the road within a few
      // metres on the open side: the survey's picture of a gallery roof,
      // its edge a slope where the columns stand. The lakeside D 902: 9 to
      // 13 m of "ground" over the road, the open air 6 to 8 m past the lining)
      return f <= outer + ARCADE_SLOPE_ROCK_M && q.g - q.z < t.need + ARCADE_SLOPE_COVER_M;
    };
    for (let i = t.iS; i <= t.iN;) {
      if (!open(i)) { i++; continue; }
      let j = i; while (j + 1 <= t.iN && open(j + 1)) j++;
      if (t.line[j].s - t.line[i].s >= ARCADE_MIN_RUN_M) {
        t.arcades.push({ side, i, j, s0: t.line[i].s, s1: t.line[j].s, rock: 0 });
        for (let k = i; k + G.segments <= j; k += ARCADE_PITCH) {
          const run = t.line.slice(k, k + G.segments + 1);
          const faces = run.map((q) => galleryFace(q, side));
          if (faces.some((f) => f == null)) continue;
          // (no opening cut here any more: an arcade is built as a gallery, a flat roof on columns, as the
          // galleries OSM maps are (buildTubeGeometry). How far out the ground is kept under the sill
          // along it: to its deepest face)
          const arc = t.arcades[t.arcades.length - 1];
          arc.rock = Math.max(arc.rock, Math.max(...faces) - outer);
        }
      }
      i = j + 1;
    }
  }
  // (an arcade ending just short of the end of a stretch standing in the open runs on to it: past it, cover
  // is made up; short of it the bore's arch stood out over the gallery's roof)
  for (const a of t.arcades) {
    for (const [ea, eb, kind] of t.exposed || []) {
      if (kind !== 'air') continue;
      if (eb > a.s1 && eb - a.s1 <= ARCADE_JOIN_M && ea <= a.s1) { while (a.j < t.iN && t.line[a.j].s < eb) a.j++; a.s1 = t.line[a.j].s; }
      if (ea < a.s0 && a.s0 - ea <= ARCADE_JOIN_M && eb >= a.s0) { while (a.i > t.iS && t.line[a.i].s > ea) a.i--; a.s0 = t.line[a.i].s; }
    }
  }
  // (arcades on one side with a short gap between joined: one gallery)
  t.arcades.sort((a, b) => a.side - b.side || a.i - b.i);
  for (let k = t.arcades.length - 1; k > 0; k--) {
    const a = t.arcades[k - 1]; const b = t.arcades[k];
    if (a.side === b.side && b.s0 - a.s1 <= ARCADE_JOIN_M) { a.j = b.j; a.s1 = b.s1; a.rock = Math.max(a.rock, b.rock); t.arcades.splice(k, 1); }
  }
  t.arcades.sort((a, b) => a.i - b.i);
  // (the ground under each station's valley-side edge, the lowest across the slab's edge and a few metres out:
  // the gallery's valley wall runs from its floor down into it. On a cliff edge the floor slab stood over the
  // drop with nothing under it, the opened squares showing the void beneath)
  const edgeU = t.W + 0.5 + GAL_WALL_T + ARCADE_FLOOR_PAST_M;
  for (const a of t.arcades) {
    a.foot = [];
    for (let k = a.i; k <= a.j; k++) a.foot.push(galleryFootAt(t.line[k], a.side, edgeU, groundAt));
  }
  const inArcade = (sAt) => t.arcades.some((a) => sAt >= a.s0 - WINDOW_SPACING_M / 2 && sAt <= a.s1 + WINDOW_SPACING_M / 2);
  const candidates = [];
  for (let i = t.iS; i < t.iN; i++) {
    for (const side of [-1, 1]) {
      const face = fits(i, side, 'window');
      if (face != null && !inArcade(t.line[i].s)) candidates.push({ i, side, face });
    }
  }
  candidates.sort((a, b) => a.face - b.face);
  for (const c of candidates) {
    const w = make(c.i, c.side, 'window', c.face);
    if (picked.some((q) => Math.abs(q.s - w.s) < WINDOW_SPACING_M)) continue;
    picked.push(w);
  }
  // the one nearest a portal opens up into the walk-in gallery (where it fits)
  const byPortal = picked.filter((w) => !w.arcade).sort((a, b) => Math.min(a.s - sS, sN - a.s) - Math.min(b.s - sS, sN - b.s));
  for (const w of byPortal) {
    const shift = (WINDOW_KINDS.gallery.segments - WINDOW_KINDS.window.segments) / 2;
    const face = fits(w.i - shift, w.side, 'gallery');
    if (face == null) continue;
    picked[picked.indexOf(w)] = make(w.i - shift, w.side, 'gallery', face);
    break;
  }
  return picked.sort((a, b) => a.s - b.s);
}

// A point in a window's frame: a along the road from its centre, r out
// through it (from the road's centre line), the road height there.
const windowFrame = (w, x, y) => {
  const dx = x - w.x; const dy = y - w.y;
  const a = dx * w.tx + dy * w.ty;
  return { a, r: w.side * (dx * w.ty - dy * w.tx), z: w.z + w.grade * a };
};
// A window's sizes across: the plate's front at the face (at least 2 m out
// of the lining: its terrain band between, never over the tube), its back
// up to the plate's depth inside, the opening's top.
const windowDims = (t, w) => {
  const outer = t.W + LINING_M;
  const rF = Math.max(w.face, outer + 2);
  const top = w.spring + w.rise;
  return {
    outer, rF, rP: Math.max(outer, rF - t.headDepth), top,
    // (up to the cover made up over the bore, which runs on beside it)
    plateHalf: w.halfLen + WINDOW_PLATE_SIDE_M, plateTop: Math.max(top + LINING_M + WINDOW_PLATE_OVER_M, t.need), plateBottom: w.sill - WINDOW_PLATE_UNDER_M,
  };
};

/**
 * Metres a station is wider than the tunnel's own road on one side (side
 * +1 right of travel, -1 left): a ramp joining inside the tube or cutting
 * widens it (absorbBranch).
 */
export const extraAt = (t, p, side) => Math.max(0, (side > 0 ? p.wr ?? t.W : p.wl ?? t.W) - t.W);
// |d| from the road's own edge outward on that side (as if no extra width)
const across = (t, n) => Math.max(0, Math.abs(n.d) - extraAt(t, t.line[n.i], Math.sign(n.d) || 1));

// Ramps joining inside a tunnel (Deck Park, Phoenix: each I-10 on-ramp
// splits off its carriageway 85 m inside and leaves by its own mouth 16 m
// away) share one wide bore: the main tunnel widens on the ramp's side from
// the junction out, through the portal and the cutting, while the ramp stays
// within ABSORB_MAX_M of its walls; past that the ramp climbs out in a trench
// of its own.
export const ABSORB_MAX_M = 24;
const OPEN_GROUND_M = 0.5;         // ground between a branch and the tunnel's road under this over the road: open, no wall
const SURFACE_BESIDE_BORE_M = 3;   // a surface road this far in past a portal is beside the bore, not joining its cutting
const BRANCH_TRENCH_MAX_M = 400;

/**
 * Marks, in a north-up pixel mask (mask[r * W + c], r from the north; ws the grid's side in metres), every square
 * whose ground lies inside one of the tubes (from tunnelTubes), between its floor (0.5 m under it counts) and its
 * roof: the floor of a trench a tube was built through. Returns how many it marked; squares already set are left.
 */
export function markGroundInTubes(mask, W, H, ws, tubes, groundAt) {
  let inside = 0;
  for (const { box, pts } of tubes) {
    const c0 = Math.max(0, Math.floor((box[0] / ws + 0.5) * W)); const c1 = Math.min(W - 1, Math.ceil((box[2] / ws + 0.5) * W));
    const r0 = Math.max(0, Math.floor((0.5 - box[3] / ws) * H)); const r1 = Math.min(H - 1, Math.ceil((0.5 - box[1] / ws) * H));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      if (mask[r * W + c]) continue;
      const x = ((c + 0.5) / W - 0.5) * ws; const y = (0.5 - (r + 0.5) / H) * ws; let g = null;
      for (let k = 0; k + 1 < pts.length; k++) {
        const p = pts[k]; const q = pts[k + 1]; const ux = q[0] - p[0]; const uy = q[1] - p[1]; const L2 = ux * ux + uy * uy;
        const f = L2 > 0 ? Math.max(0, Math.min(1, ((x - p[0]) * ux + (y - p[1]) * uy) / L2)) : 0;
        if (Math.hypot(p[0] + ux * f - x, p[1] + uy * f - y) > p[2] + (q[2] - p[2]) * f) continue;
        g ??= groundAt(x, y);
        if (g > p[4] + (q[4] - p[4]) * f - 0.5 && g < p[3] + (q[3] - p[3]) * f) { mask[r * W + c] = 1; inside++; break; }
      }
    }
  }
  return inside;
}

/**
 * Where a side tunnel (xy from its junction in t's tube outwards, half its road's half width) gets a bore of its
 * own. The main tube is widened beside the side road (a bay) up to a station where that road, with its own tube's
 * walls, has room beside the tube's normal wall; there the bay ends in a wall across (the step back to the tube's
 * width), and the side tube starts through an opening in that wall.
 * Returns { xy (the side tube's line, from just inside the bay's end wall), z (t's road height there), inside (m of
 * the side road in t's tube), widen: [[i, key, w]] (the bay: t's stations and their new half widths), opening:
 * { i, j, side, f0, f1 } (the stretch of the end wall's panel that is open) }, or null when it never leaves the tube
 * that way (it leaves squarely, or the bay would be wider than a tube takes).
 */
const SIDE_MIN_COS = 0.42;   // a side road leaving at more than about 65 deg from the tube's line: no bay's end wall for it
export function sideTunnelStart(t, xy, half) {
  const st = stations(xy);
  const hw = half + LINING_M;
  const widen = new Map();
  let k0 = -1; let cut = null;
  const seen = [];
  for (let k = 1; k < st.length; k++) {
    const n = nearestOnTunnel(t, st[k].x, st[k].y, t.W + ABSORB_MAX_M + 40);
    if (!n || n.beyond || n.into <= 0) return null;
    const p = t.line[n.i]; const side = Math.sign(n.d) || 1;
    const dx = st[k].x - st[k - 1].x; const dy = st[k].y - st[k - 1].y; const dl = Math.hypot(dx, dy) || 1;
    const cos = Math.abs((dx * p.tx + dy * p.ty) / dl);
    const m = hw / Math.max(cos, SIDE_MIN_COS);
    seen.push({ k, i: n.i, side, d: Math.abs(n.d) });
    if (Math.abs(n.d) - m - 0.5 > t.W + extraAt(t, p, side) + LINING_M) {
      if (cos < SIDE_MIN_COS || n.i + 1 > t.iN) return null;
      k0 = k; cut = { i: n.i, side, wide: Math.abs(n.d) + m + 1, z: n.z };
      break;
    }
  }
  if (!cut || cut.wide - t.W > ABSORB_MAX_M) return null;
  const key = cut.side > 0 ? 'wr' : 'wl';
  const put = (i, w) => { if (i >= t.iS && i <= cut.i) widen.set(i, Math.max(widen.get(i) ?? 0, w, t.line[i][key] ?? t.W)); };
  for (const q of seen) { if (q.side !== cut.side) continue; for (const i of [q.i - 1, q.i, q.i + 1]) put(i, q.d + half + WALKWAY_M); }
  put(cut.i, cut.wide); put(cut.i - 1, cut.wide);
  // the end wall's panel: from the bay's corner at the last wide station to the tube's wall at the next
  const pa = t.line[cut.i]; const pb = t.line[cut.i + 1];
  const nrm = (p) => { const nx = -p.ty; const ny = p.tx; const sgn = (st[k0].x - p.x) * nx + (st[k0].y - p.y) * ny < 0 ? -1 : 1; return [nx * sgn, ny * sgn]; };
  const na = nrm(pa); const nb = nrm(pb);
  const wa = widen.get(cut.i); const wb = pb[key] ?? t.W;
  const A = [pa.x + na[0] * wa, pa.y + na[1] * wa]; const B = [pb.x + nb[0] * wb, pb.y + nb[1] * wb];
  const ab = [B[0] - A[0], B[1] - A[1]]; const abL = Math.hypot(ab[0], ab[1]);
  for (let k = Math.max(1, k0 - 2); k < st.length; k++) {
    const P = st[k - 1]; const Q = st[k]; const r = [Q.x - P.x, Q.y - P.y];
    const den = r[0] * ab[1] - r[1] * ab[0];
    if (Math.abs(den) < 1e-9) continue;
    const u = ((A[0] - P.x) * ab[1] - (A[1] - P.y) * ab[0]) / den;
    const f = ((A[0] - P.x) * r[1] - (A[1] - P.y) * r[0]) / den;
    if (u < 0 || u > 1 || f < 0 || f > 1) continue;
    const rl = Math.hypot(r[0], r[1]);
    const sin = Math.abs(den) / (rl * abL); const cos = Math.abs(r[0] * ab[0] + r[1] * ab[1]) / (rl * abL);
    if (sin < 0.3) return null;
    const mouth = (hw + 0.2) / sin / abL;
    const sX = P.s + (Q.s - P.s) * u;
    const s0 = Math.max(st[0].s + STEP_M, sX - (hw * cos) / sin - 0.3);
    const at = (s) => { let i = 1; while (i < st.length - 1 && st[i].s < s) i++; const a = st[i - 1]; const b = st[i]; const g = (s - a.s) / ((b.s - a.s) || 1); return [a.x + (b.x - a.x) * g, a.y + (b.y - a.y) * g]; };
    const rest = [at(s0), ...st.filter((q) => q.s > s0 + 0.5).map((q) => [q.x, q.y])];
    if (rest.length < 3) return null;
    return {
      xy: rest, z: cut.z, inside: s0, widen: [...widen].map(([i, w]) => [i, key, w]),
      opening: { i: cut.i, j: cut.i + 1, side: cut.side, f0: Math.max(0, f - mouth), f1: Math.min(1, f + mouth) },
    };
  }
  return null;
}

/**
 * Would tunnel b's tube cut into tunnel a's, and can a take it in? True when every station of b's tube lies inside
 * a's (between a's portals, near enough for absorbBranch to widen a round it) and at least one is nearer a's line
 * than the two tubes' walls allow. Twin bores a tube's width apart stay two tunnels.
 */
export function tubesCollide(a, b) {
  if (!a?.line || !b?.line || a === b) return false;
  let hit = false;
  for (let i = b.iS; i <= b.iN; i++) {
    const p = b.line[i];
    const n = nearestOnTunnel(a, p.x, p.y, a.W + ABSORB_MAX_M + 10);
    if (!n || n.beyond || n.into < 0) return false;
    if (Math.abs(n.d) + b.W - a.W > ABSORB_MAX_M) return false;
    if (Math.abs(n.d) < a.W + b.W + 2 * LINING_M) hit = true;
  }
  return hit;
}

/**
 * Take a branch into a solved tunnel: branch { xy (from the junction
 * outwards: its tunnel part, then its approach road), half, tunnelLength }.
 * Widens t's stations (wl / wr), adds the branch's own trench to t.cuts.
 * Returns { ok, reason?, absorbed (m), trench (m) }.
 */
export function absorbBranch(t, branch, { groundAt }) {
  const st = stations(branch.xy);
  let last = -1;
  let lastZ = 0;
  let lastAt = null;
  const touched = [];
  for (let k = 0; k < st.length; k++) {
    const b = st[k];
    const n = nearestOnTunnel(t, b.x, b.y, t.W + ABSORB_MAX_M + 10);
    if (!n || n.beyond) break;
    // (out of its own tunnel, the branch is a road on the surface: beside the
    // bore it runs over the hill or round it, not in it. A one-way tunnel
    // whose other direction goes round outside had its bore widened to take
    // that road in, 33 m wide: Tunnel du Glattier)
    if (b.s >= branch.tunnelLength && n.into > SURFACE_BESIDE_BORE_M) break;
    // (and where no ground stands between it and the tunnel's road, there is
    // no cutting wall to move: two roads side by side on open ground)
    if (b.s >= branch.tunnelLength && k > 0) {
      const q = t.line[n.i];
      if (groundAt((b.x + q.x) / 2, (b.y + q.y) / 2) - n.z < OPEN_GROUND_M) break;
    }
    const side = Math.sign(n.d) || 1;
    const need = Math.abs(n.d) + branch.half + WALKWAY_M;
    if (need - t.W > ABSORB_MAX_M) {
      if (n.into > 0 && b.s < branch.tunnelLength) return { ok: false, reason: 'a ramp leaves the tube in a bore of its own' };
      break;
    }
    for (const i of [n.i - 1, n.i, n.i + 1]) {
      const p = t.line[i];
      if (!p) continue;
      if (side > 0) p.wr = Math.max(p.wr ?? t.W, need); else p.wl = Math.max(p.wl ?? t.W, need);
      touched.push(i);
    }
    last = k;
    lastZ = n.z;
    lastAt = { i: n.i, side };
  }
  if (last < 0) return { ok: false, reason: 'a ramp not alongside its tunnel' };
  if (st[last].s < branch.tunnelLength - 2 * STEP_M) return { ok: false, reason: 'a ramp leaves the tunnel line inside it' };
  // the widening without steps: each side a little smoothed (a max over its neighbours)
  for (const key of ['wl', 'wr']) {
    const v = t.line.map((p) => p[key] ?? t.W);
    // (a side tunnel's end wall is a step in the width: it stays where it is)
    const held = (i) => (t.sideOpenings || []).some((w) => (w.side > 0 ? 'wr' : 'wl') === key && i > w.i - 3 && i <= w.i + 2);
    t.line.forEach((p, i) => { if (!held(i)) p[key] = Math.max(...v.slice(Math.max(0, i - 2), i + 3)); });
  }
  t.maxExtra = Math.max(0, ...t.line.map((p) => Math.max(p.wl, p.wr) - t.W));
  // then on its own: rising from the road's height to the ground
  const line = [];
  let calm = 0;
  for (let k = last; k < st.length; k++) {
    const b = st[k];
    const ds = b.s - st[last].s;
    if (ds > BRANCH_TRENCH_MAX_M) break;
    const gr = groundAt(b.x, b.y);
    const z = clamp(gr, lastZ - MAX_GRADE * ds, lastZ + MAX_GRADE * ds);
    line.push({ x: b.x, y: b.y, s: b.s, z });
    calm = Math.abs(gr - z) < TRENCH_DONE_M ? calm + 1 : 0;
    if (calm * STEP_M >= 10) break;
  }
  if (line.length >= 2 && line.some((q) => groundAt(q.x, q.y) - q.z > TRENCH_DONE_M)) t.cuts.push({ line, half: branch.half });
  // where it leaves the main cutting, an opening in that side's wall
  if (lastAt) {
    const g = Math.ceil((branch.half + WALKWAY_M + 4) / STEP_M);
    t.wingGaps = [...(t.wingGaps || []), { side: lastAt.side, i0: lastAt.i - g, i1: lastAt.i + g }];
  }
  t.wings = wingTops(t, groundAt);
  return { ok: true, absorbed: st[last].s, trench: line.length >= 2 ? line[line.length - 1].s - line[0].s : 0 };
}

// Other drawn roads beside a tunnel's portals and cuttings (Deck Park's HOV
// ramps climbing out of the I-10 median between its two bores): the ground
// under them is never graded, and the headwall and wingwalls pull in to
// clear them (a retaining wall between the trench and the ramp).
const BESIDE_GAP_M = 0.2;              // headwall / wingwall kept this far off another road's edge
const BESIDE_REACH_M = 40;             // roads this far off the line count

/**
 * Note the other drawn roads ([{ xy: [[x, y]...], half }]) beside tunnel t:
 * t.foreign (the ones near it) and t.clear[side] (per line index, the gap
 * from the line to the nearest one's edge that side, or Infinity); the
 * wingwalls are refitted to it.
 * neighbours: the other built tunnels. Their roads are not "other roads" (each grades its own ground), but a
 * headwall or a wingwall keeps clear of their tubes and cuttings as it does of a road: three single-track tunnels
 * side by side, ending at different places, each had its neighbour's headwall standing across its tube (Chicago
 * Subdivision south of Union Station, 2026-12-11).
 */
export function fitBesideRoads(t, roads, groundAt, neighbours = []) {
  const box = tunnelReach(t);
  t.foreign = roads.filter((r) => r.xy.some(([x, y]) => x > box[0] - BESIDE_REACH_M && x < box[2] + BESIDE_REACH_M && y > box[1] - BESIDE_REACH_M && y < box[3] + BESIDE_REACH_M));
  t.clear = { [-1]: t.line.map(() => Infinity), [1]: t.line.map(() => Infinity) };
  const reach = t.headHalf + (t.maxExtra || 0) + 2;
  const beside = neighbours.filter((u) => {
    if (u === t || u.kind === 'gallery' || !u.line?.length) return false;
    const ub = tunnelReach(u);
    return !(ub[0] > box[2] + reach || ub[2] < box[0] - reach || ub[1] > box[3] + reach || ub[3] < box[1] - reach);
  });
  if (!t.foreign.length && !beside.length) return t;
  // is (x, y) in a neighbouring tunnel's tube or on its cutting's floor?
  const inNeighbour = (x, y) => {
    for (const u of beside) {
      const half = u.W + LINING_M;
      for (let k = 0; k + 1 < u.line.length; k++) {
        const a = u.line[k]; const b = u.line[k + 1]; const ux = b.x - a.x; const uy = b.y - a.y; const L2 = ux * ux + uy * uy;
        const f = L2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * ux + (y - a.y) * uy) / L2)) : 0;
        if ((a.x + ux * f - x) ** 2 + (a.y + uy * f - y) ** 2 <= half * half) return true;
      }
    }
    return false;
  };
  let pulled = 0;
  t.line.forEach((p, i) => {
    // only round the portals and along the cuttings
    if (p.kind !== 'cut' && Math.min(Math.abs(i - t.iS), Math.abs(i - t.iN)) * STEP_M > t.headDepth + BACKFILL_M) return;
    for (const side of [-1, 1]) {
      // (the last step short of it: the edge is somewhere in the step)
      for (let o = 0; o <= reach; o += 0.25) {
        const [x, y] = lateral(p, side * o);
        if (t.foreign.length && onForeignRoad(t, x, y, 0)) { t.clear[side][i] = Math.max(0, o - 0.25); break; }
        if (beside.length && inNeighbour(x, y)) { t.clear[side][i] = Math.max(0, o - 0.25); pulled++; break; }
      }
    }
  });
  if (pulled) t.besideTunnels = pulled;
  t.wings = wingTops(t, groundAt);
  return t;
}

// is (x, y) on one of the tunnel's other roads (within `margin` of its edge)?
// (their segments binned on a grid per road list: grading scanned every
// road for every ground cell, a box tunnel under Manhattan's grid took ages;
// margins past FOREIGN_PAD_M scan everything)
const FOREIGN_CELL_M = 16;
const FOREIGN_PAD_M = 2;
const foreignGrids = new WeakMap();
function foreignGridFor(roads) {
  let grid = foreignGrids.get(roads);
  if (grid) return grid;
  grid = new Map();
  for (const r of roads) {
    const pad = r.half + FOREIGN_PAD_M;
    for (let i = 0; i + 1 < r.xy.length; i++) {
      const [ax, ay] = r.xy[i]; const [bx, by] = r.xy[i + 1];
      for (let gx = Math.floor((Math.min(ax, bx) - pad) / FOREIGN_CELL_M); gx <= Math.floor((Math.max(ax, bx) + pad) / FOREIGN_CELL_M); gx++) {
        for (let gy = Math.floor((Math.min(ay, by) - pad) / FOREIGN_CELL_M); gy <= Math.floor((Math.max(ay, by) + pad) / FOREIGN_CELL_M); gy++) {
          const key = `${gx},${gy}`;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(r, i);
        }
      }
    }
  }
  foreignGrids.set(roads, grid);
  return grid;
}

const onForeignSegment = (r, i, x, y, margin) => {
  const [ax, ay] = r.xy[i]; const [bx, by] = r.xy[i + 1];
  const vx = bx - ax; const vy = by - ay; const L2 = vx * vx + vy * vy || 1e-9;
  const f = clamp(((x - ax) * vx + (y - ay) * vy) / L2, 0, 1);
  return fastHypot(ax + vx * f - x, ay + vy * f - y) <= r.half + margin;
};

function onForeignRoad(t, x, y, margin) {
  const roads = t.foreign;
  if (!roads?.length) return false;
  if (margin <= FOREIGN_PAD_M) {
    const cell = foreignGridFor(roads).get(`${Math.floor(x / FOREIGN_CELL_M)},${Math.floor(y / FOREIGN_CELL_M)}`);
    if (!cell) return false;
    for (let j = 0; j < cell.length; j += 2) if (onForeignSegment(cell[j], cell[j + 1], x, y, margin)) return true;
    return false;
  }
  for (const r of roads) {
    for (let i = 0; i + 1 < r.xy.length; i++) if (onForeignSegment(r, i, x, y, margin)) return true;
  }
  return false;
}

// a wingwall's thickness at line index i, side: its full thickness, or what room another road beside it leaves (the
// wall's face never comes in past the tube's width), WING_T_MIN_M at least
const WING_T_MIN_M = 1.5;
const baseWingTAt = (t, i, side) => {
  const c = t.clear?.[side]?.[i] ?? Infinity;
  return Number.isFinite(c) ? clamp(c - BESIDE_GAP_M - t.W, Math.min(WING_T_MIN_M, t.wingT), t.wingT) : t.wingT;
};
// (thickened to meet a twin bore's wall halfway: fitTwinBores)
const wingTAt = (t, i, side) => t.twinT?.[side]?.get(i) ?? baseWingTAt(t, i, side);
// a wingwall's inner face offset at line index i, side (pulled in off another road)
const wingDAt = (t, i, side) => {
  const c = t.clear?.[side]?.[i] ?? Infinity;
  return Number.isFinite(c) ? clamp(c - baseWingTAt(t, i, side) - BESIDE_GAP_M, t.W, t.wingD) : t.wingD;
};

// Twin bores (a motorway's two tubes side by side): where two tunnels' wingwalls face each other across less than
// TWIN_MERGE_M of ground, each wall is thickened to meet the other halfway, both at the higher of their two tops: one
// concrete median between the trenches. Left apart, the two walls stood a few metres off each other with a sliver of
// cut-back hillside between them, and seen from above they ran into each other (coverage level's twin tunnels,
// 2026-11-24). Run once every tunnel's wings are final (after fitBesideRoads). Returns the stations merged.
const TWIN_MERGE_M = 8;
const WALL_TOP_CLEAR_M = 0.3;       // ground under a wingwall's back half kept this far under its top
const TWIN_OVERLAP_M = 0.05;           // each half reaches this past the middle, so no seam of ground shows
export function fitTwinBores(tunnels, log = () => {}) {
  const list = (tunnels || []).filter((t) => t.kind !== 'gallery' && t.wings && t.line?.length >= 2);
  if (list.length < 2) { log('Twin bores: fewer than two tunnels with wingwalls, nothing to join.'); return 0; }
  const plans = [];
  const pairs = new Set();
  for (const t of list) {
    const box = tunnelReach(t);
    for (const u of list) {
      if (u === t) continue;
      const ub = tunnelReach(u);
      if (ub[0] > box[2] || ub[2] < box[0] || ub[1] > box[3] || ub[3] < box[1]) continue;
      const uReach = u.headHalf + (u.maxExtra || 0) + 2;
      for (const side of [-1, 1]) {
        for (const [i, top] of t.wings[side]) {
          const p = t.line[i];
          const outer = wingDAt(t, i, side) + extraAt(t, p, side) + wingTAt(t, i, side);
          // out from t's wall's back, the first point inside u's wall (between its faces)
          for (let o = outer; o <= outer + TWIN_MERGE_M + 1e-6; o += 0.25) {
            const [x, y] = lateral(p, side * o);
            const m = nearestOnTunnel(u, x, y, uReach);
            if (!m) continue;
            const sU = Math.sign(m.d) || 1;
            // u's headwall (from its face back through its depth): the wall runs on to meet its side
            if (m.into >= 0) {
              if (m.into > (u.headDepth || 0) || Math.abs(m.d) > headHalfAt(u, m.i, sU) || nearerPortalKind(u, m.s) !== 'cut') continue;
              const gap = o - outer;
              // (the headwall does not grow: this wall closes the whole gap, up to the headwall's top at most)
              const topAbs = Math.min(Math.max(p.z + top, m.z + headTopAt(u, m.s)), m.z + headTopAt(u, m.s) + 0.5);
              plans.push({ t, side, i, T: wingTAt(t, i, side) + gap + TWIN_OVERLAP_M, top: Math.max(top, topAbs - p.z) });
              pairs.add([String(t.osm?.[0]?.name ?? t.osm?.[0]?.id ?? '?'), String(u.osm?.[0]?.name ?? u.osm?.[0]?.id ?? '?')].sort().join(' + '));
              break;
            }
            const k = u.wings[sU].has(m.i) ? m.i : u.wings[sU].has(m.i + 1) ? m.i + 1 : -1;
            if (k < 0) continue;
            const q = u.line[k];
            const back = wingDAt(u, k, sU) + extraAt(u, q, sU) + wingTAt(u, k, sU);
            if (Math.abs(m.d) > back) continue;
            const gap = o - outer;
            const topAbs = Math.max(p.z + top, q.z + u.wings[sU].get(k));
            plans.push({ t, side, i, T: wingTAt(t, i, side) + gap / 2 + TWIN_OVERLAP_M, top: topAbs - p.z });
            pairs.add([String(t.osm?.[0]?.name ?? t.osm?.[0]?.id ?? '?'), String(u.osm?.[0]?.name ?? u.osm?.[0]?.id ?? '?')].sort().join(' + '));
            break;
          }
        }
      }
    }
  }
  for (const { t, side, i, T, top } of plans) {
    t.twinT ||= { [-1]: new Map(), [1]: new Map() };
    t.twinT[side].set(i, T);
    t.wings[side].set(i, top);
  }
  log(plans.length
    ? `Twin bores: ${plans.length} wingwall station(s) thickened to meet the next tunnel's wall (${[...pairs].join(', ')}).`
    : `Twin bores: no two tunnels' wingwalls within ${TWIN_MERGE_M} m of each other.`);
  return plans.length;
}
// a headwall's reach past the line at portal index i, side
const headHalfAt = (t, i, side) => {
  const c = t.clear?.[side]?.[i] ?? Infinity;
  return Number.isFinite(c) ? clamp(c - BESIDE_GAP_M, t.W + LINING_M + 0.3, t.headHalf) : t.headHalf;
};

// Wingwall tops per line index and side (-1 left, +1 right): the hillside
// just behind the wall over the road, at most the headwall top, never rising
// away from the portal; a wall ends where it would be under WING_MIN_M.
function wingTops(t, groundAt) {
  const wings = { [-1]: new Map(), [1]: new Map() };
  const ends = [];
  if (t.portalKind[0] === 'cut') ends.push([t.iS, -1]);
  if (t.portalKind[1] === 'cut') ends.push([t.iN, 1]);
  for (const [i0, step] of ends) {
    for (const side of [-1, 1]) {
      let cap = t.headTops ? t.headTops[step < 0 ? 0 : 1] : t.headTop;
      // from one station inside the headwall outwards
      for (let i = i0 - step; i >= 0 && i < t.line.length; i += step) {
        const p = t.line[i];
        const [x, y] = lateral(p, side * (wingDAt(t, i, side) + extraAt(t, p, side) + wingTAt(t, i, side) + 1));
        cap = Math.min(cap, groundAt(x, y) - p.z);
        if (cap < WING_MIN_M) break;
        // (a wall belongs to a cutting. Past the portal's own flank, a road
        // whose ground is at road level is on a hillside bench, not in a cut:
        // the slope above it is the hill. The wall ran on 250 m along a
        // mountain road's uphill side: Tunnel du Glattier)
        if (Math.abs(p.s - t.line[i0].s) > WING_FLANK_M && groundAt(p.x, p.y) - p.z < WING_MIN_M) break;
        wings[side].set(i, cap);
      }
    }
  }
  // gaps where a ramp leaves the cutting through its wall
  for (const gap of t.wingGaps || []) for (let i = gap.i0; i <= gap.i1; i++) wings[gap.side].delete(i);
  return wings;
}

/** A point `d` m to the right of travel (d < 0: left) of station p. */
export const lateral = (p, d) => [p.x + d * p.ty, p.y - d * p.tx];

/**
 * Nearest station on a tunnel's line: { i, s, d (+ right of travel), z, into }
 * (into: m past the nearer portal into the tube, < 0 outside), or null when
 * further than `reach`.
 */
export function nearestOnTunnel(t, x, y, reach = Infinity, out = null) {
  if (!t.index) t.index = indexLine(t.line);
  // (the best kept in numbers and the candidates in a reused array: this
  // runs for every heightmap square near a tunnel, millions in a city)
  let bi = -1; let bd2 = Infinity; let bf = 0; let bSide = 1; let bBeyond = false;
  const cand = t.index.nearInto(x, y, reach, NEAR_SCRATCH);
  for (let c = 0; c < cand.length; c++) {
    const i = cand[c];
    const a = t.line[i];
    const b = t.line[i + 1];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const L2 = ex * ex + ey * ey || 1e-9;
    const f = clamp(((x - a.x) * ex + (y - a.y) * ey) / L2, 0, 1);
    const px = a.x + ex * f;
    const py = a.y + ey * f;
    const d2 = (x - px) ** 2 + (y - py) ** 2;
    if (d2 > reach * reach || (bi >= 0 && d2 >= bd2)) continue;
    const Ls = Math.sqrt(L2);
    bSide = Math.sign((x - a.x) * (ey / Ls) - (y - a.y) * (ex / Ls)) || 1;
    // past either end of the line (not beside it)
    const along = ((x - a.x) * ex + (y - a.y) * ey) / Ls;
    bBeyond = (i === 0 && along < -1e-6) || (i === t.line.length - 2 && along > Ls + 1e-6);
    bi = i; bd2 = d2; bf = f;
  }
  let best = null;
  if (bi >= 0) {
    const a = t.line[bi]; const b = t.line[bi + 1];
    // (out: a caller's own object, filled in place of a new one: tunnelGroundAt asks for every square near a
    // tunnel, and a new object each time was a tenth of a city's export's garbage)
    best = out || {};
    best.d2 = bd2; best.i = bf < 0.5 ? bi : bi + 1; best.s = a.s + (b.s - a.s) * bf; best.d = bSide * Math.sqrt(bd2); best.z = a.z + (b.z - a.z) * bf; best.beyond = bBeyond;
  }
  if (!best) return null;
  const sS = t.portals[0] ? t.line[t.iS].s : -Infinity;
  const sN = t.portals[1] ? t.line[t.iN].s : Infinity;
  best.into = Math.min(best.s - sS, sN - best.s);
  if (best.s < t.line[t.iS].s - 1e-6 || best.s > t.line[t.iN].s + 1e-6) best.into = Math.min(best.into, -1e-6);
  return best;
}

const NEAR_SCRATCH = [];
function indexLine(line, cell = 16) {
  // integer cell keys (cx, cy offset well clear of any level's extent)
  const key = (cx, cy) => (cx + 32768) * 65536 + (cy + 32768);
  const cells = new Map();
  for (let i = 0; i + 1 < line.length; i++) {
    const x0 = Math.min(line[i].x, line[i + 1].x); const x1 = Math.max(line[i].x, line[i + 1].x);
    const y0 = Math.min(line[i].y, line[i + 1].y); const y1 = Math.max(line[i].y, line[i + 1].y);
    for (let cx = Math.floor(x0 / cell); cx <= Math.floor(x1 / cell); cx++) {
      for (let cy = Math.floor(y0 / cell); cy <= Math.floor(y1 / cell); cy++) {
        const k = key(cx, cy);
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(i);
      }
    }
  }
  const all = line.slice(0, -1).map((_, i) => i);
  return {
    // near(), into a reused array (out is emptied first)
    nearInto(x, y, reach, out) {
      out.length = 0;
      const r = Number.isFinite(reach) ? Math.ceil(reach / cell) : 1e9;
      if (r > 64) { for (const i of all) out.push(i); return out; }
      const fx = Math.floor(x / cell); const fy = Math.floor(y / cell);
      for (let cx = fx - r; cx <= fx + r; cx++) {
        for (let cy = fy - r; cy <= fy + r; cy++) {
          const list = cells.get(key(cx, cy));
          if (list) for (let k = 0; k < list.length; k++) out.push(list[k]);
        }
      }
      return out;
    },
    // segment indices near (x, y) (a segment in two cells may come twice)
    near(x, y, reach) {
      const r = Number.isFinite(reach) ? Math.ceil(reach / cell) : 1e9;
      if (r > 64) return all;
      const out = [];
      const fx = Math.floor(x / cell); const fy = Math.floor(y / cell);
      for (let cx = fx - r; cx <= fx + r; cx++) {
        for (let cy = fy - r; cy <= fy + r; cy++) {
          const list = cells.get(key(cx, cy));
          if (list) for (const i of list) out.push(i);
        }
      }
      return out;
    },
  };
}

// in one of the tunnel's arcades (findWindows), pad m past its ends
const arcadeAt = (t, s, pad = 0) => (t.arcades || []).find((a) => s >= a.s0 - pad && s <= a.s1 + pad);
const inExposed = (t, s) => (t.exposed || []).some(([a, b]) => s >= a - 1e-6 && s <= b + 1e-6);
const inBridgeExposed = (t, s) => (t.exposed || []).some(([a, b, kind]) => kind !== 'air' && s >= a - 1e-6 && s <= b + 1e-6);
// the headwall top (over the road) at the portal nearer station s
const headTopAt = (t, s) => (t.headTops ? (Math.abs(s - t.line[t.iS].s) <= Math.abs(t.line[t.iN].s - s) ? t.headTops[0] : t.headTops[1]) : t.headTop);
const nearerPortalKind = (t, s) => (Math.abs(s - t.line[t.iS].s) <= Math.abs(t.line[t.iN].s - s) ? t.portalKind[0] : t.portalKind[1]);

/** Road height on a solved tunnel at (x, y). */
export function tunnelRoadZ(t, x, y) {
  return nearestOnTunnel(t, x, y)?.z ?? t.line[0].z;
}

/** How far a tunnel's floor slab reaches out in front of a portal face (buildPortalGeometry's apron). */
export const tunnelApronLength = (t) => (t.raw ? Math.max(RAW_APRON_M, RAW_APRON_SQUARES * t.squareSize) : CUT_APRON_SQUARES * t.squareSize + CUT_APRON_M);

/** The world box a tunnel's terrain edits can reach. */
export function tunnelReach(t) {
  const pad = t.headHalf + (t.maxExtra || 0) + FACE_REACH_M + 4;
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const p of t.line) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
}

// A branch's own trench (absorbBranch): its floor at the road, 1:1 slopes up
// to the ground beside it; only ever cut.
function cutsGroundAt(t, x, y, h) {
  for (const cut of t.cuts || []) {
    if (!cut.index) cut.index = indexLine(cut.line);
    const floor = cut.half + WALKWAY_M + WING_GAP_M;
    let best = null;
    for (const i of cut.index.near(x, y, floor + 40)) {
      const a = cut.line[i]; const b = cut.line[i + 1];
      const ex = b.x - a.x; const ey = b.y - a.y;
      const L2 = ex * ex + ey * ey || 1e-9;
      const raw = ((x - a.x) * ex + (y - a.y) * ey) / L2;
      const f = clamp(raw, 0, 1);
      const d = fastHypot(a.x + ex * f - x, a.y + ey * f - y);
      if (best && d >= best.d) continue;
      best = { d, z: a.z + (b.z - a.z) * f, beyond: (i === 0 && raw < 0) || (i === cut.line.length - 2 && raw > 1) };
    }
    if (!best || best.beyond) continue;
    h = Math.min(h, best.z + Math.max(0, best.d - floor));
  }
  return h;
}

/**
 * The terrain a tunnel wants at a grid point (world x, y, current height h):
 * the new height, or h. Cutting floor at road level between the wingwalls,
 * the hillside behind a wall down to its top then 1:1 slopes; behind a
 * headwall raised to its top; over the bore made up to the cover.
 */
// (tunnelGroundAt's three lookups, each filling its own object: it runs for every square near a tunnel. Each is
// read only before the next of its kind and the function returns a number; helpers it calls ask on their own)
const NEAR_MOUTH = {}; const NEAR_FOREIGN = {}; const NEAR_HERE = {};
export function tunnelGroundAt(t, x, y, h) {
  if (t.kind === 'gallery') return galleryGroundAt(t, x, y, h);
  // a low box's mouth: the survey's step often lies a few metres out from
  // the face, or meets it at an angle, and what stood between them stayed as
  // a mound in the carriageway. In front of the face, across the box's own
  // width, the ground comes down to the road. Before the other roads' ground
  // is looked at: the only road in front of the face, inside the box's
  // width, is the one going in
  if (t.gradedCover) {
    const m = nearestOnTunnel(t, x, y, Math.max(t.W + LINING_M, (t.wingD || 0) + (t.wingT || 0)) + 2 * t.squareSize, NEAR_MOUTH);
    // (where a wingwall stands, out to a square behind its back: the ground
    // rising from the lane's edge stood through the wall's face in teeth)
    const side = Math.sign(m?.d) || 1;
    const reach = m && t.wings?.[side]?.has(m.i) ? wingDAt(t, m.i, side) + wingTAt(t, m.i, side) + t.squareSize : t.W + LINING_M + t.squareSize;
    // Ground under the road's line there (the box's grade runs from the
    // tagged way's ends, and meets the face a few decimetres over the road
    // in front of it: the apron stood 0.4 m proud of the road, a step a car
    // crashed on) is made up to the line
    const mouth = Math.max(RAW_APRON_M, RAW_APRON_SQUARES * t.squareSize) + LOW_MOUTH_OUT_M;
    if (m && !m.beyond && m.into < 0 && m.into > -mouth && across(t, m) <= reach) {
      if (h >= m.z) return m.z;
      return m.z - h > LOW_MOUTH_FILL_M ? h : m.z;
    }
  }
  // another road's ground beside the tunnel stays as it is (one crossing
  // over the tube still gets the cover over it: Deck Park's west streets,
  // their ground low behind the headwalls, had squares opened down to the box)
  if (t.foreign?.length && onForeignRoad(t, x, y, 0.5)) {
    const m = nearestOnTunnel(t, x, y, t.W + (t.maxExtra || 0) + LINING_M + 1, NEAR_FOREIGN);
    if (!m || m.into < 0 || across(t, m) > t.W + LINING_M + 1) return h;
  }
  h = cutsGroundAt(t, x, y, h);
  const n = nearestOnTunnel(t, x, y, t.headHalf + (t.maxExtra || 0) + FACE_REACH_M, NEAR_HERE);
  if (!n) return h;
  if (n.beyond) {
    // past the outer end of an approach's cutting or fill: its slopes run on
    // round the end (no wall across the road where the earthwork stops)
    const end = n.i <= 1 ? t.line[0] : t.line[t.line.length - 1];
    if (end.kind !== 'cut') return h;
    const past = fastHypot(x - end.x, y - end.y);
    // (straight on, where the road runs out of the cutting: no slope across it. The road's own levelling
    // ends square at the same point but along its own last bend, and the wedge between the two kept a tooth
    // of the old ground in the lane: 2.7 and 5.3 m of gallery roof in front of the D 902's second tunnel.
    // Lowered only, for a few metres, within the road's width.)
    if (past <= CUT_END_LAP_M && Number.isFinite(end.tx) && Math.abs((x - end.x) * end.ty - (y - end.y) * end.tx) <= t.W) {
      return Math.min(h, Math.max(end.z - past, end.z + MAX_GRADE * past));
    }
    return clamp(h, end.z - past, end.z + past);
  }
  const ad = across(t, n);
  const p = t.line[n.i];
  if (n.into < t.stepAt) {
    // the cutting: its own stations, and the first metres inside a cutting's
    // portal (to the step in the headwall); inside a bridge's portal the
    // rock is cut back to the headwall's top
    if (n.into >= 0 && nearerPortalKind(t, n.s) === 'bridge') {
      // (just behind the face, across the headwall, the ground held at the portal's floor: a square from the slope in
      // front to the headwall's top behind crossed the face, dark triangles hanging down it, the funicular's portal
      // over its bridge; the climb lies inside the headwall's depth)
      if (n.into < Math.SQRT2 * t.squareSize && ad <= t.headHalf) return Math.min(h, n.z);
      return Math.min(h, n.z + headTopAt(t, n.s) + FACE_SLOPE * Math.max(0, ad - t.headHalf));
    }
    // (in front of a cutting's face even where the nearest station is the
    // portal's own)
    if (n.into < 0 ? p.kind !== 'cut' && nearerPortalKind(t, n.s) !== 'cut' : nearerPortalKind(t, n.s) !== 'cut') return h;
    const top = t.wings[Math.sign(n.d) || 1].get(n.i) ?? 0;
    const wd = wingDAt(t, n.i, Math.sign(n.d) || 1); const wt = wingTAt(t, n.i, Math.sign(n.d) || 1);
    if (ad <= wd + wt / 2) return n.z;
    // (under the wall's back half the ground stays under its top: graded up to it, the ground cover grew through the
    // top of the thick median between twin bores; coverage level, 2026-11-24)
    if (ad <= wd + wt) return clamp(h, n.z, n.z + top - WALL_TOP_CLEAR_M);
    const r = Math.max(0, ad - wd - wt);
    // (over the wall the ground is cut back at 1 to 1 for a few metres, then
    // steeply: a rock face steeper than 1 to 1 never met that slope, and a
    // slice was cut out of it as far as the grading reached)
    const up = Math.min(r, CUT_BACK_GENTLE_M) + Math.max(0, r - CUT_BACK_GENTLE_M) * CUT_BACK_STEEP;
    return clamp(h, n.z - r, n.z + top + up);
  }
  // Behind a headwall the ground meets its top: raised to it behind a
  // cutting's, and a cliff cut back to it, then rising FACE_SLOPE to 1 above
  // and beside it. (A cliff left standing at the face is a near-vertical
  // terrain square from the road to the cliff top: kept, it cuts through the
  // opening; opened, it is a slot up the cliff.)
  let out = h;
  const kind = nearerPortalKind(t, n.s);
  if (kind !== 'edge' && n.into <= FACE_REACH_M) {
    const headTop = headTopAt(t, n.s);
    // the ground behind the headwall made up to its top, then falling away 1:1 past the sides and the back (laid as a
    // flat block, it stopped in steps as high as the wall all round: square mounds on Val d'Isère's shallow tunnels)
    if (kind === 'cut' && n.into >= 0) {
      const past = Math.max(0, ad - t.headHalf - 1) + Math.max(0, n.into - t.headDepth - BACKFILL_M);
      if (past < headTop) out = Math.max(out, n.z + headTop - past * BACKFILL_FALL);
    }
    out = Math.min(out, n.z + headTop + FACE_SLOPE * (Math.max(0, n.into - t.headDepth) + Math.max(0, ad - t.headHalf)));
  }
  // along an arcade, on its open side: the ground kept under the openings'
  // sill all along, between them too (a tooth of ground stood up through the
  // gallery beside every pillar)
  // (built as a gallery: the valley side as a gallery's, a verge level with the floor past the columns, then
  // falling away; the terrain's edge meets the floor flush instead of standing up in steps under the columns)
  const arc = arcadeAt(t, n.s);
  // (inside the gallery, across its whole width: down to the road. The survey's picture of the real roof, a slope
  // over the road's open half, stood up through our roof where the tube's squares did not open)
  if (arc && ad <= t.W + 0.5 + GAL_WALL_T) return Math.min(out, n.z - ARCADE_FLOOR_UNDER_M);
  if (arc && Math.sign(n.d) === arc.side && ad <= t.W + LINING_M + Math.max(ARCADE_ROCK_M, arc.rock || 0) + WINDOW_LEDGE_M) {
    // (past the columns: kept under the road a few metres out, then rising at most 1:1; nothing filled, lower
    // ground stays as the survey has it)
    const off = Math.max(0, ad - (t.W + 0.5 + GAL_WALL_T));
    out = Math.min(out, n.z + Math.max(0, off - GAL_VALLEY_CLEAR_M));
  }
  // (and its uphill side as a gallery's: the hillside brought to the roof's back edge, the rock over it cut back
  // steeply. Left as the survey lay, it stood over the roof in steps and slabs where the tube's squares opened)
  if (arc && Math.sign(n.d) === -arc.side) {
    const inner = t.W + 0.5; const bankEnd = inner + GAL_BANK_M; const crest = bankEnd + GAL_WALL_T + 0.5;
    const top = n.z + GAL_H + GAL_ROOF_M;
    if (ad <= inner + GAL_WALL_T) return Math.min(out, n.z - ARCADE_FLOOR_UNDER_M);
    if (ad <= crest) return Math.max(Math.min(out, top), n.z + (GAL_H + GAL_ROOF_M) * Math.min(1, (ad - inner) / GAL_BANK_M));
    // (past the roof's back edge only the rock steeper than a portal's face is cut back: nothing lowered further
    // out, where another road may run along the slope)
    return Math.min(out, top + FACE_SLOPE * (ad - crest));
  }
  // gallery windows: the ground in front kept under the sill, the rock over
  // the face plate down to its top, and no fill made up in front of it
  for (const w of t.windows || []) {
    const f = windowFrame(w, x, y);
    const D = windowDims(t, w);
    // (over the tube itself the hill is left to the cover rules below)
    if (Math.abs(f.a) > D.plateHalf + 2 || f.r < Math.max(D.outer, D.rP - 0.5)) continue;
    // the face's line at the sill (raised or cut to it): the squares opened
    // across the face end there, and the cliff goes on down under it
    // (1.5 squares deep: a grid point in it wherever the grid runs)
    if (f.r >= D.rF - 0.5 && f.r <= D.rF + t.squareSize && Math.abs(f.a) <= w.halfLen + 1) return f.z + w.sill - 0.3;
    if (f.r > D.rF + t.squareSize && f.r <= D.rF + WINDOW_LEDGE_M && Math.abs(f.a) <= w.halfLen + 1) return Math.min(out, f.z + w.sill - 0.3);
    // (an arcade's opening stands in the open air: no ground brought up to a
    // plate there; a grid point raised between lining and face hung a
    // curtain of terrain in the opening)
    if (f.r < D.rF - 0.5 && Math.abs(f.a) <= D.plateHalf) return w.arcade ? Math.min(out, f.z + D.plateTop) : Math.min(Math.max(out, f.z + D.plateTop - 0.2), f.z + D.plateTop);
    // no cover made up in front of the plate (beside it, it hugs its sides)
    if (Math.abs(f.a) <= D.plateHalf) return out;
  }
  // over the bore: made up to the cover where the ground falls short (cut and
  // cover), 1:1 slopes down beside it; never over an exposed stretch
  if (inExposed(t, n.s)) return out;
  // (nor over an arcade: a gallery's roof stands in the open)
  if (arcadeAt(t, n.s, ARCADE_FILL_CLEAR_M)) return out;
  const outer = t.W + LINING_M;
  if (ad > outer + 2 + t.need) return out;
  return Math.max(out, n.z + t.need - Math.max(0, ad - outer - 2));
}

/**
 * Should the terrain square centred at (x, y) open (layer 255)? Only behind a
 * portal's face, inside the bore's outline, where the ground (lowest corner
 * `lo`) dips into the lining's envelope (Road Architect's rule), and never a
 * square rising over the headwall's top (highest corner `hi`): that would
 * open a slot in the hillside over it.
 */
export function tunnelHoleAt(t, x, y, lo, hi = lo) {
  // a gallery: the squares under it open (the floor slab covers them and reaches past them), as under an
  // arcade; with the terrain left as it was (shaping off) nothing opens
  if (t.kind === 'gallery') {
    if (t.keepWall) return false;
    const g = nearestOnTunnel(t, x, y, t.W + 0.5 + t.squareSize);
    if (!g || g.beyond || across(t, g) > t.W + 0.5 + 0.5 * t.squareSize) return false;
    return Math.min(g.s - t.line[0].s, t.line[t.line.length - 1].s - g.s) > GAL_END_FLUSH_M + 0.5 * t.squareSize;
  }
  // a gallery window: through the rock from the lining to the face (never a
  // square standing over the face plate's top)
  for (const w of t.windows || []) {
    const f = windowFrame(w, x, y);
    const D = windowDims(t, w);
    if (Math.abs(f.a) > w.halfLen + 0.5 * t.squareSize || f.r < D.rP - 0.5 || f.r > D.rF + 1.5 * t.squareSize) continue;
    if (hi > f.z + D.plateTop + 0.5 || lo < f.z + D.plateBottom) return false;
    return lo < f.z + D.top + LINING_M + 1;
  }
  const n = nearestOnTunnel(t, x, y, t.W + (t.maxExtra || 0) + LINING_M + t.squareSize * 2);
  // in front of the face nothing opens (the road runs on the ground there),
  // but for a grid square at a bridge's portal (the deck carries the road)
  const front = nearerPortalKind(t, n?.s ?? 0) === 'bridge' ? -1.5 * t.squareSize : 0.3;
  // the ground as surveyed (terrain shaping off): no backfill over the tube,
  // so wherever the ground dips into it, all along, it opens (from a little
  // in front of the face: no teeth of ground left standing in the mouth)
  // (a low box with its cover graded: this rule at its mouths only, the first
  // metres in and the apron in front, where the survey's step meets the face
  // at an angle and left a mound in the opening; the normal rule further in)
  if (t.raw && (!t.gradedCover || (n && n.into < LOW_MOUTH_IN_M))) {
    // (out in front of the face as far as the apron reaches, less half a square)
    if (!n || n.into < -Math.max(RAW_APRON_M, RAW_APRON_SQUARES * t.squareSize) + 0.5 * t.squareSize) return false;
    const ad = across(t, n);
    if (ad > t.W + LINING_M + 2.5 * t.squareSize) return false;
    // (in front of the face only as far as the portal's apron reaches)
    if (n.into < -Math.max(RAW_APRON_M, RAW_APRON_SQUARES * t.squareSize) + 0.5 * t.squareSize) return false;
    // (a low box's lid is the surface: only ground truly in the box opens, not the metre over it)
    return lo < n.z + t.crown + LINING_M + (t.low ? 0 : 1);
  }
  // (an arcade: no holes, its ground is brought under the floor slab instead (tunnelGroundAt); past its ends the
  // squares open where the ground rising to the bore's cover crosses the mouth)
  // (under it: every square whose centre is within half a square past the wall's face, whatever the ground: the
  // floor slab reaches past them all. Without holes the game's grass grew up through the floor and the squares
  // under the wall stood up in grey teeth in front of it)
  if (n && arcadeAt(t, n.s)) return n.into >= front && across(t, n) <= t.W + 0.5 + 0.5 * t.squareSize;
  // (the first metres of the bore past it: open inside its outline whatever the cover over it, the slope up to
  // the cover runs over the tube there, not across its mouth)
  if (n && n.into >= front && arcadeAt(t, n.s, ARCADE_HOLE_PAD_M) && across(t, n) <= t.W + LINING_M + 0.5 * t.squareSize) return lo < n.z + t.crown + LINING_M;
  if (!n || n.into < front || (n.into > t.headDepth + BACKFILL_M && !inExposed(t, n.s) && !arcadeAt(t, n.s, ARCADE_HOLE_PAD_M))) return false;
  if (across(t, n) > t.W + LINING_M + 0.5 * t.squareSize) return false;
  if (hi > n.z + headTopAt(t, n.s) + 0.5) return false;
  return lo < n.z + t.crown + LINING_M + 1;
}

/**
 * Ground standing inside a low box, under its roof (the ramp the roads'
 * composed ground runs up to the lid through its first metres, 12 m in at
 * Tignes): the squares to open on the terrain as finally graded. The lid over
 * the roof is never opened.
 */
export function lowMouthHoleAt(t, x, y, lo) {
  if (!t.gradedCover) return false;
  const n = nearestOnTunnel(t, x, y, t.W + (t.maxExtra || 0) + LINING_M + t.squareSize * 2);
  if (!n || n.beyond || n.into < 0) return false;
  if (across(t, n) > t.W + LINING_M + 0.5 * t.squareSize) return false;
  // (clearly in the clear space: ground within the roof slab's thickness is the lid, hidden in the concrete)
  return lo < n.z + t.crown - LOW_CEILING_CLEAR_M;
}

/**
 * What becomes of a terrain square over a low box whose lowest corner is at
 * `lo`: 'open' (ground standing in the clear space: a hole), { raise: z }
 * (its corners brought up onto the roof), or null (the lid, left alone).
 *
 * Past the mouth the cover over a low box can sit a hand's width under the
 * ceiling (Val d'Isère's Tunnel des Téléphériques on lidar: 0.3 to 0.5 m
 * under it, 40 to 100 m in). Opened, those squares were holes in the ground
 * over the middle of the tunnel (Fizz_Mechanic, 0.2.17); they are part of
 * the lid, so they go up onto the roof instead. In the mouth itself the ramp
 * of ground is opened whatever its height, as before.
 */
export function lowBoxSquareAt(t, x, y, lo) {
  if (!lowMouthHoleAt(t, x, y, lo)) return null;
  const n = nearestOnTunnel(t, x, y, t.W + (t.maxExtra || 0) + LINING_M + t.squareSize * 2);
  const ceiling = n.z + t.crown;
  if (n.into > LOW_MOUTH_IN_M && lo >= ceiling - LOW_LID_RAISE_M) return { raise: ceiling + LINING_M + 0.05 };
  return 'open';
}

/** Is the point nearestOnTunnel found (n) on the floor of the approach cutting: between its walls, pad further? */
export function onCuttingFloor(t, n, pad = 0) {
  if (!n || n.beyond || n.into >= 0 || t.line[n.i].kind !== 'cut') return false;
  const side = Math.sign(n.d) || 1;
  const half = t.wings?.[side]?.has(n.i) ? wingDAt(t, n.i, side) + wingTAt(t, n.i, side) : t.W + LINING_M;
  return across(t, n) <= half + pad;
}

/**
 * The built tubes as plain data, for what stands over them (services/beamngBuildings.js: a building mapped over a
 * tunnel opens its walls over the tube): [{ box: [x0, y0, x1, y1], pts: [[x, y, half, top, floor]] }], one point a
 * station of the tube, half its width with the lining, top the lining's outer top and floor the road, both in the
 * tunnels' heights (over the terrain's lowest).
 */
export function tunnelTubes(tunnels) {
  const out = [];
  for (const t of tunnels || []) {
    if (!t?.line || t.kind === 'gallery' || !(t.iN > t.iS)) continue;
    const pts = [];
    for (let i = t.iS; i <= t.iN; i++) {
      const p = t.line[i];
      pts.push([p.x, p.y, Math.max(p.wl ?? t.W, p.wr ?? t.W) + LINING_M, p.z + t.crown + LINING_M, p.z]);
    }
    const half = Math.max(...pts.map((q) => q[2]));
    out.push({ box: [Math.min(...pts.map((q) => q[0])) - half, Math.min(...pts.map((q) => q[1])) - half, Math.max(...pts.map((q) => q[0])) + half, Math.max(...pts.map((q) => q[1])) + half], pts });
  }
  return out;
}

/** Is (x, y, z..zTop) inside a tunnel's structure (tube, headwalls, wingwalls)? */
/** How far in front of a portal's face a tunnel's opening is kept clear of anything standing (hitsTunnel). */
export const TUNNEL_MOUTH_CLEAR_M = 6;
export function hitsTunnel(tunnels, x, y, z, zTop = z) {
  for (const t of tunnels) {
    if (!t.box) t.box = tunnelReach(t);
    if (x < t.box[0] || x > t.box[2] || y < t.box[1] || y > t.box[3]) continue;
    const n = nearestOnTunnel(t, x, y, t.headHalf + (t.maxExtra || 0) + 1);
    if (!n) continue;
    const ad = across(t, n);
    const arcH = arcadeAt(t, n.s);
    const inTube = n.into >= -0.5 && ad <= (arcH ? galleryRoofHalf(t) : t.W + LINING_M) + 0.5;
    const inCut = n.into < 0 && t.line[n.i].kind === 'cut' && ad <= wingDAt(t, n.i, Math.sign(n.d) || 1) + wingTAt(t, n.i, Math.sign(n.d) || 1) + 0.5 && t.wings[Math.sign(n.d) || 1].has(n.i);
    const inHead = n.into >= -0.5 && n.into <= t.headDepth + 0.5 && ad <= t.headHalf + 0.5;
    // (the mouth: the tube's opening carried a few metres out in front of the portal. A wall mapped on the street over
    // a portal follows the ground, and 0.7 m in front of the portal's face the ground is the track's cutting: its
    // panels stood across the track at the mouth. Chicago's tracks south of Union Station, 2026-12-11)
    const inMouth = n.into < -0.5 && n.into >= -TUNNEL_MOUTH_CLEAR_M && ad <= t.W + LINING_M + 0.5;
    if (!(inTube || inCut || inHead || inMouth)) continue;
    if (zTop >= n.z - 1 && z <= n.z + (inHead ? headTopAt(t, n.s) : t.crown + LINING_M) + 0.5) return true;
  }
  // gallery windows: the passage and its face plate
  for (const t of tunnels) {
    for (const w of t.windows || []) {
      const f = windowFrame(w, x, y);
      const D = windowDims(t, w);
      if (Math.abs(f.a) <= D.plateHalf + 0.5 && f.r >= t.W && f.r <= D.rF + 0.5 && zTop >= f.z + D.plateBottom && z <= f.z + D.plateTop + 0.5) return true;
    }
  }
  return false;
}

// ── Geometry ────────────────────────────────────────────────────────────────

// One ring of the section, [u (right of travel), v (up)], closed by its
// floor / bottom edge.
function ring(a, b0, wall, rise, K = 16, flat = false) {
  // (a box: a flat slab over the walls, the same points along it as an arch
  // has, so a bore and a box share the tube's strips. Boxes built from the
  // surface down are rectangular the world over: Tignes's underpasses,
  // Phoenix's Deck Park tunnel, the I-90 lids)
  if (flat) {
    const out = [[-a, b0], [-a, wall + rise]];
    for (let k = 1; k < K; k++) out.push([-a + (2 * a * k) / K, wall + rise]);
    out.push([a, wall + rise], [a, b0]);
    return out;
  }
  const out = [[-a, b0], [-a, wall]];
  for (let k = 1; k < K; k++) {
    const th = Math.PI - (Math.PI * k) / K;
    out.push([a * Math.cos(th), wall + rise * Math.sin(th)]);
  }
  out.push([a, wall], [a, b0]);
  return out;
}

// Triangles oriented toward want(centroid) (front faces, three.js winding).
function makeTris() {
  const pos = [];
  const uv = [];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return {
    pos,
    uv,
    tri(p, q, r, uvs, want) {
      const nrm = cross(sub(q, p), sub(r, p));
      const c = [(p[0] + q[0] + r[0]) / 3, (p[1] + q[1] + r[1]) / 3, (p[2] + q[2] + r[2]) / 3];
      const w = want(c);
      const flip = nrm[0] * w[0] + nrm[1] * w[1] + nrm[2] * w[2] < 0;
      (flip ? [p, r, q] : [p, q, r]).forEach((v) => pos.push(v[0], v[1], v[2]));
      (flip ? [uvs[0], uvs[2], uvs[1]] : uvs).forEach((v) => uv.push(v[0], v[1]));
    },
  };
}

export const TUBE_PIECE_M = 250;

/**
 * The tube in pieces of at most TUBE_PIECE_M (each its own object, culled on
 * its own): [{ pos, uv }] in world space. The lining's inner face, outer
 * skin, and end caps; the floor slab is the inner ring's bottom edge, at road
 * level, for the road decals to land on.
 */
export function buildTubeGeometry(t) {
  if (t.kind === 'gallery') return buildGalleryGeometry(t);
  // the section at a station: as wide as its road on each side (a ramp
  // joining widens it), centred between its walls
  const sections = new Map();
  const section = (p) => {
    if (!sections.has(p)) {
      const wl = p.wl ?? t.W; const wr = p.wr ?? t.W;
      const a = (wl + wr) / 2;
      sections.set(p, { c: (wr - wl) / 2, loops: [ring(a, 0, t.wall, t.arch, 16, !!t.flat), ring(a + LINING_M, -LINING_M, t.wall, t.arch + LINING_M, 16, !!t.flat)] });
    }
    return sections.get(p);
  };
  const at = (p, [u, v]) => { const c = section(p).c; return [p.x + (u + c) * p.ty, p.y - (u + c) * p.tx, p.z + v]; };
  const arc = (loop) => {
    const a = [0];
    for (let k = 1; k <= loop.length; k++) {
      const q = loop[k % loop.length];
      const o = loop[k - 1];
      a.push(a[k - 1] + fastHypot(q[0] - o[0], q[1] - o[1]));
    }
    return a;
  };
  // an arcade (findWindows: the stretch along a ledge, open to the valley) is a gallery, not the tube: a flat
  // roof on the uphill wall and columns on the open side, as real ones are (the D 902 by Les Brévières), and
  // a headwall face where it meets the bore
  const arcades = t.arcades || [];
  const inArcade = (i) => arcades.some((a) => i >= a.i && i < a.j);
  const galInner = t.W + 0.5;
  const capLoops = [
    [(p) => section(p).loops[0], ring(galInner, 0, GAL_H, 0, 16, true)],
    [(p) => section(p).loops[1], ring(galInner + GAL_WALL_T, -LINING_M, GAL_H + GAL_ROOF_M, 0, 16, true)],
  ];
  const pieces = [];
  let i0 = t.iS;
  while (i0 < t.iN) {
    let i1 = i0;
    while (i1 < t.iN && t.line[i1 + 1].s - t.line[i0].s <= TUBE_PIECE_M) i1++;
    if (i1 === i0) i1 = i0 + 1;
    // a short last piece joins this one
    if (t.line[t.iN].s - t.line[i1].s < TUBE_PIECE_M / 4) i1 = t.iN;
    const T = makeTris();
    for (const [which, outward] of [[0, false], [1, true]]) {
      for (let i = i0; i < i1; i++) {
        if (inArcade(i)) continue;
        const p = t.line[i];
        const q = t.line[i + 1];
        const loop = section(p).loops[which];
        const loopQ = section(q).loops[which];
        const al = arc(loop);
        const o = [p.x, p.y, p.z + t.wall / 2];
        const want = (c) => {
          const w = [c[0] - o[0], c[1] - o[1], c[2] - o[2]];
          return outward ? w : w.map((v) => -v);
        };
        // a window: the wall on its side open from its sill to its top over
        // the segment (the wall drawn under and over the opening)
        const open = new Map((t.windows || []).filter((w) => i >= w.i && i < w.j)
          .map((w) => [w.side > 0 ? loop.length - 2 : 0, w.kind === 'gallery' ? [WINDOW_CURB_M, t.wall] : [w.sill, Math.min(t.wall, w.spring)]]));
        // (a side tunnel's mouth in the wall: open from the road to the wall's top)
        for (const w of t.sideOpenings || []) if (i >= w.i && i < w.j) open.set(w.side > 0 ? loop.length - 2 : 0, [0, t.wall, w.f0 ?? 0, w.f1 ?? 1]);
        for (let k = 0; k < loop.length; k++) {
          if (open.has(k)) {
            const [lo, hi, f0, f1] = open.get(k);
            const k2 = (k + 1) % loop.length;
            // (a side tunnel's mouth: only its own stretch of the panel is open, the wall stands beside it)
            if (f0 != null) {
              const P = (f, c) => { const A = at(p, loop[c]); const B = at(q, loopQ[c]); return A.map((v, j) => v + (B[j] - v) * f); };
              for (const [g0, g1] of [[0, f0], [f1, 1]]) {
                if (g1 - g0 < 1e-3) continue;
                const a = P(g0, k); const b = P(g0, k2); const c = P(g1, k); const d = P(g1, k2);
                T.tri(a, b, c, [[0, 0], [1, 0], [0, 1]], want);
                T.tri(b, d, c, [[1, 0], [1, 1], [0, 1]], want);
              }
            }
            const v0 = Math.min(loop[k][1], loop[k2][1]); const v1 = Math.max(loop[k][1], loop[k2][1]);
            const u = loop[k][0];
            for (const [b0, b1] of [[v0, lo], [hi, v1]]) {
              if (b1 - b0 < 1e-3) continue;
              const a = at(p, [u, b0]); const b = at(p, [u, b1]); const c = at(q, [u, b0]); const d = at(q, [u, b1]);
              T.tri(a, b, c, [[0, b0 / 4], [0, b1 / 4], [1, b0 / 4]], want);
              T.tri(b, d, c, [[0, b1 / 4], [1, b1 / 4], [1, b0 / 4]], want);
            }
            continue;
          }
          const k2 = (k + 1) % loop.length;
          const a = at(p, loop[k]); const b = at(p, loop[k2]); const c = at(q, loopQ[k]); const d = at(q, loopQ[k2]);
          const U = [al[k] / 4, al[k + 1] / 4];
          const V = [p.s / 4, q.s / 4];
          T.tri(a, b, c, [[U[0], V[0]], [U[1], V[0]], [U[0], V[1]]], want);
          T.tri(b, d, c, [[U[1], V[0]], [U[1], V[1]], [U[0], V[1]]], want);
        }
      }
    }
    // caps only at the tunnel's own ends (pieces meet flush)
    for (const [i, sgn] of [[i0, -1], [i1, 1]]) {
      if (i !== t.iS && i !== t.iN) continue;
      const p = t.line[i];
      const want = () => [sgn * p.tx, sgn * p.ty, 0];
      const [inner, outer] = section(p).loops;
      for (let k = 0; k < inner.length; k++) {
        const k2 = (k + 1) % inner.length;
        const a = at(p, inner[k]); const b = at(p, inner[k2]); const c = at(p, outer[k]); const d = at(p, outer[k2]);
        T.tri(a, b, c, [[0, 0], [1, 0], [0, 1]], want);
        T.tri(b, d, c, [[1, 0], [1, 1], [0, 1]], want);
      }
    }
    // arcades in this piece: the gallery along them, and at each end where the bore goes on a face from the
    // tube's section to the gallery's (seen from both sides: the bore's mouth over the lower gallery roof)
    for (const a of arcades) {
      const g0 = Math.max(a.i, i0); const g1 = Math.min(a.j, i1);
      if (g1 <= g0) continue;
      gallerySection(T, t, t.line.slice(g0, g1 + 1), { up: -a.side, floor: true, foot: a.foot?.slice(g0 - a.i, g1 - a.i + 1) });
      for (const [i, sgn] of [[a.i, 1], [a.j, -1]]) {
        if (i < i0 || i > i1 || i === t.iS || i === t.iN) continue;
        const p = t.line[i];
        for (const [tubeLoop, gal] of capLoops) {
          const tl = tubeLoop(p);
          for (const dir of [sgn, -sgn]) {
            const want = () => [dir * p.tx, dir * p.ty, 0];
            for (let k = 0; k < tl.length; k++) {
              const k2 = (k + 1) % tl.length;
              const A = at(p, tl[k]); const B = at(p, tl[k2]); const C = at(p, gal[k]); const D = at(p, gal[k2]);
              T.tri(A, B, C, [[0, 0], [1, 0], [0, 1]], want);
              T.tri(B, D, C, [[1, 0], [1, 1], [0, 1]], want);
            }
          }
        }
      }
    }
    pieces.push({ pos: T.pos, uv: T.uv, from: t.line[i0].s, to: t.line[i1].s });
    i0 = i1;
  }
  return pieces;
}

/**
 * One portal ('S' at the line's start side, 'N' at its end): a deep headwall
 * across the opening (the lining's outer section cut out) and a wingwall each
 * side of the cutting, its top following t.wings. { pos, uv } in world space.
 */
export function buildPortalGeometry(t, end) {
  const i = end === 'S' ? t.iS : t.iN;
  const headTop = t.headTops ? t.headTops[end === 'S' ? 0 : 1] : t.headTop;
  const p = t.line[i];
  const tin = end === 'S' ? [p.tx, p.ty] : [-p.tx, -p.ty];   // into the tunnel
  const Lv = [-tin[1], tin[0]];                              // left of "into": a proper rotation
  // widths left / right of "into" (a ramp joining widens one side)
  const wl = end === 'S' ? p.wl ?? t.W : p.wr ?? t.W;
  const wr = end === 'S' ? p.wr ?? t.W : p.wl ?? t.W;
  // (a bore whose first metres in are a gallery stretch: the gallery's rectangle, as high as its flat roof. The arch
  // cut for the bore stood over the gallery's roof with the sky through it, at the D 902's portal by Lac du Chevril)
  const galleryMouth = !t.flat && t.kind !== 'gallery' && !!arcadeAt(t, p.s + (end === 'S' ? 1 : -1));
  const outer = galleryMouth
    ? ring((wl + wr) / 2 + LINING_M, -LINING_M, GAL_H, 0, 16, true)
    : ring((wl + wr) / 2 + LINING_M, -LINING_M, t.wall, t.arch + LINING_M, 16, !!t.flat);
  const c = (wl - wr) / 2;
  // (left of "into" is the line's left at its start, its right at its end)
  const sideL = end === 'S' ? -1 : 1;
  const hl = headHalfAt(t, i, sideL) + wl - t.W; const hr = headHalfAt(t, i, -sideL) + wr - t.W;
  const shape = new THREE.Shape();
  shape.moveTo(-hr, HEAD_BOTTOM_M);
  shape.lineTo(hl, HEAD_BOTTOM_M);
  shape.lineTo(hl, headTop);
  shape.lineTo(-hr, headTop);
  shape.closePath();
  // The opening's sill (the frame under the road, level at the face's
  // height) kept under the road for the frame's whole depth into the
  // tunnel: where the road falls away going in (a low box on a grade, its
  // frame metres deep) the sill stood up to 0.35 m out of the floor, a step
  // across the lane inside the portal
  let sill = 0;
  for (let k = i, into = end === 'S' ? 1 : -1; k >= 0 && k < t.line.length && Math.abs(t.line[k].s - p.s) <= t.headDepth + STEP_M; k += into) sill = Math.min(sill, t.line[k].z - p.z);
  sill = Math.max(sill - 0.05, HEAD_BOTTOM_M + 0.2);
  const hole = new THREE.Path();
  outer.forEach(([u, v], k) => (k ? hole.lineTo(u + c, Math.max(v, sill)) : hole.moveTo(u + c, Math.max(v, sill))));
  hole.closePath();
  shape.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(shape, { depth: t.headDepth, bevelEnabled: false });
  const P = g.getAttribute('position');
  const pos = [];
  const uv = [];
  for (let k = 0; k < P.count; k++) {
    const u = P.getX(k); const v = P.getY(k); const w = P.getZ(k);
    pos.push(p.x + u * Lv[0] + w * tin[0], p.y + u * Lv[1] + w * tin[1], p.z + v);
    uv.push(u / 4, v / 4);
  }
  g.dispose();
  const T = makeTris();
  const step = end === 'S' ? -1 : 1;   // line index step away from the portal
  for (const side of t.portalKind[end === 'S' ? 0 : 1] === 'cut' ? [-1, 1] : []) {
    const run = [i - step];
    for (let k = i; t.wings[side].has(k) || k === i; k += step) {
      if (k < 0 || k >= t.line.length) break;
      run.push(k);
    }
    if (run.length < 2) continue;
    const top = (k) => t.wings[side].get(k) ?? t.wings[side].get(i - step) ?? headTop;
    const corner = (k, d, v) => { const q = t.line[k]; const [x, y] = lateral(q, side * (d + extraAt(t, q, side))); return [x, y, q.z + v]; };
    const sec = (k) => { const d = wingDAt(t, k, side); const wt = wingTAt(t, k, side); return [corner(k, d, WING_BOTTOM_M), corner(k, d, top(k)), corner(k, d + wt, top(k)), corner(k, d + wt, WING_BOTTOM_M)]; };
    const centre = (k) => { const q = t.line[k]; const [x, y] = lateral(q, side * (wingDAt(t, k, side) + extraAt(t, q, side) + wingTAt(t, k, side) / 2)); return [x, y, q.z + top(k) / 2]; };
    // (the texture laid along the wall and up it by each corner's own
    // height: mapped as a rectangle per panel, a wall whose top slopes had
    // its concrete's stains sheared into a saw-tooth from panel to panel)
    let u0 = 0;
    for (let r = 0; r + 1 < run.length; r++) {
      const A = sec(run[r]); const B = sec(run[r + 1]); const o = centre(run[r]);
      const want = (c) => [c[0] - o[0], c[1] - o[1], c[2] - o[2]];
      const u1 = u0 + fastHypot(B[0][0] - A[0][0], B[0][1] - A[0][1]) / 4;
      for (let f = 0; f < 3; f++) {   // inner face, top, outer face
        const a = A[f]; const b = A[f + 1]; const c = B[f]; const d = B[f + 1];
        const up = (lo, hi) => fastHypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 4;
        const va = f === 2 ? up(A[3], a) : 0; const vb = f === 2 ? 0 : up(a, b);
        const vc = f === 2 ? up(B[3], c) : 0; const vd = f === 2 ? 0 : up(c, d);
        T.tri(a, b, c, [[u0, va], [u0, vb], [u1, vc]], want);
        T.tri(b, d, c, [[u0, vb], [u1, vd], [u1, vc]], want);
      }
      u0 = u1;
    }
    const Z = sec(run[run.length - 1]);
    const q = t.line[run[run.length - 1]];
    const out = [step * q.tx, step * q.ty, 0];
    T.tri(Z[0], Z[1], Z[2], [[0, 0], [0, 1], [1, 1]], () => out);
    T.tri(Z[0], Z[2], Z[3], [[0, 0], [1, 1], [1, 0]], () => out);
  }
  // the terrain as surveyed: an apron slab at road level out in front of the
  // face, over the squares opened there (the ground standing up into the mouth)
  // (its own object, apart from the portal's walls: the road decal clips onto
  // it as onto a deck, and a portal takes no decals; small pieces and a skirt,
  // as a dam's crest top: a flat slab with a box of no height took none)
  // (a portal in a cutting on graded ground too, a short one: the squares
  // opened in the mouth are whole grid squares, and one whose middle is just
  // inside the face reaches out in front of it, past where the floor starts.
  // Measured in game on the D 902: a crack 0.1 to 0.2 m wide and 2 m long
  // across one wheel track at the face, 6 m deep. The slab covers that reach.)
  let apron = null;
  const cutPortal = t.portalKind?.[end === 'S' ? 0 : 1] === 'cut';
  if (t.raw || cutPortal) {
    const L = t.raw ? Math.max(RAW_APRON_M, RAW_APRON_SQUARES * t.squareSize) : CUT_APRON_SQUARES * t.squareSize + CUT_APRON_M;
    // (the slab on the road's own grade out from the face, not level at the
    // face's height: its outer edge stood over a road falling away from it)
    const q = t.line[clamp(i + step * Math.max(1, Math.round(L / STEP_M)), 0, t.line.length - 1)];
    const grade = q !== p ? clamp((q.z - p.z) / Math.max(1e-6, Math.abs(q.s - p.s)), -MAX_GRADE, MAX_GRADE) : 0;
    const at = (u, w, dz = 0) => [p.x + u * Lv[0] - w * tin[0], p.y + u * Lv[1] - w * tin[1], p.z + grade * w + dz];
    const A = makeTris();
    const up = () => [0, 0, 1];
    const nu = Math.max(1, Math.ceil((hl + hr) / 3)); const nw = Math.max(1, Math.ceil(L / 3));
    for (let i = 0; i < nu; i++) {
      for (let k = 0; k < nw; k++) {
        const u0 = -hr + ((hl + hr) * i) / nu; const u1 = -hr + ((hl + hr) * (i + 1)) / nu;
        const w0 = (L * k) / nw; const w1 = (L * (k + 1)) / nw;
        const a = at(u0, w0); const b = at(u1, w0); const cc = at(u1, w1); const d = at(u0, w1);
        A.tri(a, b, cc, [[u0 / 4, w0 / 4], [u1 / 4, w0 / 4], [u1 / 4, w1 / 4]], up);
        A.tri(a, cc, d, [[u0 / 4, w0 / 4], [u1 / 4, w1 / 4], [u0 / 4, w1 / 4]], up);
      }
    }
    // the skirt along its outer edge
    const s0 = at(-hr, L); const s1 = at(hl, L); const s2 = at(hl, L, -1); const s3 = at(-hr, L, -1);
    const out = () => [-tin[0], -tin[1], 0];
    A.tri(s0, s1, s2, [[0, 0], [1, 0], [1, 1]], out);
    A.tri(s0, s2, s3, [[0, 0], [1, 1], [0, 1]], out);
    apron = { pos: A.pos, uv: A.uv };
  }
  return { pos: pos.concat(T.pos), uv: uv.concat(T.uv), apron };
}

/**
 * The gallery windows' structure, one { pos, uv } for all of them (null
 * without any): per window a parapet across the opening, a passage (floor,
 * walls, roof slabs) out to the face, and the face plate round the opening.
 */
export function buildWindowGeometry(t) {
  if (!t.windows?.length) return null;
  const T = makeTris();
  for (const w of t.windows) {
    const D = windowDims(t, w);
    const P = (a, r, v) => [w.x + a * w.tx + w.side * r * w.ty, w.y + a * w.ty - w.side * r * w.tx, w.z + w.grade * a + v];
    const quad = (A, B, C, Dd, uvs, want) => { T.tri(A, B, C, [uvs[0], uvs[1], uvs[2]], want); T.tri(A, C, Dd, [uvs[0], uvs[2], uvs[3]], want); };
    // a box in the window's frame, its faces outward
    const box = (a0, a1, r0, r1, v0, v1) => {
      const o = P((a0 + a1) / 2, (r0 + r1) / 2, (v0 + v1) / 2);
      const want = (c) => [c[0] - o[0], c[1] - o[1], c[2] - o[2]];
      const ua = (a1 - a0) / 4; const ur = (r1 - r0) / 4; const uv = (v1 - v0) / 4;
      const f = (A, B, C, Dd, du, dv) => quad(A, B, C, Dd, [[0, 0], [du, 0], [du, dv], [0, dv]], want);
      f(P(a0, r0, v0), P(a1, r0, v0), P(a1, r1, v0), P(a0, r1, v0), ua, ur);
      f(P(a0, r0, v1), P(a1, r0, v1), P(a1, r1, v1), P(a0, r1, v1), ua, ur);
      f(P(a0, r0, v0), P(a1, r0, v0), P(a1, r0, v1), P(a0, r0, v1), ua, uv);
      f(P(a0, r1, v0), P(a1, r1, v0), P(a1, r1, v1), P(a0, r1, v1), ua, uv);
      f(P(a0, r0, v0), P(a0, r1, v0), P(a0, r1, v1), P(a0, r0, v1), ur, uv);
      f(P(a1, r0, v0), P(a1, r1, v0), P(a1, r1, v1), P(a1, r0, v1), ur, uv);
    };
    const h = w.halfLen;
    // the opening's outline [a, v], grown by `inset` (the lining's outer
    // skin): floor, the far jamb, an arch over a gallery or the flat head of
    // a window, the near jamb
    const outline = (inset) => {
      const pts = [[-h - inset, w.floor - inset], [h + inset, w.floor - inset]];
      if (w.rise > 0) {
        const K = 10;
        for (let k = 0; k <= K; k++) {
          const th = (Math.PI * k) / K;
          pts.push([(h + inset) * Math.cos(th), w.spring + (w.rise + inset) * Math.sin(th)]);
        }
      } else {
        pts.push([h + inset, w.spring + inset], [-h - inset, w.spring + inset]);
      }
      return pts;
    };
    // the passage: its section swept from the tube's wall to the plate
    // (floor, walls, roof; the inner skin faces in, the outer out)
    for (const [inset, inward] of [[0, true], [LINING_M, false]]) {
      const loop = outline(inset);
      const centre = (r) => P(0, r, (w.floor + D.top) / 2);
      for (let k = 0; k < loop.length; k++) {
        const k2 = (k + 1) % loop.length;
        const [a0, v0] = loop[k]; const [a1, v1] = loop[k2];
        const want = (c) => { const o = centre((D.rP + t.W) / 2); const d = [c[0] - o[0], c[1] - o[1], c[2] - o[2]]; return inward ? d.map((v) => -v) : d; };
        const L = fastHypot(a1 - a0, v1 - v0) / 4;
        quad(P(a0, t.W, v0), P(a1, t.W, v1), P(a1, D.rP, v1), P(a0, D.rP, v0), [[0, 0], [L, 0], [L, (D.rP - t.W) / 4], [0, (D.rP - t.W) / 4]], want);
      }
    }
    if (w.kind === 'gallery') {
      box(-h, h, t.W, t.W + LINING_M, w.floor - LINING_M, WINDOW_CURB_M);       // the step up from the road
      box(-h, h, D.rF - 0.5, D.rF, w.floor, w.sill);                            // the low wall at the face
    }
    // the face plate round the opening: the outline cut out of a slab
    const shape = new THREE.Shape();
    shape.moveTo(-D.plateHalf, D.plateBottom); shape.lineTo(D.plateHalf, D.plateBottom);
    shape.lineTo(D.plateHalf, D.plateTop); shape.lineTo(-D.plateHalf, D.plateTop); shape.closePath();
    const hole = new THREE.Path();
    outline(0).forEach(([a, v], k) => (k ? hole.lineTo(a, v) : hole.moveTo(a, v)));
    hole.closePath();
    shape.holes.push(hole);
    const g = new THREE.ExtrudeGeometry(shape, { depth: D.rF - D.rP, bevelEnabled: false, curveSegments: 1 }).toNonIndexed();
    const Pg = g.getAttribute('position');
    const sub = (m, n) => [m[0] - n[0], m[1] - n[1], m[2] - n[2]];
    const cross = (m, n) => [m[1] * n[2] - m[2] * n[1], m[2] * n[0] - m[0] * n[2], m[0] * n[1] - m[1] * n[0]];
    for (let k = 0; k < Pg.count; k += 3) {
      const loc = [0, 1, 2].map((j) => [Pg.getX(k + j), Pg.getY(k + j), Pg.getZ(k + j)]);
      // the extrusion's own facing, carried into the window's frame
      const nl = cross(sub(loc[1], loc[0]), sub(loc[2], loc[0]));
      const wv = P(nl[0], nl[2], nl[1]); const w0 = P(0, 0, 0);
      const want = () => sub(wv, w0);
      const world = loc.map(([a, v, d]) => P(a, D.rP + d, v));
      T.tri(world[0], world[1], world[2], loc.map(([a, v, d]) => [(a + d) / 4, v / 4]), want);
    }
    g.dispose();
  }
  return { pos: T.pos, uv: T.uv };
}

// ── Scene objects ───────────────────────────────────────────────────────────

// Torque matrices are written column by column (local X, Y, Z); a yaw puts
// local Y at (-sin yaw, cos yaw), as rotationMatrixFromYaw.
const yawTo = (dx, dy) => Math.atan2(-dx, dy);
const rot = (yaw) => { const c = r3(Math.cos(yaw)); const s = r3(Math.sin(yaw)); return [c, s, 0, -s, c, 0, 0, 0, 1]; };
const DOWN = [1, 0, 0, 0, 0, -1, 0, 1, 0];   // local Y down (wcusa tunnel lights)

const TUNNEL_LIGHT = {
  class: 'SpotLight',
  color: [0.996, 0.792, 0.639, 1],
  intensity: 45000,
  intensityUnit: 'cd',
  dayIntensity: '45000',
  nightIntensity: '8000',   // (1500 left the tube nearly black at night)
  innerAngle: 25,
  outerAngle: 170,
  range: 15,
  castShadows: false,
  flareScale: 0,
};

/** Ceiling light stations: every LIGHT_SPACING_M, denser near the portals. */
export function lightStations(t, spacing = LIGHT_SPACING_M) {
  const out = [];
  let next = t.line[t.iS].s + 3;
  for (let i = t.iS; i <= t.iN; i++) {
    const p = t.line[i];
    if (p.s < next) continue;
    const sS = t.portals[0] ? t.line[t.iS].s : -Infinity;
    const sN = t.portals[1] ? t.line[t.iN].s : Infinity;
    const into = Math.min(p.s - sS, sN - p.s);
    next = p.s + (into < THRESHOLD_M ? Math.min(spacing, LIGHT_THRESHOLD_SPACING_M) : spacing);
    out.push(i);
  }
  return out;
}

/**
 * Lights, fixtures, Zones / Portals and the ambience for one tunnel, as level
 * objects under `group` (SimGroup name); `id()` makes persistentIds.
 */
export function buildTunnelObjects(t, group, id, { lightSpacing = LIGHT_SPACING_M } = {}) {
  // a gallery is open to the daylight on its valley side: no lights, no zones
  if (t.kind === 'gallery') return { lights: [], zones: [], lightCount: 0, zoneCount: 0, portalCount: 0 };
  const lights = [];
  // (none in an arcade: a gallery open to the daylight)
  lightStations(t, lightSpacing).filter((i) => !(t.arcades || []).some((a) => i >= a.i && i <= a.j)).forEach((i, k) => {
    const q = t.line[i];
    // over the middle of the section (off the road's centre where widened)
    const [cx, cy] = lateral(q, ((q.wr ?? t.W) - (q.wl ?? t.W)) / 2);
    const p = { ...q, x: cx, y: cy };
    const z = p.z + t.crown - 0.05;
    const name = `${group}_light_${String(k + 1).padStart(3, '0')}`;
    lights.push(
      { ...TUNNEL_LIGHT, name, persistentId: id(), __parent: `${group}_lights`, position: [r3(p.x), r3(p.y), r3(z - 0.25)], rotationMatrix: DOWN },
      {
        class: 'TSStatic', name: `${name}_fixture`, persistentId: id(), __parent: `${group}_lights`,
        position: [r3(p.x), r3(p.y), r3(z)], rotationMatrix: rot(yawTo(p.tx, p.ty)),
        shapeName: TUNNEL_LIGHT_SHAPE, collisionType: 'None', decalType: 'None', useInstanceRenderData: true,
      },
    );
  });
  // Zones: chord boxes about ZONE_CHUNK_M long; a Portal at each opening and
  // every joint (Portal local Y along the tunnel, as wcusa's)
  const zones = [];
  const cuts = [t.iS];
  for (let i = t.iS; i <= t.iN; i++) if (t.line[i].s - t.line[cuts[cuts.length - 1]].s >= ZONE_CHUNK_M) cuts.push(i);
  if (cuts.length > 1 && t.line[t.iN].s - t.line[cuts[cuts.length - 1]].s < ZONE_CHUNK_M / 3) cuts.pop();
  if (cuts[cuts.length - 1] !== t.iN) cuts.push(t.iN);
  // (a cut at each end of an arcade, and no dark zone over one: it is open to the daylight)
  for (const ar of t.arcades || []) for (const ci of [ar.i, ar.j]) if (ci > t.iS && ci < t.iN && !cuts.includes(ci)) cuts.push(ci);
  cuts.sort((a, b) => a - b);
  const inArc = (c0, c1) => (t.arcades || []).some((ar) => c0 >= ar.i && c1 <= ar.j);
  const height = t.crown + LINING_M;
  for (let c = 0; c + 1 < cuts.length; c++) {
    if (inArc(cuts[c], cuts[c + 1])) continue;
    const a = t.line[cuts[c]];
    const b = t.line[cuts[c + 1]];
    const dx = b.x - a.x; const dy = b.y - a.y; const Lc = fastHypot(dx, dy) || 1;
    // the chord misses the bend's outside by its sagitta
    let sag = 0;
    let wide = t.W;
    for (let i = cuts[c]; i <= cuts[c + 1]; i++) {
      const q = t.line[i];
      sag = Math.max(sag, Math.abs((q.x - a.x) * (dy / Lc) - (q.y - a.y) * (dx / Lc)));
      wide = Math.max(wide, q.wl ?? t.W, q.wr ?? t.W);
    }
    const box = {
      position: [r3((a.x + b.x) / 2), r3((a.y + b.y) / 2), r3((a.z + b.z) / 2 + height / 2)],
      rotationMatrix: rot(yawTo(dx / Lc, dy / Lc)),
      scale: [r3(2 * wide + 3 + 2 * sag), r3(Lc + 1), r3(height + Math.abs(b.z - a.z) + 1.5)],
    };
    zones.push(
      { class: 'Zone', name: `${group}_zone_${c + 1}`, persistentId: id(), __parent: `${group}_zones`, ...box, ambientLightColor: [0, 0, 0, 1], skyLightFactor: 0.05, useAmbientLightColor: true },
      { class: 'SFXSpace', name: `${group}_audio_${c + 1}`, persistentId: id(), __parent: `${group}_zones`, ...box, soundAmbience: TUNNEL_AMBIENCE },
    );
  }
  cuts.forEach((ci, c) => {
    const p = t.line[ci];
    zones.push({
      class: 'Portal', name: `${group}_portal_${c + 1}`, persistentId: id(), __parent: `${group}_zones`,
      position: [r3(p.x), r3(p.y), r3(p.z + height / 2)], rotationMatrix: rot(yawTo(p.tx, p.ty)),
      scale: [r3(2 * Math.max(t.W, p.wl ?? t.W, p.wr ?? t.W) + 2), 6, r3(height + 1)],
    });
  });
  // a Portal through each window too: the zones render the world outside
  // only through their portals (from inside, the canyon past a window was
  // culled, sky only). Across the passage from inside the tube to the face,
  // so it spans the zone's wall wherever the chord puts it on a bend.
  (t.windows || []).forEach((w, k) => {
    const D = windowDims(t, w);
    const nx = w.side * w.ty; const ny = -w.side * w.tx;
    const r0 = t.W - 1; const r1 = Math.max(D.rF, t.W + 6) + 0.5;
    const rc = (r0 + r1) / 2;
    zones.push({
      class: 'Portal', name: `${group}_window_portal_${k + 1}`, persistentId: id(), __parent: `${group}_zones`,
      position: [r3(w.x + nx * rc), r3(w.y + ny * rc), r3(w.z + (w.floor + D.top) / 2)], rotationMatrix: rot(yawTo(nx, ny)),
      scale: [r3(2 * w.halfLen + 1), r3(r1 - r0), r3(D.top - w.floor + 1)],
    });
  });
  return { lights, zones, lightCount: lights.length / 2, zoneCount: zones.filter((z) => z.class === 'Zone').length, portalCount: cuts.length + (t.windows || []).length };
}
