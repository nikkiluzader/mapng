import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMapillarySignals, projectDetections, planMastFromDetections } from '../services/signalDetections.js';

// Traffic lights seen in street photos (Mapillary map features) placing a junction's masts (Cordova and King Street,
// St. Augustine, the user, Discord 2026-12-03).

test('Mapillary features: traffic lights kept, vehicle or pedestrian, the way they face, the year last seen', () => {
  const d = parseMapillarySignals([
    { object_value: 'object--traffic-light--general-upright', geometry: { coordinates: [-81.31, 29.89] }, aligned_direction: 370, last_seen_at: 1735689600000 },
    { object_value: 'object--traffic-light--pedestrians-front', geometry: { coordinates: [-81.32, 29.88] }, last_seen_at: '2018-05-01T00:00:00Z' },
    { object_value: 'object--street-light', geometry: { coordinates: [-81.3, 29.8] } },
  ]);
  assert.equal(d.length, 2);
  assert.deepEqual([d[0].kind, d[0].dir, d[0].seen], ['vehicle', 10, 2025]);
  assert.deepEqual([d[1].kind, d[1].dir, d[1].seen], ['pedestrian', null, 2018]);
});

const projector = { project: ({ lat, lng }) => [lng, lat] };   // (metres as given)
const det = (x, y, kind, dir, seen = 2025) => ({ lat: y, lng: x, kind, dir, seen });
// a northbound approach: its stop point 10 m south of the junction centre, lanes 3.5 m either side
const northbound = { x: 0, y: -10, d: [0, 1], halfWidth: 3.5 };

test('heads facing an approach set its mast past the junction; a pole seen on the left kerb puts it there', () => {
  const detections = projectDetections([
    det(-1, 12, 'vehicle', 180), det(1, 13, 'vehicle', 182), det(0, 12.5, 'vehicle', 178),   // facing the northbound drivers
    det(-5.5, 12, 'pedestrian', 90), det(-5, 13, 'pedestrian', 0),                            // a pole at the left (west) kerb
    det(0, -14, 'vehicle', 0),                                                                 // facing southbound: not this approach's
  ], projector);
  const plan = planMastFromDetections(northbound, [0, 0], detections);
  assert.equal(plan.side, 'left');
  assert.ok(Math.abs(plan.along - 22.5) < 0.6, `heads ${plan.along} m past the stop point`);
  assert.ok(plan.heads >= 3);
});

test('no evidence of a pole: the right kerb, as the far-side rule; nothing facing the approach: no plan', () => {
  const heads = projectDetections([det(0, 12, 'vehicle', 180), det(1, 12, 'vehicle', 181)], projector);
  assert.equal(planMastFromDetections(northbound, [0, 0], heads).side, 'right');
  assert.equal(planMastFromDetections(northbound, [0, 0], projectDetections([det(0, 12, 'vehicle', 90)], projector)), null);
  assert.equal(planMastFromDetections(northbound, [0, 0], []), null);
});

test('old detections count a third: a few from years before the newest do not make a plan alone', () => {
  const d = projectDetections([det(0, 12, 'vehicle', 180, 2014), det(0, 13, 'vehicle', 180, 2014), det(30, 0, 'vehicle', 270, 2025)], projector);
  assert.equal(planMastFromDetections(northbound, [0, 0], d), null);
});
