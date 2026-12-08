// The surrounding backdrop of a level exported in chunks (services/squareChunks.js): one backdrop round the merged
// level, built by the merge from the level terrain's finished border, as the one-grid export builds its own from its
// grid (services/beamngStageTerrain.js). No chunk builds one: each chunk's would stand round that chunk, through its
// neighbours. The same downloads as one grid (the data step fetched them at Generate for the whole map), the same
// model, seam strips, materials, object and water out over it (services/beamngBackdrop.js, backdropWater.js).
//
// Memory: the backdrop's meshes and textures (the same as one grid's); nothing the size of the level.
import { isTurned } from './mapFrame.js';
import { generateTerrainBackdropDAE, buildBackdropMaterialDefs } from './beamngBackdrop.js';
import { backdropHeightSampler, planBackdropWater } from './backdropWater.js';
import { buildWaterBlockObjects, buildRiverObjects } from './beamngWaterObjects.js';
import { generatePersistentId } from './beamngExportBase.js';

/** The level terrain's height at a grid column and row (row from the north), in the level's z (metres over ref). */
export const levelTerrainZAt = (lt, ref) => {
  const { N } = lt;
  return (i, r) => (lt.base - ref) + (lt.heights[(N - 1 - r) * N + i] * lt.maxHeight) / 65536;
};

/** The level terrain's height at world (x, y), bilinear, as the game samples it ((i - N / 2) squares from the middle). */
export function levelTerrainSampler(lt, ref, squareSize) {
  const { N } = lt; const k = lt.maxHeight / 65536; const z0 = lt.base - ref;
  const at = (i, j) => lt.heights[j * N + i];   // rows from the south
  return (x, y) => {
    const u = Math.min(N - 1, Math.max(0, x / squareSize + N / 2)); const v = Math.min(N - 1, Math.max(0, y / squareSize + N / 2));
    const i = Math.min(N - 2, Math.floor(u)); const j = Math.min(N - 2, Math.floor(v)); const fx = u - i; const fy = v - j;
    return z0 + k * ((at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy);
  };
}

/**
 * The level's backdrop. lt: the merge's level terrain (services/levelTerrain.js); ref: the height the level's z = 0
 * stands for; bounds: the whole map's; options: the export's (backdropElevationSource, backdropGpxzApiKey,
 * backdropImagery, backdropStitchLimit, includeWater, surroundingWater, seaLevelOffset); biome: the level's;
 * edgeLakes: the map's own lakes that reach its edge ([{ outer, level }], level in absolute metres: services/levelWater.js);
 * mapMinHeight: the whole map's lowest height (one grid's z = 0);
 * sampleObject(class): a water object the chunks built, for the level's copies of the game's water textures.
 * Returns null (said in the log) or { files: [{ rel, data }], objects: [{ group, o }], diagnostics }.
 */
export async function buildLevelBackdrop({ lt, ref, squareSize, bounds, levelName, options = {}, biome, edgeLakes = [], mapMinHeight = null, hasBackgroundMask = false, sampleObject = () => null, onProgress = () => {}, log = () => {} }) {
  const N = lt.N; const worldSize = N * squareSize;
  if (isTurned(bounds)) {
    log(`backdrop: asked for, left out: the map is turned (${bounds.angle} degrees) and the surrounding tiles are still cut north-up (services/surroundingTiles.js); the level ends at the map's edge`);
    return null;
  }
  const t0 = Date.now();
  const source = options.backdropElevationSource || 'global30m';
  const zAt = levelTerrainZAt(lt, ref);
  // (what the backdrop reads of the map: its footprint, its grid's size (the downloads' resolution), the height its
  // z = 0 stands for; the same requests the data step made at Generate for the whole map, so from the cache)
  // Its heights are read only along the map's edge (the backdrop's tiles are eased to the terrain there): the level
  // terrain's own, as stored, read through (no second copy of the level's heights; rows from the north, metres).
  const k = lt.maxHeight / 65536;
  const heightMap = new Proxy({}, { get: (_, p) => { if (typeof p !== 'string') return undefined; const i = Number(p); if (!Number.isInteger(i) || i < 0 || i >= N * N) return undefined; const r = Math.floor(i / N); return lt.base + lt.heights[(N - 1 - r) * N + (i - r * N)] * k; } });
  const frame = { bounds, width: N, height: N, minHeight: ref, heightMap, cacheTag: `level-backdrop:${levelName}:${lt.base}:${lt.maxHeight}` };
  const result = await generateTerrainBackdropDAE(frame, worldSize, {
    elevationSource: source,
    gpxzApiKey: options.backdropGpxzApiKey || '',
    imagery: options.backdropImagery || 'standard',
    stitchLimit: options.backdropStitchLimit || 0,
    onProgress,
    // (the level terrain's border as terrain.ter stores it, for the seam strips)
    seam: { width: N, height: N, squareSize, zAt },
  });
  if (!result?.daeBlob) {
    log(`backdrop: asked for, left out: no surrounding tile could be read (${source === 'global30m' ? 'global 30 m' : source.toUpperCase()} elevation); the level ends at the map's edge`);
    return null;
  }
  const dir = 'map_assets/custom_assets/terrain_backdrop';
  const bytes = async (v) => (v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : typeof v?.arrayBuffer === 'function' ? new Uint8Array(await v.arrayBuffer()) : v);
  const textures = result.textureFiles || [];
  const files = [{ rel: `${dir}/terrain_backdrop.dae`, data: await bytes(result.daeBlob) }];
  for (const tex of textures) files.push({ rel: `${dir}/Textures/${tex.name}.${tex.ext}`, data: await bytes(tex.data) });
  files.push({ rel: `${dir}/main.materials.json`, data: JSON.stringify(buildBackdropMaterialDefs(levelName, textures, result.materialNames || []), null, 2) });
  const objects = [{
    group: 'level_objects',
    o: {
      __parent: 'level_objects', class: 'TSStatic', name: 'terrain_backdrop', persistentId: generatePersistentId(), position: [0, 0, 0],
      shapeName: `/levels/${levelName}/${dir}/terrain_backdrop.dae`,
      // (drivable, as the one-grid export's: services/beamngStageScene.js)
      collisionType: 'Visible Mesh', decalType: 'Visible Mesh', useInstanceRenderData: true,
    },
  }];
  log(`backdrop: one for the whole level, round the merged terrain's border (${N} border samples a side at ${squareSize} m): ${source === 'global30m' ? 'global 30 m' : source.toUpperCase()} elevation, ${textures.length} texture(s), ${(result.materialNames || []).length} tile material(s), ${((files[0].data?.length || 0) / 2 ** 20).toFixed(1)} MB model; ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  // the water out over the backdrop (the lakes, ponds and rivers round the map, from the data step)
  const wanted = options.includeWater !== false;
  if (!wanted || !result.heights?.length || !options.surroundingWater?.length || hasBackgroundMask) {
    log(`backdrop water: none (${!wanted ? 'water is off' : hasBackgroundMask ? 'background areas are drawn' : !options.surroundingWater?.length ? 'the data step brought no water round the map' : 'the backdrop kept no heights'})`);
    return { files, objects, diagnostics: result.diagnostics || null };
  }
  try {
    const backdropAt = backdropHeightSampler(result.heights, { bounds, worldSize, minHeight: ref });
    const inMap = levelTerrainSampler(lt, ref, squareSize);
    // (where the backdrop has no height, the water planner stands the ground at the map's lowest point, as one grid's
    // z = 0 is; this level's z = 0 lies lower, LEVEL_TERRAIN_MARGIN_M under it)
    const noGround = Number.isFinite(mapMinHeight) ? mapMinHeight - ref : 0;
    const groundAt = (x, y) => { const h = Math.abs(x) <= worldSize / 2 && Math.abs(y) <= worldSize / 2 ? inMap(x, y) : backdropAt(x, y); return Number.isFinite(h) ? h : noGround; };
    const seaZ = -ref + (Number(options.seaLevelOffset) || 0);
    const mapLakes = edgeLakes.map((l) => ({ poly: { outer: l.outer }, level: l.level - ref }));
    const around = planBackdropWater({ features: options.surroundingWater, bounds, worldSize, groundAt, mapLakes, seaZ });
    // (the object builders read the map only for a block's depth, which the backdrop's blocks do not use: one depth
    // for all, as one grid; a flat stand-in for the map)
    const flat = { bounds, width: 2, height: 2, heightMap: new Float32Array(4), minHeight: 0, maxHeight: 0 };
    // (the level's own copies of the game's water textures, as the chunks' water objects name them)
    const own = (o, cls) => {
      const s = sampleObject(cls); if (!s) return o;
      const out = { ...o };
      for (const f of ['cubemap', 'depthGradientTex', 'foamTex', 'rippleTex']) if (typeof s[f] === 'string' && typeof o[f] === 'string' && /(^|\/)levels\//.test(s[f])) out[f] = s[f];
      return out;
    };
    const blocks = buildWaterBlockObjects(flat, worldSize / 2, biome, {}, [], { tiles: around.tiles, stats: {} })
      .map((o) => own({ ...o, clarity: 0, depthGradientMax: 2, waterFogDensity: 4, scale: [o.scale[0], o.scale[1], 12] }, 'WaterBlock'));
    const rivers = buildRiverObjects(flat, worldSize / 2, biome, [], {}, [], { rivers: around.rivers, stats: {} })
      .map((o) => own({ ...o, name: `backdrop_${o.name}` }, 'River'));
    for (const o of [...blocks, ...rivers]) objects.push({ group: 'Water', o });
    const matched = mapLakes.length;
    log(`backdrop water: ${blocks.length} lake WaterBlock(s) (${around.stats.lakes} lake(s); ${around.stats.smallLeftOut} small pond(s) left out), ${rivers.length} river(s) (${around.stats.streamsLeftOut} stream(s) that never reach the map left out); ${matched} of the map's own lake(s) reach its edge and give their level to the same lake outside`);
  } catch (err) {
    log(`backdrop water: skipped (${err?.message || err})`);
  }
  return { files, objects, diagnostics: result.diagnostics || null };
}
