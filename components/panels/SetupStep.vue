<template>
  <!-- Step 0, Setup: the choices made once for the whole map, before the area is picked. Each row is a label with
       its details behind the info button; a hint line only where the label alone does not say it.
       State: composables/useLevelSetup.js (read by the Export step), useWorkflow.js, useBuildContent.js,
       useBaseTexture.js; the map-line switches are the control panel's (v-model). Basic shows the few that
       matter to everyone. -->
  <div class="space-y-5" data-testid="setup-step">
    <!-- what is being made -->
    <SettingSection v-if="advanced" id="mapng-sec-making" :title="t('setup.making')" :icon="Package" storage-key="mapng_ui_sec_setup_making">
      <div role="radiogroup" :aria-label="t('wizard.making')" class="grid grid-cols-3 gap-1 p-1 rounded-lg bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700" data-testid="workflow-choice">
        <button
          v-for="w in WORKFLOWS" :key="w" type="button" role="radio" :aria-checked="workflow === w" :data-testid="`workflow-${w}`"
          class="px-2 py-1 rounded text-caption transition-colors"
          :class="workflow === w ? 'bg-brand text-white shadow-sm font-medium' : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-white dark:hover:bg-gray-700'"
          @click="workflow = w"
        >{{ t(`wizard.flow_${w}`) }}</button>
      </div>
      <p class="text-caption leading-snug text-gray-500 dark:text-gray-400">{{ t(`wizard.flowHint_${workflow}`) }}</p>
    </SettingSection>

    <!-- how much MapNG shapes the elevation (Basic: always Ready to drive) -->
    <SettingSection v-if="advanced" id="mapng-sec-terrain" :title="t('setup.terrain')" :icon="Mountain" storage-key="mapng_ui_sec_setup_terrain">
      <TerrainChoice :elevation-source="elevationSource" :upload="upload" />
    </SettingSection>

    <!-- the level's look -->
    <SettingSection v-if="showLevel" :title="t('setup.look')" :icon="Palette" storage-key="mapng_ui_sec_setup_look">
      <SettingCard>
        <SettingRow :label="t('exportPanel.baseTexture')" :more="t('setup.baseTextureMore')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')">
          <select :value="baseTexture" :class="SELECT_XS" data-testid="setup-base-texture" @change="setBaseTexture($event.target.value)">
            <option value="game" :disabled="!fetchOSM">{{ t('exportPanel.gameTexture') }}</option>
            <option value="hybrid">{{ t('exportPanel.satelliteHybrid') }}</option>
            <option value="satellite">{{ t('exportPanel.satellite') }}</option>
            <option value="osm" :disabled="!fetchOSM">{{ t('exportPanel.osm') }}</option>
            <option v-if="hasPainted" value="painted">{{ t('exportPanel.touchedUp') }}</option>
            <option value="none">{{ t('exportPanel.none') }}</option>
          </select>
        </SettingRow>
        <template v-if="baseTexture === 'game' && advanced">
          <SettingRow indent :label="t('exportPanel.gameTextureBlend')" :hint="busyHint" :more="t('exportPanel.gameTextureBlendHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')">
            <input
              type="range" min="0" max="100" step="1" class="w-24 accent-brand"
              :value="setup.gameTextureBlend.value" :aria-label="t('exportPanel.gameTextureBlend')" data-testid="setup-blend"
              @input="setup.gameTextureBlend.value = Number($event.target.value)"
              @change="setup.commitGameTextureBlend()"
            />
            <span class="w-8 text-right text-caption tabular-nums text-gray-600 dark:text-gray-300">{{ setup.gameTextureBlend.value }}%</span>
          </SettingRow>
          <SettingRow indent :label="t('exportPanel.gameTextureGround')" :more="t('exportPanel.gameTextureGroundHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')">
            <select v-model="setup.gameTextureGround.value" :class="SELECT_XS" data-testid="game-texture-ground" :disabled="setup.textureBusy.value === 'repainting'">
              <option v-for="g in GAME_TEXTURE_GROUNDS" :key="g" :value="g">{{ t(`exportPanel.gameTextureGround_${g}`) }}</option>
            </select>
          </SettingRow>
        </template>
        <SettingRow :label="t('exportPanel.ui.buildingTextures')" :more="t('exportPanel.ui.buildingTexturesHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')">
          <select v-model="setup.buildingTextures.value" :class="SELECT_XS" data-testid="building-textures" :disabled="!fetchOSM">
            <option value="off">{{ t('exportPanel.ui.buildingTexturesOff') }}</option>
            <option value="1k">{{ t('exportPanel.ui.buildingTextures_1k') }}</option>
            <option value="2k">{{ t('exportPanel.ui.buildingTextures_2k') }}</option>
          </select>
        </SettingRow>
        <p v-if="fetchOSM && texturePackCredits.length" class="-mt-1 pl-1 text-micro leading-snug text-gray-500 dark:text-gray-400" data-testid="building-textures-credit">
          <i18n-t keypath="exportPanel.ui.buildingTexturesCredit" tag="span">
            <template #names>
              <template v-for="(c, i) in texturePackCredits" :key="c.url"><span v-if="i">, </span><a :href="c.url" target="_blank" rel="noopener noreferrer" class="underline hover:text-brand">{{ c.name }}</a> ({{ c.licence }})</template>
            </template>
          </i18n-t>
        </p>
        <SettingRow
          check :model-value="setup.pbrSource.value === 'osm'" @update:model-value="setup.pbrSource.value = $event ? 'osm' : 'none'"
          :label="t('exportPanel.pbrMaterials')" :more="t('exportPanel.ui.pbrHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')"
          :disabled="!fetchOSM" :disabled-reason="t('controlPanel.ui.needsOsmOn')"
        />
        <SettingRow v-if="advanced" :label="t('exportPanel.viewDistance')" :more="t('exportPanel.ui.viewDistanceHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')">
          <select v-model="setup.viewDistance.value" :class="SELECT_XS">
            <option :value="AUTO_VIEW_DISTANCE">{{ t('setup.viewDistanceAuto') }}</option>
            <option v-for="m in VIEW_DISTANCES_M" :key="m" :value="m">{{ m / 1000 }} km</option>
          </select>
        </SettingRow>
      </SettingCard>
    </SettingSection>

    <!-- what goes in -->
    <SettingSection v-if="showLevel" :title="t('build.title')" :icon="Trees" storage-key="mapng_ui_sec_setup_content">
      <ContentPreset :advanced="advanced" />
      <div v-if="advanced" class="pt-1 text-xs text-gray-700 dark:text-gray-200">{{ t('exportPanel.ui.forestDensity') }}</div>
      <div v-if="advanced" role="radiogroup" :aria-label="t('exportPanel.ui.forestDensity')" class="grid grid-cols-4 gap-1 p-1 rounded-lg bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
        <button
          v-for="k in FOREST_DENSITY_KEYS" :key="k" type="button" role="radio" :aria-checked="setup.forestDensity.value === k"
          class="px-1 py-1 rounded text-caption transition-colors"
          :class="setup.forestDensity.value === k ? 'bg-brand text-white shadow-sm font-medium' : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-white dark:hover:bg-gray-700'"
          @click="setup.forestDensity.value = k"
        >{{ t(`exportPanel.ui.forestDensity_${k}`) }}</button>
      </div>
      <p v-if="advanced" class="text-caption leading-snug text-gray-500 dark:text-gray-400">{{ t(`exportPanel.ui.forestDensityHint_${setup.forestDensity.value}`) }}</p>
    </SettingSection>

    <!-- roads and the map's lines (the map-line switches change Generate, so the assets too) -->
    <SettingSection v-if="advanced" id="mapng-sec-setup-roads" :title="t('setup.roads')" :icon="Route" storage-key="mapng_ui_sec_setup_roads">
      <SettingCard>
        <template v-if="showLevel">
          <SettingRow :label="t('exportPanel.ui.roadSurface')" :hint="t(`build.tune.surface_${setup.roadSurface.value}`)">
            <select v-model="setup.roadSurface.value" :class="[SELECT_XS, 'max-w-[9.5rem]']" data-testid="road-surface" :aria-label="t('exportPanel.ui.roadSurface')">
              <option value="decal">{{ t('exportPanel.ui.roadSurface_decal') }}</option>
              <option value="mesh">{{ t('exportPanel.ui.roadSurface_mesh') }}</option>
              <option value="hero">{{ t('exportPanel.ui.roadSurface_hero') }}</option>
            </select>
          </SettingRow>
          <SettingRow check v-model="setup.decalSidewalks.value" :label="t('exportPanel.ui.decalSidewalks')" :more="t('exportPanel.ui.decalSidewalksHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')" />
          <SettingRow v-if="!setup.decalSidewalks.value" indent :label="t('exportPanel.ui.curbHeight')" :more="t('exportPanel.ui.curbHeightHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')">
            <select v-model="setup.curbHeight.value" :class="SELECT_XS" :aria-label="t('exportPanel.ui.curbHeight')">
              <option v-for="k in CURB_HEIGHT_KEYS" :key="k" :value="k">{{ t(`exportPanel.ui.curbHeight_${k}`) }}</option>
            </select>
          </SettingRow>
          <SettingRow check v-model="setup.assumeParking.value" :label="t('exportPanel.ui.assumeParking')" :more="t('exportPanel.ui.assumeParkingHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')" />
          <SettingRow check v-model="setup.levelPaths.value" data-testid="level-paths" :label="t('exportPanel.ui.levelPaths')" :more="t('exportPanel.ui.levelPathsHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')" />
          <SettingRow check v-model="setup.followSurvey.value" data-testid="follow-survey" :label="t('exportPanel.ui.followSurvey')" :more="t('exportPanel.ui.followSurveyHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')" />
          <SettingRow check v-model="setup.lidarDecks.value" :label="t('exportPanel.lidarDecks')" :more="t('exportPanel.ui.lidarDecksHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')" />
        </template>
        <!-- (services/satRoadWidth.js: off unless chosen; it downloads fine satellite tiles along the roads at Generate) -->
        <SettingRow
          check data-testid="measure-road-widths" v-model="measureRoadWidths"
          :label="t('controlPanel.measureRoadWidths')" :hint="measuredNote" :more="t('controlPanel.measureRoadWidthsHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')"
          :disabled="!fetchOSM" :disabled-reason="t('controlPanel.ui.needsOsmOn')"
        />
        <!-- (services/roadCurves.js: off, Generate rounds the corners of roads, railways and paths) -->
        <SettingRow
          check data-testid="osm-lines-as-drawn" :model-value="osmLinesAsDrawn" @update:model-value="$emit('update:osmLinesAsDrawn', $event)"
          :label="t('controlPanel.osmLinesAsDrawn')" :more="t('controlPanel.osmLinesAsDrawnHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')"
          :disabled="!fetchOSM" :disabled-reason="t('controlPanel.ui.needsOsmOn')"
        />
        <!-- (services/areaCurves.js: on, Generate rounds the curve corners of paved areas) -->
        <SettingRow
          check data-testid="paved-areas-rounded" :model-value="pavedAreasRounded" @update:model-value="$emit('update:pavedAreasRounded', $event)"
          :label="t('controlPanel.pavedAreasRounded')" :more="t('controlPanel.pavedAreasRoundedHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')"
          :disabled="!fetchOSM" :disabled-reason="t('controlPanel.ui.needsOsmOn')"
        />
      </SettingCard>
    </SettingSection>

    <!-- terrain beyond the map's edges: downloaded right after Generate (services/exportData.js) -->
    <SettingSection v-if="showLevel" :title="t('exportPanel.ui.cardSurroundings')" :icon="Globe2" storage-key="mapng_ui_sec_setup_backdrop">
      <SettingCard>
        <p v-if="roadArea" class="text-caption leading-snug text-gray-500 dark:text-gray-400" data-testid="backdrop-road-off">{{ t('setup.backdropRoadOff') }}</p>
        <p v-else-if="turnedArea" class="text-caption leading-snug text-gray-500 dark:text-gray-400" data-testid="backdrop-turned-off">{{ t('setup.backdropTurnedOff') }}</p>
        <template v-else>
          <SettingRow :label="t('exportPanel.includeBackdrop')" :hint="t(`exportPanel.ui.backdropHint_${setup.backdropSource.value}`)">
            <select v-model="setup.backdropSource.value" :class="SELECT_XS" data-testid="setup-backdrop">
              <option value="off">{{ t('exportPanel.ui.backdropOff') }}</option>
              <option value="global30m">{{ t('exportPanel.ui.backdropGlobal') }}</option>
              <option value="mapterhorn">{{ t('exportPanel.ui.backdropMapterhorn') }}</option>
              <option value="usgs1m">{{ t('exportPanel.ui.backdropUsgs') }}</option>
              <option value="kron86">{{ t('exportPanel.ui.backdropKron86') }}</option>
              <option value="gpxz" :disabled="!gpxzOk">GPXZ</option>
            </select>
          </SettingRow>
          <SettingRow
            v-if="setup.backdropSource.value !== 'off'" indent :label="t('exportPanel.ui.backdropImagery')"
            :disabled="setup.backdropSource.value !== 'global30m'" :disabled-reason="t('exportPanel.ui.backdropImageryOwn')"
          >
            <select v-model="setup.backdropImagery.value" :class="SELECT_XS" :disabled="setup.backdropSource.value !== 'global30m'">
              <option v-for="id in BACKDROP_IMAGERY_IDS" :key="id" :value="id">{{ t(`exportPanel.ui.backdropImagery_${id}`) }}</option>
            </select>
          </SettingRow>
        </template>
      </SettingCard>
    </SettingSection>

    <!-- the level's limits and extras -->
    <SettingSection v-if="advanced && showLevel" :title="t('build.limits')" :icon="SlidersHorizontal" storage-key="mapng_ui_sec_setup_limits">
      <SettingCard>
        <SettingRow check :model-value="!setup.safeCaps.value" @update:model-value="setup.safeCaps.value = !$event" :label="t('exportPanel.ui.buildEverything')" :more="t('exportPanel.ui.buildEverythingHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')" />
        <SettingRow check v-model="setup.bundleOsm.value" data-testid="bundle-osm" :label="t('exportPanel.ui.bundleOsm')" :more="t('exportPanel.ui.bundleOsmHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')" />
        <SettingRow check v-model="setup.groundModels.value" data-testid="ground-models" :label="t('exportPanel.ui.groundModels')" :hint="groundModelsForced ? t('setup.groundModelsForced') : ''" :more="t('exportPanel.ui.groundModelsHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')" />
        <!-- (big square maps: in chunks of 2048 px joined into one terrain, or as one grid; services/chunkLayout.js) -->
        <SettingRow :label="t('exportPanel.ui.chunkMode')" :more="t('exportPanel.ui.chunkModeHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')">
          <select v-model="setup.chunkMode.value" :class="SELECT_XS" data-testid="chunk-mode" :aria-label="t('exportPanel.ui.chunkMode')">
            <option v-for="k in CHUNK_MODES" :key="k" :value="k">{{ t(`exportPanel.ui.chunkMode_${k}`) }}</option>
          </select>
        </SettingRow>
      </SettingCard>
    </SettingSection>

    <!-- downloads: a speed limit (desktop), what the caches keep, and a button that empties them -->
    <!-- Extras: looks laid over the whole level (services/winterWonderland.js) -->
    <SettingSection v-if="showLevel" id="mapng-sec-setup-extras" :title="t('setup.extras')" :icon="CandyCane" storage-key="mapng_ui_sec_setup_extras">
      <SettingCard>
        <SettingRow check v-model="setup.winterWonderland.value" data-testid="winter-wonderland" :label="t('exportPanel.ui.winterWonderland')" :more="t('exportPanel.ui.winterWonderlandHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')" />
        <!-- (its parts, each with a switch: shown while the extra is on) -->
        <template v-if="setup.winterWonderland.value">
          <SettingRow check v-model="setup.winterIcyRoads.value" data-testid="winter-icy-roads" :label="t('exportPanel.ui.winterIcyRoads')" :more="t('exportPanel.ui.winterIcyRoadsHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')" />
          <SettingRow check v-model="setup.winterSnowfall.value" data-testid="winter-snowfall" :label="t('exportPanel.ui.winterSnowfall')" :more="t('exportPanel.ui.winterSnowfallHint')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')" />
        </template>
      </SettingCard>
    </SettingSection>

    <SettingSection :title="t('setup.storage.title')" :icon="HardDrive" storage-key="mapng_ui_sec_setup_storage" :default-open="false">
      <DownloadsStorage />
    </SettingSection>
  </div>
</template>

<script setup>
import { computed, toRaw } from 'vue';
import { useI18n } from 'vue-i18n';
import { Package, Mountain, Palette, Trees, Route, Globe2, SlidersHorizontal, HardDrive, CandyCane } from 'lucide-vue-next';
import DownloadsStorage from '../controls/DownloadsStorage.vue';
import { CHUNK_MODES } from '../../services/chunkLayout.js';
import SettingSection from '../base/SettingSection.vue';
import SettingCard from '../base/SettingCard.vue';
import SettingRow from '../base/SettingRow.vue';
import { SELECT_XS } from '../base/controlStyles.js';
import TerrainChoice from '../ui/TerrainChoice.vue';
import ContentPreset from '../controls/ContentPreset.vue';
import { useMainStore } from '../../stores/mainStore.js';
import { useWorkflow, WORKFLOWS } from '../../composables/useWorkflow.js';
import { useLevelSetup } from '../../composables/useLevelSetup.js';
import { useBaseTexture } from '../../composables/useBaseTexture.js';
import { useMeasureRoadWidths } from '../../composables/useMeasureRoadWidths.js';
import { VIEW_DISTANCES_M, AUTO_VIEW_DISTANCE } from '../../services/viewDistance.js';
import { texturePackOf } from '../../services/buildingTexturePackStore.js';
import { BACKDROP_IMAGERY_IDS } from '../../services/backdropImagery.js';
import { GAME_TEXTURE_GROUNDS } from '../../services/gameTextureBlend.js';
import { WIDTH_SOURCE_TAG } from '../../services/satRoadWidth.js';

defineProps({
  elevationSource: { type: String, default: '' },
  upload: { type: Boolean, default: false },
  fetchOSM: { type: Boolean, default: true },
  gpxzOk: { type: Boolean, default: false },
  osmLinesAsDrawn: { type: Boolean, default: false },
  pavedAreasRounded: { type: Boolean, default: false },
});
defineEmits(['update:osmLinesAsDrawn', 'update:pavedAreasRounded']);

const { t } = useI18n();
const store = useMainStore();
const advanced = computed(() => store.advancedMode);
const { workflow, showLevel } = useWorkflow();
const setup = useLevelSetup();
const { baseTexture, setBaseTexture } = useBaseTexture();
const { on: measureRoadWidths } = useMeasureRoadWidths();
const FOREST_DENSITY_KEYS = ['light', 'normal', 'dense', 'veryDense'];
const CURB_HEIGHT_KEYS = ['standard', 'low', 'flush'];

const hasPainted = computed(() => !!store.terrainData?.paintedTextureBlob);
const texturePackCredits = computed(() => texturePackOf(setup.buildingTextures.value)?.credits || []);
const busyHint = computed(() => (setup.textureBusy.value === 'repainting' ? t('exportPanel.gameTextureBlendRepainting') : setup.textureBusy.value === 'preparing' ? t('exportPanel.gameTextureBlendPreparing') : ''));
// (no backdrop along a road, nor round a turned area yet: services/surroundingTiles.js fetches north-up)
const roadArea = computed(() => store.areaMode === 'road');
const turnedArea = computed(() => !roadArea.value && Number(store.areaAngle) % 360 !== 0);
// (a level along a road or of several tiles is always built as models: exportBeamNGLevel.js shaped levels)
const groundModelsForced = computed(() => roadArea.value || (store.tiles?.length || 0) > 1);
// (after Generate: how many of the map's roads the satellite measured, and what a change needs)
const measuredNote = computed(() => {
  const features = toRaw(store.terrainData)?.osmFeatures;
  if (!Array.isArray(features)) return '';
  let n = 0; let total = 0;
  for (const f of features) { if (f?.type !== 'road') continue; total++; if (f.tags?.[WIDTH_SOURCE_TAG] === 'satellite') n++; }
  if (n > 0) return t('exportPanel.ui.measuredWidthsUsedOf', { n, total }) + (measureRoadWidths.value ? '' : ` ${t('exportPanel.ui.measuredWidthsNowOff')}`);
  return measureRoadWidths.value ? t('exportPanel.ui.measuredWidthsOnNone') : '';
});
</script>
