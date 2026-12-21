<script lang="ts" setup>
import { storeToRefs } from "pinia";
import { computed } from "vue";

import { ProjectionHelper } from "@/lib/projection/projectionUtils.ts";
import { useGlobeControlStore } from "@/store/store.ts";

const store = useGlobeControlStore();
const { bearing, northLocked } = storeToRefs(store);

/** A bearing in [-180, 180], to a tenth of a degree. */
function normalizeBearing(degrees: number) {
  // Bearings and longitudes both wrap modulo 360° into the same signed range.
  const turned = ProjectionHelper.normalizeLongitude(degrees);
  return Math.round(turned * 10) / 10;
}

const shownBearing = computed(() =>
  northLocked.value ? 0 : normalizeBearing(bearing.value)
);

// whether the input holds typed text that is not applied yet
let edited = false;

function onCommit(event: Event) {
  if (!edited) {
    return;
  }
  edited = false;
  const input = event.target as HTMLInputElement;
  const degrees = input.valueAsNumber;
  if (!Number.isFinite(degrees) || northLocked.value) {
    input.value = String(shownBearing.value);
    return;
  }
  const normalized = normalizeBearing(degrees);
  input.value = String(normalized);
  if (normalized !== shownBearing.value) {
    store.requestBearing(normalized);
  }
}
</script>

<template>
  <div class="w-100 projection-center">
    <div class="label is-size-7 mb-1">Bearing (°)</div>
    <div class="columns is-mobile is-variable is-1 projection-columns">
      <div class="column is-narrow">
        <button
          class="button is-rounded compass-dial"
          type="button"
          aria-label="Reset bearing to north"
          :title="northLocked ? 'North is locked' : 'Reset to north'"
          :disabled="northLocked"
          @click="store.requestNorthReset"
        >
          <span
            class="is-flex is-flex-direction-column is-align-items-center"
            :style="{
              transform: `rotate(${-shownBearing}deg)`,
              transition: 'transform 150ms ease-out',
            }"
          >
            <span class="is-size-7 has-text-weight-bold">N</span>
            <i
              class="fa-solid fa-location-arrow fa-rotate-by"
              style="--fa-rotate-angle: -45deg"
              aria-hidden="true"
            ></i>
          </span>
        </button>
      </div>
      <div class="column">
        <input
          class="input projection-input"
          type="number"
          step="1"
          aria-label="Bearing in degrees clockwise from north"
          :value="shownBearing"
          :readonly="northLocked"
          @input="edited = true"
          @keydown.enter="onCommit"
          @blur="onCommit"
        />
      </div>
      <div class="column is-narrow">
        <button
          class="button"
          :class="{ 'is-info': northLocked }"
          type="button"
          :aria-pressed="northLocked"
          :title="northLocked ? 'North locked' : 'Keep north up'"
          @click="store.toggleNorthLock"
        >
          <span class="icon">
            <i
              class="fa-solid"
              :class="northLocked ? 'fa-lock' : 'fa-lock-open'"
              aria-hidden="true"
            ></i>
          </span>
          <span>Keep north up</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.compass-dial {
  width: 2.5em;
  padding: 0;
}
</style>
