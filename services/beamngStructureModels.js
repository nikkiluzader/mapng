// Bridge, railway and tunnel models and their materials.
// Moved out of exportBeamNGLevel.js unchanged.
import * as THREE from 'three';
import { towerPierGeometry } from './bridgeTowers.js';
import { ColladaExporter } from './ColladaExporter.js';
import { geoToWorldPoint } from './terrainLookup.js';
import { part } from './tagModels.js';
import { buildStyleGeometry, PAINTS as BRIDGE_PAINTS } from './bridgeStyles.js';
import { buildDeckGeometry, newBridgeBuilder, deckDepthOf } from './beamngBridges.js';
import {
  buildTubeGeometry, buildPortalGeometry, buildWindowGeometry, buildTunnelObjects, LIGHT_SPACING_M,
} from './beamngTunnels.js';
import { railKindOf, undergroundRailIds } from './railways.js';
import {
  buildTrackGeometry, crossingDecals, streetTramDecals, RAIL_MATERIALS, TRAMLINE_MATERIAL, railwayStats,
} from './railTrack.js';
import { fastHypot } from './fastMath.js';
import { BEAMNG_EXPORT_SERVICE_LOG, getTerrainHeightAtWorldXY, generatePersistentId } from './beamngExportBase.js';
import { exportState } from './beamngExportState.js';
import { UNPAVED_SURFACES } from './beamngRoadStyles.js';
import { DECAL_ROAD_DETAIL, makeRoadDecal } from './beamngRoadNodes.js';

export const BRIDGE_MATERIAL = 'mapng_bridge_concrete';

export const BRIDGE_STONE_MATERIAL = 'mapng_bridge_stone';

// the top of a deck that carries an unpaved road (a track, a gravel lane): compacted earth, not bare concrete
export const BRIDGE_DIRT_MATERIAL = 'mapng_bridge_dirt';

// the top of a deck under ice (Winter Wonderland, winterWonderland.js): a bridge freezes before the road does
export const BRIDGE_ICE_MATERIAL = 'mapng_bridge_ice';

const steelMaterial = (paint) => `mapng_bridge_steel_${paint || 'grey'}`;

/** Bridge concrete material (BeamNG's shared plain concrete). */
export function getBridgeMaterialDefs() {
  const T = '/assets/materials/tileable/concrete/concrete_plain/t_concrete_plain';
  return {
    [BRIDGE_MATERIAL]: {
      name: BRIDGE_MATERIAL,
      mapTo: BRIDGE_MATERIAL,
      class: 'Material',
      version: 1.5,
      annotation: 'CONCRETE',
      groundType: 'CONCRETE',
      Stages: [{
        ambientOcclusionMap: `${T}_ao.data.png`,
        baseColorMap: `${T}_b.color.png`,
        normalMap: `${T}_nm.normal.png`,
        roughnessMap: `${T}_r.data.png`,
        pixelSpecular: true,
      }, {}, {}, {}],
      translucentBlendOp: 'None',
    },
    // compacted earth on a deck under an unpaved road (the road's own decal is drawn over it; it is soft-edged and
    // half transparent, and on bare concrete a track's bridge read as a white slab with two faint ruts)
    [BRIDGE_DIRT_MATERIAL]: {
      name: BRIDGE_DIRT_MATERIAL, mapTo: BRIDGE_DIRT_MATERIAL, class: 'Material', version: 1.5, annotation: 'DIRT', groundType: 'DIRT',
      Stages: [{
        baseColorMap: '/assets/materials/tileable/soil/m_dirt/t_gm_dirt_d.dds',
        normalMap: '/assets/materials/tileable/soil/m_dirt/t_gm_dirt_n.dds',
        roughnessFactor: 0.95,
      }, {}, {}, {}],
      translucentBlendOp: 'None',
    },
    // ice on a deck (Winter Wonderland): the look of the ice road's decal (beamngRoadStyles.js), with the ice ground's
    // grip. A model's surface takes its grip from its material, as the terrain takes it from its layer.
    [BRIDGE_ICE_MATERIAL]: {
      name: BRIDGE_ICE_MATERIAL, mapTo: BRIDGE_ICE_MATERIAL, class: 'Material', version: 1.5, annotation: 'ASPHALT', groundType: 'ICE',
      Stages: [{
        baseColorFactor: [0.72, 0.84, 0.93, 1], baseColorMap: '/assets/materials/tileable/snow/t_snow_ground/t_snow_ground_b.color.png',
        metallicFactor: 0.15, normalMap: '/assets/materials/tileable/soil/m_gm_ice/t_gm_ice_nm.normal.png', normalMapStrength: 0.4,
        roughnessFactor: 0.18,
      }, {}, {}, {}],
      translucentBlendOp: 'None',
    },
    // dressed stone (stone deck arches, their piers)
    [BRIDGE_STONE_MATERIAL]: {
      name: BRIDGE_STONE_MATERIAL, mapTo: BRIDGE_STONE_MATERIAL, class: 'Material', version: 1.5, annotation: 'CONCRETE', groundType: 'CONCRETE',
      Stages: [{
        baseColorMap: '/assets/materials/tileable/brick/stone_brick_irregular/t_stone_brick_irregular_b.color.png',
        normalMap: '/assets/materials/tileable/brick/stone_brick_irregular/t_stone_brick_irregular_nm.normal.png',
        roughnessMap: '/assets/materials/tileable/brick/stone_brick_irregular/t_stone_brick_irregular_r.data.png',
        ambientOcclusionMap: '/assets/materials/tileable/brick/stone_brick_irregular/t_stone_brick_irregular_ao.data.png',
        diffuseColor: [0.95, 0.9, 0.82, 1],
      }, {}, {}, {}],
      translucentBlendOp: 'None',
    },
    // painted steel (trusses, arch ribs), one per paint
    ...Object.fromEntries(Object.entries(BRIDGE_PAINTS).map(([paint, rgb]) => [steelMaterial(paint), {
      name: steelMaterial(paint), mapTo: steelMaterial(paint), class: 'Material', version: 1.5, annotation: 'METAL', groundType: 'METAL',
      Stages: [{
        baseColorMap: '/assets/materials/tileable/metal/metal_paint/t_metal_paint_b.color.png',
        normalMap: '/assets/materials/tileable/metal/metal_paint/t_metal_paint_nm.normal.png',
        roughnessMap: '/assets/materials/tileable/metal/metal_paint/t_metal_paint_r.data.png',
        diffuseColor: [...rgb, 1],
        metallicFactor: 0.4,
      }, {}, {}, {}],
      translucentBlendOp: 'None',
    }])),
  };
}

/**
 * Solved bridge decks as Collada shapes, one per bridge (its own object, so it
 * can be picked, moved or deleted, and is culled on its own), with its origin
 * at the bridge's centre: visual mesh + a Colmesh-1 collision copy.
 * Returns [{ key, origin: [x, y, z], data, triangles }].
 */
export async function generateBridgeDAEs(decks, groundAt, roadLines, groundRoads = [], tops = [], { onDeck = null, winter = false, ice = winter } = {}) {
  const out = [];
  // (Winter Wonderland: every deck's top ice, and the parapets' tops kept for the strings of lights)
  const parapetTops = []; let icedDecks = 0;
  let unpavedDecks = 0;
  // one Collada shape (visual mesh + a Colmesh-1 collision copy), origin-relative
  // A chunk builds the triangles whose middle is in its core and leaves the rest to its neighbours: a viaduct across a
  // seam is then one model a side, meeting at the seam, where each chunk used to keep its whole part (both reach a
  // margin into the other: two decks, piers and girders in the same place, their textures flickering through each
  // other). A bridge all in a neighbour's core comes out empty here and is left out.
  const owns = exportState.chunkOwns;
  let trianglesLeft = 0; let trianglesKept = 0; let modelsLeft = 0;
  const ownPart = (pos, uvs) => {
    if (!owns) return { pos, uvs };
    const n = pos.length / 9; const keep = new Uint8Array(n); let k = 0;
    for (let t = 0; t < n; t++) {
      const o = t * 9;
      if (owns((pos[o] + pos[o + 3] + pos[o + 6]) / 3, (pos[o + 1] + pos[o + 4] + pos[o + 7]) / 3)) { keep[t] = 1; k++; }
    }
    trianglesKept += k; trianglesLeft += n - k;
    if (k === n) return { pos, uvs };
    if (!k) { modelsLeft++; return { pos: [], uvs: [] }; }
    const p2 = new Float32Array(k * 9); const u2 = new Float32Array(k * 6); let w = 0;
    for (let t = 0; t < n; t++) {
      if (!keep[t]) continue;
      for (let q = 0; q < 9; q++) p2[w * 9 + q] = pos[t * 9 + q];
      for (let q = 0; q < 6; q++) u2[w * 6 + q] = uvs[t * 6 + q];
      w++;
    }
    return { pos: p2, uvs: u2 };
  };
  const toDae = ({ positions: allPos, uvs: allUvs }, origin, material = BRIDGE_MATERIAL) => {
    if (!allPos.length) return null;
    const { pos, uvs } = ownPart(allPos, allUvs);
    if (!pos.length) return null;
    const positions = Float32Array.from(pos, (v, k) => v - origin[k % 3]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ name: material }));
    mesh.name = 'bridge_deck';
    const colGeo = new THREE.BufferGeometry();
    colGeo.setAttribute('position', new THREE.BufferAttribute(positions.slice(), 3));
    colGeo.name = 'Colmesh-1';
    const collision = new THREE.Mesh(colGeo, new THREE.MeshBasicMaterial({ name: material }));
    collision.name = 'Colmesh-1';
    const base00 = new THREE.Group();
    base00.name = 'base00';
    const start01 = new THREE.Group();
    start01.name = 'start01';
    start01.add(mesh);
    start01.add(collision);
    base00.add(start01);
    base00.updateMatrixWorld(true);
    const result = new ColladaExporter().parse(base00, undefined, { version: '1.4.1', upAxis: 'Z_UP' });
    geo.dispose();
    colGeo.dispose();
    return result?.data || null;
  };
  for (let i = 0; i < decks.length; i++) {
    const deck = decks[i];
    // (the progress card's line, and the window's thread back, every few decks)
    if (onDeck && i % 8 === 0) await onDeck(i, decks.length);
    const g = buildDeckGeometry(deck, { groundAt, roadLines, groundRoads, neighbours: decks.filter((d) => d !== deck).flatMap((d) => d.parts) });
    if (!g.positions.length) continue;
    // its style (bridgeStyles.js): steel, concrete and stone apart
    // (a movable span is drawn on a deck of no other style too)
    const style = deck.style || deck.movableSpans?.length ? buildStyleGeometry(deck, { groundAt, newBuilder: newBridgeBuilder, depthOf: deckDepthOf }) : null;
    const pts = deck.parts.flatMap((p) => p.xy.map(([x, y], k) => [x, y, p.z[k]]));
    const origin = [
      Math.round(pts.reduce((n, p) => n + p[0], 0) / pts.length * 100) / 100,
      Math.round(pts.reduce((n, p) => n + p[1], 0) / pts.length * 100) / 100,
      Math.round(Math.min(...pts.map((p) => p[2])) * 100) / 100,
    ];
    // the road surface and the rest (parapets, sides, girders, piers) apart:
    // decals clip onto the first only
    const data = toDae(g.sides, origin);
    // (an unpaved road's deck: every part of it a track or an unpaved surface)
    const roadParts = deck.parts.filter((p) => !p.rail);
    const unpavedDeck = roadParts.length > 0 && roadParts.every((p) => p.osm?.highway === 'track' || UNPAVED_SURFACES.has(String(p.osm?.surface || '').toLowerCase()));
    if (unpavedDeck) unpavedDecks++;
    // (a railway's deck is not iced: its top is under the ballast)
    const iced = winter && ice && roadParts.length > 0;
    if (iced) icedDecks++;
    const deckData = toDae(g.top, origin, iced ? BRIDGE_ICE_MATERIAL : unpavedDeck ? BRIDGE_DIRT_MATERIAL : BRIDGE_MATERIAL);
    if (winter) for (const seg of g.parapetTops || []) { if (!owns || owns((seg[0][0] + seg[1][0]) / 2, (seg[0][1] + seg[1][1]) / 2)) parapetTops.push({ deck: i, seg }); }
    const extras = [];
    // its tower houses' piers (bridgeTowers.js)
    if (deck.towers?.length) {
      const tb = newBridgeBuilder();
      towerPierGeometry(tb, deck.towers, groundAt);
      const d = tb.pos.length ? toDae({ positions: tb.pos, uvs: tb.uv }, origin, BRIDGE_MATERIAL) : null;
      if (d) extras.push({ kind: 'towers', data: d, triangles: tb.pos.length / 9 });
    }
    if (style) {
      for (const [kind, b, material] of [['steel', style.steel, steelMaterial(deck.style?.paint || deck.parts.find((p) => p.paint)?.paint || '')], ['struct', style.concrete, BRIDGE_MATERIAL], ['stone', style.stone, BRIDGE_STONE_MATERIAL], ['cables', style.cable, steelMaterial('black')]]) {
        if (!b.pos.length) continue;
        const d = toDae({ positions: b.pos, uvs: b.uv }, origin, material);
        if (d) extras.push({ kind, data: d, triangles: b.pos.length / 9 });
      }
    }
    if (data || deckData) out.push({ key: `b${String(i + 1).padStart(3, '0')}`, origin, data, deckData, extras, style: deck.style || null, triangles: g.positions.length / 9 + extras.reduce((n, e) => n + e.triangles, 0) });
  }
  // other road surfaces built as decks are (a dam's crest top, services/dams.js):
  // the road decals clip onto them
  tops.forEach((g, i) => {
    if (!g.positions.length) return;
    let x = 0; let y = 0; let zMin = Infinity; const n = g.positions.length / 3;
    for (let k = 0; k < g.positions.length; k += 3) { x += g.positions[k]; y += g.positions[k + 1]; zMin = Math.min(zMin, g.positions[k + 2]); }
    const origin = [Math.round((x / n) * 100) / 100, Math.round((y / n) * 100) / 100, Math.round(zMin * 100) / 100];
    const deckData = toDae(g, origin);
    if (deckData) out.push({ key: `dam${String(i + 1).padStart(2, '0')}`, origin, data: null, deckData, extras: [], style: null, triangles: n / 3 });
  });
  if (owns) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Chunk: bridge models keep the triangles whose middle is in its core: ${trianglesKept} kept, ${trianglesLeft} left to the neighbouring chunks (${modelsLeft} model part(s) left whole).`);
  if (winter) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Winter Wonderland: ${icedDecks} of ${decks.length} bridge deck(s) iced over (ground model ICE; a railway's deck is not), ${parapetTops.length} stretch(es) of parapet kept for strings of lights.`);
  out.parapetTops = parapetTops;
  if (decks.length) console.log(`${BEAMNG_EXPORT_SERVICE_LOG} Bridge deck tops: ${unpavedDecks} of ${decks.length} under an unpaved road (compacted earth); the rest concrete under their road's surface.`);
  return out;
}

// A railway's track as Collada shapes, one per tile (railTrack.js): a mesh per
// material and a Colmesh-1 of the ballast and the rails' tops.
function railTileDae(tile) {
  const origin = tile.origin;
  const rel = (pos) => Float32Array.from(pos, (v, k) => v - origin[k % 3]);
  const base00 = new THREE.Group();
  base00.name = 'base00';
  const start01 = new THREE.Group();
  start01.name = 'start01';
  const disposables = [];
  for (const [material, part] of Object.entries(tile.parts)) {
    if (!part.pos.length) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(rel(part.pos), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(part.uv), 2));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ name: material }));
    mesh.name = `track_${material.replace(/^mapng_rail_/, '')}`;
    start01.add(mesh);
    disposables.push(geo);
  }
  if (tile.collision.pos.length) {
    const colGeo = new THREE.BufferGeometry();
    colGeo.setAttribute('position', new THREE.BufferAttribute(rel(tile.collision.pos), 3));
    colGeo.name = 'Colmesh-1';
    const collision = new THREE.Mesh(colGeo, new THREE.MeshBasicMaterial({ name: RAIL_MATERIALS.ballast }));
    collision.name = 'Colmesh-1';
    start01.add(collision);
    disposables.push(colGeo);
  }
  base00.add(start01);
  base00.updateMatrixWorld(true);
  const result = new ColladaExporter().parse(base00, undefined, { version: '1.4.1', upAxis: 'Z_UP' });
  for (const g of disposables) g.dispose();
  return result?.data || null;
}

/**
 * The railways of a solved structure graph built for the level: track tiles
 * as Collada shapes, the level crossings' surfaces and the street trams as
 * DecalRoads (the game's tram-rail decal), and the counts for the report.
 */
export function buildLevelRailways(sg, terrainData, squareSize, levelName) {
  const segs = sg.railSegments || [];
  const tagsOf = (e) => segs[e.seg]?.tags || {};
  const track = buildTrackGeometry(sg, { tagsOf, owns: exportState.chunkOwns });
  const daes = [];
  for (const tile of track.tiles) {
    const data = railTileDae(tile);
    if (data) daes.push({ key: tile.key, origin: tile.origin, data, triangles: tile.triangles });
  }
  // (the tram texture repeats every 4 m along the rails, as the game's own levels lay it: stretched to 40 m its
  // wear marks smeared into long blotches)
  const props = { renderPriority: 3, textureLength: 4, breakAngle: 1, detail: DECAL_ROAD_DETAIL };
  const decals = [];
  crossingDecals(sg, { tagsOf }).forEach((c, i) => {
    const d = makeRoadDecal(c.nodes, `rail_crossing_${i + 1}`, 'railways', props, TRAMLINE_MATERIAL.name);
    if (d) decals.push(d);
  });
  // trams in their streets: the railway features left out of the graph
  const built = new Set(segs.filter((s) => s.rail).map((s) => s.sourceFeature?.id));
  const toXY = (p) => geoToWorldPoint(p.lat, p.lng, terrainData, squareSize, 0);
  const underground = undergroundRailIds(terrainData.osmFeatures || [], terrainData.bounds);
  const street = (terrainData.osmFeatures || []).filter((f) => f?.type === 'railway' && !built.has(f.id) && !underground.has(f.id)
    && ['tram', 'light_rail'].includes(railKindOf(f.tags)) && f.geometry?.length >= 2);
  let streetTramM = 0;
  streetTramDecals(street.map((f) => ({ xy: f.geometry.map(toXY), tags: f.tags || {} })), (x, y) => getTerrainHeightAtWorldXY(x, y, terrainData, squareSize))
    .forEach((t, i) => {
      for (let k = 1; k < t.nodes.length; k++) streetTramM += fastHypot(t.nodes[k][0] - t.nodes[k - 1][0], t.nodes[k][1] - t.nodes[k - 1][1]);
      const d = makeRoadDecal(t.nodes, `rail_tram_${i + 1}`, 'railways', props, TRAMLINE_MATERIAL.name);
      if (d) decals.push(d);
    });
  // (the track bed's lines, for what keeps off it: trees, bushes, rocks)
  // (and each point's solved height: a platform beside the track stands over it, platforms.js)
  const lines = sg.edges.map((e, k) => (e.rail ? { points: Array.from(e.s, (_, i) => [e.x[i], e.y[i]]), half: e.half + 1, bridge: !!e.bridge, z: sg.profile?.z?.[k] ? Array.from(sg.profile.z[k]) : null } : null)).filter(Boolean);
  return {
    tiles: track.tiles, daes, decals, lines,
    stats: { ...railwayStats(sg, segs), ...track.stats, crossings: (sg.railCrossings || []).length + (sg.railUnjoined || []).length, streetTramKm: Math.round(streetTramM / 10) / 100, streetTramLines: street.length, levelName },
  };
}

export const TUNNEL_MATERIAL = 'mapng_tunnel_concrete';

/** Tunnel lining / headwall concrete (the bridges' shared plain concrete). */
export function getTunnelMaterialDefs() {
  const bridge = getBridgeMaterialDefs()[BRIDGE_MATERIAL];
  return { [TUNNEL_MATERIAL]: { ...bridge, name: TUNNEL_MATERIAL, mapTo: TUNNEL_MATERIAL } };
}

/**
 * Tunnel structures as Collada shapes: each tube piece and each portal
 * (headwall + wingwalls) its own object, origin at its centre (lowest z):
 * visual mesh + a Colmesh-1 collision copy.
 * Returns [{ key, tunnel, part, origin, data, triangles }].
 */
export function generateTunnelDAEs(tunnels) {
  const out = [];
  const write = (t, part, { pos, uv }) => {
    if (!pos.length) return;
    const origin = [0, 1, 2].map((a) => {
      let lo = Infinity; let hi = -Infinity;
      for (let k = a; k < pos.length; k += 3) { lo = Math.min(lo, pos[k]); hi = Math.max(hi, pos[k]); }
      return Math.round((a === 2 ? lo : (lo + hi) / 2) * 100) / 100;
    });
    const positions = Float32Array.from(pos, (v, k) => v - origin[k % 3]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(Float32Array.from(uv), 2));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ name: TUNNEL_MATERIAL }));
    mesh.name = `tunnel_${part}`;
    const colGeo = new THREE.BufferGeometry();
    colGeo.setAttribute('position', new THREE.BufferAttribute(positions.slice(), 3));
    colGeo.name = 'Colmesh-1';
    const collision = new THREE.Mesh(colGeo, new THREE.MeshBasicMaterial({ name: TUNNEL_MATERIAL }));
    collision.name = 'Colmesh-1';
    const base00 = new THREE.Group();
    base00.name = 'base00';
    const start01 = new THREE.Group();
    start01.name = 'start01';
    start01.add(mesh);
    start01.add(collision);
    base00.add(start01);
    base00.updateMatrixWorld(true);
    const result = new ColladaExporter().parse(base00, undefined, { version: '1.4.1', upAxis: 'Z_UP' });
    if (result?.data) out.push({ key: `${t.key}_${part}`, tunnel: t.key, part, origin, data: result.data, triangles: pos.length / 9 });
    geo.dispose();
    colGeo.dispose();
  };
  for (const t of tunnels) {
    buildTubeGeometry(t).forEach((piece, i) => write(t, `tube${i + 1}`, piece));
    for (const [k, end, on] of [['a', 'S', t.portals[0]], ['b', 'N', t.portals[1]]]) {
      if (!on) continue;
      const g = buildPortalGeometry(t, end);
      write(t, `portal_${k}`, g);
      // (terrain shaping off: the apron in front of the face, which takes the road decal)
      if (g.apron?.pos.length) write(t, `apron_${k}`, g.apron);
    }
    const windows = buildWindowGeometry(t);
    if (windows) write(t, 'windows', windows);
  }
  return out;
}

// Tunnel lights over the whole level, at most (spaced out beyond it).

/**
 * The 'tunnels' MissionGroup tree: a SimGroup per tunnel holding its
 * structure objects, its lights + fixtures, and its Zones / Portals /
 * ambience. { items, lightCount, zoneCount }.
 */
export function buildTunnelGroups(tunnels, daes, levelName) {
  const total = tunnels.reduce((n, t) => n + t.tubeLength, 0);
  const lightSpacing = Math.max(LIGHT_SPACING_M, total / exportState.caps.tunnelLights);
  const items = [];
  let lightCount = 0;
  let zoneCount = 0;
  for (const t of tunnels) {
    const group = `tunnel_${t.key}`;
    const { lights, zones, lightCount: nl, zoneCount: nz } = buildTunnelObjects(t, group, generatePersistentId, { lightSpacing });
    t.lights = nl;
    t.zones = nz;
    lightCount += nl;
    zoneCount += nz;
    const structure = daes.filter((d) => d.tunnel === t.key).map((d) => ({
      __parent: group,
      class: 'TSStatic',
      name: `${group}_${d.part}`,
      persistentId: generatePersistentId(),
      position: d.origin,
      shapeName: `/levels/${levelName}/map_assets/custom_assets/tunnels/tunnel_${d.key}.dae`,
      collisionType: 'Collision Mesh',
      // roads ride the tube floors; a portal is all walls, which a road decal
      // clipped over objects above them (a ramp on a bridge) smears down
      ...(d.part.startsWith('portal') || d.part === 'windows' ? { decalType: 'None' } : {}),
      prebuildCollisionData: 0,
      useInstanceRenderData: true,
    }));
    items.push({
      class: 'SimGroup', name: group, persistentId: generatePersistentId(), __parent: 'tunnels',
      __items: [
        ...structure,
        { class: 'SimGroup', name: `${group}_lights`, persistentId: generatePersistentId(), __parent: group, __items: lights },
        { class: 'SimGroup', name: `${group}_zones`, persistentId: generatePersistentId(), __parent: group, __items: zones },
      ],
    });
  }
  return { items, lightCount, zoneCount, lightSpacing };
}
