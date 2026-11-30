// The ground as models: a level with no TerrainBlock, its ground in tiles with their materials.
// Moved out of exportBeamNGLevel.js unchanged.
import * as THREE from 'three';
import { buildGroundTiles } from './groundMesh.js';
import { writeDaes } from './beamngModelFiles.js';

// Self-contained level ground models (Ground-Models.md). The terrain materials
// emitted by the OSM painter link each layer to one of these via
// `groundmodelName` (GRASS/DIRT/SAND/ROCK/ASPHALT/GRAVEL/MUD), and DecalRoads
// project onto the terrain — so the terrain material under a road determines its
// physics surface. That is the OSM `surface=*` → ground-model mapping.
//
// Values mirror the vanilla `/art/groundmodels.json` definitions verbatim, so
// shipping them changes no physics behavior; the benefit is a self-contained mod
// that does not depend on global ground-model names existing (the doc-recommended
// pattern). ASPHALT keeps its `groundmodel_asphalt1` alias so the non-PBR fallback
// resolves locally too.
export const MAPNG_GROUND_MODELS = {
  ASPHALT: {
    staticFrictionCoefficient: 0.98, slidingFrictionCoefficient: 0.70,
    hydrodynamicFriction: 0, stribeckVelocity: 4.5, strength: 1,
    roughnessCoefficient: 0, defaultDepth: 0, collisiontype: 'ASPHALT',
    skidMarks: true, aliases: ['groundmodel_asphalt1', 'grid', 'concrete', 'concrete2'],
  },
  GRASS: {
    staticFrictionCoefficient: 0.61, slidingFrictionCoefficient: 0.65,
    hydrodynamicFriction: 0.005, stribeckVelocity: 4, strength: 1,
    roughnessCoefficient: 0.43, fluidDensity: 8000, flowConsistencyIndex: 1500,
    flowBehaviorIndex: 0.7, dragAnisotropy: 0, shearStrength: 4000,
    defaultDepth: 0.05, collisiontype: 'GRASS', skidMarks: false,
    aliases: ['grass', 'grass2', 'grass3', 'grass4', 'forest', 'forest_floor'],
  },
  DIRT: {
    staticFrictionCoefficient: 0.70, slidingFrictionCoefficient: 0.73,
    hydrodynamicFriction: 0.0067, stribeckVelocity: 5, strength: 1,
    roughnessCoefficient: 0.42, fluidDensity: 14000, flowConsistencyIndex: 2100,
    flowBehaviorIndex: 0.75, dragAnisotropy: 0.5, shearStrength: 2500,
    defaultDepth: 0, collisiontype: 'DIRT', skidMarks: false,
    aliases: ['dirt_grass', 'derby_dirt'],
  },
  GRAVEL: {
    staticFrictionCoefficient: 0.69, slidingFrictionCoefficient: 0.74,
    hydrodynamicFriction: 0.0072, stribeckVelocity: 6, strength: 1,
    roughnessCoefficient: 0.44, fluidDensity: 16000, flowConsistencyIndex: 2500,
    flowBehaviorIndex: 0.75, dragAnisotropy: 0.5, shearStrength: 4000,
    defaultDepth: 0, collisiontype: 'GRAVEL', skidMarks: false,
    aliases: ['dirt_loose'],
  },
  ROCK: {
    staticFrictionCoefficient: 0.93, slidingFrictionCoefficient: 0.65,
    hydrodynamicFriction: 0, stribeckVelocity: 4, strength: 1,
    roughnessCoefficient: 0.15, defaultDepth: 0, collisiontype: 'ROCK',
    skidMarks: false, aliases: ['rock_cliff', 'rocks_large'],
  },
  SAND: {
    staticFrictionCoefficient: 0.6, slidingFrictionCoefficient: 0.6,
    hydrodynamicFriction: 0.02, stribeckVelocity: 6, strength: 1,
    roughnessCoefficient: 0.5, fluidDensity: 25000, flowConsistencyIndex: 5000,
    flowBehaviorIndex: 0.25, dragAnisotropy: 0.5, shearStrength: 12000,
    defaultDepth: 0.1, collisiontype: 'SAND', skidMarks: false,
    aliases: ['beachsand', 'sandtrap'],
  },
  MUD: {
    staticFrictionCoefficient: 0.55, slidingFrictionCoefficient: 0.55,
    hydrodynamicFriction: 0.01, stribeckVelocity: 6, strength: 1,
    roughnessCoefficient: 0.5, fluidDensity: 7000, flowConsistencyIndex: 2000,
    flowBehaviorIndex: 0.5, dragAnisotropy: 0.75, shearStrength: 4000,
    defaultDepth: 0.15, collisiontype: 'MUD', skidMarks: false,
  },
};

// ── Ground as models (experimental) ─────────────────────────────────────────
// The level's ground as tiled models instead of a TerrainBlock (services/groundMesh.js): any shape, as terrain-less
// community levels are built. One material per terrain material it replaces: its ground model (grip, dust: the
// TerrainMaterial's groundmodelName) and its detail normal map tiled at its detail size, over the level's base texture
// laid across the whole map (the base texture alone, 1 m a pixel, looked blurred up close: the TerrainBlock hides that
// with its detail textures). Collision is a Colmesh of the same triangles.
export const GROUND_MODEL_DIR = 'map_assets/custom_assets/ground';

// (the base texture under the name a model material reads as colour: the suffix picks the colour space, and a plain
// terrain.png on a model came out washed out, read as linear data; the TerrainBlock reads terrain.png as colour)
export const GROUND_TEXTURE_REL = 'art/terrains/terrain_b.color.png';

// A level whose ground is models still carries one small flat TerrainBlock, far outside the map: the game draws no
// DecalRoad while the level has no TerrainBlock at all (found in game 2026-11-20: 717 roads built, none drawn; a
// TerrainBlock added at runtime, even 30 km away, and they appeared within seconds). Out there nothing on the map
// reads its height (core_terrain.getTerrainHeight, traffic's tunnel test) and it is past any view distance.
export const GROUND_ANCHOR_SIZE = 256;

// The anchor TerrainBlock's position (its corner) for a spawn at [x, y, z]: centred under it, GROUND_ANCHOR_DEPTH_M down.
export function groundAnchorPosition(spawn) {
  const half = (GROUND_ANCHOR_SIZE * GROUND_ANCHOR_SQUARE_M) / 2;
  const [x, y, z] = Array.isArray(spawn) ? spawn : [0, 0, 0];
  return [Number(x) - half || -half, Number(y) - half || -half, (Number(z) || 0) - GROUND_ANCHOR_DEPTH_M];
}

// (where it stands: GROUND_ANCHOR_DEPTH_M under the spawn, GROUND_ANCHOR_SQUARE_M a square, so 25.6 m a side. It
// stood 30 km outside the map, and the game's map screen frames the TerrainBlock's box with the roads: a level's
// roads sat at the edge of a 35 km view, the rest empty, 2026-11-25 on a road level in pieces)
export const GROUND_ANCHOR_SQUARE_M = 0.1;

export const GROUND_ANCHOR_DEPTH_M = 100;

const groundMaterialName = (surface) => `mapng_ground_${String(surface).replace(/[^A-Za-z0-9_]/g, '_')}`;

const GROUND_DETAIL_SIZE_M = 2;   // a terrain material's detail size when it names none

/**
 * The ground models' materials.json body: one Material per surface (a terrain material's internalName), from that
 * terrain material (terrainDefs: internalName -> TerrainMaterial). worldSize: the map's width in metres (the UVs span
 * it once, so a detail of d metres repeats worldSize / d times).
 */
export function groundModelMaterialDefs(levelName, surfaces, terrainDefs, worldSize) {
  const out = {};
  for (const surface of surfaces) {
    const def = terrainDefs.get(surface) || {};
    const name = groundMaterialName(surface);
    const stage = { baseColorMap: `/levels/${levelName}/${GROUND_TEXTURE_REL}`, roughnessFactor: 1, metallicFactor: 0 };
    if (def.normalDetailTex) {
      const reps = worldSize / (Number(def.detailSize) > 0 ? Number(def.detailSize) : GROUND_DETAIL_SIZE_M);
      stage.detailNormalMap = def.normalDetailTex;
      stage.detailNormalMapStrength = 1;
      stage.detailScale = [reps, reps];
    }
    out[name] = {
      name, mapTo: name, class: 'Material', version: 1.5,
      annotation: 'NATURE', groundType: def.groundmodelName || 'GROUNDMODEL_ASPHALT1',
      Stages: [stage, {}, {}, {}],
      translucentBlendOp: 'None',
    };
  }
  return out;
}

/**
 * The ground as Collada tiles: { tiles: [{ key, data }], groundModels, summary }. terrain: the finished heights
 * ({ width, height, heightMap, minHeight }: z is height - minHeight, as the TerrainBlock's); layerMap and the terrain
 * materials say each square's surface and holes; keepSquare(i, j) false leaves a square out (a shaped level: tiles, a road's corridor).
 */
export async function generateGroundModelDAEs(terrain, sq, { layerMap, materialNames, materialDefs, keepSquare = null, isLevelEdge = null, maxError = undefined }) {
  // (a square's surface: its terrain material, so each keeps its own ground model and detail)
  const groundModelOf = (L) => (materialNames || [])[L] || 'DefaultMaterial';
  const { tiles, groundModels, summary } = buildGroundTiles(terrain, sq, { layerMap, groundModelOf, keepSquare, isLevelEdge, ...(maxError > 0 ? { maxError } : {}) });
  const roots = [];
  for (const t of tiles) {
    const base00 = new THREE.Group(); base00.name = 'base00';
    const start01 = new THREE.Group(); start01.name = 'start01';
    let n = 0; for (const g of t.groups) n += g.positions.length / 3;
    const pos = new Float32Array(n * 3); const nrm = new Float32Array(n * 3); const uv = new Float32Array(n * 2);
    const geo = new THREE.BufferGeometry(); const materials = [];
    let at = 0;
    for (const g of t.groups) {
      const count = g.positions.length / 3;
      pos.set(g.positions, at * 3); nrm.set(g.normals, at * 3); uv.set(g.uvs, at * 2);
      geo.addGroup(at, count, materials.length);
      materials.push(new THREE.MeshStandardMaterial({ name: groundMaterialName(g.groundModel) }));
      at += count;
    }
    // (the edge wall, services/groundMesh.js: drawn with the ground, as one more group in its first surface's
    // material; the collision mesh below is the ground alone, so a car still drives off the edge)
    const sk = t.skirt; const skN = sk ? sk.positions.length / 3 : 0;
    const allPos = skN ? new Float32Array((n + skN) * 3) : pos; const allNrm = skN ? new Float32Array((n + skN) * 3) : nrm; const allUv = skN ? new Float32Array((n + skN) * 2) : uv;
    if (skN) {
      allPos.set(pos); allPos.set(sk.positions, n * 3); allNrm.set(nrm); allNrm.set(sk.normals, n * 3); allUv.set(uv); allUv.set(sk.uvs, n * 2);
      const mi = Math.max(0, materials.findIndex((m) => m.name === groundMaterialName(sk.groundModel)));
      geo.addGroup(n, skN, mi);
    }
    geo.setAttribute('position', new THREE.BufferAttribute(allPos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(allNrm, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(allUv, 2));
    const mesh = new THREE.Mesh(geo, materials);
    // (a mesh name ending in a number is read as its detail size: "ground_0_0" was size 0, an invalid detail level,
    // and the game drew none of the ground; "_a" as the sidewalk tiles' "sidewalks_a")
    mesh.name = 'ground_a';
    start01.add(mesh);
    // the collision mesh: the same triangles (DecalRoads with overObjects lie on a shape's collision mesh: on the
    // visible mesh alone, as "Visible Mesh Final", no road showed in game). One group per surface, so each keeps its
    // material's ground model.
    const colGeo = new THREE.BufferGeometry();
    colGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    for (const gr of geo.groups) if (gr.start < n) colGeo.addGroup(gr.start, gr.count, gr.materialIndex);
    colGeo.name = 'Colmesh-1';
    const collision = new THREE.Mesh(colGeo, materials);
    collision.name = 'Colmesh-1';
    start01.add(collision);
    base00.add(start01); base00.updateMatrixWorld(true);
    roots.push(base00);
  }
  const data = await writeDaes(roots);
  return { tiles: tiles.map((t, i) => ({ key: t.key, data: data[i], triangles: t.triangles })).filter((t) => t.data), groundModels, summary };
}
