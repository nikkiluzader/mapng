import { makeRoadNodeKey } from './roadNetwork.js';
import { NON_DRIVEABLE_HIGHWAYS, racewayHalfWidth } from './roadWidth.js';
import { fastHypot } from './fastMath.js';
import { isTransition } from './placedRoads.js';
import { activeRailKind } from './railways.js';

/**
 * Round the corners of OSM roads into tangent arcs.
 *
 * OSM draws a curve as a polyline; mappers often put one vertex at a bend.
 * The BeamNG export lays its DecalRoad nodes every 2 m along that polyline,
 * which pins the engine's spline to the straight chords, so every bend
 * rendered as a visible corner. Real roads are tangent–arc–tangent: each
 * interior vertex here becomes a circular arc tangent to both segments, as
 * wide as its road class allows without passing more than MAX_CUT_M inside
 * the mapped vertex, shrunk to fit when the neighbouring segments are short (a densely mapped curve then becomes a
 * chain of arcs meeting at segment midpoints — smooth, and still within a
 * fraction of a metre of the mapped vertices).
 *
 * Where exactly two roads meet end to end (OSM splits ways mid-bend at every
 * tag change) the bend is rounded across both, and the shared node moves to
 * the middle of the arc so they still meet. Real junctions (three or more
 * ways, or a way passing through) and dead ends stay exactly where they are;
 * a road still bends smoothly through such a node, just without cutting
 * inside it.
 * A point feature (signal, stop sign, speed bump) on a rounded vertex moves
 * to the middle of its arc.
 *
 * Runs once on the OSM features at generation time, so the terrain leveler,
 * terrain textures, 3D preview and the export all follow the same curve.
 *
 * Railways and paths are rounded the same way (thecoachtoma and SPLATPLAYS, 2026-11-24: "smoother road and rail
 * curves without insane amount of manual work"; the user: on by default, a switch to keep the lines as drawn).
 * Each kind has its own largest radius and its own limit inside the mapped vertex (lineProfile); a switch shared by
 * two tracks, a level crossing or a path meeting a road is a node two lines use, so it stays put and the line bends
 * smoothly through it. A track laid in a street (a tram on a road way) follows its road's curve. Steps, corridors
 * and areas stay as drawn. Map data > "Keep map lines as drawn" (OSM_LINES_AS_DRAWN_KEY) skips all of it.
 * Waterway centrelines too (rivers, canals, streams, ditches); dams and weirs stay as drawn. Not power lines: each of
 * their points is a tower and the wire is straight between them. Walls and fences are laid along a rounded line by
 * the export itself (lineSmoothing.js).
 */

// Map data > Keep map lines as drawn: no rounding at all, roads included (read where Generate shapes the roads).
export const OSM_LINES_AS_DRAWN_KEY = 'mapng_osmLinesAsDrawn';
export const osmLinesAsDrawn = () => {
    try { return globalThis.localStorage?.getItem(OSM_LINES_AS_DRAWN_KEY) === 'true'; } catch { return false; }
};

// Largest curve radius (m) per highway class — generous design radii. Gentle vertices on sparsely mapped roads stand for long sweeping
// curves, so they get up to this; MAX_CUT_M keeps sharp corners tight.
const RADIUS_BY_HIGHWAY = {
    motorway: 800, trunk: 600, primary: 400, secondary: 300, tertiary: 200,
    motorway_link: 120, trunk_link: 120, primary_link: 100, secondary_link: 100, tertiary_link: 80,
    unclassified: 120, residential: 80, road: 80, living_street: 30, service: 30, track: 60,
    busway: 80, raceway: 120,
};
const DEFAULT_RADIUS_M = 80;
// An arc may pass at most this far inside its mapped vertex — under half a
// road's width, so the drawn road still covers where OSM put the bend.
const MAX_CUT_M = 3;
// Arcs may use at most this share of each neighbouring segment, so two
// rounded vertices never overlap and a long segment keeps its straight.
const MAX_SEGMENT_SHARE = 0.5;
const FIXED_SEGMENT_SHARE = 0.9;
// Turns gentler than this stay as they are.
const MIN_TURN_RAD = (1 * Math.PI) / 180;
// Hairpins past this are degenerate data, left to the export's spike filter.
const MAX_TURN_RAD = (170 * Math.PI) / 180;
// Arc sampling: at most this angle and this chord length per step.
const ARC_STEP_RAD = (5 * Math.PI) / 180;
const ARC_STEP_M = 1;
const NODE_POINT_TYPES = new Set(['street_furniture', 'traffic_calming']);

// Railways: largest radius (m) per kind (sidings, yards and spurs tighter), and at most RAIL_MAX_CUT_M inside a
// mapped vertex: under a track's half width plus its shoulder, so the track stays on its mapped bed and beside its
// platform. Main-line curves are mapped densely, so the big radius only rounds the kinks between the points.
const RADIUS_BY_RAIL = {
    rail: 500, light_rail: 200, subway: 300, tram: 40, narrow_gauge: 150, monorail: 150,
    funicular: 300, preserved: 300, miniature: 25,
};
const RAIL_SERVICE_RADIUS_M = 150;
const RAIL_MAX_CUT_M = 1;
// Paths: a walker's or rider's line; at most PATH_MAX_CUT_M inside a vertex (a footway is about 2 m wide).
const RADIUS_BY_PATH = { footway: 25, path: 30, cycleway: 50, bridleway: 30, pedestrian: 20 };
const PATH_MAX_CUT_M = 0.75;
// Waterway centrelines (rivers chained in beamngWater.js, banks lowered at Generate, waterBanks.js): largest radius and
// the limit inside a corner, per kind. A canal is dug straighter than a river meanders; a ditch is narrow.
const WATER_KINDS = {
    river: { radius: 150, maxCut: 2 }, canal: { radius: 300, maxCut: 1 }, tidal_channel: { radius: 100, maxCut: 1.5 },
    stream: { radius: 40, maxCut: 1 }, ditch: { radius: 20, maxCut: 0.5 }, drain: { radius: 20, maxCut: 0.5 },
};
const isWaterLine = (f) => f?.type === 'water' && !!f.tags?.waterway && f.tags.area !== 'yes' && Array.isArray(f.geometry) && f.geometry.length >= 2
    && !(f.geometry.length > 3 && makeRoadNodeKey(f.geometry[0]) === makeRoadNodeKey(f.geometry[f.geometry.length - 1]));

const lineOk = (f) => Array.isArray(f?.geometry) && f.geometry.length >= 2 && f.tags?.area !== 'yes';
// a track laid in a street (its road way carries it too): it follows the road's curve, not its own
const isStreetTrack = (f) => f?.type === 'railway' && !!f.tags?.highway;
/** How a line is rounded: { family, radius, maxCut }, or null when it stays as drawn. */
export function lineProfile(f) {
    if (!lineOk(f)) return null;
    if (f.type === 'road') {
        const hw = f.tags?.highway;
        if (!hw) return null;
        if (!NON_DRIVEABLE_HIGHWAYS.has(hw)) return { family: 'road', radius: RADIUS_BY_HIGHWAY[hw] ?? DEFAULT_RADIUS_M, maxCut: MAX_CUT_M };
        const r = RADIUS_BY_PATH[hw];
        return r ? { family: 'path', radius: r, maxCut: PATH_MAX_CUT_M } : null;
    }
    if (isWaterLine(f)) {
        const w = WATER_KINDS[String(f.tags.waterway).toLowerCase()];
        return w ? { family: 'water', radius: w.radius, maxCut: w.maxCut } : null;
    }
    if (f.type === 'railway' && !isStreetTrack(f)) {
        const kind = activeRailKind(f.tags || {});
        if (!kind) return null;
        const service = kind === 'rail' && !!f.tags?.service;
        return { family: 'rail', radius: service ? RAIL_SERVICE_RADIUS_M : (RADIUS_BY_RAIL[kind] ?? 300), maxCut: RAIL_MAX_CUT_M };
    }
    return null;
}
// the lines whose nodes count as shared (a junction, a switch, a crossing): roads, paths and railways alike
const countsForNodes = (f) => (f?.type === 'road' || (f?.type === 'railway' && !isStreetTrack(f)) || isWaterLine(f)) && Array.isArray(f.geometry);

/**
 * Tangent arc replacing the corner a → b → c, as lat/lng points from the
 * point on ab to the point on bc, or null when the corner is too gentle,
 * degenerate, or a hairpin (left to the export's spike filter).
 */
function filletArc(a, b, c, radius, shareIn, shareOut, pinned = false, maxCut = MAX_CUT_M) {
    const mx = 111320 * Math.cos((b.lat * Math.PI) / 180);
    const my = 111320;
    const ax = (a.lng - b.lng) * mx;
    const ay = (a.lat - b.lat) * my;
    const cx0 = (c.lng - b.lng) * mx;
    const cy0 = (c.lat - b.lat) * my;
    const lenIn = fastHypot(ax, ay);
    const lenOut = fastHypot(cx0, cy0);
    if (lenIn < 1e-6 || lenOut < 1e-6) return null;
    const ux = -ax / lenIn;
    const uy = -ay / lenIn;
    const vx = cx0 / lenOut;
    const vy = cy0 / lenOut;
    const turn = Math.acos(Math.max(-1, Math.min(1, ux * vx + uy * vy)));
    if (turn < MIN_TURN_RAD || turn > MAX_TURN_RAD) return null;

    const half = Math.tan(turn / 2);
    // Distance from vertex to arc middle is r·(1/cos(turn/2) − 1).
    const cutLimited = maxCut / (1 / Math.cos(turn / 2) - 1);
    const tangent = Math.min(Math.min(radius, cutLimited) * half, shareIn * lenIn, shareOut * lenOut);
    if (pinned) return throughCurve(b, ux, uy, vx, vy, tangent, turn, mx, my);
    const r = tangent / half;
    const sx = -ux * tangent;
    const sy = -uy * tangent;
    // Centre on the inside of the turn, r from the arc's start.
    const side = Math.sign(ux * vy - uy * vx) || 1;
    const ox = sx - uy * r * side;
    const oy = sy + ux * r * side;
    const a0 = Math.atan2(sy - oy, sx - ox);
    const steps = Math.max(2, Math.ceil(Math.max(turn / ARC_STEP_RAD, (r * turn) / ARC_STEP_M)));
    const arc = [];
    for (let k = 0; k <= steps; k++) {
        let x;
        let y;
        if (k === 0) { x = sx; y = sy; } else if (k === steps) { x = vx * tangent; y = vy * tangent; } else {
            const ang = a0 + side * turn * (k / steps);
            x = ox + r * Math.cos(ang);
            y = oy + r * Math.sin(ang);
        }
        arc.push({ lat: b.lat + y / my, lng: b.lng + x / mx });
    }
    return arc;
}

/**
 * Smooth curve through a vertex another way is attached to (a driveway, a
 * footpath crossing): two cubic Hermite pieces from the tangent points to b,
 * leaving b along the bisector, so the shared node stays put and the road
 * still bends without a corner.
 */
function throughCurve(b, ux, uy, vx, vy, tangent, turn, mx, my) {
    let wx = ux + vx;
    let wy = uy + vy;
    const wl = fastHypot(wx, wy) || 1;
    wx /= wl;
    wy /= wl;
    const steps = Math.max(2, Math.ceil(Math.max(turn / 2 / ARC_STEP_RAD, tangent / ARC_STEP_M)));
    const hermite = (p0x, p0y, m0x, m0y, p1x, p1y, m1x, m1y, s) => {
        const s2 = s * s;
        const s3 = s2 * s;
        const h00 = 2 * s3 - 3 * s2 + 1;
        const h10 = s3 - 2 * s2 + s;
        const h01 = -2 * s3 + 3 * s2;
        const h11 = s3 - s2;
        return [h00 * p0x + h10 * m0x + h01 * p1x + h11 * m1x, h00 * p0y + h10 * m0y + h01 * p1y + h11 * m1y];
    };
    const pts = [];
    for (let k = 0; k <= steps; k++) {
        pts.push(hermite(-ux * tangent, -uy * tangent, ux * tangent, uy * tangent, 0, 0, wx * tangent, wy * tangent, k / steps));
    }
    for (let k = 1; k <= steps; k++) {
        pts.push(hermite(0, 0, wx * tangent, wy * tangent, vx * tangent, vy * tangent, vx * tangent, vy * tangent, k / steps));
    }
    return pts.map(([x, y], k) => (k === steps ? b : { lat: b.lat + y / my, lng: b.lng + x / mx }));
}

/**
 * @param {Array} osmFeatures
 * @returns {{ features: Array, stats: { roads, roundedVertices, roundedJoins, streetTracks, byFamily } }}
 */
export function roundRoadCorners(osmFeatures) {
    const fam0 = () => ({ lines: 0, vertices: 0, kept: 0 });
    const stats = { roads: 0, roundedVertices: 0, roundedJoins: 0, streetTracks: 0, byFamily: { road: fam0(), rail: fam0(), path: fam0(), water: fam0() } };
    if (!Array.isArray(osmFeatures) || osmFeatures.length === 0) return { features: osmFeatures, stats };

    const nodeUse = new Map();
    const endUse = new Map();
    osmFeatures.forEach((f, fi) => {
        if (!countsForNodes(f)) return;
        const g = f.geometry;
        g.forEach((p, i) => {
            const k = makeRoadNodeKey(p);
            nodeUse.set(k, (nodeUse.get(k) || 0) + 1);
            if (i === 0 || i === g.length - 1) {
                if (!endUse.has(k)) endUse.set(k, []);
                endUse.get(k).push({ fi, atStart: i === 0 });
            }
        });
    });
    const profiles = osmFeatures.map((f) => lineProfile(f));

    // Pass-through joins: two different roundable ways ending at a node nothing
    // else touches.
    const joinOf = new Map();
    for (const [k, ends] of endUse) {
        if (ends.length !== 2 || nodeUse.get(k) !== 2 || ends[0].fi === ends[1].fi) continue;
        const p0 = profiles[ends[0].fi]; const p1 = profiles[ends[1].fi];
        if (!p0 || !p1 || p0.family !== p1.family) continue;
        // (not into a placement=transition way: its line runs across the lanes only to link two ways, the bend at its end
        // is no bend of the road (services/placedRoads.js). Rounded, the ways either side curved a metre toward it and
        // the road drawn straight through had an S in it (roads test level scene G, seen in game 2026-11-29))
        if (isTransition(osmFeatures[ends[0].fi]?.tags) || isTransition(osmFeatures[ends[1].fi]?.tags)) continue;
        joinOf.set(k, ends);
    }
    // Carried nodes: one line passes through, the others only end there (a siding leaving the main line at a switch, a
    // path joining another path or a street). The line passing through is rounded as at any vertex and the node moves
    // to its curve; the lines ending there follow it, where the move is within their own limits too (3 m road, 1 m rail, 0.75 m path).
    // Pinned instead, a curve through the node had to swing out and back, all its turning within a metre or so of the
    // node (17 deg steps over 0.3 m at Kaunas station). Two lines passing through (a level crossing, two paths crossing)
    // and anything on a bridge or in a tunnel stay pinned: those ends are where structures meet.
    const structural = (f) => !!(f?.tags?.bridge && f.tags.bridge !== 'no') || !!(f?.tags?.tunnel && f.tags.tunnel !== 'no');
    const carried = new Set();
    {
        const through = new Map();   // key -> [fi] for interior occurrences
        osmFeatures.forEach((f, fi) => {
            if (!countsForNodes(f)) return;
            const g = f.geometry;
            for (let i = 1; i < g.length - 1; i++) { const k = makeRoadNodeKey(g[i]); if (!through.has(k)) through.set(k, []); through.get(k).push(fi); }
        });
        for (const [k, list] of through) {
            if (list.length !== 1 || !profiles[list[0]] || structural(osmFeatures[list[0]])) continue;
            const ends = endUse.get(k) || [];
            if (!ends.length || nodeUse.get(k) !== 1 + ends.length) continue;
            if (ends.some((e) => e.fi === list[0] || structural(osmFeatures[e.fi]))) continue;
            // (the node moves as far as the through line's limit: only where every line ending there allows that much,
            // so a footpath meeting a street's bend is not dragged 3 m; it stays pinned)
            const lim = profiles[list[0]].maxCut;
            if (ends.some((e) => !profiles[e.fi] || profiles[e.fi].maxCut < lim)) continue;
            // (not roads: a side street meeting a main road's bend moved its junction up to 3 m, and the sidewalks,
            // junction shapes and grading built round it changed in 87 of 135 sweep cells (28 more floating sidewalk
            // spots, 112 more creases). Roads keep the pinned curve through such a node, as before 2026-11-24)
            if (profiles[list[0]].family === 'road' || ends.some((e) => profiles[e.fi].family === 'road')) continue;
            carried.add(k);
        }
    }
    stats.carriedNodes = 0;
    // A vertex keeps its position when it is a junction, a dead end or
    // anything shared.
    const isFixed = (p, isEnd) => {
        const k = makeRoadNodeKey(p);
        if (joinOf.has(k)) return false;
        if (!isEnd && carried.has(k)) return false;
        return isEnd || (nodeUse.get(k) || 0) > 1;
    };
    // A segment is split between its two ends when both get a curve; an end
    // that stays as it is (dead end, junction, straight-through vertex) leaves
    // most of it to the other.
    const turnAt = (a, b, c) => {
        const mx = Math.cos((b.lat * Math.PI) / 180);
        const ux = (b.lng - a.lng) * mx; const uy = b.lat - a.lat;
        const vx = (c.lng - b.lng) * mx; const vy = c.lat - b.lat;
        const l = fastHypot(ux, uy) * fastHypot(vx, vy);
        return l > 0 ? Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / l))) : 0;
    };
    const curves = (g, j) => {
        if (j === 0 || j === g.length - 1) return joinOf.has(makeRoadNodeKey(g[j]));
        const t = turnAt(g[j - 1], g[j], g[j + 1]);
        return t >= MIN_TURN_RAD && t <= MAX_TURN_RAD;
    };
    const shareFor = (g, j) => (curves(g, j) ? MAX_SEGMENT_SHARE : FIXED_SEGMENT_SHARE);

    // Arc halves per join: the way ending there gets the half on its side.
    const joinHalves = new Map(); // `${fi}:${atStart}` -> points ordered away from the way's interior
    const movedNodes = new Map();
    for (const [k, [e1, e2]] of joinOf) {
        const g1 = osmFeatures[e1.fi].geometry;
        const g2 = osmFeatures[e2.fi].geometry;
        const j1 = e1.atStart ? 1 : g1.length - 2;
        const j2 = e2.atStart ? 1 : g2.length - 2;
        const node = e1.atStart ? g1[0] : g1[g1.length - 1];
        const pa = profiles[e1.fi]; const pb = profiles[e2.fi];
        const arc = filletArc(g1[j1], node, g2[j2], Math.min(pa.radius, pb.radius), shareFor(g1, j1), shareFor(g2, j2), false, Math.min(pa.maxCut, pb.maxCut));
        if (!arc) continue;
        const m = arc.length >> 1;
        joinHalves.set(`${e1.fi}:${e1.atStart}`, arc.slice(0, m + 1));
        joinHalves.set(`${e2.fi}:${e2.atStart}`, arc.slice(m).reverse());
        movedNodes.set(k, arc[m]);
        stats.roundedJoins++;
    }

    const out = osmFeatures.map((f, fi) => {
        const prof = profiles[fi];
        if (!prof) return f;
        const fam = stats.byFamily[prof.family];
        fam.lines++;
        if (prof.family === 'road') stats.roads++;
        const g = f.geometry;
        const { radius, maxCut } = prof;
        const geometry = [];
        let changed = false;
        // Neighbouring arcs meet at segment midpoints; keep that point once.
        const push = (...pts) => {
            for (const p of pts) {
                const last = geometry[geometry.length - 1];
                if (last && Math.abs(last.lat - p.lat) < 1e-7 && Math.abs(last.lng - p.lng) < 1e-7) continue;
                geometry.push(p);
            }
        };

        const startHalf = joinHalves.get(`${fi}:true`);
        if (startHalf) { push(...[...startHalf].reverse()); changed = true; } else push(g[0]);
        for (let i = 1; i < g.length - 1; i++) {
            const pinned = isFixed(g[i], false);
            const arc = filletArc(g[i - 1], g[i], g[i + 1], radius, shareFor(g, i - 1), shareFor(g, i + 1), pinned, maxCut);
            if (!arc) { push(g[i]); continue; }
            push(...arc);
            if (!pinned) movedNodes.set(makeRoadNodeKey(g[i]), arc[arc.length >> 1]);
            else fam.kept++;
            fam.vertices++;
            if (prof.family === 'road') stats.roundedVertices++;
            changed = true;
        }
        const endHalf = joinHalves.get(`${fi}:false`);
        if (endHalf) { push(...endHalf); changed = true; } else push(g[g.length - 1]);
        return changed ? { ...f, geometry } : f;
    });

    // the lines ending at a carried node follow it to the curve of the line passing through
    if (carried.size) {
        for (let i = 0; i < out.length; i++) {
            const f = out[i];
            if (!countsForNodes(f) || f.geometry.length < 2) continue;
            const g = f.geometry; const last = g.length - 1;
            const k0 = makeRoadNodeKey(osmFeatures[i].geometry[0]); const k1 = makeRoadNodeKey(osmFeatures[i].geometry[osmFeatures[i].geometry.length - 1]);
            const m0 = carried.has(k0) ? movedNodes.get(k0) : null; const m1 = carried.has(k1) ? movedNodes.get(k1) : null;
            if (!m0 && !m1) continue;
            const geometry = g.slice();
            if (m0) geometry[0] = { ...g[0], ...m0 };
            if (m1) geometry[last] = { ...g[last], ...m1 };
            out[i] = { ...f, geometry };
            stats.carriedNodes += (m0 ? 1 : 0) + (m1 ? 1 : 0);
        }
    }

    // a track laid in a street: its road's rounded line (osm.js names it after the road way, `<id>_rail`)
    const roadGeometry = new Map();
    out.forEach((f, i) => { if (f !== osmFeatures[i] && f.type === 'road') roadGeometry.set(String(f.id), f.geometry); });
    if (roadGeometry.size) {
        for (let i = 0; i < out.length; i++) {
            const f = out[i];
            if (!isStreetTrack(f)) continue;
            const g = roadGeometry.get(String(f.id).replace('_rail', ''));
            if (g) { out[i] = { ...f, geometry: g }; stats.streetTracks++; }
        }
    }

    if (movedNodes.size > 0) {
        for (let i = 0; i < out.length; i++) {
            const f = out[i];
            if (!NODE_POINT_TYPES.has(f?.type) || f.geometry?.length !== 1) continue;
            const moved = movedNodes.get(makeRoadNodeKey(f.geometry[0]));
            if (moved) out[i] = { ...f, geometry: [{ ...f.geometry[0], ...moved }] };
        }
    }
    return { features: smoothRaceways(out), stats };
}

// Racing lines flow: a corner mapped in a few points, each rounded by itself,
// stayed arc - straight - arc (Lime Rock: a point every 12.5 m turning 12 deg,
// the sharpest 67). The ways of a lap chained through their ends, straightest
// on at a fork, and each chain's line smoothed along its length (a Gaussian of
// RACE_SIGMA_FACTOR half widths: a 12 m track's corner moves under a metre).
// Longest chains first; where a shorter one meets a moved point it follows.
const RACE_SIGMA_FACTOR = 1.2;
const RACE_STEP_M = 2;
const RACE_CHAIN_COS = Math.cos((40 * Math.PI) / 180);
function smoothRaceways(features) {
    const ways = [];
    features.forEach((f, index) => {
        if (f?.type === 'road' && f.tags?.highway === 'raceway' && f.tags.area !== 'yes' && Array.isArray(f.geometry) && f.geometry.length >= 2) ways.push({ f, index, g: f.geometry });
    });
    if (!ways.length) return features;
    const ref = ways[0].g[0];
    const mx = 111320 * Math.cos((ref.lat * Math.PI) / 180); const my = 111320;
    const toXY = (p) => [(p.lng - ref.lng) * mx, (p.lat - ref.lat) * my];
    const dirOut = (g, atEnd) => { const a = toXY(atEnd ? g[g.length - 2] : g[1]); const b = toXY(atEnd ? g[g.length - 1] : g[0]); const L = fastHypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
    // the ends at each node; pair the straightest through it
    const ends = new Map();
    ways.forEach((w, wi) => [false, true].forEach((atEnd) => {
        const k = makeRoadNodeKey(atEnd ? w.g[w.g.length - 1] : w.g[0]);
        if (!ends.has(k)) ends.set(k, []);
        ends.get(k).push({ wi, atEnd, d: dirOut(w.g, atEnd) });
    }));
    const link = new Map();   // "wi:atEnd" -> the end it carries on into
    const id = (e) => `${e.wi}:${e.atEnd ? 1 : 0}`;
    for (const list of ends.values()) {
        const pairs = [];
        for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
            if (list[a].wi === list[b].wi) continue;
            const c = -(list[a].d[0] * list[b].d[0] + list[a].d[1] * list[b].d[1]);
            if (c >= RACE_CHAIN_COS) pairs.push({ a: list[a], b: list[b], c });
        }
        pairs.sort((p, q) => q.c - p.c);
        for (const { a, b } of pairs) {
            if (link.has(id(a)) || link.has(id(b))) continue;
            link.set(id(a), b); link.set(id(b), a);
        }
    }
    // chains: [{ wi, rev }] from an end with no link (or round a closed lap)
    const seen = new Set(); const chains = [];
    const walk = (wi, rev) => {
        const chain = [];
        for (let w = wi, r = rev; !seen.has(w);) {
            seen.add(w); chain.push({ wi: w, rev: r });
            const next = link.get(`${w}:${r ? 0 : 1}`);   // leaving by its far end
            if (!next) break;
            w = next.wi; r = next.atEnd;                  // entering by that end
        }
        return chain;
    };
    ways.forEach((w, wi) => { if (seen.has(wi)) return; if (!link.has(`${wi}:0`)) chains.push(walk(wi, false)); else if (!link.has(`${wi}:1`)) chains.push(walk(wi, true)); });
    ways.forEach((w, wi) => { if (!seen.has(wi)) chains.push(walk(wi, false)); });   // closed laps
    const lengthOf = (c) => c.reduce((sum, { wi }) => { const g = ways[wi].g; let L = 0; for (let i = 1; i < g.length; i++) { const a = toXY(g[i - 1]); const b = toXY(g[i]); L += fastHypot(b[0] - a[0], b[1] - a[1]); } return sum + L; }, 0);
    chains.sort((a, b) => lengthOf(b) - lengthOf(a));
    const moved = new Map();   // node key -> its new { lat, lng }
    const result = features.slice();
    for (const chain of chains) {
        // the line, with where each way's points fall along it
        const pts = []; const marks = [];
        for (const { wi, rev } of chain) {
            const g = rev ? ways[wi].g.slice().reverse() : ways[wi].g;
            const from = pts.length ? 1 : 0;
            for (let i = from; i < g.length; i++) { marks.push({ wi, rev, src: g[i], first: i === 0 }); pts.push(toXY(moved.get(makeRoadNodeKey(g[i])) || g[i])); }
        }
        const s = [0];
        for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + fastHypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
        const L = s[s.length - 1];
        if (L < 4 * RACE_STEP_M) continue;
        const closed = fastHypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.5;
        const n = Math.round(L / RACE_STEP_M); const step = L / n;
        const raw = [];
        for (let k = 0, j = 0; k <= n; k++) {
            const t = k * step; while (j < s.length - 2 && s[j + 1] < t) j++;
            const f = (t - s[j]) / ((s[j + 1] - s[j]) || 1);
            raw.push([pts[j][0] + (pts[j + 1][0] - pts[j][0]) * f, pts[j][1] + (pts[j + 1][1] - pts[j][1]) * f]);
        }
        const sigma = RACE_SIGMA_FACTOR * racewayHalfWidth(ways[chain[0].wi].f.tags);
        const R = Math.ceil((3 * sigma) / step);
        const kernel = []; let total = 0;
        for (let k = -R; k <= R; k++) { const w = Math.exp(-0.5 * ((k * step) / sigma) ** 2); kernel.push(w); total += w; }
        // past an end: mirrored through it (the end stays put), round a lap: wrapped
        const at = (k) => {
            if (closed) return raw[((k % n) + n) % n];
            if (k < 0) return [2 * raw[0][0] - raw[Math.min(n, -k)][0], 2 * raw[0][1] - raw[Math.min(n, -k)][1]];
            if (k > n) return [2 * raw[n][0] - raw[Math.max(0, 2 * n - k)][0], 2 * raw[n][1] - raw[Math.max(0, 2 * n - k)][1]];
            return raw[k];
        };
        const smooth = raw.map((_, k) => { let x = 0; let y = 0; for (let m = -R; m <= R; m++) { const q = at(k + m); const w = kernel[m + R]; x += q[0] * w; y += q[1] * w; } return [x / total, y / total]; });
        const posAt = (t) => { const u = Math.max(0, Math.min(n, t / step)); const i = Math.min(n - 1, Math.floor(u)); const f = u - i; return [smooth[i][0] + (smooth[i + 1][0] - smooth[i][0]) * f, smooth[i][1] + (smooth[i + 1][1] - smooth[i][1]) * f]; };
        const toGeo = (q) => ({ lat: ref.lat + q[1] / my, lng: ref.lng + q[0] / mx });
        // back into each way: its own points (junctions move with the line,
        // kept in the moved map) and the smoothed samples between them
        const perWay = new Map();
        marks.forEach((m, i) => {
            const geo = toGeo(posAt(s[i]));
            const key = makeRoadNodeKey(m.src);
            if (!moved.has(key)) moved.set(key, geo);
            if (!perWay.has(m.wi)) perWay.set(m.wi, { rev: m.rev, s0: s[i], s1: s[i], src: [] });
            const w = perWay.get(m.wi); w.s1 = s[i]; w.src.push({ s: s[i], p: { ...m.src, ...geo } });
        });
        // (a way's first point in the chain after the first way is the previous way's last)
        chain.forEach(({ wi }, c) => {
            if (c === 0) return;
            const prev = perWay.get(chain[c - 1].wi); const w = perWay.get(wi);
            if (!prev || !w) return;
            const last = prev.src[prev.src.length - 1];
            w.src.unshift(last); w.s0 = last.s;
        });
        for (const [wi, w] of perWay) {
            const list = [...w.src];
            for (let t = w.s0 + RACE_STEP_M; t < w.s1; t += RACE_STEP_M) list.push({ s: t, p: { ...w.src[0].p, ...toGeo(posAt(t)) } });
            list.sort((a, b) => a.s - b.s);
            const geometry = list.map((q) => q.p);
            if (w.rev) geometry.reverse();
            result[ways[wi].index] = { ...ways[wi].f, geometry };
        }
    }
    // other roads ending on a moved point stay joined
    if (moved.size) {
        for (let i = 0; i < result.length; i++) {
            const f = result[i];
            if (f?.type !== 'road' || f.tags?.highway === 'raceway' || !Array.isArray(f.geometry)) continue;
            if (f.geometry.some((p) => moved.has(makeRoadNodeKey(p)))) result[i] = { ...f, geometry: f.geometry.map((p) => { const m = moved.get(makeRoadNodeKey(p)); return m ? { ...p, ...m } : p; }) };
        }
    }
    return result;
}
