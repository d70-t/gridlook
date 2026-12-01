<script lang="ts" setup>
import { computed } from "vue";

import { useGlobeControlStore } from "@/store/store.ts";

const store = useGlobeControlStore();

const OFFSET_Y = 14;
const MAX_PROPERTIES = 12;

// The feature stays until the pointer moves; its layer may be hidden or
// removed before that.
const feature = computed(() => {
  const hovered = store.hoveredGeoJsonFeature;
  return hovered &&
    store.layerStack.some(
      (layer) => layer.id === hovered.layerId && layer.visible
    )
    ? hovered
    : undefined;
});

const properties = computed(() =>
  Object.entries(feature.value?.properties ?? {})
);

function formatPropertyValue(value: unknown) {
  if (value === null || value === undefined) {
    return "—";
  }
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
</script>

<template>
  <div
    v-if="feature"
    class="map-overlay-card geojson-hover-readout is-position-fixed is-size-7"
    :style="{
      left: `${feature.screenX}px`,
      top: `${feature.screenY + OFFSET_Y}px`,
    }"
  >
    <p class="has-text-weight-bold">{{ feature.layerName }}</p>
    <p
      v-for="[key, value] in properties.slice(0, MAX_PROPERTIES)"
      :key="key"
      class="is-clipped"
    >
      <span class="has-text-grey-light">{{ key }}</span>
      {{ formatPropertyValue(value) }}
    </p>
    <p v-if="properties.length === 0" class="has-text-grey-light">
      no properties
    </p>
    <p v-if="properties.length > MAX_PROPERTIES" class="has-text-grey-light">
      +{{ properties.length - MAX_PROPERTIES }} more
    </p>
  </div>
  <div v-else />
</template>

<style scoped>
/* below the pointer, so the grid's readout above it stays visible */
.geojson-hover-readout {
  transform: translate(-50%, 0);
  z-index: 1050;
  max-width: 24rem;
  white-space: nowrap;
}
</style>
