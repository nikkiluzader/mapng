// A turned level's picture on the 2D map keeps its true size at every zoom (services/turnedOverlay.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { turnedOverlayLayout } from '../services/turnedOverlay.js';

// Leaflet's map.project for Web Mercator at a zoom (unrounded), and the metres in a degree of longitude at a latitude
const project = (zoom) => (lat, lng) => { const s = 256 * 2 ** zoom; const y = Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)); return { x: s * (lng / 360 + 0.5), y: s * (0.5 - y / (2 * Math.PI)) }; };
const lngMetres = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);
const frame = { lat: 54.9235, lng: 23.9762, wM: 512, hM: 512 };

test('the picture is as wide as the level at whole zooms, between them and zoomed far out', () => {
  const widths = [];
  for (const zoom of [17.4, 16.4, 16.15, 15.4, 14.65, 13, 11.25]) {
    const p = project(zoom);
    const t = turnedOverlayLayout(frame, lngMetres(frame.lat), p, { x: 0, y: 0 });
    // (the true width: the level's west and east edges projected)
    const half = frame.wM / 2 / lngMetres(frame.lat);
    const truth = p(frame.lat, frame.lng + half).x - p(frame.lat, frame.lng - half).x;
    assert.ok(Math.abs(t.w - truth) < 0.01 * truth + 0.01, `zoom ${zoom}: ${t.w.toFixed(2)} px against ${truth.toFixed(2)}`);
    assert.equal(t.h, t.w);
    widths.push(t.w);
  }
  // (a metre measured in whole pixels gave 512 px at 0.59 px per metre: the size must follow the zoom)
  for (let i = 1; i < widths.length; i++) assert.ok(widths[i] < widths[i - 1]);
  const a = turnedOverlayLayout(frame, lngMetres(frame.lat), project(15), { x: 0, y: 0 });
  const b = turnedOverlayLayout(frame, lngMetres(frame.lat), project(14.25), { x: 0, y: 0 });
  assert.ok(Math.abs(b.w / a.w - 2 ** -0.75) < 1e-6);
});

test('the middle is the centre projected, less the map\'s pixel origin', () => {
  const p = project(15.3); const o = { x: 4000000.25, y: 2500000.5 };
  const t = turnedOverlayLayout(frame, lngMetres(frame.lat), p, o);
  const c = p(frame.lat, frame.lng);
  assert.ok(Math.abs(t.c.x - (c.x - o.x)) < 1e-6 && Math.abs(t.c.y - (c.y - o.y)) < 1e-6);
});
