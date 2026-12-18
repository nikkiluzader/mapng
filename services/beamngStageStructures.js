// Bridges, railways and tunnels solved with the ground, and the spawn point.
// Stages of the level export (runBeamNGLevelExport in exportBeamNGLevel.js runs them in order). Each takes
// what it needs from the export's shared object and leaves on it what later stages need.
import { isWinter, winterIcyRoads } from './winterWonderland.js';
import { damAt, damTopGeometry, assignDamAxes, settleDamEnds } from './dams.js';
import { levelCrossingBarriers } from './levelCrossingBarriers.js';
import { findBridgeTowers, towerHouseTags } from './bridgeTowers.js';
import {
  CHANNEL_BED_MAX_M, CHANNEL_ROAD_CLEAR_M, carveRiverChannels, carveWaterUnderDecks, fillRemnants, levelUnderDecks,
  lowerSeabed, planLakes, planRivers, RIVER_SEAM_RAMP_M,
} from './beamngWater.js';
import { chunkRiverRules, freeProjection } from './chunkSeamRivers.js';
import { geoToWorldPoint } from './terrainLookup.js';
import { part } from './tagModels.js';
import { buildingsUnderDecks } from './buildingsUnderDecks.js';
import { findPortalBuildings, portalBuildingTags } from './portalBuildings.js';
import { styleDecks, linkCrossings, linkArchCrossings, thinArchDecks } from './bridgeStyles.js';
import { decksFromSolver, applySolvedHeights, roadLinesFromSolver } from './structures/adapters.js';
import { checkRoadSurface } from './structures/metrics.js';
import { gradeTurningCircle } from './turningCircles.js';
import {
  buildSidewalkMeshesParallel, lowerUnderWallDecks, CURB_ONLY_M, sidewalkFootways, streetSides, footwayReach,
} from './beamngSidewalks.js';
import { widenDecksForSidewalks, deckHeightAt, hitsDeck, deckEdges, PARAPET_W_M } from './beamngBridges.js';
import { hitsTunnel, tunnelTubes, markGroundInTubes } from './beamngTunnels.js';
import { buildCarriagewayIndex, isOnOtherCarriageway } from './roadMarkingCuts.js';
import { RAIL_DEPTH_M, railHalfWidth } from './railways.js';
import { pathCrossingPads } from './railTrack.js';
import { composeTerrainParallel } from './composeWorker.js';
import { gradePaved, VERGE_RAISE_MAX_M } from './pavedArea.js';
import { levelGroundUnderPaths, PATH_MAX_CHANGE_M } from './pathGround.js';

const PATH_ROAD_MARGIN_M = 0.5;   // (ground this near a road is the road's: never moved for a path)
import { VERGE_M, VERGE_BLEND_M } from './pavedSidewalks.js';
import { fastHypot } from './fastMath.js';
import { BEAMNG_EXPORT_SERVICE_LOG, getTerrainHeightAtWorldXY, generatePersistentId } from './beamngExportBase.js';
import { findRoadSpawn } from './beamngSpawn.js';
import { splitOnDecks, coastLinesOf } from './beamngWaterObjects.js';
import { isRaisedBuildingPart } from './beamngRoadStyles.js';
import { RAIL_BED_PAD_M, railBedRings } from './beamngStreetFurniture.js';
import { getMarkingStyle, sidewalkPieces } from './beamngRoadLayers.js';
import { buildWaterLookup, LAKE_KEEP_M } from './beamngWaterLookup.js';
import { heightMapEditor } from './beamngHeightEdits.js';
import { buildDeckPaths } from './beamngJunctionPaint.js';
import { isOpenGround, HOUSE_BUILDINGS, HOUSE_RING_MAX_M2 } from './beamngBarriers.js';
import { buildClearanceIndex } from './beamngVegetation.js';
import {
  buildLevelRailways, generateBridgeDAEs, generateTunnelDAEs, buildTunnelGroups,
} from './beamngStructureModels.js';
import { PATH_HIGHWAYS, tunnelFootprints } from './beamngDecalRoads.js';

// (a raised or cut street's fill past its sidewalk's outer edge: the curb's back and a hair)
const WALK_FILL_EDGE_M = 0.3;
// (a sidewalk moved with its approach: the ground at its outer edge this near the road's height, else put back)
const APPROACH_FOLLOW_M = 0.3;
const APPROACH_FOLLOW_PAST_M = 0.5;   // (read this far past the sidewalk's outer edge: the slab and its skirt reach there)
const APPROACH_END_IN_M = 2;         // (a line's end node read this far in along it)
export async function exportStructures(ex) {
  const {
    decalRoads, roadPart, options, includeSidewalks, shapingOptions, exportTerrainData, squareSize, yield_, levelName,
    footprint, resolvedRightHandDrive, includeWater, seaLevelOffset, shapeExtras, includeBuildings, includeRoads,
    beginStep, shaping, sidewalkLook,
  } = ex;
  // Bridges: decks for the bridge roads; nothing ground-bound (sidewalks,
  // props, lamps) is built along them, nothing tall stands up into them.
  // Structure solver v2 terrain (stage E), behind a test switch until the
  // bridge and tunnel objects come from the solver too: the terrain the
  // solved roads need, composed and written in one pass over the result.
  const sg = decalRoads.structureGraph;
  // v2: bridge decks from the solver's deck stretches, every road decal at
  // its solved height (the terrain is composed just below)
  await roadPart('terrain');
  // (each sidewalk street's sidewalk reach past its edge, m, and its nodes moved near decks: set with the solved heights,
  // checked once the ground is composed, below)
  const walkOf = new Map();
  const pavedReachOf = new Map();   // (and out to a mapped sidewalk along it, which the paved model lays at its height)
  let nearDeckMoved = [];
  if (options.structureSolver === 'v2' && sg?.classes) {
    // the solver's widths up to the widths the roads are drawn at (shoulders,
    // parking lanes): the terrain cores and decks must cover the drawn road
    const drawnHalf = new Map();
    for (const cw of decalRoads.carriageways || []) drawnHalf.set(cw.owner, Math.max(drawnHalf.get(cw.owner) || 0, cw.half || 0));
    for (const e of sg.edges) { const h = drawnHalf.get(e.seg); if (h > e.half) e.half = h; }
    // (the carriageways with a sidewalk or a curb built along them, for their heights below: streetSides; a town street
    // with a sidewalk or a bare curb, a curbed one only with a sidewalk (bare curbs outside town floated, the deck car park); a footway beside a mountain highway counted as its sidewalk
    // moved the highway's edges, creases all along it (Zion in the sweep))
    const sidewalkOwners = new Set();
    if (includeSidewalks && shapingOptions.terrain && shapingOptions.roads && Array.isArray(decalRoads.carriageways)) {
      const open = decalRoads.carriageways.filter((cw) => !cw.bridge && !cw.tunnel && cw.nodes?.length >= 2);
      const mappedWalks = sidewalkFootways(exportTerrainData.osmFeatures, (p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0));
      const sides = streetSides(open, mappedWalks);
      const reachOf = footwayReach(open, mappedWalks);
      for (const cw of open) { const sd = sides.get(cw); const w = sd ? Math.max(sd.left || 0, sd.right || 0) : 0; if ((cw.urban && w > 0) || (cw.curbed && w > CURB_ONLY_M)) { sidewalkOwners.add(cw.owner); walkOf.set(cw.owner, Math.max(walkOf.get(cw.owner) || 0, w)); pavedReachOf.set(cw.owner, Math.max(pavedReachOf.get(cw.owner) || 0, w, reachOf.get(cw) || 0)); } }
      // (and their sidewalks' width on the edges: a raised or cut approach is composed and walled out past its
      // sidewalks, which go up and down with the road (terrainCompose.js, wingWalls.js); built for the road alone, the
      // fill ended at the curb and a lifted sidewalk overhung it (the deck car park, 2026-11-27), so the sidewalks were
      // held at the ground within 40 m of a deck, up to 5 m under the road on 30 m data (2026-12-04))
      let walkEdges = 0;
      for (const e of sg.edges) { const w = walkOf.get(e.seg); if (w > 0) { e.walk = w + WALK_FILL_EDGE_M; walkEdges++; } }
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Sidewalk streets: ${sidewalkOwners.size} carriageway(s) with a sidewalk or curb; ${walkEdges} structure edge(s) composed out past their sidewalks where raised or cut.`);
    }
    // (a dam with a road on it shaped round that road: services/dams.js)
    // (and one nothing drives over: the path or service road along its crest, else its own line: dams.js)
    if (sg.dams?.length) {
      assignDamAxes(sg, decalRoads.pedestrianStreets || []);
      // (and its top's ends at the banks' ground: no kerb across the road where it comes onto the dam)
      settleDamEnds(sg.dams, (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize));
    }
    const decks = decksFromSolver(sg);
    const parts = decks.flatMap((d) => d.parts);
    sg.built = true;
    decalRoads.bridges.decks = decks;
    decalRoads.bridges.roadLines = roadLinesFromSolver(sg);
    decalRoads.bridges.partInfo = parts.map((p) => ({ ...p.osm, structure: p.structure ?? null, landing: false, carried: false }));
    // the carriageways on the solver's decks are bridges: split where a
    // road's deck stretch begins and ends (today's builder flags them as it
    // lays them; a v2 deck's road came out as ground: sidewalks and quays
    // built beside the deck, rivers cut under every bridge)
    if (Array.isArray(decalRoads.carriageways)) {
      const split = splitOnDecks(decalRoads.carriageways, parts, sg.edges);
      decalRoads.carriageways.splice(0, decalRoads.carriageways.length, ...split);
    }
    // (tunnels still come from today's builder: their roads keep its heights)
    const applied = applySolvedHeights(decalRoads, sg, { skipOwners: new Set(decalRoads.tunnels?.bySeg?.keys?.() || []) });
    // (and the carriageways with sidewalks along them (only those: the curbs, verges and edges of other roads read them
    // too, and moved they made spikes and creases in the sweep; not on decks or in tunnels), where the ground is composed to the
    // solved heights: left at the ground they were laid on, a road the solver lifted over the levelled ground had its
    // sidewalks 0.9 m under it, a slot along both edges (Sabile's Meza iela on 30 m data, 2026-11-27))
    const cwApplied = Array.isArray(decalRoads.carriageways) && shapingOptions.terrain && shapingOptions.roads
      ? applySolvedHeights([{ __items: decalRoads.carriageways.filter((cw) => !cw.bridge && !cw.tunnel && !cw.carried && sidewalkOwners.has(cw.owner)).map((cw) => ({ __owner: cw.owner, nodes: cw.nodes })) }], sg, { skipOwners: new Set(decalRoads.tunnels?.bySeg?.keys?.() || []), groundOnly: true })
      : { nodes: 0 };
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Structure solver v2: ${decks.length} deck(s) of ${parts.length} part(s); ${applied.nodes} road nodes in ${applied.decals} decals at their solved heights; ${cwApplied.nodes} carriageway node(s) with them (sidewalks and curbs follow).`);
    nearDeckMoved = cwApplied.nearDeck?.moved || [];
    if (cwApplied.nearDeck) {
      const h = cwApplied.nearDeck;
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Sidewalks near decks: ${h.nodes} carriageway node(s) on the ground within 40 m of a deck ${h.held ? 'kept their laid height' : 'moved to the solved road with the rest'} (their sidewalks and curbs too); ${h.over05} of them more than 0.5 m from it, the most ${h.maxGap.toFixed(2)} m${h.held ? '' : ' (the approach composed and walled out past the sidewalks)'}.`);
      globalThis.__mapngProbe?.nearDeck?.(h.pts);   // (a probe's hook: scratch/swarea/probe/neardeck-hook.mjs)
    }
    await yield_();
  }
  if ((options.structureSolver === 'v2-terrain' || options.structureSolver === 'v2') && sg?.classes) {
    const t0 = performance.now();
    // (the ground today's tunnels dug out, their cuttings, is theirs: only a
    // road's own surface is composed over it; their fill and cover is
    // composed as any ground)
    const tunnelGraded = decalRoads.tunnels?.graded;
    // (on worker threads in bands of rows where there are some: services/composeWorker.js; the same result. The
    // keep / tube tests go with the pixel sets they test, which the workers take as masks)
    const composed = await composeTerrainParallel(sg, {
      heightMap: exportTerrainData.heightMap, width: exportTerrainData.width, height: exportTerrainData.height,
      worldSize: exportTerrainData.width * squareSize, minHeight: Number(exportTerrainData.minHeight) || 0,
      keep: tunnelGraded?.size ? (idx) => tunnelGraded.has(idx) : null,
      keepSet: tunnelGraded?.size ? tunnelGraded : null,
      tube: decalRoads.tunnels?.tube?.size ? (idx) => decalRoads.tunnels.tube.has(idx) : null,
      tubeSet: decalRoads.tunnels?.tube?.size ? decalRoads.tunnels.tube : null,
      inside: decalRoads.tunnels?.inside?.size ? decalRoads.tunnels.inside : null,
      skip: sg.shaping?.skip || null,
    });
    const hm = heightMapEditor(exportTerrainData);
    // (nothing composed inside a dam: the terrain there as the data has it)
    const inDam = sg.dams?.length ? (() => {
      const W = exportTerrainData.width; const H = exportTerrainData.height; const ws = W * squareSize;
      return (idx) => damAt(sg.dams, ((idx % W) / W - 0.5) * ws, (0.5 - (Math.floor(idx / W) + 1) / H) * ws);
    })() : null;
    composed.apply((idx, v) => { if (!inDam?.(idx)) hm.set(idx, v); });
    // (a sidewalk street lifted or lowered with its approach near a deck: back to its laid height wherever the ground
    // under its sidewalks could not follow, another road beside it holding the fill; there a lifted sidewalk floated
    // and sank along the bank, up to 2.5 m (the deck car park on 30 m data, 2026-12-05))
    if (nearDeckMoved.length) {
      const halfOf = new Map((decalRoads.carriageways || []).map((cw) => [cw.owner, cw.half || 0]));
      let back = 0; let kept = 0;
      for (const { nodes, i, laid, owner } of nearDeckMoved) {
        const p = nodes[i]; const a = nodes[Math.max(0, i - 1)]; const b = nodes[Math.min(nodes.length - 1, i + 1)];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1e-6) continue;
        const nx = -(b[1] - a[1]) / L; const ny = (b[0] - a[0]) / L;
        // (a line's end node read APPROACH_END_IN_M in along it: at a deck's end, out to the side is the ground round
        // the deck's end, never filled past the road, and the last node's sidewalk was put back 2.5 m under the road)
        const tx = (b[0] - a[0]) / L; const ty = (b[1] - a[1]) / L;
        const inward = i === 0 ? APPROACH_END_IN_M : i === nodes.length - 1 ? -APPROACH_END_IN_M : 0;
        const sx = p[0] + tx * inward; const sy = p[1] + ty * inward;
        // (out past the paving the paved model lays at the street's height: its own sidewalk, or a mapped one along it,
        // which the fill does not reach: composed out to one, the paving floated and sank along the bank, 2.5 m)
        const out = (halfOf.get(owner) || 0) + (pavedReachOf.get(owner) || 0) + APPROACH_FOLLOW_PAST_M;
        const off = Math.max(...[1, -1].map((s) => Math.abs(getTerrainHeightAtWorldXY(sx + nx * s * out, sy + ny * s * out, exportTerrainData, squareSize) - p[2])));
        if (off > APPROACH_FOLLOW_M) { p[2] = laid; back++; } else kept++;
      }
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Sidewalks near decks: ${kept} moved node(s) kept with the road (the ground under their sidewalks followed); ${back} put back to their laid height (the ground beside them could not follow, more than ${APPROACH_FOLLOW_M} m off at the sidewalk's outer edge).`);
    }
    sg.terrain = { ...composed.stats, ms: Math.round(performance.now() - t0) };
    sg.terrain.surface = checkRoadSurface(sg.previewLines || [], (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize));
    if (globalThis.__MAPNG_STRUCT_DEBUG) globalThis.__MAPNG_STRUCT_DEBUG(sg, { decalRoads, groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize) });
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Structure solver v2 terrain: ${composed.stats.pixels} pixels in ${composed.stats.corridors} corridors, ${composed.stats.capped} held under decks, ${sg.terrain.ms} ms.`);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Side roads at through roads: ${composed.stats.sideArms ?? 0} side road end(s) whose first metres lie under a through road's lanes left as that road's surface (${composed.stats.shortSideArms ?? 0} of them short roads still under the lanes at their middle: taken up to there).`);
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Road ends at a node the road carries on through: ${composed.stats.carriedEnds ?? 0} rounded end(s) shaped at the road's own grade, not level.`);
    await yield_();
  }
  // Railways (services/railways.js, railTrack.js): the track on the solved
  // profiles, the crossings' surfaces and the trams in their streets
  let railways = null;
  if (options.structureSolver === 'v2' && sg?.railSegments && sg.classes && sg.profile) {
    try {
      await roadPart('railways');
      railways = buildLevelRailways(sg, exportTerrainData, squareSize, levelName);
      // the barriers at the level crossings, arms raised (levelCrossingBarriers.js; their meshes go with the sidewalk tiles)
      railways.barriers = levelCrossingBarriers(sg, [...(sg.railCrossings || []), ...(sg.railUnjoined || [])], {
        tagsOf: (e) => sg.railSegments?.[e.seg]?.tags || {}, leftHand: !!exportTerrainData.roadRules?.leftHandTraffic, pathClasses: PATH_HIGHWAYS,
        nodes: (exportTerrainData.osmFeatures || []).filter((f) => f.type === 'level_crossing' && f.geometry?.length).map((f) => { const [x, y] = geoToWorldPoint(f.geometry[0].lat, f.geometry[0].lng, exportTerrainData, squareSize, 0); return { x, y, tags: f.tags || {} }; }),
        log: (msg) => console.log(`${BEAMNG_EXPORT_SERVICE_LOG} ${msg}`),
      });
      if (railways.decals.length) decalRoads.push({ class: 'SimGroup', name: 'railways', persistentId: generatePersistentId(), __parent: 'Decal_Roads', __items: railways.decals });
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Railways: ${railways.stats.trackKm} km of track, ${railways.daes.length} object(s), ${railways.stats.triangles} triangles, ${railways.stats.crossings} road level crossing(s), ${railways.stats.pathCrossings ?? 0} path crossing(s) (paths over the line at grade, ones a road's node shares too), ${railways.stats.streetTramKm} km of tram in streets.`);
    } catch (err) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Railway track skipped: ${err?.message || err}`);
      railways = null;
    }
    await yield_();
  }
  const bridgeDecks = decalRoads.bridges?.decks || [];
  // Tunnels likewise: no sidewalks, lamps or props inside, nothing standing
  // in a tube, a headwall or a cutting's walls (the hill over it is free).
  const tunnelList = decalRoads.tunnels?.tunnels || [];
  const groundCarriageways = (decalRoads.carriageways || []).filter((cw) => !cw.bridge && !cw.tunnel);
  // (the cul-de-sacs' rings: in the sidewalks, the ground keep-offs and the paint under roads; not where things are
  // built along a street: lamps, props, signs, the spawn)
  const turningRings = decalRoads.turningCircles || [];
  const groundWithRings = turningRings.length ? [...groundCarriageways, ...turningRings] : groundCarriageways;
  // (service roads and cycleways with their own sidewalk tagged: the sidewalk builder's alone, not streets for lamps,
  // signs or props)
  // (each point at the finished ground's height, the ground the way's own decal lies on: at the surveyed height the
  // slab beside a cycleway under a railway's raised approach graded a 6.8 m trench into it (Amsterdam Centraal, sweep
  // 2026-11-24), the cycle path itself still on top)
  // (and the bank test again on the shaped ground: on coarse elevation a railway's embankment is only raised by the
  // shaping, after the first test on the surveyed ground; t30 Amsterdam Centraal)
  const shapedAt = (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize);
  const sidewalkWays = (decalRoads.sidewalkWays || []).flatMap((w) => sidewalkPieces(w.nodes, w.half, w.tags, shapedAt)
    .map((piece, k) => ({ ...w, owner: `${w.owner}_${k}`, tags: piece.tags, nodes: piece.nodes.map((p) => [p[0], p[1], shapedAt(p[0], p[1]), p[3]]) })));
  console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Sidewalks: ${sidewalkWays.length ? `${sidewalkWays.length} piece(s) of service road or cycleway with a sidewalk of their own tagged (${[...new Set(sidewalkWays.map((w) => w.highway))].join(', ')}) built along like streets` : 'no service road or cycleway tags a sidewalk of its own'}.`);
  // (a railway's track bed: no road sign stands on it. A road curving beside a line put its chevrons on the track,
  // and a sign at a junction by a level crossing stood between the rails)
  const nearRail = railways?.lines?.length ? buildClearanceIndex(railways.lines) : null;
  const onRailBed = (x, y, margin = 0.5) => !!nearRail && nearRail(x, y, margin);
  const underDeck = (x, y, z, zTop, margin) => (bridgeDecks.length > 0 && hitsDeck(bridgeDecks, x, y, z, zTop, margin))
    || (tunnelList.length > 0 && hitsTunnel(tunnelList, x, y, z, zTop));
  // the spawn on a drawn road, not on the OSM line 3 m over the terrain (the
  // road nearest the centre was Zion's tunnel: the car dropped onto the cliff
  // over it)
  // (a shaped level: the spawn on the footprint, on ground)
  const offShape = footprint
    ? (x, y) => { const N = footprint.size; const i = Math.floor(x / squareSize + N / 2); const j = Math.floor(y / squareSize + N / 2); return !footprint.keepSquare(i, j); }
    : null;
  const roadSpawn = findRoadSpawn(groundCarriageways, (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize), offShape ? (x, y, z, zt) => offShape(x, y) || underDeck(x, y, z, zt) : underDeck, { leftHandTraffic: resolvedRightHandDrive, centre: ex.levelCentreXY });
  if (footprint) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Shape: spawn ${roadSpawn ? 'on a road inside the footprint' : 'not found on a road inside the footprint (the fallback stands)'}.`);
  if (roadSpawn) ({ position: ex.spawnPosition, rotationMatrix: ex.spawnRotationMatrix, score: ex.spawnScore } = roadSpawn);
  if (ex.levelCentreXY) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: spawn offered to the level: ${roadSpawn ? `on a road at (${roadSpawn.position.map((v) => v.toFixed(1)).join(', ')}), score ${roadSpawn.score.toFixed(0)} (metres from the level's centre at (${ex.levelCentreXY.map((v) => v.toFixed(0)).join(', ')}) here, plus the road class's penalty)` : 'none on a road (the fallback stands, offered last)'}.`);
  await yield_();
  await roadPart('beds');
  // water under the decks: its bed carved there (the elevation data often
  // holds the deck itself, a dam the river hid in), before the bridges are
  // built over it (their arches spring from the bed)
  // (each part's drawn half widths per point: decks widen where they join and fork)
  for (const d of bridgeDecks) deckEdges(d).forEach((e, i) => { d.parts[i].halfL = e.hl; d.parts[i].halfR = e.hr; });
  let underDeckBeds = 0;
  ex.lampGlowCount = 0;   // (street lamps' night glows, lampGlow.js)
  // the ground roads the rivers keep off and the lake beds' quays (a deck's
  // stretch is no ground carriageway: splitOnDecks)
  const riverRoads = () => groundWithRings.map((c) => ({ points: c.nodes, half: c.half }));
  let deckCover = null;
  const W0 = exportTerrainData.width; const H0 = exportTerrainData.height;
  if (bridgeDecks.length > 0) {
    const W = W0; const H = H0; const worldSize = W * squareSize;
    const covered = new Uint8Array(W * H);
    for (const d of bridgeDecks) {
      const edges = deckEdges(d);
      d.parts.forEach((p, pi) => {
        for (let i = 0; i + 1 < p.xy.length; i++) {
          const [ax, ay] = p.xy[i]; const [bx, by] = p.xy[i + 1];
          const reach = Math.max(edges[pi].hl[i], edges[pi].hr[i], edges[pi].hl[i + 1], edges[pi].hr[i + 1]) + PARAPET_W_M + 1;
          const L = fastHypot(bx - ax, by - ay); const n = Math.max(1, Math.ceil(L / (squareSize * 0.5)));
          for (let k = 0; k <= n; k++) {
            const x = ax + ((bx - ax) * k) / n; const y = ay + ((by - ay) * k) / n;
            const cc = (x / worldSize + 0.5) * W; const rr = ((0.5 - y / worldSize) * H - 1); const rp = reach / squareSize;
            for (let r = Math.max(0, Math.floor(rr - rp)); r <= Math.min(H - 1, Math.ceil(rr + rp)); r++) {
              for (let c = Math.max(0, Math.floor(cc - rp)); c <= Math.min(W - 1, Math.ceil(cc + rp)); c++) if (fastHypot(c - cc, r - rr) <= rp) covered[r * W + c] = 1;
            }
          }
        }
      });
    }
    deckCover = covered;
  }
  // the rivers planned once, on the ground before any bed is dug (planned
  // after the lake beds, a canal through a lake took its surface from the
  // bed: 1.3 m under the lake beside it)
  let riverPlan = null;
  const waterPlan = ex.options?.levelWater || null;
  const chunkRivers = ex.options?.levelTerrainChunk === true && Number.isFinite(ex.options?.levelSizeM) && ex.levelCentreXY
    ? chunkRiverRules({ windowM: exportTerrainData.width * squareSize, levelSizeM: ex.options.levelSizeM, levelCentreXY: ex.levelCentreXY, seamRivers: ex.options.seamRivers || null, chunkMin: Number(exportTerrainData.minHeight) || 0 })
    : null;
  // (a lake's level from the level's plan, here world z over this chunk's lowest point)
  const plannedLevelOf = waterPlan ? (f) => { const v = waterPlan.levelOf(f); return v == null ? v : v - (Number(exportTerrainData.minHeight) || 0); } : null;
  if (includeWater) {
    try {
      riverPlan = planRivers({
        features: exportTerrainData.osmFeatures || [],
        // (a chunk: places outside its window stay where they are, services/chunkSeamRivers.js)
        toWorld: chunkRivers ? freeProjection(exportTerrainData, squareSize) : (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0),
        heightAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
        roads: riverRoads(),
        // (a chunk of a level: the surfaces the whole map planned, services/levelWater.js)
        surfaceOf: waterPlan?.riversFor ? waterPlan.riversFor(Number(exportTerrainData.minHeight) || 0) : null,
        // (and which outlines are area water, with no ribbon in them)
        levelOf: plannedLevelOf,
        // (a chunk of a level: where it knows the ground, and its finished neighbours' surfaces, services/chunkSeamRivers.js)
        ...(chunkRivers ? { known: chunkRivers.known, pinOf: chunkRivers.pinOf } : {}),
      });
      if (chunkRivers) {
        const st = riverPlan.stats; const zMin = Number(exportTerrainData.minHeight) || 0;
        // (handed to the chunks after this one, absolute heights)
        ex.finalRivers = (riverPlan.surfaces || []).map(([x, y, z, kind, chain, i]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100, Math.round((z + zMin) * 1000) / 1000, kind, chain, i]);
        console.log(`${BEAMNG_EXPORT_SERVICE_LOG} River surfaces in this chunk: ${st.surfacesPinned || 0} node(s) at the height a finished neighbour planned, ${st.surfacesUnknown || 0} outside this chunk's window take no height from its ground (the never-rising rule runs through them), ${st.surfacesRamped || 0} raised toward a neighbour's surface over the last ${RIVER_SEAM_RAMP_M} m before it; ${st.seamSteps ? `${st.seamSteps} place(s) where this chunk's surface still meets a neighbour's from below (the ground across the channel is lower; worst ${st.seamStepWorst.toFixed(2)} m)` : 'no step up to a neighbour\'s surface left'}; ${ex.finalRivers.length} node(s) handed to the chunks after this one.`);
      }
      if (waterPlan?.riversFor) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} River surfaces from the level's plan: ${riverPlan.stats.surfacesPlanned || 0} node(s) at the whole map's surface, ${riverPlan.stats.surfacesOwn || 0} judged here (no planned node of their kind near).`);
      if (plannedLevelOf) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} River outlines from the level's plan: ${riverPlan.stats.areasPlanned || 0} area water (no ribbon in them), ${riverPlan.stats.nodesInAreaWater || 0} river node(s) left out inside area water.`);
      // (a test hook, as __MAPNG_STRUCT_DEBUG: the planned rivers)
      if (typeof globalThis.__MAPNG_RIVER_DEBUG === 'function') globalThis.__MAPNG_RIVER_DEBUG(riverPlan);
    } catch (err) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Rivers not planned: ${err?.message || err}`);
    }
  }
  // the deck's own shape in the elevation data levelled away under it (a dam
  // over the sea, a lake, a valley), its ends on their abutments' fill left
  let levelledUnderDecks = 0;
  const loweredUnderDecks = new Set();   // (for the remnant fill after the beds)
  if (bridgeDecks.length > 0 && shapingOptions.terrain && shapingOptions.bridges) {
    try {
      // where water lies beside a deck: the sea, a lake, a river's width
      const seaLocal = -(Number(exportTerrainData.minHeight) || 0) + (Number(seaLevelOffset) || 0);
      const lakePolys = includeWater ? planLakes({
        features: exportTerrainData.osmFeatures || [],
        toWorld: (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0),
        heightAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
        levelOf: plannedLevelOf,
      }).lakes.map((l) => l.poly) : [];
      const riverSegs = (riverPlan?.rivers || []).flatMap((r) => r.nodes.slice(0, -1).map((a, i) => [a, r.nodes[i + 1]]));
      // (river segments by grid cell, each over its box padded by its own reach: a point looks only at its cell's,
      // the same answer as asking every segment; it ran for every pixel under a city's decks)
      const RIVER_CELL = 32;
      const riverCells = new Map();
      for (const seg of riverSegs) {
        const [a, b] = seg; const r = Math.max(a[3] || 0, b[3] || 0) / 2 + 1 + 1e-6;
        if (!Number.isFinite(r)) { riverCells.clear(); riverCells.set('all', riverSegs); break; }
        for (let gx = Math.floor((Math.min(a[0], b[0]) - r) / RIVER_CELL); gx <= Math.floor((Math.max(a[0], b[0]) + r) / RIVER_CELL); gx++) {
          for (let gy = Math.floor((Math.min(a[1], b[1]) - r) / RIVER_CELL); gy <= Math.floor((Math.max(a[1], b[1]) + r) / RIVER_CELL); gy++) {
            const k = `${gx},${gy}`; if (!riverCells.has(k)) riverCells.set(k, []); riverCells.get(k).push(seg);
          }
        }
      }
      const riversAt = (x, y) => riverCells.get('all') || riverCells.get(`${Math.floor(x / RIVER_CELL)},${Math.floor(y / RIVER_CELL)}`) || [];
      const wet = (x, y) => {
        if (getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize) <= seaLocal + 0.5) return true;
        if (lakePolys.some((p) => p.contains(x, y))) return true;
        return riversAt(x, y).some(([a, b]) => {
          const vx = b[0] - a[0]; const vy = b[1] - a[1]; const L2 = vx * vx + vy * vy || 1e-9;
          const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / L2));
          return fastHypot(a[0] + vx * t - x, a[1] + vy * t - y) <= (a[3] + (b[3] - a[3]) * t) / 2 + 1;
        });
      };
      // (ground roads and their sidewalks keep their ground)
      const keepRoads = buildCarriagewayIndex(groundWithRings.map((cw) => ({ ...cw, half: (cw.half || 3) + LAKE_KEEP_M })));
      const lev = levelUnderDecks(bridgeDecks, {
        heightMap: exportTerrainData.heightMap, width: W0, height: H0, worldSize: W0 * squareSize, minHeight: Number(exportTerrainData.minHeight) || 0,
      }, (x, y) => isOnOtherCarriageway(keepRoads, x, y, 0, () => false), PARAPET_W_M, wet);
      const hmLev = heightMapEditor(exportTerrainData);
      lev.apply((idx, v) => hmLev.set(idx, v));
      for (const i of lev.indices()) loweredUnderDecks.add(i);
      levelledUnderDecks = lev.pixels;
    } catch (err) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Levelling under decks skipped: ${err?.message || err}`);
    }
  }
  // every river's channel (beamngWater.js carveRiverChannels): the elevation data holds its surface, not its bed
  // (terrain shaping on only: with it off the terrain stays as surveyed; run regardless, the sweep's untouched and
  // noshape cells grew spikes and creases along every stream, 2026-11-24)
  if (includeWater && shapeExtras && riverPlan?.rivers?.length) {
    try {
      // (8 m clear of every ground road's edge: a canal beside a quay street is already a sunken channel the survey
      // shows, and dug deeper it made folds beside the street: the sweep's w_amsterdam, 2026-11-24)
      const chKeep = buildCarriagewayIndex(groundWithRings.map((cw) => ({ ...cw, half: (cw.half || 3) + CHANNEL_ROAD_CLEAR_M })));
      const ch = carveRiverChannels(riverPlan.rivers, {
        heightMap: exportTerrainData.heightMap, width: W0, height: H0, worldSize: W0 * squareSize, minHeight: Number(exportTerrainData.minHeight) || 0,
      }, (x, y) => isOnOtherCarriageway(chKeep, x, y, 0, () => false));
      const hmCh = heightMapEditor(exportTerrainData);
      ch.apply((idx, v) => hmCh.set(idx, v));
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} River channels: ${ch.pixels} grid point(s) lowered under ${riverPlan.rivers.length} river piece(s) (bed to its depth under the surface, at most ${CHANNEL_BED_MAX_M} m; ground roads kept).`);
    } catch (err) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} River channels skipped: ${err?.message || err}`);
    }
  } else {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} River channels: none carved (${!includeWater ? 'water off' : !shapeExtras ? 'terrain shaping off: the terrain as surveyed' : 'no river pieces planned'}).`);
  }
  if (includeWater && shapeExtras && deckCover && riverPlan) {
    try {
      const W = W0; const H = H0; const worldSize = W * squareSize;
      const covered = deckCover;
      const heightAt = (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize);
      const toWorld = (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0);
      const { rivers } = riverPlan;
      // (ground roads and a margin keep their ground: quays, a bridge's approach)
      const bedKeep = buildCarriagewayIndex(groundWithRings.map((cw) => ({ ...cw, half: (cw.half || 3) + LAKE_KEEP_M })));
      // (under a deck: the approach road and its sidewalks, no quay margin past them)
      const bedKeepTight = buildCarriagewayIndex(groundWithRings.map((cw) => ({ ...cw, half: (cw.half || 3) + 2.5 })));
      const { lakes } = planLakes({ features: exportTerrainData.osmFeatures || [], toWorld, heightAt, levelOf: plannedLevelOf });
      const beds = carveWaterUnderDecks({ rivers, lakes }, {
        heightMap: exportTerrainData.heightMap, width: W, height: H, worldSize, minHeight: Number(exportTerrainData.minHeight) || 0,
      }, (idx) => covered[idx] === 1, (x, y) => isOnOtherCarriageway(bedKeep, x, y, 0, () => false),
      // (under a deck only the approach road and its sidewalks: the quay margin left a dam at the bridge's ends)
      (x, y) => isOnOtherCarriageway(bedKeepTight, x, y, 0, () => false));
      const hmBed = heightMapEditor(exportTerrainData);
      beds.apply((idx, v) => hmBed.set(idx, v));
      for (const i of beds.indices()) loweredUnderDecks.add(i);
      underDeckBeds = beds.pixels;
      // single pixels left standing among the lowered ones (shards on the banks)
      const toW = (c, r) => [((c / W) - 0.5) * worldSize, (0.5 - (r + 1) / H) * worldSize];
      const rem = fillRemnants(exportTerrainData.heightMap, W, H, loweredUnderDecks, {
        keep: (c, r) => { const [x, y] = toW(c, r); return isOnOtherCarriageway(bedKeep, x, y, 0, () => false); },
      });
      rem.apply((idx, v) => hmBed.set(idx, v));
      underDeckBeds += rem.pixels;
      if (sg) sg.underDeckBeds = beds.pixels;
    } catch (err) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Water beds under decks skipped: ${err?.message || err}`);
    }
  }
  await roadPart('styles');
  // what each bridge is (bridgeStyles.js): from its road's tags or its outline's
  const bridgeOutlines = (exportTerrainData.osmFeatures || [])
    .filter((f) => f.type === 'bridge_infra' && f.geometry?.length > 2)
    .map((f) => ({ ring: f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)), tags: f.tags || {} }));
  const styledBridges = styleDecks(bridgeDecks, { outlines: bridgeOutlines, groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize) });
  // buildings that are part of a bridge (a drawbridge's tower houses, services/bridgeTowers.js): their
  // houses at the deck's height (copies of their features for the building pass), their piers drawn
  // with the bridge
  const bridgeTowers = bridgeDecks.length ? findBridgeTowers({
    buildings: (exportTerrainData.osmFeatures || [])
      .filter((f) => f.type === 'building' && f.geometry?.length > 2)
      .map((f) => ({ f, ring: f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)) })),
    outlines: bridgeOutlines,
    decks: bridgeDecks,
    groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
    wetAt: buildWaterLookup(exportTerrainData, squareSize),
  }) : [];
  const bridgeTowerHouses = bridgeTowers.length ? new Map(bridgeTowers.map((t) => [t.f, { ...t.f, tags: towerHouseTags(t) }])) : null;
  // buildings over tunnel portals (services/portalBuildings.js): on the portal, the bores opening under
  // them, not walls down to the road across the mouth
  const portalBuildings = tunnelList.length ? findPortalBuildings({
    buildings: (exportTerrainData.osmFeatures || [])
      .filter((f) => f.type === 'building' && f.geometry?.length > 2 && !bridgeTowerHouses?.has(f))
      .map((f) => ({ f, ring: f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)) })),
    tunnels: tunnelList,
    groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
  }) : [];
  if (portalBuildings.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Buildings over tunnel portals: ${portalBuildings.length}, raised onto the portals (${portalBuildings.map((pb) => `${pb.f.id} on ${pb.tunnel}`).join(', ')}).`);
  // buildings a raised deck runs over (a viaduct's arches, a station under its tracks): held under the deck
  // (buildingsUnderDecks.js). Not the ones already raised onto a deck or a portal.
  const UNDER_DECK_DEPTH_M = 2.2;   // (a road deck's slab and girders, as beamngBridges.js)
  let underDeckBuildings = null;
  if (includeBuildings !== false && (bridgeDecks.length || railways?.lines?.some((l) => l.bridge))) {
    try {
      const overhead = [
        ...bridgeDecks.flatMap((d) => (d.parts || []).filter((p) => p.xy?.length > 1 && p.z?.length === p.xy.length).map((p) => ({ xy: p.xy, z: Array.from(p.z, (z) => z - (p.depth ?? UNDER_DECK_DEPTH_M)) }))),
        ...(railways?.lines || []).filter((l) => l.bridge && l.z?.length === l.points.length).map((l) => ({ xy: l.points, z: l.z.map((z) => z - RAIL_DEPTH_M - 1) })),   // (the rail's top: its bed, then the deck's slab)
      ];
      // (the tower houses are a Map: its keys are the buildings)
      const taken = new Set([...(bridgeTowerHouses?.keys() || []), ...portalBuildings.map((pb) => pb.f)]);
      const res = buildingsUnderDecks((exportTerrainData.osmFeatures || []).filter((f) => f?.type === 'building' && !taken.has(f)), overhead, {
        toXY: (p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0),
        groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
      });
      if (res.replace.size) { underDeckBuildings = res.replace; console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Buildings under raised decks: ${res.capped} held under the deck, ${res.left} with no room left out.`); }
    } catch (err) {
      console.warn(`${BEAMNG_EXPORT_SERVICE_LOG} Buildings under decks not checked: ${err?.message || err}`);
    }
  }
  const liftedBuildings = bridgeTowerHouses || portalBuildings.length || underDeckBuildings ? new Map([...(underDeckBuildings || []), ...(bridgeTowerHouses || []), ...portalBuildings.map((pb) => [pb.f, { ...pb.f, tags: portalBuildingTags(pb) }])]) : null;
  for (const t of bridgeTowers) (t.deck.towers ||= []).push(t);
  if (bridgeTowers.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Bridge tower houses: ${bridgeTowers.length} (${bridgeTowers.filter((t) => t.pier).length} on piers of their own).`);
  linkCrossings(bridgeDecks, { roads: groundCarriageways.map((cw) => ({ xy: cw.nodes, half: cw.half })) });
  // (a deck arch's road on its vault: a thin slab, no girders in the vault)
  thinArchDecks(bridgeDecks);
  if (styledBridges) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Bridge styles: ${bridgeDecks.filter((d) => d.style).map((d) => d.style.type).join(', ')}.`);
  // sidewalks mapped on a bridge: its deck wide enough, the parapets outside them
  if (includeSidewalks) widenDecksForSidewalks(bridgeDecks, buildDeckPaths(exportTerrainData, squareSize));
  // (a bridge mapped as a way per carriageway or deck: one steel arch or truss over them all; after the
  // widths are final, its ribs outside the outer edges)
  const archTwins = linkArchCrossings(bridgeDecks, { groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize) });
  if (archTwins) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Bridge arches/trusses over twin decks: ${archTwins} run(s) drawn under their crossing's one structure.`);
  const bridgeDaes = await generateBridgeDAEs(
    bridgeDecks,
    (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
    decalRoads.bridges?.roadLines || [],
    // the drawn ground roads (a deck's parapet standing on one at its height,
    // where the street climbs onto the deck, is left out)
    groundCarriageways.map((cw) => ({ xy: cw.nodes.map((nd) => [nd[0], nd[1]]), z: cw.nodes.map((nd) => nd[2]), half: cw.half })),
    // dams' crest tops (their walls are in the building tiles)
    (decalRoads.structureGraph?.dams || []).map((d) => damTopGeometry(d)),
    { winter: isWinter(options), ice: winterIcyRoads(options), onDeck: async (i, n) => { roadPart('bridgeModels', { done: i, n, share: (0.385 * i) / Math.max(1, n) }); await yield_(); } },
  );
  if (bridgeDecks.length > 0) {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Bridges: ${bridgeDecks.length} deck(s), ${decalRoads.bridges?.ramps ?? 0} approach embankment(s), ${bridgeDaes.reduce((n, d) => n + d.triangles, 0)} triangles, one object per bridge.`);
  }
  await yield_();
  await roadPart('tunnelModels');
  const tunnelDaes = generateTunnelDAEs(tunnelList);
  await yield_();
  const tunnelGroups = buildTunnelGroups(tunnelList, tunnelDaes, levelName);
  if (tunnelList.length > 0) {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Tunnels: ${tunnelList.length} bored, ${tunnelDaes.length} object(s), ${tunnelDaes.reduce((n, d) => n + d.triangles, 0)} triangles, ${tunnelGroups.lightCount} lights, ${tunnelGroups.zoneCount} zones.`);
  }
  if (includeRoads && includeSidewalks) {
    beginStep('sidewalks', `Building sidewalks, curbs and ramps along ${groundCarriageways.length} carriageways${bridgeDecks.length ? ` (${bridgeDecks.length} bridge decks built)` : ''}…`);
    await yield_();
  }
  // the ground under each cul-de-sac to its plane, before the sidewalks grade round it (turningCircles.js)
  if (turningRings.length && shaping.roads) {
    const hmTc = heightMapEditor(exportTerrainData);
    const streetsIdx = buildCarriagewayIndex(groundCarriageways);
    let tcPx = 0;
    for (const ring of turningRings) {
      tcPx += gradeTurningCircle(ring.tc, {
        hm: hmTc, W: exportTerrainData.width, H: exportTerrainData.height, sq: squareSize,
        minHeight: Number(exportTerrainData.minHeight) || 0,
        // (another street's ground beside it is that street's)
        keep: (x, y) => isOnOtherCarriageway(streetsIdx, x, y, 0.5, (o) => o === ring.tc.street.owner),
      });
    }
    if (tcPx) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Cul-de-sacs: ${tcPx} grid point(s) graded under ${turningRings.length} bulb(s).`);
  }
  // The ground under footpaths and cycleways levelled (an option, off unless switched on: services/pathGround.js).
  // Before the sidewalks and the paving are built, so a paved footway's slab lies on the levelled ground and its
  // own grading starts from it (done after, the ground graded under a slab was kept and a paved footway stayed
  // as bumpy as the survey); before the lakes, the tunnel mouths and the seams. Roads and their margin, tunnels
  // and rail beds are never moved.
  let pathCore = null;
  if (options.levelPaths === true) {
    // (a path through an underpass is on the tube's floor, not on the ground: left as built)
    const groundNow = (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize);
    const drawn = (decalRoads.footpaths || []).filter((w) => w?.nodes?.length >= 2 && !w.crossing);
    const walks = drawn.filter((w) => !w.underpass);
    if (!shapeExtras) {
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Paths: ground levelling asked for, not done: the terrain shaping for sidewalks, lakes and car parks is switched off (${walks.length} path(s) left on the ground as surveyed).`);
    } else if (!walks.length) {
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Paths: ground levelling asked for; no footpath or cycleway drawn in this map, nothing to level.`);
    } else {
      const W = exportTerrainData.width; const minHeight = Number(exportTerrainData.minHeight) || 0;
      const roadIdx = groundWithRings.length ? buildCarriagewayIndex(groundWithRings) : null;
      const tube = decalRoads.tunnels?.tube; const holes = decalRoads.tunnels?.holes ? new Set(decalRoads.tunnels.holes) : null;
      const why = { road: 0, tunnel: 0, rail: 0 };
      const keep = (x, y, idx) => {
        if (tube?.has(idx) || holes?.has(idx)) { why.tunnel++; return true; }
        if (roadIdx && isOnOtherCarriageway(roadIdx, x, y, PATH_ROAD_MARGIN_M, () => false)) { why.road++; return true; }
        if (onRailBed(x, y, 1)) { why.rail++; return true; }
        return false;
      };
      const e = levelGroundUnderPaths(walks, {
        heightMap: exportTerrainData.heightMap, width: W, height: exportTerrainData.height, worldSize: W * squareSize, minHeight,
      }, { keep });
      // (each path's own nodes move with their ground: the paving built next takes a footway's heights from them,
      // and left at the surveyed heights its slab, and the ground graded to it, kept every bump near a street)
      const before = walks.map((w) => w.nodes.map((nd) => groundNow(nd[0], nd[1])));
      const hmPath = heightMapEditor(exportTerrainData);
      for (let k = 0; k < e.idx.length; k++) hmPath.set(e.idx[k], e.z[k]);
      let nodesMoved = 0;
      walks.forEach((w, i) => w.nodes.forEach((nd, k) => { const d = groundNow(nd[0], nd[1]) - before[i][k]; if (Math.abs(d) > 1e-4) { nd[2] += d; nodesMoved++; } }));
      pathCore = e.idx.filter((_, k) => e.core[k]);
      const st = e.stats; const H = exportTerrainData.height;
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Paths: ground levelled under ${st.paths} footpath(s) and cycleway(s) (${Math.round(st.length)} m; ${st.skipped} off the map or without a line, ${(decalRoads.footpaths || []).length - drawn.length} crossing(s) left to their road, ${drawn.length - walks.length} through an underpass left as built): `
        + `${st.stations} station(s) on their lines, ${st.pinned} of them held at the surveyed height (ends, roads, tunnels, rails); ${st.touched} terrain point(s) within reach, ${st.kept} kept as they are `
        + `(counted once per look: ${why.road} on a road or its ${PATH_ROAD_MARGIN_M} m margin, ${why.tunnel} a tunnel's, ${why.rail} on a rail bed), ${st.core} under a path made level across it, ${st.changed} moved, `
        + `by ${st.changed ? (st.sumChange / st.changed * 100).toFixed(1) : '0'} cm on average, ${st.maxChange.toFixed(2)} m at most${st.maxAt >= 0 ? ` (at ${(((st.maxAt % W) - W / 2) * squareSize).toFixed(0)}, ${((H - 1 - ((st.maxAt / W) | 0) - H / 2) * squareSize).toFixed(0)})` : ''}; `
        + `${st.capped} left as surveyed, ${PATH_MAX_CHANGE_M} m or more from their path's height (a path along a wall or an edge: no shelf cut), ${st.eased} moved less the nearer they came to that; ${nodesMoved} path node(s) moved with their ground.`);
    }
  } else if ((decalRoads.footpaths || []).length) {
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Paths: ${decalRoads.footpaths.length} footpath(s) and cycleway(s) lie on the ground as surveyed (the option to level the ground under paths is off).`);
  }
  // (the lakes as the water step plans them, their beds dug after the sidewalks: no paving over them. The mapped-water
  // filter alone let a lake through (Zion), and paving over its dug bed floated metres up)
  const sidewalkLakeRings = includeRoads && includeSidewalks && includeWater ? (() => {
    try {
      return planLakes({
        features: exportTerrainData.osmFeatures || [],
        toWorld: (lat, lng) => geoToWorldPoint(lat, lng, exportTerrainData, squareSize, 0),
        heightAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
        levelOf: plannedLevelOf,
      }).lakes.map((l) => l.poly?.outer).filter((r) => r?.length > 2);
    } catch { return []; }
  })() : [];
  // (the sea floor that the water step lowers further on, worked out once: no ground for a pier to follow, and no
  // paving over it)
  const sidewalkSeaPlan = includeRoads && includeSidewalks ? (() => { try { return lowerSeabed({
            heightMap: exportTerrainData.heightMap, width: exportTerrainData.width, height: exportTerrainData.height,
            minHeight: Number(exportTerrainData.minHeight) || 0, worldSize: exportTerrainData.width * squareSize,
          }, exportTerrainData.landCover, -(Number(exportTerrainData.minHeight) || 0) + (Number(seaLevelOffset) || 0), { coarse: !!ex.terrainData?.coarseElevation, coast: coastLinesOf(exportTerrainData, squareSize) }); } catch { return null; } })() : null;
  // (where a path crosses the line at grade, its paving goes on over the bed up to the rails, flush, railTrack.js)
  const sidewalkCrossingPads = includeRoads && includeSidewalks && decalRoads.structureGraph?.railPathCrossings?.length
    ? pathCrossingPads(decalRoads.structureGraph, { tagsOf: (e) => decalRoads.structureGraph.railSegments?.[e.seg]?.tags || {}, bedHalf: (t) => railHalfWidth(t) + RAIL_BED_PAD_M + 0.3 })
    : [];
  if (sidewalkCrossingPads.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Sidewalks: ${sidewalkCrossingPads.length} path crossing pad(s): the path's paving carried over the track bed up to the rails, flush with the crossing, each rail strip (${sidewalkCrossingPads.reduce((a, p) => a + p.strips.length, 0)} in all) left clear.`);
  // (a probe's hook: the pads as planned, e.g. scratch/splat/padsdump.mjs; off unless set)
  globalThis.__MAPNG_PADS_DUMP?.(sidewalkCrossingPads);
  const sidewalkRailBeds = includeRoads && includeSidewalks ? railBedRings(exportTerrainData.osmFeatures, (p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)) : [];
  if (includeRoads && includeSidewalks) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Sidewalks: ${sidewalkRailBeds.length} at-grade track bed piece(s) kept clear of raised slabs (a path or sidewalk crossing the rails stops at the bed's edge).`);
  // (the walkway tops on worker threads in the desktop app; here otherwise)
  const sidewalks = includeRoads && includeSidewalks
    ? await buildSidewalkMeshesParallel(sidewalkWays.length ? [...groundWithRings, ...sidewalkWays] : groundWithRings, {
      zones: decalRoads.crosswalkZones || [],
      // building footprints at ground level: no slab into a wall
      buildings: (exportTerrainData.osmFeatures || [])
        .filter((f) => f.type === 'building' && f.geometry?.length > 2 && !isRaisedBuildingPart(f.tags))
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)))
        // (and each tunnel's tube and approach cutting: the paving does not know the tunnel's lane, its carriageway
        // being no ground road, and laid a curbed slab across the D 87A in its box's mouth)
        .concat(tunnelFootprints(tunnelList)),
      // (at-grade track beds: no raised slab across the rails. A footway over a level crossing and a street's
      // sidewalk at one were built as curbed slabs over the tracks, a car crashed into one (SPLATPLAYS, Perth,
      // 2026-11-24); the path stops at the bed's edge, the ground between runs flush. Not a track on a bridge or in a
      // tunnel, not a tram running in its street)
      railBeds: sidewalkRailBeds,
      // (and where a path crosses the line, its paving over the bed up to the rails)
      crossingPads: sidewalkCrossingPads,
      // traffic islands mapped as areas (area:highway=traffic_island): a median raised only beside them
      islands: (exportTerrainData.osmFeatures || [])
        .filter((f) => f.tags?.['area:highway'] === 'traffic_island' && f.geometry?.length > 2)
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0))),
      // driveways and parking aisles: the curb lowered where they cross
      driveways: (exportTerrainData.osmFeatures || [])
        .filter((f) => f.type === 'road' && f.tags?.highway === 'service' && f.geometry?.length > 1)
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0))),
      footways: sidewalkFootways(exportTerrainData.osmFeatures, (p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)),
      // (mapped sidewalks with no kerb, on the road's plane: the street's curb opened along them; beamngPedestrian.js)
      flushWalks: (decalRoads.footpaths || []).filter((w) => w.flush),
      // ground mapped as something other than pavement (parks, grass,
      // gardens, water, sports grounds): no sidewalk laid over it from a curb
      openGround: (exportTerrainData.osmFeatures || [])
        .filter((f) => f.geometry?.length > 2 && isOpenGround(f.tags || {}))
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0))),
      // houses: the ground between one and the curb is its front lawn
      // (a small plain building=yes one too: most houses are mapped so)
      houses: (exportTerrainData.osmFeatures || [])
        .filter((f) => f.type === 'building' && f.geometry?.length > 2 && (HOUSE_BUILDINGS.has(f.tags?.building) || f.tags?.building === 'yes'))
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0)))
        .filter((ring) => HOUSE_RING_MAX_M2 >= Math.abs(ring.reduce((a, p, i) => { const q = ring[(i + 1) % ring.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2)),
      // car parks: a bare curb opens along one right at the street
      parking: (exportTerrainData.osmFeatures || [])
        .filter((f) => f.tags?.amenity === 'parking' && f.geometry?.length > 2 && !['underground', 'multi-storey', 'rooftop'].includes(f.tags.parking))
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0))),
      // walls mapped as areas: a concrete deck across the top
      wallAreas: (exportTerrainData.osmFeatures || [])
        .filter((f) => f.type === 'barrier' && f.tags?.area === 'yes' && ['wall', 'city_wall', 'retaining_wall'].includes(f.tags.barrier) && f.geometry?.length > 3)
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0))),
      // walls a sidewalk runs along: the gap decked out to them
      walls: (exportTerrainData.osmFeatures || [])
        .filter((f) => ['retaining_wall', 'wall', 'city_wall'].includes(f.tags?.barrier) && f.geometry?.length > 1)
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0))),
      // mapped water: a wall with it behind is a seawall, decked out to from a promenade
      water: (exportTerrainData.osmFeatures || [])
        .filter((f) => (f.tags?.natural === 'water' || f.tags?.waterway === 'riverbank') && f.geometry?.length > 3)
        .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, exportTerrainData, squareSize, 0))),
      // (the planned lakes' outlines: the paved model keeps off them)
      lakeRings: sidewalkLakeRings,
      // piers and footbridges: decks clear of the ground (and sidewalks on road bridges)
      decks: buildDeckPaths(exportTerrainData, squareSize),
      // (the sea floor that the water step lowers further on: no ground for a pier to follow)
      seaAt: sidewalkSeaPlan?.pixels ? (x, y) => sidewalkSeaPlan.under(x, y) : null,
      // (the sea's pixels as a mask: no paving over them; the paved tiles take it to their workers)
      // (... and the terrain squares the tunnels open at their mouths and in their cuttings: a path mapped across a
      // portal lay on the cutting's graded ground, a tilted slab hanging into the tube's mouth, Chicago 2026-12-11)
      seaMask: sidewalkSeaPlan?.pixels || decalRoads.tunnels?.holes?.length || tunnelList.length ? (() => {
        const W = exportTerrainData.width; const H = exportTerrainData.height; const mask = new Uint8Array(W * H);
        if (sidewalkSeaPlan?.pixels) sidewalkSeaPlan.apply((idx) => { mask[idx] = 1; });
        let opened = 0;
        for (const idx of decalRoads.tunnels?.holes || []) { const c = idx % W; const r = H - 1 - Math.floor(idx / W); if (r >= 0 && r < H && !mask[r * W + c]) { mask[r * W + c] = 1; opened++; } }
        // (... and ground that lies inside a tube, between its floor and its roof: the floor of a trench a tube was
        // built through. Not the approach cuttings: a street's own sidewalks run down them)
        const inside = markGroundInTubes(mask, W, H, W * squareSize, tunnelTubes(tunnelList), shapedAt);
        console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Sidewalks: no paving on ${opened} terrain square(s) opened for tunnel mouths and cuttings, nor on ${inside} whose ground lies inside a tunnel's tube (with the sea's pixels: one mask).`);
        return { mask, width: W, height: H, worldSize: W * squareSize };
      })() : null,
      // (a road bridge's own deck: its road's line, at the deck's height)
      // (its layer: a path mapped on another layer, a low crossing under it, is not on it)
      bridgeRoads: bridgeDecks.flatMap((d, di) => d.parts.filter((part) => part.xy?.length > 1).map((part, i) => ({
        owner: `deck_${di}_${i}`, half: part.half || 4, tags: Number.isFinite(part.layer) ? { layer: String(part.layer) } : {},
        nodes: part.xy.map(([x, y]) => [x, y, deckHeightAt(part, x, y)]),
      }))),
      seaZ: -(Number(exportTerrainData.minHeight) || 0) + (Number(seaLevelOffset) || 0),
      // the sidewalks away from the curb: raised over their decals
      walks: decalRoads.footpaths,
      // (the terrain left as it is: the paved slabs follow it away from the curb; and what is built overhead)
      pavedFollowGround: !shapeExtras,
      // (the rivers' channels, planned before: no paving across them, their beds are dug after the sidewalks)
      riverChannels: (riverPlan?.rivers || []).flatMap((r) => (r.nodes || []).slice(1).map((n, i) => ({ pts: [[r.nodes[i][0], r.nodes[i][1]], [n[0], n[1]]], half: Math.max(Number(r.nodes[i][3]) || 0, Number(n[3]) || 0) / 2 + 0.5 }))).filter((c) => c.half > 0.5),
      // (the map's own square: no paving tiles past its edge)
      mapBox: (() => { const h = (exportTerrainData.width * squareSize) / 2; return [-h, -h, h, h]; })(),
      overhead: (x, y, z0, z1) => underDeck(x, y, z0, z1),
      sidewalkLook,
      // (paving stones laid as the streets' decals lay them: red brick in the Americas)
      americas: getMarkingStyle(exportTerrainData.roadRules) === 'americas',
      groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, exportTerrainData, squareSize),
      // (the ground as surveyed, before beds were dug: where a footbridge's end lands)
      surveyAt: (x, y) => getTerrainHeightAtWorldXY(x, y, ex.terrainData, squareSize),
    })
    : { meshes: [], runs: [], triangles: 0 };
  // (the grid points graded for a sidewalk's slab: later passes that raise the
  // ground leave them, or the slab ends up under it)
  // (the terrain squares graded under sidewalks: a flag a square, not a Set of their indices. A Set holds 16.7
  // million entries; a 16 km city at a metre a square has more graded squares than that, and the export ended
  // after 46 minutes with "Set maximum size exceeded")
  const sidewalkGroundIdx = (() => { const flags = new Uint8Array(exportTerrainData.width * exportTerrainData.height); return { add: (i) => { flags[i] = 1; }, has: (i) => flags[i] === 1 }; })();
  // (graded wherever there is paving: the paved model's tiles too; on street-side runs alone, an area whose sidewalks
  // are all mapped footways (Zion's canyon road) had its paving left ungraded, floating metres over the ground)
  // (the ground made level under a path: the terrain seams' smoothing leaves it as built, as the paving's)
  if (pathCore) for (let k = 0; k < pathCore.length; k++) sidewalkGroundIdx.add(pathCore[k]);
  if (sidewalks.paved?.tiles?.length > 0 && shapeExtras) {
    // the ground under the slabs (they hang at road height + the curb)
    const terrainGrid = {
      heightMap: exportTerrainData.heightMap, width: exportTerrainData.width, height: exportTerrainData.height,
      worldSize: exportTerrainData.width * squareSize, minHeight: Number(exportTerrainData.minHeight) || 0,
    };
    // (the paved model: graded from its own tiles, each its core)
    const graded = (() => {
      const idx = []; const z = []; let verges = 0;
      for (const t of sidewalks.paved.tiles) {
        const e = gradePaved(t.cells, t.g, terrainGrid, { heightAt: sidewalks.paved.heightAt, core: t.core, overhead: underDeck, verge: sidewalks.paved.vergeAt, keep: sidewalks.paved.padAt });
        for (let k = 0; k < e.idx.length; k++) { idx.push(e.idx[k]); z.push(e.z[k]); }
        verges += e.verges || 0;
      }
      console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Sidewalks: ground graded under the paving at ${idx.length} terrain pixel(s); ${verges} of them behind a bare curb raised toward its top (within ${VERGE_M} m, eased over ${VERGE_BLEND_M} m more; never lowered, never by more than ${VERGE_RAISE_MAX_M} m).`);
      return { pixels: idx.length, apply(set) { for (let k = 0; k < idx.length; k++) set(idx[k], z[k]); } };
    })();
    const hmSide = heightMapEditor(exportTerrainData);
    // (never inside a tunnel or under a gallery's roof: the ground there is the tunnel's. The paved model has no
    // tunnel roads in it, so a gallery's lanes read as open ground beside a lower walk: graded 4 m down under the
    // Axenstrasse's)
    const tunnelOwn = decalRoads.tunnels?.tube;
    graded.apply((idx, v) => { if (tunnelOwn?.has(idx)) return; hmSide.set(idx, v); sidewalkGroundIdx.add(idx); });
    lowerUnderWallDecks(sidewalks.wallDecks, {
      heightMap: exportTerrainData.heightMap, width: exportTerrainData.width, height: exportTerrainData.height,
      worldSize: exportTerrainData.width * squareSize, minHeight: Number(exportTerrainData.minHeight) || 0,
    }, (idx, v) => hmSide.set(idx, v));
    sidewalks.groundPixels = graded.pixels;
    console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Sidewalks: ${sidewalks.runs.length} curb runs, ${(sidewalks.medianRuns || []).length} median island runs (${sidewalks.medianRuns?.islands?.mapped ? `${sidewalks.medianRuns.islands.mapped} traffic island(s) mapped as areas: medians beside them raised only along them, ${sidewalks.medianRuns.islands.cuts} stretch(es) between paved across` : 'no traffic islands mapped as areas: medians from the gap between the carriageways'}; ${sidewalks.medianRuns?.seams || 0} slab station(s) tilted to meet the other half at one height in the middle), ${(sidewalks.pockets || []).length} paved pockets by seawalls, ${sidewalks.triangles} triangles in ${sidewalks.meshes.length} mesh(es).`);
  }
  Object.assign(ex, {
    sg, railways, bridgeDecks, tunnelList, groundCarriageways, groundWithRings, onRailBed, underDeck, underDeckBeds,
    riverRoads, riverPlan, levelledUnderDecks, liftedBuildings, bridgeDaes, tunnelDaes, tunnelGroups, sidewalks,
    sidewalkGroundIdx,
  });
}
