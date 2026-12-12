// Pedestrian streets, footpaths, service ways and sidewalk strips as decals.
// Moved out of exportBeamNGLevel.js unchanged.
import { geoToWorldPoint } from './terrainLookup.js';
import { footTunnelOf } from './buildContent.js';
import { part } from './tagModels.js';
import { sidewalkSides, CURB_ONLY_M, sidewalkFootways, streetSides, CURB_HEIGHTS_M } from './beamngSidewalks.js';
import { buildUrbanRoadClassifier, isOneWayRoad } from './roadWidth.js';
import { fastHypot } from './fastMath.js';
import { inAnyRing, isUnpavedSurface, pavedLotRings, unpavedLotRings } from './carParks.js';
import { getTerrainHeightAtWorldXY, sanitizeBeamNGObjectName, pathLength } from './beamngExportBase.js';
import { exportState } from './beamngExportState.js';
import {
  UNPAVED_SURFACES, GLOBAL_DECAL_MATERIALS, pavingOf, CONCRETE_SURFACES, unpavedLook, SURFACE_TEXTURE_LENGTH,
  pavingStrips, PAVING_MATERIALS, ASPHALT_BASE, getDecalRoadNavMetadata,
} from './beamngRoadStyles.js';
import { offsetNodes } from './beamngWidthTapers.js';
import { makeJoinTest, splitByJoin, JOIN_GAP_M } from './kerblessSidewalks.js';
import { indexWalls, wallReach, fillBands, FILL_EXTRA_M } from './pedestrianFill.js';
import { isRaisedBuildingPart } from './beamngRoadStyles.js';
import {
  makeRoadDecal, clipGeometryToMargin, easeTightNodes, resampleGeometryToSpacing, chunkPolyline,
} from './beamngRoadNodes.js';
import { isBridgeRoad, getMarkingStyle, buildsOwnSidewalk, sidewalkPieces } from './beamngRoadLayers.js';

// Pedestrian streets (highway=pedestrian: St. George Street, St. Augustine;
// European old towns) carry no traffic, so they are no part of the road
// network, but they are drawn: in their own surface, under every road that
// meets them, with no paint, edge blend or AI path.
const PEDESTRIAN_WIDTH_M = 6;

const PEDESTRIAN_RENDER_PRIORITY = 16;
// (the white line along a kerbless sidewalk's road edge: as wide as a road's lines, drawn over the path as they are)
const EDGE_LINE_W_M = 0.12;
const EDGE_LINE_RENDER_PRIORITY = 2;

// Footpaths, cycleways and trails (a neighbourhood's exercise path, a park's
// walks) are drawn the same way, narrow: their own surface on the terrain.
// One running along a street beside its raised sidewalk is that sidewalk
// (mapped separately) and is left out; a street tagged sidewalk=separate gets
// no raised one, its footway is drawn instead.
export const FOOTPATH_WIDTH_M = { footway: 1.8, cycleway: 2.5, path: 1.5, bridleway: 2 };

// (a cycleway with no surface=*: asphalt everywhere, as cycle paths mostly are; it was concrete in the Americas, where
// an untagged footway is)
const FOOTPATH_DEFAULT_SURFACE = { footway: null, cycleway: 'asphalt', path: 'dirt', bridleway: 'dirt' };

const FOOTPATH_SKIP = new Set(['traffic_island', 'access_aisle']);

/** A footpath's full width (m): tagged, else its kind's. */
export const footpathWidthM = (tags = {}) => { const w = Number.parseFloat(tags.width); return Number.isFinite(w) && w > 0 ? Math.min(8, Math.max(1, w)) : FOOTPATH_WIDTH_M[tags.highway]; };

/** A footway, cycleway, path or bridleway drawn as a path (no area, with a line). */
export const isFootpathWay = (feature) => feature?.type === 'road' && Object.hasOwn(FOOTPATH_WIDTH_M, feature.tags?.highway) && feature.tags?.area !== 'yes' && feature.geometry?.length >= 2;

/** A footpath's or a cycleway's tunnel that the export may build as an underpass: services/buildContent.js footTunnelOf. */
export const isFootTunnelWay = (feature) => footTunnelOf(feature);

const FOOTPATH_ALONG_COS = 0.85;

const FOOTPATH_MIN_M = 4;

const UNPAVED_PATH = new Set(['dirt', 'earth', 'ground', 'grass', 'gravel', 'fine_gravel', 'sand', 'mud', 'unpaved', 'compacted', 'woodchips', 'pebblestone']);

// Service roads (driveways, parking aisles, alleys, drive-throughs) are no
// part of the road network either (no AI into private drives), but drawn:
// their own surface, as wide as their kind, under the roads they meet.
// Untagged, a driveway is concrete in town in the Americas (asphalt in town
// elsewhere) and gravel in the country; the rest asphalt.
const SERVICE_WIDTH_M = { driveway: 3.2, parking_aisle: 6, alley: 4, 'drive-through': 3.5, emergency_access: 3.5 };

const SERVICE_DEFAULT_WIDTH_M = 4.5;

const SERVICE_SPLIT_COS = Math.cos(45 * Math.PI / 180);

/** The surface layers of a pedestrian street fullWidth wide (untagged: as paving stones). */
export function pedestrianSurfaceLayers(surface, fullWidth, { americas = false } = {}) {
  const s = String(surface ?? '').trim().toLowerCase();
  const fade = { distanceFade: ASPHALT_BASE.distanceFade, breakAngle: 2 };
  if (UNPAVED_SURFACES.has(s)) {
    const look = unpavedLook(s);
    return [{ offset: 0, width: fullWidth * 1.1, material: look.material, textureLength: SURFACE_TEXTURE_LENGTH.dirt, ...fade },
      ...(look.overlay ? [{ offset: 0, width: fullWidth * 0.95, material: look.overlay, textureLength: SURFACE_TEXTURE_LENGTH.dirt / 2, ...fade }] : [])];
  }
  if (CONCRETE_SURFACES.has(s)) {
    return [{ offset: 0, width: fullWidth, material: GLOBAL_DECAL_MATERIALS.concrete, textureLength: SURFACE_TEXTURE_LENGTH.concrete, ...fade }];
  }
  if (s === 'asphalt' || s === 'paved') {
    return [{ offset: 0, width: fullWidth, material: GLOBAL_DECAL_MATERIALS.asphalt, textureLength: SURFACE_TEXTURE_LENGTH.asphalt, ...fade }];
  }
  const paving = pavingOf(s || 'paving_stones', { americas }) || pavingOf('paving_stones', { americas });
  return pavingStrips(paving, fullWidth).map((strip) => ({ ...strip, material: PAVING_MATERIALS[paving].material.name, ...fade }));
}

/**
 * DecalRoads for the pedestrian streets: { decals: [{ decal, street }] (street:
 * its spline group's name), ways: [{ nodes, half }] (for keeping trees off) }.
 */
// Sidewalks as decals (the Sidewalk style choice): a street's sidewalk is a flat strip of its
// paving beside the lanes, on the ground, with no curb. Nothing to build or to render as a
// mesh (a 2 km town centre's raised sidewalks are 730,000 triangles), and it can be driven on.
const SIDEWALK_STRIP_RENDER_PRIORITY = 17;   // (under the footpaths and squares it meets, and under every road)

const SIDEWALK_STRIP_GAP_M = 0.15;           // from the lanes' edge: where the curb's face would stand

export function buildPedestrianStreetDecals(terrainData, squareSize, carriageways = [], { raisedFootways = false, sidewalkStrips = false, footTunnelOf = null, tunnelFloorAt = null } = {}) {
  const decals = [];
  const ways = [];
  const footpaths = [];
  const sidewalkWays = [];
  const perStreet = new Map();
  const americas = getMarkingStyle(terrainData.roadRules) === 'americas';
  // the streets' raised sidewalks: [{ nodes, half, left, right }]
  const openStreets = carriageways.filter((cw) => !cw.bridge && !cw.tunnel);
  const sidesOf = streetSides(openStreets, sidewalkFootways(terrainData.osmFeatures, (p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0)));
  const streets = openStreets.map((cw) => ({ ...cw, ...sidesOf.get(cw) }));
  // is a footpath's point (x, y), heading (dx, dy), that street's sidewalk?
  // (street segments binned on a grid by their reach: scanning every segment
  // for every footpath point froze Manhattan's export for over 16 minutes)
  const SIDEWALK_CELL_M = 32;
  const sidewalkCells = new Map();
  const cellOf = (x, y) => `${Math.floor(x / SIDEWALK_CELL_M)},${Math.floor(y / SIDEWALK_CELL_M)}`;
  for (const cw of streets) {
    const reach = cw.half + Math.max(cw.left || 0, cw.right || 0) + 3;
    if (!(Math.max(cw.left || 0, cw.right || 0) > CURB_ONLY_M)) continue;
    const n = cw.nodes;
    for (let i = 0; i + 1 < n.length; i++) {
      const x0 = Math.floor((Math.min(n[i][0], n[i + 1][0]) - reach) / SIDEWALK_CELL_M);
      const x1 = Math.floor((Math.max(n[i][0], n[i + 1][0]) + reach) / SIDEWALK_CELL_M);
      const y0 = Math.floor((Math.min(n[i][1], n[i + 1][1]) - reach) / SIDEWALK_CELL_M);
      const y1 = Math.floor((Math.max(n[i][1], n[i + 1][1]) + reach) / SIDEWALK_CELL_M);
      for (let cx = x0; cx <= x1; cx++) {
        for (let cy = y0; cy <= y1; cy++) {
          const key = `${cx},${cy}`;
          let list = sidewalkCells.get(key);
          if (!list) sidewalkCells.set(key, (list = []));
          list.push(cw, i);
        }
      }
    }
  }
  const onSidewalk = (x, y, dx, dy) => {
    const list = sidewalkCells.get(cellOf(x, y));
    if (!list) return false;
    for (let j = 0; j < list.length; j += 2) {
      const cw = list[j]; const i = list[j + 1]; const n = cw.nodes;
      const vx = n[i + 1][0] - n[i][0]; const vy = n[i + 1][1] - n[i][1];
      const L2 = vx * vx + vy * vy || 1e-9;
      const t = ((x - n[i][0]) * vx + (y - n[i][1]) * vy) / L2;
      if (t < 0 || t > 1) continue;
      const L = Math.sqrt(L2);
      const across = ((x - n[i][0]) * -vy + (y - n[i][1]) * vx) / L;   // + left of the street
      const width = across > 0 ? cw.left : cw.right;
      if (!(width > CURB_ONLY_M) || Math.abs(across) > cw.half + width / 2 + 1.2) continue;
      const dl = fastHypot(dx, dy) || 1;
      if (Math.abs((dx * vx + dy * vy) / (dl * L)) >= FOOTPATH_ALONG_COS) return true;
    }
    return false;
  };
  const isUrban = buildUrbanRoadClassifier(terrainData.osmFeatures || []);
  // A footway with no surface tag out of town, or tagged as a trail, is a path on the ground: dirt, no slab. Paved
  // by default, a forest trail mapped highway=footway came out a concrete sidewalk down the hillside (dev_szczyrk).
  // In town (buildings along it), in a park or a garden, on residential or commercial ground, a street's sidewalk
  // or crossing, it is paved as before.
  const PAVED_GROUND = (t) => ['park', 'garden', 'playground', 'schoolyard'].includes(t.leisure) || ['residential', 'commercial', 'retail', 'education', 'civic', 'cemetery'].includes(t.landuse) || ['school', 'university', 'college', 'hospital'].includes(t.amenity) || t.place === 'square';
  const pavedAreas = (terrainData.osmFeatures || []).filter((f) => f.geometry?.length > 2 && f.type !== 'road' && f.type !== 'building' && PAVED_GROUND(f.tags || {})).map((f) => {
    const ring = f.geometry; let s0 = Infinity; let w0 = Infinity; let n0 = -Infinity; let e0 = -Infinity;
    for (const p of ring) { if (p.lat < s0) s0 = p.lat; if (p.lat > n0) n0 = p.lat; if (p.lng < w0) w0 = p.lng; if (p.lng > e0) e0 = p.lng; }
    return { ring, box: [s0, w0, n0, e0] };
  });
  const inPavedArea = (p) => pavedAreas.some(({ ring, box }) => {
    if (p.lat < box[0] || p.lat > box[2] || p.lng < box[1] || p.lng > box[3]) return false;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i]; const b = ring[j];
      if ((a.lat > p.lat) !== (b.lat > p.lat) && p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) inside = !inside;
    }
    return inside;
  });
  const TRAIL_KEYS = ['sac_scale', 'trail_visibility', 'mtb:scale', 'tracktype'];
  const groundPath = (feature) => {
    const t = feature.tags || {};
    if (t.highway !== 'footway' || t.surface) return false;
    if (t.footway === 'sidewalk' || t.footway === 'crossing') return false;
    if (t.informal === 'yes' || TRAIL_KEYS.some((k) => t[k])) return true;
    const g = feature.geometry;
    if (isUrban(feature)) return false;
    return ![g[0], g[g.length >> 1], g[g.length - 1]].some(inPavedArea);
  };
  let serviceCount = 0; let serviceLength = 0; let serviceNavCount = 0;
  // paved car parks (carParks.js): a service road inside one is drawn by nothing but its invisible AI road, the car
  // park's asphalt paint its surface (the user, 2026-12-03: an aisle's road decal on the car park clashed with it).
  // The run is kept up to the first node inside: no gap at the car park's edge.
  // (in an unpaved car park too, the gravel or dirt its surface, unless the aisle is mapped paved: an untagged aisle
  // was an asphalt road across a dirt car park, St. Augustine, 2026-12-03)
  const toW = (p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0);
  const lotRings = pavedLotRings(terrainData.osmFeatures, toW);
  const dirtLotRings = unpavedLotRings(terrainData.osmFeatures, toW);
  let inLotHiddenM = 0;
  const outsideLots = (nodes, tags) => {
    const dirt = dirtLotRings.length && !(tags.surface && !isUnpavedSurface(tags.surface));
    if (!lotRings.length && !dirt) return [nodes];
    const inside = nodes.map((q) => inAnyRing(q[0], q[1], lotRings) || (dirt && inAnyRing(q[0], q[1], dirtLotRings)));
    if (!inside.some(Boolean)) return [nodes];
    const out = []; let run = [];
    for (let k = 0; k < nodes.length; k++) {
      if (!inside[k]) { if (!run.length && k > 0) run.push(nodes[k - 1]); run.push(nodes[k]); continue; }
      if (run.length) { run.push(nodes[k]); out.push(run); run = []; }
      if (k > 0 && inside[k - 1]) inLotHiddenM += fastHypot(nodes[k][0] - nodes[k - 1][0], nodes[k][1] - nodes[k - 1][1]);
    }
    if (run.length) out.push(run);
    return out.filter((r) => r.length >= 2);
  };
  // vertices shared by two or more roads: a service road's square end there
  // is carried on half its width, closing the corner where aisles meet
  const nodeKey = (p) => `${p.lat.toFixed(7)},${p.lng.toFixed(7)}`;
  const roadsAtNode = new Map();
  for (const f of terrainData.osmFeatures || []) {
    if (f?.type !== 'road' || !(f.geometry?.length >= 2)) continue;
    for (const k of new Set(f.geometry.map(nodeKey))) roadsAtNode.set(k, (roadsAtNode.get(k) || 0) + 1);
  }
  // (sidewalks with no kerb, on the road's plane: kerblessSidewalks.js; every kerb line mapped, its kerb tag)
  const kerbLines = (terrainData.osmFeatures || []).filter((f) => f?.tags?.barrier === 'kerb' && f.geometry?.length > 1)
    .map((f) => ({ pts: f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0)), kerb: f.tags.kerb || '' }));
  const joinAt = makeJoinTest(openStreets, kerbLines);
  let joinedCount = 0; let joinedLength = 0;
  // (a pedestrian street paved out to its building walls: pedestrianFill.js; the walls indexed on first use)
  let walls = null;
  const wallsOf = () => walls || (walls = indexWalls((terrainData.osmFeatures || [])
    .filter((f) => f?.type === 'building' && f.geometry?.length > 2 && !isRaisedBuildingPart(f.tags))
    .map((f) => f.geometry.map((p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0)))));
  let fillStreets = 0; let fillBandCount = 0; let fillArea = 0; let fillSkipped = 0;
  const footTunnels = { drawn: 0, left: 0 };
  for (const feature of terrainData.osmFeatures || []) {
    const tags = feature?.tags || {};
    const footpath = Object.hasOwn(FOOTPATH_WIDTH_M, tags.highway);
    const service = tags.highway === 'service';
    if (feature?.type !== 'road' || (tags.highway !== 'pedestrian' && !footpath && !service) || !(feature.geometry?.length >= 2)) continue;
    // squares (area=yes) are polygons, not streets; bridges and tunnels have
    // no deck or bore here
    // (... but a footpath's tunnel built as an underpass: the path runs through it on its floor. footTunnelOf(id):
    // the tunnel built for this way, or null)
    const underpass = footpath && tags.tunnel && tags.tunnel !== 'no' && footTunnelOf ? footTunnelOf(feature.id) : null;
    if (footpath && tags.tunnel && tags.tunnel !== 'no' && isFootTunnelWay(feature)) { if (underpass) footTunnels.drawn++; else footTunnels.left++; }
    if (tags.area === 'yes' || isBridgeRoad(tags) || (tags.tunnel && tags.tunnel !== 'no' && !underpass)) continue;
    if (footpath && (FOOTPATH_SKIP.has(String(tags.footway || '')) || tags.indoor === 'yes' || tags.level?.startsWith?.('-'))) continue;
    // (a crossing's landings are slabs joining the sidewalk to the curb; painted, not paved, on the road)
    if (footpath && tags.footway === 'crossing' && !raisedFootways) continue;
    const tagged = Number.parseFloat(tags.width);
    const kind = String(tags.service || '').trim().toLowerCase();
    const lanes = Number.parseInt(tags.lanes, 10);
    const fullWidth = footpath
      ? (Number.isFinite(tagged) && tagged > 0 ? Math.min(8, Math.max(1, tagged)) : FOOTPATH_WIDTH_M[tags.highway])
      : service
        ? (Number.isFinite(tagged) && tagged > 0 ? Math.min(20, Math.max(2, tagged)) : lanes >= 2 ? Math.min(12, 3 * lanes) : SERVICE_WIDTH_M[kind] ?? SERVICE_DEFAULT_WIDTH_M)
        : (Number.isFinite(tagged) && tagged > 0 ? Math.min(40, Math.max(2, tagged)) : PEDESTRIAN_WIDTH_M);
    const surface = tags.surface
      || (footpath ? FOOTPATH_DEFAULT_SURFACE[tags.highway] ?? (groundPath(feature) ? 'dirt' : americas ? 'concrete' : 'asphalt') : null)
      || (service ? (kind === 'driveway' ? (!isUrban(feature) ? 'gravel' : americas ? 'concrete' : 'asphalt') : 'asphalt') : null);
    const layers = pedestrianSurfaceLayers(surface, fullWidth, { americas });
    const street = sanitizeBeamNGObjectName(tags.name || `${footpath ? tags.highway : service ? `service_${kind || 'road'}` : 'pedestrian'}_${feature.id}`, `pedestrian_${feature.id || 'x'}`);
    const pieces = clipGeometryToMargin(feature.geometry, terrainData.bounds)
      .map((s) => easeTightNodes(resampleGeometryToSpacing(s, exportState.roadNodeSpacingM), fullWidth / 2))
      .flatMap((s) => chunkPolyline(s, 250, { widthM: fullWidth, spacingM: exportState.roadNodeSpacingM }));
    for (const piece of pieces) {
      const world = [];
      for (const pt of piece) {
        const [x, y, zGround] = geoToWorldPoint(pt.lat, pt.lng, terrainData, squareSize, 0.1);
        // (in an underpass: on the tube's floor, under the ground that is its lid)
        const zTube = underpass && tunnelFloorAt ? tunnelFloorAt(underpass, x, y) : null;
        const z = Number.isFinite(zTube) ? zTube + 0.1 : zGround;
        if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
          world.push([Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000, Math.round(z * 1000) / 1000, fullWidth / 2]);
        }
      }
      // (a service road in the AI's road graph: an invisible drivable road along its own nodes, from junction node to
      // junction node, carrying the nav data a street's surface does. Drawn below in pieces split at sharp corners and
      // carried past the nodes, its surface could not join the graph; it was left out of traffic on purpose before,
      // the user's decision 2026-11-27: "let's not leave service roads out on purpose anymore" (thecoachtoma's
      // apartment-complex roads, wanted in nav). Lower drivability than streets (beamngMapNavigation.js: 0.6), so the
      // AI keeps to the streets; driveways and private ones gated and hidden from the navigation display)
      if (service && world.length >= 2) {
        // (the decal's node width is the road's full width; the drawing points here hold half of it)
        const navNodes = world.map((q) => [q[0], q[1], q[2], fullWidth]);
        const nav = makeRoadDecal(navNodes, 'Base', street, {
          material: GLOBAL_DECAL_MATERIALS.invisible, renderPriority: PEDESTRIAN_RENDER_PRIORITY, textureLength: 10, breakAngle: 2,
          startEndFade: [0, 0], ...getDecalRoadNavMetadata('service', tags, { leftHandTraffic: !!terrainData.roadRules?.leftHandTraffic }),
        });
        if (nav) {
          if (!(nav.drivability > 0)) nav.drivability = 0.6;
          nav.name = sanitizeBeamNGObjectName(`dr_${street}_nav${(perStreet.get(street) || 0) + 1}`);
          decals.push({ decal: nav, street }); serviceNavCount++;
        }
      }
      if (service && world.length >= 2) {
        const extend = (end, prev, atKey) => {
          if ((roadsAtNode.get(atKey) || 0) < 2) return;
          const dx = end[0] - prev[0]; const dy = end[1] - prev[1]; const d = fastHypot(dx, dy);
          if (d < 1e-6) return;
          end[0] = Math.round((end[0] + (dx / d) * fullWidth / 2) * 1000) / 1000;
          end[1] = Math.round((end[1] + (dy / d) * fullWidth / 2) * 1000) / 1000;
        };
        extend(world[0], world[1], nodeKey(piece[0]));
        extend(world[world.length - 1], world[world.length - 2], nodeKey(piece[piece.length - 1]));
      }
      // a service road turning sharply (a car park's loop aisle turns 90° at
      // its corners): one DecalRoad cannot, it pinches and leaves a gap; split
      // there into pieces carried half the width past the corner
      const serviceRuns = [];
      if (service) {
        let start = 0;
        for (let k = 1; k + 1 < world.length; k++) {
          const ax = world[k][0] - world[k - 1][0]; const ay = world[k][1] - world[k - 1][1];
          const bx = world[k + 1][0] - world[k][0]; const by = world[k + 1][1] - world[k][1];
          const la = fastHypot(ax, ay); const lb = fastHypot(bx, by);
          if (la < 1e-6 || lb < 1e-6 || (ax * bx + ay * by) / (la * lb) > SERVICE_SPLIT_COS) continue;
          const part = world.slice(start, k + 1).map((p) => [...p]);
          const end = part[part.length - 1];
          end[0] = Math.round((end[0] + (ax / la) * fullWidth / 2) * 1000) / 1000;
          end[1] = Math.round((end[1] + (ay / la) * fullWidth / 2) * 1000) / 1000;
          serviceRuns.push(part);
          start = k;
        }
        const last = world.slice(start).map((p) => [...p]);
        if (start > 0) {
          const [p0, p1] = last;
          const dx = p1[0] - p0[0]; const dy = p1[1] - p0[1]; const d = fastHypot(dx, dy) || 1;
          p0[0] = Math.round((p0[0] - (dx / d) * fullWidth / 2) * 1000) / 1000;
          p0[1] = Math.round((p0[1] - (dy / d) * fullWidth / 2) * 1000) / 1000;
        }
        serviceRuns.push(last);
      }
      // a footpath along a street's raised sidewalk is that sidewalk: its
      // stretches there are left out
      const runs = [];
      if (footpath) {
        let run = [];
        world.forEach((p, k) => {
          const a = world[Math.max(0, k - 1)]; const b = world[Math.min(world.length - 1, k + 1)];
          if (onSidewalk(p[0], p[1], b[0] - a[0], b[1] - a[1])) { if (run.length) runs.push(run); run = []; } else run.push(p);
        });
        if (run.length) runs.push(run);
      } else if (service) runs.push(...serviceRuns.flatMap((r) => outsideLots(r, tags)));
      else runs.push(world);
      // (a paved sidewalk with no kerb to the road beside it, of the road's surface, is on the road's plane: those
      // stretches drawn flush, as a path, with a white line along the road's edge; kerblessSidewalks.js)
      const stretches = [];
      for (const nodes of runs) {
        if (footpath && tags.highway === 'footway' && !UNPAVED_PATH.has(surface) && !tags.bridge && !tags.tunnel) {
          stretches.push(...splitByJoin(nodes, (x, y, dx, dy) => joinAt(x, y, dx, dy, fullWidth / 2, surface, tags.kerb)));
        } else stretches.push({ nodes, side: 0 });
      }
      for (const { nodes, side: joinSide } of stretches) {
      if (nodes.length < 2) continue;
      if (footpath && pathLength(nodes) < FOOTPATH_MIN_M) continue;
      // (paved footways are real slabs wherever they run; dirt and gravel paths stay on the ground)
      const raised = !joinSide && footpath && tags.highway === 'footway' && !UNPAVED_PATH.has(surface) && !tags.bridge && !tags.tunnel;
      if (joinSide) {
        joinedCount++; joinedLength += pathLength(nodes);
        const line = makeRoadDecal(offsetNodes(nodes, joinSide * (fullWidth / 2 - EDGE_LINE_W_M / 2), EDGE_LINE_W_M), 'Base', street, {
          material: GLOBAL_DECAL_MATERIALS.lineWhite, renderPriority: EDGE_LINE_RENDER_PRIORITY, startEndFade: [0, 0], textureLength: 6.4,
        });
        if (line) { line.name = sanitizeBeamNGObjectName(`dr_${street}_flush${joinedCount}_line`); decals.push({ decal: line, street }); }
      }
      if (footpath) footpaths.push({ nodes, half: fullWidth / 2, sidewalk: raised, crossing: tags.footway === 'crossing', surface: tags.surface, ...(joinSide ? { flush: true } : {}), ...(underpass ? { underpass: true } : {}) });
      // (a service road or a cycleway with a sidewalk of its own tagged: built along it as along a street, by the
      // sidewalk builder; these roads are drawn here, not as streets, and it never saw them. Service streets and
      // cycleways with sidewalk=* came out bare: sidewalk test level and thecoachtoma, 2026-11-24)
      if ((service || tags.highway === 'cycleway') && buildsOwnSidewalk(tags)) {
        // (a cycleway's sidewalk nearly level with it, a flush edge between (thecoachtoma's photo: pavers beside the
        // cycle path, a small edge); a service road's at the level's curb)
        // (per side, only where the ground beside the way is level with it: never on a bank. A cycleway along a
        // railway's raised approach, sidewalk=right on the embankment's side, had a 2 m strip cut out of the bank and
        // the ground round it graded down 6.8 m (Amsterdam Centraal, sweep 2026-11-24))
        for (const piece of sidewalkPieces(nodes, fullWidth / 2, tags, (x, y) => getTerrainHeightAtWorldXY(x, y, terrainData, squareSize))) {
          sidewalkWays.push({ owner: `sw_${feature.id}_${sidewalkWays.length}`, nodes: piece.nodes.map((p) => [p[0], p[1], p[2], fullWidth / 2]), half: fullWidth / 2, tags: piece.tags, highway: tags.highway, urban: isUrban(feature), curbed: false, wayId: feature.id, oneWay: isOneWayRoad(tags), leftExtra: 0, rightExtra: 0, ...(tags.highway === 'cycleway' ? { curbH: CURB_HEIGHTS_M.flush } : {}) });
        }
      }
      if (service) { serviceCount++; serviceLength += pathLength(nodes); }
      ways.push({ nodes, half: fullWidth / 2 });
      const n = (perStreet.get(street) || 0) + 1;
      perStreet.set(street, n);
      // (a raised slab is this footway: no decal under it)
      if (raised && raisedFootways) continue;
      layers.forEach((layer, k) => {
        const decal = makeRoadDecal(offsetNodes(nodes, layer.offset, layer.width), 'Base', street, {
          material: layer.material,
          renderPriority: PEDESTRIAN_RENDER_PRIORITY,
          breakAngle: layer.breakAngle,
          textureLength: layer.textureLength,
          startEndFade: [0, 0],
          distanceFade: layer.distanceFade,
        });
        if (!decal) return;
        // (in an underpass the path lies on the tube's floor: without overObjects a DecalRoad is projected onto the
        // terrain, the lid over it)
        if (underpass) decal.overObjects = true;
        decal.name = sanitizeBeamNGObjectName(`dr_${street}_p${n}_b${k + 1}`);
        decals.push({ decal, street });
      });
      if (tags.highway === 'pedestrian' && !footpath && !service) {
        const reach = wallReach(nodes, fullWidth / 2, wallsOf());
        const bands = [1, -1].flatMap((sign) => fillBands(nodes, fullWidth / 2, reach, sign));
        if (!bands.length) fillSkipped++;
        else fillStreets++;
        bands.forEach((band, b) => {
          // (the street's own paving, one strip's texture scale along)
          const bandNodes = offsetNodes(band.nodes, band.offset, band.width);
          const decal = makeRoadDecal(bandNodes, 'Base', street, {
            material: layers[0].material, renderPriority: PEDESTRIAN_RENDER_PRIORITY + 1, breakAngle: layers[0].breakAngle,
            textureLength: layers[0].textureLength, startEndFade: [0, 0], distanceFade: layers[0].distanceFade,
          });
          if (!decal) return;
          decal.name = sanitizeBeamNGObjectName(`dr_${street}_p${n}_fill${b + 1}`);
          decals.push({ decal, street });
          fillBandCount++;
          for (let k = 0; k + 1 < band.nodes.length; k++) {
            fillArea += ((band.length[k] + band.length[k + 1]) / 2) * fastHypot(band.nodes[k + 1][0] - band.nodes[k][0], band.nodes[k + 1][1] - band.nodes[k][1]);
          }
          // (trees kept off the fill as off the street)
          ways.push({ nodes: bandNodes.map((q) => q.slice(0, 3)), half: Math.max(...band.length) / 2 });
        });
      }
      }
    }
  }
  // the streets' own sidewalks, as strips (where a raised one would have been built: tagged on
  // the street, or mapped as a footway along it, which is left out above as that sidewalk)
  let stripCount = 0; let stripLength = 0;
  if (sidewalkStrips) {
    for (const cw of streets) {
      if (!(cw.nodes?.length >= 2)) continue;
      const street = sanitizeBeamNGObjectName(cw.tags?.name || `street_${cw.wayId ?? cw.owner}`, `street_${cw.owner}`);
      for (const [side, sign] of [['left', 1], ['right', -1]]) {
        const width = cw[side];
        if (!(width > CURB_ONLY_M)) continue;
        const surface = cw.tags?.[`sidewalk:${side}:surface`] || cw.tags?.['sidewalk:both:surface'] || cw.tags?.['sidewalk:surface'] || (americas ? 'concrete' : 'paving_stones');
        const halfOf = (i) => (cw.halfAt?.[i] ?? cw.half) + (side === 'left' ? cw.leftExtra || 0 : cw.rightExtra || 0);
        const base = cw.nodes.map((n) => [n[0], n[1], n[2], width / 2]);
        const n = (perStreet.get(street) || 0) + 1;
        perStreet.set(street, n);
        pedestrianSurfaceLayers(surface, width, { americas }).forEach((layer, k) => {
          const nodes = offsetNodes(base, (i) => sign * (halfOf(i) + SIDEWALK_STRIP_GAP_M + width / 2) + layer.offset, layer.width);
          const decal = makeRoadDecal(nodes, 'Base', street, {
            material: layer.material, renderPriority: SIDEWALK_STRIP_RENDER_PRIORITY, breakAngle: layer.breakAngle,
            textureLength: layer.textureLength, startEndFade: [0, 0], distanceFade: layer.distanceFade,
          });
          if (!decal) return;
          decal.name = sanitizeBeamNGObjectName(`dr_${street}_sw${n}_${side[0]}${k + 1}`);
          decals.push({ decal, street });
          if (k === 0) { ways.push({ nodes: nodes.map((q) => [q[0], q[1], q[2]]), half: width / 2 }); stripCount++; stripLength += pathLength(nodes); }
        });
      }
    }
  }
  // (and the own sidewalks of cycleways and service roads (sidewalk=* on the way: sidewalkWays, above), as strips too: in
  // decal mode the raised builder that lays them never runs, and a cycleway's sidewalk did not render at all
  // (thecoachtoma, Discord 2026-11-27))
  if (sidewalkStrips) {
    for (const w of sidewalkWays) {
      if (!(w.nodes?.length >= 2)) continue;
      const sides = sidewalkSides({ tags: w.tags, highway: w.highway });
      const street = sanitizeBeamNGObjectName(w.tags?.name || `${w.highway}_${w.wayId}`, `way_${w.wayId}`);
      for (const [side, sign] of [['left', 1], ['right', -1]]) {
        const width = sides[side];
        if (!(width > CURB_ONLY_M)) continue;
        const surface = w.tags?.[`sidewalk:${side}:surface`] || w.tags?.['sidewalk:both:surface'] || w.tags?.['sidewalk:surface'] || (americas ? 'concrete' : 'paving_stones');
        const base = w.nodes.map((n) => [n[0], n[1], n[2], width / 2]);
        const n = (perStreet.get(street) || 0) + 1;
        perStreet.set(street, n);
        pedestrianSurfaceLayers(surface, width, { americas }).forEach((layer, k) => {
          const nodes = offsetNodes(base, sign * (w.half + SIDEWALK_STRIP_GAP_M + width / 2) + layer.offset, layer.width);
          const decal = makeRoadDecal(nodes, 'Base', street, {
            material: layer.material, renderPriority: SIDEWALK_STRIP_RENDER_PRIORITY, breakAngle: layer.breakAngle,
            textureLength: layer.textureLength, startEndFade: [0, 0], distanceFade: layer.distanceFade,
          });
          if (!decal) return;
          decal.name = sanitizeBeamNGObjectName(`dr_${street}_sw${n}_${side[0]}${k + 1}`);
          decals.push({ decal, street });
          if (k === 0) { ways.push({ nodes: nodes.map((q) => [q[0], q[1], q[2]]), half: width / 2 }); stripCount++; stripLength += pathLength(nodes); }
        });
      }
    }
  }
  console.log(`[BeamNG Export Service] Pedestrian streets paved to their walls: ${fillStreets} piece(s) filled with ${fillBandCount} band(s), ${Math.round(fillArea)} m² of paving out to building walls within ${FILL_EXTRA_M} m of the tagged edge; ${fillSkipped} piece(s) with no wall that near (left at their tagged width).`);
  console.log(`[BeamNG Export Service] Sidewalks with no kerb: ${joinedCount} stretch(es), ${Math.round(joinedLength)} m of mapped sidewalk on the road's plane (a kerb line tagged kerb=flush/no between, or the way's own kerb=flush/no; the road's surface; within ${JOIN_GAP_M} m of its edge): drawn flush with a white line along the road's edge, no slab or curb.`);
  console.log(`[BeamNG Export Service] Footpath tunnels: ${footTunnels.drawn} path(s) drawn through an underpass on its floor; ${footTunnels.left} mapped as a tunnel with no underpass built (no lid over the path in the elevation data, or tunnels switched off): left out, as a path's tunnel always was before.`);
  return { decals, ways, footpaths, sidewalkWays, services: { count: serviceCount, length: serviceLength, nav: serviceNavCount, inLotHiddenM }, sidewalkStrips: { count: stripCount, length: stripLength } };
}
