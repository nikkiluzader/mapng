// Bundled assets of every level: the MapNG flag and the reflection cubemap with its materials.
// Moved out of exportBeamNGLevel.js unchanged.
import JSZip from 'jszip';
import { generatePersistentId } from './beamngExportBase.js';

/**
 * Load bundled MapNG flag assets from the static zip served at runtime.
 *
 * Returns an array of { path, data } entries ready to write into JSZip.
 */
export async function loadMapngFlagAsset() {
  const response = await fetch('/mapng_flag_static.zip');
  if (!response.ok) throw new Error(`Failed to load mapng flag asset: ${response.status}`);
  const archive = await JSZip.loadAsync(await response.arrayBuffer());
  const files = [];
  for (const entry of Object.values(archive.files)) {
    if (entry.dir) continue;
    files.push({
      path: entry.name,
      data: await entry.async('uint8array'),
    });
  }
  return files;
}

/**
 * Load the bundled universal reflection cubemap faces (6 HDR DDS files).
 * Returns [{ path: 'cubemap/skyboxN.hdr.dds', data: Uint8Array }, ...].
 *
 * Faces are served as individual static files rather than one archive because
 * Cloudflare Workers caps a single static asset at 25 MiB; a combined zip
 * (~33 MiB) exceeds that and fails to deploy.
 */
export async function loadMapngCubemapAsset() {
  const files = [];
  for (let i = 0; i < 6; i++) {
    const name = `skybox${i}.hdr.dds`;
    const response = await fetch(`/cubemap/${name}`);
    if (!response.ok) throw new Error(`Failed to load cubemap face ${name}: ${response.status}`);
    files.push({
      path: `cubemap/${name}`,
      data: new Uint8Array(await response.arrayBuffer()),
    });
  }
  return files;
}

/**
 * Build the CubemapData + Material defs for the bundled universal cubemap,
 * with cubeFace paths scoped to the export level. Fresh persistentIds avoid
 * collisions with other datablocks (see Datablocks.md).
 *
 * @param {string} levelName sanitized export level id
 */
export function buildCubemapMaterialDefs(levelName) {
  const facePath = (i) =>
    `/levels/${levelName}/art/cubemaps/Universal_cubemap_reflection/cubemap/skybox${i}.hdr.dds`;
  return {
    cubemap_Universal_cubemap_reflection: {
      name: 'cubemap_Universal_cubemap_reflection',
      class: 'CubemapData',
      persistentId: generatePersistentId(),
      cubeFace: [facePath(0), facePath(1), facePath(2), facePath(3), facePath(4), facePath(5)],
    },
    Universal_cubemap_reflection: {
      name: 'Universal_cubemap_reflection',
      mapTo: 'unmapped_mat',
      class: 'Material',
      persistentId: generatePersistentId(),
      Stages: [{}, {}, {}, {}],
      cubemap: 'cubemap_Universal_cubemap_reflection',
      materialTag0: 'beamng',
      materialTag1: 'Natural',
      materialTag2: 'BNG_sky',
    },
  };
}
