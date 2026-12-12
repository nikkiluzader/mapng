/**
 * The Overpass query MapNG sends, shared by the browser (services/osm.js) and
 * the Cloudflare Worker's cached /api/osm endpoint (worker/index.js), so both ask
 * for exactly the same data.
 *
 * Bump OVERPASS_QUERY_VERSION whenever the query changes: it is part of the
 * Worker's cache key, so stale answers to an old query are never served.
 */
import { tagObjectNodeTags } from './tagModels.js';

export const OVERPASS_QUERY_VERSION = 14;   // 14: pedestrian areas mapped as multipolygons; 13: turning circles and loops (cul-de-sacs); 2: traffic_calming nodes; 3: food, drink and lodging nodes; 4: railways; 5: disused, preserved and abandoned lines; 6: bus stops, post boxes, picnic tables, flagpoles, recycling, information boards; 7: power towers mapped on their own; 8: shelters, toilets, statues, masts, towers, oil wells, bike stands, street cabinets, dumpsters; 9: wind turbines and railway platforms; 10: every mapped traffic sign (traffic_sign=*); 11: concrete blocks, utility poles and obelisks; 12: water towers, billboards, picnic sites, storage tanks

// Public Overpass mirrors (volunteer-run; any of them may be down).
export const OVERPASS_ENDPOINTS = [
  "https://lz4.overpass-api.de/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.openstreetmap.ru/api/interpreter",
];

// Cached requests are snapped outward to this grid (degrees, ~550 m of
// latitude) so repeated and nearby selections share one cache entry; the
// client clips the answer back to its exact bounds.
export const OSM_CACHE_GRID_DEG = 0.005;

// The Worker refuses bigger boxes (it is not a general Overpass proxy).
export const OSM_CACHE_MAX_AREA_DEG2 = 0.25;

const snapDown = (v, step) => Math.floor(v / step + 1e-9) * step;
const snapUp = (v, step) => Math.ceil(v / step - 1e-9) * step;
const round6 = (v) => Math.round(v * 1e6) / 1e6;

/**
 * Bounds snapped outward to OSM_CACHE_GRID_DEG, or null when the box is
 * invalid or larger than OSM_CACHE_MAX_AREA_DEG2 after snapping.
 */
export const snapOsmBounds = (bounds, step = OSM_CACHE_GRID_DEG) => {
  const { south, west, north, east } = bounds || {};
  if (![south, west, north, east].every(Number.isFinite)) return null;
  if (south >= north || west >= east) return null;
  if (south < -90 || north > 90 || west < -180 || east > 180) return null;
  const snapped = {
    south: round6(Math.max(-90, snapDown(south, step))),
    west: round6(Math.max(-180, snapDown(west, step))),
    north: round6(Math.min(90, snapUp(north, step))),
    east: round6(Math.min(180, snapUp(east, step))),
  };
  const area = (snapped.north - snapped.south) * (snapped.east - snapped.west);
  return area <= OSM_CACHE_MAX_AREA_DEG2 ? snapped : null;
};

// What MapNG takes from OSM. One spec drives both the live Overpass query
// (buildOverpassQuery) and the offline tile builder
// (scripts/build-osm-tiles.py), so tiles and Overpass return the same data.
// Trimmed: seamark, tidal, harbour subtypes, vegetation, crop, orchard,
// vineyard, material overlap natural/landuse and add weight for little value.
// Gates, as nodes on a road or a fence (services/gates.js).
export const GATE_BARRIERS = [
  'gate', 'swing_gate', 'lift_gate', 'sliding_gate', 'hampshire_gate', 'wicket_gate', 'kissing_gate', 'bump_gate',
  'stile', 'entrance', 'cattle_grid', 'turnstile', 'full-height_turnstile',
];

// Food, drink and lodging, often mapped as a point inside the building
// rather than on its outline.
export const BUSINESS_NODES = [
  ...['restaurant', 'cafe', 'bar', 'pub', 'fast_food', 'biergarten', 'nightclub', 'ice_cream'].map((v) => ['amenity', v]),
  ...['hotel', 'motel', 'guest_house', 'hostel'].map((v) => ['tourism', v]),
];

// Railways (services/railways.js: the kinds built as track; a subway in its
// tunnel is dropped there). Razed, dismantled, under construction and proposed
// lines are left out by asking for these alone.
export const RAILWAY_WAYS = ['rail', 'light_rail', 'subway', 'tram', 'narrow_gauge', 'monorail', 'funicular'];
// Lines no longer run, or run as a heritage line: built as track too (the rails and
// the bridges of a disused line mostly still stand; an abandoned line's alignment is
// built where the map keeps it; each has its own switch in What to build).
export const RAILWAY_LIFECYCLE_WAYS = ['disused', 'preserved', 'abandoned'];

export const OSM_FILTER = {
  wayKeys: [
    'highway', 'building', 'waterway', 'barrier', 'aeroway', 'man_made', 'public_transport',
    'power', 'military', 'historic', 'tourism', 'amenity', 'landuse', 'natural', 'leisure',
    'water', 'wetland', 'surface', 'landcover', 'golf',
    // (a road's surface or a traffic island mapped as an area: kerbWidths.js measures the street between its edges)
    'area:highway',
    // (the parts of a building mapped in parts, Simple 3D Buildings: they carry no building=*; services/buildingParts.js.
    // Without this key no source handed them over: a square with hundreds of parts arrived with six)
    'building:part',
  ],
  wayTags: [['area', 'yes'], ['natural', 'tree_row'], ['railway', 'platform'], ['area:highway', 'pedestrian'], ...[...RAILWAY_WAYS, ...RAILWAY_LIFECYCLE_WAYS].map((v) => ['railway', v])],
  // (points kept for any value of their key: a mapped traffic sign's value is a country's code, DE:274[50], US:R1-1)
  nodeKeys: ['traffic_sign'],
  relationKeys: [
    'building', 'building:part', 'waterway', 'aeroway', 'man_made', 'military', 'historic', 'tourism', 'amenity',
    'landuse', 'natural', 'leisure', 'water', 'wetland', 'landcover',
  ],
  // (an area mapped as a multipolygon relation under one of these keys: a pedestrian square with a hole round a
  // fountain or a building, highway=pedestrian + type=multipolygon. No relation was asked for by highway, so such a
  // square never arrived and stayed bare ground: thecoachtoma, 2026-12-07. Only multipolygons: a route relation
  // tagged highway=* is not an area)
  multipolygonKeys: ['highway', 'area:highway'],
  nodeTags: [
    ['natural', 'tree'], ['natural', 'tree_row'], ['natural', 'shrub'],
    ['amenity', 'fuel'], ['amenity', 'charging_station'], ['man_made', 'fuel_pump'],
    ['highway', 'traffic_signals'], ['highway', 'stop'], ['highway', 'give_way'],
    ['highway', 'street_lamp'], ['highway', 'turning_circle'], ['highway', 'turning_loop'], ['highway', 'mini_roundabout'], ['highway', 'crossing'], ['railway', 'level_crossing'], ['barrier', 'bollard'], ['barrier', 'block'], ['man_made', 'utility_pole'], ['man_made', 'obelisk'], ['amenity', 'bench'],
    ['emergency', 'fire_hydrant'], ['amenity', 'waste_basket'], ['power', 'pole'], ['power', 'tower'],
    ['traffic_calming', 'bump'], ['traffic_calming', 'hump'], ['traffic_calming', 'table'], ['traffic_calming', 'cushion'],
    ['amenity', 'fountain'], ['amenity', 'drinking_water'],
    ...GATE_BARRIERS.map((v) => ['barrier', v]),
    // what a building is used for, mapped as a point inside it (beamngBuildings: its look)
    ...BUSINESS_NODES,
    // the mapped points a picked model is placed at (data/model-picks.json objects: services/tagModels.js)
    ...tagObjectNodeTags(),
  ],
};

/**
 * Whether the Overpass query above would have returned this element: the same
 * filter, applied on reading to MapNG's planet tiles, which hold every tagged
 * object (scripts/build-osm-tiles.py --all).
 */
const WAY_KEYS = new Set(OSM_FILTER.wayKeys);
const RELATION_KEYS = new Set(OSM_FILTER.relationKeys);
const NODE_TAGS = new Set(OSM_FILTER.nodeTags.map(([k, v]) => `${k}=${v}`));
const NODE_KEYS = new Set(OSM_FILTER.nodeKeys || []);
export const matchesOsmFilter = (el) => {
  const tags = el?.tags;
  if (!tags) return false;
  if (el.type === 'way') {
    for (const k in tags) if (WAY_KEYS.has(k)) return true;
    return OSM_FILTER.wayTags.some(([k, v]) => tags[k] === v);
  }
  if (el.type === 'relation') {
    for (const k in tags) if (RELATION_KEYS.has(k)) return true;
    return tags.type === 'multipolygon' && OSM_FILTER.multipolygonKeys.some((k) => tags[k] != null);
  }
  if (el.type === 'node') {
    for (const k in tags) if (NODE_TAGS.has(`${k}=${tags[k]}`) || NODE_KEYS.has(k)) return true;
    return false;
  }
  return false;
};

// (boxes: background areas leave only these parts of the square to ask for;
// the same filters per box, joined in one union)
export const buildOverpassQuery = (bounds, boxes = null) => {
  const bboxes = (Array.isArray(boxes) && boxes.length ? boxes : [bounds])
    .map((b) => `${b.south},${b.west},${b.north},${b.east}`);
  const lines = bboxes.flatMap((bbox) => [
    ...OSM_FILTER.wayKeys.map((k) => `way["${k}"](${bbox});`),
    ...OSM_FILTER.wayTags.map(([k, v]) => `way["${k}"="${v}"](${bbox});`),
    ...OSM_FILTER.relationKeys.map((k) => `relation["${k}"](${bbox});`),
    ...OSM_FILTER.multipolygonKeys.map((k) => `relation["type"="multipolygon"]["${k}"](${bbox});`),
    ...OSM_FILTER.nodeTags.map(([k, v]) => `node["${k}"="${v}"](${bbox});`),
    ...(OSM_FILTER.nodeKeys || []).map((k) => `node["${k}"](${bbox});`),
  ]);
  // Timeout 30 s matches the timeoutSec getOSMQueryParameters records into
  // export metadata; 128 MB maxsize (512 MB triggered server-side rejection).
  return `
[out:json][timeout:30][maxsize:134217728];
(
  ${lines.join('\n  ')}
);
out body geom;
`;
};
