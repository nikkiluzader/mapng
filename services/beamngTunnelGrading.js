// Tunnels and the ground: the tunnels solved for the export, cut and cover, the fit of a raw tunnel to its
// ground, and the joins between tunnel phases.
// Moved out of exportBeamNGLevel.js unchanged.
import { levelLatLng } from './mapFrame.js';
import { geoToWorldPoint } from './terrainLookup.js';
import { seamHolds } from './chunkSeamRoads.js';
import { deckHeightAt, resample } from './beamngBridges.js';
import {
  solveTunnel, chainTunnelParts, absorbBranch, tubesCollide, sideTunnelStart, extraAt, ABSORB_MAX_M, nearestOnTunnel, isBoredTunnelTag, isGalleryTag, tunnelGroundAt,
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
const LEVEL_LINE_BESIDE_M = 40;  // a chunk's tunnel part this near the level's solved line, alongside it, belongs to that tube (a track taken into it)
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
export function* solveExportTunnels(drivableRoads, terrainData, squareSize, bridges, halfOf, { done = new Set(), shape = true, seam = null, levelTunnels = null, chunkOwns = null, footOnly = false, footApproaches = [] } = {}) {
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
    // (seg.foot: a footpath's or a cycleway's tunnel, footTunnelSegments below; solved in a pass of their own,
    // footOnly, with the roads and tracks as what lies beside and over them)
    if ((!seg.rail && !seg.foot && !shouldGenerateDecalRoads(seg.highway, tags)) || !Array.isArray(seg.geometry) || seg.geometry.length < 2) return;
    const xy = toXY(seg.geometry);
    if (isBoredTunnelTag(tags) && !isBridgeRoad(tags)) {
      if (!!seg.foot !== !!footOnly) return;
      parts.push({
        xy, segIndex, half: halfOf(seg), gallery: !seg.foot && isGalleryTag(tags), foot: !!seg.foot, grade: seg.rail ? RAIL_GRADE_CEILING[seg.rail] ?? null : null,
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
  // (a chunk of a chunked level: the parts chained as the whole map's solve has them, each solved tunnel's ways
  // together and apart from the next one's. Chained by what the chunk sees, a track the whole map builds was a
  // branch of one it leaves ("its tunnel was left on the ground"), and a loop's part with no loop in sight was
  // built: Chicago, 2026-12-11. Ways the level has no answer for chain among themselves, as before.)
  // (where a part lies, for a way the whole map built in one place and left in another: its middle)
  // (a part's place for the level's answers: half-way along it by length. Its middle point by count lay 1 m from the
  // start of a 27 m part whose points crowd at one end, on the main tube it branches from, and the part took the
  // main tube's answer: Chicago's East Lower North Water Street, 2026-12-12)
  const partWhere = (p) => {
    const L = pathLength(p.xy); let run = 0; let at = p.xy[0];
    for (let i = 1; i < p.xy.length; i++) {
      const d = fastHypot(p.xy[i][0] - p.xy[i - 1][0], p.xy[i][1] - p.xy[i - 1][1]);
      if (run + d >= L / 2 && d > 0) { const f = (L / 2 - run) / d; at = [p.xy[i - 1][0] + (p.xy[i][0] - p.xy[i - 1][0]) * f, p.xy[i - 1][1] + (p.xy[i][1] - p.xy[i - 1][1]) * f]; break; }
      run += d;
    }
    return levelLatLng(terrainData.bounds, at[0], at[1], terrainData.width * squareSize);
  };
  const groupMemo = new Map();
  const levelGroup = (p) => {
    if (!levelTunnels?.wayGroup || p.osm?.id == null) return null;
    if (!groupMemo.has(p)) groupMemo.set(p, levelTunnels.wayGroup(p.osm.id, partWhere(p)));
    return groupMemo.get(p);
  };
  const groupKeys = [...new Set(parts.map(levelGroup))];
  if (levelTunnels?.wayGroup) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: tunnels${early ? '' : ' (after the bridges)'}: ${parts.length} tunnel part(s) chained in ${groupKeys.filter((g) => g !== null).length} group(s) the level's solve of the whole map names, ${parts.filter((p) => levelGroup(p) === null).length} part(s) it has no answer for chained by themselves.`);
  for (const kind of [false, true]) for (const group of groupKeys) {
    const subset = parts.map((p, i) => i).filter((i) => parts[i].gallery === kind && levelGroup(parts[i]) === group);
    if (!subset.length) continue;
    const res = chainTunnelParts(subset.map((i) => parts[i]));
    const remap = (path) => ({ ...path, idx: path.idx.map((k) => subset[k]) });
    paths.push(...res.paths.map(remap));
    branched.push(...res.branched.map((group) => group.map((k) => subset[k])));
    trees.push(...res.trees.map((tr) => ({ main: remap(tr.main), branches: tr.branches.map(remap) })));
  }
  for (const group of early || footOnly ? branched : []) {
    out.skipped.push({ osm: group.map((i) => parts[i].osm), reason: 'branches inside the tunnel (a loop, or ramps off ramps)', length: group.reduce((n, i) => n + pathLength(parts[i].xy), 0) });
  }
  // The road a tunnel end runs on into, followed outwards: the one most in
  // line with the tunnel when several meet there; a bridge gives its deck
  // height instead.
  // (a footpath's underpass: the paths it runs on into, not a road that happens to end at its mouth)
  const approachPool = footOnly ? footApproaches.map((a) => ({ xy: toXY(a.geometry), segIndex: -1, half: a.half, path: true })).filter((a) => a.xy.length >= 2) : others;
  const approachAt = (end, dir) => {
    const near = (p) => fastHypot(p[0] - end[0], p[1] - end[1]) < TUNNEL_TOUCH_M;
    let best = null;
    for (const r of approachPool) {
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
      const next = approachPool.filter((r) => !used.has(r) && !r.bridge && !r.bridgeRoad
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
    if (t.kind === 'gallery' || t.foot) return;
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
  // (join: { at: [x, y], z }: the path's first point lies in another tunnel's wall, at that road height: a side
  // tunnel leaving a tube. No portal there, as at a map's edge)
  const solvePath = (path, join = null) => {
    const key = path.idx.join(',') + (join ? ':side' : '');
    if (done.has(key)) return undefined;   // solved (or left out) in the first phase
    const xy = path.xy;
    const half = Math.max(...path.idx.map((i) => parts[i].half));
    const n = xy.length;
    const approaches = [join ? null : approachAt(xy[0], dirOut(xy[0], xy[1])), approachAt(xy[n - 1], dirOut(xy[n - 1], xy[n - 2]))];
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
    const levelVerdict = levelTunnels?.verdictForWays ? levelTunnels.verdictForWays(path.idx.map((i) => parts[i].osm?.id), path.idx.map((i) => partWhere(parts[i]))) : null;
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
    let freeZ = levelTunnels ? [planZ(bore[0]), planZ(bore[bore.length - 1])] : null;
    if (join) freeZ = [join.z, freeZ?.[1] ?? null];
    const isFreeEndHere = join ? (x, y) => isFreeEnd(x, y) || fastHypot(x - join.at[0], y - join.at[1]) < 0.5 : isFreeEnd;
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
    const levelTube = levelVerdict?.built && levelTunnels?.solvedTubeForWays ? (x, y) => {
      const ws = terrainData.width * squareSize; const ll = levelLatLng(terrainData.bounds, x, y, ws);
      return levelTunnels.solvedTubeForWays(wayIds, ll.lat, ll.lng);
    } : null;
    const heldZ = levelZ ? (x, y) => levelZ(x, y) ?? (knownZ ? knownZ(x, y) : null) : knownZ;
    const levelMode = levelVerdict?.built ? (levelVerdict.kind === 'cutcover' ? true : levelVerdict.low ? 'low' : false) : undefined;
    const t = solveTunnel({ xy: bore, half, gallery, ...(path.idx.some((i) => parts[i].foot) ? { foot: true } : {}), ...(railGrade > 0 ? { grade: railGrade } : {}), ...(maxheights.length ? { maxheight: Math.min(...maxheights) } : {}) }, { groundAt, approaches, isFreeEnd: isFreeEndHere, squareSize, streetsOver, overStreets, raw: !shape && !terrainData?.coarseElevation, knownZ: heldZ, freeZ, levelMode, levelTube });
    if (levelZ) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: tunnel ${osm.map((o) => o.name || o.id).filter(Boolean).slice(0, 2).join(' / ') || '(unnamed)'}: ${levelHeld.size} station(s) at the height of the level's own solve of the whole tunnel (asked for as ${levelMode === true ? 'cut and cover' : levelMode === 'low' ? 'a low box' : 'a bore'}; came out ${t.ok ? (t.kind === 'cutcover' ? 'cut and cover' : t.low ? 'a low box' : 'a bore') : `unbuilt: ${t.reason}${t.askedReason ? `; as asked: ${t.askedReason}` : ''}`}).`);
    if (freeZ && (freeZ[0] !== null || freeZ[1] !== null)) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: tunnel ${osm.map((o) => o.name || o.id).filter(Boolean).slice(0, 2).join(' / ') || '(unnamed)'}: ${freeZ.filter((v) => v !== null).length} end(s) cut by this chunk's grid take the level's own line for the tunnel (${freeZ.map((v) => (v === null ? 'its own end' : `${(v + terrainData.minHeight).toFixed(1)} m`)).join(', ')}).`);
    if (knownZ) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: tunnel ${osm.map((o) => o.name || o.id).filter(Boolean).slice(0, 2).join(' / ') || '(unnamed)'}: ${t.ok ? (t.seam ? `${t.seam.held} station(s) where the finished neighbours have the say at their heights, its own line moved by up to ${t.seam.shift.toFixed(2)} m to meet them` : 'no station in the seam\'s band on a road the neighbours handed on') : `left on the ground (${t.reason})`}${seamSeen.size ? `; the neighbours have this road as: ${[...seamSeen.keys()].map((k) => { const [from, kind] = k.split(':'); return `chunk ${from} ${kind === 'open' ? 'in the open' : `a ${kind} tunnel`}`; }).join(', ')}` : ''}.`);
    // (a chunked level: the whole map built these ways as a tunnel, but its line reaches none of this part's
    // stations: the tube is elsewhere along the ways, a neighbouring chunk's, and this part is the stretch of them
    // the whole map has in the open, past the tunnel's end. On the ground here too, whatever this part alone would
    // come to. Chicago's Metra tracks south of Randolph Street: the tunnel's line starts 72 m north of the chunk's
    // edge, the chunk's own stretch of the same ways is open track, and its log called that a mismatch.)
    // (not a track the whole map took into a wider neighbour's tube: its line there is the neighbour's, some metres
    // beside this track all along, and the chunk builds it as before. Chicago's third track south of Union Station.)
    // (... and a part beside the stretch of the whole map's line that is itself in the open, its approach cutting: a
    // crossover between two tracks in the trench before their tube, Chicago's Metra tracks at Randolph Street)
    const pastLevelLine = () => {
      if (!levelTunnels?.solvedPlaceForWays) return false;
      const ws = terrainData.width * squareSize;
      return bore.every(([x, y]) => { const ll = levelLatLng(terrainData.bounds, x, y, ws); const r = levelTunnels.solvedPlaceForWays(wayIds, ll.lat, ll.lng); return !r || r.beyond || r.d > LEVEL_LINE_BESIDE_M || r.tube === false; });
    };
    if (levelZ && levelVerdict?.built && !join && levelHeld.size === 0 && pastLevelLine()) {
      const reason = `outside the whole map's tube: its line reaches none of this part's stations, or runs in its open cutting beside them (this part alone: ${t.ok ? `a ${t.kind} tunnel of ${Math.round(t.tubeLength ?? t.length)} m` : t.reason}); on the ground here, as in the whole map`;
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: tunnel ${osm.map((o) => o.name || o.id).filter(Boolean).slice(0, 2).join(' / ') || '(unnamed)'}: ${reason}.`);
      out.skipped.push({ osm, reason, length: pathLength(xy) }); return null;
    }
    // (a part that cannot be built here and lies wholly in this chunk's margin: the level keeps nothing of it from
    // this chunk, the chunk that owns the place builds it; no mismatch. Chicago's crossover between the Metra tracks
    // at Randolph Street: 47 m of it in the south-east chunk's margin, beside the tube its owner builds it into)
    const inMargin = !t.ok && typeof chunkOwns === 'function' && !bore.some(([x, y]) => chunkOwns(x, y));
    if (levelVerdict?.built) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: tunnel ${osm.map((o) => o.name || o.id).filter(Boolean).slice(0, 2).join(' / ') || '(unnamed)'}: the level's verdict for the whole tunnel is built (${levelVerdict.kind}); ${t.ok ? `built here too (${t.kind})` : inMargin ? `this chunk's part cannot be built (${t.reason}), and all of it lies in this chunk's margin, outside its core: nothing of it is kept from this chunk, the chunk that owns the place builds it` : `this chunk's part cannot be built (${t.reason}): left on the ground here, a mismatch with the level`}.`);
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
    if (path.idx.some((i) => parts[i].foot)) t.foot = true;
    t.approachKinds = approaches.map((a) => (!a ? null : Number.isFinite(a.deckZ) ? `bridge (${(a.rock || []).length} rock pts)` : a.onBridge ? 'bridge (deck solved later)' : `road ${Math.round(pathLength(a.xy))} m`));
    t.key = `t${String(out.tunnels.length + 1).padStart(3, '0')}`;
    t.groundBefore = t.line.map((p) => p.g);
    t.branches = [];
    Object.defineProperty(t, 'sourcePath', { value: { xy, half, segs: path.idx.map((i) => parts[i].segIndex) }, enumerable: false });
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
      const widthsBefore = t.line.map((q) => [q.wl, q.wr]);
      const res = absorbBranch(t, { xy: full, half, tunnelLength }, { groundAt });
      // (a side tunnel that leaves the tube: a bore of its own from the tube's wall, the wall opened for it)
      if (!res.ok && /a bore of its own/.test(res.reason)) {
        // (the bay the failed try had begun: undone, the side tunnel's own bay in its place)
        t.line.forEach((q, i) => { [q.wl, q.wr] = widthsBefore[i]; });
        const plan = sideTunnelStart(t, xy, half);
        const side = plan ? solvePath({ idx: branch.idx, xy: plan.xy }, { at: plan.xy[0], z: plan.z }) : null;
        if (side) {
          for (const [i, key, w] of plan.widen) t.line[i][key] = Math.max(t.line[i][key] ?? t.W, w);
          t.maxExtra = Math.max(0, ...t.line.map((q) => Math.max(q.wl ?? t.W, q.wr ?? t.W) - t.W));
          (t.sideOpenings ||= []).push(plan.opening);
          side.joins = t.key;
          Object.defineProperty(side, 'joinsOf', { value: t, enumerable: false, configurable: true, writable: true });
          console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Side tunnel: ${osm.map((o) => o.name || o.id).filter(Boolean).slice(0, 2).join(' / ') || '(unnamed)'} leaves ${t.key}'s tube ${plan.inside.toFixed(0)} m from their junction: a bore of its own from the tube's wall (${side.tubeLength.toFixed(0)} m, ${side.kind}), the tube widened beside it over ${plan.widen.length} station(s) (a bay), the bay's end wall on its ${plan.opening.side > 0 ? 'right' : 'left'} opened for it (${((plan.opening.f1 - plan.opening.f0) * 100).toFixed(0)} % of that panel).`);
          continue;
        }
        console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Side tunnel: ${osm.map((o) => o.name || o.id).filter(Boolean).slice(0, 2).join(' / ') || '(unnamed)'} leaves ${t.key}'s tube but ${plan ? 'could not be bored on its own' : 'leaves it too squarely for a bay (or the bay would be too wide)'}: left on the ground.`);
        if (plan && side === null) continue;   // (solvePath has noted why)
      }
      if (!res.ok) { out.skipped.push({ osm, reason: res.reason, length: tunnelLength }); continue; }
      t.osm.push(...osm);
      t.branches.push({ osm, absorbed: res.absorbed, trench: res.trench });
      for (const i of branch.idx) out.bySeg.set(parts[i].segIndex, t);
    }
  }
  // Tunnels side by side whose tubes would cut into each other are one tube: the shorter one a branch in the longer
  // one's, widened for it (beamngTunnels.js tubesCollide). Three single-track rail tunnels 5 to 14 m apart under one
  // deck, each solved alone, came out as a bore and two boxes 2 m apart in height standing in each other, a
  // headwall across a neighbour's track (Chicago Subdivision south of Union Station, 2026-12-11).
  {
    const live = out.tunnels.filter((t) => t.kind !== 'gallery' && t.sourcePath).sort((a, b) => b.tubeLength - a.tubeLength);
    const names = (t) => t.osm.map((o) => o?.name || o?.id).filter(Boolean).slice(0, 2).join(' / ') || '(unnamed)';
    let joined = 0;
    for (let bi = live.length - 1; bi > 0; bi--) {
      const B = live[bi];
      for (let ai = 0; ai < bi; ai++) {
        const A = live[ai];
        // (a side tunnel starts in its tunnel's wall by design)
        if (!out.tunnels.includes(A) || B.joins || A.joins === B.key || !tubesCollide(A, B)) continue;
        // (b's road on past its own ends, as far as it still runs in a's tube: the same tube there. A track's cover
        // mapped 20 m shorter than its neighbour's does not end in the neighbour's wall)
        const takeIn = ({ xy: own, half }) => {
        // (while it is beside a's line, tube and cuttings, within the widening's reach: it leaves by a's mouth, not
          // through a wall, and runs out through a's cutting, not through its wingwall)
          const inTube = (q) => { const n = nearestOnTunnel(A, q[0], q[1], A.W + ABSORB_MAX_M - half - 2); return !!n && !n.beyond; };
          // (along whatever is drawn there: a road, a track, a tunnel's way that was left on the ground)
          const loose = [...others, ...parts.filter((q) => !out.bySeg.has(q.segIndex))].filter((r) => !r.bridge && !r.bridgeRoad);
          const runOn = (end, before) => {
            const more = []; const used = new Set();
            let tip = end; let heading = dirOut(end, before);
            for (let guard = 0; guard < 40; guard++) {
              let best = null;
              for (const r of loose) {
                if (used.has(r) || r.xy.length < 2) continue;
                // (met at an end, or part-way along: a crossover ends on the track it joins, at a switch)
                let at = -1; let dBest = Math.max(TUNNEL_TOUCH_M, 2.5);
                for (let v = 0; v < r.xy.length; v++) { const d = fastHypot(r.xy[v][0] - tip[0], r.xy[v][1] - tip[1]); if (d < dBest) { dBest = d; at = v; } }
                if (at < 0) continue;
                for (const piece of [r.xy.slice(at), r.xy.slice(0, at + 1).reverse()]) {
                  if (piece.length < 2) continue;
                  const k = Math.min(piece.length - 1, 3); const L = fastHypot(piece[k][0] - piece[0][0], piece[k][1] - piece[0][1]) || 1;
                  const align = ((piece[k][0] - piece[0][0]) * heading[0] + (piece[k][1] - piece[0][1]) * heading[1]) / L;
                  if (align > 0.8 && (!best || align > best.align)) best = { r, piece, align };
                }
              }
              if (!best) break;
              used.add(best.r);
              const pts = best.piece;
              for (let k = 0; k + 1 < pts.length; k++) {
                const L = fastHypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]); const steps = Math.max(1, Math.ceil(L / 2));
                for (let j = 1; j <= steps; j++) {
                  const q = [pts[k][0] + ((pts[k + 1][0] - pts[k][0]) * j) / steps, pts[k][1] + ((pts[k + 1][1] - pts[k][1]) * j) / steps];
                  if (!inTube(q)) return more;
                  more.push(q);
                }
              }
              const n = pts.length; tip = pts[n - 1]; heading = dirOut(pts[n - 1], pts[n - 2]);
            }
            return more;
          };
          const ahead = runOn(own[own.length - 1], own[own.length - 2]); const behind = runOn(own[0], own[1]);
          const xyAll = [...behind.reverse(), ...own, ...ahead];
          // (the drawn ways it ran on along: in a's tube there, whatever ground lies over them. beamngDecalRoads
          // tubeAt puts them on the tube's floor)
          for (const run of [behind, ahead]) if (run.length > 1) Object.defineProperty(A, 'takenIn', { value: [...(A.takenIn || []), run], enumerable: false, configurable: true, writable: true });
  return absorbBranch(A, { xy: xyAll, half, tunnelLength: pathLength(xyAll) }, { groundAt });
        };
        const res = takeIn(B.sourcePath);
        // (and the tunnels b had taken in before: in a's tube now, each on along its own track)
        if (res.ok) for (const src of B.joinedPaths || []) takeIn(src);
        if (!res.ok) { console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Tunnels side by side: ${names(B)} cuts into ${names(A)}'s tube but could not be taken into it (${res.reason}): both stay as they are.`); continue; }
        out.tunnels.splice(out.tunnels.indexOf(B), 1);
        for (const [seg, tt] of [...out.bySeg]) if (tt === B) out.bySeg.set(seg, A);
        A.osm.push(...B.osm);
        A.joinedPaths = [...(A.joinedPaths || []), B.sourcePath, ...(B.joinedPaths || [])];
        A.branches.push({ osm: B.osm, absorbed: res.absorbed, trench: res.trench, beside: true }, ...B.branches);
        joined++;
        console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Tunnels side by side: ${names(B)} (${B.tubeLength.toFixed(0)} m of tube, ${B.kind}) would cut into ${names(A)}'s tube (${A.tubeLength.toFixed(0)} m, ${A.kind}): built as one tube, widened to ${(2 * A.W + (A.maxExtra || 0)).toFixed(1)} m, on ${names(A)}'s line and heights.`);
        break;
      }
    }
    if (!joined) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Tunnels side by side: no two tunnels' tubes cut into each other (${live.length} looked at).`);
  }
  // ramps meeting the approaches in their cuttings, now the tunnels' own
  // ramps are in
  for (const t of out.tunnels) takeSideRamps(t);
  // the other roads beside them: their ground left alone, walls clear of them
  const besides = others.filter((r) => !usedByApproach.has(r) && !absorbedSide.has(r) && !r.bridge && !r.bridgeRoad && !out.bySeg.has(r.segIndex))
    .map((r) => ({ xy: r.xy, half: halfOf(drivableRoads[r.segIndex]) }));
  for (const t of out.tunnels) if (t.kind !== 'gallery') fitBesideRoads(t, besides, groundAt, out.tunnels);
  {
    const n = out.tunnels.filter((t) => t.besideTunnels);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Tunnels side by side: ${n.length ? `${n.length} tunnel(s) pull their headwall or wingwalls in to keep clear of a neighbouring tunnel's tube (${n.map((t) => `${t.osm?.[0]?.name || t.osm?.[0]?.id || '?'}: ${t.besideTunnels} station(s)`).slice(0, 12).join('; ')})` : 'no tunnel has another one within its headwall\'s or wingwalls\' reach'}.`);
  }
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
  const nearTaken = (t, x, y) => t.takenIn.some((run) => {
    for (let i = 0; i + 1 < run.length; i++) {
      const a = run[i]; const b = run[i + 1]; const ux = b[0] - a[0]; const uy = b[1] - a[1]; const L2 = ux * ux + uy * uy;
      const f = L2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * ux + (y - a[1]) * uy) / L2)) : 0;
      if (fastHypot(a[0] + ux * f - x, a[1] + uy * f - y) < 8) return true;
    }
    return false;
  });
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
            // (as wide as the tube is there: a tube widened for the tracks beside it had the ground over its widening
            // dug down to those tracks by the roads' composition, the hillside open into the tube 40 m from its mouth)
            const onWide = t.portals[0] || t.portals[1] ? nearestOnTunnel(t, x, y, Math.max(t.headHalf, t.W + (t.maxExtra || 0) + 1)) : null;
            const on = onWide && Math.abs(onWide.d) <= Math.max(t.headHalf, t.W + extraAt(t, t.line[onWide.i], Math.sign(onWide.d) || 1) + 1) ? onWide : null;
            // (and the height its inside spans, floor to roof top: no other road's surface is composed in there.
            // A track along the Axenstrasse's gallery, at the survey's picture of its roof, was laid 4.5 m over
            // the road inside it)
            const span = (z, top) => { const s = out.inside.get(idx); out.inside.set(idx, s ? [Math.min(s[0], z - 0.3), Math.max(s[1], top + 0.3)] : [z - 0.3, top + 0.3]); };
            // (galleries and a bore's gallery stretches only: open to the side, a road beside them at the survey's height
            // is what ends up inside. A road crossing over a shallow box lower than its roof is a clearance conflict
            // of its own (the D 902 over the D 87A's box): composed as before)
            // (... and a way taken into the tube with a neighbouring tunnel's track: its surface is the tube's floor,
            // not ground to dig down to. Composed, it cut a slot through the hill into the tube along that track)
            if (on && on.into >= 0 && !on.beyond) { out.tube.add(idx); if (t.arcades?.some((ar) => on.s >= ar.s0 && on.s <= ar.s1)) span(on.z, on.z + GALLERY_TOP_M); else if (t.takenIn && nearTaken(t, x, y)) span(on.z - 1.5, on.z + t.crown + 1); }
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
