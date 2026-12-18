// The decal layers of one road: its surface, edge blend, lane lines and mixed lines, the sidewalk pieces
// beside it, and where paint and surfaces are cut at other roads.
// Moved out of exportBeamNGLevel.js unchanged.
import { keptThroughMerge } from './mergingLinks.js';
import { sidewalkSides, CURB_ONLY_M } from './beamngSidewalks.js';
import { carriagewaysAt, cutNodes, isInZone, isOnOtherCarriageway } from './roadMarkingCuts.js';
import { getDefaultLaneCount, isOneWayRoad, racewayKind } from './roadWidth.js';
import { fastHypot } from './fastMath.js';
import { generatePersistentId, hashString, sanitizeBeamNGObjectName } from './beamngExportBase.js';
import {
  UNPAVED_SURFACES, parsePositiveInt, isReverseOneWayRoad, MAJOR_ROAD_MARKINGS, GLOBAL_DECAL_MATERIALS,
  shouldUseLaneMarkings, shouldUseGrassEdgeBlend, pavingOf, CONCRETE_SURFACES, ROAD_TEMPLATES, unpavedLook, winterSurface, SNOW_COVER_LAYERS, ICE_COVER_LAYERS,
  SURFACE_TEXTURE_LENGTH, pavingStrips, PAVING_MATERIALS, pavingLook, AI_PATH_LAYER, getSurfaceRenderPriority,
} from './beamngRoadStyles.js';
import { laneLineShares, offsetNodes } from './beamngWidthTapers.js';
import { makeRoadDecal, trimNodesByDistance, maybeReverseDecalNodes } from './beamngRoadNodes.js';

// Sanity cap on painted lane separators per roadway — bad OSM lane counts
// (lanes=12 typos) shouldn't bury a road in paint.
const MAX_PAINTED_LANE_SEPARATORS = 6;

const LINE_LAYER_BASE = { textureLength: 6.4, breakAngle: 1 };

// Edge lines sit this far inside the carriageway edge (BeamNG.Earth: 0.3 m).
export const EDGE_LINE_INSET_M = 0.3;

// Narrower two-way roads get no centre line (BeamNG.Earth: centre only at ≥ 6 m
// of paved width; 5.5 m of driving width here, parking/shoulders excluded).
const CENTRE_LINE_MIN_WIDTH_M = 5.5;

const hasSidewalkTag = (tags = {}) => ['sidewalk', 'sidewalk:both', 'sidewalk:left', 'sidewalk:right']
  .some((key) => ['both', 'left', 'right', 'yes', 'separate'].includes(String(tags[key] ?? '').trim().toLowerCase()));

// A path's or service road's own sidewalk, per side, in pieces where the ground beside the way stays level with it
// (within SIDE_BANK_M at SIDE_LOOK_M out past its edge): a sidewalk is never laid on a bank. Returns
// [{ nodes, tags }]: each piece's points and its tags with that one side's sidewalk (the width tags kept).
const SIDE_BANK_M = 1;

const SIDE_LOOK_M = [1.5, 3];

const SIDE_MIN_M = 8;

export function sidewalkPieces(nodes, half, tags, groundAt) {
  const sides = sidewalkSides({ tags, highway: tags.highway });
  const out = [];
  for (const side of ['left', 'right']) {
    if (!(sides[side] > CURB_ONLY_M)) continue;
    const sgn = side === 'left' ? 1 : -1;
    const ok = nodes.map((p, i) => {
      const a = nodes[Math.max(0, i - 1)]; const b = nodes[Math.min(nodes.length - 1, i + 1)];
      const L = fastHypot(b[0] - a[0], b[1] - a[1]) || 1; const nx = (-(b[1] - a[1]) / L) * sgn; const ny = ((b[0] - a[0]) / L) * sgn;
      const g0 = groundAt(p[0], p[1]);
      return SIDE_LOOK_M.every((d) => Math.abs(groundAt(p[0] + nx * (half + d), p[1] + ny * (half + d)) - g0) <= SIDE_BANK_M);
    });
    let run = [];
    const flush = () => {
      let len = 0; for (let k = 1; k < run.length; k++) len += fastHypot(run[k][0] - run[k - 1][0], run[k][1] - run[k - 1][1]);
      if (run.length >= 2 && len >= SIDE_MIN_M) {
        const own = { ...tags, sidewalk: side }; delete own['sidewalk:both']; delete own['sidewalk:left']; delete own['sidewalk:right'];
        out.push({ nodes: run, tags: own });
      }
      run = [];
    };
    nodes.forEach((p, i) => { if (ok[i]) run.push(p); else flush(); });
    flush();
  }
  return out;
}

// a sidewalk built along the way itself (not one mapped separately): sidewalk=yes/both/left/right on any side key
export const buildsOwnSidewalk = (tags = {}) => ['sidewalk', 'sidewalk:both', 'sidewalk:left', 'sidewalk:right']
  .some((key) => ['both', 'left', 'right', 'yes'].includes(String(tags[key] ?? '').trim().toLowerCase()));

/**
 * Build line-marking decal layers (center line, edge lines, lane separators)
 * for one road corridor from its OSM tags.
 *
 * Geometry/sign conventions (see offsetNodes): a POSITIVE offset places the
 * line on the LEFT of the node-order direction. oneway=yes ways are digitized
 * in the travel direction (routing requires it); oneway=-1 runs against it,
 * flipping which side is travel-left.
 *
 * Style by country (options.style, from the export's road rules):
 *   'americas' — yellow centre lines: double solid by default, single dashed
 *                where overtaking=yes; one-way main roads get a yellow
 *                median-side edge (US divided-highway convention).
 *   'white'    — the rest of the world: one white centre line, dashed, solid
 *                where overtaking=no; a double solid one where both
 *                directions have two lanes or more; white edges everywhere.
 * Lane separators are white dashed in both. Two-way roads get the centre line
 * at the forward/backward lane boundary, only when at least
 * CENTRE_LINE_MIN_WIDTH_M wide. Major roads get edge lines unless they are
 * urban streets with sidewalks (a kerb, not paint, marks the edge there).
 *
 * Caveat: when lanes:forward/backward are asymmetric AND the corridor merger
 * reversed the seed geometry, the painted layout mirrors. Symmetric layouts
 * (the overwhelmingly common case) are unaffected.
 */
/**
 * The painted lanes of a way, as its lane lines divide it: { oneWay, lanes, nF, nB }. Two-way: the forward lanes
 * (node order) on the right of the centre line, the backward ones on its left. Shared by the lane lines and the turn
 * arrows, so an arrow stands in the lane the lines draw.
 */
// (leftHand: where traffic keeps left the forward lanes are on the LEFT of the way's node order. nF and nB then count
// the lanes right and left of the centre line, as every line offset here is laid out, and fwd / back keep the tagged
// directions' counts for the readers of per-direction tags (lane widths, lane changes). A two-way road of 2 + 1 lanes
// had its centre line a lane off, on the right-hand layout, in Britain, Japan, Australia: review 2026-11-30)
export function markingLaneCounts(highway, tags = {}, leftHand = false) {
  const totalTag = parsePositiveInt(tags.lanes);
  const fwdTag = parsePositiveInt(tags['lanes:forward']);
  const backTag = parsePositiveInt(tags['lanes:backward']);
  if (isOneWayRoad(tags)) {
    const lanes = Math.max(1, totalTag || (fwdTag + backTag) || getDefaultLaneCount(highway, true));
    return { oneWay: true, lanes, nF: lanes, nB: 0 };
  }
  let lanes = totalTag || (fwdTag && backTag ? fwdTag + backTag : 0) || getDefaultLaneCount(highway, false);
  let nF = fwdTag; let nB = backTag;
  if (!nF && !nB) { nF = Math.max(1, Math.floor(lanes / 2)); nB = Math.max(1, lanes - nF); } else { nF = nF || Math.max(1, lanes - nB); nB = nB || Math.max(1, lanes - nF); }
  return leftHand ? { oneWay: false, lanes: nF + nB, nF: nB, nB: nF, fwd: nF, back: nB, leftHand: true } : { oneWay: false, lanes: nF + nB, nF, nB };
}

/** laneWidthsAcross's lane counts and traffic side for markingLaneCounts' result. */
export const acrossCounts = (c) => [{ oneway: c.oneWay, forward: c.fwd ?? c.nF, backward: c.back ?? c.nB, total: c.lanes }, !!c.leftHand];

// Lane changes (OSM Key:change, change:lanes / :forward / :backward: per lane, left to right in its direction of travel,
// yes / no / not_left / not_right; plain change for every lane): which dividers may be crossed, and from which side
// (thecoachtoma, Discord 2026-11-29: "it's how you can determine what lines to draw on the road"). In the marking frame
// (offsets negative to the right of the way's node order, divider k at the k-th lane boundary from the right edge, the
// forward lanes on the right) -> (k) => { fromPlus, fromMinus }: the lane on the divider's + side may cross it toward -,
// and the - side's toward +. null when nothing is tagged (every divider dashed, as before); a divider whose lanes are
// not both listed is left dashed.
const MIXED_LINE_W_M = 0.12;     // a solid-and-dashed pair: each line this wide

const MIXED_LINE_GAP_M = 0.09;   // ... each this far off the divider

export function laneChangeCrossing(tags = {}, counts) {
  const parse = (v) => (v === undefined || String(v).trim() === '' ? null : String(v).split('|').map((x) => x.trim().toLowerCase()));
  const listFor = (dir, n) => {
    const keys = dir === 'all' ? ['change:lanes', 'change:lanes:forward'] : [`change:lanes:${dir}`];
    for (const k of keys) { const l = parse(tags[k]); if (l && l.length === n) return l; }
    const plain = parse(dir === 'all' ? tags.change : (tags[`change:${dir}`] ?? tags.change));
    return plain && plain.length === 1 ? Array(n).fill(plain[0]) : null;
  };
  const right = (v) => v === 'yes' || v === 'not_left';   // may move to its right
  const left = (v) => v === 'yes' || v === 'not_right';   // may move to its left
  if (!counts || !(counts.lanes >= 2)) return null;
  // (a side's lanes m = 1..n from the frame's minus to its plus, driven with the node order (t = 1) or against it: the
  // driver's left is the frame's plus with it, minus against it; so lane m is entry n - m of its list with it, m - 1
  // against it, and the lane on a divider's plus side crosses it by moving right with the order, left against it)
  const within = (list, n, m, t) => {
    const minus = list[t > 0 ? n - m : m - 1]; const plus = list[t > 0 ? n - m - 1 : m];
    if (minus === undefined || plus === undefined) return null;
    return t > 0 ? { fromPlus: right(plus), fromMinus: left(minus) } : { fromPlus: left(plus), fromMinus: right(minus) };
  };
  if (counts.oneWay) {
    const n = counts.lanes; const list = listFor('all', n); if (!list) return null;
    const t = isReverseOneWayRoad(tags) ? -1 : 1;
    return (k) => within(list, n, k, t);
  }
  // (two-way: the lanes right of the centre line are the forward ones where traffic keeps right, the backward ones
  // where it keeps left, markingLaneCounts)
  const lh = !!counts.leftHand; const nR = counts.nF; const nL = counts.nB;
  const fwd = listFor('forward', lh ? nL : nR); const back = listFor('backward', lh ? nR : nL);
  if (!fwd && !back) return null;
  const listR = lh ? back : fwd; const listL = lh ? fwd : back; const tR = lh ? -1 : 1;
  return (k) => {
    if (k < nR) return listR ? within(listR, nR, k, tR) : null;
    if (k > nR) return listL ? within(listL, nL, k - nR, -tR) : null;
    return null;
  };
}

/**
 * What the lane-change tags say about the line between the two directions of a two-way road: { fwd, back }, each false
 * (that direction's lane next to the oncoming traffic may not leave toward it) or null (nothing said). The lane next
 * to the centre is the first of its list where traffic keeps right, the last where it keeps left; "no" forbids any
 * change, not_left / not_right the one toward the centre. A "yes" there says nothing: the wiki reads it as the lane's
 * own side only ("on the leftmost lane equivalent to not_left"). overtaking=* comes first where it is mapped.
 */
export function centreCrossingFromChange(tags = {}, counts) {
  if (!counts || counts.oneWay) return { fwd: null, back: null };
  const lh = !!counts.leftHand;
  const parse = (v) => (v === undefined || String(v).trim() === '' ? null : String(v).split('|').map((x) => x.trim().toLowerCase()));
  const side = (dir, n) => {
    if (!(n >= 1)) return null;
    const lanes = parse(tags[`change:lanes:${dir}`]);
    const list = lanes && lanes.length === n ? lanes : (() => { const p = parse(tags[`change:${dir}`] ?? tags.change); return p && p.length === 1 ? Array(n).fill(p[0]) : null; })();
    if (!list) return null;
    const v = lh ? list[n - 1] : list[0];
    return v === 'no' || v === (lh ? 'not_right' : 'not_left') ? false : null;
  };
  return { fwd: side('forward', counts.fwd ?? counts.nF), back: side('backward', counts.back ?? counts.nB) };
}

export function buildLineMarkingLayers(highway, tags = {}, styleHalfWidth = 3.5, options = {}) {
  const style = options.style === 'white' ? 'white' : 'americas';
  const majorRoad = MAJOR_ROAD_MARKINGS.has(highway);
  const edgeOffset = Math.max(0.5, styleHalfWidth - EDGE_LINE_INSET_M);
  const layers = [];
  const drawEdgeLines = majorRoad && !(options.urban && hasSidewalkTag(tags));
  const overtaking = String(tags.overtaking ?? '').trim().toLowerCase();

  const counts = markingLaneCounts(highway, tags, !!options.leftHand);
  // (where the lanes' own widths are mapped, width:lanes: each line at the lanes' widths summed from the right edge,
  // the forward lanes on the right as everywhere here; equal lanes otherwise)
  const shares = laneLineShares(tags, counts);
  const shareAt = (k, lanes) => (shares && shares.length === lanes + 1 ? shares[k] : k / lanes);

  // (whether each divider may be crossed, change:lanes: laneChangeCrossing; null: dashed as before)
  const crossing = laneChangeCrossing(tags, counts);
  const pushSeparator = (k, lanes) => {
    const offset = -edgeOffset + 2 * edgeOffset * shareAt(k, lanes);
    const c = crossing ? crossing(k) : null;
    const base = { renderPriority: 2, ...LINE_LAYER_BASE };
    if (!c || (c.fromPlus && c.fromMinus)) {
      layers.push({ name: `line_sep_${k}`, material: GLOBAL_DECAL_MATERIALS.lineWhiteDashed, width: 0.15, offset, ...base });
    } else if (!c.fromPlus && !c.fromMinus) {
      layers.push({ name: `line_sep_${k}`, material: GLOBAL_DECAL_MATERIALS.lineWhite, width: 0.15, offset, ...base });
    } else {
      // (crossed from one side only: a solid line and a dashed one side by side, the dashed on the side whose lane may
      // cross; the game has no white line of the two together)
      const dashSide = c.fromPlus ? 1 : -1;
      layers.push({ name: `line_sep_${k}`, material: GLOBAL_DECAL_MATERIALS.lineWhiteDashed, width: MIXED_LINE_W_M, offset: offset + dashSide * MIXED_LINE_GAP_M, ...base });
      layers.push({ name: `line_sep_${k}_solid`, material: GLOBAL_DECAL_MATERIALS.lineWhite, width: MIXED_LINE_W_M, offset: offset - dashSide * MIXED_LINE_GAP_M, ...base });
    }
  };

  if (counts.oneWay) {
    const { lanes } = counts;
    const sepCount = Math.min(lanes - 1, MAX_PAINTED_LANE_SEPARATORS);
    for (let k = 1; k <= sepCount; k++) pushSeparator(k, lanes);

    if (drawEdgeLines) {
      const leftSign = isReverseOneWayRoad(tags) ? -1 : 1;
      layers.push({
        name: leftSign > 0 ? 'line_right' : 'line_left',
        material: style === 'americas' ? GLOBAL_DECAL_MATERIALS.lineYellowSingle : GLOBAL_DECAL_MATERIALS.lineWhite,
        width: 0.15, offset: leftSign * edgeOffset, renderPriority: 1, ...LINE_LAYER_BASE,
      });
      layers.push({
        name: leftSign > 0 ? 'line_left' : 'line_right', material: GLOBAL_DECAL_MATERIALS.lineWhite,
        width: 0.15, offset: -leftSign * edgeOffset, renderPriority: 1, ...LINE_LAYER_BASE,
      });
    }
    return layers;
  }

  // Two-way: per-direction lane counts.
  const { lanes, nF } = counts;

  // Center divider sits at the forward/backward boundary. Forward travel
  // follows node order, so its lanes occupy the negative-offset (right) side.
  if (2 * styleHalfWidth >= CENTRE_LINE_MIN_WIDTH_M) {
    const centerOffset = -edgeOffset + 2 * edgeOffset * shareAt(nF, lanes);
    // The centre line, from overtaking=* (the OSM wiki's Key:change leaves the line between the two directions to
    // it: a lane's "left" there is its own direction's next lane). yes / both: either side may cross, dashed; no:
    // neither, solid (a double line where a direction has two lanes or more, and everywhere in the Americas);
    // forward / backward, or overtaking:forward / :backward: one side only, a solid line and a dashed one side by
    // side, the dashed on the side that may cross (thecoachtoma, Discord 2026-12-01 and 2026-12-12: "solid /
    // double solid / dashed and their mixes on the lines"). Untagged: the region's habit, as before.
    // Where overtaking is not mapped, change=* / change:lanes:* of the lane next to the centre (no, or not toward
    // the centre) forbids that direction's crossing: centreCrossingFromChange.
    const yn = (v) => { const x = String(v ?? '').trim().toLowerCase(); return x === 'yes' ? true : x === 'no' ? false : null; };
    let fwdMay = yn(tags['overtaking:forward']); let backMay = yn(tags['overtaking:backward']);
    if (overtaking === 'yes' || overtaking === 'both') { fwdMay ??= true; backMay ??= true; }
    else if (overtaking === 'no') { fwdMay ??= false; backMay ??= false; }
    else if (overtaking === 'forward') { fwdMay ??= true; backMay ??= false; }
    else if (overtaking === 'backward') { fwdMay ??= false; backMay ??= true; }
    // (no overtaking tag for a direction: what its lane-change tags say of the lane next to the centre)
    const byChange = centreCrossingFromChange(tags, counts);
    fwdMay ??= byChange.fwd; backMay ??= byChange.back;
    // (one direction said, the other not: the other keeps the region's habit, but a line forbidden from one side in
    // a region of dashed lines is still a mixed line, and in the Americas the unsaid side stays solid)
    // (untagged: a double yellow in the Americas; elsewhere dashed white on a road of one lane each way, but solid
    // where both directions have two lanes or more: nobody overtakes across the middle of such a road, and with a
    // dashed centre it read as one more lane line, the directions not told apart (thecoachtoma 2026-12-12: "6 lane
    // streets without middle line"))
    const multiLane = Math.min(nF, lanes - nF) >= 2;
    const habit = style === 'americas' ? false : !multiLane;
    fwdMay ??= habit; backMay ??= habit;
    const solid = style === 'americas' ? GLOBAL_DECAL_MATERIALS.lineYellowSingle : GLOBAL_DECAL_MATERIALS.lineWhite;
    const dashed = style === 'americas' ? GLOBAL_DECAL_MATERIALS.lineYellowDashed : GLOBAL_DECAL_MATERIALS.lineWhiteDashed;
    const centreBase = { renderPriority: 2, ...LINE_LAYER_BASE };
    if (fwdMay && backMay) {
      layers.push({ name: 'line_center', material: dashed, width: 0.15, offset: centerOffset, ...centreBase });
    } else if (!fwdMay && !backMay) {
      if (style === 'americas') layers.push({ name: 'line_center', material: GLOBAL_DECAL_MATERIALS.lineYellowDouble, width: 0.4, offset: centerOffset, ...centreBase });
      else if (multiLane) {
        // (a double solid white: two lines, the game has no white pair in one material)
        layers.push({ name: 'line_center', material: solid, width: MIXED_LINE_W_M, offset: centerOffset - MIXED_LINE_GAP_M, ...centreBase });
        layers.push({ name: 'line_center_b', material: solid, width: MIXED_LINE_W_M, offset: centerOffset + MIXED_LINE_GAP_M, ...centreBase });
      } else layers.push({ name: 'line_center', material: solid, width: 0.15, offset: centerOffset, ...centreBase });
    } else {
      // (the forward lanes are on the frame's minus side where traffic keeps right, on its plus side where it keeps left)
      const fwdSide = counts.leftHand ? 1 : -1; const dashSide = fwdMay ? fwdSide : -fwdSide;
      layers.push({ name: 'line_center', material: dashed, width: MIXED_LINE_W_M, offset: centerOffset + dashSide * MIXED_LINE_GAP_M, ...centreBase });
      layers.push({ name: 'line_center_solid', material: solid, width: MIXED_LINE_W_M, offset: centerOffset - dashSide * MIXED_LINE_GAP_M, ...centreBase });
    }
  }

  let seps = 0;
  for (let k = 1; k < lanes && seps < MAX_PAINTED_LANE_SEPARATORS; k++) {
    if (k === nF) continue; // that boundary is the center divider
    seps++;
    pushSeparator(k, lanes);
  }

  if (drawEdgeLines) {
    layers.push({
      name: 'line_left', material: GLOBAL_DECAL_MATERIALS.lineWhite,
      width: 0.15, offset: -edgeOffset, renderPriority: 1, ...LINE_LAYER_BASE,
    });
    layers.push({
      name: 'line_right', material: GLOBAL_DECAL_MATERIALS.lineWhite,
      width: 0.15, offset: edgeOffset, renderPriority: 1, ...LINE_LAYER_BASE,
    });
  }
  return layers;
}

// How far an edge blend reaches onto the road surface: past the asphalt's own faded rim (its opacity map,
// t_road_asphalt2_o, fades over its outer 1.2 %: 0.2 m on a 16 m road) and past the blend texture's clear road-side
// strip (every edge texture is transparent over its road-side sixteenth), so its dirt or grass starts where the
// asphalt stops. At 0.15 m a strip of ground showed between the shoulder and the edge (the user, 2026-11-24).
const ASPHALT_RIM_FADE_M = 0.2;

const EDGE_TEXTURE_CLEAR_SHARE = 1 / 16;

export const edgeBlendOverlap = (width) => ASPHALT_RIM_FADE_M + EDGE_TEXTURE_CLEAR_SHARE * width + 0.05;

export function getLayeredRoadDecals(centerNodes, highway, tags, styleHalfWidth, parentName, options = {}) {
  // (a winter road or an ice road with no surface=*: snow or ice all the same, beamngRoadStyles.js winterSurface)
  const winter = winterSurface(tags);
  const isUnpaved = UNPAVED_SURFACES.has(tags.surface) || highway === 'track' || !!winter;
  const laneMarkingsEnabled = !winter && shouldUseLaneMarkings(highway, tags);
  const grassEdgeBlendEnabled = shouldUseGrassEdgeBlend(highway, tags);
  const majorRoad = MAJOR_ROAD_MARKINGS.has(highway);
  const startTrim = options.startTrim || { center: 0, pos: 0, neg: 0 };
  const endTrim = options.endTrim || { center: 0, pos: 0, neg: 0 };

  let templateKey = 'default';
  if (isUnpaved) templateKey = 'unpaved';
  else if (majorRoad && laneMarkingsEnabled) templateKey = 'major';
  else if (laneMarkingsEnabled) templateKey = 'minor';

  // styleHalfWidth is the whole carriageway (parking / shoulders included);
  // lanes, paint and the AI path use the driving width inside it.
  const drivingHalfWidth = Number.isFinite(options.drivingHalfWidth) && options.drivingHalfWidth > 0
    ? Math.min(options.drivingHalfWidth, styleHalfWidth)
    : styleHalfWidth;
  const laneShift = Number.isFinite(options.laneShift) ? options.laneShift : 0;
  const paving = isUnpaved ? null : pavingOf(tags.surface, { americas: options.markingStyle === 'americas' });
  // paved in strips, none of which can carry the AI: an invisible path does
  const separateAiPath = !isUnpaved && (!!paving || styleHalfWidth - drivingHalfWidth > 0.1);

  const concrete = !isUnpaved && CONCRETE_SURFACES.has(String(tags.surface ?? '').trim().toLowerCase());
  // (Winter Wonderland, options.snowWhole: the road snowed over from end to end. Its surface is the snow road itself,
  // not asphalt with the snow laid over it, a track's dirt is snow too, and no blend into grass: one decal a piece in
  // place of four. With the cover and both banks on every piece St. Augustine's old town had 11,752 decal roads.)
  const snowWhole = !!options.snowWhole && !winter && options.snowNodes?.length === centerNodes.length && options.snowNodes.every(Boolean);
  let layers = (ROAD_TEMPLATES[templateKey] || ROAD_TEMPLATES.default).filter((layer) => {
    // the asphalt-to-grass blend belongs to asphalt
    // (and to an open edge: a curb stands at a town street's)
    // (nor to concrete: a concrete road's edge is a clean one into the grass. Blended, the asphalt's ragged edge lay as a
    // dark strip between a concrete trunk road and its sidewalk (St. Augustine's Ponce de Leon Blvd, Mapillary))
    if (layer.name.startsWith('edge_')) return !snowWhole && grassEdgeBlendEnabled && !paving && !options.curbed && !concrete;
    return true;
  }).map((layer) => {
    if (!layer.name.startsWith('edge_') || options.edgeSeed === undefined) return layer;
    // some variety along the country roads, a road at a time, a side apart
    // (in a town the verge is a lawn: asphalt into grass only. The dirt variety laid a strip of bare earth between an
    // uncurbed road and the sidewalk beside it, where the street has grass (St. Augustine's Ponce de Leon Blvd, the
    // user 2026-11-26, Mapillary))
    if (options.urban) return { ...layer, material: GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass };
    const pick = (hashString(`${options.edgeSeed}:${layer.name}`) >>> 0) / 4294967296;
    const material = pick < 0.45 ? GLOBAL_DECAL_MATERIALS.edgeAsphaltGrass : pick < 0.8 ? GLOBAL_DECAL_MATERIALS.edgeDirtGrass : GLOBAL_DECAL_MATERIALS.edgeDirt;
    return { ...layer, material };
  }).flatMap((layer) => {
    // (an unpaved road by its surface; gravel's stones as a layer over it)
    if (snowWhole && (layer.name === 'dirt' || layer.name === 'asphalt')) {
      return [{ ...layer, name: 'snow_road', material: unpavedLook('snow').material, textureLength: SNOW_COVER_LAYERS[0].textureLength }];
    }
    if (layer.name === 'dirt') {
      const look = unpavedLook(winter || tags.surface);
      return [{ ...layer, material: look.material },
        ...(look.overlay ? [{ ...layer, name: 'dirt_overlay', material: look.overlay, widthScale: (layer.widthScale || 1) * 0.85, renderPriority: Math.max(1, (layer.renderPriority || 14) - 1), textureLength: (layer.textureLength || SURFACE_TEXTURE_LENGTH.dirt) / 2, drivability: undefined }] : [])];
    }
    if (layer.name !== 'asphalt') return [layer];
    if (paving) {
      return pavingStrips(paving, 2 * styleHalfWidth).map((strip) => ({
        ...layer, ...strip, name: 'paving', material: PAVING_MATERIALS[paving].material.name, widthScale: undefined,
      }));
    }
    return [concrete
      ? { ...layer, material: GLOBAL_DECAL_MATERIALS.concrete, textureLength: SURFACE_TEXTURE_LENGTH.concrete }
      : layer];
  });
  if (separateAiPath) {
    // Like the official maps' road_invisible: the AI drives the lanes, not the
    // parking lane or shoulder the asphalt also covers.
    layers = layers.map((layer) => (layer.drivability ? { ...layer, drivability: undefined } : layer));
    layers.push({
      ...AI_PATH_LAYER, width: 2 * drivingHalfWidth, offset: laneShift,
    });
  }
  // a paved raceway: white edge lines, a drag strip's centre line between its two lanes
  if (!isUnpaved && highway === 'raceway') {
    const e = Math.max(0.5, drivingHalfWidth - 0.35);
    for (const [name, off] of [['line_left', -e], ['line_right', e]]) layers.push({ name, material: GLOBAL_DECAL_MATERIALS.lineWhite, width: 0.2, offset: off + laneShift, renderPriority: 1, ...LINE_LAYER_BASE });
    if (racewayKind(tags) === 'drag') layers.push({ name: 'line_center', material: GLOBAL_DECAL_MATERIALS.lineWhite, width: 0.15, offset: laneShift, renderPriority: 2, ...LINE_LAYER_BASE });
  }
  if (!isUnpaved && laneMarkingsEnabled) {
    layers.push(...buildLineMarkingLayers(highway, tags, drivingHalfWidth, {
      style: options.markingStyle, urban: options.urban, leftHand: !!options.leftHandTraffic,
    })
      .map((layer) => ({ ...layer, offset: layer.offset + laneShift })));
  }
  // (a paved road through permanent snow: the snow laid over it and a ploughed bank along its edges, only over the
  // nodes in the snow: options.snowNodes, one flag a centre node. A road of snow or ice by its tags is that whole.)
  const snowNodes = (!isUnpaved || snowWhole) && options.snowNodes?.length === centerNodes.length && options.snowNodes.some(Boolean) ? options.snowNodes : null;
  // (snowed over whole: the ploughed banks alone, and none along a curb, where they lay on the sidewalk)
  if (snowNodes) layers.push(...(snowWhole ? (options.curbed ? [] : SNOW_COVER_LAYERS.filter((l) => l.name !== 'snow_cover')) : SNOW_COVER_LAYERS));
  // (iced over, Winter Wonderland: options.iceNodes, one flag a centre node; any surface but a road that is snow or
  // ice by its tags already)
  const iceNodes = !winter && options.iceNodes?.length === centerNodes.length && options.iceNodes.some(Boolean) ? options.iceNodes : null;
  if (iceNodes) layers.push(...ICE_COVER_LAYERS);
  const decals = [];

  for (const layer of layers) {
    let offset = layer.offset;
    let width = layer.width || (styleHalfWidth * (layer.widthScale || 1.0));

    // Handle offsets relative to the road edge (typical for line markings)
    if (layer.isEdgeRelative) {
      // Offset is multiplier of styleHalfWidth
      offset = layer.offset * styleHalfWidth;
    } else if (layer.isEdge) {
      // Keep the hard edge close to the pavement and let the soft fade run outward.
      offset = layer.offset * (styleHalfWidth + (width / 2) - edgeBlendOverlap(width));
    }

    // (where the way narrows to the next: the surface and its edges scaled
    // node by node, the lanes kept where they are)
    const scaled = !layer.width;
    const edgeOffset = layer.isEdgeRelative || layer.isEdge;
    // (lines and the AI's path in a taper: carried onto the next piece's frame, offsetAt; the AI path narrowing too)
    // (an edge blend at the node's own half width, by the formula above: scaled by the ratio it jogged 0.24 m)
    const edgeAt = (k) => (layer.isEdge ? layer.offset * (options.halfAt[k] + (width / 2) - edgeBlendOverlap(width)) : offset * (options.halfAt[k] / styleHalfWidth));
    const laidNodes = options.halfAt && (scaled || edgeOffset)
      ? offsetNodes(centerNodes, (k) => (edgeOffset ? edgeAt(k) : offset), (k) => (scaled ? width * (options.halfAt[k] / styleHalfWidth) : width))
      : options.halfAt && options.aiAt && layer.name === 'ai_path'
        ? offsetNodes(centerNodes, (k) => options.aiAt(k).offset, (k) => options.aiAt(k).width)
        : options.edgeLineAt && (layer.name === 'line_left' || layer.name === 'line_right')
          // (a split branch's edge lines from its slice of the trunk's lanes at the split, carriagewaySplits.js
          // splitEdgeLineAt: from its full width they hung up to a metre outside its narrower start (roads test level,
          // 2026-11-25))
          ? offsetNodes(centerNodes, (k) => options.edgeLineAt(k, offset), width)
          : options.halfAt && options.offsetAt
            ? offsetNodes(centerNodes, (k) => options.offsetAt(k, offset), width)
            : offsetNodes(centerNodes, offset, width);
    // (a piece's end carried on over the next piece, beamngDecalRoads.js node.lap: its surface and edges only. The lane
    // lines, the edge lines and the AI's path stop at the joint, where the next piece's own begin: carried on they
    // lay beside or across the next piece's lines, short stray ends at every joint of a bus bay)
    const lapped = !(scaled || edgeOffset) && !(layer.snowRun || layer.iceRun) && centerNodes.some((nd) => nd.lap);
    const baseNodes = lapped && centerNodes.filter((nd) => !nd.lap).length >= 2 ? laidNodes.filter((_, k) => !centerNodes[k].lap) : laidNodes;
    if (layer.snowRun || layer.iceRun) {
      // each run of nodes in the snow (or iced over) its own decal (two nodes or more), faded 3 m where the snow
      // begins and ends along the road, not where the road's piece does
      const runNodes = layer.iceRun ? iceNodes : snowNodes;
      for (let k = 0; k < runNodes.length; k++) {
        if (!runNodes[k]) continue;
        let e = k; while (e + 1 < runNodes.length && runNodes[e + 1]) e++;
        if (e > k) {
          const run = makeRoadDecal(baseNodes.slice(k, e + 1), 'Layer', parentName, {
            material: layer.material, renderPriority: layer.renderPriority, breakAngle: layer.breakAngle, textureLength: layer.textureLength,
            startEndFade: [k > 0 ? 3 : 0, e < runNodes.length - 1 ? 3 : 0],
          });
          if (run) { Object.defineProperty(run, '__layer', { value: layer.name, enumerable: false }); decals.push(run); }
        }
        k = e;
      }
      continue;
    }
    const shouldTrimAtJunction = layer.name.startsWith('line_') || layer.name.startsWith('edge_');
    let trimStartM = 0;
    let trimEndM = 0;
    if (shouldTrimAtJunction) {
      if (layer.name.startsWith('line_center')) {   // (also the second line of a double or mixed centre line)
        trimStartM = Math.max(0, startTrim.center || 0);
        trimEndM = Math.max(0, endTrim.center || 0);
      } else if (offset > 0.01) {
        trimStartM = Math.max(0, startTrim.pos || 0);
        trimEndM = Math.max(0, endTrim.pos || 0);
      } else if (offset < -0.01) {
        trimStartM = Math.max(0, startTrim.neg || 0);
        trimEndM = Math.max(0, endTrim.neg || 0);
      } else {
        trimStartM = Math.max(0, startTrim.center || 0);
        trimEndM = Math.max(0, endTrim.center || 0);
      }
      // Mirrored layers reverse node order, so endpoint-specific trim must swap.
      if (layer.mirrorByReversingNodes) {
        const tmp = trimStartM;
        trimStartM = trimEndM;
        trimEndM = tmp;
      }
    }
    // (a lane divider whose lane ends in a taper at this way's start or end: cut back by the taper's length)
    if (layer.name.startsWith('line_sep_') && options.dropTrim) {
      const d = options.dropTrim(offset);
      if (d.start && options.isRoadStart !== false) trimStartM = Math.max(trimStartM, d.start);
      if (d.end && options.isRoadEnd !== false) trimEndM = Math.max(trimEndM, d.end);
    }
    const trimmedNodes = shouldTrimAtJunction
      ? trimNodesByDistance(baseNodes, trimStartM, trimEndM)
      : baseNodes;
    const layeredNodes = maybeReverseDecalNodes(trimmedNodes, layer);
    if (layeredNodes.length < 2) continue;

    // Use names that the BeamNG Road Spline Tool recognizes.
    let levelName = 'Layer';
    if (layer.name === 'asphalt' || layer.name === 'dirt' || layer.name === 'paving') levelName = 'Base';
    else if (layer.name === 'line_center') levelName = 'Center Line';
    else if (layer.name === 'line_left') levelName = 'Edge Line - Left';
    else if (layer.name === 'line_right') levelName = 'Edge Line - Right';
    else if (layer.name === 'edge_left') levelName = 'Edge Blend - Left';
    else if (layer.name === 'edge_right') levelName = 'Edge Blend - Right';
    else if (layer.name === 'ai_path') levelName = 'AI Path';

    // Fade only at a road's true termini — never at internal chunk joins, or
    // every ~chunk boundary would show a gap. mirrored layers swap start/end.
    let startEndFade;
    if (layer.startEndFadeMag === 0) {
      startEndFade = [0, 0];   // written out: the engine's default is not documented
    } else if (Number.isFinite(layer.startEndFadeMag) && layer.startEndFadeMag > 0) {
      let s = options.isRoadStart ? layer.startEndFadeMag : 0;
      let e = options.isRoadEnd ? layer.startEndFadeMag : 0;
      if (layer.mirrorByReversingNodes) { const t = s; s = e; e = t; }
      startEndFade = [s, e];
    }

    const isBaseSurface = layer.name === 'asphalt' || layer.name === 'dirt' || layer.name === 'paving';
    const decal = makeRoadDecal(layeredNodes, levelName, parentName, {
      material: layer.material,
      renderPriority: isBaseSurface ? getSurfaceRenderPriority(highway, tags) : layer.renderPriority,
      breakAngle: Number.isFinite(layer.breakAngle) ? layer.breakAngle : 1,
      textureLength: Number.isFinite(layer.textureLength) ? layer.textureLength : 8,
      startEndFade,
      distanceFade: layer.distanceFade,
      drivability: layer.drivability,
    });

    // Only the drivable base layer feeds the AI/navigation graph; attach the
    // documented pathfinding fields there (oneWay, lanes, gatedRoad, …).
    if (decal && Number.isFinite(layer.drivability) && layer.drivability > 0 && options.navMetadata) {
      Object.assign(decal, options.navMetadata);
    }

    if (decal) {
      // Internal tags for the paint cut pass (removed before export).
      Object.defineProperty(decal, '__layer', { value: layer.name, enumerable: false });
      decals.push(decal);
    }
  }

  return decals;
}

/**
 * Convert OSM road features to BeamNG DecalRoad marking/edge objects.
 *
 * Each OSM way is clipped to the terrain's safe inner boundary before export.
 * Ways that cross the boundary are split into multiple DecalRoads at the
 * crossing point, so no node lands outside or too near the TerrainBlock edge
 * (which causes BeamNG's improvedSpline to float those segments in the air).
 *
 * DecalRoad nodes format: [x, y, z, halfWidth].
 *
 * Returns an empty array when no OSM data is available.
 */
// Lines stop this far outside a crossing road's carriageway (BeamNG.Earth
// roads.py: lines 2 m); edge blends stop at its asphalt.
const PAINT_CUT_MARGIN_M = { line: 2.0, edge: 0.0 };

export const isCutPaintLayer = (layerName) => typeof layerName === 'string'
  && (layerName.startsWith('line_') || layerName.startsWith('edge_'));

/**
 * Cut every painted line / edge blend where it runs onto another road's
 * carriageway (see roadMarkingCuts.js). A road ignores itself and the road
 * it simply continues into (an endpoint shared by exactly two roads).
 */
// another road's carriageway this far above or below (the solved road
// heights) is a different level: a stacked deck, a road under a bridge
const PAINT_CUT_LEVEL_M = 3;
// the road a line's own road continues into is followed this far along, through short pieces (the widest
// carriageway's half width and the lines' margin, with room to spare)
const PAINT_CUT_CHAIN_M = 30;

export function cutPaintAtOtherRoads(paintDecals, index, drivableRoads, ownersAtNode, zones = [], heightOf = null, merging = new Map(), splitPartners = new Map()) {
  if (paintDecals.length === 0 || index.segments.length === 0) return;
  let keptAtMerges = 0;
  const ignoredBy = new Map();
  // (each road's drawn length, for the walk below: summed once from the index)
  let lengthOf = null;
  const lengths = () => {
    if (lengthOf) return lengthOf;
    lengthOf = new Map();
    for (const sg of index.segments) lengthOf.set(sg.owner, (lengthOf.get(sg.owner) || 0) + fastHypot(sg.bx - sg.ax, sg.by - sg.ay));
    return lengthOf;
  };
  // A road ignores itself and the road it simply continues into, and on through short pieces: the piece after a short
  // one is the same carriageway still, and its end, which reaches its half width and the margin back along the road,
  // cut every line of the piece two joints before it (a road mapped in pieces of 8 and 10 m where its lanes change:
  // the centre line gone for 5 m at each joint; thecoachtoma, Discord 2026-12-14, Pramonės pr.). The walk goes on
  // from each end until PAINT_CUT_CHAIN_M of road lie between, through joints of exactly two roads only.
  const ignoreSetFor = (owner) => {
    if (ignoredBy.has(owner)) return ignoredBy.get(owner);
    const set = new Set([owner]);
    const seg = drivableRoads[owner];
    for (const first of [seg?.startKey, seg?.endKey]) {
      let key = first; let from = owner; let between = 0;
      while (key && between < PAINT_CUT_CHAIN_M) {
        const owners = ownersAtNode.get(key);
        if (!owners || owners.size !== 2) break;
        let next = null;
        owners.forEach((o) => { if (o !== from) next = o; });
        if (next === null || set.has(next)) break;
        set.add(next);
        if (from !== owner) chained.add(next);
        const ns = drivableRoads[next];
        between += lengths().get(next) || Infinity;
        key = ns?.startKey === key ? ns?.endKey : ns?.startKey;
        from = next;
      }
    }
    ignoredBy.set(owner, set);
    return set;
  };
  const chained = new Set();
  let removed = 0;
  let pieces = 0;
  for (const { decal, group, owner } of paintDecals) {
    let ignore = ignoreSetFor(owner);
    // (the lines of a carriageway split's roads carry on into each other, carriagewaySplits.js; the grass edge blends
    // are still cut where they lie on a partner, or one branch's verge strip lay across the other's lanes)
    if (decal.__layer.startsWith('line_') && splitPartners.has(owner)) ignore = new Set([...ignore, ...splitPartners.get(owner)]);
    // (a slip road merging into this road leaves its lane lines alone: services/mergingLinks.js)
    const merges = keptThroughMerge(decal.__layer) ? merging.get(owner) : null;
    if (merges?.size) { ignore = new Set([...ignore, ...merges]); keptAtMerges++; }
    const isLine = decal.__layer.startsWith('line_');
    const margin = isLine ? PAINT_CUT_MARGIN_M.line : PAINT_CUT_MARGIN_M.edge;
    // (a carriageway on another level never cuts it: both decks of a
    // double-deck bridge lost every lane line, each "under" the other)
    // (this road's own height at a point is read once, not once for every other road near it)
    let ownX = NaN; let ownY = NaN; let ownZ = null;
    const otherLevel = heightOf ? (o, x, y) => {
      if (x !== ownX || y !== ownY) { ownX = x; ownY = y; ownZ = heightOf(owner, x, y); }
      if (ownZ === null) return false;
      const zo = heightOf(o, x, y);
      return zo !== null && Math.abs(zo - ownZ) > PAINT_CUT_LEVEL_M;
    } : () => false;
    const runs = cutNodes(decal.nodes, (x, y) => (
      isOnOtherCarriageway(index, x, y, margin, (o) => ignore.has(o) || otherLevel(o, x, y))
      || (isLine && isInZone(zones, x, y))
    ));
    if (runs.length === 1 && runs[0].length === decal.nodes.length) continue; // untouched
    const at = group.__items.indexOf(decal);
    if (at < 0) continue;
    const replacements = runs.map((nodes, k) => ({
      ...decal,
      name: runs.length > 1 ? `${decal.name}_${k + 1}` : decal.name,
      persistentId: k === 0 ? decal.persistentId : generatePersistentId(),
      nodes,
      // A cut end is a clean paint edge, not a faded road terminus.
      ...(decal.startEndFade ? { startEndFade: [0, 0] } : {}),
    }));
    for (const r of replacements) {
      if (decal.__owner !== undefined) Object.defineProperty(r, '__owner', { value: decal.__owner, enumerable: false });
      if (decal.__layer !== undefined) Object.defineProperty(r, '__layer', { value: decal.__layer, enumerable: false });
    }
    group.__items.splice(at, 1, ...replacements);
    if (runs.length === 0) removed++;
    pieces += runs.length;
  }
  console.log(`[BeamNG Export] Paint cut at crossing roads: ${paintDecals.length} lines/blends → ${pieces} pieces (${removed} removed entirely). ${chained.size} road piece(s) beyond a short piece of the same road left out as cutters of its lines (followed up to ${PAINT_CUT_CHAIN_M} m along). Slip roads merging into a wider road: ${[...merging.values()].reduce((n, set) => n + set.size, 0)} merge(s) on ${merging.size} road(s); ${keptAtMerges} lane line(s) of those roads not cut by the slip road lying across them.`);
}

// A street paved apart from the one it meets (brick into asphalt) stops where
// its corners begin, a corner radius out from that street's edge, and the
// mouth between them takes the other street's surface (St. Augustine's brick
// lanes end at the cross street's concrete apron, not out across its asphalt).
// Only the lesser street is cut: by class, then plain surface over paving.
const SURFACE_CUT_RADIUS_M = { residential: 3, living_street: 3, unclassified: 3, service: 3, tertiary: 4.5, secondary: 6, primary: 6, trunk: 8 };

export const SURFACE_RANK = { motorway: 7, trunk: 6, primary: 5, secondary: 4, tertiary: 3, unclassified: 2, residential: 2, living_street: 1, service: 1 };

export const surfaceKeyOf = (tags = {}, americas = false) => {
  const s = String(tags.surface ?? '').trim().toLowerCase();
  return pavingOf(s, { americas }) || (CONCRETE_SURFACES.has(s) ? 'concrete' : UNPAVED_SURFACES.has(s) ? 'unpaved' : 'asphalt');
};

export const surfaceLook = (key) => (PAVING_MATERIALS[key]
  ? { material: PAVING_MATERIALS[key].material.name, textureLength: pavingLook(key).tileM }
  : key === 'concrete' ? { material: GLOBAL_DECAL_MATERIALS.concrete, textureLength: SURFACE_TEXTURE_LENGTH.concrete }
    : { material: GLOBAL_DECAL_MATERIALS.asphalt, textureLength: SURFACE_TEXTURE_LENGTH.asphalt });

// a corner's junction: the streets within this reach of its corner point
export const CORNER_JUNCTION_REACH_M = 7;

// how finely a street's centre line is tested for where its surface stops
const SURFACE_CUT_STEP_M = 0.25;

const MOUTH_NODE_GAP_M = 0.6;

export function cutSurfaceAtOtherSurfaces(surfaceDecals, carriageways, index, { americas = false, groupOf = () => null } = {}) {
  const byOwner = new Map(carriageways.map((cw) => [cw.owner, { cw, key: surfaceKeyOf(cw.tags, americas) }]));
  const rank = (cw) => (SURFACE_RANK[String(cw.highway).replace(/_link$/, '')] ?? 1) * 2 + (PAVING_MATERIALS[surfaceKeyOf(cw.tags, americas)] ? 0 : 1);
  // does (x, y) lie on (or within a corner radius of) a greater street of another surface?
  const crossAt = (owner, x, y) => {
    const me = byOwner.get(owner);
    if (!me || me.key === 'unpaved') return null;
    let best = null;
    for (const hit of carriagewaysAt(index, x, y, 8)) {
      const o = byOwner.get(hit.owner);
      if (!o || hit.owner === owner || o.key === me.key || o.key === 'unpaved' || rank(o.cw) <= rank(me.cw)) continue;
      const r = Math.max(SURFACE_CUT_RADIUS_M[me.cw.highway] ?? 3, SURFACE_CUT_RADIUS_M[o.cw.highway] ?? 3);
      if (carriagewaysAt(index, x, y, r).some((h) => h.owner === hit.owner)) { best = o; break; }
    }
    return best;
  };
  // Each street is judged along its own centre line, and its side-by-side
  // strips are cut where their stations leave it, so the paving ends in one
  // straight edge square to the street rather than in steps.
  const profiles = new Map();
  const profileOf = (owner) => {
    if (profiles.has(owner)) return profiles.get(owner);
    const me = byOwner.get(owner);
    let prof = null;
    if (me && me.cw.nodes.length >= 2) {
      const n = me.cw.nodes;
      const cum = [0];
      for (let i = 1; i < n.length; i++) cum.push(cum[i - 1] + fastHypot(n[i][0] - n[i - 1][0], n[i][1] - n[i - 1][1]));
      const length = cum[cum.length - 1];
      const pointAt = (st) => {
        let i = 1;
        while (i < n.length - 1 && cum[i] < st) i++;
        const span = cum[i] - cum[i - 1] || 1;
        const t = Math.max(0, Math.min(1, (st - cum[i - 1]) / span));
        const dx = n[i][0] - n[i - 1][0]; const dy = n[i][1] - n[i - 1][1]; const L = fastHypot(dx, dy) || 1;
        return { p: [n[i - 1][0] + dx * t, n[i - 1][1] + dy * t, n[i - 1][2] + (n[i][2] - n[i - 1][2]) * t], dir: [dx / L, dy / L] };
      };
      const steps = Math.max(1, Math.ceil(length / SURFACE_CUT_STEP_M));
      const blocked = [];
      for (let k = 0; k <= steps; k++) { const { p } = pointAt((k / steps) * length); blocked.push(crossAt(owner, p[0], p[1])); }
      // the stretches on another street (at the ends, or where it crosses
      // one midway) and the cut stations bounding them
      const spans = [];
      for (let k = 0; k <= steps; k++) {
        if (!blocked[k]) continue;
        let j = k; while (j < steps && blocked[j + 1]) j++;
        spans.push({ a: k ? (k / steps) * length : -Infinity, b: j < steps ? (j / steps) * length : Infinity, other: blocked[k] });
        k = j;
      }
      const cuts = spans.flatMap((sp) => [Number.isFinite(sp.a) ? sp.a : null, Number.isFinite(sp.b) ? sp.b : null]).filter((v) => v !== null).map((st) => ({ st }));
      const stationOf = (x, y) => {
        let best = Infinity; let st = 0;
        for (let i = 1; i < n.length; i++) {
          const ax = n[i - 1][0]; const ay = n[i - 1][1]; const dx = n[i][0] - ax; const dy = n[i][1] - ay; const L2 = dx * dx + dy * dy || 1;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
          const d = fastHypot(ax + dx * t - x, ay + dy * t - y);
          if (d < best) { best = d; st = cum[i - 1] + t * Math.sqrt(L2); }
        }
        return st;
      };
      const isCut = (st) => spans.some((sp) => st > sp.a && st < sp.b);
      prof = { n, length, pointAt, stationOf, isCut, cuts, spans, steps };
    }
    profiles.set(owner, prof);
    return prof;
  };
  // move a cut strip end along its strip onto the line square to the street
  // at the cut station
  const squareEnd = (run, atStart, prof) => {
    const e = atStart ? run[0] : run[run.length - 1];
    const q = atStart ? run[1] : run[run.length - 2];
    const st = prof.stationOf(e[0], e[1]);
    const c = prof.cuts.reduce((m, k) => (Math.abs(k.st - st) < Math.abs((m?.st ?? Infinity) - st) ? k : m), null);
    if (!c || Math.abs(c.st - st) > 1.5) return;
    const { p, dir } = prof.pointAt(c.st);
    const d = [e[0] - q[0], e[1] - q[1]]; const along = d[0] * dir[0] + d[1] * dir[1];
    if (Math.abs(along) < 1e-6) return;
    const t = -((e[0] - p[0]) * dir[0] + (e[1] - p[1]) * dir[1]) / along;
    if (Math.abs(t * fastHypot(d[0], d[1])) > 1.5) return;
    const moved = [e[0] + d[0] * t, e[1] + d[1] * t, e[2] + (e[2] - q[2]) * t, ...e.slice(3)];
    if (atStart) run[0] = moved; else run[run.length - 1] = moved;
  };
  let cut = 0;
  for (const { decal, group, owner } of surfaceDecals) {
    const prof = profileOf(owner);
    if (!prof || !prof.cuts.length) continue;
    const runs = cutNodes(decal.nodes, (x, y) => prof.isCut(prof.stationOf(x, y)));
    if (runs.length === 1 && runs[0].length === decal.nodes.length) continue;
    const at = group.__items.indexOf(decal);
    if (at < 0) continue;
    for (const run of runs) { squareEnd(run, true, prof); squareEnd(run, false, prof); }
    const replacements = runs.map((nodes, k) => {
      const r = { ...decal, name: runs.length > 1 ? `${decal.name}_${k + 1}` : decal.name, persistentId: k === 0 ? decal.persistentId : generatePersistentId(), nodes, ...(decal.startEndFade ? { startEndFade: [0, 0] } : {}) };
      for (const key of ['__owner', '__layer']) if (decal[key] !== undefined) Object.defineProperty(r, key, { value: decal[key], enumerable: false });
      return r;
    });
    group.__items.splice(at, 1, ...replacements);
    cut++;
  }
  // the mouth: the street's own line from the cut on into the other street,
  // at its full width, in the other street's surface
  const fills = [];
  for (const { cw, key } of byOwner.values()) {
    const prof = profileOf(cw.owner);
    if (!prof) continue;
    for (const sp of prof.spans) {
      if (!sp.other || sp.other.key === key) continue;
      const s0 = Math.max(0, sp.a); const s1 = Math.min(prof.length, sp.b);
      if (s1 - s0 < 0.5) continue;
      const pts = [prof.pointAt(s0).p];
      for (let i = 1; i < prof.n.length - 1; i++) {
        const st = prof.stationOf(prof.n[i][0], prof.n[i][1]);
        // (no node right beside the cut: the game's spline overshoots there)
        if (st > s0 + MOUTH_NODE_GAP_M && st < s1 - MOUTH_NODE_GAP_M) pts.push(prof.n[i]);
      }
      pts.push(prof.pointAt(s1).p);
      const nodes = pts.map(([x, y, z]) => [x, y, z, cw.half * 2]);
      const look = surfaceLook(sp.other.key);
      const decal = makeRoadDecal(nodes, sanitizeBeamNGObjectName(`mouth_${cw.owner}_${Math.round(s0)}`), 'road_mouths', { material: look.material, renderPriority: 14, breakAngle: 2, textureLength: look.textureLength, distanceFade: [300, 100] });
      if (decal) fills.push(decal);
    }
  }
  if (cut || fills.length) console.log(`[BeamNG Export] Surfaces cut at other surfaces: ${cut} decals trimmed, ${fills.length} junction mouths in the cross street's surface.`);
  return fills;
}

// Road paint and sign style by location: 'americas' (yellow centre lines,
// US signs; also BeamNG's US default when the location is unknown) or
// 'white' (white centre lines, Vienna-convention signs) everywhere else.
export function getMarkingStyle(roadRules) {
  return !roadRules?.countryCode || roadRules.region === 'Americas' ? 'americas' : 'white';
}

export const isBridgeRoad = (tags = {}) => (
  (!!tags.bridge && tags.bridge !== 'no')
  || tags.man_made === 'bridge'
  || tags.location === 'elevated'
  || tags.location === 'overground'
);
