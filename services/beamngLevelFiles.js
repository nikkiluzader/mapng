// The level's scene files: objects as NDJSON lines (a chunk keeping only its core, the seam shift applied)
// and the folder tree of SimGroups.
// Moved out of exportBeamNGLevel.js unchanged.
import { fastHypot } from './fastMath.js';
import { generatePersistentId } from './beamngExportBase.js';
import { exportState } from './beamngExportState.js';

/**
 * Write a newline-delimited JSON (NDJSON) string from an array of objects.
 * Each object is one line, file ends with a newline — matching BeamNG's format.
 */
export const SEAM_ON_GROUND_M = 0.5;    // what stands this near the ground moves with it in the seam blend ...

export const SEAM_OFF_GROUND_M = 1;     // ... and not at all this much farther from it

// (objects the merge places once for the whole level, never filtered by a chunk)
const LEVEL_WIDE_CLASSES = new Set(['SimGroup', 'TerrainBlock', 'LevelInfo', 'ScatterSky', 'TimeOfDay', 'CloudLayer', 'SkyBox', 'Sun', 'WaterPlane', 'SpawnSphere', 'CameraBookmark', 'BeamNGWorldIconsRenderer', 'CubemapData', 'Forest', 'ForestWindEmitter', 'GroundCover', 'SFXEmitter', 'Precipitation', 'TerrainMaterialSet']);

// (meshes in level coordinates at the origin or a tile origin, already cut to the chunk's core where built: ground
// squares, sidewalk triangles, buildings by their middle, rail pieces, wire spans; the flag is deduplicated in the
// merge. A bridge's models: BRIDGE_MESH below. Every other generated mesh (a tunnel part, a lamp glow) sits at its
// own centre and is owned by the chunk whose core holds it, like any placed object.)
const GENERATED_MESH = /\/custom_assets\/(ground|sidewalks|osm_objects|power_lines|railways|terrain_backdrop|mapng_flag)\//;
// (a bridge's models sit at the bridge's centre and are cut to the core triangle by triangle where they are made,
// services/beamngStructureModels.js generateBridgeDAEs: kept whatever side of the seam the centre is on)
const BRIDGE_MESH = /\/custom_assets\/bridges\//;

// A node put on the core's edge can land centimetres from the line's own next node. Joined back to its other half
// (chunkMerge.js joinSeamRoads) the road then has one step of a few centimetres between steps of 2 m, and the game
// draws such a road's whole surface as slivers, the terrain showing through, lines and all else in place: a 60 m
// piece of a 10 m carriageway with a 0.36 m step (thecoachtoma, Discord 2026-12-14, "rows of grey triangles", and
// "a bunch of road decals don't appear" on bigger exports: 227 wide roads with such a step in one 16-chunk level,
// none in a level built in one piece). Seen fixed in the game by taking that one node out.
const CUT_MIN_STEP_M = 1;
/** A line's nodes [[x, y, z, w?]...] cut to what `owns`: the stretches inside, each ended exactly at the core's edge. */
export function cutNodesTo(nodes, owns) {
  const ins = nodes.map((n) => owns(n[0], n[1]));
  if (ins.every(Boolean)) return [nodes];
  if (!ins.some(Boolean)) return [];
  const edge = (a, b) => {   // a inside, b outside: the point between them on the core's edge (bisected)
    let lo = 0; let hi = 1;
    for (let k = 0; k < 22; k++) { const m = (lo + hi) / 2; if (owns(a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m)) lo = m; else hi = m; }
    return a.map((v, i) => (i < 3 ? v + (b[i] - v) * lo : v));
  };
  // (a piece's own node right beside the node put on the edge is left out: see CUT_MIN_STEP_M)
  const near = (a, b) => fastHypot(a[0] - b[0], a[1] - b[1]) < CUT_MIN_STEP_M;
  const pieces = []; let cur = null; let cutStart = false;
  const close = (cutEnd) => {
    if (cutStart && cur.length >= 3 && near(cur[0], cur[1])) cur.splice(1, 1);
    if (cutEnd && cur.length >= 3 && near(cur[cur.length - 1], cur[cur.length - 2])) cur.splice(cur.length - 2, 1);
    pieces.push(cur); cur = null;
  };
  for (let i = 0; i < nodes.length; i++) {
    if (ins[i]) { if (!cur) { cur = []; cutStart = i > 0; if (i > 0) cur.push(edge(nodes[i], nodes[i - 1])); } cur.push(nodes[i]); }
    else if (cur) { cur.push(edge(nodes[i - 1], nodes[i])); close(true); }
  }
  if (cur) close(false);
  return pieces.filter((p) => p.length >= 2);
}

const WATER_SEAM_OVER_M = 0.25;
export function toNDJSON(objects) {
  const owns = exportState.chunkOwns;
  const dz = exportState.chunkZAdjust;
  return objects
    .flatMap((o) => {
      const { __items, ...rest } = o;
      if (exportState.groundAsModels && rest.class === 'DecalRoad') rest.overObjects = true;
      if (!owns || LEVEL_WIDE_CLASSES.has(rest.class)) return [JSON.stringify(rest)];
      // (on ground the seam blend moved: up or down with it)
      // (not a lake's water: its level is the whole level's, services/levelWater.js)
      if (dz && rest.class !== 'SimGroup' && rest.class !== 'WaterBlock') {
        if (Array.isArray(rest.position) && rest.position.length >= 3 && !(rest.class === 'TSStatic' && GENERATED_MESH.test(rest.shapeName || ''))) rest.position = [rest.position[0], rest.position[1], rest.position[2] + dz(rest.position[0], rest.position[1], rest.position[2]), ...rest.position.slice(3)];
        if (Array.isArray(rest.nodes)) rest.nodes = rest.nodes.map((n) => [n[0], n[1], n[2] + dz(n[0], n[1], n[2]), ...n.slice(3)]);
      }
      // a chunk: lines cut at its core's edge, placed objects kept by position, generated meshes as built
      if ((rest.class === 'DecalRoad' || rest.class === 'River' || rest.class === 'MeshRoad') && Array.isArray(rest.nodes)) {
        const pieces = cutNodesTo(rest.nodes, owns);
        return pieces.map((nodes, k) => JSON.stringify({ ...rest, ...(pieces.length > 1 ? { name: `${rest.name}~${k}`, persistentId: generatePersistentId() } : {}), nodes, ...(Array.isArray(rest.position) ? { position: nodes[0].slice(0, 3) } : {}) }));
      }
      if (rest.class === 'TSStatic' && (GENERATED_MESH.test(rest.shapeName || '') || BRIDGE_MESH.test(rest.shapeName || ''))) return [JSON.stringify(rest)];
      // (a lake's block is cut to the core, not kept or dropped by its middle: a block may be far bigger than the
      // seam's margin, and with its middle in the next chunk it left a hole 380 m by 180 m in a reservoir, 2026-12-16;
      // the neighbour's part meets it at the seam with the usual quarter metre over)
      const spec = exportState.chunkOwnsSpec;
      if (rest.class === 'WaterBlock' && spec && Array.isArray(rest.position) && Array.isArray(rest.scale) && !rest.rotationMatrix) {
        const { core, N, sq } = spec; const over = WATER_SEAM_OVER_M;
        const x0 = Math.max(rest.position[0] - rest.scale[0] / 2, (core[0] - N / 2) * sq - over); const x1 = Math.min(rest.position[0] + rest.scale[0] / 2, (core[2] - N / 2) * sq + over);
        const y0 = Math.max(rest.position[1] - rest.scale[1] / 2, (N / 2 - core[3]) * sq - over); const y1 = Math.min(rest.position[1] + rest.scale[1] / 2, (N / 2 - core[1]) * sq + over);
        if (!(x1 - x0 > 2 * over && y1 - y0 > 2 * over)) return [];
        const r3 = (v) => Math.round(v * 1000) / 1000;
        return [JSON.stringify({ ...rest, position: [r3((x0 + x1) / 2), r3((y0 + y1) / 2), rest.position[2]], scale: [r3(x1 - x0), r3(y1 - y0), rest.scale[2]] })];
      }
      if (Array.isArray(rest.position) && !owns(rest.position[0], rest.position[1])) return [];
      return [JSON.stringify(rest)];
    })
    .join('\n') + '\n';
}

export function writeSimGroupTree(zip, folderPath, items) {
  if (!Array.isArray(items) || items.length === 0) {
    zip.file(`${folderPath}/items.level.json`, '');
    return;
  }

  // Sibling groups whose names differ only in case ("Via Alessandro
  // Manzoni" / "VIa Alessandro Manzoni" in OSM) get separate folders that
  // collide on Windows when the zip is extracted (it asks to overwrite, and
  // a group's roads are lost): later ones are renamed, their children moved.
  const taken = new Set();
  for (const item of items) {
    if (item.class !== 'SimGroup' || !item.name) continue;
    let name = item.name;
    for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${item.name}_c${k}`;
    if (name !== item.name) {
      for (const child of item.__items || []) if (child.__parent === item.name) child.__parent = name;
      item.name = name;
    }
    taken.add(name.toLowerCase());
  }
  zip.file(`${folderPath}/items.level.json`, toNDJSON(items));

  for (const item of items) {
    if (item.class !== 'SimGroup') continue;
    if (!item.name) continue;
    if (!Array.isArray(item.__items)) continue;

    const childFolderPath = `${folderPath}/${item.name}`;
    zip.folder(childFolderPath);
    writeSimGroupTree(zip, childFolderPath, item.__items);
  }
}
