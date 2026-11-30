// Synthetic road/bridge/tunnel situations for the structure solver
// (refs/output/bridge-tunnel-plan.md, step 2). Generated geometry only: no
// scene is, or is tuned to, a real place. Each returns the terrainData and
// squareSize generateDecalRoads takes; world (0, 0) is the map centre, y north.

const SIZE = 1000;            // m across
const N = 512;                // heightmap samples per side
const SQ = SIZE / (N - 1);
const DEG = SIZE / 111320;

const ll = (x, y) => ({ lat: (y / SIZE) * DEG, lng: (x / SIZE) * DEG });
export const sceneWay = (id, pts, tags) => ({ id: String(id), type: 'road', geometry: pts.map(([x, y]) => ll(x, y)), tags });
const way = (id, pts, tags) => ({ id: String(id), type: 'road', geometry: pts.map(([x, y]) => ll(x, y)), tags });
const water = (id, pts, tags) => ({ id: String(id), type: 'water', geometry: pts.map(([x, y]) => ll(x, y)), tags });

// terrain from height(x, y), world metres
// (coarse: the scene stands for the global 30 m, which smooths a cut-and-cover
// tunnel's ramps away; fine data has them in the ground)
function terrain(height, features, { coarse = false } = {}) {
  const hm = new Float32Array(N * N);
  let min = Infinity; let max = -Infinity;
  for (let r = 0; r < N; r++) {
    // (the game's grid: sample c at (c - N / 2) squares of a level N squares wide, rows from the
    // south; the scene's SIZE metres span the level's bounds)
    const y = ((N - 1 - r) / N - 0.5) * SIZE;
    for (let c = 0; c < N; c++) {
      const x = (c / N - 0.5) * SIZE;
      const h = height(x, y);
      hm[r * N + c] = h;
      if (h < min) min = h; if (h > max) max = h;
    }
  }
  return {
    width: N, height: N, minHeight: min, maxHeight: max, heightMap: hm,
    bounds: { south: -DEG / 2, north: DEG / 2, west: -DEG / 2, east: DEG / 2 },
    roadRules: { countryCode: 'US', region: 'Americas' },
    osmFeatures: features,
    ...(coarse ? { coarseElevation: true } : {}),
  };
}

const flat = () => 10;

export { terrain as sceneTerrain };

export const STRUCTURE_SCENES = [
  {
    name: 'overpass on flat ground',
    build: () => terrain(flat, [
      way(1, [[-400, 0], [-40, 0]], { highway: 'secondary' }),
      way(2, [[-40, 0], [40, 0]], { highway: 'secondary', bridge: 'yes', layer: '1' }),
      way(3, [[40, 0], [400, 0]], { highway: 'secondary' }),
      way(4, [[0, -450], [0, 450]], { highway: 'motorway', oneway: 'yes' }),
    ]),
  },
  {
    name: 'three-level stack',
    build: () => terrain(flat, [
      way(1, [[-450, 0], [450, 0]], { highway: 'motorway', oneway: 'yes' }),
      way(2, [[0, -450], [0, -60]], { highway: 'trunk' }),
      way(3, [[0, -60], [0, 60]], { highway: 'trunk', bridge: 'yes', layer: '1' }),
      way(4, [[0, 60], [0, 450]], { highway: 'trunk' }),
      way(5, [[-300, -300], [-90, -90]], { highway: 'motorway_link', oneway: 'yes' }),
      way(6, [[-90, -90], [90, 90]], { highway: 'motorway_link', oneway: 'yes', bridge: 'yes', layer: '2' }),
      way(7, [[90, 90], [300, 300]], { highway: 'motorway_link', oneway: 'yes' }),
    ]),
  },
  {
    name: 'bridge over a river between banks',
    // banks at 10 m, a 60 m wide channel down to 2 m along x = 0
    build: () => terrain((x) => 10 - 8 * Math.exp(-((x / 40) ** 4)), [
      way(1, [[-400, 0], [-60, 0]], { highway: 'primary' }),
      way(2, [[-60, 0], [60, 0]], { highway: 'primary', bridge: 'yes', layer: '1' }),
      way(3, [[60, 0], [400, 0]], { highway: 'primary' }),
      water(4, [[0, -480], [0, 480]], { waterway: 'river' }),
    ]),
  },
  {
    name: 'short bridge over a ship channel in a town',
    // a town at 4 m either side of a 240 m channel (0 m) marked for ships; the
    // 300 m bridge can't climb to a ship's clearance: it stays a town bridge
    build: () => terrain((x) => 4 - 4 * Math.exp(-((x / 120) ** 6)), [
      way(1, [[-450, 0], [-150, 0]], { highway: 'primary' }),
      way(2, [[-150, 0], [150, 0]], { highway: 'primary', bridge: 'yes', layer: '1' }),
      way(3, [[150, 0], [450, 0]], { highway: 'primary' }),
      ...[-400, -300, -200, 200, 300, 400].map((x, i) => way(10 + i, [[x, -300], [x, 0], [x, 300]], { highway: 'residential' })),
      water(5, [[-120, -480], [120, -480], [120, 480], [-120, 480], [-120, -480]], { natural: 'water', water: 'river' }),
      water(6, [[0, -480], [0, 480]], { waterway: 'river', ship: 'yes' }),
    ]),
  },
  {
    name: 'short service bridge over a pond beside a street',
    // (a low bridge level with the ground, its pond's surface at the ground's height: no deck to build)
    solverDeck: true,
    // a flat town at 3 m; a 16 m private service bridge crosses a pond (mapped as water, its surface at the ground's
    // height in the survey) and joins a street at grade just past it: the bridge stays low, the street on the ground
    build: () => terrain(() => 3, [
      way(1, [[-450, 14], [450, 14]], { highway: 'secondary', oneway: 'yes' }),
      way(2, [[0, -300], [0, -8]], { highway: 'service' }),
      way(3, [[0, -8], [0, 8]], { highway: 'service', bridge: 'yes', layer: '1', access: 'private' }),
      way(4, [[0, 8], [0, 14]], { highway: 'service' }),
      water(5, [[-30, -6], [30, -6], [30, 6], [-30, 6], [-30, -6]], { natural: 'water' }),
    ]),
  },
  {
    name: 'track down through a steep gully',
    // a V gully 25 m deep, its sides about 1:2, along y = 0; an untagged
    // track crosses it (no bridge mapped: it goes down and up)
    build: () => terrain((x, y) => 40 - 25 * Math.max(0, 1 - Math.abs(y) / 50), [
      way(1, [[0, -450], [0, 450]], { highway: 'track' }),
    ]),
    future: true,
  },
  {
    name: 'hillside road with a stream bridge',
    // a 12 % hillside rising north; a road climbs it with a short bridge
    // over a stream, and a street at its foot meets it
    build: () => terrain((x, y) => 50 + 0.12 * y, [
      way(1, [[0, -450], [0, 100]], { highway: 'secondary' }),
      way(2, [[0, 100], [0, 120]], { highway: 'secondary', bridge: 'yes', layer: '1' }),
      way(3, [[0, 120], [0, 450]], { highway: 'secondary' }),
      way(4, [[-400, -400], [0, -400], [400, -400]], { highway: 'residential' }),
      water(5, [[-480, 110], [480, 110]], { waterway: 'stream', width: '6' }),
    ]),
  },
  {
    name: 'drawbridge over a ship channel',
    // the town bridge again with a movable middle span: all of it stays low
    build: () => terrain((x) => 4 - 4 * Math.exp(-((x / 120) ** 6)), [
      way(1, [[-450, 0], [-150, 0]], { highway: 'primary' }),
      way(2, [[-150, 0], [-15, 0]], { highway: 'primary', bridge: 'yes', layer: '1' }),
      way(3, [[-15, 0], [15, 0]], { highway: 'primary', bridge: 'movable', 'bridge:movable': 'bascule', layer: '1' }),
      way(4, [[15, 0], [150, 0]], { highway: 'primary', bridge: 'yes', layer: '1' }),
      way(5, [[150, 0], [450, 0]], { highway: 'primary' }),
      water(6, [[-120, -480], [120, -480], [120, 480], [-120, 480], [-120, -480]], { natural: 'water', water: 'river' }),
      water(7, [[0, -480], [0, 480]], { waterway: 'river', ship: 'yes' }),
    ]),
  },
  {
    name: 'service road under the deck it joins',
    // a service road leaves the deck mid-way and doubles back under it: it
    // ramps up toward the deck, and must not push it up in turn
    build: () => terrain(flat, [
      way(1, [[-450, 0], [-120, 0]], { highway: 'trunk' }),
      way(2, [[-120, 0], [60, 0], [120, 0]], { highway: 'trunk', bridge: 'yes', layer: '1' }),
      way(3, [[120, 0], [450, 0]], { highway: 'trunk' }),
      way(4, [[0, -450], [0, 450]], { highway: 'primary' }),
      way(5, [[60, 0], [52, -8], [40, 8], [-300, 8]], { highway: 'service' }),
    ]),
  },
  {
    name: 'twin suspension bridge over a strait',
    // a strait (parsed as land cover) under the whole map, crossed by two
    // carriageways off both edges; only one names its structure
    build: () => terrain(() => 1, [
      way(1, [[-480, 10], [480, 10]], { highway: 'motorway', oneway: 'yes', bridge: 'viaduct', 'bridge:structure': 'suspension', layer: '4' }),
      way(2, [[480, -10], [-480, -10]], { highway: 'motorway', oneway: 'yes', bridge: 'viaduct', layer: '4' }),
      { id: 'rel_3', type: 'landuse', geometry: [[-500, -500], [500, -500], [500, 500], [-500, 500]].map(([x, y]) => ll(x, y)), tags: { natural: 'strait', type: 'multipolygon' } },
    ]),
  },
  {
    name: 'mountain tunnel through a ridge',
    // a 60 m ridge along y = 0, the road crossing it north-south
    build: () => terrain((x, y) => 10 + 60 * Math.exp(-((y / 140) ** 2)), [
      way(1, [[0, -450], [0, -160]], { highway: 'primary' }),
      way(2, [[0, -160], [0, 160]], { highway: 'primary', tunnel: 'yes', layer: '-1' }),
      way(3, [[0, 160], [0, 450]], { highway: 'primary' }),
    ]),
  },
  {
    name: 'urban cut-and-cover under a street grid',
    build: () => terrain(flat, [
      way(1, [[-450, 0], [-150, 0]], { highway: 'trunk', oneway: 'yes' }),
      way(2, [[-150, 0], [150, 0]], { highway: 'trunk', oneway: 'yes', tunnel: 'yes', layer: '-1' }),
      way(3, [[150, 0], [450, 0]], { highway: 'trunk', oneway: 'yes' }),
      ...[-100, -50, 0, 50, 100].map((x, i) => way(10 + i, [[x, -300], [x, 300]], { highway: 'residential' })),
    ], { coarse: true }),
  },
  {
    name: 'ramp joint between decks of different layers',
    // a layer-2 ramp deck joins a layer-1 deck at a shared node over a road
    build: () => terrain(flat, [
      way(1, [[-450, 0], [-80, 0]], { highway: 'motorway', oneway: 'yes' }),
      way(2, [[-80, 0], [-40, 0], [80, 0]], { highway: 'motorway', oneway: 'yes', bridge: 'yes', layer: '1' }),
      way(3, [[80, 0], [450, 0]], { highway: 'motorway', oneway: 'yes' }),
      way(4, [[-250, 140], [-40, 0]], { highway: 'motorway_link', oneway: 'yes', bridge: 'yes', layer: '2' }),
      way(5, [[-450, 140], [-250, 140]], { highway: 'motorway_link', oneway: 'yes' }),
      way(6, [[0, -450], [0, 450]], { highway: 'primary' }),
    ]),
  },
  {
    name: 'bridge tagged over nothing (culvert)',
    build: () => terrain(flat, [
      way(1, [[-400, 0], [-8, 0]], { highway: 'residential' }),
      way(2, [[-8, 0], [8, 0]], { highway: 'residential', bridge: 'yes', layer: '1' }),
      way(3, [[8, 0], [400, 0]], { highway: 'residential' }),
    ]),
  },
  {
    name: 'tunnel tagged on flat ground',
    build: () => terrain(flat, [
      way(1, [[-400, 0], [-120, 0]], { highway: 'secondary' }),
      way(2, [[-120, 0], [120, 0]], { highway: 'secondary', tunnel: 'yes', layer: '-1' }),
      way(3, [[120, 0], [400, 0]], { highway: 'secondary' }),
    ], { coarse: true }),
  },
  {
    name: 'deck running off the map edge',
    build: () => terrain(flat, [
      way(1, [[0, 0], [380, 0]], { highway: 'primary' }),
      way(2, [[380, 0], [520, 0]], { highway: 'primary', bridge: 'yes', layer: '1' }),
      way(3, [[450, -450], [450, 450]], { highway: 'secondary' }),
    ]),
  },
  {
    name: 'viaduct cut by the map edge at both ends',
    // an elevated road over one street, running off the map both ways
    build: () => terrain(flat, [
      way(1, [[-560, 20], [560, 20]], { highway: 'trunk', bridge: 'viaduct', layer: '2' }),
      way(2, [[-100, -450], [-100, 450]], { highway: 'secondary' }),
    ]),
  },
  {
    name: 'street stacked over a covered lower road',
    // (its deck is the solver's, built by the full export, not these passes)
    solverDeck: true,
    // a two-level street (the ground under both is the lower level): the
    // upper street runs on top of the covered lower road for 300 m
    build: () => terrain(flat, [
      way(1, [[-400, 0], [-150, 0]], { highway: 'secondary' }),
      way(2, [[-150, 0], [150, 0]], { highway: 'secondary' }),
      way(3, [[150, 0], [400, 0]], { highway: 'secondary' }),
      way(4, [[-140, 2], [140, 2]], { highway: 'trunk', tunnel: 'covered', covered: 'yes', layer: '-1' }),
    ]),
  },
  {
    name: 'two crossings closer than a ramp',
    // one bridge over two parallel motorways 45 m apart
    build: () => terrain(flat, [
      way(1, [[-400, 0], [-70, 0]], { highway: 'secondary' }),
      way(2, [[-70, 0], [70, 0]], { highway: 'secondary', bridge: 'yes', layer: '1' }),
      way(3, [[70, 0], [400, 0]], { highway: 'secondary' }),
      way(4, [[-22, -450], [-22, 450]], { highway: 'motorway', oneway: 'yes' }),
      way(5, [[23, 450], [23, -450]], { highway: 'motorway', oneway: 'yes' }),
    ]),
  },
  {
    name: 'footbridge over a road (not built yet)',
    future: true,
    build: () => terrain(flat, [
      way(1, [[0, -450], [0, 450]], { highway: 'primary' }),
      way(2, [[-120, 0], [-20, 0]], { highway: 'footway' }),
      way(3, [[-20, 0], [20, 0]], { highway: 'footway', bridge: 'yes', layer: '1' }),
      way(4, [[20, 0], [120, 0]], { highway: 'footway' }),
    ]),
  },
  {
    name: 'path under a road (not built yet)',
    future: true,
    build: () => terrain(flat, [
      way(1, [[-450, 0], [450, 0]], { highway: 'primary' }),
      way(2, [[0, -120], [0, -15]], { highway: 'footway' }),
      way(3, [[0, -15], [0, 15]], { highway: 'footway', tunnel: 'yes', layer: '-1' }),
      way(4, [[0, 15], [0, 120]], { highway: 'footway' }),
    ]),
  },
];

export const SCENE_SQUARE_SIZE = SQ;

/**
 * A scene through today's road, bridge and tunnel passes, measured with the
 * structure checks: { groups, checks, summary } (summary: the counts the
 * baseline tracks).
 */
export async function runStructureScene(scene) {
  const { generateDecalRoads } = await import('../../services/beamngDecalRoads.js'); const { getTerrainHeightAtWorldXY } = await import('../../services/beamngExportBase.js');
  const { measureStructures, roadLinesFromDecals } = await import('../../services/structures/metrics.js');
  const td = scene.build();
  const groups = generateDecalRoads(td, SQ);
  const checks = measureStructures({
    carriageways: roadLinesFromDecals(groups),
    decks: groups.bridges?.decks || [],
    tunnels: groups.tunnels?.tunnels || [],
    groundAt: (x, y) => getTerrainHeightAtWorldXY(x, y, td, SQ),
    grid: { heightMap: td.heightMap, width: td.width, height: td.height, worldSize: td.width * SQ },
  });
  const summary = {
    decks: (groups.bridges?.decks || []).length,
    tunnels: (groups.tunnels?.tunnels || []).length,
    steps: checks.joints.steps,
    steepStructure: checks.grades.structure.count,
    steepGround: checks.grades.ground.count,
    shortCrossings: checks.crossings.short,
    groundGaps: checks.groundGaps.off,
    throughDeck: checks.throughDecks.through,
    spikes: checks.spikes.spikes,
  };
  return { groups, checks, summary, td, squareSize: SQ };
}
