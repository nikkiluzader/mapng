// Asset files made from a generated map as Blobs, without starting a download (the export panel's one file per tile:
// components/panels/ExportPanel.vue).
import { exportTer } from './exportTer.js';
import { encode } from 'fast-png';

/**
 * Generate a 16-bit PNG heightmap as a Blob.
 */
export function generateHeightmapBlob(terrainData, normalization = null) {
  const { width, height, heightMap } = terrainData;
  const minHeight = Number.isFinite(normalization?.minHeight)
    ? normalization.minHeight
    : terrainData.minHeight;
  const maxHeight = Number.isFinite(normalization?.maxHeight)
    ? normalization.maxHeight
    : terrainData.maxHeight;
  const data = new Uint16Array(width * height);
  const range = maxHeight - minHeight;

  for (let i = 0; i < heightMap.length; i++) {
    const h = heightMap[i];
    if (!Number.isFinite(h)) {
      data[i] = 0;
      continue;
    }
    let val = range > 0 ? Math.floor(((h - minHeight) / range) * 65535) : 0;
    data[i] = Math.max(0, Math.min(65535, val));
  }

  const pngData = encode({ width, height, data, depth: 16, channels: 1 });
  return new Blob([new Uint8Array(pngData)], { type: 'image/png' });
}

/** The terrain as a BeamNG .ter file. */
export async function generateTerBlob(terrainData) {
  const { blob } = await exportTer(terrainData);
  return blob;
}

/**
 * A picture's kind from its first bytes: { ext, mime } for a PNG, JPEG or WebP, or null. (The satellite picture is
 * kept as a JPEG; a tile cut from it is a PNG: a file is named for what it is, not for what its button says.)
 */
export function pictureKind(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { ext: 'png', mime: 'image/png' };
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return { ext: 'webp', mime: 'image/webp' };
  return null;
}

/** A picture file's name with the ending its bytes call for ("texture_1.png" holding a JPEG: "texture_1.jpg"). */
export function pictureFileName(filename, bytes) {
  const kind = pictureKind(bytes); const name = String(filename);
  if (!kind) return name;
  const m = /\.(png|jpe?g|webp)$/i.exec(name);
  if (!m) return `${name}.${kind.ext}`;
  const same = kind.ext === 'jpg' ? /^jpe?g$/i.test(m[1]) : m[1].toLowerCase() === kind.ext;
  return same ? name : `${name.slice(0, m.index)}.${kind.ext}`;
}
