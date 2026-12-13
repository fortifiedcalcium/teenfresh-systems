<script setup lang="ts">
import { christmasOn } from "~/lib/features";

// Christmas decorations on every page: a string of lights hung along the top edge and a little snow drifting down. Purely decorative and
// out of the way: it never takes clicks, never blocks a page (it sits under dialogs), has no text, and is hidden from screen readers.
// Under "reduce motion" the lights stay lit but do not twinkle and the snow is not drawn. It decides in the browser (not on the server),
// so the page the server sends never differs from the one the browser builds. Dates and the switch-off: christmasOn() in lib/features.ts.
const on = ref(false);
onMounted(() => { on.value = christmasOn(); });
</script>

<template>
  <div v-if="on" class="xmas" aria-hidden="true">
    <div class="xmas__lights">
      <svg v-for="n in 60" :key="n" class="xmas__unit" viewBox="0 0 64 34" focusable="false">
        <path class="xmas__wire" d="M0 1.5 Q32 13 64 1.5" />
        <g class="xmas__bulb"><rect x="29.5" y="8" width="5" height="4" rx="1" class="xmas__cap" /><path d="M32 11 c-5 0-7 6-4.5 10 1.5 2.5 3 3 4.5 3 s3-.5 4.5-3 c2.5-4-.5-10-4.5-10z" class="xmas__glass" /></g>
      </svg>
    </div>
    <div class="xmas__snow"><i v-for="n in 22" :key="n" class="xmas__flake" /></div>
  </div>
</template>
