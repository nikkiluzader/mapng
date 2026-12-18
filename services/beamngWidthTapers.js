// Where a road changes width or its lines shift between two pieces: the tapers and the lane-line shares.
// Moved out of exportBeamNGLevel.js unchanged.
import { laneWidthsAcross } from './lanePlacement.js';
import { fastHypot } from './fastMath.js';

/**
 * Create a parallel offset of road nodes in world-space.
 *
 * Input and output node format: [x, y, z, halfWidth].
 */
// Width steps between two ways of one street. Where exactly two ways meet
// end to end, nearly straight on, under one name, and one is drawn wider,
// the wider one narrows to the other over its last WIDTH_TAPER_RUN metres per
// metre of difference (a side), at most WIDTH_TAPER_SHARE of its length.
// ways: [{ name, cls, ref, half, xy: [[x, y]...] } | null] by index (cls: the highway class).
// Returns Map(index -> (x, y, half) => that way's half width at (x, y)).
const WIDTH_TAPER_RUN = 8;

// (faster roads ease a lane drop over far more: the MUTCD merge taper, L = W S^2 / 60 ft under 45 mph and W S above,
// is ~55 m for a 3.6 m lane at 30 mph and ~100 m at 40-50 mph; per metre of narrowing a side, by class. A street's
// width step stays the short curb jog)
const WIDTH_TAPER_RUN_BY_CLASS = { motorway: 50, motorway_link: 30, trunk: 50, trunk_link: 30, primary: 30, primary_link: 20, secondary: 30, secondary_link: 20, tertiary: 20, tertiary_link: 15 };

const WIDTH_TAPER_MIN_M = 3;

const WIDTH_TAPER_SHARE = 0.45;

const WIDTH_TAPER_STEP_M = 0.2;

const SHIFT_TAPER_MIN_M = 0.2;   // a joint shifting sideways more than this, as wide on both sides, is eased

const WIDTH_TAPER_MEET_M = 0.75;

const WIDTH_TAPER_ON_COS = Math.cos((30 * Math.PI) / 180);

// A way's painted-line frame: its edge lines at base +- edge, its centre line at centre (the lanes split by direction).
// (and its lanes: lanes, nF forward on the negative side, oneWay, reverse: for its lane dividers)
// (shares: each lane boundary's share of the way from the right edge line to the left one, k / lanes for equal lanes,
// the mapped lane widths summed where width:lanes is: a taper carried the lines onto equal lanes and they stepped 0.5 to
// 0.7 m at the joint, roads level scene H)
const linesFrame = (w) => ({ base: w.lineBase ?? 0, edge: w.lineEdge ?? w.half, centre: w.lineCentre ?? (w.lineBase ?? 0), lanes: w.lanes || 0, nF: w.nF || 0, oneWay: !!w.oneWay, reverse: !!w.reverse, shares: w.lineShares || null });

const shareOf = (f, k) => (f.shares && f.shares.length === f.lanes + 1 ? f.shares[k] : k / (f.lanes || 1));

/**
 * Each lane boundary's share of the way across the lanes from the right edge (forward lanes on the right, as the
 * painted lines are laid out), k = 0..lanes; the mapped lane widths summed (width:lanes), else null (equal lanes).
 */
export function laneLineShares(tags, counts, at = null) {
  // (the tagged directions' counts and the traffic side: markingLaneCounts' fwd / back / leftHand)
  const across = laneWidthsAcross(tags, { oneway: counts.oneWay, forward: counts.fwd ?? counts.nF, backward: counts.back ?? counts.nB, total: counts.lanes }, !!counts.leftHand, at);
  if (!across || across.length !== counts.lanes) return null;
  return sharesFromAcross(across);
}

/** laneLineShares from the lanes across (laneWidthsAcross, left to right, right-hand order). */
export function sharesFromAcross(across) {
  const fromRight = [...across].reverse().map((l) => l.w);
  const total = fromRight.reduce((a, w) => a + w, 0);
  const out = [0]; let sum = 0;
  for (const w of fromRight) { sum += w; out.push(sum / total); }
  return out;
}

// A lane divider's place in a frame: the k of a dashed line at offset o (its lanes' split, line_sep_k), or 0 when o is
// no divider (an edge line, the centre line).
function dividerIndex(f, o) {
  if (!(f.lanes >= 2)) return 0;
  const w = (2 * f.edge) / f.lanes;
  let r = 0; let best = Infinity;
  for (let k = 1; k < f.lanes; k++) { const d = Math.abs(f.base - f.edge + 2 * f.edge * shareOf(f, k) - o); if (d < best) { best = d; r = k; } }
  if (best > 0.12 * w || (!f.oneWay && r === f.nF)) return 0;
  return r;
}

// Where divider k goes on the next piece (n): its index there, or 0 when its lane ends (the outer lane closes: a
// direction's dividers kept counted from the centre line, a one-way road's from its left edge; lanes drop on the right).
function dividerOnto(f, n, k) {
  if (!(n.lanes >= 2) || n.oneWay !== f.oneWay) return 0;
  if (f.oneWay) {
    const j = f.reverse ? k : f.lanes - k;            // from the left edge
    if (j > n.lanes - 1) return 0;
    return f.reverse ? j : n.lanes - j;
  }
  if (k < f.nF) { const j = f.nF - k; return j <= n.nF - 1 ? n.nF - j : 0; }
  const j = k - f.nF; const nB = n.lanes - n.nF; return j <= nB - 1 ? n.nF + j : 0;
}

/**
 * At which ends of a way the mapper gave the lanes' own widths: { start, end }. width:lanes[:forward|:backward|
 * :both_ways] gives them for the whole way (both ends); with :start or :end, for that end.
 */
export function mappedLaneWidthEnds(tags = {}) {
  const out = { start: false, end: false };
  for (const k of Object.keys(tags || {})) {
    const m = /^width:lanes(?::(?:forward|backward|both_ways))?(?::(start|end))?$/.exec(k);
    if (!m || !String(tags[k] || '').trim()) continue;
    if (m[1]) out[m[1]] = true; else { out.start = true; out.end = true; }
  }
  return out;
}

export function findWidthTapers(ways, { crossedAt = null, onMapped = null, onWiden = null, onChain = null } = {}) {
  // (ends met by where they lie, not their node keys: two ways sharing an
  // OSM node came out under different keys, and the step stayed)
  const ends = [];
  const grid = new Map();
  const lengthOf = (xy) => xy.reduce((sum, q, i) => (i ? sum + fastHypot(q[0] - xy[i - 1][0], q[1] - xy[i - 1][1]) : 0), 0);
  ways.forEach((w, k) => {
    if (!w || w.xy.length < 2) return;
    const n = w.xy.length;
    for (const [p, q, atStart] of [[w.xy[0], w.xy[1], true], [w.xy[n - 1], w.xy[n - 2], false]]) {
      const L = fastHypot(q[0] - p[0], q[1] - p[1]) || 1;
      const end = { k, atStart, p, out: [(q[0] - p[0]) / L, (q[1] - p[1]) / L] };
      const cx = Math.floor(p[0] / WIDTH_TAPER_MEET_M); const cy = Math.floor(p[1] / WIDTH_TAPER_MEET_M);
      let joint = null;
      for (let dx = -1; dx <= 1 && !joint; dx++) {
        for (let dy = -1; dy <= 1 && !joint; dy++) {
          joint = (grid.get(`${cx + dx},${cy + dy}`) || []).find((j) => fastHypot(j[0].p[0] - p[0], j[0].p[1] - p[1]) < WIDTH_TAPER_MEET_M) || null;
        }
      }
      if (joint) { joint.push(end); continue; }
      joint = [end]; ends.push(joint);
      const key = `${cx},${cy}`;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(joint);
    }
  });
  const plans = new Map();   // k -> [{ atStart, to, run, d0 }]
  const jointOfEnd = new Map();   // 'k:atStart' -> the joint's ends
  for (const list of ends) for (const e of list) jointOfEnd.set(`${e.k}:${e.atStart}`, list);
  // The pieces a taper runs on through, behind the piece carrying it (first): the next pieces of the same road, met end
  // to end and straight on, as wide and with the same lines, until `wanted` metres fit. Returns [{ k, atStart, d0, sign }]
  // (atStart: the end facing the joint; d0: metres from the joint to that end; sign: its left against first's).
  // A piece is cut where a side road or a driveway meets it and where its tags change, so the piece at a joint can be
  // a few metres long: 4 m of narrowing was squeezed into 5 m, and a 3.8 m piece lost 3 m of width in 1.8 m, its lines
  // turning 65 degrees (thecoachtoma, Discord 2026-12-14, V. Kreves pr. and Pramones pr.).
  const chainBehind = (first, wanted) => {
    const out = []; let cur = first; let d0 = 0; let sign = 1;
    for (let guard = 0; guard < 12; guard++) {
      const len = lengthOf(ways[cur.k].xy);
      if (d0 + WIDTH_TAPER_SHARE * len >= wanted) break;
      const far = { k: cur.k, atStart: !cur.atStart };
      const joint = jointOfEnd.get(`${far.k}:${far.atStart}`);
      if (!joint || joint.length !== 2) break;
      const me = joint.find((e) => e.k === far.k && e.atStart === far.atStart); const nx = joint.find((e) => e !== me);
      if (!me || !nx || nx.k === first.k || out.some((c) => c.k === nx.k)) break;
      const wm = ways[me.k]; const wn = ways[nx.k];
      const same = (wm.name && wm.name === wn.name) || (!wm.name && !wn.name && wm.cls && wm.cls === wn.cls) || (wm.ref && wm.ref === wn.ref);
      if (!same || me.out[0] * nx.out[0] + me.out[1] * nx.out[1] > -WIDTH_TAPER_ON_COS) break;
      const am = atEnd(me); const an = atEnd(nx);
      if (Math.abs(am.half - an.half) >= WIDTH_TAPER_STEP_M || (am.lanes || 0) !== (an.lanes || 0) || !!am.oneWay !== !!an.oneWay) break;
      const sm = sideOf(me); const sn = sideOf(nx);
      const sg = sm.n[0] * sn.n[0] + sm.n[1] * sn.n[1] >= 0 ? 1 : -1;
      if (Math.abs(sm.s - sg * sn.s) >= SHIFT_TAPER_MIN_M) break;
      d0 += len; sign *= sg;
      out.push({ k: nx.k, atStart: nx.atStart, d0, sign });
      cur = nx;
    }
    return out;
  };
  // (a way at one of its ends: its width and line frame there, the lanes' widths changing along it, width:lanes:start /
  // :end; else the way's own)
  const atEnd = (e) => { const w = ways[e.k]; const x = w.ends?.[e.atStart ? 'start' : 'end']; return x ? { ...w, ...x } : w; };
  const sideOf = (e) => { const w = ways[e.k]; const fwd = e.atStart ? e.out : [-e.out[0], -e.out[1]]; return { n: [-fwd[1], fwd[0]], s: (e.atStart ? w.shiftStart : w.shiftEnd) || 0 }; };
  for (const list of ends) {
    if (list.length !== 2) continue;
    const [a, b] = list;
    const wa = ways[a.k]; const wb = ways[b.k];
    // (one road: the same name; or, unnamed, the same class; or the same ref, as a numbered road changing its name.
    // Unnamed pieces stepped: half of all rural roads and links carry no name)
    const sameRoad = (wa.name && wa.name === wb.name) || (!wa.name && !wb.name && wa.cls && wa.cls === wb.cls) || (wa.ref && wa.ref === wb.ref);
    if (a.k === b.k || !sameRoad) continue;
    if (a.out[0] * b.out[0] + a.out[1] * b.out[1] > -WIDTH_TAPER_ON_COS) continue;
    // Both ends at the joint carry the lanes' widths as the mapper measured them (width:lanes, :start, :end): the
    // joint is drawn as mapped, a step or a shift included. A lane mapped down to nothing along one way and a
    // narrower way after it are the mapper's own taper; narrowing or easing on top of it bent the lines a second
    // time (thecoachtoma, Savanoriu pr., Discord 2026-12-01: "if a user has specified lane widths at start and end
    // they should be followed no matter what").
    const mappedAt = (e) => !!ways[e.k].mapped?.[e.atStart ? 'start' : 'end'];
    if (mappedAt(a) && mappedAt(b)) { onMapped?.(a, b); continue; }
    const [wide, narrow] = atEnd(a).half > atEnd(b).half ? [a, b] : [b, a];
    const step = atEnd(wide).half - atEnd(narrow).half;
    // (the two ends' drawn middles across the joint: each way's offset off the line (placement) along its left normal in
    // its node order; their gap across the road, and whether the two left normals agree (+1) or the ways run opposite)
    const sa = sideOf(a); const sb = sideOf(b);
    const sign = sa.n[0] * sb.n[0] + sa.n[1] * sb.n[1] >= 0 ? 1 : -1;
    const sideways = Math.abs(sa.s - sign * sb.s);
    // (no taper where another road meets the joint across it, a side street or a driveway: a lane gained to turn into it
    // ends there, square at the junction. Narrowed into the next piece, the turn lane closed before the turn
    // (thecoachtoma's Savanoriu pr., Discord 2026-11-29: the side road was a driveway, not one of these pieces))
    if ((step >= WIDTH_TAPER_STEP_M || sideways >= SHIFT_TAPER_MIN_M) && crossedAt && crossedAt(a.p, a.out, [a.k, b.k])) continue;
    if (step < WIDTH_TAPER_STEP_M) {
      // (as wide on both sides but shifted sideways, a lane ending on one side as one begins on the other: the longer
      // piece eased onto the other's line over a lane-change run. It stepped sideways at the joint, grass in the step
      // (thecoachtoma, Discord 2026-11-26))
      if (sideways < SHIFT_TAPER_MIN_M) continue;
      const [mover, still] = lengthOf(ways[a.k].xy) >= lengthOf(ways[b.k].xy) ? [a, b] : [b, a];
      const perMetre = WIDTH_TAPER_RUN_BY_CLASS[ways[mover.k].cls] ?? WIDTH_TAPER_RUN;
      const run = Math.min(Math.max(WIDTH_TAPER_MIN_M, perMetre * sideways), WIDTH_TAPER_SHARE * lengthOf(ways[mover.k].xy));
      if (!plans.has(mover.k)) plans.set(mover.k, []);
      plans.get(mover.k).push({ atStart: mover.atStart, to: atEnd(mover).half, toLines: linesFrame(atEnd(mover)), own: linesFrame(atEnd(mover)), run, toK: still.k, sign, shiftOnly: true });
      continue;
    }
    const perMetre = WIDTH_TAPER_RUN_BY_CLASS[ways[wide.k].cls] ?? WIDTH_TAPER_RUN;
    // Which side carries the taper. The wider piece narrows to the other; but where the wider end's lanes were measured
    // by the mapper (width:lanes) and the narrower piece's width is only the default for its class and lanes, the
    // guess gives way: the narrower piece widens to the measured width at the joint.
    const widen = mappedAt(wide) && !!ways[narrow.k].widthGuessed && !mappedAt(narrow);
    const [carrier, other] = widen ? [narrow, wide] : [wide, narrow];
    const wanted = Math.max(WIDTH_TAPER_MIN_M, perMetre * step);
    // (a carrier too short for its taper: the taper runs on through the pieces behind it)
    const chain = chainBehind(carrier, wanted);
    const last = chain.length ? chain[chain.length - 1] : { k: carrier.k, d0: 0 };
    const run = Math.min(wanted, last.d0 + WIDTH_TAPER_SHARE * lengthOf(ways[last.k].xy));
    const to = atEnd(other).half; const toLines = linesFrame(atEnd(other));
    if (!plans.has(carrier.k)) plans.set(carrier.k, []);
    plans.get(carrier.k).push({ atStart: carrier.atStart, to, toLines, own: linesFrame(atEnd(carrier)), run, toK: other.k, sign, d0: 0 });
    for (const c of chain) {
      if (!plans.has(c.k)) plans.set(c.k, []);
      plans.get(c.k).push({ atStart: c.atStart, to, toLines, own: linesFrame(atEnd(c)), run, toK: other.k, sign: sign * c.sign, d0: c.d0, chained: true });
    }
    if (widen) onWiden?.(carrier, other);
    if (chain.length) onChain?.(carrier, chain);
  }
  const out = new Map();
  for (const [k, list] of plans) {
    const xy = ways[k].xy; const total = lengthOf(xy);
    const stationOf = (x, y) => {
      let best = 0; let d = Infinity; let s = 0;
      for (let i = 0; i + 1 < xy.length; i++) {
        const ex = xy[i + 1][0] - xy[i][0]; const ey = xy[i + 1][1] - xy[i][1]; const L2 = ex * ex + ey * ey || 1;
        const t = Math.max(0, Math.min(1, ((x - xy[i][0]) * ex + (y - xy[i][1]) * ey) / L2));
        const e = fastHypot(x - xy[i][0] - t * ex, y - xy[i][1] - t * ey);
        if (e < d) { d = e; best = s + t * Math.sqrt(L2); }
        s += Math.sqrt(L2);
      }
      return best;
    };
    const fn = (x, y, half) => {
      const st = stationOf(x, y);
      let h = half;
      for (const { atStart, to, run, d0 = 0 } of list) {
        const d = d0 + (atStart ? st : total - st);
        // (eased at both ends: no kink where the taper starts or meets the next way)
        // (narrowed to a narrower piece, widened to a wider one: the widest or narrowest of several tapers)
        if (d < run) { const t = d / run; const v = to + (half - to) * (t * t * (3 - 2 * t)); h = to <= half ? Math.min(h, v) : Math.max(h, v); }
      }
      return h;
    };
    // A line's lateral offset o in the taper: carried from this piece's frame (its edges at +-half, its centre line at
    // shift) onto the next piece's, eased as the width is. At the joint the edge lines meet the next piece's edges and
    // the centre line its centre line, the lanes between converging, as a lane closes (they all jumped: coverage level).
    const ownFrame = linesFrame(ways[k]);
    fn.mapOffset = (x, y, o) => {
      const st = stationOf(x, y);
      let best = null;
      for (const p of list) { const d = (p.d0 || 0) + (p.atStart ? st : total - st); if (d < p.run && (!best || d / p.run < best.f)) best = { ...p, f: d / p.run }; }
      if (!best) return o;
      const e = 1 - best.f * best.f * (3 - 2 * best.f);   // 1 at the joint, 0 where the taper starts
      const n = best.toLines;
      // (this piece's frame at that end: its lanes' widths there where they change along it)
      const own = best.own || ownFrame;
      // (a lane divider: onto the next piece's own divider; one whose lane ends is cut back, dropTrim, and stays put)
      const k = dividerIndex(own, o);
      if (k) {
        const k2 = dividerOnto(own, n, k);
        if (!k2) return o;
        return o + ((n.base - n.edge + 2 * n.edge * shareOf(n, k2)) - o) * e;
      }
      // (piecewise: the right edge to the centre line, the centre line to the left edge, each onto the next piece's)
      const lo = own.base - own.edge; const hi = own.base + own.edge;
      const to = o <= own.centre
        ? (n.base - n.edge) + ((o - lo) * (n.centre - (n.base - n.edge))) / ((own.centre - lo) || 1)
        : n.centre + ((o - own.centre) * ((n.base + n.edge) - n.centre)) / ((hi - own.centre) || 1);
      return o + (to - o) * e;
    };
    // The next piece at the joint nearest (x, y), and how much of it to take there: { toK, e } (e 1 at the joint, 0
    // where the taper starts), or null. A placed piece's offset is blended with its neighbour's by it (lanePlacement)
    fn.neighbours = list.map((p) => p.toK);
    fn.jointAt = (x, y) => {
      const st = stationOf(x, y);
      let best = null;
      for (const p of list) { const d = (p.d0 || 0) + (p.atStart ? st : total - st); if (d < p.run && (!best || d / p.run < best.f)) best = { toK: p.toK, f: d / p.run, sign: p.sign ?? 1 }; }
      return best ? { toK: best.toK, e: 1 - best.f * best.f * (3 - 2 * best.f), sign: best.sign } : null;
    };
    // How far a divider at offset o is cut back at each end: the taper's length where its lane ends there (a
    // dropped lane's dashed line ran on through the taper beside the edge closing in: the user, 2026-11-24)
    fn.dropTrim = (o) => {
      const t = { start: 0, end: 0 };
      for (const p of list) {
        const own = p.own || ownFrame;
        const kk = dividerIndex(own, o);
        if (kk && !dividerOnto(own, p.toLines, kk)) t[p.atStart ? 'start' : 'end'] = Math.max(t[p.atStart ? 'start' : 'end'], p.run - (p.d0 || 0));
      }
      return t;
    };
    out.set(k, fn);
  }
  return out;
}

const OFFSET_DIR_MIN_M = 0.3;   // nodes closer than this to a node do not give its direction (steadyDirAt)
/**
 * A line's direction at node i ([dx, dy], not unit length), from the nodes before and after it that lie at least
 * OFFSET_DIR_MIN_M away. A piece's line can end in two nodes a few centimetres apart, the second a hair behind the
 * first (an end moved onto its joint; a resampled line's last step). Read from that pair alone the direction is noise
 * or points backwards: a line laid beside the road turned over to the far side there, a placed way's end was moved the
 * wrong way, and an end carried on past its joint was carried back up the road instead, each edge line then running
 * across all the lanes (thecoachtoma, Discord 2026-12-13 and 12-14, Kaunas: "knots").
 */
export function steadyDirAt(nodes, i) {
  const far = (k) => fastHypot(nodes[k][0] - nodes[i][0], nodes[k][1] - nodes[i][1]) >= OFFSET_DIR_MIN_M;
  let a = i; while (a > 0 && !far(a)) a--;
  let b = i; while (b < nodes.length - 1 && !far(b)) b++;
  if (!far(a)) a = i;
  if (!far(b)) b = i;
  // (every node within reach: the neighbours as they are)
  if (a === b) { a = Math.max(0, i - 1); b = Math.min(nodes.length - 1, i + 1); }
  return [nodes[b][0] - nodes[a][0], nodes[b][1] - nodes[a][1]];
}
export function offsetNodes(nodes, offsetArg, halfWidthArg) {
  if (nodes.length < 2) return [];
  const out = [];
  // (either one value, or each node's: (k) => value)
  const offsetOf = typeof offsetArg === 'function' ? offsetArg : () => offsetArg;
  const halfOf = typeof halfWidthArg === 'function' ? halfWidthArg : () => halfWidthArg;
  for (let i = 0; i < nodes.length; i++) {
    const offset = offsetOf(i); const halfWidth = halfOf(i);
    // (the line's direction here read from nodes far enough apart: steadyDirAt)
    const [dx, dy] = steadyDirAt(nodes, i);
    const len = fastHypot(dx, dy);
    // (a node moved off its mapped line carries the direction across that line, node.across: the offset is laid along
    // it, as the node was moved. Else across the nodes' own line.)
    const across = Array.isArray(nodes[i].across) ? nodes[i].across : null;
    const nx = across ? across[0] : (len > 1e-6 ? -dy / len : 0);
    const ny = across ? across[1] : (len > 1e-6 ? dx / len : 0);
    out.push([
      Math.round((nodes[i][0] + nx * offset) * 1000) / 1000,
      Math.round((nodes[i][1] + ny * offset) * 1000) / 1000,
      nodes[i][2],
      halfWidth,
    ]);
  }
  // Input centerline is already uniformly spaced; the offset inherits that
  // spacing one-to-one, so keep every node rather than decimating.
  return out;
}
