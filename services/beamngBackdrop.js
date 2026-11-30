// The backdrop: the surrounding terrain as models, its materials and the strips that close its seams.
// Moved out of exportBeamNGLevel.js unchanged.
import * as THREE from 'three';
import { createSurroundingMeshes, SCENE_SIZE } from './export3d.js';
import { stepHash } from './stepCache.js';
import { ColladaExporter } from './ColladaExporter.js';
import { backdropImageryFetch } from './backdropImagery.js';

/**
 * Build the terrain-backdrop material library (main.materials.json contents).
 *
 * Each surrounding tile mesh references a `backdrop_<pos>` material by name; the
 * DAE carries only names, so every referenced material MUST be defined here or
 * BeamNG renders the magenta "NO TEXTURE" placeholder on that tile. Tiles whose
 * satellite imagery downloaded get a textured material; any referenced tile
 * without a texture (e.g. a failed satellite fetch) gets a flat ground-colored
 * material so it still blends in.
 *
 * @param {string} levelName
 * @param {Array<{name:string, ext:string}>} textureFiles  exported tile textures
 * @param {string[]} materialNames  every `backdrop_<pos>` the mesh references
 * @returns {Object} material-name → material def
 */
export function buildBackdropMaterialDefs(levelName, textureFiles = [], materialNames = []) {
  const defs = {};

  for (const tex of textureFiles) {
    defs[tex.name] = {
      class: 'Material',
      name: tex.name,
      mapTo: tex.name,
      annotation: 'TERRAIN',
      Stages: [{
        diffuseMap: `levels/${levelName}/map_assets/custom_assets/terrain_backdrop/Textures/${tex.name}.${tex.ext}`,
        diffuseColor: [1, 1, 1, 1],
      }],
      // (the seam strips' curtains over a height step are seen from either side)
      doubleSided: true,
      translucentBlendOp: 'None',
    };
  }

  const referenced = materialNames.length > 0 ? materialNames : ['backdrop_terrain'];
  for (const matName of referenced) {
    if (defs[matName]) continue;
    defs[matName] = {
      class: 'Material',
      name: matName,
      mapTo: matName,
      annotation: 'TERRAIN',
      Stages: [{ diffuseColor: [0.55, 0.5, 0.45, 1] }],
      doubleSided: true,
      translucentBlendOp: 'None',
    };
  }

  return defs;
}

/**
 * Strips that close the gap between the TerrainBlock and the backdrop's side
 * tiles (BeamNG world coordinates, after the tiles' transform). The inner edge
 * is the terrain's border, sample by sample at the heights the game decodes
 * from terrain.ter (seam.zAt(column, rowFromNorth)), placed as the game places
 * them: x = -half + i·squareSize, y = -half + j·squareSize (j from the south),
 * so the east and north borders sit one square short of +half. The outer edge
 * is the tile's own edge vertices, so the strip meets both without a crack.
 * UVs follow the tile's edge, so each strip wears its tile's texture.
 */
export function buildBackdropSeamStrips(group, worldSize, seam) {
  const { width: W, height: H, squareSize: sq, zAt } = seam;
  const half = worldSize / 2;
  const eps = Math.max(1e-3, sq * 0.05);
  // side → which world axis runs along it, where the tile edge lies, the terrain border
  const SIDES = {
    W: { along: 0, across: 0, edge: -half, inner: (k) => [-half, -half + k * sq, zAt(0, H - 1 - k)], n: H },
    E: { along: 1, across: 0, edge: half, inner: (k) => [-half + (W - 1) * sq, -half + k * sq, zAt(W - 1, H - 1 - k)], n: H },
    S: { along: 0, across: 1, edge: -half, inner: (k) => [-half + k * sq, -half, zAt(k, H - 1)], n: W },
    N: { along: 0, across: 1, edge: half, inner: (k) => [-half + k * sq, -half + (H - 1) * sq, zAt(k, 0)], n: W },
  };
  const out = [];
  group.traverse((child) => {
    if (!child.isMesh) return;
    const pos = child.name.replace('terrain_', '');
    const side = SIDES[pos];
    if (!side) return;
    const P = child.geometry.getAttribute('position');
    const UV = child.geometry.getAttribute('uv');
    if (!child.geometry.getAttribute('normal')) child.geometry.computeVertexNormals();
    const NRM = child.geometry.getAttribute('normal');
    const acrossAxis = side.across === 0 ? 0 : 1;
    const alongAxis = acrossAxis === 0 ? 1 : 0;
    // the tile's edge vertices along the seam, sorted, one per position
    const edge = [];
    const seen = new Set();
    for (let i = 0; i < P.count; i++) {
      const v = [P.getX(i), P.getY(i), P.getZ(i)];
      if (Math.abs(v[acrossAxis] - side.edge) > eps) continue;
      const key = Math.round(v[alongAxis] / eps);
      if (seen.has(key)) continue;
      seen.add(key);
      let nz = [NRM.getX(i), NRM.getY(i), NRM.getZ(i)];
      if (nz[2] < 0) nz = nz.map((c) => -c);
      edge.push({ a: v[alongAxis], p: v, uv: UV ? [UV.getX(i), UV.getY(i)] : [0, 0], n: nz });
    }
    if (edge.length < 2) return;
    edge.sort((p, q) => p.a - q.a);
    // (the tile edge's texture coordinates and normals at a point along the seam)
    const along = (a, key) => {
      if (a <= edge[0].a) return edge[0][key];
      if (a >= edge[edge.length - 1].a) return edge[edge.length - 1][key];
      let lo = 0, hi = edge.length - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (edge[mid].a <= a) lo = mid; else hi = mid; }
      const t = (a - edge[lo].a) / Math.max(1e-9, edge[hi].a - edge[lo].a);
      return edge[lo][key].map((c, k) => c + t * (edge[hi][key][k] - c));
    };
    const inner = [];
    for (let k = 0; k < side.n; k++) {
      const p = side.inner(k);
      inner.push({ a: p[alongAxis], p, uv: along(p[alongAxis], 'uv'), n: along(p[alongAxis], 'n') });
    }
    // zip the two edges by position along the seam
    const verts = [];
    const uvs = [];
    const nrms = [];
    // (every triangle facing up, counter-clockwise seen from above: the game draws
    // one side, and a downward face showed as a dark line or not at all)
    const tri = (x, y, z) => {
      const cross = (y.p[0] - x.p[0]) * (z.p[1] - x.p[1]) - (y.p[1] - x.p[1]) * (z.p[0] - x.p[0]);
      for (const v of cross >= 0 ? [x, y, z] : [x, z, y]) { verts.push(...v.p); uvs.push(...v.uv); nrms.push(...v.n); }
    };
    let i = 0, j = 0;
    while (i < inner.length - 1 || j < edge.length - 1) {
      const nextInner = i < inner.length - 1 ? inner[i + 1].a : Infinity;
      const nextEdge = j < edge.length - 1 ? edge[j + 1].a : Infinity;
      if (nextInner <= nextEdge) { tri(inner[i], inner[i + 1], edge[j]); i++; } else { tri(inner[i], edge[j + 1], edge[j]); j++; }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    // (lit as the ground beside it: the tile edge's normals, not the strip's own
    // steep faces, which drew a dark line along the seam)
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrms, 3));
    const mesh = new THREE.Mesh(geo, child.material);
    mesh.name = `seam_${pos}`;
    out.push(mesh);
  });
  return out;
}

/**
 * Generate a Collada (.dae) Blob containing the 8 surrounding terrain tiles
 * (NW, N, NE, W, E, SW, S, SE) textured with satellite imagery at zoom 15.
 *
 * Fetches surrounding tile elevation + satellite data (zoom 15, max 1024px),
 * builds a Three.js mesh group with per-tile satellite textures, applies the
 * scene-space → BeamNG world-space coordinate transform, and exports as DAE.
 *
 * Each tile gets its own material named `backdrop_${pos}` (e.g. backdrop_NW).
 * The ColladaExporter packages the satellite images as `textures/backdrop_*.png`
 * and returns them in result.textures — these are saved alongside the DAE in
 * art/shapes/textures/ in the level zip.
 *
 * Returns { daeBlob, textureFiles, diagnostics } where textureFiles is the array from
 * ColladaExporter (each entry: { name, ext, data: Uint8Array, directory }).
 * Returns null if no surrounding data could be fetched.
 */
// The backdrop's downloads (services/exportData.js fetches the same ahead)
export const BACKDROP_FETCH = Object.freeze({ fetchResolutionCap: 1024, includeSatellite: true, satelliteZoom: 15 });

// (the backdrop's code, in its step cache key: a new version builds it again)
let backdropCode = null;

export const BACKDROP_CODE = () => (backdropCode ||= stepHash(STEP_CACHE_VERSION, generateTerrainBackdropDAE.toString(), createSurroundingMeshes.toString(),
  buildBackdropSeamStrips.toString(), buildBackdropMaterialDefs.toString(), JSON.stringify(BACKDROP_FETCH)));

export const STEP_CACHE_VERSION = 'steps-1';

export async function generateTerrainBackdropDAE(terrainData, worldSize, options = {}) {
  // Zoom 15 gives ~4m/px satellite imagery; 1024px cap avoids canvas-size
  // failures at large resolutions while still giving usable texture quality.
  // Progress: downloads are most of the time (0–85 % of the step), then the
  // tiles' meshes and textures.
  let downloaded = 0;
  const onText = (text) => {
    // USGS / GPXZ backdrops fetch tile by tile: "… for tile NE (3/8)..."
    const m = /^(?:Fetching|Reading saved) .*\((\d+)\/(\d+)\)/.exec(String(text));
    if (m) downloaded = Math.max(downloaded, (Number(m[1]) - 1) / Number(m[2]));
    options.onProgress?.(text, downloaded * 0.85);
  };
  const surroundingGroup = await createSurroundingMeshes(terrainData, onText, 128, {
    ...BACKDROP_FETCH,
    ...backdropImageryFetch({ quality: options.imagery, bounds: terrainData.bounds, stitchLimit: options.stitchLimit }),
    elevationSource: options.elevationSource || 'global30m',
    gpxzApiKey: options.gpxzApiKey || '',
    onDownloadProgress: ({ completedTotal, total }) => {
      if (total > 0) downloaded = completedTotal / total;
    },
  });
  options.onProgress?.('Building the backdrop meshes and textures…', 0.9);
  if (!surroundingGroup) return null;

  let hasMesh = false;
  surroundingGroup.traverse(c => { if (c.isMesh) hasMesh = true; });
  if (!hasMesh) return null;

  // Place the group in a temporary scene so scene.updateMatrixWorld() propagates
  // the correct matrixWorld to every child (group at origin → mesh.matrixWorld
  // equals the mesh's own local matrix: rotation.x = -π/2 + position offset).
  const scene = new THREE.Scene();
  scene.add(surroundingGroup);
  scene.updateMatrixWorld(true);

  const s = worldSize / SCENE_SIZE;
  const transformMatrix = new THREE.Matrix4().set(
    s,  0,  0,  0,   // beamX = sceneX * s
    0,  0, -s,  0,   // beamY = -sceneZ * s
    0,  s,  0,  0,   // beamZ = sceneY * s
    0,  0,  0,  1,
  );

  // Every backdrop mesh references a `backdrop_<pos>` material by name; the DAE
  // carries only the name, so each one must have a matching def in the level's
  // main.materials.json or BeamNG renders the "NO TEXTURE" placeholder. Collect
  // the full set here so the writer can backfill a flat-color material for any
  // tile whose satellite imagery failed to download/attach.
  const materialNames = new Set();
  surroundingGroup.traverse(child => {
    if (!child.isMesh) return;

    // Derive tile position name from mesh name (e.g. "terrain_NW" → "NW").
    const pos = child.name.replace('terrain_', '') || 'tile';
    const matName = `backdrop_${pos}`;
    materialNames.add(matName);

    // Name the material and its texture map for the ColladaExporter and for
    // BeamNG's material resolution via main.materials.json.
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    mats.forEach(m => {
      if (!m) return;
      m.name = matName;
      if (m.map) m.map.name = matName;
      // Strip non-diffuse maps — they don't belong in the level file.
      m.normalMap = null;
      m.roughnessMap = null;
      m.metalnessMap = null;
    });

    // Bake world transform (rotation + tile offset) into geometry vertex data,
    // then apply the BeamNG coordinate transform on top.
    child.geometry.applyMatrix4(child.matrixWorld);
    child.geometry.applyMatrix4(transformMatrix);

    // Reset node-level transform to identity — geometry now has everything baked.
    child.position.set(0, 0, 0);
    child.rotation.set(0, 0, 0);
    child.scale.set(1, 1, 1);
    child.updateMatrix();
    child.matrixWorld.identity();
  });

  // Tile to tile: each tile reads its own heights, so two tiles' shared edge
  // could disagree by a little and show the sky through a hairline; vertices at
  // the same spot get one height (their mean).
  {
    const at = new Map();
    const q = Math.max(1e-3, worldSize * 1e-6);
    surroundingGroup.traverse((child) => {
      if (!child.isMesh) return;
      const P = child.geometry.getAttribute('position');
      for (let i = 0; i < P.count; i++) {
        const key = `${Math.round(P.getX(i) / q)},${Math.round(P.getY(i) / q)}`;
        let e = at.get(key);
        if (!e) { e = { sum: 0, n: 0, refs: [] }; at.set(key, e); }
        e.sum += P.getZ(i); e.n++; e.refs.push(P, i);
      }
    });
    for (const e of at.values()) {
      if (e.n < 2) continue;
      const z = e.sum / e.n;
      for (let k = 0; k < e.refs.length; k += 2) e.refs[k].setZ(e.refs[k + 1], z);
    }
    surroundingGroup.traverse((child) => { if (child.isMesh) child.geometry.getAttribute('position').needsUpdate = true; });
  }

  // The seam: a strip from the terrain's own border samples to each side tile's
  // edge, so nothing shows between them (the terrain ends a square short on the
  // east and north, and its edge bends at every sample where the tile's edge is
  // straight between its vertices).
  if (options.seam) {
    const strips = buildBackdropSeamStrips(surroundingGroup, worldSize, options.seam);
    for (const m of strips) scene.add(m);
  }

  const result = new ColladaExporter().parse(scene, undefined, {
    textureDirectory: 'textures',
    version: '1.4.1',
    upAxis: 'Z_UP',
  });
  if (!result?.data) return null;
  return {
    daeBlob: result.data,
    textureFiles: result.textures ?? [],
    materialNames: [...materialNames],
    diagnostics: surroundingGroup.userData?.surroundingDiagnostics ?? null,
    // (the tiles' elevations, coarse: the water carried out over the backdrop)
    heights: surroundingGroup.userData?.surroundingHeights ?? null,
  };
}
