<script lang="ts" setup>
import type { TCoordinateSummary } from "./types.ts";

defineProps<{
  latitude: TCoordinateSummary | null;
  longitude: TCoordinateSummary | null;
}>();

function formatValue(value: unknown): string {
  if (typeof value === "number") {
    return value.toFixed(6);
  }
  if (typeof value === "object" && value !== null) {
    return JSON.stringify(value, null, 2);
  }
  return String(value);
}
</script>

<template>
  <section class="info-section">
    <h4 class="title is-6">Spatial Coverage</h4>
    <p v-if="!latitude && !longitude" class="has-text-grey-light">
      No lat/lon coordinates found for this grid type.
    </p>
    <template
      v-for="(axis, label) in { Latitude: latitude, Longitude: longitude }"
      :key="label"
    >
      <div v-if="axis" :class="{ 'mb-4': axis === latitude }">
        <p class="is-size-7 has-text-weight-semibold mb-2">
          {{ label }}
          <span class="has-text-grey-light has-text-weight-normal"
            >({{ axis.length.toLocaleString() }} values)</span
          >
        </p>
        <div class="mb-2">
          <code> min {{ formatValue(axis.min) }} </code>
          →
          <code> max {{ formatValue(axis.max) }} </code>
        </div>
        <div v-if="axis.dimensions.length" class="content">
          <table class="table is-narrow is-fullwidth is-size-7">
            <thead>
              <tr>
                <th>Dimension</th>
                <th>Shape</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="dim in axis.dimensions" :key="dim.name">
                <td>
                  <code>{{ dim.name }}</code>
                </td>
                <td>{{ dim.size.toLocaleString() }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <details class="is-size-7">
          <summary class="has-text-grey coord-details-summary">
            Raw sample values
          </summary>
          <template
            v-for="(values, title) in {
              'First 10': axis.first10,
              'Last 10': axis.last10,
            }"
            :key="title"
          >
            <p class="has-text-weight-semibold mt-2 mb-1">{{ title }}:</p>
            <div class="tags">
              <span
                v-for="(val, i) in values"
                :key="i"
                class="tag is-light is-family-monospace"
                :class="axis === latitude ? 'is-info' : 'is-warning'"
                >{{ formatValue(val) }}</span
              >
            </div>
          </template>
        </details>
      </div>
    </template>
  </section>
</template>
