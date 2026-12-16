// Model files of the level written in tiles: the DAE writer, signs settled beside their roads, sidewalk
// tiles and power wires.
// Moved out of exportBeamNGLevel.js unchanged.
import { XMAS_LIGHTS_MATERIAL } from './winterWonderland.js';
import * as THREE from 'three';
import { ColladaExporter } from './ColladaExporter.js';
import { DAE_OPTIONS, describeScene, writeDae } from './daeWorker.js';
import { parallelMap, parallelThreads } from './parallel.js';
import { SIDEWALK_MATERIALS } from './beamngSidewalks.js';
import { POWER_WIRE_MATERIAL } from './beamngPropLibrary.js';
import { carriagewaysAt } from './roadMarkingCuts.js';
import { fastHypot } from './fastMath.js';
import { exportState } from './beamngExportState.js';

/**
 * Generate a Collada (.dae) Blob containing BeamNG-safe OSM 3D objects
 * (buildings, street furniture) in world-space coordinates.
 *
 * Coordinate transform — Three.js scene-space (Y-up, normalized 0–100 units)
 * → BeamNG world-space (Z-up, real metres, origin at terrain centre):
 *   beamX =  sceneX * s   (east stays east)
 *   beamY = -sceneZ * s   (Three.js +Z is south; BeamNG +Y is north)
 *   beamZ =  sceneY * s   (Three.js Y-up becomes BeamNG Z-up)
 * where s = worldSize / SCENE_SIZE.
 *
 * All materials are named "osm_object" so they resolve to a single entry in
 * the level's art/shapes/main.materials.json (vertex-colour, no texture map).
 * Texture maps are stripped before export — they belong to the 3D preview, not
 * to the game level file.
 *
 * The exported DAE declares Z_UP so BeamNG loads it without any axis rotation.
 *
 * Returns a Blob, or null if there are no OSM features.
 */
/**
 * Sidewalk meshes (beamngSidewalks.js) as one Collada shape: visual meshes
 * plus a Colmesh-1 collision copy, in BeamNG's base00 > start01 layout.
 */
// Signs off the drawn roads: one standing on a carriageway (or within
// SIGN_ROAD_CLEAR_M of its edge: the sign code steps out by OSM's estimated
// width, the road drawn is often wider) goes straight away from the nearest
// one until clear, up to SIGN_SHIFT_MAX_M, onto the verge, the sidewalk or the
// median; no ground there, it's left out. Each on the finished ground.
const SIGN_ROAD_CLEAR_M = 0.6;

const SIGN_SHIFT_MAX_M = 6;

export function settleSigns(signs, { index, groundAt }) {
  let moved = 0; let dropped = 0;
  const out = [];
  for (const sign of signs) {
    const [x, y] = sign.position;
    let at = [x, y];
    const hits = carriagewaysAt(index, x, y, SIGN_ROAD_CLEAR_M);
    if (hits.length) {
      // the way out: from the nearest road's centre line through the sign
      let best = null;
      for (const s of index.segments) {
        const dx = s.bx - s.ax; const dy = s.by - s.ay; const L2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / L2));
        const cx = s.ax + dx * t; const cy = s.ay + dy * t; const d = fastHypot(x - cx, y - cy);
        if (!best || d < best.d) best = { d, cx, cy, nx: -dy, ny: dx };
      }
      let ox = x - best.cx; let oy = y - best.cy; let L = fastHypot(ox, oy);
      if (L < 0.05) { const nl = fastHypot(best.nx, best.ny) || 1; ox = best.nx / nl; oy = best.ny / nl; L = 1; } else { ox /= L; oy /= L; }
      at = null;
      for (let r = 0.25; r <= SIGN_SHIFT_MAX_M; r += 0.25) {
        const px = x + ox * r; const py = y + oy * r;
        if (!carriagewaysAt(index, px, py, SIGN_ROAD_CLEAR_M).length) { at = [px, py]; break; }
      }
      if (!at) { dropped++; continue; }
      moved++;
    }
    out.push({ ...sign, position: [at[0], at[1], groundAt(at[0], at[1])] });
  }
  return { signs: out, moved, dropped };
}

/**
 * Collada text for many shapes' scenes (root groups, matrices updated), in
 * order: on worker threads where the platform has them (the desktop app's
 * export runner: services/daeWorker.js), else here, a tick between shapes
 * so the page stays responsive.
 */
export async function writeDaes(roots) {
  if (roots.length > 1 && (await parallelThreads()) > 1) {
    return parallelMap(roots.map(describeScene), {
      local: writeDae, module: new URL('./daeWorker.js', import.meta.url).href, fn: 'writeDae',
    });
  }
  const out = [];
  for (const root of roots) {
    out.push(new ColladaExporter().parse(root, undefined, DAE_OPTIONS)?.data ?? null);
    await new Promise((r) => setTimeout(r, 0));
  }
  return out;
}

/**
 * A mesh's name inside a shape file, safe for the game: it reads a number at the end of a mesh's name as that mesh's
 * detail level (the size on screen from which it is drawn), so a mesh named "plazas_PavingStones037" became a second
 * detail level of its tile, and the tile's other meshes were no longer drawn up close (sidewalks missing round a
 * square, 2026-12-01). A name that ends in a digit gets a letter after it.
 */
export const shapeMeshName = (name) => (/\d$/.test(String(name)) ? `${name}_m` : String(name));

/**
 * The sidewalks cut into square tiles, each its own shape with its own
 * collision mesh: [{ key, data }]. One map-wide shape came apart in the game
 * on a dense 8 km map (10 M vertices in its walk tops, 22 M in its
 * collision): a smeared "rainbow slab" over the city. Tiles also let the
 * engine cull what is out of sight. A triangle goes to the tile its middle
 * is in; the geometry stays in level coordinates (the objects sit at 0,0,0).
 */
export async function generateSidewalkTileDAEs(meshes, tileM) {
  if (!meshes.length) return [];
  const tileKey = (x, y) => `${Math.floor(x / tileM)}_${Math.floor(y / tileM)}`.replace(/-/g, 'm');
  // pass 1: triangles per tile, mesh and material
  const counts = new Map();   // `${tile}|${mesh}|${material}` → triangles
  const plans = meshes.map((mesh, mi) => {
    const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
    const pos = g.getAttribute('position').array;
    const groups = g.groups.length ? g.groups : [{ start: 0, count: pos.length / 3, materialIndex: 0 }];
    const keys = new Array(pos.length / 9);
    for (const gr of groups) {
      for (let v = gr.start; v + 2 < gr.start + gr.count; v += 3) {
        const o = v * 3;
        // (a chunk: triangles whose middle is outside its core are its neighbours')
        const cx = (pos[o] + pos[o + 3] + pos[o + 6]) / 3; const cy = (pos[o + 1] + pos[o + 4] + pos[o + 7]) / 3;
        if (exportState.chunkOwns && !exportState.chunkOwns(cx, cy)) { keys[v / 3] = null; continue; }
        const k = `${tileKey(cx, cy)}|${mi}|${gr.materialIndex}`;
        keys[v / 3] = k;
        counts.set(k, (counts.get(k) || 0) + 1);
      }
    }
    return { g, groups, keys };
  });
  // pass 2: each bucket's vertices copied into its own arrays
  const buckets = new Map();
  for (const [k, n] of counts) buckets.set(k, { pos: new Float32Array(n * 9), uv: new Float32Array(n * 6), nrm: new Float32Array(n * 9), at: 0 });
  plans.forEach(({ g, groups, keys }) => {
    const pos = g.getAttribute('position').array;
    const uv = g.getAttribute('uv')?.array;
    const nrm = g.getAttribute('normal')?.array;
    for (const gr of groups) {
      for (let v = gr.start; v + 2 < gr.start + gr.count; v += 3) {
        const b = buckets.get(keys[v / 3]);
        if (!b) continue;   // (a triangle another chunk owns)
        b.pos.set(pos.subarray(v * 3, v * 3 + 9), b.at * 9);
        if (uv) b.uv.set(uv.subarray(v * 2, v * 2 + 6), b.at * 6);
        if (nrm) b.nrm.set(nrm.subarray(v * 3, v * 3 + 9), b.at * 9);
        b.at++;
      }
    }
  });
  // tiles: a mesh per source mesh (its materials as groups) and the collision
  const byTile = new Map();
  for (const [k, b] of buckets) {
    const [tile, mi, mat] = k.split('|');
    if (!byTile.has(tile)) byTile.set(tile, new Map());
    const perMesh = byTile.get(tile);
    if (!perMesh.has(mi)) perMesh.set(mi, []);
    perMesh.get(mi).push({ mat: Number(mat), b });
  }
  const roots = []; const keys = [];
  for (const [tile, perMesh] of [...byTile].sort(([a], [b]) => a.localeCompare(b))) {
    const base00 = new THREE.Group(); base00.name = 'base00';
    const start01 = new THREE.Group(); start01.name = 'start01';
    const collisionParts = [];
    for (const [mi, parts] of perMesh) {
      const src = meshes[Number(mi)];
      const total = parts.reduce((n, p) => n + p.b.at, 0);
      const pos = new Float32Array(total * 9); const uv = new Float32Array(total * 6); const nrm = new Float32Array(total * 9);
      const geo = new THREE.BufferGeometry();
      const materials = Array.isArray(src.material) ? src.material : [src.material];
      const used = [];
      let at = 0;
      for (const { mat, b } of parts.sort((x, y) => x.mat - y.mat)) {
        pos.set(b.pos, at * 9); uv.set(b.uv, at * 6); nrm.set(b.nrm, at * 9);
        geo.addGroup(at * 3, b.at * 3, used.length);
        used.push(materials[mat] || materials[0]);
        at += b.at;
      }
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      const mesh = new THREE.Mesh(geo, used);
      mesh.name = shapeMeshName(src.name);
      start01.add(mesh);
      collisionParts.push(pos);
    }
    const colPos = new Float32Array(collisionParts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of collisionParts) { colPos.set(p, o); o += p.length; }
    const colGeo = new THREE.BufferGeometry();
    colGeo.setAttribute('position', new THREE.BufferAttribute(colPos, 3));
    colGeo.name = 'Colmesh-1';
    const collision = new THREE.Mesh(colGeo, new THREE.MeshBasicMaterial({ name: SIDEWALK_MATERIALS.curb }));
    collision.name = 'Colmesh-1';
    start01.add(collision);
    base00.add(start01);
    base00.updateMatrixWorld(true);
    roots.push(base00); keys.push(tile);
  }
  const data = await writeDaes(roots);
  return keys.map((key, i) => ({ key, data: data[i] })).filter((t) => t.data);
}

// Overhead wires as thin crossed ribbons (a double-sided material shows both
// faces), cut into WIRE_TILE_M tiles so each is its own object the engine can
// cull, rather than one map-wide mesh.
const WIRE_TILE_M = 512;

const WIRE_HALF_W = 0.015;

/**
 * Wire polylines (streetProps.js) as Collada shapes: [{ key, data }] per tile,
 * no collision.
 */
export function generatePowerWireDAEs(wires) {
  // (a chunk: the spans whose middle is in its core)
  if (exportState.chunkOwns) wires = wires.filter((line) => { const m = line[Math.floor(line.length / 2)]; return m && exportState.chunkOwns(m[0], m[1]); });
  if (!wires.length) return [];
  const tiles = new Map();
  for (const line of wires) {
    const key = `${Math.floor(line[0][0] / WIRE_TILE_M)}_${Math.floor(line[0][1] / WIRE_TILE_M)}`.replace(/-/g, 'm');
    if (!tiles.has(key)) tiles.set(key, []);
    tiles.get(key).push(line);
  }
  const out = [];
  for (const [key, lines] of tiles) {
    const pos = [];
    for (const line of lines) {
      for (let i = 0; i + 1 < line.length; i++) {
        const a = line[i];
        const b = line[i + 1];
        const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        if (d.length() < 1e-6) continue;
        d.normalize();
        const side = new THREE.Vector3().crossVectors(d, new THREE.Vector3(0, 0, 1));
        if (side.length() < 1e-6) side.set(1, 0, 0);
        side.normalize().multiplyScalar(WIRE_HALF_W);
        const up = new THREE.Vector3().crossVectors(side, d).normalize().multiplyScalar(WIRE_HALF_W);
        for (const v of [side, up]) {
          const p0 = [a[0] - v.x, a[1] - v.y, a[2] - v.z];
          const p1 = [b[0] - v.x, b[1] - v.y, b[2] - v.z];
          const p2 = [b[0] + v.x, b[1] + v.y, b[2] + v.z];
          const p3 = [a[0] + v.x, a[1] + v.y, a[2] + v.z];
          pos.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
        }
      }
    }
    if (!pos.length) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
    geo.computeVertexNormals();
    // No trailing digits in node names: BeamNG reads them as a detail level.
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ name: POWER_WIRE_MATERIAL }));
    mesh.name = 'power_wires';
    const base00 = new THREE.Group();
    base00.name = 'base00';
    const start01 = new THREE.Group();
    start01.name = 'start01';
    start01.add(mesh);
    base00.add(start01);
    base00.updateMatrixWorld(true);
    const result = new ColladaExporter().parse(base00, undefined, { version: '1.4.1', upAxis: 'Z_UP' });
    if (result?.data) out.push({ key, data: result.data });
    geo.dispose();
  }
  return out;
}

// Strings of Christmas lights (Winter Wonderland, winterWonderland.js): the strips round trees and on bridge parapets,
// cut into tiles so each is its own object the engine can cull. No collision.
const LIGHT_TILE_M = 256;

/**
 * Quads ([{ pos: 12 numbers, uv: 8 }]: light strips, or a frozen lake's sheets with their own material and node
 * name) as Collada shapes: [{ key, data, strips }] per 256 m tile.
 */
export function generateWinterLightDAEs(strips, { material = XMAS_LIGHTS_MATERIAL, nodeName = 'winter_lights' } = {}) {
  if (!strips?.length) return [];
  const tiles = new Map();
  for (const s of strips) {
    const key = `${Math.floor(s.pos[0] / LIGHT_TILE_M)}_${Math.floor(s.pos[1] / LIGHT_TILE_M)}`.replace(/-/g, 'm');
    if (!tiles.has(key)) tiles.set(key, []);
    tiles.get(key).push(s);
  }
  const out = [];
  for (const [key, list] of tiles) {
    const pos = new Float32Array(list.length * 12); const uv = new Float32Array(list.length * 8); const index = new Uint32Array(list.length * 6);
    list.forEach((s, i) => {
      pos.set(s.pos, i * 12); uv.set(s.uv, i * 8);
      const b = i * 4; index.set([b, b + 1, b + 2, b, b + 2, b + 3], i * 6);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.computeVertexNormals();
    // No trailing digits in node names: BeamNG reads them as a detail level.
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ name: material }));
    mesh.name = nodeName;
    const base00 = new THREE.Group(); base00.name = 'base00';
    const start01 = new THREE.Group(); start01.name = 'start01';
    start01.add(mesh); base00.add(start01); base00.updateMatrixWorld(true);
    const result = new ColladaExporter().parse(base00, undefined, { version: '1.4.1', upAxis: 'Z_UP' });
    if (result?.data) out.push({ key, data: result.data, strips: list.length });
    geo.dispose();
  }
  return out;
}
