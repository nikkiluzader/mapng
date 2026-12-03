<template>
  <div class="w-full h-full bg-gray-100 dark:bg-gray-900 relative z-0">
     <l-map 
        ref="mapRef"
        :center="initialCenter"
        :zoom="initialZoom" 
        :options="mapOptions"
        style="height: 100%; width: 100%"
        @move="handleMove"
        @moveend="flushMove"
        @zoom="handleZoom"
        @ready="onMapReady"
     >
      <!-- Base Layers (one world: no copies east or west, services/mapView.js) -->


      <l-tile-layer
        v-if="selectedLayer === 'satellite'"
        url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
        attribution="&copy; <a href='https://www.esri.com/'>Esri</a>"
        layer-type="base"
        :max-zoom="18"
        :options="ONE_WORLD"
      />

      <l-tile-layer
        v-if="selectedLayer === 'topo' || (selectedLayer === 'street' && !ownMap)"
        url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}"
        attribution="&copy; <a href='https://www.esri.com/'>Esri</a>"
        layer-type="base"
        :options="ONE_WORLD"
      />

      <!-- Place and road names, only on the bases that have none (dark canvas,
           satellite when "Show names" is on): Esri reference layers (keyless).
           z-index keeps them above a base layer switched in after them. -->
      <template v-if="showLabels">
        <l-tile-layer
          v-for="layer in labelLayers"
          :key="layer.url"
          :url="layer.url"
          :attribution="ESRI_REFERENCE_ATTRIBUTION"
          layer-type="overlay"
          :opacity="layer.opacity"
          :z-index="10"
          :options="{ ...ONE_WORLD, maxNativeZoom: layer.maxNativeZoom, minZoom: layer.minZoom ?? 0, maxZoom: layer.maxZoom ?? 22, updateWhenZooming: false, keepBuffer: 1 }"
        />
      </template>
      
      <!-- The world's edge: past it the map repeats (dimmed) so an edge selection
           still shows both sides; the centre stops on the line (keepCenterOnWorld) -->
      <l-polygon
        v-if="maskPaneReady"
        :lat-lngs="OUTSIDE_WORLD"
        pane="mapngMask"
        :stroke="false"
        fill-color="#000000"
        :fill-opacity="isDarkMode ? 0.45 : 0.3"
        :interactive="false"
      />
      <l-rectangle
        v-if="maskPaneReady"
        :bounds="WORLD_BOUNDS"
        pane="mapngMask"
        :color="isDarkMode ? '#e5e7eb' : '#374151'"
        :weight="2"
        :fill="false"
        :interactive="false"
        :options="{ dashArray: '8, 6' }"
      />

      <!-- MapNG's own OSM coverage (control panel toggle): the hosted archives' outlines -->
      <template v-if="showOsmCoverage">
        <l-polygon
          v-for="area in osmCoverageAreas"
          :key="`osm-coverage-${area.region}`"
          :lat-lngs="area.rings"
          color="#10B981"
          :weight="2"
          :fill-opacity="0.06"
          :options="{ dashArray: '6, 6', lineCap: 'round' }"
        >
          <l-tooltip :options="{ sticky: true }">
            {{ t('map.osmCoverageTooltip', { region: formatCoverageRegion(area.region), date: area.builtAt.slice(0, 10) }) }}
          </l-tooltip>
        </l-polygon>
      </template>

      <!-- Everything outside the selection a little darker, so the export area stands out -->
      <l-polygon
        v-if="selectionMask && maskPaneReady"
        :lat-lngs="selectionMask"
        pane="mapngMask"
        :stroke="false"
        fill-color="#000000"
        :fill-opacity="isDarkMode ? 0.32 : 0.2"
        :interactive="false"
      />
      <l-marker
        v-if="selectionLabel"
        :lat-lng="selectionLabel.at"
        :icon="selectionLabel.icon"
        :interactive="false"
        :keyboard="false"
      />

      <!-- a turned area (refs/output/rotation-plan.md): its four corners, and a handle on its top-right corner to turn it -->
      <l-polygon
        v-if="turnedCorners && !showUploadedCoverageBounds && !roadModeOn"
        :lat-lngs="turnedCorners"
        color="#FF6600"
        :weight="2"
        :fill-opacity="0.1"
        :interactive="false"
        :options="{ dashArray: '2, 8', lineCap: 'round' }"
      />
      <l-marker
        v-if="turnHandleAt"
        :lat-lng="turnHandleAt"
        :draggable="true"
        :icon="turnHandleIcon"
        @drag="dragTurnHandle"
        @dragend="dropTurnHandle"
      >
        <l-tooltip :permanent="false" direction="top" :offset="[0, -8]">{{ t('area.turnHandle', { deg: store.areaAngle }) }}</l-tooltip>
      </l-marker>
      <l-rectangle 
        v-if="selectionBounds && !turnedCorners && !showUploadedCoverageBounds && !roadModeOn"
        :bounds="[[selectionBounds.south, selectionBounds.west], [selectionBounds.north, selectionBounds.east]]" 
        color="#FF6600"
        :weight="2"
        :fill-opacity="0.1"
        :interactive="false"
        :options="{ dashArray: '2, 8', lineCap: 'round' }"
      />

      <!-- road mode (refs/output/road-mode-plan.md): the followed road (dashed), the chosen stretch with its corridor
           (shaded, its width to scale) and the two end handles, which slide along the road -->
      <template v-if="roadShown">
        <l-polyline :lat-lngs="roadLine" color="#FF6600" :weight="2" :opacity="0.7" :interactive="false" :options="{ dashArray: '4, 6' }" />
        <l-polyline v-if="stretchLine.length > 1" :lat-lngs="stretchLine" color="#FF6600" :weight="corridorPx" :opacity="0.18" :interactive="false" :options="{ lineCap: 'round', lineJoin: 'round' }" />
        <l-polyline v-if="stretchLine.length > 1" :lat-lngs="stretchLine" color="#FF6600" :weight="3" :interactive="false" />
        <l-marker v-for="h in roadHandles" :key="'road-' + h.which" :lat-lng="h.at" :draggable="true" :icon="dragHandleIcon" @dragend="(event) => dropRoadHandle(h.which, event)">
          <l-tooltip :permanent="false" direction="top" :offset="[0, -8]">{{ t(h.which === 'start' ? 'road.start' : 'road.end') }}</l-tooltip>
        </l-marker>
        <!-- (its waypoints: dragged, the road is led through the new spot; double-clicked, past it) -->
        <l-marker v-for="(v, k) in roadVias" :key="'via-' + k + '-' + v.lat + '-' + v.lng" :lat-lng="[v.lat, v.lng]" :draggable="true" :icon="viaHandleIcon" @dragend="(event) => dropRoadVia(k, event)" @dblclick="() => roadApi.removeVia(k)">
          <l-tooltip :permanent="false" direction="top" :offset="[0, -6]">{{ t('road.via', { n: k + 1 }) }}</l-tooltip>
        </l-marker>
      </template>

      <!-- tiles in step 1 beyond the first (services/tileLayout.js): each a box with a handle; dropped, it is placed by
           the mode's rule (a grid spot when together, snapped to a neighbour when free) -->
      <l-rectangle
        v-for="tile in extraTiles"
        :key="'tile-' + tile.i"
        :bounds="[[tile.bounds.south, tile.bounds.west], [tile.bounds.north, tile.bounds.east]]"
        color="#FF6600"
        :weight="2"
        :fill-opacity="0.1"
        :interactive="false"
        :options="{ dashArray: '2, 8', lineCap: 'round' }"
      />
      <l-marker
        v-for="tile in extraTiles"
        :key="'tile-handle-' + tile.i"
        :lat-lng="[tile.center.lat, tile.center.lng]"
        :draggable="true"
        :icon="dragHandleIcon"
        @dragend="(event) => dropTile(tile, event)"
      >
        <l-tooltip :permanent="false" direction="top" :offset="[0, -8]">{{ t('tiles.tile', { n: tile.i + 1 }) }}</l-tooltip>
      </l-marker>

      <l-rectangle
        v-if="showUploadedCoverageBounds"
        :bounds="[[nativeCoverageBounds.south, nativeCoverageBounds.west], [nativeCoverageBounds.north, nativeCoverageBounds.east]]"
        color="#3B82F6"
        :weight="1.5"
        :fill-opacity="0.04"
        :options="{ dashArray: '5, 7', lineCap: 'round' }"
      />

      <l-rectangle
        v-for="tile in uploadedCoverageTiles"
        v-if="showUploadedTileZones"
        :key="`uploaded-zip-tile-${tile.index}`"
        :bounds="[[tile.bounds.south, tile.bounds.west], [tile.bounds.north, tile.bounds.east]]"
        color="#60A5FA"
        :weight="1"
        :fill-opacity="0.02"
        :options="{ dashArray: '3, 4', lineCap: 'round' }"
      >
        <l-tooltip :permanent="false" direction="top" :offset="[0, -6]">
          {{ tile.label }}
        </l-tooltip>
      </l-rectangle>

      <l-rectangle
        v-for="tile in uploadedMissingTiles"
        v-if="showUploadedTileZones"
        :key="`uploaded-zip-missing-${tile.row}-${tile.col}`"
        :bounds="[[tile.bounds.south, tile.bounds.west], [tile.bounds.north, tile.bounds.east]]"
        color="#EF4444"
        :weight="1.5"
        :fill-opacity="0.08"
        :options="{ dashArray: '2, 6', lineCap: 'round' }"
      >
        <l-tooltip :permanent="false" direction="top" :offset="[0, -6]">
          {{ t('map.missingTile', { label: tile.label }) }}
        </l-tooltip>
      </l-rectangle>

      <!-- (native mode: the power-of-two square the export keeps from the middle of the upload) -->
      <l-rectangle
        v-if="nativeSquareBounds"
        :bounds="[[nativeSquareBounds.south, nativeSquareBounds.west], [nativeSquareBounds.north, nativeSquareBounds.east]]"
        color="#FF6600"
        :weight="2"
        :fill-opacity="0.1"
        :options="{ dashArray: '2, 8', lineCap: 'round' }"
      >
        <l-tooltip :permanent="false" direction="top" :offset="[0, -6]">{{ t('map.exportSquare') }}</l-tooltip>
      </l-rectangle>

      <l-rectangle
        v-if="uploadedCropBounds"
        :bounds="[[uploadedCropBounds.south, uploadedCropBounds.west], [uploadedCropBounds.north, uploadedCropBounds.east]]"
        color="#FF6600"
        :weight="2"
        :fill-opacity="0.1"
        :interactive="false"
        :options="{ dashArray: '2, 8', lineCap: 'round' }"
      />

      <l-rectangle v-if="compareSpotBounds" :bounds="compareSpotBounds" color="#f97316" :weight="2" :fill-opacity="0.08" :options="{ dashArray: '5, 5', interactive: false }" />

      <!-- Surrounding Tile Bounding Boxes -->
      <l-rectangle
        v-for="rect in surroundingBounds"
        :key="rect.key"
        :bounds="[[rect.south, rect.west], [rect.north, rect.east]]"
        color="#3B82F6"
        :weight="1.5"
        :fill-opacity="0.06"
        :options="{ dashArray: '4, 6', lineCap: 'round' }"
      />
    </l-map>

    <!-- Live free-dataset elevation preview, fitted to the selection area -->

    <!-- Layer panel: the base map, MapNG's own overlays, and the two opt-ins. Folds to its header. -->
    <div class="absolute bottom-20 right-4 z-[400] w-[220px] max-h-[calc(100%-7rem)] overflow-y-auto bg-white dark:bg-gray-800 rounded-lg shadow-xl border border-gray-200 dark:border-gray-600 text-gray-800 dark:text-gray-200 text-xs">
        <button
          type="button"
          class="w-full bg-gray-50 dark:bg-gray-700 px-3 py-2 font-medium flex items-center gap-2 text-left"
          :class="layerPanelOpen ? 'border-b border-gray-200 dark:border-gray-600' : ''"
          :aria-expanded="layerPanelOpen"
          @click="layerPanelOpen = !layerPanelOpen"
        >
          <Layers :size="14" class="text-brand" />
          <span class="flex-1">{{ t('mapSelector.mapLayers') }}</span>
          <ChevronDown :size="14" class="text-gray-400 transition-transform" :class="layerPanelOpen ? '' : '-rotate-90'" />
        </button>
        <div v-if="layerPanelOpen" class="p-2 space-y-1">
            <p :class="PANEL_HEADING">{{ t('mapSelector.groupMap') }}</p>
            <label v-if="ownMap" :class="PANEL_ROW" data-testid="layer-street">
                <input type="radio" v-model="selectedLayer" value="street" class="accent-brand" />
                <span>{{ t('mapSelector.streetMap') }}</span>
            </label>
            <!-- the street map's styles: every one the basemap has; none chosen = follows light / dark mode -->
            <div v-if="ownMap && selectedLayer === 'street'" class="flex flex-wrap gap-1 pl-6 pb-1" data-testid="street-styles">
                <button v-for="s in OWN_MAP_STYLES" :key="s" type="button" :data-testid="`street-style-${s}`"
                    class="px-1.5 py-0.5 rounded border text-micro transition-colors"
                    :class="streetStyleShown === s ? 'border-brand bg-brand text-white' : 'border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700'"
                    :aria-pressed="streetStyleShown === s" @click="streetStyle = s">{{ t(`mapSelector.streetStyle.${s}`) }}</button>
            </div>
            <label :class="PANEL_ROW">
                <input type="radio" v-model="selectedLayer" value="satellite" class="accent-brand" />
                <span>{{ t('mapSelector.satellite') }}</span>
            </label>
            <label v-if="selectedLayer === 'satellite'" :class="PANEL_ROW" class="pl-7">
                <input type="checkbox" v-model="satelliteNames" :class="CHECKBOX" />
                <span>{{ t('mapSelector.satelliteNames') }}</span>
            </label>
            <label :class="PANEL_ROW">
                <input type="radio" v-model="selectedLayer" value="topo" class="accent-brand" />
                <span>{{ t('mapSelector.topoMap') }}</span>
            </label>
            <!-- The land's shape, drawn here from the elevation tiles (services/reliefTileLayer.js) -->
            <label :class="PANEL_ROW">
                <input type="radio" v-model="selectedLayer" value="height" class="accent-brand" />
                <span>{{ t('mapSelector.heightMap') }}</span>
            </label>
            <p v-if="selectedLayer === 'height' && heightRange" class="pl-7 text-caption text-gray-500 dark:text-gray-400">{{ t('mapSelector.heightRange', { lo: heightRange[0], hi: heightRange[1] }) }}</p>
            <label :class="PANEL_ROW">
                <input type="radio" v-model="selectedLayer" value="relief" class="accent-brand" />
                <span>{{ t('mapSelector.reliefMap') }}</span>
            </label>
            <label :class="PANEL_ROW">
                <input type="radio" v-model="selectedLayer" value="slope" class="accent-brand" />
                <span>{{ t('mapSelector.slopeMap') }}</span>
            </label>
            <p v-if="selectedLayer === 'slope'" class="pl-7 text-caption text-gray-500 dark:text-gray-400">{{ t('mapSelector.slopeKey') }}</p>

            <p :class="PANEL_HEADING" class="pt-2">{{ t('mapSelector.groupShow') }}</p>
            <label :class="PANEL_ROW" :title="t('controlPanel.osmCoverageHint')">
                <input type="checkbox" v-model="showOsmCoverage" :class="CHECKBOX" />
                <span>{{ t('mapSelector.osmCoverage') }}</span>
            </label>
            <p v-if="showOsmCoverage && osmCoverageStatus !== 'ready'" class="pl-7 -mt-1 text-micro" :class="osmCoverageStatus === 'unavailable' ? 'text-amber-600 dark:text-amber-400' : 'text-gray-500 dark:text-gray-400'">
              {{ osmCoverageStatus === 'unavailable' ? t('controlPanel.osmCoverageUnavailable') : t('controlPanel.osmCoverageLoading') }}
            </p>
            <label :class="PANEL_ROW" :title="t('mapSelector.lidarCoverageHint')">
                <input type="checkbox" v-model="showLidarCoverage" :class="CHECKBOX" data-testid="lidar-coverage-toggle" />
                <span>{{ t('mapSelector.lidarCoverage') }}</span>
            </label>
            <p v-if="showLidarCoverage && lidarCoverageStatus === 'unavailable'" class="pl-7 -mt-1 text-micro text-amber-600 dark:text-amber-400">{{ t('mapSelector.lidarCoverageUnavailable') }}</p>
            <label :class="PANEL_ROW">
                <input type="checkbox" v-model="showHotspots" :class="CHECKBOX" />
                <span>{{ t('mapSelector.hotspots') }}</span>
            </label>
            <p v-if="showHotspots" class="pl-7 -mt-1 text-micro" :class="hotspotsStatus === 'unavailable' ? 'text-amber-600 dark:text-amber-400' : 'text-gray-500 dark:text-gray-400'">
              {{ hotspotsStatus === 'unavailable' ? t('hotspots.unavailable') : hotspotsStatus === 'loading' ? t('hotspots.loading') : t('mapSelector.hotspotsCount', { count: (hotspotTotals.web + hotspotTotals.desktop).toLocaleString() }) }}
            </p>

            <p :class="PANEL_HEADING" class="pt-2">{{ t('mapSelector.groupSharing') }}</p>
            <label :class="PANEL_ROW">
                <input type="checkbox" :checked="shareExports === 'on'" @change="setShareExports($event.target.checked)" :class="CHECKBOX" />
                <span>{{ t('mapSelector.shareExports') }}</span>
            </label>
            <button type="button" class="pl-7 -mt-1 block text-micro text-brand hover:underline" @click="openHotspotPrivacy">{{ t('hotspots.privacy.link') }}</button>
            <!-- (separate: which settings, never where; composables/useUsageStats.js) -->
            <label :class="PANEL_ROW">
                <input type="checkbox" :checked="shareSettings === 'on'" @change="setShareSettings($event.target.checked)" :class="CHECKBOX" />
                <span>{{ t('usage.shareToggle') }}</span>
            </label>
            <a href="https://mapng.com/data.html#usage" target="_blank" rel="noopener" class="block pl-7 -mt-1 text-micro text-brand hover:underline">{{ t('usage.readMore') }}</a>
        </div>
    </div>

    <!-- Edit in OSM CTA -->
    <div class="absolute bottom-6 right-4 z-[400] bg-white dark:bg-gray-800 rounded-lg shadow-xl border border-gray-200 dark:border-gray-600 overflow-hidden text-gray-800 dark:text-gray-200 text-xs">
      <div class="p-2">
        <button
          @click="openInOsm"
          type="button"
          :title="t('map.editInOsm')"
          :aria-label="t('map.editInOsm')"
          class="w-full text-left text-xs font-medium text-teal-700 hover:text-teal-900 dark:text-teal-300 dark:hover:text-teal-200 transition-colors px-2 py-1.5"
        >
          {{ t('map.editInOsm') }}
        </button>
      </div>
    </div>

    <!-- Center Crosshair (not in road mode: the area is the road's corridor, not a box round the centre) -->
    <div v-if="!boxLocked && !roadModeOn" class="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 z-[400] pointer-events-none">
        <div class="w-8 h-8 text-brand drop-shadow-lg flex items-center justify-center">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" class="w-full h-full filter drop-shadow-md">
                <line x1="12" y1="4" x2="12" y2="20" />
                <line x1="4" y1="12" x2="20" y2="12" />
                <rect x="10" y="10" width="4" height="4" stroke-width="1" />
            </svg>
        </div>
    </div>

    <!-- Right-click menu -->
    <div
      v-if="contextMenu"
      class="absolute z-[1000] min-w-[180px] rounded-lg shadow-xl border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-200 text-xs py-1"
      :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
      role="menu"
      @contextmenu.prevent
    >
      <div class="px-3 py-1 text-micro text-gray-500 dark:text-gray-400 font-mono">{{ formatLatLng(contextMenu.lat, contextMenu.lng) }}</div>
      <button type="button" role="menuitem" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 dark:hover:bg-gray-700" v-if="!boxLocked" @click="centerSelectionHere">{{ t('map.centerHere') }}</button>
      <button type="button" role="menuitem" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 dark:hover:bg-gray-700" @click="copyCoordinates">{{ copiedNotice ? t('map.copied') : t('map.copyCoordinates') }}</button>
      <!-- the 500 m square "Compare sources here" looks at (components/map/SourceComparison.vue) -->
      <button type="button" role="menuitem" data-testid="ctx-compare-here" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 dark:hover:bg-gray-700" @click="compareSourcesHere">{{ t('map.compareAtSpot') }}</button>
      <!-- Spawn and quicktravel points (components/controls/SpawnPoints.vue) -->
      <div class="my-1 border-t border-gray-200 dark:border-gray-700"></div>
        <button type="button" role="menuitem" data-testid="ctx-spawn-here" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-2" :disabled="pointsEditor.full()" @click="addPointHere(true)">
          <Star :size="12" class="text-amber-500" />{{ t('spawnPoints.spawnHere') }}
        </button>
        <button type="button" role="menuitem" data-testid="ctx-quicktravel-here" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-2" :disabled="pointsEditor.full()" @click="addPointHere(false)">
          <Navigation :size="12" class="text-brand" />{{ t('spawnPoints.quicktravelHere') }}
        </button>
    </div>
  </div>
</template>

<script setup>
import { ownMapAvailable, createOwnMapLayer, OWN_MAP_STYLES, ownMapStyle } from '../../services/ownBaseMap.js';
// (bundled, not fetched from a CDN: one less outside service)
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';
import { useUsageStats } from '../../composables/useUsageStats.js';
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useI18n } from 'vue-i18n';
import { LMap, LTileLayer, LRectangle, LMarker, LTooltip, LPolygon, LPolyline } from '@vue-leaflet/vue-leaflet';
import { useRoadMode } from '../../composables/useRoadMode.js';
import { frameBounds, frameLatLngAt, offsetMetres } from '../../services/mapFrame.js';
import { Layers, ChevronDown, Star, Navigation } from 'lucide-vue-next';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { getAdjacentBounds, POSITION_LABELS } from '../../services/surroundingTiles';
import { useTiles } from '../../composables/useTiles.js';
import { computeMetricSelectionBounds, computeUploadedCropBounds, nativeSquareAt } from '../../services/uploadBounds';
import { CHECKBOX } from '../base/controlStyles.js';
import { useOsmCoverage } from '../../composables/useOsmCoverage.js';
import { useExportHotspots } from '../../composables/useExportHotspots.js';
import { addHotspotLayer } from '../../services/hotspotLayer.js';
import { loadLidarCoverage, createLidarCoverageLayer } from '../../services/lidarCoverageLayer.js';
import { RELIEF_MODES, createReliefLayer } from '../../services/reliefTileLayer.js';
import { daysSince } from '../../services/exportHotspots.js';
import { WORLD_BOUNDS, minZoomForWidth, formatSelectionSize, formatLatLng, clampLng } from '../../services/mapView.js';
import { useMainStore } from '../../stores/mainStore';
import { tilesFrame } from '../../services/tileLayout.js';
import { useBackgroundEditor } from '../../composables/useBackgroundEditor.js';
import { attachBackgroundLayer } from './backgroundLayer.js';
import { attachSpawnPointLayer } from './spawnPointLayer.js';
import { pointsArea } from '../../services/spawnPoints.js';
import { usePointsEditor } from '../../composables/usePointsEditor.js';

// Fix Leaflet icon assets
// @ts-ignore
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
});

// Static options to prevent reactivity issues. One flat world: the centre
// stops at ±180° and Mercator's ±85°, and the world never repeats east or west.
const mapOptions = {
  scrollWheelZoom: true,
  worldCopyJump: false,   // (the pan limit: keepCenterOnWorld)
};
// (tiles repeat past ±180° so a selection at the edge still shows what lies
// across it; the border and the dimmed outside mark where the world ends)
const ONE_WORLD = {};
const OUTSIDE_WORLD = [
  [[-89.9, -900], [89.9, -900], [89.9, 900], [-89.9, 900]],
  [[WORLD_BOUNDS[0][0], -180], [WORLD_BOUNDS[1][0], -180], [WORLD_BOUNDS[1][0], 180], [WORLD_BOUNDS[0][0], 180]],
];
const { t, locale } = useI18n({ useScope: 'global' });
const { show: showOsmCoverage, areas: osmCoverageAreas, status: osmCoverageStatus } = useOsmCoverage();
// Archive regions are Geofabrik slugs ("utah", "new-mexico").
// (planet pieces are named planet-<z>-<x>-<y>: shown as "World")
const formatCoverageRegion = (region) => (region.startsWith('planet')
  ? t('map.osmCoverageWorld')
  : region.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()));


const props = defineProps({
  center: { type: Object, required: true },
  zoom: { type: Number, required: true },
  resolution: { type: [Number, String], required: true },
  processingMetersPerPixel: { type: [Number, String], default: 1 },
  isDarkMode: { type: Boolean, default: false },
  uploadedElevationFile: { type: [Object, Array], default: null },
  uploadedElevationMeta: { type: Object, default: null },
  uploadedAreaMode: { type: String, default: 'native' },
  surroundingTilePositions: { type: Array, default: () => [] },
  // background areas drawn: the box stays put while the view pans and zooms
  boxLocked: { type: Boolean, default: false },
});

const emit = defineEmits(['move', 'zoom']);

const mapRef = ref(null);
// The map's starting view only. Later centre/zoom changes from outside go
// through the watchers below: binding the live props here made vue-leaflet
// pan back to every centre this map had just reported, which cut animated
// moves (flyTo, panTo) short.
const initialCenter = [props.center.lat, props.center.lng];
const initialZoom = props.zoom;
const currentCenter = ref(props.center);
const currentZoom = ref(props.zoom);
// Remembered across reloads.
// (no 'osm': the layer that showed OpenStreetMap's own tile pictures is gone. Its tile server is run on donations
// for the OSM community and turns apps' heavy use away; MapNG's own street map, the same data, stands in its place.
// A stored 'osm' choice is read as no choice: the street map where it answers, else the topo map.)
// (no 'dark' either: the street map has a dark style of its own. A stored 'dark' choice becomes the street map in
// that style, below.)
const MAP_LAYERS = ['street', 'satellite', 'topo', ...RELIEF_MODES];
const readStored = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const writeStored = (key, value) => { try { localStorage.setItem(key, value); } catch { /* storage blocked */ } };
const storedLayer = readStored('mapng_mapLayer');
// (a first visit opens on the topo map until MapNG's own street map answers, below)
const selectedLayer = ref(MAP_LAYERS.includes(storedLayer) ? storedLayer : 'topo');
// MapNG's own street map (services/ownBaseMap.js): offered where its archive answers, and then what a first visit
// opens on. Chosen but not there (another site, the archive withdrawn): the topo map stands in.
const ownMap = ref(false);
ownMapAvailable().then((there) => {
  ownMap.value = there;
  if (there && !MAP_LAYERS.includes(storedLayer)) {
    // (the old Dark map was chosen: the street map, dark, unless a style was already picked)
    if (storedLayer === 'dark' && !streetStyle.value) streetStyle.value = 'dark';
    selectedLayer.value = 'street';
  }
  syncOwnMapLayer();
});
// Names on satellite imagery (default on). The OSM and topo maps have their
// own names, and the dark base never does: labels go only where missing.
const satelliteNames = ref(readStored('mapng_satelliteLabels') !== 'false');
const showLabels = computed(() => (selectedLayer.value === 'satellite' ? satelliteNames.value : RELIEF_MODES.includes(selectedLayer.value)));
// (the street map's style: the one chosen and kept, else light or dark with the app)
const streetStyle = ref(readStored('mapng_streetStyle') || '');
const streetStyleShown = computed(() => ownMapStyle(streetStyle.value, props.isDarkMode));
watch(selectedLayer, (v) => { writeStored('mapng_mapLayer', v); syncReliefLayer(); syncOwnMapLayer(); });
watch(streetStyle, (v) => { writeStored('mapng_streetStyle', v); });
watch(streetStyleShown, () => { syncOwnMapLayer(); });
const layerPanelOpen = ref(readStored('mapng_layerPanelOpen') !== 'false');
watch(layerPanelOpen, (v) => writeStored('mapng_layerPanelOpen', String(v)));
const PANEL_ROW = 'flex items-center gap-2 p-1 hover:bg-gray-50 dark:hover:bg-gray-700 rounded cursor-pointer';
const PANEL_HEADING = 'px-1 text-micro font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500';
watch(satelliteNames, (v) => writeStored('mapng_satelliteLabels', String(v)));
const isMovingProgrammatically = ref(false);


// tiles in step 1 beyond the first, as drawn: their centres and boxes round the map's centre (they follow it like the
// selection box)
const tileApi = useTiles(() => props.resolution, () => props.processingMetersPerPixel);
const tileAnchor = () => (props.boxLocked ? props.center : currentCenter.value);   // (a dropped handle redrawn at its placed spot, even when that is where it was)
const extraTiles = computed(() => {
  // (tile mode only: tiles added there stay in the list while road mode is on, unbuilt, so they are not drawn)
  if (store.areaMode === 'road' || store.tiles.length < 2 || showUploadedCoverageBounds.value) return [];
  // (round the selection: the pinned centre while the area is locked, else the map's)
  // (each tile where Generate will build it: the tiled map's own frame, services/tileLayout.js tilesFrame)
  const f = tilesOnMap();
  return f.boxes.slice(1).map((bounds, k) => ({ i: k + 1, center: f.centers[k + 1], bounds }));
});
const tilesOnMap = () => tilesFrame(tileAnchor(), tileApi.tilesPx.value, tileApi.R.value, Number(props.processingMetersPerPixel) > 0 ? Number(props.processingMetersPerPixel) : 1, store.tileAnchor);
const dropTile = (tile, event) => {
  const ll = event?.target?.getLatLng?.(); if (!ll) return;
  tileApi.moveTile(tile.i, tilesOnMap().offsetOf(ll));
  // (the handle moved to the placed spot itself, even when that is where the tile already was: re-creating the marker
  // to redraw it cancelled the map library's queued position updates, one unhandled rejection per drag step)
  const marker = event.target;
  nextTick(() => { const placed = extraTiles.value.find((x) => x.i === tile.i); if (placed) marker.setLatLng([placed.center.lat, placed.center.lng]); });
};

// road mode on the map
const roadApi = useRoadMode(() => props.processingMetersPerPixel);
const roadModeOn = computed(() => store.areaMode === 'road' && !showUploadedCoverageBounds.value);
const roadShown = computed(() => roadModeOn.value && !!store.road);
const roadLine = computed(() => (store.road?.pts || []).map((p) => [p.lat, p.lng]));
const stretchLine = computed(() => (roadApi.stretch.value || []).map((p) => [p.lat, p.lng]));
const roadHandles = computed(() => {
  const s = roadApi.stretch.value; if (!s || s.length < 2) return [];
  return [{ which: 'start', at: [s[0].lat, s[0].lng] }, { which: 'end', at: [s[s.length - 1].lat, s[s.length - 1].lng] }];
});
// (the corridor's width in screen pixels at this zoom: metres per pixel of web mercator at the road's latitude)
const corridorPx = computed(() => {
  const s = roadApi.stretch.value; if (!s?.length) return 2;
  const mPerPx = (156543.03392 * Math.cos((s[0].lat * Math.PI) / 180)) / 2 ** (currentZoom.value || 13);
  return Math.max(2, (2 * store.roadHalfWidthM) / mPerPx);
});
const roadVias = computed(() => (roadShown.value ? store.road?.via || [] : []));
const dropRoadVia = async (k, event) => {
  const ll = event?.target?.getLatLng?.(); if (!ll) return;
  await roadApi.moveVia(k, { lat: ll.lat, lng: ll.lng });
  const marker = event.target;
  nextTick(() => { const v = roadVias.value[k]; if (v) marker.setLatLng([v.lat, v.lng]); });
};
const dropRoadHandle = async (which, event) => {
  const ll = event?.target?.getLatLng?.(); if (!ll) return;
  // ("on the line" is what looks on it at this zoom: 18 pixels either side)
  const mPerPx = (156543.03392 * Math.cos((ll.lat * Math.PI) / 180)) / 2 ** (currentZoom.value || 13);
  await roadApi.setHandle(which, { lat: ll.lat, lng: ll.lng }, 18 * mPerPx);
  const marker = event.target;
  nextTick(() => { const h = roadHandles.value.find((x) => x.which === which); if (h) marker.setLatLng(h.at); });
};

// (a waypoint: smaller, white with the brand's ring, so it reads apart from the two ends)
const viaHandleIcon = L.divIcon({
  className: 'mapng-drag-handle',
  html: '<div style="width:11px;height:11px;border-radius:9999px;background:white;border:3px solid var(--brand);box-shadow:0 0 0 1px rgba(0,0,0,0.25);"></div>',
  iconSize: [11, 11],
  iconAnchor: [5.5, 5.5],
});
const dragHandleIcon = L.divIcon({
  className: 'mapng-drag-handle',
  html: '<div style="width:14px;height:14px;border-radius:9999px;background:var(--brand);border:2px solid white;box-shadow:0 0 0 1px rgba(0,0,0,0.25);"></div>',
  iconSize: [14, 14],
  iconAnchor: [7, 7],
});

// Keyless Esri tiles (the satellite / topo layers come from the same servers).
// CARTO's basemaps started rendering "API KEY REQUIRED" in 2026-10.
const ESRI_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services';
// Esri serves HTTP/1.1 only (6 connections per host), so the label layers come
// from Esri's second host instead of queueing behind the satellite tiles; they
// also skip the intermediate zoom levels while zooming (updateWhenZooming).
const ESRI_LABEL_TILES = 'https://services.arcgisonline.com/ArcGIS/rest/services';
const ESRI_REFERENCE_ATTRIBUTION = 'Labels &copy; <a href="https://www.esri.com/">Esri</a> and its data providers';

// Esri's dark canvas (keyless), with its names as a layer of their own. It
// stops at z16 ("Map data not yet available" beyond); Leaflet upscales instead.

// Height colours, shaded relief and slope: drawn here from the elevation tiles
// (services/reliefTileLayer.js), so they are not <l-tile-layer>s. Names go on
// top as on satellite imagery (the light reference set).
const heightRange = ref(null);
let reliefLayer = null;
const syncReliefLayer = () => {
  const map = leafletMap.value;
  if (!map) return;
  if (reliefLayer) { map.removeLayer(reliefLayer); reliefLayer = null; }
  heightRange.value = null;
  if (!RELIEF_MODES.includes(selectedLayer.value)) return;
  reliefLayer = createReliefLayer(L, selectedLayer.value, { ...ONE_WORLD, zIndex: 1, onRange: (lo, hi) => { heightRange.value = [lo, hi]; } });
  reliefLayer.addTo(map);
};

// (the own street map is drawn in the browser, by a layer made when first shown)
let ownMapLayer = null; let ownMapTurn = 0;
const syncOwnMapLayer = async () => {
  const map = leafletMap.value;
  if (!map) return;
  const turn = ++ownMapTurn;
  if (ownMapLayer) { map.removeLayer(ownMapLayer); ownMapLayer = null; }
  if (selectedLayer.value !== 'street' || !ownMap.value) return;
  try {
    const layer = await createOwnMapLayer({ style: streetStyleShown.value, lang: String(locale.value || 'en').slice(0, 2), leaflet: { ...ONE_WORLD, zIndex: 1 } });
    // (the choice changed while the renderer loaded)
    if (turn !== ownMapTurn) return;
    ownMapLayer = layer; layer.addTo(map);
  } catch (err) {
    console.warn('[map] The street map could not be drawn:', err?.message || err);
    ownMap.value = false;
  }
};

const labelLayers = computed(() => ([
    // Each layer only where it helps (fewer tiles on Esri's 6-connection host):
    // roads and street names from z11, place names up to z15.
    { url: `${ESRI_LABEL_TILES}/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}`, maxNativeZoom: 19, minZoom: 11, opacity: 0.8 },
    { url: `${ESRI_LABEL_TILES}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`, maxNativeZoom: 17, maxZoom: 15, opacity: 1 },
]));

// Calculate bounds from output size and processing meters-per-pixel.
const activeSelectionSizeMeters = computed(() => {
  const base = Number(props.resolution);
  const mpp = Number(props.processingMetersPerPixel);

  if (!Number.isFinite(base) || base <= 0) return 1024;
  if (!Number.isFinite(mpp) || mpp <= 0) return base;
  return base * mpp;
});

const bounds = computed(() => {
  // (several tiles anchored elsewhere than on tile 1: tile 1 is drawn where the tiled map has it, not round the
  // crosshair, which marks the anchor)
  const anchoredAway = store.tiles.length > 1 && store.tileAnchor !== 0 && !showUploadedCoverageBounds.value && store.areaMode !== 'road';
  const metricBounds = anchoredAway ? tilesOnMap().boxes[0] : computeMetricSelectionBounds(props.boxLocked ? props.center : currentCenter.value, activeSelectionSizeMeters.value);
  if (!metricBounds) return null;
  const nw = L.latLng(metricBounds.north, metricBounds.west);
  const se = L.latLng(metricBounds.south, metricBounds.east);
  return L.latLngBounds(nw, se);
});

// A turned area (refs/output/rotation-plan.md): one tile in tile mode, no uploaded elevation (the rest come later).
const turnAllowed = computed(() => store.areaMode !== 'road' && store.tiles.length === 1 && !props.uploadedElevationFile && !showUploadedCoverageBounds.value);
const turnFrame = computed(() => {
  if (!turnAllowed.value || !store.areaAngle) return null;
  const c = props.boxLocked ? props.center : currentCenter.value;
  if (!c || !Number.isFinite(c.lat) || !Number.isFinite(c.lng)) return null;
  return frameBounds(c, activeSelectionSizeMeters.value, activeSelectionSizeMeters.value, store.areaAngle);
});
const turnedCorners = computed(() => {
  const f = turnFrame.value; if (!f) return null;
  return [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => { const p = frameLatLngAt(f, u, v); return [p.lat, p.lng]; });
});
// (the handle: the top-right corner, turned or not, while turning is possible and the box follows the map)
const turnHandleAt = computed(() => {
  if (!turnAllowed.value || props.boxLocked) return null;
  const c = currentCenter.value; if (!c || !Number.isFinite(c.lat)) return null;
  const f = frameBounds(c, activeSelectionSizeMeters.value, activeSelectionSizeMeters.value, store.areaAngle);
  const p = frameLatLngAt(f, 1, 0); return [p.lat, p.lng];
});
// (dragged: the angle from the centre to the pointer, less the corner's own 45 degrees, in whole degrees)
const turnAngleFor = (ll) => {
  const c = currentCenter.value; if (!c || !ll) return store.areaAngle;
  const o = offsetMetres(c, { lat: ll.lat, lng: ll.lng });
  return Math.round((Math.atan2(o.x, o.y) * 180) / Math.PI - 45);
};
const dragTurnHandle = (event) => { const ll = event?.target?.getLatLng?.(); if (ll) store.setAreaAngle(turnAngleFor(ll)); };
const dropTurnHandle = (event) => {
  const ll = event?.target?.getLatLng?.(); if (ll) store.setAreaAngle(turnAngleFor(ll));
  const marker = event.target;
  nextTick(() => { if (turnHandleAt.value) marker.setLatLng(turnHandleAt.value); });
};
const turnHandleIcon = L.divIcon({
  className: 'mapng-drag-handle mapng-turn-handle',
  html: '<div style="width:16px;height:16px;border-radius:9999px;background:white;border:2px solid var(--brand);box-shadow:0 0 0 1px rgba(0,0,0,0.25);display:flex;align-items:center;justify-content:center;color:var(--brand);font-size:11px;line-height:1;">&#x21bb;</div>',
  iconSize: [16, 16],
  iconAnchor: [8, 8],
});

const selectionBounds = computed(() => {
  if (!bounds.value) return null;
  return {
    north: bounds.value.getNorthEast().lat,
    south: bounds.value.getSouthWest().lat,
    east: bounds.value.getNorthEast().lng,
    west: bounds.value.getSouthWest().lng,
  };
});

const nativeCoverageBounds = computed(() => {
  const b = props.uploadedElevationMeta?.bounds;
  if (!props.uploadedElevationFile || !b) return null;
  if (![b.north, b.south, b.east, b.west].every((v) => Number.isFinite(v))) return null;
  return {
    north: b.north,
    south: b.south,
    east: b.east,
    west: b.west,
  };
});

const showUploadedCoverageBounds = computed(() => !!nativeCoverageBounds.value);

const uploadedCoverageTiles = computed(() => {
  const tiles = props.uploadedElevationMeta?.zipTileBounds;
  if (!Array.isArray(tiles)) return [];
  return tiles.filter((tile) => {
    const b = tile?.bounds;
    return b && [b.north, b.south, b.east, b.west].every((value) => Number.isFinite(value));
  });
});

const uploadedMissingTiles = computed(() => {
  const tiles = props.uploadedElevationMeta?.zipMissingTileBounds;
  if (!Array.isArray(tiles)) return [];
  return tiles.filter((tile) => {
    const b = tile?.bounds;
    return b && [b.north, b.south, b.east, b.west].every((value) => Number.isFinite(value));
  });
});

const showUploadedTileZones = computed(() => {
  if (!showUploadedCoverageBounds.value) return false;
  const format = String(props.uploadedElevationMeta?.sourceFormat || '').toLowerCase();
  return format === 'gml-zip' && uploadedCoverageTiles.value.length > 1;
});

// (native mode: the square the export will keep, drawn inside the upload's footprint; it follows the map's centre,
// held inside the file, so the user picks which part becomes the level)
const nativeSquareBounds = computed(() => {
  if (!nativeCoverageBounds.value || props.uploadedAreaMode === 'crop') return null;
  return nativeSquareAt(props.uploadedElevationMeta, props.processingMetersPerPixel, currentCenter.value)?.bounds || null;
});

const uploadedCropBounds = computed(() => {
  if (!nativeCoverageBounds.value || props.uploadedAreaMode !== 'crop') return null;
  return computeUploadedCropBounds(currentCenter.value, activeSelectionSizeMeters.value, nativeCoverageBounds.value);
});

// The area being exported: the crop box (BYOD crop mode) or the selection box.
const exportAreaBounds = computed(() => {
  return uploadedCropBounds.value || selectionBounds.value;
});

// Compute surrounding tile bounding boxes from current center + resolution
const surroundingBounds = computed(() => {
  if (!props.surroundingTilePositions?.length) return [];

  const center = currentCenter.value;
  const sizeMeters = activeSelectionSizeMeters.value;
  
  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * Math.cos(center.lat * Math.PI / 180);
  
  const latSpan = sizeMeters / metersPerDegLat;
  const lngSpan = sizeMeters / metersPerDegLng;
  
  const centerBounds = {
    north: center.lat + latSpan / 2,
    south: center.lat - latSpan / 2,
    east:  center.lng + lngSpan / 2,
    west:  center.lng - lngSpan / 2,
  };

  return props.surroundingTilePositions.map(pos => ({
    key: pos,
    label: POSITION_LABELS[pos],
    ...getAdjacentBounds(centerBounds, pos),
  }));
});

// Handle map move
// The map's own centre the last time it was reported. Leaflet also fires
// 'move' when nothing moved (layout resizes); re-reporting its pixel-rounded
// centre then overwrote coordinates typed with more precision (issue #3).
let lastMapCenter = null;
const mapCenterUnchanged = (c) => lastMapCenter
  && Math.abs(c.lat - lastMapCenter.lat) < 1e-12
  && Math.abs(c.lng - lastMapCenter.lng) < 1e-12;

const handleMove = () => {
  if (isMovingProgrammatically.value) return;
  if (props.boxLocked) return;
  if (!mapRef.value?.leafletObject) return;
  const map = mapRef.value.leafletObject;
  const c = map.getCenter();
  if (mapCenterUnchanged(c)) return;
  lastMapCenter = { lat: c.lat, lng: c.lng };

  currentCenter.value = { lat: c.lat, lng: clampLng(c.lng) };
  emitMove(currentCenter.value);
};

// The rest of the app hears about a drag at most every MOVE_EMIT_MS, and
// exactly where it ends (moveend): each report re-renders the sidebar, and
// with a big terrain loaded that churn kept the 2D map stalling on garbage
// collection. The selection box here follows every move (currentCenter).
const MOVE_EMIT_MS = 120;
let pendingMove = null;
// The last centre this map reported: when it comes back as the center prop it
// is our own echo (already behind the map during an animated move), not a
// request to move; obeying it cut flyTo/panTo animations short.
let lastEmitted = null;
let moveTimer = null;
let lastMoveEmitAt = 0;
const flushMove = () => {
  clearTimeout(moveTimer);
  moveTimer = null;
  if (!pendingMove) return;
  lastMoveEmitAt = performance.now();
  const c = pendingMove;
  pendingMove = null;
  lastEmitted = c;
  emit('move', c);
};
const emitMove = (c) => {
  pendingMove = c;
  const since = performance.now() - lastMoveEmitAt;
  if (since >= MOVE_EMIT_MS) flushMove();
  else if (!moveTimer) moveTimer = setTimeout(flushMove, MOVE_EMIT_MS - since);
};

// Handle map zoom
const handleZoom = () => {
  if (!mapRef.value?.leafletObject) return;
  const map = mapRef.value.leafletObject;
  currentZoom.value = map.getZoom();
  emit('zoom', currentZoom.value);
};

// Where a programmatic move (typed coordinates, search) was sent: reported
// back exactly when the map lands there, instead of the map's own
// pixel-rounded centre, so manually entered coordinates keep every digit.
let programmaticTarget = null;
// (landed: within 1.5 screen pixels of the target, at the zoom it landed at;
// the map's own centre is rounded to whole pixels, ~20 m per pixel at zoom 13)
const landingToleranceDeg = (zoom) => (1.5 * 360) / (256 * 2 ** zoom);

const onMoveEnd = () => {
    isMovingProgrammatically.value = false;
    if (props.boxLocked) return;
    // Ensure we sync final position
    if (mapRef.value?.leafletObject) {
        const map = mapRef.value.leafletObject;
        const c = map.getCenter();
        const target = programmaticTarget;
        programmaticTarget = null;
        // This listener stays registered after the first programmatic move, so
        // it also sees no-op moveends (layout resizes): nothing to report then.
        if (!target && mapCenterUnchanged(c)) return;
        lastMapCenter = { lat: c.lat, lng: c.lng };
        currentCenter.value = target
          && Math.abs(c.lat - target.lat) < landingToleranceDeg(map.getZoom())
          && Math.abs(c.lng - target.lng) < landingToleranceDeg(map.getZoom())
          ? { lat: target.lat, lng: target.lng }
          : { lat: c.lat, lng: clampLng(c.lng) };
        lastEmitted = currentCenter.value;
        emit('move', currentCenter.value);
    }
};

const onDragStart = () => {
    isMovingProgrammatically.value = false;
    programmaticTarget = null;
};

// Open current view in OpenStreetMap iD editor (new tab)
const openInOsm = () => {
  try {
    let center = props.center;
    let zoom = props.zoom;
    if (mapRef.value?.leafletObject) {
      const map = mapRef.value.leafletObject;
      const c = map.getCenter();
      center = { lat: c.lat, lng: c.lng };
      zoom = map.getZoom();
    } else {
      center = currentCenter.value || props.center;
      zoom = currentZoom.value || props.zoom;
    }

    const url = `https://www.openstreetmap.org/edit?editor=id#map=${zoom}/${center.lat}/${center.lng}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch (err) {
    console.warn('openInOsm failed', err);
    const url = `https://www.openstreetmap.org/?mlat=${props.center.lat}&mlon=${props.center.lng}#map=${props.zoom}/${props.center.lat}/${props.center.lng}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  }
};

// Watch for external center changes (e.g., from AI search)
watch(() => props.center, (newCenter) => {
  if (lastEmitted && newCenter && newCenter.lat === lastEmitted.lat && newCenter.lng === lastEmitted.lng) return;
  const dist = Math.sqrt(
    Math.pow(currentCenter.value.lat - newCenter.lat, 2) + 
    Math.pow(currentCenter.value.lng - newCenter.lng, 2)
  );
  
  // Only move if significantly different to avoid fighting user drag
  if (dist > 0.0001 && mapRef.value?.leafletObject) {
    const map = mapRef.value.leafletObject;
    isMovingProgrammatically.value = true;
    
    map.off('moveend', onMoveEnd);
    map.off('dragstart', onDragStart);
    
    map.on('moveend', onMoveEnd);
    map.on('dragstart', onDragStart);
    
    programmaticTarget = { lat: newCenter.lat, lng: newCenter.lng };
    map.setView([newCenter.lat, newCenter.lng], props.zoom, { animate: true });
    currentCenter.value = newCenter;
  } else {
    // Too small to move the map (< ~11 m), but it is the new centre: keep it,
    // or the next map event reports the old one back over the typed value.
    currentCenter.value = { lat: newCenter.lat, lng: newCenter.lng };
  }
}, { deep: true });

// Watch for zoom changes
watch(() => props.zoom, (newZoom) => {
  if (newZoom !== currentZoom.value && mapRef.value?.leafletObject) {
    const map = mapRef.value.leafletObject;
    map.setZoom(newZoom);
    currentZoom.value = newZoom;
  }
});

// Export hotspots (control panel toggle): everyone's shared export cells
const { show: showHotspots, cells: hotspotCells, status: hotspotsStatus, totals: hotspotTotals, share: shareExports, setShareExports, openHotspotPrivacy } = useExportHotspots();
const { share: shareSettings, setShareSettings } = useUsageStats();
const leafletMap = ref(null);
let hotspotLayer = null;

// Free lidar coverage (Mapterhorn z13+, prebuilt index shipped with the app)
const readPref = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v === 'true'; } catch { return d; } };
const showLidarCoverage = ref(readPref('mapng_lidarCoverage', false));
const lidarCoverageStatus = ref('idle');
let lidarCoverageLayer = null;
watch(showLidarCoverage, (v) => { try { localStorage.setItem('mapng_lidarCoverage', String(v)); } catch { /* private mode */ } });
watch([leafletMap, showLidarCoverage], async ([map, on]) => {
  if (lidarCoverageLayer) { lidarCoverageLayer.remove(); lidarCoverageLayer = null; }
  if (!map || !on) return;
  lidarCoverageStatus.value = 'loading';
  try {
    const index = await loadLidarCoverage();
    if (!showLidarCoverage.value || leafletMap.value !== map) return;
    lidarCoverageLayer = createLidarCoverageLayer(index).addTo(map);
    lidarCoverageStatus.value = 'ready';
  } catch { lidarCoverageStatus.value = 'unavailable'; }
}, { immediate: true });

// The box the map's own tools frame (the elevation preview's box): the export
// area or the BYOD crop. Dimmed around, labelled with its size.
// (road mode: no box, so no dimming round it and no size label: the user, 2026-11-21)
const maskedBox = computed(() => (roadModeOn.value ? null : (uploadedCropBounds.value || (showUploadedCoverageBounds.value ? null : selectionBounds.value))));
// Only once the box is big enough on screen to read (zoomed out, the dim
// would just grey the whole map and the label would cover what is there).
const maskPaneReady = ref(false);
const boxScreenPx = computed(() => {
  const b = maskedBox.value;
  if (!b) return 0;
  const lat = (b.north + b.south) / 2;
  const metersPerPx = (156543.03 * Math.cos((lat * Math.PI) / 180)) / 2 ** currentZoom.value;
  return activeSelectionSizeMeters.value / metersPerPx;
});
const selectionMask = computed(() => {
  const b = maskedBox.value;
  if (!b || boxScreenPx.value < 48) return null;
  return [
    [[-89.9, -900], [89.9, -900], [89.9, 900], [-89.9, 900]],
    // (a turned area: its own four corners)
    turnedCorners.value && maskedBox.value === selectionBounds.value ? turnedCorners.value : [[b.south, b.west], [b.north, b.west], [b.north, b.east], [b.south, b.east]],
  ];
});
const selectionLabel = computed(() => {
  const b = maskedBox.value;
  const size = activeSelectionSizeMeters.value;
  const text = formatSelectionSize(size, size);
  if (!b || !text || boxScreenPx.value < 48) return null;
  // (a turned area: the middle of its own top edge)
  const top = turnFrame.value && maskedBox.value === selectionBounds.value ? frameLatLngAt(turnFrame.value, 0.5, 0) : null;
  return {
    at: top ? [top.lat, top.lng] : [b.north, (b.east + b.west) / 2],
    icon: L.divIcon({
      className: 'mapng-selection-size',
      html: `<span>${text}</span>`,
      iconSize: [0, 0],
    }),
  };
});

// Map tools (Leaflet controls, top left under the zoom buttons): zoom to the
// selection, a scale bar, the coordinates under the mouse.
const coordsText = () => {
  const c = currentCenter.value;
  return formatLatLng(c?.lat, c?.lng);
};
const zoomToSelection = () => {
  const map = leafletMap.value;
  const b = exportAreaBounds.value;
  if (!map || !b) return;
  // (locked: the box no longer follows the centre, so frame it)
  if (props.boxLocked) { map.fitBounds([[b.south, b.west], [b.north, b.east]], { padding: [60, 60] }); return; }
  // Zoom only: the selection is the map centre, so moving the centre would move it.
  const zoom = map.getBoundsZoom([[b.south, b.west], [b.north, b.east]], false, L.point(120, 120));
  map.setZoom(Math.min(zoom, map.getMaxZoom() || 19));
};
// Two labelled rows: the mouse, and the crosshair (the selection's centre).
// Text set directly (no Vue render per mouse move).
let cursorValueEl = null;
let centerValueEl = null;
const showCursor = (text) => { if (cursorValueEl) cursorValueEl.textContent = text; };
watch(currentCenter, () => { if (centerValueEl) centerValueEl.textContent = coordsText(); });

let stopLockWatch = null;
const addMapTools = (map) => {
  const ZoomBox = L.Control.extend({
    options: { position: 'topleft' },
    onAdd() {
      const bar = L.DomUtil.create('div', 'leaflet-bar');
      const a = L.DomUtil.create('a', 'mapng-zoom-selection', bar);
      a.href = '#';
      a.role = 'button';
      a.title = t('map.zoomToSelection');
      a.setAttribute('aria-label', t('map.zoomToSelection'));
      a.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/><rect x="9" y="9" width="6" height="6" rx="1"/></svg>';
      // The lock: the selected area stays where it is while the map is zoomed
      // and panned (store.boxPinnedByUser). Background areas lock it too; then
      // this only shows it.
      const lock = L.DomUtil.create('a', 'mapng-zoom-selection mapng-lock-selection', bar);
      lock.href = '#';
      lock.role = 'button';
      const paintLock = () => {
        const locked = store.boxLocked;
        const byBackground = store.boxLockedByBackground;
        const label = byBackground && store.backgroundDrawn ? t('map.unlockOverMask') : locked ? t('map.unlockSelection') : t('map.lockSelection');
        lock.title = label;
        lock.setAttribute('aria-label', label);
        lock.setAttribute('aria-pressed', String(locked));
        lock.classList.toggle('mapng-lock-selection--on', locked);
        lock.innerHTML = locked
          ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>'
          : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/></svg>';
      };
      paintLock();
      stopLockWatch = watch(() => [store.boxLocked, store.boxLockedByBackground, store.backgroundDrawn, locale.value], paintLock);
      L.DomEvent.disableClickPropagation(bar);
      L.DomEvent.on(a, 'click', (e) => { L.DomEvent.preventDefault(e); zoomToSelection(); });
      L.DomEvent.on(lock, 'click', (e) => {
        L.DomEvent.preventDefault(e);
        // (at any time, whatever holds the lock: by hand, a mask tool, or mask areas already drawn)
        if (!store.boxLocked) flushMove();             // (the area exactly where it is shown now)
        store.toggleBoxLock();
      });
      return bar;
    },
  });
  const Coords = L.Control.extend({
    options: { position: 'topleft' },
    onAdd() {
      const box = L.DomUtil.create('div', 'mapng-coords');
      const row = (key, label, value) => {
        const r = L.DomUtil.create('div', `mapng-coords__row mapng-coords__row--${key}`, box);
        const icon = L.DomUtil.create('span', 'mapng-coords__icon', r);
        icon.innerHTML = key === 'cursor'
          ? '<svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor"><path d="M5 3l14 7-6 2-2 6z"/></svg>'
          : '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 3v18M3 12h18"/></svg>';
        L.DomUtil.create('span', 'mapng-coords__label', r).textContent = label;
        const v = L.DomUtil.create('span', 'mapng-coords__value', r);
        v.textContent = value;
        return v;
      };
      cursorValueEl = row('cursor', t('map.coordsCursor'), '—');
      centerValueEl = row('center', t('map.coordsCrosshair'), coordsText());
      return box;
    },
  });
  // Shortcut hints under the coordinates
  const Keys = L.Control.extend({
    options: { position: 'topleft' },
    onAdd() {
      const box = L.DomUtil.create('div', 'mapng-keys');
      const row = (keys, text) => {
        const r = L.DomUtil.create('div', 'mapng-keys__row', box);
        const k = L.DomUtil.create('span', 'mapng-keys__keys', r);
        keys.forEach((key, i) => {
          if (i) k.append('+');
          L.DomUtil.create('kbd', '', k).textContent = key;
        });
        L.DomUtil.create('span', 'mapng-keys__text', r).textContent = text;
      };
      row([t('map.keyScroll')], t('map.keyZoomCursor'));
      row([t('map.keyCtrl'), t('map.keyScroll')], t('map.keyZoomCrosshair'));
      row([t('map.keyRightClick')], t('map.keyMenu'));
      row(['←↑↓→'], t('map.keyNudge'));
      return box;
    },
  });
  new ZoomBox().addTo(map);
  L.control.scale({ position: 'topleft', maxWidth: 140 }).addTo(map);
  new Coords().addTo(map);
  new Keys().addTo(map);

  // Ctrl + scroll: zoom on the crosshair (the selection stays put); plain
  // scroll zooms toward the mouse. Leaflet reads this option when it zooms,
  // so each wheel event sets it first (capture phase, before Leaflet's own).
  map.getContainer().addEventListener('wheel', (e) => {
    map.options.scrollWheelZoom = e.ctrlKey ? 'center' : true;
  }, { capture: true, passive: true });

  let frame = 0;
  map.on('mousemove', (e) => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      showCursor(formatLatLng(e.latlng.lat, clampLng(e.latlng.lng)));
    });
  });
  map.on('mouseout', () => { cancelAnimationFrame(frame); frame = 0; showCursor('—'); });
};

// One world fills the map's width at the furthest-out zoom (no grey sides).
const fitMinZoom = (map) => {
  const z = minZoomForWidth(map.getSize().x);
  map.setMinZoom(z);
  if (map.getZoom() < z) map.setZoom(z);
};

// The pan limit: the map's centre (the selection) stays on the world, at any
// zoom, with blank space past the edges. (Leaflet's own maxBounds limits the
// view instead, so the centre stopped half a screen short of every edge;
// padding it fails north and south, where Mercator clips at ±85°.)
const keepCenterOnWorld = (map) => {
  const clampPoint = (p, zoom) => {
    const world = 256 * 2 ** zoom;
    return L.point(Math.min(world, Math.max(0, p.x)), Math.min(world, Math.max(0, p.y)));
  };
  // setView / zoom / flyTo: Leaflet asks _limitCenter for every target
  const limitCenter = map._limitCenter;
  map._limitCenter = function (center, zoom, bounds) {
    const limited = limitCenter.call(this, center, zoom, bounds);
    const p = this.project(limited, zoom);
    const clamped = clampPoint(p, zoom);
    return clamped.equals(p) ? limited : this.unproject(clamped, zoom);
  };
  // dragging: hold the pane where the centre is still on the world
  map.dragging._draggable?.on('predrag', function () {
    const half = map.getSize().divideBy(2);
    const origin = map.getPixelOrigin();
    const world = 256 * 2 ** map.getZoom();
    const pos = this._newPos;
    pos.x = Math.min(half.x + origin.x, Math.max(half.x + origin.x - world, pos.x));
    pos.y = Math.min(half.y + origin.y, Math.max(half.y + origin.y - world, pos.y));
  });
  // a fling's coast (inertia): Leaflet sizes it here first; cut it at the edge
  const limitOffset = map._limitOffset;
  map._limitOffset = function (offset, bounds) {
    const limited = limitOffset.call(this, offset, bounds);
    const z = this.getZoom();
    const from = this.getPixelBounds().getCenter();
    const to = clampPoint(from.add(limited), z);
    return to.subtract(from);
  };
  // anything else that still ends past an edge: settle back on it
  map.on('moveend', () => {
    const z = map.getZoom();
    const raw = map.getPixelBounds().getCenter();
    const want = clampPoint(raw, z);
    if (!want.equals(raw)) map.panTo(map.unproject(want, z), { animate: true, duration: 0.25 });
  });
};

// Right-click (or long-press) menu: move the selection here, copy the spot.
const contextMenu = ref(null);   // { x, y, lat, lng } in map-container pixels
const copiedNotice = ref(false);
const closeContextMenu = () => { contextMenu.value = null; };
const centerSelectionHere = () => {
  const m = contextMenu.value;
  closeContextMenu();
  if (!m || !leafletMap.value) return;
  leafletMap.value.panTo([m.lat, m.lng]);
};
const compareSourcesHere = () => {
  const m = contextMenu.value;
  closeContextMenu();
  if (m) store.compareSpot = { lat: m.lat, lng: m.lng };
};
// (the square as a box on the map: 512 m, as the comparison reads)
const compareSpotBounds = computed(() => {
  const c = store.compareSpot; if (!c) return null;
  const dLat = 256 / 111320; const dLng = dLat / Math.cos((c.lat * Math.PI) / 180);
  return [[c.lat - dLat, c.lng - dLng], [c.lat + dLat, c.lng + dLng]];
});
const copyCoordinates = async () => {
  const m = contextMenu.value;
  if (!m) return;
  try {
    await navigator.clipboard.writeText(formatLatLng(m.lat, m.lng));
    copiedNotice.value = true;
    setTimeout(() => { copiedNotice.value = false; closeContextMenu(); }, 900);
  } catch {
    closeContextMenu();
  }
};
const onKeydown = (e) => { if (e.key === 'Escape') closeContextMenu(); };

// Background areas (Location step): the layer draws them and takes the clicks
const store = useMainStore();

// Spawn and quicktravel points, on the map
const pointsEditor = usePointsEditor();
let pointLayer = null;
// the box a point must be in to be exported: the export area (or an upload's crop / coverage)
// (the area the points are exported from (services/spawnPoints.js pointsArea / pointInArea): an upload's own box, the
// road's corridor in road mode, the turned square for a turned tile, else the selection)
const pointsBox = computed(() => {
  const up = uploadedCropBounds.value || (showUploadedCoverageBounds.value ? nativeCoverageBounds.value : null);
  if (up) return { bounds: up };
  if (roadModeOn.value) return pointsArea({ mode: 'road', road: store.road, roadHalfWidthM: store.roadHalfWidthM });
  if (turnFrame.value) return { bounds: turnFrame.value };
  return selectionBounds.value ? { bounds: selectionBounds.value } : null;
});
watch(
  () => [store.points, store.pointTool, store.selectedPointId, pointsBox.value, locale.value],
  () => pointLayer?.update(),
);
const addPointHere = (isDefault) => {
  const m = contextMenu.value;
  closeContextMenu();
  if (!m) return;
  pointsEditor.addPoint({ lat: m.lat, lng: m.lng, heading: 0, isDefault, name: isDefault ? t('spawnPoints.spawnName') : '' });
};
const bgEditor = useBackgroundEditor();
let bgLayer = null;
watch(
  () => [store.backgroundMask, store.backgroundTool, store.advancedMode, store.backgroundDrawn, bgEditor.roadChoices.value, bgEditor.unmaskShape.value, selectionBounds.value],
  () => bgLayer?.update(),
);
// Unlocked again: the box goes back under the crosshair where it was
watch(() => props.boxLocked, (locked, was) => {
  const map = mapRef.value?.leafletObject;
  if (locked || !was || !map) return;
  currentCenter.value = { lat: props.center.lat, lng: props.center.lng };
  lastEmitted = currentCenter.value;
  isMovingProgrammatically.value = true;
  map.off('moveend', onMoveEnd); map.on('moveend', onMoveEnd);
  programmaticTarget = { ...currentCenter.value };
  map.setView([props.center.lat, props.center.lng], map.getZoom(), { animate: true });
});

const onMapReady = (map) => {
  leafletMap.value = map;
  syncReliefLayer();
  syncOwnMapLayer();
  bgLayer = attachBackgroundLayer(map, {
    getMask: () => store.backgroundMask,
    getTool: () => store.backgroundTool,
    getSelectionBounds: () => selectionBounds.value,
    getMetersAcross: () => activeSelectionSizeMeters.value,
    getRoadChoices: () => bgEditor.roadChoices.value,
    getUnmask: () => ({ shape: bgEditor.unmaskShape.value, brushM: bgEditor.brushM.value, background: bgEditor.paintBackground.value, smoothAgain: bgEditor.paintSmooth.value }),
    isActive: () => store.advancedMode && (store.backgroundDrawn || store.backgroundTool !== 'pan'),
    edit: bgEditor.edit,
    setHint: bgEditor.setHint,
    t,
  });
  bgLayer.update();
  pointLayer = attachSpawnPointLayer(map, {
    getPoints: () => store.points,
    getBounds: () => pointsBox.value,
    getTool: () => store.pointTool,
    getSelected: () => store.selectedPointId,
    setSelected: (id) => { store.selectedPointId = id; },
    isActive: () => true,
    editor: pointsEditor,
    t,
  });
  pointLayer.update();
  // (the dim outside the selection: above the tiles, under every overlay)
  map.createPane('mapngMask').style.zIndex = '350';
  map.getPane('mapngMask').style.pointerEvents = 'none';
  maskPaneReady.value = true;
  if (import.meta.env.DEV) window.__mapngMap = map;   // (dev server only: browser checks drive the map)
  fitMinZoom(map);
  map.on('resize', () => fitMinZoom(map));
  keepCenterOnWorld(map);
  addMapTools(map);
  // road mode: a click picks the road there (not while a point tool places points)
  map.on('click', (e) => {
    if (!roadModeOn.value || store.pointTool) return;
    // (with a road on the map a click leads it on to there, a waypoint left; it never replaces the road, useRoadMode.js)
    const mPerPx = (156543.03392 * Math.cos((e.latlng.lat * Math.PI) / 180)) / 2 ** (currentZoom.value || 13);
    roadApi.clickAt({ lat: e.latlng.lat, lng: e.latlng.lng }, 18 * mPerPx);
  });
  map.on('contextmenu', (e) => {
    copiedNotice.value = false;
    // (kept inside the map: the menu is ~220 × 170 px)
    const size = map.getSize();
    contextMenu.value = {
      x: Math.min(e.containerPoint.x, size.x - 220),
      y: Math.min(e.containerPoint.y, size.y - 170),
      lat: e.latlng.lat,
      lng: clampLng(e.latlng.lng),
    };
  });
  map.on('movestart zoomstart click', closeContextMenu);
  window.addEventListener('keydown', onKeydown);
  // Leaflet only notices window resizes. When a side panel opens or closes
  // (My Levels, the sidebar) the map's box changes without one, Leaflet kept
  // its old size, and the centre it reported drifted off the crosshair drawn
  // in the middle of the box. Tell it on every box change; invalidateSize pans
  // so the same place stays in the middle.
  // The new size, then the same centre exactly (a pan by half the size change
  // rounds to whole pixels and nudged the reported centre by a few metres):
  // a programmatic move, reported back as its target, like typed coordinates.
  let resizeFrame = 0;
  mapResizeObserver = new ResizeObserver(() => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      // (read first: the resize itself fires a move that reports the shifted centre)
      const c = { lat: currentCenter.value.lat, lng: currentCenter.value.lng };
      const before = map.getSize();
      isMovingProgrammatically.value = true;
      map.invalidateSize({ pan: false });
      if (before.equals(map.getSize())) { isMovingProgrammatically.value = false; return; }
      map.off('moveend', onMoveEnd);
      map.off('dragstart', onDragStart);
      map.on('moveend', onMoveEnd);
      map.on('dragstart', onDragStart);
      programmaticTarget = c;
      map.setView([c.lat, c.lng], map.getZoom(), { animate: false });
    });
  });
  mapResizeObserver.observe(map.getContainer());
};
let mapResizeObserver = null;
onBeforeUnmount(() => {
  stopLockWatch?.(); window.removeEventListener('keydown', onKeydown); mapResizeObserver?.disconnect(); bgLayer?.destroy(); pointLayer?.destroy(); });
const hotspotWhen = (dot) => {
  const days = daysSince(dot.lastDay);
  if (days === null) return '';
  const ago = days === 0 ? t('hotspots.today') : days === 1 ? t('hotspots.yesterday') : t('hotspots.daysAgo', { n: days });
  return t('hotspots.lastExport', { when: ago });
};
const hotspotText = () => ({
  count: (dot) => t('hotspots.count', { count: dot.total.toLocaleString() }, dot.total),
  tooltip: (dot) => [t('hotspots.count', { count: dot.total.toLocaleString() }, dot.total), hotspotWhen(dot)].filter(Boolean).join(' · ')
    + (dot.cells > 1 ? ` (${t('hotspots.clickToZoom')})` : ''),
  when: hotspotWhen,
  web: t('hotspots.web'),
  desktop: t('hotspots.desktop'),
  moveHere: t('map.centerHere'),
});
watch([leafletMap, showHotspots, hotspotCells, locale], ([map, on, cells]) => {
  if (hotspotLayer) { hotspotLayer.remove(); hotspotLayer = null; }
  if (!map || !on || !cells.length) return;
  hotspotLayer = addHotspotLayer(map, cells, hotspotText(), (dot) => {
    // "Move selection here": to the cell, close enough to see what is there
    map.flyTo([dot.lat, dot.lon], Math.max(map.getZoom(), 13), { duration: 0.8 });
  });
});

// Fix for initial load centering
onMounted(() => {
  nextTick(() => {
    setTimeout(() => {
      if (mapRef.value?.leafletObject) {
        const map = mapRef.value.leafletObject;
        map.invalidateSize();
        map.setView([props.center.lat, props.center.lng], props.zoom, { animate: false });
      }
    }, 200);
  });
});
</script>

<style>
/* Map cursor: a thin crosshair like the selection's (white halo for satellite
   and dark maps), also while dragging; clickable things keep the hand. */
.leaflet-container.leaflet-grab,
.leaflet-dragging .leaflet-container.leaflet-grab,
.leaflet-container.leaflet-grab.leaflet-dragging,
.leaflet-dragging .leaflet-grab { cursor: url("data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%3E%3Cg%20fill%3D%22none%22%20stroke-linecap%3D%22round%22%3E%3Cpath%20d%3D%22M12%202v7M12%2015v7M2%2012h7M15%2012h7%22%20stroke%3D%22%23fff%22%20stroke-width%3D%224%22/%3E%3Cpath%20d%3D%22M12%202v7M12%2015v7M2%2012h7M15%2012h7%22%20stroke%3D%22%231f2937%22%20stroke-width%3D%221.6%22/%3E%3Ccircle%20cx%3D%2212%22%20cy%3D%2212%22%20r%3D%221.6%22%20fill%3D%22%23FF6600%22%20stroke%3D%22%23fff%22%20stroke-width%3D%221%22/%3E%3C/g%3E%3C/svg%3E") 12 12, crosshair; }
.leaflet-dragging .leaflet-grab .leaflet-interactive { cursor: url("data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%3E%3Cg%20fill%3D%22none%22%20stroke-linecap%3D%22round%22%3E%3Cpath%20d%3D%22M12%202v7M12%2015v7M2%2012h7M15%2012h7%22%20stroke%3D%22%23fff%22%20stroke-width%3D%224%22/%3E%3Cpath%20d%3D%22M12%202v7M12%2015v7M2%2012h7M15%2012h7%22%20stroke%3D%22%231f2937%22%20stroke-width%3D%221.6%22/%3E%3Ccircle%20cx%3D%2212%22%20cy%3D%2212%22%20r%3D%221.6%22%20fill%3D%22%23FF6600%22%20stroke%3D%22%23fff%22%20stroke-width%3D%221%22/%3E%3C/g%3E%3C/svg%3E") 12 12, crosshair; }
/* Background areas (backgroundLayer.js): the cross on an open line's middle */
.mapng-bg-x { display: flex; align-items: center; justify-content: center; color: #fff; font: 700 14px/1 var(--font-sans); text-shadow: 0 0 2px #000, 0 0 4px rgba(0, 0, 0, 0.9), 0 1px 2px rgba(0, 0, 0, 0.9); pointer-events: none; }
/* Map tools (MapSelector addMapTools): one look with Leaflet's zoom bar */
.mapng-zoom-selection { display: flex !important; align-items: center; justify-content: center; color: #374151; }
.mapng-zoom-selection:hover { color: var(--brand); }
.mapng-lock-selection--on, .dark .mapng-lock-selection--on { background: var(--brand) !important; color: #fff !important; }
.mapng-lock-selection--on:hover { color: #fff; }
.leaflet-control-scale-line { background: rgba(255, 255, 255, 0.8); border-color: #4b5563; color: #1f2937; font-size: 10px; }
.mapng-coords {
  background: rgba(255, 255, 255, 0.92); color: #1f2937; border-radius: 6px; padding: 3px 7px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.18), 0 0 0 1px rgba(0, 0, 0, 0.08);
  pointer-events: none; white-space: nowrap;
  display: grid; grid-template-columns: auto auto auto; column-gap: 6px; row-gap: 1px; align-items: center;
  font: 10px/16px var(--font-sans);
}
.mapng-coords__row { display: contents; }
.mapng-coords__icon { display: flex; color: #6b7280; }
.mapng-coords__row--center .mapng-coords__icon { color: var(--brand); }
.mapng-coords__label { color: #6b7280; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; font-size: 9px; }
.mapng-coords__value { font-family: var(--font-mono); font-variant-numeric: tabular-nums; min-width: 128px; }
.dark .leaflet-container { background: #111827; }
.dark .leaflet-bar a, .dark .mapng-zoom-selection { background: #1f2937; color: #e5e7eb; border-color: #4b5563; }
.dark .leaflet-bar a:hover { background: #374151; }
/* (Leaflet's own tooltips: spawn points, hotspot dots) */
.dark .leaflet-tooltip { background: #1f2937; color: #e5e7eb; border-color: #4b5563; }
.dark .leaflet-tooltip-top::before { border-top-color: #1f2937; }
.dark .leaflet-tooltip-bottom::before { border-bottom-color: #1f2937; }
.dark .leaflet-tooltip-left::before { border-left-color: #1f2937; }
.dark .leaflet-tooltip-right::before { border-right-color: #1f2937; }
.dark .leaflet-control-attribution { background: rgba(17, 24, 39, 0.8); color: #9ca3af; }
.dark .leaflet-control-attribution a { color: #d1d5db; }
.dark .leaflet-control-scale-line { background: rgba(31, 41, 55, 0.85); color: #e5e7eb; border-color: #9ca3af; text-shadow: none; }
.dark .mapng-coords { background: rgba(31, 41, 55, 0.92); color: #e5e7eb; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4), 0 0 0 1px rgba(255, 255, 255, 0.12); }
.dark .mapng-coords__icon, .dark .mapng-coords__label { color: #9ca3af; }
.dark .mapng-coords__row--center .mapng-coords__icon { color: #FF8533; }
/* Shortcut hints (under the coordinates) */
.mapng-keys {
  background: rgba(255, 255, 255, 0.92); color: #4b5563; border-radius: 6px; padding: 4px 7px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.18), 0 0 0 1px rgba(0, 0, 0, 0.08);
  pointer-events: none; white-space: nowrap; font: 10px/16px var(--font-sans);
  display: grid; grid-template-columns: auto auto; column-gap: 8px; row-gap: 2px; align-items: center;
}
.mapng-keys__row { display: contents; }
.mapng-keys__keys { display: flex; align-items: center; gap: 2px; color: #9ca3af; }
.mapng-keys kbd {
  font: 600 9px/14px var(--font-sans); color: #1f2937; background: #f3f4f6; border: 1px solid #d1d5db;
  border-bottom-width: 2px; border-radius: 4px; padding: 0 4px;
}
.dark .mapng-keys { background: rgba(31, 41, 55, 0.92); color: #d1d5db; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4), 0 0 0 1px rgba(255, 255, 255, 0.12); }
.dark .mapng-keys kbd { color: #e5e7eb; background: #374151; border-color: #4b5563; }
/* Spawn and quicktravel points (spawnPointLayer.js) */
.mapng-point-icon { background: none; border: 0; }
.mapng-point-pin { width: 32px; height: 32px; filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.45)); cursor: grab; }
.mapng-point-pin.is-outside { opacity: 0.85; }
.mapng-point-handle span {
  display: block; width: 14px; height: 14px; border-radius: 9999px; background: #fff;
  border: 3px solid var(--brand); box-shadow: 0 1px 3px rgba(0, 0, 0, 0.45); cursor: crosshair;
}
.mapng-point-tip-warn { color: #dc2626; font-weight: 600; }
.leaflet-container.mapng-placing-point, .leaflet-container.mapng-placing-point.leaflet-grab { cursor: copy; }
/* The selection's size, pinned above its top edge */
.mapng-selection-size { pointer-events: none; }
.mapng-selection-size span {
  position: absolute; left: 0; bottom: 4px; transform: translateX(-50%); white-space: nowrap;
  background: var(--brand); color: #fff; font: 600 10px/16px var(--font-sans); padding: 0 6px; border-radius: 9999px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
}
</style>

<style>
/* Export hotspot popup (services/hotspotLayer.js) */
.mapng-hotspot-popup { min-width: 170px; font: 12px/1.4 var(--font-sans); color: #1f2937; }
.mapng-hotspot-popup__title { font-family: var(--font-display); font-weight: 600; font-size: 14px; margin-bottom: 6px; }
.mapng-hotspot-popup__bar { display: flex; gap: 2px; height: 6px; border-radius: 3px; overflow: hidden; margin-bottom: 4px; }
.mapng-hotspot-popup__bar span { display: block; min-width: 4px; }
.mapng-hotspot-popup__web { background: var(--brand); }
.mapng-hotspot-popup__desktop { background: #3B82F6; }
.mapng-hotspot-popup__legend { display: flex; align-items: center; gap: 4px; font-size: 11px; color: #4b5563; }
.mapng-hotspot-popup__key { display: inline-block; width: 8px; height: 8px; border-radius: 2px; }
.mapng-hotspot-popup__legend .mapng-hotspot-popup__desktop { margin-left: 8px; }
.mapng-hotspot-popup__when { font-size: 11px; color: #6b7280; margin-top: 4px; }
.mapng-hotspot-popup__button {
  margin-top: 8px; width: 100%; padding: 4px 8px; border-radius: 8px; background: var(--brand); color: #fff;
  font-weight: 600; font-size: 11px; border: 0; cursor: pointer;
}
.mapng-hotspot-popup__button:hover { background: var(--brand-500); }
.dark .mapng-hotspot-popup-wrap .leaflet-popup-content-wrapper,
.dark .mapng-hotspot-popup-wrap .leaflet-popup-tip { background: #1f2937; box-shadow: none; }
.dark .mapng-hotspot-popup { color: #e5e7eb; }
.dark .mapng-hotspot-popup__legend { color: #d1d5db; }
.dark .mapng-hotspot-popup__when { color: #9ca3af; }
</style>
