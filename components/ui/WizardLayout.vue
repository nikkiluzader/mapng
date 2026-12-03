<template>
  <!-- The control panel as a wizard: the mode switch, a stepper, one step's
       settings (scrolling), and a bottom bar that is always there (what the
       button will build, and the button).
       Every step stays mounted (v-show in the panel): switching steps keeps
       what was typed, and the export panel keeps its state. -->
  <div class="flex-1 min-h-0 flex flex-col">
    <!-- the mode switch: Basic/Advanced -->
    <div v-if="$slots.bar" class="px-3 py-2 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900">
      <slot name="bar" />
    </div>

    <!-- the steps -->
    <nav
      class="grid border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900"
      :style="{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }"
      role="tablist"
      :aria-label="t('wizard.steps')"
    >
      <button
        v-for="(step, i) in steps"
        :key="step.key || i"
        type="button"
        role="tab"
        :aria-selected="modelValue === i + first"
        :disabled="step.locked"
        :title="step.locked ? step.lockedReason : step.label"
        class="flex flex-col items-center gap-0.5 px-1 pt-2 pb-1.5 border-b-[3px] text-caption font-semibold transition-colors min-w-0"
        :class="modelValue === i + first
          ? 'border-brand text-brand'
          : step.locked
            ? 'border-transparent text-gray-300 dark:text-gray-600 cursor-not-allowed'
            : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-100'"
        @click="go(i + first)"
      >
        <span
          class="w-5 h-5 rounded-full border-2 flex items-center justify-center font-display text-micro font-bold"
          :class="modelValue === i + first
            ? 'bg-brand border-brand text-white'
            : step.done
              ? 'border-brand text-brand'
              : step.locked ? 'border-gray-200 dark:border-gray-700' : 'border-gray-300 dark:border-gray-600'"
        >
          <Check v-if="step.done && modelValue !== i + first" :size="11" :stroke-width="3" />
          <Lock v-else-if="step.locked" :size="10" />
          <template v-else>{{ i + first }}</template>
        </span>
        <span class="truncate max-w-full">{{ step.label }}</span>
      </button>
    </nav>

    <!-- this step's settings -->
    <div ref="scroller" class="flex-1 min-h-0 overflow-y-auto custom-scrollbar bg-gray-50/50 dark:bg-gray-800/50 p-5">
      <!-- Expand all / Collapse all, for a step with sections to fold -->
      <SectionToggleAll v-if="group && sectionCount > 1" class="-mt-2 mb-3" @set="group.setAll" />
      <slot :step="modelValue" />
      <div class="flex items-center justify-between pt-5">
        <button
          type="button"
          class="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:border-brand hover:text-brand transition-colors"
          :class="{ invisible: modelValue <= first }"
          @click="go(modelValue - 1)"
        ><ChevronLeft :size="14" />{{ t('wizard.back') }}</button>
        <button
          type="button"
          class="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:border-brand hover:text-brand transition-colors"
          :class="{ invisible: !nextOpen }"
          @click="go(modelValue + 1)"
        >{{ t('wizard.next') }}<ChevronRight :size="14" /></button>
      </div>
    </div>

    <!-- always there: what will be built, and the button -->
    <div v-if="$slots.footer" class="px-4 pt-2.5 pb-3 border-t border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 space-y-2">
      <slot name="footer" :step="modelValue" />
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue';
import SectionToggleAll from '../base/SectionToggleAll.vue';
import { useSectionGroup } from '../../composables/useSectionGroup.js';
import { useI18n } from 'vue-i18n';
import { Check, ChevronLeft, ChevronRight, Lock } from 'lucide-vue-next';

const props = defineProps({
  // [{ key, label, done?, locked?, lockedReason? }]
  steps: { type: Array, required: true },
  // the step shown, from `first`
  modelValue: { type: Number, default: 1 },
  // the first step's number (0: the Setup step comes before step 1)
  first: { type: Number, default: 1 },
});
const emit = defineEmits(['update:modelValue']);
const { t } = useI18n({ useScope: 'global' });

const scroller = ref(null);
const go = (n) => {
  const step = props.steps[n - props.first];
  if (!step || step.locked) return;
  emit('update:modelValue', n);
};
const nextOpen = computed(() => {
  const next = props.steps[props.modelValue + 1 - props.first];
  return !!next && !next.locked;
});
// (a new step starts at its top)
watch(() => props.modelValue, () => { if (scroller.value) scroller.value.scrollTop = 0; }, { flush: 'post' });

// The sections on screen in this step (a step with one or none needs no buttons).
// Counted from the page: sections come and go with the mode and the data.
const group = useSectionGroup();
const sectionCount = ref(0);
const countSections = () => {
  const el = scroller.value; if (!el) return;
  let n = 0;
  for (const sec of el.querySelectorAll('[data-setting-section]')) if (sec.offsetParent !== null) n++;
  sectionCount.value = n;
};
let observer = null;
onMounted(() => {
  countSections();
  if (typeof MutationObserver !== 'undefined' && scroller.value) {
    observer = new MutationObserver(() => countSections());
    observer.observe(scroller.value, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
  }
});
onBeforeUnmount(() => observer?.disconnect());
watch(() => props.modelValue, countSections, { flush: 'post' });

defineExpose({ scroller });
</script>
