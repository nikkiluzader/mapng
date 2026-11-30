<template>
  <!-- The 2D preview: the generated area flat, under the base texture chosen
       for the export, with what will be built drawn over it in its group's
       colour (faint where switched off). Pan, zoom, hover a feature. -->
  <div class="relative w-full h-full bg-gray-200 dark:bg-gray-900">
    <div ref="mapEl" class="absolute inset-0" />

    <div class="absolute top-4 left-4 z-[500] w-60 space-y-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white/95 dark:bg-gray-800/95 backdrop-blur p-3 shadow-lg text-xs text-gray-700 dark:text-gray-200">
      <label class="flex items-center justify-between gap-2" :class="terrainView === 'normal' && cloudView === 'off' ? '' : 'opacity-50'">
        <span>{{ t('preview2d.texture') }}</span>
        <select v-model="texture" :disabled="terrainView !== 'normal' || cloudView !== 'off'" :class="SELECT_XS">
          <option v-for="o in textureOptions" :key="o.id" :value="o.id">{{ o.label }}</option>
        </select>
      </label>
      <!-- the land's photo, or its shape (as the 3D preview's terrain view) -->
      <div class="flex gap-1 p-1 rounded-lg bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700" role="radiogroup" :aria-label="t('preview.terrainView')">
        <button
          v-for="v in TERRAIN_VIEWS" :key="v" type="button" role="radio" :aria-checked="terrainView === v"
          class="flex-1 rounded px-1 py-1 text-caption transition-colors"
          :class="terrainView === v ? 'bg-brand text-white shadow-sm font-medium' : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-white dark:hover:bg-gray-700'"
          @click="terrainView = v"
        >{{ t(`preview.view_${v}`) }}</button>
      </div>
      <div v-if="terrainView === 'slope'" class="space-y-0.5">
        <div class="flex h-2 rounded overflow-hidden"><div v-for="b in SLOPE_BANDS" :key="b.deg" class="flex-1" :style="{ background: b.color }" /></div>
        <div class="flex text-micro text-gray-500 dark:text-gray-400"><span v-for="b in SLOPE_BANDS" :key="b.deg" class="flex-1">{{ b.deg }}°</span></div>
      </div>
      <div v-else-if="terrainView === 'elevation'" class="space-y-0.5">
        <div class="h-2 rounded" :style="{ background: `linear-gradient(to right, ${ELEVATION_RAMP.join(', ')})` }" />
        <div class="flex justify-between text-micro text-gray-500 dark:text-gray-400"><span>{{ Math.round(terrainData.minHeight) }} m</span><span>{{ Math.round(terrainData.maxHeight) }} m</span></div>
      </div>
      <!-- an uploaded point cloud, seen from above in place of the texture: its classes, or how bright its laser
           returns are (paint and signs). The map data can stay drawn over it, to compare -->
      <div v-if="hasCloud" class="space-y-1" data-testid="preview2d-cloud">
        <div class="flex items-center gap-2">
          <span class="shrink-0">{{ t('preview2d.cloud') }}</span>
          <div class="flex flex-1 gap-1 p-0.5 rounded-lg bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700" role="radiogroup" :aria-label="t('preview2d.cloud')">
            <button
              v-for="v in CLOUD_VIEWS" :key="v" type="button" role="radio" :aria-checked="cloudView === v" :data-testid="`preview2d-cloud-${v}`"
              class="flex-1 rounded px-1 py-0.5 text-caption transition-colors"
              :class="cloudView === v ? 'bg-brand text-white shadow-sm font-medium' : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-white dark:hover:bg-gray-700'"
              @click="cloudView = v"
            >{{ t(`preview2d.cloud_${v}`) }}</button>
          </div>
        </div>
        <ul v-if="cloudView === 'classes'" class="grid grid-cols-2 gap-x-2 gap-y-0.5">
          <li v-for="c in cloudLegend" :key="c.code" class="flex items-center gap-1.5 min-w-0">
            <span class="w-2.5 h-2.5 rounded-sm shrink-0" :style="{ background: c.colour }" />
            <span class="truncate text-caption">{{ c.label }}</span>
          </li>
        </ul>
        <p v-else-if="cloudView === 'intensity'" class="text-micro text-gray-500 dark:text-gray-400">{{ t('preview2d.cloudIntensityHint') }}</p>
      </div>
      <label class="flex items-center justify-between gap-2 cursor-pointer">
        <span>{{ t('preview.contours', { m: contourStep }) }}</span>
        <input type="checkbox" v-model="showContours" :class="CHECKBOX" />
      </label>
      <!-- the export's backdrop: the eight tiles around the map, as satellite imagery -->
      <label v-if="hasBackdrop" class="flex items-center justify-between gap-2 cursor-pointer">
        <span>{{ t('preview2d.backdrop') }}</span>
        <input type="checkbox" v-model="showBackdrop" :class="CHECKBOX" />
      </label>
      <label class="flex items-center justify-between gap-2 cursor-pointer">
        <span>{{ t('preview2d.features') }}</span>
        <input type="checkbox" v-model="colourMap" :class="CHECKBOX" :disabled="!hasFeatures" />
      </label>
      <p v-if="!hasFeatures" class="text-caption text-amber-700 dark:text-amber-300">{{ t('preview2d.noFeatures') }}</p>
      <ul v-else-if="colourMap" class="space-y-0.5 pt-1 border-t border-gray-100 dark:border-gray-700/60">
        <li v-for="g in legend" :key="g.id" class="flex items-center gap-1.5 min-w-0" :class="g.on ? '' : 'opacity-40'">
          <span class="w-2.5 h-2.5 rounded-sm shrink-0" :style="{ background: g.colour }" />
          <span class="truncate text-caption">{{ g.label }}</span>
        </li>
      </ul>
      <p class="text-micro text-gray-500 dark:text-gray-400">{{ t('preview2d.hint') }}</p>
      <!-- what was downloaded for it: coarser than the map's own picture unless asked otherwise -->
      <p v-if="hasBackdrop && showBackdrop && backdropStatus === 'ready' && store.backdropImagery?.metresPerPixel && store.backdropSource === 'global30m'" class="text-micro text-gray-500 dark:text-gray-400">
        {{ t('preview2d.backdropQuality', { quality: t(`exportPanel.ui.backdropImagery_${store.backdropImagery.quality}`), mpp: store.backdropImagery.metresPerPixel.toFixed(1) }) }}
      </p>
      <p v-if="hasBackdrop && showBackdrop && backdropStatus !== 'ready'" class="text-micro text-gray-500 dark:text-gray-400" role="status">
        {{ backdropStatus === 'downloading' ? t('preview2d.backdropDownloading', { pct: backdropProgress })
          : backdropStatus === 'loading' ? t('preview2d.backdropLoading')
            : backdropStatus === 'failed' ? t('preview2d.backdropFailed') : t('preview2d.backdropWaiting') }}
      </p>
    </div>

    <div class="absolute bottom-4 right-4 z-[500] flex items-center gap-2">
      <!-- something looks off in the map data: straight to the editor, where the view is -->
      <button
        type="button"
        class="rounded-lg border border-gray-200 dark:border-gray-700 bg-white/95 dark:bg-gray-800/95 px-3 py-1.5 text-xs font-medium text-teal-700 hover:text-teal-900 dark:text-teal-300 dark:hover:text-teal-200 shadow"
        :title="t('map.editInOsm')"
        @click="openInOsm"
      >{{ t('map.editInOsm') }}</button>
      <button
        type="button"
        class="rounded-lg border border-gray-200 dark:border-gray-700 bg-white/95 dark:bg-gray-800/95 px-3 py-1.5 text-xs text-gray-700 dark:text-gray-200 shadow hover:text-brand"
        @click="fit"
      >{{ t('preview2d.fit') }}</button>
    </div>

    <div
      v-if="hover"
      class="pointer-events-none absolute z-[600] max-w-xs rounded bg-gray-900/90 px-2 py-1 text-xs text-white shadow"
      :style="{ left: `${hover.x + 14}px`, top: `${hover.y + 14}px` }"
    >
      <div class="flex items-center gap-1.5 font-semibold">
        <span class="w-2 h-2 rounded-sm" :style="{ background: hover.colour }" />{{ hover.title }}
      </div>
      <div v-if="hover.name" class="opacity-90">{{ hover.name }}</div>
      <div class="opacity-75">{{ hover.on ? t('preview2d.built') : t('preview2d.notBuilt') }}</div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, toRaw } from 'vue';
import { useI18n } from 'vue-i18n';
import { CHECKBOX, SELECT_XS } from '../base/controlStyles.js';
import L from 'leaflet';
import { squareOfDrag } from '../../services/modelArea.js';
import { frameUV, frameLatLngAt, metresPerDegree } from '../../services/mapFrame.js';
import { turnedOverlayLayout } from '../../services/turnedOverlay.js';
import { footprintMaskPixels } from '../../services/batchShape.js';
import 'leaflet/dist/leaflet.css';
import { attachContentLayer } from './contentLayer.js';
import { useMainStore } from '../../stores/mainStore';
import { useBaseTexture } from '../../composables/useBaseTexture.js';
import { colourMap, effectiveOff } from '../../composables/useBuildContent.js';
import { CONTENT_GROUPS, ROAD_CLASS_IDS } from '../../services/buildContent.js';
import { GROUP_COLOURS } from '../../services/buildContentColours.js';
import { terrainView, showContours } from '../../composables/useTerrainView.js';
import { TERRAIN_VIEWS, SLOPE_BANDS, ELEVATION_RAMP, contourInterval } from '../three/terrainView.js';
import { sampleHeights, shadeTerrain, contourPixels } from '../../services/terrainView2d.js';
import { POSITIONS, getAdjacentBounds } from '../../services/surroundingTiles.js';
import { POINT_CLASS_KEYS, POINT_CLASS_COLOURS, POINT_CLASS_OTHER, POINT_CLASS_HIDDEN, classPixels, intensityPixels } from '../../services/pointClasses.js';

const props = defineProps({ terrainData: { type: Object, required: true } });
const { t } = useI18n({ useScope: 'global' });
const store = useMainStore();
const { baseTexture, setBaseTexture } = useBaseTexture();

const mapEl = ref(null);
const hover = ref(null);
let map = null; let overlay = null; let content = null; let outline = null;

const td = () => toRaw(props.terrainData);
const hasFeatures = computed(() => !!props.terrainData?.osmFeatures?.length);
const off = computed(() => effectiveOff(store.advancedMode));

// the textures this terrain has, in the export panel's words
const urlOf = (kind) => {
  const d = td(); if (!d) return null;
  const canvasUrl = (c) => { try { return c?.toDataURL ? c.toDataURL('image/jpeg', 0.9) : null; } catch { return null; } };
  if (kind === 'game') return d.gameTextureUrl || canvasUrl(d.gameTextureCanvas);
  if (kind === 'hybrid') return d.hybridTextureUrl || canvasUrl(d.hybridTextureCanvas);
  if (kind === 'satellite') return d.satelliteTextureUrl || null;
  if (kind === 'osm') return d.osmTextureUrl || null;
  return null;
};
const textureOptions = computed(() => {
  void store.textureRevision; void store.texturesMade;
  return [
    { id: 'game', label: t('exportPanel.gameTexture') },
    { id: 'hybrid', label: t('exportPanel.satelliteHybrid') },
    { id: 'satellite', label: t('exportPanel.satellite') },
    { id: 'osm', label: t('exportPanel.osm') },
  // (a painted texture is offered when the terrain has it or has the map data to paint it from: Generate paints
  // only the chosen ground texture, and any other is painted when it is first picked, services/textureOnDemand.js)
  ].filter((o) => !!urlOf(o.id) || (o.id !== 'satellite' && hasFeatures.value)).concat([{ id: 'none', label: t('exportPanel.none') }]);
});
// (shared with the export panel and the 3D preview; 'painted' shows the texture it was painted on)
const texture = computed({
  get: () => {
    void store.texturesMade;   // (a texture picked before it was painted: shown once it is)
    const want = baseTexture.value === 'painted' ? (td()?.paintedTextureSource || 'hybrid') : baseTexture.value;
    if (want === 'none' || urlOf(want)) return want;
    return textureOptions.value[0]?.id || 'none';
  },
  set: (v) => setBaseTexture(v),
});

// (an uploaded point cloud's own views: services/lazWorker.js builds the grids at Generate)
const CLOUD_VIEWS = ['off', 'classes', 'intensity'];
const cloudView = ref('off');
const hasCloud = computed(() => !!props.terrainData?.pointPreview);
const cloudLegend = computed(() => (props.terrainData?.pointLayers?.classes || [])
  .filter((c) => !POINT_CLASS_HIDDEN.has(c.code))
  .map((c) => ({ code: c.code, colour: POINT_CLASS_COLOURS[c.code] || POINT_CLASS_OTHER, label: POINT_CLASS_KEYS[c.code] ? t(`upload.layerClass.${POINT_CLASS_KEYS[c.code]}`) : t('upload.layerClass.other', { code: c.code }) })));
let cloudCanvas = null; let cloudFor = '';

const legend = computed(() => CONTENT_GROUPS.map((g) => ({
  id: g.id, colour: GROUP_COLOURS[g.id], label: t(`build.group_${g.id}`),
  on: g.items.some((it) => !off.value.includes(it.id)),
})));

const bounds = () => { const b = td()?.bounds; return b ? L.latLngBounds([b.south, b.west], [b.north, b.east]) : null; };
// The 3D model's area on the map (the export panel's Area: a square picked here by a drag).
const AREA_STYLE = { color: '#ff6600', weight: 2, dashArray: '6 4', fill: true, fillColor: '#ff6600', fillOpacity: 0.08, interactive: false };
let areaLayer = null; let dragFrom = null; let dragLayer = null;
const toSample = (ll) => { const d = td(); const q = frameUV(d.bounds, ll.lat, ll.lng); return { c: q.u * d.width, r: q.v * d.height }; };
const areaBounds = (a) => { const d = td(); const b = d.bounds; const lng = (c) => b.west + (c / d.width) * (b.east - b.west); const lat = (r) => b.north - (r / d.height) * (b.north - b.south); return L.latLngBounds([lat(a.r0 + a.size), lng(a.c0)], [lat(a.r0), lng(a.c0 + a.size)]); };
const drawArea = () => {
  if (areaLayer) { map?.removeLayer(areaLayer); areaLayer = null; }
  if (map && td() && store.modelArea) areaLayer = L.rectangle(areaBounds(store.modelArea), AREA_STYLE).addTo(map);
};
const applyPicking = () => {
  if (!map) return;
  if (store.modelAreaPicking) map.dragging.disable(); else map.dragging.enable();
  map.getContainer().style.cursor = store.modelAreaPicking ? 'crosshair' : '';
};
watch(() => store.modelArea, drawArea);
watch(() => store.modelAreaPicking, applyPicking);

// (clear of the panel on the left and the view tabs along the top)
const fit = () => { const b = bounds(); if (map && b) map.fitBounds(b, { paddingTopLeft: [264, 72], paddingBottomRight: [24, 24], animate: false }); };

// The backdrop (the export's "Include backdrop"): the eight tiles around the
// map, as the export's data step downloaded them (services/exportData.js):
// each tile's own satellite picture, or its terrain in the view chosen. Read
// back from the cache once that step is done; nothing is fetched for the
// preview. Until then the tiles' outlines, and how the download is going.
const hasBackdrop = computed(() => !!store.backdropSource && store.backdropSource !== 'off');
const readBackdropPref = () => { try { return localStorage.getItem('mapng_preview2d_backdrop') !== 'false'; } catch { return true; } };
const showBackdrop = ref(readBackdropPref());
watch(showBackdrop, (v) => { try { localStorage.setItem('mapng_preview2d_backdrop', String(v)); } catch { /* not kept */ } });
const ringBounds = () => {
  const b = td()?.bounds; if (!b) return null;
  const lat = b.north - b.south; const lng = b.east - b.west;
  return L.latLngBounds([b.south - lat, b.west - lng], [b.north + lat, b.east + lng]);
};
const backdropStatus = ref('idle');     // idle | waiting | downloading | loading | ready | failed
const backdropProgress = ref(0);
let backdropTiles = null; let backdropKey = '';
let backdropGroup = null; let dataApi = null; let offData = null; let loadTicket = 0;
const BACKDROP_VIEW_PX = 512;            // (a tile's terrain view, a side)
const tileLayer = (pos, tile) => {
  const tb = L.latLngBounds([tile.bounds.south, tile.bounds.west], [tile.bounds.north, tile.bounds.east]);
  const opts = { interactive: false, pane: 'mapngBackdrop', className: 'mapng-preview2d-backdrop' };
  if (terrainView.value !== 'normal' && tile.heightMap && tile.width > 1) {
    const d = td(); const metres = ((tile.bounds.north - tile.bounds.south) * 111320) / tile.height;
    const s = sampleHeights(tile.heightMap, tile.width, tile.height, metres, BACKDROP_VIEW_PX);
    // (heights on the map's own scale: one ramp across the map and its surroundings)
    const pixels = shadeTerrain(s, terrainView.value, { minHeight: Number(d?.minHeight) || 0, maxHeight: Number(d?.maxHeight) || 1 });
    return new CanvasOverlay(canvasOf(pixels, s.w, s.hgt), tb, opts);
  }
  return tile.satelliteDataUrl ? L.imageOverlay(tile.satelliteDataUrl, tb, opts) : null;
};
const drawBackdrop = () => {
  if (!map) return;
  if (backdropGroup) { map.removeLayer(backdropGroup); backdropGroup = null; }
  const b = td()?.bounds; const ring = ringBounds(); const area = bounds();
  const on = hasBackdrop.value && showBackdrop.value && !!b && !!ring;
  if (area) {
    // (no further out than the whole of what is shown, with a margin)
    const extent = on ? ring : area;
    map.setMaxBounds(extent.pad(0.5));
    map.setMinZoom(Math.max(1, map.getBoundsZoom(extent.pad(0.25)) - 0.5));
  }
  if (!on) return;
  const layers = [];
  for (const pos of POSITIONS) {
    const tile = backdropTiles?.[pos.key];
    const layer = tile ? tileLayer(pos.key, tile) : null;
    if (layer) layers.push(layer);
    const t = getAdjacentBounds(b, pos.key);
    layers.push(L.rectangle([[t.south, t.west], [t.north, t.east]], { color: tile ? '#ffffff' : '#6b7280', weight: 1, opacity: 0.7, dashArray: '4 4', fill: !tile, fillColor: '#9ca3af', fillOpacity: 0.12, interactive: false, pane: 'mapngBackdrop' }));
  }
  backdropGroup = L.layerGroup(layers).addTo(map);
};
// where the data step is with the backdrop, and its tiles once it is done
const syncBackdrop = async () => {
  const d = td(); const opts = store.exportDataOptions;
  if (!hasBackdrop.value || !d || !opts) { backdropTiles = null; backdropKey = ''; backdropStatus.value = 'idle'; drawBackdrop(); return; }
  dataApi = dataApi || await import('../../services/exportData.js');
  if (!offData) offData = dataApi.onExportDataChange(() => { syncBackdrop(); });
  const needs = dataApi.exportDataNeeds(d, opts);
  const st = dataApi.exportDataState(d, opts);
  if (!needs?.backdrop || !st) { backdropStatus.value = 'idle'; return; }
  if (needs.key !== backdropKey) { backdropTiles = null; backdropKey = needs.key; drawBackdrop(); }
  if (st.status === 'failed') { backdropStatus.value = 'failed'; return; }
  if (st.status !== 'done') { backdropStatus.value = st.status === 'running' ? 'downloading' : 'waiting'; backdropProgress.value = Math.round((st.fraction || 0) * 100); return; }
  if (backdropTiles || backdropStatus.value === 'loading') { if (backdropTiles) backdropStatus.value = 'ready'; return; }
  backdropStatus.value = 'loading';
  const ticket = ++loadTicket;
  try {
    const tiles = await dataApi.loadBackdropTiles(d, opts);
    if (ticket !== loadTicket || needs.key !== backdropKey) return;
    backdropTiles = tiles; backdropStatus.value = 'ready'; drawBackdrop();
  } catch (err) {
    console.warn('[2D preview] the backdrop could not be read back:', err?.message || err);
    if (ticket === loadTicket) backdropStatus.value = 'failed';
  }
};

// OpenStreetMap's editor on what the view shows (it edits from zoom 16 in)
const openInOsm = () => {
  const c = map ? map.getCenter() : bounds()?.getCenter();
  if (!c) return;
  const zoom = Math.max(16, Math.min(21, Math.round(map ? map.getZoom() : 17)));
  window.open(`https://www.openstreetmap.org/edit?editor=id#map=${zoom}/${c.lat.toFixed(6)}/${c.lng.toFixed(6)}`, '_blank', 'noopener,noreferrer');
};

// The Game texture from its own canvas, when it has one: a display copy (at
// most DISPLAY_MAX_PX a side) redrawn whenever the texture is repainted in
// place, which is every frame while the Satellite detail slider moves. An
// image overlay from a URL would need the texture encoded again each time.
const DISPLAY_MAX_PX = 2048;
// A turned level (refs/output/rotation-plan.md): its pictures are in the level's own frame, so an overlay is drawn at
// the map's own size round its centre and turned by its angle, not stretched over the north-up box round it.
const turnedOf = () => { const b = td()?.bounds; return b && b.angle && b.frame ? b : null; };
const TurnedMixin = {
  _turnedLayout() {
    const b = turnedOf(); if (!b || !this._map) return null;
    // (unrounded: the map's rounded layer points gave a wrong size between whole zoom steps, services/turnedOverlay.js)
    const map = this._map; const z = map.getZoom();
    const t = turnedOverlayLayout(b.frame, metresPerDegree(b.frame.lat).lng, (lat, lng) => map.project([lat, lng], z), map.getPixelOrigin());
    return { c: L.point(t.c.x, t.c.y), w: t.w, h: t.h, angle: b.angle };
  },
  _reset() {
    const t = this._turnedLayout();
    if (!t) { L.ImageOverlay.prototype._reset.call(this); return; }
    const el = this._image;
    el.style.width = `${t.w}px`; el.style.height = `${t.h}px`;
    el.style.transformOrigin = '50% 50%';
    L.DomUtil.setPosition(el, L.point(t.c.x - t.w / 2, t.c.y - t.h / 2));
    el.style.transform += ` rotate(${t.angle}deg)`;
  },
  _animateZoom(e) {
    const t = this._turnedLayout();
    if (!t) { L.ImageOverlay.prototype._animateZoom.call(this, e); return; }
    const scale = this._map.getZoomScale(e.zoom);
    const c = this._map._latLngToNewLayerPoint(L.latLng(turnedOf().frame.lat, turnedOf().frame.lng), e.zoom, e.center);
    const el = this._image;
    // (scaled and turned about the picture's own middle, which is carried to the centre's new place. Turned about its
    // top-left corner with the middle's offset, the picture swung off the map while the zoom ran)
    L.DomUtil.setTransform(el, L.point(c.x - t.w / 2, c.y - t.h / 2), scale);
    el.style.transformOrigin = '50% 50%';
    el.style.transform += ` rotate(${t.angle}deg)`;
  },
};
const TurnedImageOverlay = L.ImageOverlay.extend(TurnedMixin);
// (the outline: the turned square's corners on a turned level, else the box)
const outlineShape = (b, opts) => { const tb = turnedOf(); return tb ? L.polygon([[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => { const q = frameLatLngAt(tb, u, v); return [q.lat, q.lng]; }), opts) : L.rectangle(b, opts); };
const CanvasOverlay = TurnedImageOverlay.extend({
  _initImage() {
    const el = this._image = this._url;   // (a canvas element)
    L.DomUtil.addClass(el, 'leaflet-image-layer');
    if (this._zoomAnimated) L.DomUtil.addClass(el, 'leaflet-zoom-animated');
    if (this.options.className) L.DomUtil.addClass(el, this.options.className);
    el.onselectstart = L.Util.falseFn; el.onmousemove = L.Util.falseFn;
  },
});
let display = null; let shownKind = null;
const paintDisplay = () => {
  const source = td()?.gameTextureCanvas; if (!display || !source) return;
  const size = Math.min(DISPLAY_MAX_PX, source.width);
  if (display.width !== size) { display.width = size; display.height = size; }
  const ctx = display.getContext('2d');
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, size, size);
};

// The terrain views (relief, slope, height) and the contour lines, drawn from
// the heightmap (services/terrainView2d.js) at up to DISPLAY_MAX_PX a side.
const contourStep = computed(() => contourInterval((Number(props.terrainData?.maxHeight) || 0) - (Number(props.terrainData?.minHeight) || 0)));
let sampled = null; let sampledFor = null;
const heights = () => {
  const d = td(); if (!d?.heightMap || !(d.width > 1)) return null;
  if (sampledFor !== d.heightMap) { sampled = sampleHeights(d.heightMap, d.width, d.height, Number(d.processingMetersPerPixel) || 1, DISPLAY_MAX_PX); sampledFor = d.heightMap; }
  return sampled;
};
const canvasOf = (pixels, w, hgt, canvas) => {
  const c = canvas || document.createElement('canvas');
  if (c.width !== w || c.height !== hgt) { c.width = w; c.height = hgt; }
  c.getContext('2d').putImageData(new ImageData(pixels, w, hgt), 0, 0);
  return c;
};
let shadeCanvas = null; let contourCanvas = null; let contourOverlay = null;
const drawContours = () => {
  if (!map) return;
  const b = bounds(); const s = showContours.value ? heights() : null;
  if (contourOverlay) { map.removeLayer(contourOverlay); contourOverlay = null; }
  if (!s || !b) return;
  contourCanvas = canvasOf(contourPixels(s, contourStep.value, { light: terrainView.value === 'normal' && texture.value !== 'none' }), s.w, s.hgt, contourCanvas);
  contourOverlay = new CanvasOverlay(contourCanvas, b, { interactive: false, className: 'mapng-preview2d-contours', pane: 'mapngContours' }).addTo(map);
};

const drawTexture = () => {
  if (!map) return;
  const b = bounds(); if (!b) return;
  // (the point cloud from above, in place of the texture)
  const cloud = cloudView.value !== 'off' ? td()?.pointPreview : null;
  if (cloud) {
    if (overlay) { map.removeLayer(overlay); overlay = null; }
    const key = `${cloudView.value}:${cloud.w}x${cloud.h}`;
    if (cloudFor !== key || !cloudCanvas) {
      const px = cloudView.value === 'classes' ? classPixels(cloud.classes, cloud.w, cloud.h) : intensityPixels(cloud.intensity, cloud.w, cloud.h);
      cloudCanvas = canvasOf(px, cloud.w, cloud.h, cloudCanvas); cloudFor = key;
    }
    shownKind = `cloud:${cloudView.value}`;
    overlay = new CanvasOverlay(cloudCanvas, b, { interactive: false, className: 'mapng-preview2d-texture mapng-preview2d-cloud', pane: 'mapngTexture' }).addTo(map);
    if (!outline) outline = outlineShape(b, { color: '#f97316', weight: 1.5, fill: false, interactive: false }).addTo(map); else outline.setStyle({ fill: false });
    return;
  }
  // (a terrain view: the land's shape in place of its photo)
  const shape = terrainView.value !== 'normal' ? heights() : null;
  if (shape) {
    if (overlay) { map.removeLayer(overlay); overlay = null; }
    const d = td();
    shadeCanvas = canvasOf(shadeTerrain(shape, terrainView.value, { minHeight: Number(d.minHeight) || 0, maxHeight: Number(d.maxHeight) || 1 }), shape.w, shape.hgt, shadeCanvas);
    shownKind = `view:${terrainView.value}`;
    overlay = new CanvasOverlay(shadeCanvas, b, { interactive: false, className: 'mapng-preview2d-texture', pane: 'mapngTexture' }).addTo(map);
    if (!outline) outline = outlineShape(b, { color: '#f97316', weight: 1.5, fill: false, interactive: false }).addTo(map); else outline.setStyle({ fill: false });
    return;
  }
  const kind = texture.value;
  const fromCanvas = kind === 'game' && !!td()?.gameTextureCanvas;
  // (the same canvas overlay still up: only its pixels change)
  if (fromCanvas && overlay && shownKind === 'game:canvas') { paintDisplay(); return; }
  const url = kind === 'none' || fromCanvas ? null : urlOf(kind);
  if (overlay) { map.removeLayer(overlay); overlay = null; }
  shownKind = fromCanvas ? 'game:canvas' : kind;
  // (its own pane, under the features' canvas: Leaflet's overlay pane lies over it)
  const opts = { interactive: false, className: 'mapng-preview2d-texture', pane: 'mapngTexture' };
  if (fromCanvas) { display = display || document.createElement('canvas'); paintDisplay(); overlay = new CanvasOverlay(display, b, opts).addTo(map); }
  else if (url) overlay = new TurnedImageOverlay(url, b, opts).addTo(map);
  const shown = fromCanvas || !!url;
  if (!outline) outline = outlineShape(b, { color: '#f97316', weight: 1.5, fill: !shown, fillColor: '#9ca3af', fillOpacity: 0.25, interactive: false }).addTo(map);
  else outline.setStyle({ fill: !shown });
};

// A map of tiles or along a road covers only part of its box: the rest is dimmed, so the preview shows the shape
// that will be built (services/batchShape.js; the map's data is already cut to it at Generate).
const MASK_MAX_PX = 1024;
let maskLayer = null;
const drawMask = () => {
  if (!map) return;
  if (maskLayer) { map.removeLayer(maskLayer); maskLayer = null; }
  const d = td(); const b = bounds(); if (!d || !b) return;
  const k = Math.min(1, MASK_MAX_PX / Math.max(d.width, d.height));
  const mw = Math.max(1, Math.round(d.width * k)); const mh = Math.max(1, Math.round(d.height * k));
  const px = footprintMaskPixels(d, mw, mh); if (!px) return;
  maskLayer = new CanvasOverlay(canvasOf(px, mw, mh), b, { interactive: false, className: 'mapng-preview2d-mask', pane: 'mapngMask' }).addTo(map);
};

// what is under the cursor: the content layer's own hit test
let hoverRaf = 0;
const onMove = (e) => {
  if (hoverRaf) return;
  hoverRaf = requestAnimationFrame(() => {
    hoverRaf = 0;
    const hit = colourMap.value ? content?.hitTest(e.containerPoint) : null;
    if (!hit) { hover.value = null; return; }
    hover.value = {
      x: e.containerPoint.x, y: e.containerPoint.y,
      colour: GROUP_COLOURS[hit.group] || '#64748b',
      title: t(`build.item_${hit.item}`),
      name: hit.feature?.tags?.name || hit.feature?.tags?.ref || '',
      on: !off.value.includes(hit.item),
    };
  });
};

onMounted(() => {
  map = L.map(mapEl.value, { zoomControl: false, attributionControl: false, zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 90, maxZoom: 22, minZoom: 8, inertia: true });
  L.control.zoom({ position: 'bottomleft' }).addTo(map);
  map.createPane('mapngBackdrop').style.zIndex = '240';
  map.getPane('mapngBackdrop').style.pointerEvents = 'none';
  map.createPane('mapngTexture').style.zIndex = '250';
  map.createPane('mapngContours').style.zIndex = '260';
  map.getPane('mapngContours').style.pointerEvents = 'none';
  // (over the texture and the contours, under the drawn features: what is outside the picked shape, dimmed)
  map.createPane('mapngMask').style.zIndex = '270';
  map.getPane('mapngMask').style.pointerEvents = 'none';
  const b = bounds();
  if (b) fit();
  drawBackdrop();
  syncBackdrop();
  drawTexture();
  drawContours();
  drawMask();
  content = attachContentLayer(map, {
    getFeatures: () => td()?.osmFeatures || null,
    isShown: () => colourMap.value && hasFeatures.value,
    // (a road class shows as built only while Road surfaces is on too)
    isOn: (id) => !off.value.includes(id) && !(ROAD_CLASS_IDS.includes(id) && off.value.includes('roadSurfaces')),
  });
  content.update();
  map.on('mousemove', onMove);
  // (the 3D model's area: a drag while the export panel asked for one, services/modelArea.js)
  map.on('mousedown', (e) => { if (store.modelAreaPicking && td()) { dragFrom = toSample(e.latlng); } });
  map.on('mousemove', (e) => {
    if (!dragFrom) return;
    const sq = squareOfDrag(dragFrom, toSample(e.latlng), td().width, td().height);
    if (dragLayer) { map.removeLayer(dragLayer); dragLayer = null; }
    if (sq) dragLayer = L.rectangle(areaBounds(sq), AREA_STYLE).addTo(map);
  });
  map.on('mouseup', (e) => {
    if (!dragFrom) return;
    const sq = squareOfDrag(dragFrom, toSample(e.latlng), td().width, td().height);
    dragFrom = null; if (dragLayer) { map.removeLayer(dragLayer); dragLayer = null; }
    if (sq && Math.abs(sq.size) >= 16) store.modelArea = sq;
    store.modelAreaPicking = false;
  });
  applyPicking(); drawArea();
  map.on('mouseout', () => { hover.value = null; });
  if (import.meta.env.DEV) window.__mapngPreview2d = map;
});
onBeforeUnmount(() => { offData?.(); loadTicket++; if (hoverRaf) cancelAnimationFrame(hoverRaf); content?.remove(); map?.remove(); map = null; });

watch(() => [texture.value, store.textureRevision, store.texturesMade, terrainView.value, cloudView.value], drawTexture);
// (a terrain view picked: the point cloud view steps aside for it)
watch(terrainView, (v) => { if (v !== 'normal') cloudView.value = 'off'; });
watch(cloudView, (v) => { if (v !== 'off' && terrainView.value !== 'normal') terrainView.value = 'normal'; });
watch(() => [hasBackdrop.value, store.exportDataOptions], syncBackdrop);
watch(() => [hasBackdrop.value, showBackdrop.value, terrainView.value], drawBackdrop);
watch(() => [showContours.value, contourStep.value, terrainView.value === 'normal', texture.value === 'none'], drawContours);
watch(() => [colourMap.value, off.value, store.advancedMode], () => { content?.update(); if (!colourMap.value) hover.value = null; });
watch(() => props.terrainData, () => { cloudFor = ''; if (!props.terrainData?.pointPreview) cloudView.value = 'off'; outline && map?.removeLayer(outline); outline = null; shownKind = null; sampledFor = null; backdropTiles = null; backdropKey = ''; drawTexture(); drawContours(); drawMask(); drawBackdrop(); syncBackdrop(); content?.update(); fit(); });
</script>

<style>
/* (the texture's own pixels when zoomed in, not a blur) */
.mapng-preview2d-texture { image-rendering: auto; }
.mapng-preview2d-contours { image-rendering: auto; pointer-events: none; }
.mapng-preview2d-mask { image-rendering: pixelated; pointer-events: none; }
</style>
