<template>
  <!-- Setup > Downloads and storage. Desktop: a download speed limit for Generate and the export (desktop/runner/
       throttle.mjs), how much the caches keep (desktop/main.js trimCaches), their sizes and a button that empties
       them. Website: what the browser keeps (services/dataCache.js) and the same button. Testers asked for both on
       Discord (bandwidth shared with roommates; 13 GB in the app's folder). -->
  <SettingCard>
    <template v-if="desktopApp">
      <SettingRow :label="t('setup.storage.speed')" :hint="t('setup.storage.speedHint')">
        <select :value="info?.downloadKBps ?? 0" :class="SELECT_XS" data-testid="download-speed" :disabled="!info" @change="set({ downloadKBps: Number($event.target.value) })">
          <option v-for="k in info?.kbpsChoices || [0]" :key="k" :value="k">{{ k ? speedLabel(k) : t('setup.storage.speedNone') }}</option>
        </select>
      </SettingRow>
      <SettingRow :label="t('setup.storage.keep')" :more="t('setup.storage.keepMore')" :more-label="t('build.tune.more')" :less-label="t('build.tune.less')">
        <select :value="info?.cacheGB ?? 8" :class="SELECT_XS" data-testid="cache-size" :disabled="!info" @change="set({ cacheGB: Number($event.target.value) })">
          <option v-for="g in info?.gbChoices || [8]" :key="g" :value="g">{{ g ? t('setup.storage.keepGB', { n: g }) : t('setup.storage.keepNone') }}</option>
        </select>
      </SettingRow>
      <!-- (the sizes come after the settings: the app counts its folders in the background, the last count shown
           meanwhile; counted inside the first call, the window froze while 400,000 cache files were sized) -->
      <p v-if="info?.bytes" class="text-caption leading-snug text-gray-500 dark:text-gray-400" :class="counting ? 'opacity-60' : ''" data-testid="storage-sizes">
        {{ t('setup.storage.sizes', { d: size(info.bytes.downloads), e: size(info.bytes.exportPieces), t: size(info.bytes.terrains), l: size(info.bytes.levels) }) }}
      </p>
      <p v-else-if="info" class="text-caption leading-snug text-gray-500 dark:text-gray-400" data-testid="storage-counting">{{ t('setup.storage.counting') }}</p>
    </template>
    <p v-else class="text-caption leading-snug text-gray-500 dark:text-gray-400" data-testid="storage-sizes">
      {{ t('setup.storage.web', { d: size(webBytes), max: size(MAX_BYTES) }) }}
    </p>
    <div class="flex items-center gap-2">
      <button
        type="button" data-testid="clear-cache" :disabled="clearing"
        class="px-2 py-0.5 rounded border border-gray-300 dark:border-gray-600 text-caption text-gray-700 dark:text-gray-200 hover:border-brand hover:text-brand disabled:opacity-50"
        @click="clear"
      >{{ t('setup.storage.clear') }}</button>
      <span v-if="note" class="text-caption text-gray-500 dark:text-gray-400">{{ note }}</span>
    </div>
  </SettingCard>
</template>

<script setup>
import { ref, onMounted, watch } from 'vue';
import { useMainStore } from '../../stores/mainStore.js';
import { useI18n } from 'vue-i18n';
import SettingCard from '../base/SettingCard.vue';
import SettingRow from '../base/SettingRow.vue';
import { SELECT_XS } from '../base/controlStyles.js';
import { desktopApp } from '../../services/platform/desktop.js';
import { dataCacheBytes, clearDataCache, MAX_BYTES } from '../../services/dataCache.js';

const { t, n: num } = useI18n();
const info = ref(null);
const webBytes = ref(0);
const clearing = ref(false);
const note = ref('');

const size = (b) => {
  const v = Number(b) || 0;
  if (v >= 1024 ** 3) return `${num(v / 1024 ** 3, { maximumFractionDigits: 1 })} GB`;
  return `${num(Math.round(v / 1024 ** 2))} MB`;
};
const speedLabel = (k) => (k >= 1024 ? `${num(k / 1024, { maximumFractionDigits: 1 })} MB/s` : `${k} KB/s`);

const counting = ref(false);
// (the folders' sizes: asked for apart from the settings, so the rows are there at once. fresh: the folders changed
// (a job ended, the caches were emptied or trimmed), count again; else the app's last count is good)
const sizes = async (fresh) => {
  if (!desktopApp?.storageSizes) return;
  counting.value = true;
  try { const bytes = await desktopApp.storageSizes({ fresh }); if (info.value) info.value = { ...info.value, bytes }; }
  catch (err) { console.warn('[Storage] sizes unavailable:', err?.message || err); } finally { counting.value = false; }
};
const refresh = async (fresh = false) => {
  try {
    if (desktopApp?.storage) { info.value = await desktopApp.storage(); sizes(fresh); }
    else webBytes.value = await dataCacheBytes();
  } catch (err) { console.warn('[Storage] sizes unavailable:', err?.message || err); }
};
const set = async (patch) => { try { info.value = await desktopApp.setStorage(patch); sizes(false); } catch (err) { console.warn('[Storage] not saved:', err?.message || err); } };
const clear = async () => {
  clearing.value = true; note.value = '';
  try {
    if (desktopApp?.clearCache) {
      const r = await desktopApp.clearCache();
      info.value = r; sizes(false);
      note.value = r?.busy ? t('setup.storage.busy') : t('setup.storage.cleared');
    } else {
      await clearDataCache();
      webBytes.value = 0;
      note.value = t('setup.storage.cleared');
    }
  } catch (err) { console.warn('[Storage] not cleared:', err?.message || err); } finally { clearing.value = false; }
};
onMounted(() => refresh());
// (Generate and the export add to the caches: the sizes follow a new terrain and the end of a job)
const store = useMainStore();
watch(() => [store.terrainData, store.exportStepOpen], () => refresh(true));
defineExpose({ refresh });
</script>
