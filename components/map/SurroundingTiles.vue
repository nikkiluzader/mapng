<template>
  <SettingSection v-model:open="isExpanded" :title="t('map.surrounding.title')" :icon="LayoutGrid">
    <template v-if="isExpanded">
      <p class="text-micro text-gray-500 dark:text-gray-400 leading-tight">
        {{ t('map.surrounding.description') }}
      </p>

      <!-- 3×3 Interactive Grid -->
      <div class="grid grid-cols-3 gap-1.5 max-w-[180px] mx-auto py-1">
        <template v-for="pos in gridOrder" :key="pos">
          <!-- Center cell (not selectable) -->
          <div 
            v-if="pos === 'CENTER'"
            class="aspect-square rounded-lg bg-brand/15 border-2 border-brand/60 flex items-center justify-center select-none"
            :title="t('map.surrounding.centerTileTitle')"
          >
            <span class="text-caption font-bold text-brand">C</span>
          </div>

          <!-- Surrounding tile cell -->
          <button 
            v-else
            @click="toggle(pos)"
            :title="t('map.surrounding.tileTitle', { label: labels[pos], pos })"
            :class="[
              'aspect-square rounded-lg border-2 flex items-center justify-center transition-all duration-150 text-caption font-semibold',
              selected.has(pos)
                ? 'bg-emerald-100 dark:bg-emerald-900/40 border-emerald-500 dark:border-emerald-400 text-emerald-700 dark:text-emerald-300 shadow-sm shadow-emerald-200 dark:shadow-none'
                : 'bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-400 dark:text-gray-500 hover:border-gray-400 dark:hover:border-gray-400 hover:text-gray-600 dark:hover:text-gray-300'
            ]"
          >
            {{ labels[pos] }}
          </button>
        </template>
      </div>

      <!-- Select All / Clear -->
      <div class="flex items-center justify-center gap-3 text-micro">
        <button @click="selectAll" class="text-brand hover:underline font-medium">{{ t('map.surrounding.selectAll') }}</button>
        <span class="text-gray-300 dark:text-gray-600">|</span>
        <button @click="clearAll" class="text-gray-500 dark:text-gray-400 hover:underline">{{ t('map.surrounding.clear') }}</button>
      </div>

      <!-- Show on Map toggle -->
      <div class="flex items-center justify-between p-2 rounded bg-gray-50 dark:bg-gray-700 border border-gray-200 dark:border-gray-600">
          <label class="text-micro text-gray-700 dark:text-gray-300 flex items-center gap-1.5 cursor-pointer">
              <LayoutGrid :size="10" class="text-blue-500" />
              {{ t('map.surrounding.showOnMap') }}
          </label>
          <input 
              type="checkbox" 
              v-model="showOnMap"
              :class="CHECKBOX"
          />
      </div>

      <!-- Satellite Quality -->
      <div class="space-y-1">
        <span class="text-micro text-gray-500 dark:text-gray-400 font-medium">{{ t('map.surrounding.satelliteQuality') }}</span>
        <select 
          v-model.number="satZoom"
          :class="SELECT_SM"
        >
          <option v-for="q in qualities" :key="q.value" :value="q.value">
            {{ q.label }} — {{ q.desc }}
          </option>
        </select>
      </div>

      <!-- Output Info -->
      <div class="text-micro text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-gray-700/50 p-2 rounded border border-gray-200 dark:border-gray-600 space-y-0.5">
        <div class="flex justify-between">
          <span>{{ t('map.surrounding.outputSize') }}</span>
          <span class="text-gray-700 dark:text-gray-300 font-medium">{{ outputSize }}×{{ outputSize }}px</span>
        </div>
        <div class="flex justify-between">
          <span>{{ t('map.surrounding.scale') }}</span>
          <span class="text-gray-700 dark:text-gray-300 font-medium">1m/px</span>
        </div>
        <div class="flex justify-between">
          <span>{{ t('map.surrounding.perTileArea') }}</span>
          <span class="text-gray-700 dark:text-gray-300 font-medium">{{ resolution }}×{{ resolution }}m</span>
        </div>
        <p class="text-nano text-gray-400 dark:text-gray-500 pt-1 leading-tight">{{ t('map.surrounding.upsampleNote') }}</p>
      </div>

      <!-- Download Button -->
      <button
        @click="handleDownload"
        :disabled="selected.size === 0 || isDownloading || !terrainData"
        :class="[
          'w-full py-2.5 text-xs font-bold rounded-lg transition-all flex items-center justify-center gap-2',
          selected.size > 0 && !isDownloading && terrainData
            ? 'bg-gray-800 dark:bg-gray-200 text-white dark:text-gray-900 hover:bg-gray-700 dark:hover:bg-gray-300 shadow-sm'
            : 'bg-gray-200 dark:bg-gray-700 text-gray-400 dark:text-gray-500 cursor-not-allowed'
        ]"
      >
        <Loader2 v-if="isDownloading" :size="14" class="animate-spin" />
        <Download v-else :size="14" />
        <span v-if="isDownloading" class="truncate">{{ downloadStatus }}</span>
        <span v-else-if="!terrainData && selected.size > 0">{{ t('map.surrounding.generateTerrainFirst') }}</span>
        <span v-else>{{ t('map.surrounding.download', { count: selected.size }) }}</span>
      </button>

      <!-- Cancel link -->
      <button
        v-if="isDownloading"
        @click="cancelDownload"
        class="w-full text-center text-micro text-gray-500 hover:text-red-500 transition-colors py-1"
      >
        {{ t('map.surrounding.cancel') }}
      </button>
    </template>
  </SettingSection>
</template>

<script setup>
import SettingSection from '../base/SettingSection.vue';
import { ref, computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { LayoutGrid, ChevronDown, Download, Loader2 } from 'lucide-vue-next';
import { CHECKBOX, SELECT_SM } from '../base/controlStyles.js';
import {
  GRID_ORDER,
  POSITIONS,
  SATELLITE_QUALITY,
  POSITION_LABELS,
  fetchSurroundingTiles,
  downloadSurroundingTilesZip,
} from '../../services/surroundingTiles';

const { t } = useI18n({ useScope: 'global' });

const props = defineProps({
  terrainData: { type: Object, default: null },
  center:      { type: Object, required: true },
  resolution:  { type: Number, required: true },
});

const emit = defineEmits(['update:selectedPositions', 'update:showOnMap']);

// --- State ---
const isExpanded = ref(false);
const selected = ref(new Set());
const satZoom = ref(14);
const isDownloading = ref(false);
const downloadStatus = ref('');
const showOnMap = ref(true);
let abortController = null;

// --- Constants ---
const gridOrder = GRID_ORDER;
const qualities = SATELLITE_QUALITY;
const labels = POSITION_LABELS;

// --- Computed ---
const outputSize = computed(() => props.resolution);

// Emit selected positions whenever they change
watch([selected, showOnMap, isExpanded], () => {
  const positionsArray = isExpanded.value && showOnMap.value ? [...selected.value] : [];
  emit('update:selectedPositions', positionsArray);
  emit('update:showOnMap', isExpanded.value && showOnMap.value);
}, { immediate: true });

// --- Actions ---
const toggle = (pos) => {
  const next = new Set(selected.value);
  if (next.has(pos)) next.delete(pos);
  else next.add(pos);
  selected.value = next;
};

const selectAll = () => {
  selected.value = new Set(POSITIONS.map(p => p.key));
};

const clearAll = () => {
  selected.value = new Set();
};

const handleDownload = async () => {
  if (selected.value.size === 0 || !props.terrainData?.bounds) return;

  if (abortController) abortController.abort();
  abortController = new AbortController();

  isDownloading.value = true;
  downloadStatus.value = t('map.surrounding.statusStarting');

  try {
    // (one tile at a time: fetched, packed and let go, services/surroundingTiles.js)
    const signal = abortController.signal;
    const positions = [...selected.value];
    const fetchOne = async (pos) => {
      const r = await fetchSurroundingTiles(props.terrainData.bounds, [pos], props.resolution, satZoom.value, (s) => { downloadStatus.value = s; }, signal);
      return r?.[pos] || null;
    };
    await downloadSurroundingTilesZip(
      fetchOne,
      props.terrainData.bounds,
      props.center,
      props.resolution,
      (s) => { downloadStatus.value = s; },
      { positions, metersPerPixel: Number(props.terrainData?.processingMetersPerPixel) || 1 },
    );

    downloadStatus.value = t('map.surrounding.statusDone');
    setTimeout(() => { if (!isDownloading.value) return; isDownloading.value = false; }, 1500);
  } catch (error) {
    if (error.name === 'AbortError') {
      downloadStatus.value = t('map.surrounding.statusCancelled');
      return;
    }
    console.error('Surrounding tiles failed:', error);
    alert(t('map.surrounding.error'));
  } finally {
    isDownloading.value = false;
    abortController = null;
  }
};

const cancelDownload = () => {
  if (abortController) {
    abortController.abort();
    abortController = null;
  }
  isDownloading.value = false;
};
</script>
