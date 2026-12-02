import { ref, watch } from 'vue';
import { PAVED_AREAS_ROUNDED_KEY } from '../services/areaCurves.js';

// Map data > Round paved area outlines (services/areaCurves.js): off by default. Shared by the setting (ControlPanel)
// and the generation key (App.vue).
const read = () => { try { return localStorage.getItem(PAVED_AREAS_ROUNDED_KEY) === 'true'; } catch { return false; } };
const on = ref(read());
watch(on, (v) => { try { localStorage.setItem(PAVED_AREAS_ROUNDED_KEY, String(v)); } catch { /* not kept */ } });

export const usePavedAreasRounded = () => ({ on });
