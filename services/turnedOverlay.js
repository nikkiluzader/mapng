// A turned level's picture on the 2D map (components/map/Preview2D.vue): where its middle is on screen and how many
// pixels wide and high it is drawn, before it is turned by its angle.
//
// The size comes from the map's own projection, unrounded, over a long baseline. Leaflet's latLngToLayerPoint rounds
// to whole pixels: a metre measured with it is 1 px at 0.59 px per metre and 2 px at 2.38, so the picture came out
// the wrong size at every zoom between whole steps and when zoomed far out (a user's report, 2026-11-30).
const BASELINE_M = 1000;

/**
 * frame: { lat, lng, wM, hM } (the level's middle and its size in metres); metresPerDegreeLng: at that latitude;
 * project(lat, lng): the map's pixel coordinates at the current zoom, unrounded ({ x, y }); origin: the map's pixel
 * origin ({ x, y }). Returns { c: { x, y } (the middle, in layer pixels), w, h, ppm }.
 */
export function turnedOverlayLayout(frame, metresPerDegreeLng, project, origin) {
  const p0 = project(frame.lat, frame.lng);
  const p1 = project(frame.lat, frame.lng + BASELINE_M / metresPerDegreeLng);
  const ppm = Math.abs(p1.x - p0.x) / BASELINE_M;
  return { c: { x: p0.x - origin.x, y: p0.y - origin.y }, w: frame.wM * ppm, h: frame.hM * ppm, ppm };
}
