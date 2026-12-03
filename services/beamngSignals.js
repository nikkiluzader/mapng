import { frameUV, frameLatLngAt, levelXY, levelLatLng } from './mapFrame.js';
import { placementShift, placementShiftAt } from './lanePlacement.js';
import {
  findSignalApproaches,
  makeProjector,
  roadHalfWidth,
  splitApproachesByAxis,
} from './signalApproaches.js';
import { SIGNAL_MAST, SIGNAL_POLE } from './beamngPropLibrary.js';
import { part } from './tagModels.js';
import { fastHypot } from './fastMath.js';

const ROAD_SKIP = new Set([
  'footway', 'path', 'pedestrian', 'steps', 'cycleway',
  'bridleway', 'corridor', 'proposed', 'construction',
]);

const HIGH_PRIORITY_HIGHWAYS = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link']);
const MEDIUM_PRIORITY_HIGHWAYS = new Set(['secondary', 'secondary_link', 'tertiary', 'tertiary_link']);

function shouldUseRoadForSignals(feature) {
  if (feature?.type !== 'road' || !Array.isArray(feature.geometry) || feature.geometry.length < 2) {
    return false;
  }
  const tags = feature.tags || {};
  const highway = String(tags.highway ?? '').trim().toLowerCase();
  if (!highway || ROAD_SKIP.has(highway)) return false;
  if (String(tags.area ?? '').trim().toLowerCase() === 'yes') return false;
  return true;
}

function normalizeSignalKind(tags = {}) {
  const highway = String(tags.highway ?? '').trim().toLowerCase();
  if (highway === 'traffic_signals') return 'traffic_light';
  if (highway === 'stop') return 'stop';
  if (highway === 'give_way') return 'yield';

  const trafficSign = String(tags.traffic_sign ?? tags['traffic_sign:forward'] ?? tags['traffic_sign:backward'] ?? '')
    .trim()
    .toLowerCase();
  if (!trafficSign) return null;

  if (trafficSign.includes('stop')) return 'stop';
  if (trafficSign.includes('give_way') || trafficSign.includes('yield')) return 'yield';
  if (trafficSign.includes('traffic_signals')) return 'traffic_light';

  return null;
}

function collectSignalCandidates(osmFeatures = []) {
  const out = [];
  for (const feature of osmFeatures) {
    if (!Array.isArray(feature?.geometry) || feature.geometry.length !== 1) continue;
    const kind = normalizeSignalKind(feature.tags || {});
    if (!kind) continue;
    out.push({
      id: feature.id,
      kind,
      point: feature.geometry[0],
      tags: feature.tags || {},
    });
  }
  return out;
}

export function geoToWorld(lat, lng, terrainData, squareSize, zOffset = 2.5) {
  const { bounds, width, height, heightMap, minHeight } = terrainData;
  const worldSize = width * squareSize;

  const q = frameUV(bounds, lat, lng);
  const u = Math.max(0, Math.min(1, q.u));
  const v = Math.max(0, Math.min(1, q.v));

  // (the game's grid: services/terrainLookup.js)
  const fx = Math.max(0, Math.min(width - 1, u * width));
  const fy = Math.max(0, Math.min(height - 1, v * height - 1));
  const c0 = Math.min(width - 1, Math.floor(fx));
  const c1 = Math.min(width - 1, c0 + 1);
  const r0 = Math.min(height - 1, Math.floor(fy));
  const r1 = Math.min(height - 1, r0 + 1);
  const tx = fx - c0;
  const ty = fy - r0;
  const sanitizeHeight = (h) => (Number.isFinite(h) && h > -10000 ? h : minHeight);
  const h00 = sanitizeHeight(heightMap[r0 * width + c0]);
  const h10 = sanitizeHeight(heightMap[r0 * width + c1]);
  const h01 = sanitizeHeight(heightMap[r1 * width + c0]);
  const h11 = sanitizeHeight(heightMap[r1 * width + c1]);
  const worldH = (h00 * (1 - tx) * (1 - ty) + h10 * tx * (1 - ty) + h01 * (1 - tx) * ty + h11 * tx * ty) - minHeight;

  const worldX = (u - 0.5) * worldSize;
  const worldY = (0.5 - v) * worldSize;

  return [
    Math.round(worldX * 1000) / 1000,
    Math.round(worldY * 1000) / 1000,
    Math.round((worldH + zOffset) * 1000) / 1000,
  ];
}

function findNearestRoadDirection(point, roadFeatures) {
  if (!Array.isArray(roadFeatures) || roadFeatures.length === 0) {
    return [0, 1, 0];
  }

  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * Math.cos((point.lat * Math.PI) / 180);

  let best = null;

  for (const road of roadFeatures) {
    const geom = road.geometry;
    for (let i = 0; i < geom.length - 1; i++) {
      const a = geom[i];
      const b = geom[i + 1];
      const ax = (a.lng - point.lng) * metersPerDegLng;
      const ay = (a.lat - point.lat) * metersPerDegLat;
      const bx = (b.lng - point.lng) * metersPerDegLng;
      const by = (b.lat - point.lat) * metersPerDegLat;
      const vx = bx - ax;
      const vy = by - ay;
      const vv = vx * vx + vy * vy;
      if (vv < 1e-6) continue;

      const t = Math.max(0, Math.min(1, (-(ax * vx + ay * vy)) / vv));
      const cx = ax + vx * t;
      const cy = ay + vy * t;
      const distSq = cx * cx + cy * cy;

      if (!best || distSq < best.distSq) {
        const len = fastHypot(vx, vy);
        if (len < 1e-6) continue;
        best = {
          distSq,
          dir: [vx / len, vy / len, 0],
        };
      }
    }
  }

  if (!best) return [0, 1, 0];
  return best.dir;
}

function roadHasLeftTurnHint(tags = {}) {
  const values = [
    tags['turn:lanes'],
    tags['turn:lanes:forward'],
    tags['turn:lanes:backward'],
    tags.turn,
    tags['turn:forward'],
    tags['turn:backward'],
  ];

  return values.some((value) => {
    const raw = String(value ?? '').trim().toLowerCase();
    if (!raw) return false;
    return raw.includes('left');
  });
}

function parseLaneRoleFromValues(values = []) {
  const raw = values
    .map((value) => String(value ?? '').trim().toLowerCase())
    .filter(Boolean)
    .join('|');
  if (!raw) return 'unknown';

  const hasLeft = raw.includes('left');
  const hasThrough = raw.includes('through') || raw.includes('forward') || raw.includes('straight');
  const hasRight = raw.includes('right');

  if (hasLeft && !hasThrough && !hasRight) return 'left';
  if (hasLeft && (hasThrough || hasRight)) return 'left_mixed';
  if (!hasLeft && (hasThrough || hasRight)) return 'through';
  return 'unknown';
}

function inferSignalLaneRole(tags = {}) {
  return parseLaneRoleFromValues([
    tags['traffic_signals:direction'],
    tags['traffic_signals:turn'],
    tags['turn:lanes'],
    tags['turn:lanes:forward'],
    tags['turn:lanes:backward'],
    tags.turn,
    tags.direction,
  ]);
}

// Roads binned by bounding box on a lat/lng grid, cached per road list:
// each signal approach scanned every road on the map (Manhattan's ~3k
// signals x 40k roads). nearbyRoads returns every road whose box comes
// within maxDistance of the point, so results are unchanged.
const ROAD_GRID_DEG = 0.002;
const roadGrids = new WeakMap();
function roadGridFor(roadFeatures) {
  let grid = roadGrids.get(roadFeatures);
  if (grid) return grid;
  grid = new Map();
  for (const road of roadFeatures) {
    const geom = road?.geometry;
    if (!Array.isArray(geom) || geom.length < 2) continue;
    let minLat = Infinity; let maxLat = -Infinity; let minLng = Infinity; let maxLng = -Infinity;
    for (const p of geom) {
      if (p.lat < minLat) minLat = p.lat; if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng; if (p.lng > maxLng) maxLng = p.lng;
    }
    for (let gy = Math.floor(minLat / ROAD_GRID_DEG); gy <= Math.floor(maxLat / ROAD_GRID_DEG); gy++) {
      for (let gx = Math.floor(minLng / ROAD_GRID_DEG); gx <= Math.floor(maxLng / ROAD_GRID_DEG); gx++) {
        const key = `${gx},${gy}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(road);
      }
    }
  }
  roadGrids.set(roadFeatures, grid);
  return grid;
}

function nearbyRoads(point, roadFeatures, maxDistance) {
  const grid = roadGridFor(roadFeatures);
  const dLat = maxDistance / 111320;
  const dLng = maxDistance / (111320 * Math.max(0.01, Math.cos((point.lat * Math.PI) / 180)));
  const out = new Set();
  for (let gy = Math.floor((point.lat - dLat) / ROAD_GRID_DEG); gy <= Math.floor((point.lat + dLat) / ROAD_GRID_DEG); gy++) {
    for (let gx = Math.floor((point.lng - dLng) / ROAD_GRID_DEG); gx <= Math.floor((point.lng + dLng) / ROAD_GRID_DEG); gx++) {
      for (const road of grid.get(`${gx},${gy}`) || []) out.add(road);
    }
  }
  return out;
}

function inferRoadLaneRoleNearPoint(point, signalDir, roadFeatures, maxDistance = 35) {
  if (!Array.isArray(roadFeatures) || roadFeatures.length === 0) return 'unknown';

  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * Math.cos((point.lat * Math.PI) / 180);
  const maxDistSq = maxDistance * maxDistance;
  let best = null;

  for (const road of nearbyRoads(point, roadFeatures, maxDistance)) {
    const geom = road.geometry;
    for (let i = 0; i < geom.length - 1; i++) {
      const a = geom[i];
      const b = geom[i + 1];
      const ax = (a.lng - point.lng) * metersPerDegLng;
      const ay = (a.lat - point.lat) * metersPerDegLat;
      const bx = (b.lng - point.lng) * metersPerDegLng;
      const by = (b.lat - point.lat) * metersPerDegLat;
      const vx = bx - ax;
      const vy = by - ay;
      const vv = vx * vx + vy * vy;
      if (vv < 1e-6) continue;

      const len = Math.sqrt(vv);
      const svx = Number(signalDir?.[0] ?? 0);
      const svy = Number(signalDir?.[1] ?? 0);
      const sLen = fastHypot(svx, svy);
      if (sLen > 1e-6) {
        const dot = Math.abs(((vx / len) * (svx / sLen)) + ((vy / len) * (svy / sLen)));
        if (dot < 0.65) continue;
      }

      const t = Math.max(0, Math.min(1, (-(ax * vx + ay * vy)) / vv));
      const cx = ax + vx * t;
      const cy = ay + vy * t;
      const distSq = cx * cx + cy * cy;
      if (distSq > maxDistSq) continue;

      if (!best || distSq < best.distSq) {
        best = {
          distSq,
          tags: road.tags || {},
        };
      }
    }
  }

  if (!best) return 'unknown';
  return parseLaneRoleFromValues([
    best.tags['turn:lanes'],
    best.tags['turn:lanes:forward'],
    best.tags['turn:lanes:backward'],
    best.tags.turn,
    best.tags['turn:forward'],
    best.tags['turn:backward'],
  ]);
}

function inferNearestRoadHighwayNearPoint(point, signalDir, roadFeatures, maxDistance = 35) {
  if (!Array.isArray(roadFeatures) || roadFeatures.length === 0) return '';

  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * Math.cos((point.lat * Math.PI) / 180);
  const maxDistSq = maxDistance * maxDistance;
  let best = null;

  for (const road of nearbyRoads(point, roadFeatures, maxDistance)) {
    const geom = road.geometry;
    for (let i = 0; i < geom.length - 1; i++) {
      const a = geom[i];
      const b = geom[i + 1];
      const ax = (a.lng - point.lng) * metersPerDegLng;
      const ay = (a.lat - point.lat) * metersPerDegLat;
      const bx = (b.lng - point.lng) * metersPerDegLng;
      const by = (b.lat - point.lat) * metersPerDegLat;
      const vx = bx - ax;
      const vy = by - ay;
      const vv = vx * vx + vy * vy;
      if (vv < 1e-6) continue;

      const len = Math.sqrt(vv);
      const svx = Number(signalDir?.[0] ?? 0);
      const svy = Number(signalDir?.[1] ?? 0);
      const sLen = fastHypot(svx, svy);
      if (sLen > 1e-6) {
        const dot = Math.abs(((vx / len) * (svx / sLen)) + ((vy / len) * (svy / sLen)));
        if (dot < 0.65) continue;
      }

      const t = Math.max(0, Math.min(1, (-(ax * vx + ay * vy)) / vv));
      const cx = ax + vx * t;
      const cy = ay + vy * t;
      const distSq = cx * cx + cy * cy;
      if (distSq > maxDistSq) continue;

      if (!best || distSq < best.distSq) {
        best = {
          distSq,
          highway: String(road?.tags?.highway ?? '').trim().toLowerCase(),
        };
      }
    }
  }

  return best?.highway || '';
}

function getRoadPriorityScore(highway) {
  if (HIGH_PRIORITY_HIGHWAYS.has(highway)) return 3;
  if (MEDIUM_PRIORITY_HIGHWAYS.has(highway)) return 2;
  return 1;
}

function hasProtectedTurnHintNearPoint(point, signalDir, roadFeatures, maxDistance = 35) {
  if (!Array.isArray(roadFeatures) || roadFeatures.length === 0) return false;

  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * Math.cos((point.lat * Math.PI) / 180);
  const maxDistSq = maxDistance * maxDistance;

  for (const road of nearbyRoads(point, roadFeatures, maxDistance)) {
    if (!roadHasLeftTurnHint(road.tags || {})) continue;
    const geom = road.geometry;

    for (let i = 0; i < geom.length - 1; i++) {
      const a = geom[i];
      const b = geom[i + 1];
      const ax = (a.lng - point.lng) * metersPerDegLng;
      const ay = (a.lat - point.lat) * metersPerDegLat;
      const bx = (b.lng - point.lng) * metersPerDegLng;
      const by = (b.lat - point.lat) * metersPerDegLat;
      const vx = bx - ax;
      const vy = by - ay;
      const vv = vx * vx + vy * vy;
      if (vv < 1e-6) continue;

      const len = Math.sqrt(vv);
      const svx = Number(signalDir?.[0] ?? 0);
      const svy = Number(signalDir?.[1] ?? 0);
      const sLen = fastHypot(svx, svy);
      if (sLen > 1e-6) {
        const dot = Math.abs(((vx / len) * (svx / sLen)) + ((vy / len) * (svy / sLen)));
        // Require rough heading alignment so perpendicular roads do not leak hints.
        if (dot < 0.65) continue;
      }

      const t = Math.max(0, Math.min(1, (-(ax * vx + ay * vy)) / vv));
      const cx = ax + vx * t;
      const cy = ay + vy * t;
      const distSq = cx * cx + cy * cy;

      if (distSq <= maxDistSq) return true;
    }
  }

  return false;
}

function clusterTrafficLights(entries, maxDistance = 35) {
  const clusters = [];
  for (const entry of entries) {
    let target = null;
    let targetDist = Number.POSITIVE_INFINITY;

    for (const cluster of clusters) {
      const dx = entry.pos[0] - cluster.center[0];
      const dy = entry.pos[1] - cluster.center[1];
      const dist = fastHypot(dx, dy);
      if (dist <= maxDistance && dist < targetDist) {
        target = cluster;
        targetDist = dist;
      }
    }

    if (!target) {
      clusters.push({
        center: [...entry.pos],
        members: [entry],
      });
      continue;
    }

    target.members.push(entry);
    const count = target.members.length;
    target.center[0] = ((target.center[0] * (count - 1)) + entry.pos[0]) / count;
    target.center[1] = ((target.center[1] * (count - 1)) + entry.pos[1]) / count;
    target.center[2] = ((target.center[2] * (count - 1)) + entry.pos[2]) / count;
  }

  return clusters;
}

function splitTrafficLightClusterByAxis(clusterMembers) {
  const ns = [];
  const ew = [];

  for (const member of clusterMembers) {
    const dx = Math.abs(member.dir[0]);
    const dy = Math.abs(member.dir[1]);
    if (dy >= dx) ns.push(member);
    else ew.push(member);
  }

  if (ns.length === 0 && ew.length > 1) {
    return { ns: ew, ew: [] };
  }
  if (ew.length === 0 && ns.length > 1) {
    return { ns, ew: [] };
  }
  return { ns, ew };
}

// Europe shows red+amber before green: BeamNG's lightsBasicEU type
// (settings/trafficSignals.json), whose idle state is index 4.
function makeLightsBasicController(id, name, { euroSignals = false } = {}) {
  if (euroSignals) {
    return {
      id,
      name,
      type: 'lightsBasicEU',
      isSimple: false,
      defaultIndex: 4,
      states: [
        { state: 'redYellowTrafficLight', duration: 1.5 },
        { state: 'greenTrafficLight', duration: 12 },
        { state: 'yellowTrafficLight', duration: 4 },
        { state: 'redTrafficLight', duration: 1.5 },
      ],
    };
  }
  return {
    id,
    name,
    type: 'lightsBasic',
    isSimple: false,
    defaultIndex: 3,
    states: [
      { state: 'greenTrafficLight', duration: 12 },
      { state: 'yellowTrafficLight', duration: 4 },
      { state: 'redTrafficLight', duration: 1.5 },
    ],
  };
}

function makeLightsProtectedGreenController(id, name) {
  return {
    id,
    name,
    type: 'lightsBasicProtectedGreen',
    isSimple: false,
    defaultIndex: 3,
    states: [
      { state: 'greenFlashingTrafficLight', duration: 9 },
      { state: 'yellowTrafficLight', duration: 4 },
      { state: 'redTrafficLight', duration: 1.5 },
    ],
  };
}

function getControllerCycleDuration(controller) {
  const states = Array.isArray(controller?.states) ? controller.states : [];
  const total = states.reduce((sum, state) => {
    const duration = Number(state?.duration);
    return Number.isFinite(duration) && duration > 0 ? sum + duration : sum;
  }, 0);
  return total > 0 ? Math.round(total * 1000) / 1000 : 17.5;
}

function buildAxisLightGroups(axisName, members, clusterIndex, allocId, controllers, controllersById, options = {}) {
  if (!Array.isArray(members) || members.length === 0) return [];

  const leftMembers = [];
  const generalMembers = [];

  for (const member of members) {
    if (member.laneRole === 'left' || member.laneRole === 'left_mixed') {
      leftMembers.push(member);
      continue;
    }
    generalMembers.push(member);
  }

  const groups = [];

  const getGroupPriority = (items) => {
    if (!Array.isArray(items) || items.length === 0) return 1;
    return Math.max(...items.map((member) => Number(member.roadPriorityScore) || 1));
  };

  if (leftMembers.length > 0) {
    const controllerId = allocId();
    const protectedTurn = leftMembers.some((member) => member.protectedTurnHint);
    const controller = protectedTurn
      ? makeLightsProtectedGreenController(controllerId, `cluster_${clusterIndex + 1}_${axisName}_left_turn`)
      : makeLightsBasicController(controllerId, `cluster_${clusterIndex + 1}_${axisName}_left`, options);
    controllers.push(controller);
    controllersById.set(controllerId, controller);
    groups.push({
      axis: axisName,
      laneRole: 'left',
      members: leftMembers,
      controllerId,
      protectedTurn,
      roadPriorityScore: getGroupPriority(leftMembers),
    });
  }

  if (generalMembers.length > 0) {
    const controllerId = allocId();
    const controller = makeLightsBasicController(controllerId, `cluster_${clusterIndex + 1}_${axisName}`, options);
    controllers.push(controller);
    controllersById.set(controllerId, controller);
    groups.push({
      axis: axisName,
      laneRole: 'general',
      members: generalMembers,
      controllerId,
      protectedTurn: false,
      roadPriorityScore: getGroupPriority(generalMembers),
    });
  }

  return groups;
}

function buildAxisPhasePlan(axis, axisGroups, controllersById) {
  if (!Array.isArray(axisGroups) || axisGroups.length === 0) {
    return { axis, hasProtected: false, phases: [], totalDuration: 0 };
  }

  const hasProtected = axisGroups.some((group) => group.protectedTurn);
  const laneDensity = axisGroups.reduce((count, group) => count + (Array.isArray(group.members) ? group.members.length : 0), 0);
  const priorityScore = Math.max(...axisGroups.map((group) => Number(group.roadPriorityScore) || 1));
  const axisBaseDuration = Math.max(
    ...axisGroups.map((group) => getControllerCycleDuration(controllersById.get(group.controllerId))),
  );

  const densityBoost = Math.min(0.9, Math.max(0, (laneDensity - 1) * 0.12));
  const priorityBoost = Math.max(0, (priorityScore - 1) * 0.2);
  const targetDurationFactor = 1 + densityBoost + priorityBoost;
  const axisTargetDuration = Math.round(axisBaseDuration * targetDurationFactor * 1000) / 1000;

  if (!hasProtected) {
    return {
      axis,
      hasProtected,
      laneDensity,
      priorityScore,
      totalDuration: axisTargetDuration,
      phases: [{
        kind: 'main',
        controllerIds: axisGroups.map((group) => group.controllerId),
        totalDuration: axisTargetDuration,
      }],
    };
  }

  const protectedGroups = axisGroups.filter((group) => group.protectedTurn);
  const generalGroups = axisGroups.filter((group) => !group.protectedTurn);
  const protectedDuration = Math.max(
    ...protectedGroups.map((group) => getControllerCycleDuration(controllersById.get(group.controllerId))),
  );

  const computeGroupDemand = (group, laneRoleBias) => {
    const memberCount = Array.isArray(group?.members) ? group.members.length : 1;
    const roadScore = Number(group?.roadPriorityScore) || 1;
    return memberCount * roadScore * laneRoleBias;
  };

  const protectedDemand = protectedGroups.reduce((sum, group) => {
    return sum + computeGroupDemand(group, 1.0);
  }, 0);
  const generalDemand = generalGroups.reduce((sum, group) => {
    return sum + computeGroupDemand(group, 1.25);
  }, 0);
  const demandTotal = Math.max(1e-6, protectedDemand + generalDemand);
  const protectedShare = protectedDemand / demandTotal;

  // Through-heavy approaches should spend more time in shared main phases.
  const weightedLeadFraction = 0.2 + (0.4 * Math.max(0, Math.min(1, protectedShare)));
  const leadDuration = Math.min(7, Math.max(2, Math.round((protectedDuration * weightedLeadFraction) * 1000) / 1000));
  const mainDuration = Math.max(2, Math.round((axisTargetDuration - leadDuration) * 1000) / 1000);

  return {
    axis,
    hasProtected,
    laneDensity,
    priorityScore,
    totalDuration: Math.round((leadDuration + mainDuration) * 1000) / 1000,
    phases: [
      {
        kind: 'lead',
        controllerIds: protectedGroups.map((group) => group.controllerId),
        totalDuration: leadDuration,
      },
      {
        kind: 'main',
        controllerIds: axisGroups.map((group) => group.controllerId),
        totalDuration: mainDuration,
      },
    ],
  };
}

function normalizeAxisPlanDurations(axisPlans = []) {
  if (!Array.isArray(axisPlans) || axisPlans.length === 0) return [];

  const normalized = axisPlans.map((plan) => {
    const priority = Number(plan?.priorityScore) || 1;
    const density = Number(plan?.laneDensity) || 1;
    const minDuration = plan?.hasProtected ? 12 : 10;
    const maxDuration = 22 + (priority * 2) + Math.min(7, density * 0.6);

    const boundedTotal = Math.min(maxDuration, Math.max(minDuration, Number(plan?.totalDuration) || minDuration));
    const originalTotal = Math.max(1e-6, Number(plan?.totalDuration) || 1);
    const scale = boundedTotal / originalTotal;

    const scaledPhases = Array.isArray(plan?.phases)
      ? plan.phases.map((phase) => ({
          ...phase,
          totalDuration: Math.max(1.25, Math.round((Number(phase?.totalDuration) * scale) * 1000) / 1000),
        }))
      : [];

    const scaledTotal = scaledPhases.reduce((sum, phase) => sum + (Number(phase.totalDuration) || 0), 0);
    return {
      ...plan,
      phases: scaledPhases,
      totalDuration: Math.round(scaledTotal * 1000) / 1000,
    };
  });

  const totalDuration = normalized.reduce((sum, plan) => sum + (Number(plan.totalDuration) || 0), 0);
  const cycleCap = 58 + Math.min(16, normalized.reduce((sum, plan) => sum + (Number(plan.laneDensity) || 0), 0) * 0.7);
  if (totalDuration <= cycleCap || totalDuration < 1e-6) {
    return normalized;
  }

  const scaleDown = cycleCap / totalDuration;
  return normalized.map((plan) => {
    const phases = plan.phases.map((phase) => ({
      ...phase,
      totalDuration: Math.max(1.1, Math.round((Number(phase.totalDuration) * scaleDown) * 1000) / 1000),
    }));
    const nextTotal = phases.reduce((sum, phase) => sum + (Number(phase.totalDuration) || 0), 0);
    return {
      ...plan,
      phases,
      totalDuration: Math.round(nextTotal * 1000) / 1000,
    };
  });
}

function computeAxisOverlapWindow(previousPlan, nextPlan) {
  const nextPriority = Number(nextPlan?.priorityScore) || 1;
  const nextDensity = Number(nextPlan?.laneDensity) || 1;

  let overlap = 0.75;
  if (nextPriority >= 2) overlap += 0.45;
  if (nextPriority >= 3) overlap += 0.45;
  overlap += Math.min(1.1, Math.max(0, (nextDensity - 1) * 0.32));

  const previousPriority = Number(previousPlan?.priorityScore) || 1;
  if (previousPriority >= 3) {
    overlap = Math.max(0.5, overlap - 0.2);
  }

  return Math.min(3.2, Math.max(0.5, Math.round(overlap * 1000) / 1000));
}

function buildSequencePhases(lightGroups, controllersById) {
  if (!Array.isArray(lightGroups) || lightGroups.length === 0) return [];

  const groupedByAxis = new Map();
  for (const group of lightGroups) {
    const axis = group.axis || 'axis';
    const arr = groupedByAxis.get(axis) || [];
    arr.push(group);
    groupedByAxis.set(axis, arr);
  }

  const hasProtected = lightGroups.some((group) => group.protectedTurn);
  if (!hasProtected) {
    return Array.from(groupedByAxis.values()).map((axisGroups) => ({
      controllerIds: axisGroups.map((group) => group.controllerId),
      totalDuration: Math.max(
        ...axisGroups.map((group) => getControllerCycleDuration(controllersById.get(group.controllerId))),
      ),
    }));
  }

  const axisPlans = Array.from(groupedByAxis.entries()).map(([axis, axisGroups]) => (
    buildAxisPhasePlan(axis, axisGroups, controllersById)
  ));
  const normalizedAxisPlans = normalizeAxisPlanDurations(axisPlans);

  const phases = [];
  let cursor = 0;

  normalizedAxisPlans.forEach((plan, planIndex) => {
    let axisStart = cursor;
    if (planIndex > 0) {
      const previous = normalizedAxisPlans[planIndex - 1];
      // Allow limited overlap from protected axis clearance into the next axis through phase.
      if (previous?.hasProtected && !plan.hasProtected) {
        const overlapWindow = computeAxisOverlapWindow(previous, plan);
        axisStart = Math.max(0, cursor - Math.min(overlapWindow, plan.totalDuration * 0.35));
      }
    }

    let localCursor = axisStart;
    for (const phase of plan.phases) {
      phases.push({
        startTime: Math.round(localCursor * 1000) / 1000,
        controllerIds: phase.controllerIds,
        totalDuration: phase.totalDuration,
      });
      localCursor += phase.totalDuration;
    }

    cursor = Math.max(cursor, localCursor);
  });

  return phases
    .filter((phase) => Array.isArray(phase.controllerIds) && phase.controllerIds.length > 0)
    .sort((a, b) => Number(a.startTime) - Number(b.startTime))
    .map((phase) => ({
      startTime: phase.startTime,
      controllerIds: phase.controllerIds,
      totalDuration: phase.totalDuration,
    }));
}

// Stop points sit on the road surface (West Coast USA: median 0.0 m above
// the nearest DecalRoad node), so the closest-edge search finds the approach.
const STOP_POINT_Z = 0.1;

function makeSignalEntry(approach, projector, terrainData, squareSize, roadFeatures) {
  const point = projector.unproject(approach.x, approach.y);
  const len = fastHypot(approach.dir[0], approach.dir[1]) || 1;
  const dir = [approach.dir[0] / len, approach.dir[1] / len, 0];
  const explicitLaneRole = approach.hintTags ? inferSignalLaneRole(approach.hintTags) : 'unknown';
  return {
    approach,
    point,
    pos: geoToWorld(point.lat, point.lng, terrainData, squareSize, STOP_POINT_Z),
    dir: dir.map((v) => Math.round(v * 1e6) / 1e6),
    protectedTurnHint: hasProtectedTurnHintNearPoint(point, dir, roadFeatures),
    laneRole: explicitLaneRole !== 'unknown' ? explicitLaneRole : inferRoadLaneRoleNearPoint(point, dir, roadFeatures),
    roadPriorityScore: getRoadPriorityScore(approach.highway),
  };
}

// Pedestrian crossings on the road: crossing nodes and the vertices that
// crossing ways (footway/cycleway/path=crossing) share with the road.
function collectCrossingPoints(osmFeatures) {
  const points = [];
  for (const feature of osmFeatures) {
    const tags = feature?.tags || {};
    if (!Array.isArray(feature?.geometry)) continue;
    if (feature.geometry.length === 1 && tags.highway === 'crossing') points.push(feature.geometry[0]);
    else if (tags['area:highway'] || tags.area === 'yes') continue;
    else if (tags.footway === 'crossing' || tags.cycleway === 'crossing' || tags.path === 'crossing') points.push(...feature.geometry);
  }
  return points.filter((pt) => Number.isFinite(pt?.lat) && Number.isFinite(pt?.lng));
}

/**
 * Signalled intersections and stop approaches for an export, in a local
 * metric frame (signalApproaches.js). Shared by the signal export and the
 * stop-bar paint, so the AI stops where the bar is painted.
 */
// A pedestrian crossing with its own lights (highway=crossing + crossing=traffic_signals, or the UK's pelican, puffin,
// toucan, pegasus by crossing_ref), mapped with no traffic_signals node: it got its lines and no lights (coverage
// level, 2026-11-24). Placed as a mid-block signal; at a junction the junction's own signals stand.
const CROSSING_SIGNAL_REFS = new Set(['pelican', 'puffin', 'toucan', 'pegasus', 'signals']);
export function collectCrossingSignalPoints(osmFeatures = []) {
  const out = [];
  for (const f of osmFeatures) {
    if (!Array.isArray(f?.geometry) || f.geometry.length !== 1) continue;
    const t = f.tags || {};
    if (String(t.highway ?? '').toLowerCase() !== 'crossing') continue;
    const signals = String(t.crossing ?? '').toLowerCase() === 'traffic_signals' || CROSSING_SIGNAL_REFS.has(String(t.crossing_ref ?? '').toLowerCase());
    if (signals) out.push({ id: f.id, kind: 'traffic_light', point: f.geometry[0], tags: t });
  }
  return out;
}

export function collectJunctionApproaches(terrainData) {
  const osmFeatures = Array.isArray(terrainData?.osmFeatures) ? terrainData.osmFeatures : [];
  const bounds = terrainData?.bounds;
  if (!bounds) return null;
  const candidates = collectSignalCandidates(osmFeatures);
  const roadFeatures = osmFeatures.filter(shouldUseRoadForSignals);
  const projector = makeProjector((bounds.north + bounds.south) / 2, (bounds.east + bounds.west) / 2);
  const result = findSignalApproaches({
    roads: roadFeatures,
    signalPoints: candidates.filter((c) => c.kind === 'traffic_light'),
    stopPoints: candidates.filter((c) => c.kind === 'stop'),
    yieldPoints: candidates.filter((c) => c.kind === 'yield'),
    crossingPoints: collectCrossingPoints(osmFeatures),
    crossingSignalPoints: collectCrossingSignalPoints(osmFeatures),
    projector,
  });
  return { ...result, projector, roadFeatures };
}

function buildSignalArtifacts(terrainData, squareSize) {
  const emptySignalData = { instances: [], controllers: [], sequences: [] };
  const empty = { signalData: emptySignalData, controllerDefinitions: null, placements: [] };

  const junctions = collectJunctionApproaches(terrainData);
  if (!junctions || (junctions.intersections.length === 0 && junctions.stopApproaches.length === 0)) return empty;
  const { intersections, stopApproaches, projector, roadFeatures } = junctions;
  const entryFor = (approach) => makeSignalEntry(approach, projector, terrainData, squareSize, roadFeatures);

  const controllers = [];
  const instances = [];
  const sequences = [];
  const placements = [];
  const controllersById = new Map();
  let nextId = 1;
  const allocId = () => nextId++;
  const signalOptions = { euroSignals: !!terrainData?.roadRules?.euroSignals };

  // Give-way points get no signal instance: BeamNG's AI never acts on yield
  // (action 4), and a custom "stop" yield state left AI waiting forever.
  // They lower the way's drivability instead (beamngMapNavigation).
  let stopControllerId = null;
  for (const approach of stopApproaches) {
    if (stopControllerId === null) {
      stopControllerId = allocId();
      controllers.push({
        id: stopControllerId,
        name: 'stop',
        type: 'signStop',
        isSimple: true,
        states: [{ state: 'basicStop', duration: -1 }],
      });
      controllersById.set(stopControllerId, controllers[controllers.length - 1]);
    }
    const entry = entryFor(approach);
    const instanceId = allocId();
    const name = `stop ${instanceId}`;
    instances.push({
      id: instanceId,
      name,
      controllerId: stopControllerId,
      sequenceId: 0,
      pos: entry.pos,
      dir: entry.dir,
      group: `group_stop_${stopControllerId}`,
      startDisabled: false,
    });
    placements.push({ kind: 'stop', instanceName: name, approach });
  }

  intersections.forEach((intersection, clusterIndex) => {
    const [primary, secondary] = splitApproachesByAxis(intersection.approaches);

    const lightGroups = [];
    lightGroups.push(...buildAxisLightGroups('ns', primary.map(entryFor), clusterIndex, allocId, controllers, controllersById, signalOptions));
    lightGroups.push(...buildAxisLightGroups('ew', secondary.map(entryFor), clusterIndex, allocId, controllers, controllersById, signalOptions));
    if (lightGroups.length === 0) return;

    const axisCount = new Set(lightGroups.map((group) => group.axis)).size;
    const requiresSequence = axisCount > 1 || lightGroups.some((group) => group.protectedTurn);
    const sequenceId = requiresSequence ? allocId() : 0;
    if (sequenceId > 0) {
      sequences.push({
        id: sequenceId,
        name: `trafficLights_cluster_${clusterIndex + 1}`,
        startTime: 0,
        startDisabled: false,
        ignoreTimer: false,
        phases: buildSequencePhases(lightGroups, controllersById),
      });
    }

    const created = [];
    for (const group of lightGroups) {
      for (const member of group.members) {
        const id = allocId();
        const name = `trafficLight ${id}`;
        created.push({
          id,
          name,
          controllerId: group.controllerId,
          sequenceId,
          pos: member.pos,
          dir: member.dir,
          startDisabled: false,
        });
        placements.push({
          kind: 'traffic_light',
          instanceName: name,
          approach: member.approach,
          center: intersection.center,
          midblock: intersection.midblock,
          otherApproaches: intersection.approaches,
        });
      }
    }

    const groupName = `group_${created.map((entry) => entry.id).join('_')}`;
    created.forEach((entry) => {
      entry.group = groupName;
      instances.push(entry);
    });
  });

  return {
    signalData: { instances, controllers, sequences },
    controllerDefinitions: null,
    placements,
    projector,
    roadFeatures,
  };
}

// ── Visible signal props ─────────────────────────────────────────────────
// North American approaches get West Coast USA's signal mast (SIGNAL_MAST)
// with heads hung over the lanes; elsewhere, and the second head of wide
// approaches, West Coast USA mounts trafficlight_overhead1 heads on pole_traffic1 posts,
// head centre 3.0 m above the post base (73 of its heads). The head's lenses
// face its local +X. A head lights up when it carries `signalInstance` and
// `dynamic` (core/trafficSignals.lua), so heads link to their instance.
export const SIGNAL_HEAD_SHAPE = part('SIGNAL_HEAD').shapeFile;
export const SIGNAL_POLE_SHAPE = SIGNAL_POLE.shapeFile;
const HEAD_HEIGHT_M = 3.0;
const HEAD_FORWARD_M = 0.15;
const POLE_KERB_GAP_M = 1.2;
const POLE_CLEARANCE_M = 0.6;
const POLE_SHIFT_STEP_M = 0.5;
const POLE_SHIFT_MAX_M = 4;
const POLE_SHIFT_BUILT_MAX_M = 8;   // (off the built roads: a junction's paved corner can reach further than the tags say)
const POLE_BACK_STEP_M = 2;     // no clear spot beside the stop line: looked for this much further back each time
const POLE_BACK_MAX_M = 10;     // ... up to this far back along the approach
const FAR_SIDE_REACH_M = 2.5;
// One pole a corner: a pole is not put within this of another of the junction's (Cordova and King Street, St.
// Augustine: eight poles where the real corner has four, mast arms crossing; thecoachtoma, Discord 2026-12-03). A
// second head with no spot of its own is hung on the nearest pole within POLE_SHARE_M instead.
const POLE_SPACING_M = 6;
const POLE_SHARE_M = 9;
const PED_RADIUS_M = 30;   // crosswalks this near a signalled junction's centre get pedestrian signals
const PED_SHARE_M = 4;     // a pedestrian head goes on a pole this near the crosswalk's end
const PED_HEAD_Z = 2.4;
const ARM_CLEAR_M = 3;   // (two arms side by side over the same lanes, 1.5 m apart, read as the same tangle as crossed ones)
const MAST_MAX_HEADS = 3;
// North America hangs signals on the far side of the junction; elsewhere
// they stand at the stop line.
const FAR_SIDE_COUNTRIES = new Set(['US', 'CA', 'MX']);

export function makeRoadClearance(roadFeatures, projector) {
  const CELL = 25;
  const grid = new Map();
  const segments = [];
  for (const road of roadFeatures) {
    const half = roadHalfWidth(road.tags);
    let pts = road.geometry.map((pt) => projector.project(pt));
    // (a road with a placement tag where its lanes are, off its mapped line: a pole was checked clear of the line's
    // road and stood in the moved one (thecoachtoma, Savanoriu pr., 2026-11-25))
    const pl = placementShift(road.tags || {}, { half });
    if (pl && pts.length > 1) {
      const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + fastHypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      const total = cum[cum.length - 1] || 1;
      pts = pts.map((p, i) => {
        const a = pts[Math.max(0, i - 1)]; const b = pts[Math.min(pts.length - 1, i + 1)]; const L = fastHypot(b[0] - a[0], b[1] - a[1]) || 1;
        const m = placementShiftAt(pl, cum[i] / total);
        return [p[0] - ((b[1] - a[1]) / L) * m, p[1] + ((b[0] - a[0]) / L) * m];
      });
    }
    for (let i = 0; i + 1 < pts.length; i++) {
      const seg = { a: pts[i], b: pts[i + 1], half };
      const idx = segments.push(seg) - 1;
      const pad = half + POLE_CLEARANCE_M;
      // the cells near the segment, walked along it (its bounding box made a
      // long diagonal road fill a square of cells: quadratic in its length)
      const len = fastHypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1]);
      const steps = Math.max(1, Math.ceil(len / (CELL / 2)));
      const seen = new Set();
      for (let k = 0; k <= steps; k++) {
        const px = seg.a[0] + (seg.b[0] - seg.a[0]) * (k / steps);
        const py = seg.a[1] + (seg.b[1] - seg.a[1]) * (k / steps);
        for (let gx = Math.floor((px - pad - CELL / 2) / CELL); gx <= Math.floor((px + pad + CELL / 2) / CELL); gx++) {
          for (let gy = Math.floor((py - pad - CELL / 2) / CELL); gy <= Math.floor((py + pad + CELL / 2) / CELL); gy++) {
            const key = `${gx},${gy}`;
            if (seen.has(key)) continue;
            seen.add(key);
            if (!grid.has(key)) grid.set(key, []);
            grid.get(key).push(idx);
          }
        }
      }
    }
  }
  return (x, y) => {
    for (const idx of grid.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) || []) {
      const { a, b, half } = segments[idx];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = dx * dx + dy * dy;
      const t = len > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len)) : 0;
      if (fastHypot(a[0] + t * dx - x, a[1] + t * dy - y) < half + POLE_CLEARANCE_M) return false;
    }
    return true;
  };
}

/**
 * Posts + linked heads for traffic-light approaches (signs: roadSigns.js).
 * Returns world-space props: { kind, position, yaw, signalInstance }.
 */
function buildSignalProps({ placements = [], projector, roadFeatures = [] }, terrainData, squareSize, { isOnRoad = null } = {}) {
  if (!placements.length || !projector) return [];
  const isClear = makeRoadClearance(roadFeatures, projector);
  const leftHandTraffic = !!terrainData?.roadRules?.leftHandTraffic;
  const countryCode = terrainData?.roadRules?.countryCode;
  const farSide = !countryCode || FAR_SIDE_COUNTRIES.has(countryCode);
  const toWorld = (x, y, zOffset = 0) => {
    const ll = projector.unproject(x, y);
    return geoToWorld(ll.lat, ll.lng, terrainData, squareSize, zOffset).map((v) => Math.round(v * 1000) / 1000);
  };
  // (sideways off the kerb first; then, still none, a few metres back along the approach and sideways again: at a
  // junction's corner the sideways search ends in the crossing road, where a real pole stands back from the corner)
  // (clear of every road as the level builds it, when the export says where they are: the tags' widths alone left
  // poles on wide junctions' asphalt, turn lanes and junction surfaces wider than the tags; and clear of the poles
  // already placed, so a corner has one)
  const poles = [];   // [x, y] projector space
  const clearOfBuiltRoads = (px, py) => { if (!isOnRoad) return true; const w = toWorld(px, py); return !isOnRoad(w[0], w[1]); };
  const clearOfPoles = (px, py) => !poles.some((q) => fastHypot(q[0] - px, q[1] - py) < POLE_SPACING_M);
  // (mast arms: one never reaches across another, nor over another pole: two masts facing each other over the same
  // lanes was the tangle in the screenshot)
  const arms = [];   // [[x0, y0], [x1, y1]]
  const segDist = (a, b, c, d) => {
    const pd = (p, q, r) => { const dx = r[0] - q[0]; const dy = r[1] - q[1]; const L = dx * dx + dy * dy || 1; const t = Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dy) / L)); return fastHypot(q[0] + t * dx - p[0], q[1] + t * dy - p[1]); };
    const cross = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
    if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return 0;
    return Math.min(pd(a, c, d), pd(b, c, d), pd(c, a, b), pd(d, a, b));
  };
  const armClear = (px, py, armDir) => {
    if (!armDir) return true;
    const a = [px, py]; const b = [px + armDir[0] * SIGNAL_MAST.armTo, py + armDir[1] * SIGNAL_MAST.armTo];
    return !arms.some(([c, d]) => segDist(a, b, c, d) < ARM_CLEAR_M) && !poles.some((q) => segDist(a, b, q, q) < ARM_CLEAR_M && fastHypot(q[0] - px, q[1] - py) > 0.01);
  };
  let movedOffBuiltRoads = 0; let shared = 0; let postsForMasts = 0; let cornerFarLeft = 0; let twoMastApproaches = 0; let pedOnPoles = 0; let pedOnPosts = 0; let pedDropped = 0;
  // (strict: off the built roads too, looked for further out, as a junction's paved corner can be wide; loose: the
  // tags' widths alone, as before, so an approach keeps its signal where the strict search finds nothing)
  let keptOnBuiltRoad = 0;
  const findClearSpot = (x, y, sideX, sideY, backX = 0, backY = 0, armDir = null) => (
    searchSpot(x, y, sideX, sideY, backX, backY, POLE_SHIFT_BUILT_MAX_M, true, armDir)
  );
  const findLooseSpot = (x, y, sideX, sideY, backX = 0, backY = 0, armDir = null) => searchSpot(x, y, sideX, sideY, backX, backY, POLE_SHIFT_BUILT_MAX_M, false, armDir);
  const searchSpot = (x, y, sideX, sideY, backX, backY, maxShift, strict, armDir) => {
    for (let back = 0; back <= POLE_BACK_MAX_M; back += POLE_BACK_STEP_M) {
      for (let shift = 0; shift <= maxShift; shift += POLE_SHIFT_STEP_M) {
        const px = x + sideX * shift + backX * back;
        const py = y + sideY * shift + backY * back;
        if (isClear(px, py) && clearOfPoles(px, py) && armClear(px, py, armDir)) {
          if (!strict || clearOfBuiltRoads(px, py)) return [px, py];
          movedOffBuiltRoads++;
        }
      }
      if (!backX && !backY) break;
    }
    return null;
  };

  const props = [];
  let dropped = 0;
  const masts = !leftHandTraffic && farSide;   // (North America: mast arms; elsewhere posts at the stop line)
  // One approach's geometry: its direction, its kerb, where its signal stands along it (the stop line; past the
  // junction for the far-side rule), and the centres of its inbound lanes across it (right of its line, metres).
  const geometryOf = (placement) => {
    const a = placement.approach;
    const len = fastHypot(a.dir[0], a.dir[1]) || 1;
    const d = [a.dir[0] / len, a.dir[1] / len];
    const right = [d[1], -d[0]];
    const kerb = leftHandTraffic ? [-right[0], -right[1]] : right;
    // (the road where its lanes are: off its mapped line by its placement tag, lanePlacement.js; from the line, the
    // poles stood in the moved road, traffic lights in the middle of it (thecoachtoma, Savanoriu pr., 2026-11-25))
    const pl = placementShift(a.road?.tags || {}, { half: a.halfWidth, leftHand: leftHandTraffic });
    const pm = pl ? placementShiftAt(pl, a.alongOrder ? 1 : 0) : 0;
    const order = a.alongOrder ? d : [-d[0], -d[1]];
    const px = -order[1] * pm; const py = order[0] * pm;
    let baseX = a.x + d[0] * 0.5 + px;
    let baseY = a.y + d[1] * 0.5 + py;
    if (farSide && !placement.midblock && placement.center) {
      const toCenter = (placement.center[0] - a.x) * d[0] + (placement.center[1] - a.y) * d[1];
      const reach = Math.max(0, ...placement.otherApproaches
        .filter((other) => other.armId !== a.armId)
        .map((other) => other.halfWidth)) + FAR_SIDE_REACH_M;
      baseX = a.x + d[0] * (Math.max(0, toCenter) + reach) + px;
      baseY = a.y + d[1] * (Math.max(0, toCenter) + reach) + py;
    }
    // (the inbound lanes only, at a lane's width, not the road's whole width: a mapped width takes in parking and bike
    // lanes, and the heads hung over those; one way: from the left edge across, two way: from the line to the right)
    const n = Math.max(1, a.lanesIn || 1);
    const laneW = Math.max(2.8, Math.min(3.6, (a.oneWay ? 2 * a.halfWidth : a.halfWidth) / n));
    const sign = leftHandTraffic ? -1 : 1;
    const lanes = [];
    for (let k = 0; k < n; k++) lanes.push(sign * (a.oneWay ? -a.halfWidth + (k + 0.5) * laneW : (k + 0.5) * laneW));
    return { a, d, right, kerb, baseX, baseY, lanes, faceTraffic: Math.atan2(-d[1], -d[0]), off: a.halfWidth + POLE_KERB_GAP_M };
  };
  // Each junction's masts chosen together: an approach's far-right corner, or its far-left where the far-right
  // clashes with a mast already chosen (too near, or an arm across or along another), widest approaches first; so a
  // corner carries one mast with its arm over the right lanes (Cordova and King Street, St. Augustine, 2026-12-03).
  const mastSideOf = new Map();
  if (masts) {
    const groups = new Map();
    for (const pmt of placements) {
      if (pmt.kind !== 'traffic_light' || pmt.midblock || !pmt.center) continue;
      const key = pmt.center.map((v) => v.toFixed(1)).join(',');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(pmt);
    }
    let farLeft = 0;
    for (const group of groups.values()) {
      const chosen = [];   // { spot, arm: [p, q] }
      const sorted = [...group].sort((p1, p2) => (p2.approach.lanesIn || 1) - (p1.approach.lanesIn || 1));
      for (const pmt of sorted) {
        const g = geometryOf(pmt);
        const option = (sideVec) => {
          const spot = [g.baseX + sideVec[0] * g.off, g.baseY + sideVec[1] * g.off];
          const arm = [spot, [spot[0] - sideVec[0] * SIGNAL_MAST.armTo, spot[1] - sideVec[1] * SIGNAL_MAST.armTo]];
          const clash = chosen.some((c) => fastHypot(c.spot[0] - spot[0], c.spot[1] - spot[1]) < POLE_SPACING_M || segDist(arm[0], arm[1], c.arm[0], c.arm[1]) < ARM_CLEAR_M);
          return { sideVec, spot, arm, clash };
        };
        const r = option(g.kerb); const l = option([-g.kerb[0], -g.kerb[1]]);
        const pick = !r.clash || l.clash ? r : l;
        if (pick === l) farLeft++;
        chosen.push(pick);
        mastSideOf.set(pmt, pick.sideVec);
      }
    }
    cornerFarLeft = farLeft;
  }

  for (const placement of placements) {
    if (placement.kind !== 'traffic_light') continue; // signs: roadSigns.js
    const { a, d, right, kerb, baseX, baseY, lanes, faceTraffic, off } = geometryOf(placement);
    const mastSide = mastSideOf.get(placement) || kerb;
    const sides = [mastSide];
    // Wide approaches get a second head on the other side (far-left corner, or the median kerb of a one-way
    // carriageway); three lanes or more under masts: a second mast from that kerb, each over its nearer lanes.
    const twoMasts = masts && (a.lanesIn || 1) >= 3;
    if ((a.lanesIn || 1) >= 3 || (a.oneWay && (a.lanesIn || 1) >= 2)) {
      if (farSide || a.oneWay) sides.push([-mastSide[0], -mastSide[1]]);
    }
    const lateral = (pt) => (pt[0] - baseX) * right[0] + (pt[1] - baseY) * right[1];
    const placedMasts = [];
    for (const side of sides) {
      let isMast = masts && (side === mastSide || twoMasts);
      // (the arm reaches from its pole over the lanes: from the right kerb to the left, from the left to the right)
      const armDir = [-side[0], -side[1]];
      const want = [baseX + side[0] * off, baseY + side[1] * off];
      let spot = findClearSpot(want[0], want[1], side[0], side[1], -d[0], -d[1], isMast ? armDir : null);
      // (a mast whose arm would cross another's, or stand over its pole: its heads on the nearest pole of the corner,
      // as real corners mount a second approach's signal on the pole already there)
      const nearestPole = () => poles.map((q) => [q, fastHypot(q[0] - want[0], q[1] - want[1])]).filter(([, dist]) => dist <= POLE_SHARE_M).sort((p1, p2) => p1[1] - p2[1])[0]?.[0] || null;
      if (!spot && isMast && side === mastSide) {
        const host = nearestPole();
        if (host) {
          shared++;
          props.push({ kind: 'signal_head', position: toWorld(host[0] - d[0] * HEAD_FORWARD_M, host[1] - d[1] * HEAD_FORWARD_M, HEAD_HEIGHT_M), yaw: faceTraffic, signalInstance: placement.instanceName });
          continue;
        }
      }
      // (the approach's own signal is never lost for want of a spot off the built road: as before, then)
      if (!spot && side === mastSide) { spot = findLooseSpot(want[0], want[1], side[0], side[1], -d[0], -d[1], isMast ? armDir : null); if (spot) keptOnBuiltRoad++; }
      // (still none for a mast: a plain post with its head, no arm to cross another's; the approach keeps its signal)
      if (!spot && isMast && side === mastSide) { spot = findLooseSpot(want[0], want[1], side[0], side[1], -d[0], -d[1], null); if (spot) { keptOnBuiltRoad++; isMast = false; postsForMasts++; } }
      if (!spot) {
        // (the second head, on the nearest pole of the junction when one is near: as real corners carry both)
        const host = side !== mastSide ? nearestPole() : null;
        if (host) {
          shared++;
          props.push({ kind: 'signal_head', position: toWorld(host[0] - d[0] * HEAD_FORWARD_M, host[1] - d[1] * HEAD_FORWARD_M, HEAD_HEIGHT_M), yaw: faceTraffic, signalInstance: placement.instanceName });
        } else dropped++;
        continue;
      }
      poles.push(spot);
      if (isMast) {
        arms.push([spot, [spot[0] + armDir[0] * SIGNAL_MAST.armTo, spot[1] + armDir[1] * SIGNAL_MAST.armTo]]);
        placedMasts.push({ spot, armDir, lat: lateral(spot) });
        continue;
      }
      props.push({ kind: 'signal_pole', position: toWorld(spot[0], spot[1]), yaw: faceTraffic });
      props.push({
        kind: 'signal_head',
        position: toWorld(spot[0] - d[0] * HEAD_FORWARD_M, spot[1] - d[1] * HEAD_FORWARD_M, HEAD_HEIGHT_M),
        yaw: faceTraffic,
        signalInstance: placement.instanceName,
      });
    }
    // North America: a mast arm over the approach's lanes, a head over each inbound lane's centre (with two masts,
    // each over the lanes nearer to it), and a street light on top.
    if (placedMasts.length > 1) twoMastApproaches++;
    for (const m of placedMasts) {
      props.push({ kind: 'signal_mast', position: toWorld(m.spot[0], m.spot[1]), yaw: Math.atan2(m.armDir[1], m.armDir[0]) });
      const mine = lanes.filter((lat) => placedMasts.every((o) => Math.abs(lat - m.lat) <= Math.abs(lat - o.lat)));
      const reaches = [];
      for (const lat of mine.slice(0, MAST_MAX_HEADS)) {
        const reach = Math.min(SIGNAL_MAST.armTo, Math.max(SIGNAL_MAST.armFrom, Math.abs(lat - m.lat)));
        if (reaches.some((r) => Math.abs(r - reach) < 1.2)) continue;
        reaches.push(reach);
        props.push({
          kind: 'signal_head',
          position: toWorld(m.spot[0] + m.armDir[0] * reach - d[0] * HEAD_FORWARD_M, m.spot[1] + m.armDir[1] * reach - d[1] * HEAD_FORWARD_M, SIGNAL_MAST.headZ),
          yaw: faceTraffic,
          signalInstance: placement.instanceName,
        });
      }
    }
  }

  // Pedestrian signals (North America): a head at each end of every crosswalk of a signalled junction or mid-block
  // signalled crossing, facing the walkers across the road; on a pole within PED_SHARE_M of the end (the corner's
  // mast or post, as real corners carry them), else on a short post of its own off the road.
  if (masts) {
    const walks = [];   // [x, y] crossing points on the road
    for (const pt of collectCrossingPoints(terrainData?.osmFeatures || [])) walks.push(projector.project(pt));
    const groups = new Map();
    for (const pmt of placements) {
      if (pmt.kind !== 'traffic_light') continue;
      const c = pmt.center || [pmt.approach.x, pmt.approach.y];
      const key = c.map((v) => v.toFixed(1)).join(',');
      if (!groups.has(key)) groups.set(key, { c, approaches: [], placements: [], midblock: !!pmt.midblock });
      groups.get(key).approaches.push(pmt.approach);
      groups.get(key).placements.push(pmt);
    }
    const done = [];
    for (const { c, approaches, placements: groupPlacements, midblock } of groups.values()) {
      const pts = midblock ? [c, ...walks.filter((w) => fastHypot(w[0] - c[0], w[1] - c[1]) < 6)] : walks.filter((w) => fastHypot(w[0] - c[0], w[1] - c[1]) < PED_RADIUS_M);
      for (const w of pts) {
        // (the road it crosses: the approach whose line passes nearest, within its half width; one crosswalk once)
        let best = null;
        for (const ap of approaches) {
          const L = fastHypot(ap.dir[0], ap.dir[1]) || 1; const dd = [ap.dir[0] / L, ap.dir[1] / L];
          const lat = (w[0] - ap.x) * dd[1] - (w[1] - ap.y) * dd[0];
          if (Math.abs(lat) > ap.halfWidth + 0.5) continue;
          if (!best || Math.abs(lat) < best.lat) best = { ap, dd, lat: Math.abs(lat) };
        }
        if (!best) continue;
        const across = [best.dd[1], -best.dd[0]];
        // (the walk phase: the signal of the traffic alongside the crosswalk, the approach most nearly at right angles to
        // the road it crosses; at a mid-block crossing, the crossed road's own, whose red lets people cross)
        const along = groupPlacements.map((pmt) => { const L = fastHypot(pmt.approach.dir[0], pmt.approach.dir[1]) || 1; return [pmt, Math.abs((pmt.approach.dir[0] * best.dd[0] + pmt.approach.dir[1] * best.dd[1]) / L)]; })
          .sort((p1, p2) => p1[1] - p2[1])[0];
        const walkInstance = !midblock && along && along[1] < 0.5 ? along[0].instanceName : null;
        const mid = [w[0] - across[0] * ((w[0] - best.ap.x) * across[0] + (w[1] - best.ap.y) * across[1]), w[1] - across[1] * ((w[0] - best.ap.x) * across[0] + (w[1] - best.ap.y) * across[1])];
        const k = mid.map((v) => Math.round(v / 3)).join(',');
        if (done.includes(k)) continue;
        done.push(k);
        for (const sgn of [1, -1]) {
          // (the end: out across the road until off it as built, then a step onto the sidewalk)
          let t = best.ap.halfWidth;
          while (t < best.ap.halfWidth + 10 && !clearOfBuiltRoads(mid[0] + across[0] * sgn * t, mid[1] + across[1] * sgn * t)) t += 0.5;
          const end = [mid[0] + across[0] * sgn * (t + 0.6), mid[1] + across[1] * sgn * (t + 0.6)];
          // (its front, local -Y, across the road towards the walkers at the other end; its body reaching -X from the pole)
          const fx = -across[0] * sgn; const fy = -across[1] * sgn;
          const face = Math.atan2(fx, -fy);
          const bodyOff = (q) => [q[0] - Math.cos(face) * 0.18, q[1] - Math.sin(face) * 0.18];
          const host = poles.map((q) => [q, fastHypot(q[0] - end[0], q[1] - end[1])]).filter(([, dist]) => dist <= PED_SHARE_M).sort((p1, p2) => p1[1] - p2[1])[0]?.[0];
          if (host) {
            { const q = bodyOff(host); props.push({ kind: 'ped_head', position: toWorld(q[0], q[1], PED_HEAD_Z), yaw: face, signalInstance: walkInstance }); }
            pedOnPoles++;
            continue;
          }
          // (a post of its own: out from the end, then a step or two along the sidewalk either way; by the tags' widths
          // last, so a crosswalk keeps its signal)
          let spot = null;
          for (const strict of [true, false]) {
            for (const step of [0, 1.5, -1.5, 3, -3]) {
              spot = searchSpot(end[0] + best.dd[0] * step, end[1] + best.dd[1] * step, across[0] * sgn, across[1] * sgn, 0, 0, 4, strict, null);
              if (spot) break;
            }
            if (spot) break;
          }
          if (!spot) { pedDropped++; continue; }
          poles.push(spot);
          props.push({ kind: 'ped_post', position: toWorld(spot[0], spot[1]), yaw: face });
          { const q = bodyOff(spot); props.push({ kind: 'ped_head', position: toWorld(q[0], q[1], PED_HEAD_Z), yaw: face, signalInstance: walkInstance }); }
          pedOnPosts++;
        }
      }
    }
  }
  if (props.length || dropped) {
    console.log(`[BeamNG Signals] ${props.filter((p) => p.kind === 'signal_head').length} signal heads on ${poles.length} pole(s); ${shared} approach(es) whose heads hang on a pole already at the corner (a second head, or a mast whose arm would cross another's) (one pole a corner, ${POLE_SPACING_M} m apart at least); ${movedOffBuiltRoads} spot(s) passed over because a built carriageway covers them${isOnRoad ? '' : ' (no built carriageways given: the tags\' widths only)'}; ${keptOnBuiltRoad} pole(s) left by the tags' widths alone (no spot off the built road within ${POLE_SHIFT_BUILT_MAX_M} m: the approach keeps its signal); ${postsForMasts} plain post(s) where no mast arm fits; ${cornerFarLeft} mast(s) on an approach's far-left corner where its far-right clashed; ${twoMastApproaches} wide approach(es) with a mast from each kerb; pedestrian signals: ${pedOnPoles} on poles at the corner, ${pedOnPosts} on posts of their own, ${pedDropped} with no spot; ${dropped} placements dropped (no clear spot off the road).`);
  }
  return props;
}

export function buildBeamNGSignalExportBundle(terrainData, squareSize, { isOnRoad = null } = {}) {
  const artifacts = buildSignalArtifacts(terrainData, squareSize);
  return {
    signalData: artifacts.signalData,
    controllerDefinitions: artifacts.controllerDefinitions,
    props: buildSignalProps(artifacts, terrainData, squareSize, { isOnRoad }),
  };
}

export function buildBeamNGSignalData(terrainData, squareSize) {
  return buildSignalArtifacts(terrainData, squareSize).signalData;
}
