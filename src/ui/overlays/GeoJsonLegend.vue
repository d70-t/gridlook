<script setup lang="ts">
import { computed } from "vue";

import {
  resolveChoroplethRange,
  scanFeatureProperty,
} from "@/lib/layers/geojsonChoropleth.ts";
import { getGeoJsonLayerData } from "@/lib/layers/geojsonLayerData.ts";
import type { TColorMap } from "@/lib/shaders/colormapShaders.ts";
import { LAYER_KINDS, useGlobeControlStore } from "@/store/store.ts";
import { formatValue } from "@/utils/formatValue.ts";

// One legend per visible GeoJSON layer coloured by a property, stacked above
// the distance scale. The gradients are the prerendered colormap images the
// hover readout samples.
const store = useGlobeControlStore();

type TLegendEntry = {
  id: string;
  name: string;
  property: string;
  colormap: TColorMap;
  low: number;
  high: number;
};

const legendEntries = computed<TLegendEntry[]>(() => {
  const entries: TLegendEntry[] = [];
  for (const layer of store.layerStack) {
    const style = layer.geojsonStyle;
    // geojsonNumericProperties is set once the data is there
    const data =
      layer.kind === LAYER_KINDS.GEOJSON &&
      layer.visible &&
      layer.geojsonNumericProperties
        ? getGeoJsonLayerData(layer.id)
        : undefined;
    if (!data || !style?.colorBy) {
      continue;
    }
    const range = resolveChoroplethRange(
      scanFeatureProperty(data, style.colorBy).autoRange,
      style
    );
    if (range) {
      entries.push({
        id: layer.id,
        name: layer.name,
        property: style.colorBy,
        colormap: style.colormap,
        ...range,
      });
    }
  }
  return entries;
});

function colormapImage(colormap: TColorMap) {
  return `${import.meta.env.BASE_URL}static/colormaps/${colormap}.webp`;
}
</script>

<template>
  <div v-if="legendEntries.length" class="geojson-legend is-position-absolute">
    <div
      v-for="entry in legendEntries"
      :key="entry.id"
      class="map-overlay-card is-size-7 mt-2"
    >
      <p class="has-text-weight-bold is-clipped" :title="entry.name">
        {{ entry.name }}
      </p>
      <p class="has-text-grey-light is-clipped">{{ entry.property }}</p>
      <img
        class="geojson-legend-gradient"
        :src="colormapImage(entry.colormap)"
        :alt="`${entry.colormap} colormap`"
      />
      <p class="is-flex is-justify-content-space-between">
        <span>{{ formatValue(entry.low) }}</span>
        <span>{{ formatValue(entry.high) }}</span>
      </p>
    </div>
  </div>
  <div v-else />
</template>

<style scoped>
.geojson-legend {
  left: 18px;
  bottom: 64px;
  width: 12rem;
}

.geojson-legend-gradient {
  display: block;
  width: 100%;
  height: 10px;
}
</style>
