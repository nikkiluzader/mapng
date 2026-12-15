// MapNG's own street map: the Protomaps basemap (OpenStreetMap data, ODbL; https://protomaps.com), one world
// archive in MapNG's storage, read by byte range through /api/osm-tiles/ and drawn in the browser
// (protomaps-leaflet). No outside map server is asked for anything, so nobody's usage limits apply.
//
// The layer is offered only where the archive answers (a site or a build without it shows the other maps).
export const OWN_MAP_ARCHIVE = 'basemap/20261115.pmtiles';
export const OWN_MAP_URL = `/api/osm-tiles/${OWN_MAP_ARCHIVE}`;
export const OWN_MAP_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, <a href="https://protomaps.com">Protomaps</a>';
export const OWN_MAP_MAX_DATA_ZOOM = 15;

/** Whether the archive is there: its first bytes are a PMTiles header ("PMTiles", version 3). */
export async function ownMapAvailable(fetchImpl = fetch, url = OWN_MAP_URL) {
  try {
    const r = await fetchImpl(url, { headers: { Range: 'bytes=0-15' } });
    if (!r.ok) return false;
    const b = new Uint8Array(await r.arrayBuffer());
    return b.length >= 8 && String.fromCharCode(...b.slice(0, 7)) === 'PMTiles' && b[7] === 3;
  } catch { return false; }
}

// The styles the basemap comes in (@protomaps/basemaps' named flavours), all offered as a choice beside the
// layer. Until one is chosen the map follows the app: 'dark' in dark mode, 'light' otherwise.
export const OWN_MAP_STYLES = ['light', 'dark', 'white', 'grayscale', 'black'];
/** The style to draw: the chosen one when it is a known style, else by the app's dark mode. */
export const ownMapStyle = (chosen, darkMode) => (OWN_MAP_STYLES.includes(chosen) ? chosen : darkMode ? 'dark' : 'light');

// How many tiles' labels the renderer keeps placed at one zoom. protomaps-leaflet keeps 16 and, past that, drops
// the labels of the tile farthest from the one just laid out. A window showing more than 16 tiles (anything much
// over 1000 x 1000 px) then never settles where labels cross tile edges: laying out one tile drops another that
// is still on screen, a label over an edge has that one drawn again, it is laid out again and drops a third, and
// so on without end, all on the page's main thread. On a 3440 px wide window over Poland the app stopped answering
// for minutes (mcct, Discord 2026-12-15). Kept here: every tile the screen can show, with a ring round it, twice.
export const LABEL_TILES_MIN = 64;
export function labelledTilesFor(width, height) {
  const w = Number(width) > 0 ? Number(width) : 1920; const h = Number(height) > 0 ? Number(height) : 1080;
  return Math.max(LABEL_TILES_MIN, 2 * (Math.ceil(w / 256) + 2) * (Math.ceil(h / 256) + 2));
}
// (the larger of the screen and the window: a page zoomed out in the browser is wider, in its own pixels, than the screen)
const viewSize = () => {
  const g = typeof window !== 'undefined' ? window : {};
  return [Math.max(g.screen?.width || 0, g.innerWidth || 0), Math.max(g.screen?.height || 0, g.innerHeight || 0)];
};
/** Give a protomaps-leaflet layer room for the labels of `cap` tiles (now, and each time it starts its labels afresh). */
export function roomForLabels(layer, Labelers, cap) {
  const fresh = () => { layer.labelers = new Labelers(layer.scratch, layer.labelRules, cap, layer.onTilesInvalidated); };
  layer.clearLayout = fresh;
  fresh();
  return layer;
}

let ownArchive = null;
/** The Leaflet layer (the renderer is loaded when first needed: it is not in the page's first script). */
export async function createOwnMapLayer(options = {}) {
  const [{ leafletLayer, Labelers }, { PMTiles }, { cachedTileSource }] = await Promise.all([import('protomaps-leaflet'), import('pmtiles'), import('./tileByteCache.js')]);
  // (one archive reader for every style of the map, its pieces kept by the browser: services/tileByteCache.js)
  ownArchive ||= new PMTiles(cachedTileSource(OWN_MAP_URL));
  const layer = leafletLayer({ url: ownArchive, flavor: OWN_MAP_STYLES.includes(options.style) ? options.style : options.dark ? 'dark' : 'light', lang: options.lang || 'en', maxDataZoom: OWN_MAP_MAX_DATA_ZOOM, attribution: OWN_MAP_ATTRIBUTION, ...options.leaflet });
  const cap = labelledTilesFor(...viewSize());
  console.log(`[map] Street map: labels kept for ${cap} tiles per zoom (the renderer's own 16 never settles on a large window).`);
  return roomForLabels(layer, Labelers, cap);
}
