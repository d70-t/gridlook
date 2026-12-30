<script setup lang="ts">
import { onMounted, onUpdated, ref } from "vue";

import type { THistogramTooltip } from "./colorbarUtils.ts";

import { clamp } from "@/utils/math.ts";

const props = defineProps<{ tooltip: THistogramTooltip }>();
const box = ref<HTMLElement>();

function position() {
  const el = box.value!;
  const { width, height } = el.getBoundingClientRect();
  const { x, top } = props.tooltip;
  const margin = 4;
  const edge = width / 2 + margin;
  el.style.left = `${clamp(x, edge, window.innerWidth - edge)}px`;
  const above = top - margin - height;
  el.style.top = `${above < margin ? top + margin : above}px`;
}

onMounted(position);
onUpdated(position);
</script>

<template>
  <div ref="box" class="histogram-tooltip box" role="tooltip">
    <div><span class="tt-label">Range</span> {{ tooltip.range }}</div>
    <div class="has-text-weight-semibold">
      <span class="tt-label">Frequency</span> {{ tooltip.frequency }}
    </div>
    <div v-if="tooltip.beyond" class="tt-beyond mt-1 is-italic">
      ⚠ {{ tooltip.beyond }}
    </div>
  </div>
</template>

<style scoped>
.histogram-tooltip {
  position: fixed;
  pointer-events: none;
  z-index: 1000;
  /* override Bulma box's default 1.25rem padding */
  padding: 5px 10px;
  font-size: 13px;
  transform: translateX(-50%);
  white-space: nowrap;
  line-height: 1.5;
}

.tt-beyond {
  font-size: 10px;
  opacity: 0.7;
}

.tt-label {
  opacity: 0.6;
  font-weight: 400;
  margin-right: 2px;
}
</style>
