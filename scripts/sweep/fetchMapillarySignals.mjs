// Traffic lights seen in Mapillary's street photos for a test area (services/signalDetections.js), cached beside the
// area's data as mapillary_signals.json; exportArea.mjs attaches them as terrainData.signalDetections.
//   MAPILLARY_ACCESS_TOKEN=... node scripts/sweep/fetchMapillarySignals.mjs <area>
// (or the token read from ~/.config/mapng/mapng.env, never printed). One request at a time, a pause between.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AREAS_DIR } from './env.mjs';
import { fetchSignalDetections } from '../../services/signalDetections.js';

const area = process.argv[2];
if (!area) { console.error('usage: fetchMapillarySignals.mjs <area>'); process.exit(2); }
const dir = path.join(AREAS_DIR, area);
const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
let token = process.env.MAPILLARY_ACCESS_TOKEN;
if (!token) {
  try { token = (fs.readFileSync(path.join(os.homedir(), '.config/mapng/mapng.env'), 'utf8').match(/^MAPILLARY_ACCESS_TOKEN=(.*)$/m) || [])[1]?.trim(); } catch { /* none */ }
}
if (!token) { console.error('no Mapillary token'); process.exit(2); }
let requests = 0;
const fetchFn = async (url, tok) => {
  requests++;
  const res = await fetch(url, { headers: { Authorization: `OAuth ${tok}` } });
  if (!res.ok) throw new Error(`Mapillary ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
};
const detections = await fetchSignalDetections(meta.bounds, { token, fetchFn });
const out = path.join(dir, 'mapillary_signals.json');
fs.writeFileSync(out, JSON.stringify(detections));
const by = detections.reduce((m, d) => { m[d.kind] = (m[d.kind] || 0) + 1; return m; }, {});
console.log(`${area}: ${detections.length} traffic lights seen (${Object.entries(by).map(([k, n]) => `${n} ${k}`).join(', ')}) in ${requests} requests -> ${out}`);
