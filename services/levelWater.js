// Water planned once for a level exported in chunks (refs/output/chunked-pipeline-plan.md "Phase 2").
// Which outlines are standing water, each one's level and its bed, and every river's surface are read from the
// ground round the whole water body: the median ground inside a lake, the hillside at its shore, the distance to its
// farthest shore; a river's running median along its whole length, never rising downstream. A chunk sees only its
// window of that ground, so each chunk decided differently: Chicago 4096 in four chunks had Lake Michigan 50.6 m and
// 34.8 m deep where one grid made it 2.4 m, "The Seam" stood at three levels (15.7 / 12.1 / 14.8 m), and the Chicago
// River's surface stepped at the windows' edges. Here the whole map decides (planLakes, carveLakeBeds, planRivers, as
// the one-grid export runs them), and each chunk takes its part: the level of every lake it touches, the bed's
// heights on its window, and the planned surface at its river nodes.
//
// Memory: the beds' edits (services/pixelEdits.js), as the one-grid export's lake step holds them, and the river
// nodes, kept until the last chunk is exported.
import { carveLakeBeds, planLakes, planRivers, waterOutlineKey, SURFACE_ABOVE_M, RIVER_KINDS } from './beamngWater.js';
import { geoToWorldPoint } from './terrainLookup.js';
import { getTerrainHeightAtWorldXY } from './beamngExportBase.js';

// (a chunk's river node takes the planned surface of the nearest planned node of its kind this close: the same line,
// resampled from where the chunk's copy of the river starts, lands within a node spacing)
const RIVER_MATCH_SPACINGS = 1.5;
const RIVER_CELL_M = 64;

/**
 * td: the finished square map (Generate's terrainData); squareSize: metres a pixel. Returns null when the map holds
 * no water to plan, else { lakes, rivers, report, levelOfFeature(f), bedsIn(win), riversIn(win, chunkMin) }. Levels
 * and surfaces are absolute (metres, as the heightmap holds them) until a chunk asks for its own.
 */
export function planLevelWater(td, { squareSize, seaLevelOffset = 0, shallow = false, log = () => {} } = {}) {
  const W = Number(td.width); const minHeight = Number(td.minHeight) || 0;
  const features = td.osmFeatures || [];
  const toWorld = (lat, lng) => geoToWorldPoint(lat, lng, td, squareSize, 0);
  const heightAt = (x, y) => getTerrainHeightAtWorldXY(x, y, td, squareSize);
  const t0 = Date.now();
  const plan = planLakes({ features, toWorld, heightAt, seaZ: -minHeight + (Number(seaLevelOffset) || 0) });
  // (rivers with no roads: a chunk cuts its own pieces at the roads it builds; only the surface is taken from here)
  const riverPlan = planRivers({ features, toWorld, heightAt, roads: [] });
  if (!plan.lakes.length && !riverPlan.rivers.length) { log('level water: no standing water or rivers on the map; chunks plan none'); return null; }
  const beds = plan.lakes.length ? carveLakeBeds(plan.lakes, {
    heightMap: td.heightMap, width: W, height: W, worldSize: W * squareSize, minHeight,
  }, {
    // (roads and paving are each chunk's to keep: it leaves the bed out under them, as the one-grid export does)
    dams: features
      .filter((f) => (f.tags?.waterway === 'dam' || f.tags?.man_made === 'dam') && f.geometry?.length > 1)
      .map((f) => ({ line: f.geometry.map((p) => toWorld(p.lat, p.lng)), height: f.tags.height ?? null })),
    shallow,
  }) : { pixels: 0, lakes: [], get: () => undefined };
  // (a lake's level by its outline's own key, services/beamngWater.js waterOutlineKey; outlines joined to one body
  // share the lowest)
  const levels = new Map();
  let unkeyed = 0;
  for (const lk of plan.lakes) {
    if (lk.key == null) { unkeyed++; continue; }
    levels.set(lk.key, lk.level + minHeight);
  }
  // (river nodes by cell: [x, y, absolute surface, kind], whole-map world metres)
  const riverCells = new Map(); let riverNodes = 0;
  for (const r of riverPlan.rivers) {
    for (const n of r.nodes) {
      const k = `${Math.floor(n[0] / RIVER_CELL_M)},${Math.floor(n[1] / RIVER_CELL_M)}`;
      if (!riverCells.has(k)) riverCells.set(k, []);
      riverCells.get(k).push([n[0], n[1], n[2] - SURFACE_ABOVE_M + minHeight, r.kind]);
      riverNodes++;
    }
  }
  const report = (beds.lakes || []).slice().sort((p, q) => q.depth - p.depth);
  log(`level water: ${plan.lakes.length} standing water outline(s) and ${riverPlan.rivers.length} river piece(s) (${riverNodes} node(s)) planned on the whole map in ${((Date.now() - t0) / 1000).toFixed(1)} s, `
    + `${beds.pixels} bed pixel(s)${unkeyed ? `; ${unkeyed} outline(s) without an OSM id left to the chunks` : ''}`);
  for (const lk of report.slice(0, 12)) {
    log(`  ${lk.name || 'lake'}: level ${(lk.level + minHeight).toFixed(2)} m, bed ${lk.depth.toFixed(1)} m deep (${lk.source}${lk.slope != null ? `, shore slope ${lk.slope.toFixed(3)}` : ''}, farthest from a shore ${Math.round(lk.reach)} m; ${lk.islets || 0} low islet(s) with water all round taken for water (pontoons, boats), ${lk.strays || 0} stray pixel(s) and thin tongue(s) over the water cut with the bed)`);
  }
  return {
    lakes: plan.lakes.length, rivers: riverPlan.rivers.length, report, bedPixels: beds.pixels, minHeight,
    // (the levels as [id, level] pairs: what a chunk store keeps of the plan, services/chunkWork.js)
    levelEntries: () => [...levels],
    /**
     * The lakes that reach the map's edge, as [{ outer, level }] (outline in whole-map world metres, level absolute):
     * the level's backdrop gives the same lake outside the map their level (services/levelBackdrop.js). Kept with the
     * plan in a chunk store.
     */
    edgeLakes: () => {
      const half = (W * squareSize) / 2 - 5;
      return plan.lakes.filter((lk) => { const [x0, y0, x1, y1] = lk.poly.box; return x0 < -half || y0 < -half || x1 > half || y1 > half; })
        .map((lk) => ({ outer: lk.poly.outer.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]), level: lk.level + minHeight }));
    },
    /**
     * A feature's planned level (absolute metres); null: judged here and no standing water; undefined: an outline
     * with no id, left to the chunk.
     */
    levelOfFeature: (f) => { const k = waterOutlineKey(f); return k == null ? undefined : levels.has(k) ? levels.get(k) : null; },
    /**
     * The bed on a chunk's window: { apply(set, keep) } with set(chunkIdx, raw) (returning false where it left the
     * pixel) and keep(chunkIdx) the chunk's ground left as it is. Absolute heights. Returns the pixels set.
     */
    bedsIn(win) {
      const { x0, y0, size } = win;
      return {
        apply(set, keep = () => false) {
          let n = 0;
          for (let r = 0; r < size; r++) {
            const gy = y0 + r; if (gy < 0 || gy >= W) continue;
            const g0 = gy * W; const c0 = r * size;
            for (let c = 0; c < size; c++) {
              const gx = x0 + c; if (gx < 0 || gx >= W) continue;
              const v = beds.get(g0 + gx);
              if (v === undefined || keep(c0 + c)) continue;
              if (set(c0 + c, v) !== false) n++;
            }
          }
          return n;
        },
      };
    },
    /**
     * A chunk's river surfaces: surfaceOf(x, y, kind) in its own world metres and z (over chunkMin), or NaN where no
     * planned node of that kind is near.
     */
    riversIn(win, chunkMin) {
      // (the chunk's world is centred on its window; the map's on the map)
      const ox = (win.x0 + win.size / 2 - W / 2) * squareSize; const oy = (W / 2 - (win.y0 + win.size / 2)) * squareSize;
      return (x, y, kind) => {
        const X = x + ox; const Y = y + oy;
        const reach = (RIVER_KINDS[kind]?.spacing || 10) * RIVER_MATCH_SPACINGS;
        let best = Infinity; let z = NaN;
        const cx = Math.floor(X / RIVER_CELL_M); const cy = Math.floor(Y / RIVER_CELL_M);
        for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) {
          for (const n of riverCells.get(`${gx},${gy}`) || []) {
            if (n[3] !== kind) continue;
            const d = (n[0] - X) ** 2 + (n[1] - Y) ** 2;
            if (d < best) { best = d; z = n[2]; }
          }
        }
        return best <= reach * reach ? z - chunkMin : NaN;
      };
    },
  };
}
