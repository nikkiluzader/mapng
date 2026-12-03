<template>
  <!-- What to build's quick select (the Setup step): Everything, Clean driving, Roads only, Scenery only. In
       Advanced it switches the features in the Export step's list (a hand-made mix reads Custom); Basic builds the
       preset as it is. Rules: services/buildContent.js; state: composables/useBuildContent.js. -->
  <div class="space-y-1">
    <div class="flex flex-wrap gap-1" role="radiogroup" :aria-label="t('build.quickSelect')" data-testid="content-preset">
      <button
        v-for="p in PRESET_IDS" :key="p" type="button" role="radio"
        :aria-checked="active === p" :data-testid="`preset-${p}`"
        class="px-2 py-0.5 rounded-full border text-caption transition-colors"
        :class="active === p
          ? 'border-brand bg-brand-50/60 text-brand-800 font-semibold dark:bg-brand/15 dark:text-brand-200'
          : 'border-gray-300 text-gray-700 hover:border-brand dark:border-gray-600 dark:text-gray-200'"
        @click="pick(p)"
      >{{ t(`build.preset_${p}`) }}</button>
      <span v-if="advanced && active === 'custom'" class="px-2 py-0.5 rounded-full border border-dashed border-gray-400 text-caption text-gray-600 dark:text-gray-300">{{ t('build.preset_custom') }}</span>
    </div>
    <p class="text-caption leading-snug text-gray-500 dark:text-gray-400">{{ t(`build.presetHint_${active}`) }}</p>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { PRESET_IDS } from '../../services/buildContent.js';
import { advancedPreset, basicPreset, applyPreset } from '../../composables/useBuildContent.js';

const props = defineProps({ advanced: { type: Boolean, default: false } });
const { t } = useI18n();
const active = computed(() => (props.advanced ? advancedPreset.value : basicPreset.value));
const pick = (p) => { if (props.advanced) applyPreset(p); else basicPreset.value = p; };
</script>
