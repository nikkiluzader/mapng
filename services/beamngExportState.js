// What one export sets for all of its steps: the content caps in force, the paint switches, the road edge
// margin and node spacing for the level's size, and what a level in pieces needs (the chunk's core, its seam
// shift, the ground as models). Set at the start of every export (runBeamNGLevelExport), read by the steps.

// Fraction of terrain width/height to keep clear at each edge.
// BeamNG's improvedSpline raises DecalRoad nodes that fall outside or too near
// the TerrainBlock boundary high above the mesh.  Clipping to this inner margin
// prevents those floating-road artifacts.
// It is a distance, about 15 m: as a fixed share of the map it left the last
// 250 m of every road undrawn on a 16 km level. Set per export from the
// level's size (setRoadEdgeMargin); small maps keep the 1.5 % they had.
export const ROAD_EDGE_MARGIN_MAX = 0.015; // ≈ 15 m for a 1024 m terrain

// Target spacing (metres) for road nodes.  OSM way geometry is irregular —
// ~1–2 m in dense urban areas but often 20–50 m+ on rural straightaways, where
// a vertex is only dropped at curves.  We resample every road centerline to this
// uniform spacing BEFORE converting to world space, so that (a) the spline never
// draws a long straight chord between sparse vertices, and (b) every node samples
// the real terrain height at its own position (via geoToWorld) and the road hugs
// the terrain instead of floating over valleys / cutting through crests.
export const ROAD_NODE_SPACING_M = 2.0;

// Content caps: safety ceilings on how much of each kind an export builds.
// None is a documented BeamNG limit (the docs give budgets, not numbers):
// these are ours, from BeamNG's own levels and our tests. Safe caps off
// (exportBeamNGLevel's `safeCaps: false`) builds everything the map has.
// Kept either way, being where the game breaks rather than slows: the
// DecalRoad node budget below, the Sites parking spots and GroundCover's
// elements per cell.
export const SAFE_CAPS = Object.freeze({
  buildings: 20000,
  barriers: 50000,         // fence / wall / hedge / guardrail pieces
  streetLamps: 20000,
  benches: 5000,
  poles: 8000,             // utility poles (streetProps.js)
  fuelStations: 200,
  tunnelLights: 4000,
  forestPerType: 75000,    // BeamNG's own levels: up to 72,936 of one item (Cliff)
  forestTotal: 650000,     // Johnson Valley 663,057 forest items
  forestPerArea: 250000,
});

export const NO_CAPS = Object.freeze(Object.fromEntries(Object.keys(SAFE_CAPS).map((k) => [k, Infinity])));

export const exportState = {
  // the content caps in force: SAFE_CAPS, or NO_CAPS with safe caps off (setSafeCaps)
  caps: SAFE_CAPS,
  // road paint switched off in What to build (setPaintSwitches)
  paintOn: { markings: true, crosswalks: true },
  // the share of the terrain kept clear of roads at each edge, from the level's size (setRoadEdgeMargin)
  roadEdgeMargin: ROAD_EDGE_MARGIN_MAX,
  // metres between DecalRoad nodes, spread out on a level whose roads would pass the node budget
  roadNodeSpacingM: ROAD_NODE_SPACING_M,
  // with the ground as models every DecalRoad is projected onto objects, the ground being one; without
  // overObjects a DecalRoad lies on the TerrainBlock only, and there is none
  groundAsModels: false,
  // a chunk of a chunked level (refs/output/chunked-pipeline-plan.md) keeps only what lies in its core:
  // owns(x, y) in its world metres, or null for a whole level
  chunkOwns: null,
  // (the same test as plain numbers, for worker threads: { core: [x0, y0, x1, y1] px, N, sq })
  chunkOwnsSpec: null,
  // a chunk's seam blend moved its ground near a finished neighbour: what lies on it moves by the same: dz(x, y)
  chunkZAdjust: null,
};

const ROAD_EDGE_MARGIN_M = 15;

export const roadEdgeMarginFor = (worldSizeM) => (worldSizeM > 0
  ? Math.min(ROAD_EDGE_MARGIN_MAX, ROAD_EDGE_MARGIN_M / worldSizeM) : ROAD_EDGE_MARGIN_MAX);

export function setRoadEdgeMargin(worldSizeM) { exportState.roadEdgeMargin = roadEdgeMarginFor(worldSizeM); return exportState.roadEdgeMargin; }

/** Safe caps on (the default) or off (everything built); returns the caps in force. */
export function setSafeCaps(on = true) { exportState.caps = on ? SAFE_CAPS : NO_CAPS; return exportState.caps; }

// Road paint switched off in What to build (services/buildContent.js): lane
// lines and stop bars (markings), crosswalk paint (crosswalks); set once per
// export, as the caps are. The crosswalks' zones stay: kerb ramps meet them.
export function setPaintSwitches({ markings = true, crosswalks = true } = {}) { exportState.paintOn = { markings, crosswalks }; return exportState.paintOn; }
