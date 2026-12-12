// Tunnels and the ground: the tunnels solved for the export, cut and cover, the fit of a raw tunnel to its
// ground, and the joins between tunnel phases.
// Moved out of exportBeamNGLevel.js unchanged.
import { levelLatLng } from './mapFrame.js';
import { geoToWorldPoint } from './terrainLookup.js';
import { seamHolds } from './chunkSeamRoads.js';
import { deckHeightAt, resample } from './beamngBridges.js';
import {
  solveTunnel, chainTunnelParts, absorbBranch, nearestOnTunnel, isBoredTunnelTag, isGalleryTag, tunnelGroundAt,
  tunnelHoleAt, tunnelReach, fitBesideRoads, fitTwinBores, galleryRoofHalf, GALLERY_TOP_M,
} from './beamngTunnels.js';
import { RAIL_DEPTH_M, RAIL_GRADE_CEILING } from './railways.js';
import { fastHypot } from './fastMath.js';
import { BEAMNG_EXPORT_SERVICE_LOG, getTerrainHeightAtWorldXY, pathLength } from './beamngExportBase.js';
import { shouldGenerateDecalRoads } from './beamngRoadStyles.js';
import { isBridgeRoad } from './beamngRoadLayers.js';
import { heightMapEditor } from './beamngHeightEdits.js';
import { BRIDGE_REACH_MAX_M, BRIDGE_REACH_GRADE, planCrossingPoints } from './beamngBridgeGrading.js';

const LOW_MOUTH_CAP_M = 12;
const TUNNEL_APPROACH_M = 300;   // how far an approach road is followed out from a portal (a cut-and-cover trench)

const TUNNEL_TOUCH_M = 1.5;      // a road ending this close to a tunnel's end continues it

const TUNNEL_ROCK_M = 0.3;       // a bridge this far under the ground is still in the tunnel ...

const TUNNEL_ROCK_REACH_M = 60;  // ... looked for this far along it

/**
 * Road tunnels (services/beamngTunnels.js) for the drawn tunnel=yes roads:
 * chains them into paths, solves each under the ground, grades the cuttings,
 * headwall backfill and any made-up cover into the export's own heightmap
 * copy, and lists the terrain squares that open at the portals (layer-map
 * indices, terrain space: 0,0 = SW). halfOf(seg) is the drawn carriageway's
 * half width. Bridges are solved first: a bridge meeting a portal sets its
 * height (and gets no cutting).
 */
export function* solveExportTunnels(drivableRoads, terrainData, squareSize, bridges, halfOf, { done = new Set(), shape = true, seam = null, levelTunnels = null } = {}) {
  const out = { bySeg: new Map(), tunnels: [], skipped: [], holes: [], graded: new Set(), tube: new Set(), mouth: new Map(), inside: new Map() };
  // before the bridges are solved (bridges null): a tunnel meeting a bridge
  // road waits for them
  const early = !bridges;
  const toXY = (geometry) => geometry.map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0));
  const groundAt = (x, y) => getTerrainHeightAtWorldXY(x, y, terrainData, squareSize);
  const edge = (terrainData.width * squareSize) / 2 - 3;
  const isFreeEnd = (x, y) => Math.abs(x) >= edge || Math.abs(y) >= edge;
  const parts = [];
  const others = [];
  drivableRoads.forEach((seg, segIndex) => {
    const tags = seg.sourceFeature?.tags || {};
    // (a railway's segment: its tunnels are bored as a road's are)
    if ((!seg.rail && !shouldGenerateDecalRoads(seg.highway, tags)) || !Array.isArray(seg.geometry) || seg.geometry.length < 2) return;
    const xy = toXY(seg.geometry);
    if (isBoredTunnelTag(tags) && !isBridgeRoad(tags)) {
      parts.push({
        xy, segIndex, half: halfOf(seg), gallery: isGalleryTag(tags), grade: seg.rail ? RAIL_GRADE_CEILING[seg.rail] ?? null : null,
        // (OSM's maxheight, metres: a low box's headroom may come down to it)
        maxheight: parseMaxheightM(tags.maxheight),
        osm: { id: seg.sourceFeature?.id ?? null, name: tags['tunnel:name'] || tags.name || tags.ref || null, highway: seg.highway },
      });
    } else {
      others.push({ xy, segIndex, half: halfOf(seg), bridge: bridges?.bySeg.get(segIndex) || null, bridgeRoad: isBridgeRoad(tags) });
    }
  });
  if (!parts.length) return out;
  // galleries and tunnels chained apart (a gallery runs on into a tunnel's mouth)
  const paths = []; const branched = []; const trees = [];
  for (const kind of [false, true]) {
    const subset = parts.map((p, i) => i).filter((i) => parts[i].gallery === kind);
    if (!subset.length) continue;
    const res = chainTunnelParts(subset.map((i) => parts[i]));
    const remap = (path) => ({ ...path, idx: path.idx.map((k) => subset[k]) });
    paths.push(...res.paths.map(remap));
    branched.push(...res.branched.map((group) => group.map((k) => subset[k])));
    trees.push(...res.trees.map((tr) => ({ main: remap(tr.main), branches: tr.branches.map(remap) })));
  }
  for (const group of early ? branched : []) {
    out.skipped.push({ osm: group.map((i) => parts[i].osm), reason: 'branches inside the tunnel (a loop, or ramps off ramps)', length: group.reduce((n, i) => n + pathLength(parts[i].xy), 0) });
  }
  // The road a tunnel end runs on into, followed outwards: the one most in
  // line with the tunnel when several meet there; a bridge gives its deck
  // height instead.
  const approachAt = (end, dir) => {
    const near = (p) => fastHypot(p[0] - end[0], p[1] - end[1]) < TUNNEL_TOUCH_M;
    let best = null;
    for (const r of others) {
      const a = r.xy[0]; const b = r.xy[r.xy.length - 1];
      const line = near(a) ? r.xy : near(b) ? [...r.xy].reverse() : null;
      if (!line || line.length < 2) continue;
      const k = Math.min(line.length - 1, 3);
      const L = fastHypot(line[k][0] - line[0][0], line[k][1] - line[0][1]) || 1;
      const align = ((line[k][0] - line[0][0]) * dir[0] + (line[k][1] - line[0][1]) * dir[1]) / L;
      if (!best || align > best.align) best = { r, line, align };
    }
    if (!best) return null;
    if (early && best.r.bridgeRoad) return { defer: true };
    usedByApproach.add(best.r);
    // a bridge road with no deck solved yet (structure solver v2 builds the
    // decks after the tunnels): the portal opens onto the bridge (the Fort
    // Pitt Tunnel onto its bridge's decks, the Liberty Tunnel onto the
    // Liberty Bridge); no cutting, and no approach eased down to the river
    // under the deck (its 'fill' dropped the tunnel with shaping off and its
    // road climbed the hill instead); the solver joins the deck to the portal
    if (best.r.bridgeRoad && !best.r.bridge) return { xy: best.line.map(([x, y]) => [x, y]), onBridge: true };
    if (best.r.bridge) {
      // OSM often joins tunnel and bridge metres inside the rock: the bore
      // runs on along the bridge while the ground stays over its deck
      const deck = best.r.bridge;
      const dense = resample(best.line.map(([x, y]) => [x, y]), 2);
      // (the last point within TUNNEL_ROCK_REACH_M still under ground: the
      // abutment itself is graded to the deck)
      let k = 1;
      for (let j = 1, s = 0; j < dense.length - 1; j++) {
        s += fastHypot(dense[j][0] - dense[j - 1][0], dense[j][1] - dense[j - 1][1]);
        if (s > TUNNEL_ROCK_REACH_M) break;
        if (groundAt(dense[j][0], dense[j][1]) > deckHeightAt(deck, dense[j][0], dense[j][1]) + TUNNEL_ROCK_M) k = j + 1;
      }
      const rock = dense.slice(1, k);
      const at = rock.length ? rock[rock.length - 1] : end;
      return { xy: dense.slice(k - 1), deckZ: deckHeightAt(deck, at[0], at[1]), rock };
    }
    // on through the roads it continues into (at a junction the one most in
    // line: a cut-and-cover trench runs out a long way past ramps leaving it)
    const line = best.line.map(([x, y]) => [x, y]);
    const used = new Set([best.r]);
    let length = pathLength(line);
    while (length < TUNNEL_APPROACH_M) {
      const tip = line[line.length - 1];
      const prev = line[Math.max(0, line.length - 4)];
      const dl = fastHypot(tip[0] - prev[0], tip[1] - prev[1]) || 1;
      const heading = [(tip[0] - prev[0]) / dl, (tip[1] - prev[1]) / dl];
      // (never on along a bridge: the approach ends where the road goes onto one)
      const next = others.filter((r) => !used.has(r) && !r.bridge && !r.bridgeRoad
        && (fastHypot(r.xy[0][0] - tip[0], r.xy[0][1] - tip[1]) < TUNNEL_TOUCH_M || fastHypot(r.xy[r.xy.length - 1][0] - tip[0], r.xy[r.xy.length - 1][1] - tip[1]) < TUNNEL_TOUCH_M))
        .map((r) => {
          const piece = fastHypot(r.xy[0][0] - tip[0], r.xy[0][1] - tip[1]) < TUNNEL_TOUCH_M ? r.xy : [...r.xy].reverse();
          const k = Math.min(piece.length - 1, 3);
          const L = fastHypot(piece[k][0] - piece[0][0], piece[k][1] - piece[0][1]) || 1;
          return { r, piece, align: ((piece[k][0] - piece[0][0]) * heading[0] + (piece[k][1] - piece[0][1]) * heading[1]) / L };
        })
        .filter((c) => c.align > 0.8)
        .sort((a, b) => b.align - a.align);
      if (!next.length) break;
      used.add(next[0].r);
      usedByApproach.add(next[0].r);
      line.push(...next[0].piece.slice(1).map(([x, y]) => [x, y]));
      length = pathLength(line);
    }
    return { xy: line };
  };
  const dirOut = (a, b) => { const L = fastHypot(a[0] - b[0], a[1] - b[1]) || 1; return [(a[0] - b[0]) / L, (a[1] - b[1]) / L]; };
  // The height a bridge road could reach over (px, py) on it: from the ground at each end of its run of bridge
  // roads (the nearest end on the ground each way, through the bridge roads joined end to end), climbing at a
  // bridge's grade. Infinity where no end on the ground is found within BRIDGE_REACH_MAX_M on either side.
  const bridgeRoads = others.filter((o) => o.bridgeRoad);
  const bridgeReachAt = (r, px, py) => {
    let k = 0; let best = Infinity;
    for (let i = 0; i + 1 < r.xy.length; i++) {
      const [ax, ay] = r.xy[i]; const [bx, by] = r.xy[i + 1];
      const L2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
      const u = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / L2));
      const d = fastHypot(px - (ax + u * (bx - ax)), py - (ay + u * (by - ay)));
      if (d < best) { best = d; k = i + u; }
    }
    const lenTo = (xy, from, to) => { let L = 0; for (let i = Math.floor(Math.min(from, to)); i < Math.ceil(Math.max(from, to)) && i + 1 < xy.length; i++) { const f0 = Math.max(i, Math.min(from, to)) - i; const f1 = Math.min(i + 1, Math.max(from, to)) - i; L += fastHypot(xy[i + 1][0] - xy[i][0], xy[i + 1][1] - xy[i][1]) * Math.max(0, f1 - f0); } return L; };
    // (one way out of the crossing: along r to its end, then on through the bridge roads that touch it)
    const walk = (road, end, dist, seen) => {
      if (dist > BRIDGE_REACH_MAX_M) return Infinity;
      const tip = end === 0 ? road.xy[0] : road.xy[road.xy.length - 1];
      const next = bridgeRoads.filter((o) => !seen.has(o) && (fastHypot(o.xy[0][0] - tip[0], o.xy[0][1] - tip[1]) < TUNNEL_TOUCH_M || fastHypot(o.xy[o.xy.length - 1][0] - tip[0], o.xy[o.xy.length - 1][1] - tip[1]) < TUNNEL_TOUCH_M));
      if (!next.length) return groundAt(tip[0], tip[1]) + BRIDGE_REACH_GRADE * dist;
      let low = Infinity;
      for (const o of next) {
        seen.add(o);
        const far = fastHypot(o.xy[0][0] - tip[0], o.xy[0][1] - tip[1]) < TUNNEL_TOUCH_M ? 1 : 0;
        low = Math.min(low, walk(o, far, dist + pathLength(o.xy), seen));
      }
      return low;
    };
    const seen = new Set([r]);
    return Math.min(walk(r, 0, lenTo(r.xy, 0, k), seen), walk(r, 1, lenTo(r.xy, k, r.xy.length - 1), seen));
  };
  // roads an approach runs on (the rest meeting its cutting are side ramps)
  const usedByApproach = new Set();
  // Ramps joining an approach in its cutting (a freeway's on-ramp meeting it
  // in the trench before the tunnel: the trench wall ran across it) are
  // taken into the cutting like the ramps inside a tunnel: it widens on
  // their side, and they leave through an opening in their own trench.
  // A road ending where a bridge starts climbs over the cutting rather than
  // joining it (Norfolk's VA 337 flyover: its ground piece ends 7 m off I-264
  // right where the next bridge piece starts).
  const bridgeEnds = others.filter((o) => o.bridge || o.bridgeRoad).flatMap((o) => [o.xy[0], o.xy[o.xy.length - 1]]);
  const meetsBridge = ([x, y]) => bridgeEnds.some((q) => fastHypot(q[0] - x, q[1] - y) < TUNNEL_TOUCH_M);
  const absorbedSide = new Set();
  const takeSideRamps = (t) => {
    if (t.kind === 'gallery') return;
    for (const r of others) {
      if (usedByApproach.has(r) || r.bridge || r.bridgeRoad) continue;
      for (const end of [r.xy[0], r.xy[r.xy.length - 1]]) {
        const n = nearestOnTunnel(t, end[0], end[1], t.W + 4);
        if (!n || n.beyond || n.into >= 0 || Math.abs(n.d) > t.W + 3) continue;
        if (groundAt(end[0], end[1]) - n.z < 0.5) continue;   // out where the cutting has run out
        if (meetsBridge(end)) continue;
        const xy = end === r.xy[0] ? r.xy : [...r.xy].reverse();
        const half = halfOf(drivableRoads[r.segIndex]);
        const res = absorbBranch(t, { xy: xy.map(([x, y]) => [x, y]), half, tunnelLength: 0 }, { groundAt });
        if (res.ok) { t.sideRamps = (t.sideRamps || 0) + 1; absorbedSide.add(r); }
      }
    }
  };
  const solvePath = (path) => {
    const key = path.idx.join(',');
    if (done.has(key)) return undefined;   // solved (or left out) in the first phase
    const xy = path.xy;
    const half = Math.max(...path.idx.map((i) => parts[i].half));
    const n = xy.length;
    const approaches = [approachAt(xy[0], dirOut(xy[0], xy[1])), approachAt(xy[n - 1], dirOut(xy[n - 1], xy[n - 2]))];
    if (approaches.some((a) => a?.defer)) return undefined;   // meets a bridge: after the bridges
    // bridge roads crossing an approach: where (arc length from the tunnel's end)
    for (const a of approaches) {
      if (!a?.xy || Number.isFinite(a.deckZ) || a.onBridge) continue;
      const sAlong = [0];
      for (let i = 1; i < a.xy.length; i++) sAlong.push(sAlong[i - 1] + fastHypot(a.xy[i][0] - a.xy[i - 1][0], a.xy[i][1] - a.xy[i - 1][1]));
      a.under = [];
      // (how high each could stand over the approach: a street bridge between two banks is held at the ground and
      // the road goes under it in its cutting; a viaduct that is still climbing from far-off ends, or part of a
      // raised deck, clears the road on its own and the road has no reason to dive)
      a.underReach = [];
      for (const r of others) {
        if (!r.bridgeRoad) continue;
        for (let i = 0; i + 1 < a.xy.length; i++) {
          for (const [px, py] of planCrossingPoints([a.xy[i], a.xy[i + 1]], r.xy)) {
            a.under.push(sAlong[i] + fastHypot(px - a.xy[i][0], py - a.xy[i][1]));
            a.underReach.push(bridgeReachAt(r, px, py));
          }
        }
      }
    }
    done.add(key);
    // (a chunked level: this tunnel was solved whole for the level, and left on the ground there. A chunk's grid
    // cuts it, and the part a chunk sees passes tests the whole tunnel fails: services/levelTunnelPlan.js
    // setVerdicts. Every chunk leaves it on the ground, as a map built in one piece does.)
    const levelVerdict = levelTunnels?.verdictForWays ? levelTunnels.verdictForWays(path.idx.map((i) => parts[i].osm?.id)) : null;
    if (levelVerdict && !levelVerdict.built) {
      const osm = path.idx.map((i) => parts[i].osm);
      const reason = `${levelVerdict.reason} (the level's verdict for the whole tunnel, ${Math.round(levelVerdict.length)} m: this chunk sees ${Math.round(pathLength(xy))} m of it)`;
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: tunnel ${osm.map((o) => o.name || o.id).filter(Boolean).slice(0, 2).join(' / ') || '(unnamed)'}: left on the ground: ${reason}.`);
      out.skipped.push({ osm, reason, length: pathLength(xy) });
      return null;
    }
    // the bore carried on along a bridge still in the rock
    const bore = [...[...(approaches[0]?.rock || [])].reverse(), ...xy, ...(approaches[1]?.rock || [])];
    const gallery = path.idx.some((i) => parts[i].gallery);
    // streets crossing over it (not on a bridge): an underpass, dug under
    // them, never a gallery on the surface (a gallery at road level by a
    // harbour slope lifted every street over it onto a deck)
    // (... kept as lines: a low box under one takes its lid from the street's own ground beside the trench)
    const overStreets = [];
    for (const r of others) {
      if (r.bridgeRoad || r.bridge) continue;
      let crosses = false;
      for (let i = 0; i + 1 < xy.length && !crosses; i++) if (planCrossingPoints([xy[i], xy[i + 1]], r.xy).length) crosses = true;
      if (crosses) overStreets.push({ xy: r.xy, half: r.half || 3 });
    }
    const streetsOver = overStreets.length > 0;
    // (shaping off on fine elevation: portals at the survey's own portal faces)
    const railGrade = Math.max(...path.idx.map((i) => parts[i].grade ?? 0));
    const maxheights = path.idx.map((i) => parts[i].maxheight).filter(Number.isFinite);
    const osm = path.idx.map((i) => parts[i].osm);
    // (a chunk beside finished neighbours: this road's height where they have built it, in the seam's band; a
    // railway's is its formation, RAIL_DEPTH_M under the solved top of rail)
    const ways = seam?.lookup ? [...new Set(osm.map((o) => o.id).filter((id) => id != null))] : [];
    const railLift = path.idx.some((i) => drivableRoads[parts[i].segIndex]?.rail) ? RAIL_DEPTH_M : 0;
    const seamSeen = ways.length ? new Map() : null;
    const knownZ = ways.length ? (x, y) => {
      for (const id of ways) { const h = seam.lookup.at(id, x, y); if (seamHolds(h, seam.weightAt(x, y))) { if (seamSeen) { const k = `${h.from}:${h.tunnel || 'open'}`; seamSeen.set(k, (seamSeen.get(k) || 0) + 1); } return h.z - terrainData.minHeight - railLift; } }
      return null;
    } : null;
    // (a chunked level: where this chunk's grid cuts the tunnel, the height of the level's own line for it,
    // services/levelTunnelPlan.js)
    const planZ = (p) => {
      if (!levelTunnels?.zAt || !isFreeEnd(p[0], p[1])) return null;
      const ws = terrainData.width * squareSize; const b = terrainData.bounds;
      const ll = levelLatLng(b, p[0], p[1], ws); const z = levelTunnels.zAt(ll.lat, ll.lng);
      return Number.isFinite(z) ? z - terrainData.minHeight : null;
    };
    const freeZ = levelTunnels ? [planZ(bore[0]), planZ(bore[bore.length - 1])] : null;
    // (... and all along it: the height of the level's own solve of this tunnel, by its ways. It comes before a
    // finished neighbour's: the first chunk's part of a tunnel is no better than any other's, and the next chunk
    // followed it 4 m down, its roof 0.3 m over the railway beside it, Chicago's Carroll Avenue 2026-12-11. The kind
    // is the level's too: solveTunnel's levelMode)
    const wayIds = [...new Set(osm.map((o) => o.id).filter((id) => id != null))];
    const levelHeld = new Set();
    const levelZ = levelVerdict?.built && levelTunnels?.solvedZForWays ? (x, y) => {
      const ws = terrainData.width * squareSize; const ll = levelLatLng(terrainData.bounds, x, y, ws);
      const z = levelTunnels.solvedZForWays(wayIds, ll.lat, ll.lng);
      if (!Number.isFinite(z)) return null;
      levelHeld.add(`${Math.round(x * 10)},${Math.round(y * 10)}`);
      return z - terrainData.minHeight;
    } : null;
    const heldZ = levelZ ? (x, y) => levelZ(x, y) ?? (knownZ ? knownZ(x, y) : null) : knownZ;
    const levelMode = levelVerdict?.built ? (levelVerdict.kind === 'cutcover' ? true : levelVerdict.low ? 'low' : false) : undefined;
    const t = solveTunnel({ xy: bore, half, gallery, ...(railGrade > 0 ? { grade: railGrade } : {}), ...(maxheights.length ? { maxheight: Math.min(...maxheights) } : {}) }, { groundAt, approaches, isFreeEnd, squareSize, streetsOver, overStreets, raw: !shape && !terrainData?.coarseElevation, knownZ: heldZ, freeZ, levelMode });
    if (levelZ) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: tunnel ${osm.map((o) => o.name || o.id).filter(Boolean).slice(0, 2).join(' / ') || '(unnamed)'}: ${levelHeld.size} station(s) at the height of the level's own solve of the whole tunnel (asked for as ${levelMode === true ? 'cut and cover' : levelMode === 'low' ? 'a low box' : 'a bore'}; came out ${t.ok ? (t.kind === 'cutcover' ? 'cut and cover' : t.low ? 'a low box' : 'a bore') : `unbuilt: ${t.reason}`}).`);
    if (freeZ && (freeZ[0] !== null || freeZ[1] !== null)) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: tunnel ${osm.map((o) => o.name || o.id).filter(Boolean).slice(0, 2).join(' / ') || '(unnamed)'}: ${freeZ.filter((v) => v !== null).length} end(s) cut by this chunk's grid take the level's own line for the tunnel (${freeZ.map((v) => (v === null ? 'its own end' : `${(v + terrainData.minHeight).toFixed(1)} m`)).join(', ')}).`);
    if (knownZ) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: tunnel ${osm.map((o) => o.name || o.id).filter(Boolean).slice(0, 2).join(' / ') || '(unnamed)'}: ${t.ok ? (t.seam ? `${t.seam.held} station(s) where the finished neighbours have the say at their heights, its own line moved by up to ${t.seam.shift.toFixed(2)} m to meet them` : 'no station in the seam\'s band on a road the neighbours handed on') : `left on the ground (${t.reason})`}${seamSeen.size ? `; the neighbours have this road as: ${[...seamSeen.keys()].map((k) => { const [from, kind] = k.split(':'); return `chunk ${from} ${kind === 'open' ? 'in the open' : `a ${kind} tunnel`}`; }).join(', ')}` : ''}.`);
    if (levelVerdict?.built) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: tunnel ${osm.map((o) => o.name || o.id).filter(Boolean).slice(0, 2).join(' / ') || '(unnamed)'}: the level's verdict for the whole tunnel is built (${levelVerdict.kind}); ${t.ok ? `built here too (${t.kind})` : `this chunk's part cannot be built (${t.reason}): left on the ground here, a mismatch with the level`}.`);
    if (!t.ok) { out.skipped.push({ osm, reason: t.reason, length: t.length }); return null; }
    // (a chunked level: the finished neighbours have this tunnel's road in the open where they keep the ground, and
    // this chunk's own line lies more than a cut-and-cover dig under it there: the neighbour, with the tunnel's other
    // end in sight, left it on the ground. Bored here it came up out of the ground at the seam, and the streets over
    // its trench were carried on decks 8 m up (Chicago's station tracks, 2026-12-08). The neighbour's verdict holds.)
    if (neighbourLeftTunnelOpen(t.seam, seamSeen)) {
      const reason = `the finished neighbour${seamSeen.size > 1 ? 's have' : ' has'} this road on the ground at the seam, ${Math.abs(t.seam.shift).toFixed(1)} m over this chunk's own line for the tunnel (left on the ground, as there)`;
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: tunnel ${osm.map((o) => o.name || o.id).filter(Boolean).slice(0, 2).join(' / ') || '(unnamed)'}: ${reason}.`);
      out.skipped.push({ osm, reason, length: t.length }); return null;
    }
    t.osm = osm;
    t.approachKinds = approaches.map((a) => (!a ? null : Number.isFinite(a.deckZ) ? `bridge (${(a.rock || []).length} rock pts)` : a.onBridge ? 'bridge (deck solved later)' : `road ${Math.round(pathLength(a.xy))} m`));
    t.key = `t${String(out.tunnels.length + 1).padStart(3, '0')}`;
    t.groundBefore = t.line.map((p) => p.g);
    t.branches = [];
    out.tunnels.push(t);
    for (const i of path.idx) out.bySeg.set(parts[i].segIndex, t);
    return t;
  };
  // galleries wait for the tunnels' grading, and for the bridges (they run
  // on from tunnel mouths and bridge ends: their ends meet the ground those
  // leave)
  const galleryPaths = paths.filter((path) => path.idx.some((i) => parts[i].gallery));
  for (const path of paths) if (!galleryPaths.includes(path)) solvePath(path);
  // Ramps joining inside a tunnel: the main path solved, each ramp taken
  // into its bore (beamngTunnels absorbBranch) with the road it leaves on
  for (const { main, branches } of trees) {
    const t = solvePath(main);
    if (t === undefined) continue;
    for (const branch of branches) {
      const osm = branch.idx.map((i) => parts[i].osm);
      const tunnelLength = pathLength(branch.xy);
      if (!t) { out.skipped.push({ osm, reason: 'its tunnel was left on the ground', length: tunnelLength }); continue; }
      const xy = branch.xy;
      const n = xy.length;
      const away = approachAt(xy[n - 1], dirOut(xy[n - 1], xy[n - 2]));
      const full = away && !away.defer && !Number.isFinite(away.deckZ) ? [...xy, ...away.xy.slice(1)] : xy;
      const half = Math.max(...branch.idx.map((i) => parts[i].half));
      const res = absorbBranch(t, { xy: full, half, tunnelLength }, { groundAt });
      if (!res.ok) { out.skipped.push({ osm, reason: res.reason, length: tunnelLength }); continue; }
      t.osm.push(...osm);
      t.branches.push({ osm, absorbed: res.absorbed, trench: res.trench });
      for (const i of branch.idx) out.bySeg.set(parts[i].segIndex, t);
    }
  }
  // ramps meeting the approaches in their cuttings, now the tunnels' own
  // ramps are in
  for (const t of out.tunnels) takeSideRamps(t);
  // the other roads beside them: their ground left alone, walls clear of them
  const besides = others.filter((r) => !usedByApproach.has(r) && !absorbedSide.has(r) && !r.bridge && !r.bridgeRoad && !out.bySeg.has(r.segIndex))
    .map((r) => ({ xy: r.xy, half: halfOf(drivableRoads[r.segIndex]) }));
  for (const t of out.tunnels) if (t.kind !== 'gallery') fitBesideRoads(t, besides, groundAt);
  fitTwinBores(out.tunnels, (msg) => console.log(`[BeamNG Export Service] ${msg}`));
  if (!out.tunnels.length && (early || !galleryPaths.length)) return out;

  // Terrain: graded into the export's copy, then the portal squares opened.
  const { width, height, minHeight } = terrainData;
  const hm = heightMapEditor(terrainData);
  const worldSize = width * squareSize;
  const toPixel = (x, y) => [(x / worldSize + 0.5) * width, ((0.5 - y / worldSize) * height - 1)];
  const toWorld = (c, r) => [((c / width) - 0.5) * worldSize, (0.5 - (r + 1) / height) * worldSize];
  const pixelBox = (t) => {
    const [x0, y0, x1, y1] = tunnelReach(t);
    const [c0, r1] = toPixel(x0, y0);
    const [c1, r0] = toPixel(x1, y1);
    return [Math.max(0, Math.floor(c0)), Math.max(0, Math.floor(r0)), Math.min(width - 1, Math.ceil(c1)), Math.min(height - 1, Math.ceil(r1))];
  };
  // blocks of grid points with nothing of the tunnel within reach are skipped
  // (a long diagonal tunnel's box is mostly far from it)
  const BLOCK = 16;
  const reachOf = (t) => t.headHalf + (t.maxExtra || 0) + 64 + Math.max(0, ...(t.cuts || []).map((c) => c.half + 50));
  const nearBlock = (t, c, r) => {
    const [x, y] = toWorld(c + BLOCK / 2, r + BLOCK / 2);
    const reach = reachOf(t) + BLOCK * squareSize;
    if (nearestOnTunnel(t, x, y, reach)) return true;
    return (t.cuts || []).some((cut) => cut.line.some((q) => fastHypot(q.x - x, q.y - y) < reach));
  };
  // (a bore with a stretch standing in the open at an end of it: a gallery's mouth)
  const mouthInOpen = (t) => t.kind !== 'gallery' && (t.exposed || []).some(([a, b, kind]) => kind === 'air' && (a <= t.line[t.iS].s + 1 || b >= t.line[t.iN].s - 1));
  const gradeOne = (t) => {
    // (a gallery left ungraded has no hillside brought up to its roof: its concrete back wall instead)
    if (t.kind === 'gallery' && !shape) t.keepWall = true;
    const [c0, r0, c1, r1] = pixelBox(t);
    let changed = 0;
    for (let br = r0; br <= r1; br += BLOCK) {
      for (let bc = c0; bc <= c1; bc += BLOCK) {
        if (!nearBlock(t, bc, br)) continue;
        for (let r = br; r < Math.min(r1 + 1, br + BLOCK); r++) {
          for (let c = bc; c < Math.min(c1 + 1, bc + BLOCK); c++) {
            const idx = r * width + c;
            const h = hm.at(idx) - minHeight;
            const [x, y] = toWorld(c, r);
            const want = shape ? tunnelGroundAt(t, x, y, h) : h;
            if (Math.abs(want - h) > 1e-3) { hm.set(idx, want + minHeight); changed++; if (want < h - CUT_KEEP_M) out.graded.add(idx); }
            // over the tube itself (inside its portals): the tunnel's alone
            const on = t.portals[0] || t.portals[1] ? nearestOnTunnel(t, x, y, t.headHalf) : null;
            // (and the height its inside spans, floor to roof top: no other road's surface is composed in there.
            // A track along the Axenstrasse's gallery, at the survey's picture of its roof, was laid 4.5 m over
            // the road inside it)
            const span = (z, top) => { const s = out.inside.get(idx); out.inside.set(idx, s ? [Math.min(s[0], z - 0.3), Math.max(s[1], top + 0.3)] : [z - 0.3, top + 0.3]); };
            // (galleries and a bore's gallery stretches only: open to the side, a road beside them at the survey's height
            // is what ends up inside. A road crossing over a shallow box lower than its roof is a clearance conflict
            // of its own (the D 902 over the D 87A's box): composed as before)
            if (on && on.into >= 0 && !on.beyond) { out.tube.add(idx); if (t.arcades?.some((ar) => on.s >= ar.s0 && on.s <= ar.s1)) span(on.z, on.z + GALLERY_TOP_M); }
            // (a gallery has no portals, but under its roof the ground is its own too: the roads' composition
            // rebuilt that same picture of the roof inside it)
            else if (t.kind === 'gallery' && shape) { const g = nearestOnTunnel(t, x, y, galleryRoofHalf(t)); if (g && !g.beyond) { out.tube.add(idx); span(g.z, g.z + t.need); } }
            // the open stretch in front of a face, across the road and its walkways, is the tunnel's too,
            // cut or not: where the ground already stood at the road (a low box's mouth, its lid ending a
            // few metres out), a neighbouring corridor's fill was composed across it, 3 to 5 m of ground
            // in the carriageway (Tignes)
            else if (on && on.into < 0 && !on.beyond && Math.abs(on.d) <= t.W + 1) {
              out.graded.add(idx);
              // (a low box's mouth, on the lanes: nothing built later stands above the road going in.
              // A car park's aisle beside the portal, on the lid in the survey, had its ground composed
              // onto the lane's edge)
              // (... and a tube standing in the open as a gallery, its mouth a few metres inside its way's
              // end: what was left of the gallery's roof between the road's levelling and the face stood
              // 2 to 5 m high in the lane: D 902, Lac du Chevril)
              if ((t.gradedCover || mouthInOpen(t)) && on.into > -LOW_MOUTH_CAP_M && Math.abs(on.d) <= t.W) out.mouth.set(idx, Math.min(out.mouth.get(idx) ?? Infinity, on.z + minHeight));
            } else if (on && on.beyond && on.into < 0 && mouthInOpen(t)) {
              // (the same just past the way's own end, straight on along the road)
              const end = on.i <= 1 ? t.line[0] : t.line[t.line.length - 1];
              const past = fastHypot(x - end.x, y - end.y);
              if (past <= LOW_MOUTH_CAP_M && Number.isFinite(end.tx) && Math.abs((x - end.x) * end.ty - (y - end.y) * end.tx) <= t.W) {
                out.mouth.set(idx, Math.min(out.mouth.get(idx) ?? Infinity, end.z + 0.08 * past + minHeight));
              }
            }
          }
        }
      }
    }
    t.gradedPixels = changed;
  };
  // terrain shaping at tunnels switched off: only the tunnels whose roads
  // already meet the ground at their portals are built (no cutting, backfill
  // or cover; the portal holes still open, they change no height); the
  // rest stay roads on the ground
  // On fine elevation (lidar, GPXZ, an upload) a real cut-and-cover tunnel's
  // ramps are in the data already: one that would still dig its trenches
  // deep into ground the data shows at road level doesn't match it (a road
  // tagged tunnel under a deck the ground model removed: a 7-8 m trench by
  // the Tignes dam) and stays a road on the ground. The 30 m data smooths
  // ramps away: there the box is dug as before.
  const fine = !terrainData?.coarseElevation;
  const drop = (t, reason, shaping) => {
    out.tunnels.splice(out.tunnels.indexOf(t), 1);
    for (const [seg, tt] of [...out.bySeg]) if (tt === t) out.bySeg.delete(seg);
    out.skipped.push({ osm: t.osm, reason, length: t.length, ...(shaping ? { shaping: true } : {}) });
  };
  const keepFitting = (list) => list.filter((t) => {
    if (shape) {
      if (!fine || t.kind !== 'cutcover') return true;
      const dig = cutCoverDig(t);
      if (dig <= CUTCOVER_MAX_DIG_M) return true;
      drop(t, `a cut-and-cover box would dig ${dig.toFixed(1)} m into ground the elevation data shows at road level (left on the ground)`, false);
      return false;
    }
    const misfit = tunnelGroundMisfit(t);
    if (misfit.ok) return true;
    drop(t, misfit.reason, true);
    return false;
  });
  // (a pause after each tunnel graded: the browser gets the thread back)
  for (const t of keepFitting([...out.tunnels])) { gradeOne(t); yield; }
  // then the galleries (and the hillside tunnels short of rock that become
  // galleries), on the ground as it is now
  if (!early) {
    const before = out.tunnels.length;
    for (const path of galleryPaths) solvePath(path);
    const fresh = keepFitting(out.tunnels.slice(before));
    for (const t of fresh) { gradeOne(t); yield; }
  }
  const holes = new Set();
  for (const t of out.tunnels) {
    const [c0, r0, c1, r1] = pixelBox(t);
    let opened = 0;
    // square (c, r) spans pixels c..c+1 and r-1..r (north): layer index of
    // its south-west sample (blocks far from the tube skipped, as in the
    // grading: every square of a long diagonal tunnel's box took 17 s in
    // Manhattan)
    const rStart = Math.max(1, r0); const cEnd = Math.min(c1, width - 1);
    for (let br = rStart; br <= r1; br += BLOCK) {
      for (let bc = c0; bc < cEnd; bc += BLOCK) {
        if (!nearBlock(t, bc, br)) continue;
        for (let r = br; r < Math.min(r1 + 1, br + BLOCK); r++) {
          for (let c = bc; c < Math.min(cEnd, bc + BLOCK); c++) {
            const corners = [hm.at(r * width + c), hm.at(r * width + c + 1), hm.at((r - 1) * width + c), hm.at((r - 1) * width + c + 1)];
            // (the square's middle on the terrain's own grid: samples squareSize
            // apart from minus half its extent, the heightmap's rows flipped;
            // the heightmap's (W - 1)-span grid drifted a square across the map)
            const x = (c + 0.5 - width / 2) * squareSize; const y = (height / 2 - r - 0.5) * squareSize;
            if (tunnelHoleAt(t, x, y, Math.min(...corners) - minHeight, Math.max(...corners) - minHeight)) { holes.add((height - 1 - r) * width + c); opened++; }
          }
        }
      }
    }
    t.holes = opened;
    yield;
  }
  out.holes = [...holes];
  if (globalThis.__MAPNG_TUNNEL_DEBUG) globalThis.__MAPNG_TUNNEL_DEBUG(out, { groundAt, toWorld, toPixel, bridges, width, height, hmAt: (idx) => hm.at(idx) - minHeight });
  // (MAPNG_TUNNEL_DUMP=1: each built tunnel's solved line, for diagnosing its portals)
  if (globalThis.process?.env?.MAPNG_TUNNEL_DUMP) {
    for (const t of out.tunnels) console.log('[tunnel dump]', JSON.stringify({ osm: t.osm?.[0]?.tags?.name || t.osm?.[0]?.id, kind: t.kind, low: !!t.low, raw: !!t.raw, iS: t.iS, iN: t.iN, portals: t.portals, portalKind: t.portalKind, headDepth: t.headDepth, stepAt: t.stepAt, line: t.line.map((q) => [Math.round(q.x * 10) / 10, Math.round(q.y * 10) / 10, Math.round(q.s), q.kind, Math.round(q.z * 10) / 10, Number.isFinite(q.g) ? Math.round(q.g * 10) / 10 : null]) }));
  }
  console.log(`[BeamNG Export] Tunnels: ${out.tunnels.length} bored (${out.tunnels.map((t) => `${Math.round(t.tubeLength)} m`).join(', ')}), ${out.skipped.length} left on the ground, ${out.holes.length} portal hole square(s).`);
  return out;
}

// a road on a dam's crest rides this far over its concrete top (dams.js)
export const DAM_ROAD_LIFT_M = 0.02;   // (as a deck's road: the decal captures only surfaces just under its nodes)

export const DAM_BANKS_AGREE_M = 1.5;   // a dam's crest from its road's two ends only when they are this close in height

// a cut-and-cover tunnel's trenches on fine elevation data: at most this deep
// into the ground (solveExportTunnels' keepFitting)
export const CUTCOVER_MAX_DIG_M = 3;

/** How deep a cut-and-cover tunnel's approaches cut below the ground (m). */
/**
 * A chunk's tunnel against its finished neighbours: true when they hold its road only in the open where they keep
 * the ground (seen: Map "<chunk>:<tunnel kind or open>" -> stations) and the tunnel's own line had to move more than
 * a cut-and-cover dig to meet them (seam: { held, shift }). The tunnel is then left on the ground, as the neighbour
 * left it.
 */
export function neighbourLeftTunnelOpen(seam, seen) {
  if (!seam || !seen?.size) return false;
  for (const k of seen.keys()) if (!String(k).endsWith(':open')) return false;
  return Math.abs(seam.shift) > CUTCOVER_MAX_DIG_M;
}

export function cutCoverDig(t) {
  let worst = 0;
  t.line.forEach((p, k) => {
    if (k >= t.iS && k <= t.iN) return;
    if (Number.isFinite(p.z) && Number.isFinite(p.g)) worst = Math.max(worst, p.g - p.z);
  });
  return worst;
}

// terrain shaping at tunnels off: a tunnel is built only where its road
// outside the portals runs within this of the ground (no cutting needed)
const RAW_TUNNEL_FIT_M = 1;

const RAW_TUNNEL_HUMP_M = 10;

const RAW_TUNNEL_FIT_MAX_M = 4;

/**
 * Whether a solved tunnel fits the ground as it is: a cut-and-cover box
 * never does (dug out and covered over); a bore or gallery when its road
 * outside the tube stays within RAW_TUNNEL_FIT_M of the ground.
 * Returns { ok, reason, worst }.
 */
export function tunnelGroundMisfit(t) {
  if (t.kind === 'cutcover') return { ok: false, reason: 'a cut-and-cover box needs the ground dug out and covered (terrain shaping at tunnels is off)', worst: null };
  // (each station's misfit the least within RAW_TUNNEL_HUMP_M along the road:
  // a street crossing over the approach, which the elevation keeps as ground
  // over the road, needs no cutting; the busway out of the Mount Washington
  // Transit Tunnel under East Carson Street read 8 m)
  const off = (p) => (Number.isFinite(p.z) && Number.isFinite(p.g) ? Math.abs(p.z - p.g) : 0);
  let worst = 0;
  let at = null;
  t.line.forEach((p, k) => {
    if (k >= t.iS && k <= t.iN) return;
    let m = off(p);
    for (let j = k - 1; j >= 0 && m > 0 && Math.abs(t.line[j].s - p.s) <= RAW_TUNNEL_HUMP_M; j--) m = Math.min(m, off(t.line[j]));
    for (let j = k + 1; j < t.line.length && m > 0 && Math.abs(t.line[j].s - p.s) <= RAW_TUNNEL_HUMP_M; j++) m = Math.min(m, off(t.line[j]));
    if (m > worst) { worst = m; at = p; }
  });
  if (globalThis.process?.env?.MAPNG_TUNNEL_PROFILE && worst > RAW_TUNNEL_FIT_M) {
    console.log('[tunnel misfit]', JSON.stringify({ osm: t.osm, iS: t.iS, iN: t.iN, kinds: t.approachKinds, portalKind: t.portalKind, worst, at: at && { x: at.x, y: at.y, s: at.s, z: at.z, g: at.g }, line: t.line.filter((_, k) => k % 5 === 0 || k === t.iS || k === t.iN).map((p) => [Math.round(p.s), +p.z.toFixed(1), +p.g.toFixed(1), p.kind]) }));
  }
  // (a long bore deep under a hill: an approach a little off its ground is
  // far less wrong than its road laid over the hill instead, the Mount
  // Washington Transit Tunnel's busway up a 295 % slope: the tolerance grows
  // with the cover, to RAW_TUNNEL_FIT_MAX_M under ten times that)
  let cover = 0;
  for (let k = t.iS; k <= t.iN; k++) { const p = t.line[k]; if (Number.isFinite(p?.g) && Number.isFinite(p?.z)) cover = Math.max(cover, p.g - p.z); }
  const tolerance = Math.max(RAW_TUNNEL_FIT_M, Math.min(RAW_TUNNEL_FIT_MAX_M, cover / 10));
  return worst <= tolerance
    ? { ok: true, reason: null, worst }
    : { ok: false, reason: `its approach would need ${worst.toFixed(1)} m of cutting or fill (terrain shaping at tunnels is off)`, worst };
}

/** The two tunnel phases as one result (keys numbered through both). */
// a tunnel's cutting: ground it lowered by more than this (out.graded)
const CUT_KEEP_M = 0.1;

export function joinTunnelPhases(a, b) {
  const tunnels = [...a.tunnels, ...b.tunnels];
  tunnels.forEach((t, i) => { t.key = `t${String(i + 1).padStart(3, '0')}`; });
  return {
    tunnels,
    bySeg: new Map([...a.bySeg, ...b.bySeg]),
    skipped: [...a.skipped, ...b.skipped],
    holes: [...new Set([...a.holes, ...b.holes])],
    graded: new Set([...(a.graded || []), ...(b.graded || [])]),
    mouth: new Map([...(a.mouth || []), ...(b.mouth || [])]),
    tube: new Set([...(a.tube || []), ...(b.tube || [])]),
    inside: new Map([...(a.inside || []), ...(b.inside || [])]),
  };
}

// OSM maxheight as metres: "3.5", "3.5 m", "11'6\"" (feet and inches); null when it says none or is unreadable.
function parseMaxheightM(v) {
  if (v === undefined || v === null) return null;
  const t = String(v).trim().toLowerCase();
  if (!t || ['none', 'default', 'below_default', 'unsigned', 'no_sign', 'physical'].includes(t)) return null;
  const ft = t.match(/^(\d+(?:\.\d+)?)\s*'\s*(?:(\d+(?:\.\d+)?)\s*"?)?$/);
  if (ft) return Number(ft[1]) * 0.3048 + (ft[2] ? Number(ft[2]) * 0.0254 : 0);
  const m = t.match(/^(\d+(?:\.\d+)?)\s*(m)?$/);
  return m ? Number(m[1]) : null;
}
