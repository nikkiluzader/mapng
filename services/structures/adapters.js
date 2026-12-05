// Structure solver, stage G: the solver's results in the shapes the level
// builders already take (refs/output/bridge-tunnel-plan.md).
//
//   decksFromSolver: deck stretches -> bridge decks ({ parts: [{ xy, z, half,
//     layer, structure, osm }] }) for buildDeckGeometry / generateBridgeDAEs
//   applySolvedHeights: every road decal's node heights from the solved
//     profile; decals over a deck project onto objects
// Nothing here knows about any place.

import { structureDepth } from '../beamngBridges.js';

/**
 * Bridge decks from the classified graph: every deck stretch is a part;
 * parts meeting at a node (deck end to deck end) form one deck.
 */
export function decksFromSolver(graph) {
  const { edges } = graph;
  const z = graph.profile?.z;
  const segs = (graph.classes?.segments || []).filter((s) => s.kind === 'deck' && s.i1 > s.i0);
  if (!z || !segs.length) return [];
  // union-find over deck stretches joined at nodes
  const parent = segs.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const atNode = new Map();
  segs.forEach((s, idx) => {
    const e = edges[s.edge];
    if (s.i0 === 0 && e.from !== undefined) (atNode.get(e.from) || atNode.set(e.from, []).get(e.from)).push(idx);
    if (s.i1 === e.s.length - 1 && e.to !== undefined) (atNode.get(e.to) || atNode.set(e.to, []).get(e.to)).push(idx);
  });
  for (const list of atNode.values()) for (let i = 1; i < list.length; i++) parent[find(list[i])] = find(list[0]);
  const decks = new Map();
  segs.forEach((s, idx) => {
    const e = edges[s.edge];
    const xy = []; const zz = [];
    // (a railway's deck carries its track: the deck's top is the formation,
    // the track's depth under the top of the rail, e.drop: services/railways.js)
    for (let i = s.i0; i <= s.i1; i++) { xy.push([e.x[i], e.y[i]]); zz.push(z[s.edge][i] - (e.drop ? e.drop[i] : 0)); }
    // the lowest gap over a road crossing under it: thinner there, as the plain decks (structureDepth)
    let minGap = Infinity;
    for (const c of graph.crossings?.crossings || []) {
      const up = c[c.upper]; const low = c[c.upper === 'a' ? 'b' : 'a'];
      const at = up.i + up.f;
      if (up.edge !== s.edge || at < s.i0 || at > s.i1) continue;
      const zUp = z[s.edge][up.i] + (z[s.edge][Math.min(up.i + 1, z[s.edge].length - 1)] - z[s.edge][up.i]) * up.f - (e.drop ? e.drop[up.i] : 0);
      const zl = z[low.edge]; const zLow = zl[low.i] + (zl[Math.min(low.i + 1, zl.length - 1)] - zl[low.i]) * low.f;
      minGap = Math.min(minGap, zUp - zLow);
    }
    const part = {
      xy, z: zz, half: e.half, layer: Math.max(1, e.layer || 0), structure: e.structure || undefined,
      ...(Number.isFinite(minGap) ? { minGap, depth: structureDepth(minGap) } : {}),
      paint: e.paint || undefined, bridgeKind: e.bridgeKind || undefined, movable: e.movable || undefined, wikidata: e.wikidata || undefined,
      osm: { id: e.wayId ?? null, name: null, highway: e.highway || null, surface: e.surface || null },
      ...(e.rail ? { rail: e.rail } : {}),
      edge: s.edge, s0: s.s0, s1: s.s1,
    };
    const root = find(idx);
    if (!decks.has(root)) decks.set(root, { parts: [] });
    decks.get(root).parts.push(part);
  });
  const out = [...decks.values()];
  let index = 0;
  for (const deck of out) for (const part of deck.parts) part.index = index++;
  return out;
}

/**
 * The roads a deck's piers must keep off: every stretch of the solved graph
 * that is not a deck, as [[x, y, z]...] lines carrying their half width.
 */
export function roadLinesFromSolver(graph) {
  const { edges } = graph;
  const z = graph.profile?.z;
  if (!z) return [];
  const kindOf = edges.map((e) => new Array(e.s.length).fill('ground'));
  for (const seg of graph.classes?.segments || []) for (let i = seg.i0; i <= seg.i1; i++) kindOf[seg.edge][i] = seg.kind;
  const lines = [];
  edges.forEach((e, k) => {
    let line = null;
    for (let i = 0; i < e.s.length; i++) {
      if (kindOf[k][i] === 'deck') { line = null; continue; }
      if (!line) { line = []; line.half = e.half; lines.push(line); }
      line.push([e.x[i], e.y[i], z[k][i]]);
    }
  });
  return lines.filter((l) => l.length >= 2);
}

/**
 * The solved road surface of drivable segment `seg` at world (x, y): the
 * profile height at the nearest point of that road's graph edges, as
 * applySolvedHeights puts its decals (a deck's top, a levelled road's
 * grade), or null when the graph has no such road. The carriageways keep
 * the heights they were laid at; this is the height drawn.
 */
export function solvedHeightAt(graph, seg, x, y) {
  const z = graph?.profile?.z;
  const edges = graph?.edges;
  if (!z || !Array.isArray(edges)) return null;
  let best = Infinity; let bz = null;
  edges.forEach((e, k) => {
    if (e.seg !== seg || !z[k]) return;
    for (let j = 0; j + 1 < e.s.length; j++) {
      const vx = e.x[j + 1] - e.x[j]; const vy = e.y[j + 1] - e.y[j]; const L2 = vx * vx + vy * vy || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - e.x[j]) * vx + (y - e.y[j]) * vy) / L2));
      const dd = (e.x[j] + vx * t - x) ** 2 + (e.y[j] + vy * t - y) ** 2;
      if (dd < best) { best = dd; bz = z[k][j] + (z[k][j + 1] - z[k][j]) * t; }
    }
  });
  return Number.isFinite(bz) ? bz : null;
}

const TRACK_JUMP_M = 4;   // a node this much farther from its station than its decal's nearest so far: look wider
/**
 * Set every road decal's node heights from the solved profile: each node to
 * the nearest station of its road's graph edges. A decal with any node on a
 * deck stretch projects onto objects (the deck). Decals carry their road
 * as the non-serialized __owner (the drivable segment index); skipOwners:
 * owners another builder places (today's tunnels until stage G covers them).
 * Returns { decals, nodes } changed.
 */
// groundOnly: only stations on the ground (ground, embankment, cutting) are moved; the rest keep their height (the
// carriageways the sidewalks read). Those within NEAR_DECK_M of a deck station are counted (nearDeck: how many, how far
// they moved). holdNearDeck keeps them where they were laid, as before 2026-12-04: a lifted sidewalk overhung the
// approach's fill and wing walls, both built for the road alone (the deck car park, 2026-11-27); held, the sidewalks
// sat up to 5 m under the road on 30 m data. The fill and the walls now reach past the sidewalks (e.walk).
const NEAR_DECK_M = 40;
export function applySolvedHeights(groups, graph, { deckLift = 0.02, skipOwners = null, groundOnly = false, holdNearDeck = false } = {}) {
  const { edges } = graph;
  const z = graph.profile?.z;
  if (!z) return { decals: 0, nodes: 0 };
  const kindOf = edges.map((e) => new Array(e.s.length).fill('ground'));
  for (const seg of graph.classes?.segments || []) for (let i = seg.i0; i <= seg.i1; i++) kindOf[seg.edge][i] = seg.kind;
  const bySeg = new Map();
  edges.forEach((e, k) => { if (!bySeg.has(e.seg)) bySeg.set(e.seg, []); bySeg.get(e.seg).push(k); });
  // (groundOnly: the deck stations in a grid, for the distance test)
  let nearDeck = null;
  if (groundOnly) {
    const CELL = NEAR_DECK_M; const grid = new Map();
    edges.forEach((e, k) => { for (let i = 0; i < e.s.length; i++) if (kindOf[k][i] === 'deck') { const key = `${Math.floor(e.x[i] / CELL)},${Math.floor(e.y[i] / CELL)}`; if (!grid.has(key)) grid.set(key, []); grid.get(key).push(e.x[i], e.y[i]); } });
    nearDeck = (x, y) => {
      const cx = Math.floor(x / CELL); const cy = Math.floor(y / CELL);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const l = grid.get(`${cx + dx},${cy + dy}`); if (l) for (let q = 0; q < l.length; q += 2) if ((l[q] - x) ** 2 + (l[q + 1] - y) ** 2 < NEAR_DECK_M * NEAR_DECK_M) return true; }
      return false;
    };
  }
  let decals = 0; let nodes = 0;
  // (groundOnly: the nodes on the ground near a deck, and how far they were from the solved road)
  const heldNearDeck = { nodes: 0, maxGap: 0, over05: 0, pts: [], moved: [] };
  // a grass / dirt edge blend hangs past the deck: clipped over objects it
  // smears down the parapets and walls (and over a stacked deck under it),
  // so its stretches on a deck are left off (as today's builder does)
  const cutEdges = [];
  for (const g of groups || []) {
    for (const d of g.__items || []) {
      if (d.__owner === undefined || !Array.isArray(d.nodes)) continue;
      // (roads another builder owns, today's tunnels, keep their heights)
      if (skipOwners?.has(d.__owner)) continue;
      const pieces = bySeg.get(d.__owner);
      if (!pieces) continue;
      let onDeck = false;
      const edgeBlend = typeof d.__layer === 'string' && d.__layer.startsWith('edge_');
      const deckNode = edgeBlend ? new Uint8Array(d.nodes.length) : null;
      let ni = -1;
      // nodes run along the stations: search near the last match first
      let lastK = -1; let lastI = 0; let nearD = Infinity;
      const scan = (k, from, to, acc, node) => {
        const e = edges[k];
        for (let i = Math.max(0, from); i <= Math.min(e.s.length - 1, to); i++) {
          const dd = (e.x[i] - node[0]) ** 2 + (e.y[i] - node[1]) ** 2;
          if (dd < acc.best) { acc.best = dd; acc.k = k; acc.i = i; }
        }
      };
      for (const node of d.nodes) {
        ni++;
        const acc = { best: Infinity, k: -1, i: 0 };
        if (lastK >= 0) {
          // track along the road: widen the window only while the best match
          // sits on its edge (layers offset sideways never match closely, so
          // a distance test would rescan the whole road at every node)
          let w = 8;
          for (;;) {
            acc.best = Infinity; scan(lastK, lastI - w, lastI + w, acc, node);
            const n = edges[lastK].s.length;
            const atEdge = (acc.i === Math.max(0, lastI - w) && acc.i > 0) || (acc.i === Math.min(n - 1, lastI + w) && acc.i < n - 1);
            // (or stuck on the arm behind a hairpin: the window's nearest station is a foot on the
            // straight just left, not at its edge, while the road has turned away. A node much
            // farther from its match than this decal's nodes have been (a paint line keeps its
            // offset from the road's line) is on the next arm: on a switchback road whole pieces
            // kept one arm's heights, 45 m under the ground at their far end)
            const jumped = Math.sqrt(acc.best) > nearD + TRACK_JUMP_M;
            if ((!atEdge && !jumped) || w > n) break;
            w *= 2;
          }
          // the end of this piece: the next piece may be nearer
          const n = edges[lastK].s.length;
          if (pieces.length > 1 && (acc.i === 0 || acc.i === n - 1)) for (const k of pieces) if (k !== lastK) scan(k, 0, edges[k].s.length - 1, acc, node);
        } else {
          for (const k of pieces) scan(k, 0, edges[k].s.length - 1, acc, node);
        }
        if (acc.best === Infinity) continue;
        lastK = acc.k; lastI = acc.i; nearD = Math.min(nearD, Math.sqrt(acc.best));
        // interpolate along the station line (snapping 2 m nodes to 4 m
        // stations made stair steps that measured steeper than the profile)
        const e = edges[acc.k]; const zk = z[acc.k];
        let bz = zk[acc.i]; let bk = kindOf[acc.k][acc.i]; let bestD = Infinity;
        for (const j of [acc.i - 1, acc.i]) {
          if (j < 0 || j + 1 >= e.s.length) continue;
          const vx = e.x[j + 1] - e.x[j]; const vy = e.y[j + 1] - e.y[j]; const L2 = vx * vx + vy * vy || 1e-9;
          const t = Math.max(0, Math.min(1, ((node[0] - e.x[j]) * vx + (node[1] - e.y[j]) * vy) / L2));
          const dd = (e.x[j] + vx * t - node[0]) ** 2 + (e.y[j] + vy * t - node[1]) ** 2;
          if (dd < bestD) { bestD = dd; bz = zk[j] + (zk[j + 1] - zk[j]) * t; bk = t < 0.5 ? kindOf[acc.k][j] : kindOf[acc.k][j + 1]; }
        }
        if (groundOnly && ['ground', 'embankment', 'cutting'].includes(bk) && nearDeck(node[0], node[1])) {
          const gap = bz - node[2]; heldNearDeck.nodes++;
          if (Math.abs(gap) > Math.abs(heldNearDeck.maxGap)) heldNearDeck.maxGap = gap;
          if (Math.abs(gap) > 0.5) { heldNearDeck.over05++; if (heldNearDeck.pts.length < 2000) heldNearDeck.pts.push([node[0], node[1], node[2], bz, bk]); }
          if (holdNearDeck) continue;
          // (the node moved, with its laid height and where it sits in its line: checked once the ground is composed)
          if (Math.abs(gap) > 0.05) heldNearDeck.moved.push({ nodes: d.nodes, i: ni, laid: node[2], owner: d.__owner });
        }
        if (groundOnly && !['ground', 'embankment', 'cutting'].includes(bk)) continue;
        node[2] = Math.round((bz + (bk === 'deck' ? deckLift : 0)) * 1000) / 1000;
        // (a dam's crest too: without overObjects the game lays the decal on the terrain)
        if (bk === 'deck' || bk === 'dam') { onDeck = true; if (deckNode) deckNode[ni] = 1; }
        nodes++;
      }
      if (onDeck && edgeBlend) { cutEdges.push([g, d, deckNode]); continue; }
      if (onDeck) d.overObjects = true;
      // (its position with its first node: a decal over a dam's notch kept the
      // ground's height there, 35 m under its road, and drew nowhere near it)
      if (Array.isArray(d.position) && d.nodes[0]) d.position = [d.nodes[0][0], d.nodes[0][1], d.nodes[0][2]];
      decals++;
    }
  }
  for (const [g, d, deckNode] of cutEdges) {
    const runs = [];
    let run = [];
    d.nodes.forEach((node, i) => { if (deckNode[i]) { if (run.length >= 2) runs.push(run); run = []; } else run.push(node); });
    if (run.length >= 2) runs.push(run);
    const at = g.__items.indexOf(d);
    if (at < 0) continue;
    const pieces = runs.map((nodes, k) => {
      const piece = { ...d, nodes, name: runs.length > 1 ? `${d.name}_e${k + 1}` : d.name, persistentId: k === 0 ? d.persistentId : (globalThis.crypto?.randomUUID?.() ?? `${String(d.persistentId).slice(0, -4)}${String(k).padStart(4, '0')}`) };
      if (Array.isArray(piece.position)) piece.position = [nodes[0][0], nodes[0][1], nodes[0][2]];
      for (const key of ['__owner', '__layer']) if (d[key] !== undefined) Object.defineProperty(piece, key, { value: d[key], enumerable: false });
      return piece;
    });
    g.__items.splice(at, 1, ...pieces);
    decals += pieces.length;
  }
  return { decals, nodes, ...(groundOnly ? { nearDeck: { ...heldNearDeck, held: holdNearDeck } } : {}) };
}
