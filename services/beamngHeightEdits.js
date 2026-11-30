// The export's working copy of the heightmap and its editor (cells changed by the terrain steps).
// Moved out of exportBeamNGLevel.js unchanged.

// Bridge grading edits the export's own copy of the heightmap (the app's
// terrain is shared): one copy per export, made at the first changed pixel. A
// 16384² grid is 1 GiB, and a copy per pass plus a full-grid weight buffer ran
// the tab out of memory. `ground` is a pixel's height before this pass.
const exportHeightMaps = new WeakSet();

// keepGround: remember each pixel's height before this editor's first
// change (ground(idx)); the others write straight through (a Map of every
// pixel the terrain composer touches took 4 s of a dense 8 km export).
export function heightMapEditor(terrainData, { keepGround = false } = {}) {
  const before = keepGround ? new Map() : null;
  return {
    at: (idx) => terrainData.heightMap[idx],
    ground: (idx) => {
      if (!before) throw new Error('heightMapEditor: ground() needs { keepGround: true }');
      return before.has(idx) ? before.get(idx) : terrainData.heightMap[idx];
    },
    set(idx, value) {
      if (!exportHeightMaps.has(terrainData.heightMap)) {
        terrainData.heightMap = terrainData.heightMap.slice();
        exportHeightMaps.add(terrainData.heightMap);
      }
      if (before && !before.has(idx)) before.set(idx, terrainData.heightMap[idx]);
      terrainData.heightMap[idx] = value;
    },
  };
}
