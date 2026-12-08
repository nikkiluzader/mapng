// Where the car starts: the spawn point on a road near the middle of the level, and its rotation.
// Moved out of exportBeamNGLevel.js unchanged.
import { NON_DRIVEABLE_HIGHWAYS } from './roadWidth.js';
import { fastHypot } from './fastMath.js';
import { geoToWorld, roundTo } from './beamngExportBase.js';

/**
 * Compute a 9-element flat rotation matrix (row-major) for a spawn sphere
 * facing along the direction from ptA toward ptB in BeamNG world space.
 *
 * World space: X = east, Y = north. The rotation is around the Z axis.
 * Returns identity matrix if the two points are coincident.
 */
function computeSpawnRotationMatrix(ptA, ptB) {
  const dx = ptB.lng - ptA.lng; // east component
  const dy = ptB.lat - ptA.lat; // north component
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len < 1e-10) return [1, 0, 0, 0, 1, 0, 0, 0, 1];

  // (a vehicle spawned at a sphere faces the sphere's -Y, its JBeam forward:
  // the sphere's +Y points back down the road, so the car faces ptA -> ptB;
  // measured in game 2026-11-09, the old +Y-forward matrix spawned it facing
  // backwards in its lane)
  const nx = -dx / len;
  const ny = -dy / len;

  // Rotation matrix rows: right (ny, -nx, 0), +Y (nx, ny, 0), up (0, 0, 1).
  return [
    Math.round(ny * 1e6) / 1e6, Math.round(-nx * 1e6) / 1e6, 0,
    Math.round(nx * 1e6) / 1e6, Math.round(ny * 1e6) / 1e6,  0,
    0, 0, 1,
  ];
}

/**
 * Find the best spawn position: midpoint of the road nearest the terrain center,
 * falling back to terrain center if no usable roads exist.
 *
 * Returns { position: [x, y, z], rotationMatrix: [9 elements] }.
 */
export function findSpawnPosition(terrainData, center, squareSize) {
  const EXCLUDE = ['footway', 'path', 'pedestrian', 'steps', 'cycleway', 'bridleway', 'corridor'];

  let spawnLat = center.lat;
  let spawnLng = center.lng;
  let rotationMatrix = [1, 0, 0, 0, 1, 0, 0, 0, 1]; // identity — facing north

  if (terrainData.osmFeatures?.length) {
    let bestDist = Infinity;
    for (const feature of terrainData.osmFeatures) {
      if (feature.type !== 'road' || !feature.geometry?.length) continue;
      const highway = feature.tags?.highway;
      if (highway && EXCLUDE.includes(highway)) continue;

      const midIdx = Math.floor(feature.geometry.length / 2);
      const mid = feature.geometry[midIdx];
      const dist = fastHypot(mid.lat - center.lat, mid.lng - center.lng);
      if (dist < bestDist) {
        bestDist = dist;
        spawnLat = mid.lat;
        spawnLng = mid.lng;
        // Compute road tangent direction from adjacent geometry points.
        const prevIdx = Math.max(0, midIdx - 1);
        const nextIdx = Math.min(feature.geometry.length - 1, midIdx + 1);
        rotationMatrix = computeSpawnRotationMatrix(
          feature.geometry[prevIdx],
          feature.geometry[nextIdx],
        );
      }
    }
  }

  return {
    position: geoToWorld(spawnLat, spawnLng, terrainData, squareSize, 3),
    rotationMatrix,
  };
}

const SPAWN_END_CLEAR_M = 20;    // this far from a carriageway's ends (junctions, bridge and tunnel ends)

const SPAWN_MAX_GRADE = 0.08;    // along the road over ±SPAWN_GRADE_M

const SPAWN_GRADE_M = 10;

const SPAWN_ON_GROUND_M = 1;     // the road this close to the terrain: not on a deck or a walled ramp

const SPAWN_CLASS_PENALTY_M = { service: 150, track: 400, unclassified: 50, living_street: 50 };

/**
 * The spawn on a drawn ground carriageway near the map's centre: a node
 * clear of its ends, on a gentle grade, on the terrain and with nothing over
 * it, facing along the road. Null without one (findSpawnPosition stands).
 */
export function findRoadSpawn(carriageways, groundAt, covered = () => false, { leftHandTraffic = false, centre = null } = {}) {
  // (centre: [x, y], the middle the spawn is wanted near; a chunk of a chunked level gives the level's, which is not
  // its own grid's. The result's score says how good the spawn is: metres from that middle plus the road class's
  // penalty, for the level to choose among its chunks' offers)
  const cx = Number(centre?.[0]) || 0; const cy = Number(centre?.[1]) || 0;
  let best = null;
  for (const cw of carriageways) {
    const n = cw.nodes;
    if (!Array.isArray(n) || n.length < 3 || NON_DRIVEABLE_HIGHWAYS.has(cw.highway)) continue;
    const s = [0];
    for (let i = 1; i < n.length; i++) s.push(s[i - 1] + fastHypot(n[i][0] - n[i - 1][0], n[i][1] - n[i - 1][1]));
    const total = s[s.length - 1];
    const penalty = SPAWN_CLASS_PENALTY_M[cw.highway] ?? 0;
    for (let i = 1; i + 1 < n.length; i++) {
      if (s[i] < SPAWN_END_CLEAR_M || total - s[i] < SPAWN_END_CLEAR_M) continue;
      const [x, y, z] = n[i];
      const score = fastHypot(x - cx, y - cy) + penalty;
      if (best && score >= best.score) continue;
      let a = i; while (a > 0 && s[i] - s[a] < SPAWN_GRADE_M) a--;
      let b = i; while (b + 1 < n.length && s[b] - s[i] < SPAWN_GRADE_M) b++;
      if (Math.abs(n[b][2] - n[a][2]) > SPAWN_MAX_GRADE * (s[b] - s[a])) continue;
      if (Math.abs(z - groundAt(x, y)) > SPAWN_ON_GROUND_M || covered(x, y, z, z + 3)) continue;
      const dx = n[b][0] - n[a][0]; const dy = n[b][1] - n[a][1]; const L = fastHypot(dx, dy) || 1;
      const fx = dx / L; const fy = dy / L;
      // in the lane traffic keeps to on a two-way road, not on the centre line
      const lane = cw.oneWay ? 0 : (cw.half / 2) * (leftHandTraffic ? -1 : 1);
      best = {
        score,
        position: [roundTo(x + fy * lane, 2), roundTo(y - fx * lane, 2), roundTo(z + 0.5, 2)],
        // rows: right, +Y, up; the car faces the sphere's -Y, so +Y points
        // back (f): with +Y along f it sat in its lane facing against traffic
        rotationMatrix: [roundTo(-fy, 6), roundTo(fx, 6), 0, roundTo(-fx, 6), roundTo(-fy, 6), 0, 0, 0, 1],
      };
    }
  }
  return best && { position: best.position, rotationMatrix: best.rotationMatrix, score: best.score };
}
