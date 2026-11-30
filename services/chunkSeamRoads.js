// A chunked level's roads across its seams (services/chunkedExport.js). Each chunk solves its roads' heights on its
// own cut of the road network: a ramp, a bridge's approach or a tunnel seen whole by one chunk and cut short by the
// next came out metres apart (measured: 6 m inside the kept part of a chunk in Oslo, 2026-11-23). So a finished
// chunk hands its solved road heights on, and the next chunk's solver takes them as fixed where the finished chunk
// has the say (the part it keeps): the roads then leave the seam at the neighbour's heights and grades.
//
// Heights are absolute metres, positions the chunk's own metres (x east, y north, from its centre).

const CELL_M = 8;
// The neighbours fix a road only in the part they keep (their say 1), not in the band where the ground eases from
// theirs to this chunk's: a chunk has seen at least its whole margin of road beyond its kept part, but only a stub of
// what lies in the band (a tunnel seen for 14 m was left on the ground, and the next chunk, shown 500 m of it, had
// to follow).
export const SEAM_SAY = 0.999;
export const SEAM_ROAD_REACH_M = 1.5;
export const SEAM_HELD_REACH_M = 10;     // a road's lines and gutters lie this near its middle line
export const SEAM_HELD_DZ_M = 0.3;

/**
 * Whether a neighbour's height for a road binds at a point where its say is `weight`: in the part it keeps, always;
 * a road it built a tunnel on, wherever it handed the road on. A tunnel's model belongs to the chunk that holds its
 * middle and runs on past the seam to that chunk's own edge (pieces of up to 250 m): the next chunk's road has to be
 * inside that tube. (Seen in game, Oslo 2026-11-23: the neighbour's tube ran level 35 m past the seam while the
 * next chunk's road climbed 7 % through its roof.)
 */
export const seamHolds = (hit, weight) => !!hit && (weight >= SEAM_SAY || !!hit.tunnel);   // a station takes a neighbour's height from the same road this near in plan

/**
 * What a finished chunk hands on: its solved roads as [{ wayId, tunnel, x, y, z (absolute) }], from the structure
 * solver's graph and profile. minHeight: the datum the solver's heights are over; tunnelKind(edge) -> the kind of
 * tunnel the chunk built on it ('' for none).
 */
export function seamRoadsOut(graph, minHeight, tunnelKind = () => '') {
  const z = graph?.profile?.z; if (!z || !Array.isArray(graph.edges)) return [];
  const out = [];
  graph.edges.forEach((e, k) => {
    if (e.wayId == null || !z[k] || e.s.length < 2) return;
    const zz = new Float64Array(e.s.length);
    for (let i = 0; i < zz.length; i++) zz[i] = z[k][i] + minHeight;
    out.push({ wayId: e.wayId, tunnel: tunnelKind(e) || '', rail: !!e.rail, x: Float64Array.from(e.x), y: Float64Array.from(e.y), z: zz });
  });
  return out;
}

/**
 * The finished neighbours' road heights as this chunk sees them: { at(wayId, x, y) -> { z, tunnel, from (the neighbour's key) } | null, heldAt(x, y, z), roads,
 * stations }, or null when no finished chunk hands any on. neighbours: [{ key, roads (seamRoadsOut), owns(x, y) (whether that neighbour keeps the ground at a point of this
 * chunk), dx, dy (the
 * neighbour's centre from this chunk's, metres) }]. A road's height at a point is read between the neighbour's two
 * stations on the same OSM way nearest it, within `reach` in plan.
 */
export function seamRoadLookup(neighbours, reach = SEAM_ROAD_REACH_M) {
  const grid = new Map(); let stations = 0; let roads = 0;
  const key = (cx, cy) => cx * 73856093 ^ cy * 19349663;
  for (const nb of neighbours) {
    for (const r of nb.roads || []) {
      roads++;
      const road = { wayId: r.wayId, base: String(r.wayId).split('~')[0], tunnel: r.tunnel, from: nb.key ?? '', owns: nb.owns || null, z: r.z, x: Float64Array.from(r.x, (v) => v + nb.dx), y: Float64Array.from(r.y, (v) => v + nb.dy) };
      for (let i = 0; i < road.x.length; i++) {
        const k = key(Math.floor(road.x[i] / CELL_M), Math.floor(road.y[i] / CELL_M));
        let l = grid.get(k); if (!l) { l = []; grid.set(k, l); }
        l.push(road, i); stations++;
      }
    }
  }
  if (!stations) return null;
  // (a point against one piece of a road: its distance and the height there)
  const onPiece = (road, i, x, y) => {
    const ax = road.x[i]; const ay = road.y[i]; const bx = road.x[i + 1]; const by = road.y[i + 1];
    const ux = bx - ax; const uy = by - ay; const L2 = ux * ux + uy * uy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * ux + (y - ay) * uy) / L2)) : 0;
    const px = ax + ux * t; const py = ay + uy * t;
    return [(px - x) ** 2 + (py - y) ** 2, road.z[i] + (road.z[i + 1] - road.z[i]) * t];
  };
  // (a way's own id: the footprint clip names the pieces it cuts a line into "<id>~<k>", numbered per chunk
  // (footprintClip.js), so a road cut in two in one chunk and whole in its neighbour had different ids either side and
  // was never pinned, each chunk solving it alone (review 2026-11-30). Matched by the id before "~"; the place decides
  // which piece)
  const baseId = (id) => { const s = String(id); const k = s.indexOf('~'); return k < 0 ? s : s.slice(0, k); };
  const at = (wayId0, x, y) => {
    if (wayId0 == null) return null;
    const wayId = baseId(wayId0);
    const cx = Math.floor(x / CELL_M); const cy = Math.floor(y / CELL_M);
    // (several finished chunks can hold the same stretch: each saw it, most of them in their margin only. The one
    // that keeps the ground at this point has the say; a copy from another's margin is taken only when the keeper
    // hands on no such road. Any copy was taken, whichever came last: 4.2 m off at a join of three chunks.)
    let best = reach * reach; let hit = null; let bestOwn = reach * reach; let own = null;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const l = grid.get(key(cx + dx, cy + dy)); if (!l) continue;
      for (let j = 0; j < l.length; j += 2) {
        const road = l[j]; if (road.base !== wayId) continue;
        const i = l[j + 1];
        const keeper = !!road.owns && road.owns(x, y);
        for (const k of [i - 1, i]) {
          if (k < 0 || k + 1 >= road.x.length) continue;
          const [d, z] = onPiece(road, k, x, y);
          if (keeper) { if (d <= bestOwn) { bestOwn = d; own = { z, tunnel: road.tunnel, from: road.from }; } }
          else if (d <= best) { best = d; hit = { z, tunnel: road.tunnel, from: road.from }; }
        }
      }
    }
    return own || hit;
  };
  /**
   * Whether a neighbour's road stands at height z (absolute) within `within` metres of (x, y) in plan: what is
   * there is then already at the neighbour's height (a solved road, the gutter along it), and is not moved again.
   */
  const heldAt = (x, y, z, within = SEAM_HELD_REACH_M, dz = SEAM_HELD_DZ_M) => {
    const cx = Math.floor(x / CELL_M); const cy = Math.floor(y / CELL_M); const r = Math.ceil(within / CELL_M);
    for (let ax = -r; ax <= r; ax++) for (let ay = -r; ay <= r; ay++) {
      const l = grid.get(key(cx + ax, cy + ay)); if (!l) continue;
      for (let j = 0; j < l.length; j += 2) {
        const road = l[j]; const i = l[j + 1];
        if (Math.abs(road.z[i] - z) <= dz && (road.x[i] - x) ** 2 + (road.y[i] - y) ** 2 <= within * within) return true;
      }
    }
    return false;
  };
  return { at, heldAt, roads, stations };
}

/**
 * The solver's pins from the neighbours: [[edge, station, z]...] for this chunk's graph stations where the
 * neighbours have the say (weightAt(x, y) = 1: the part they keep) and hand on a height for the same
 * road. minHeight: this chunk's solver datum. Returns { pins, edges (how many edges
 * they are on) }.
 */
export function seamRoadPins(graph, lookup, weightAt, minHeight) {
  const pins = []; const edges = new Set();
  if (!lookup || !graph?.edges) return { pins, edges: 0 };
  graph.edges.forEach((e, k) => {
    if (e.wayId == null) return;
    for (let i = 0; i < e.s.length; i++) {
      const h = lookup.at(e.wayId, e.x[i], e.y[i]); if (!h) continue;
      if (!seamHolds(h, weightAt(e.x[i], e.y[i]))) continue;
      pins.push([k, i, h.z - minHeight]); edges.add(k);
    }
  });
  return { pins, edges: edges.size };
}
