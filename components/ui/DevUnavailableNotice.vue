<template>
  <!-- The dead man's switch (worker/dms.js, worker-dms/): when it has triggered, a strip across the top of the app
       on the website and in the desktop app (its /api requests go to mapng.com) says the developer is unavailable
       and links the handoff page. Closing it lasts until the app is opened again. -->
  <div
    v-if="status?.mia && !closed"
    role="status"
    class="flex items-start gap-2 px-4 py-2 bg-sky-100 dark:bg-sky-900 border-b border-sky-300 dark:border-sky-700 text-sky-950 dark:text-sky-50 text-xs"
  >
    <Info :size="16" class="shrink-0 mt-0.5" />
    <p class="flex-1 leading-snug">
      <strong>{{ t('devUnavailable.title') }}</strong>
      {{ t('devUnavailable.body') }}
      <a :href="status.page" target="_blank" rel="noopener noreferrer" class="underline font-semibold">{{ t('devUnavailable.link') }}</a>
    </p>
    <button
      type="button"
      class="shrink-0 p-1 rounded hover:bg-sky-200 dark:hover:bg-sky-800"
      :aria-label="t('devUnavailable.dismiss')"
      :title="t('devUnavailable.dismiss')"
      @click="close"
    >
      <X :size="14" />
    </button>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { Info, X } from 'lucide-vue-next';

const { t } = useI18n();
const status = ref(null);
const KEY = 'mapng_devUnavailableClosed';
const closed = ref(false);
try { closed.value = sessionStorage.getItem(KEY) === '1'; } catch { /* fine without */ }
const close = () => { closed.value = true; try { sessionStorage.setItem(KEY, '1'); } catch { /* fine without */ } };

onMounted(async () => {
  try {
    const r = await fetch('/api/status', { cache: 'no-cache' });
    if (!r.ok) return;
    const s = await r.json();
    // (only a link to the site's own page, whatever the answer says)
    if (s?.mia === true) status.value = { mia: true, page: 'https://mapng.com/dms' };
  } catch { /* offline, or a server without the switch: nothing to show */ }
});
</script>
