<script lang="ts" setup>
import { storeToRefs } from "pinia";
import { computed } from "vue";

import ShareButton from "./ShareButton.vue";
import SnapshotButton from "./SnapshotButton.vue";

import { PROJECTION_TYPES } from "@/lib/projection/projectionUtils.ts";
import type { TSnapshotOptions } from "@/lib/types/GlobeTypes.ts";
import {
  NORTH_STEPS,
  useGlobeControlStore,
  type TNorthStep,
} from "@/store/store.ts";
import { isPresenterActive } from "@/store/usePresenterSync.ts";
import { isMobileDevice } from "@/ui/common/viewConstants.ts";

defineEmits<{
  onSnapshot: [options: TSnapshotOptions];
  onRotate: [];
  toggleDisplay: [];
}>();

const store = useGlobeControlStore();
const {
  projectionMode,
  isRotating,
  hoverEnabled,
  showDistanceScale,
  northStep,
  northLocked,
} = storeToRefs(store);
const NORTH_ACTIONS: Record<
  TNorthStep,
  { label: string; icon: string; title: string }
> = {
  [NORTH_STEPS.NORTH]: {
    label: "North",
    icon: "fa-compass",
    title: "Turn the globe north up",
  },
  [NORTH_STEPS.LOCK]: {
    label: "Lock north",
    icon: "fa-lock",
    title: "Lock the globe north up",
  },
  [NORTH_STEPS.UNLOCK]: {
    label: "Unlock",
    icon: "fa-unlock",
    title: "Let the globe turn freely again",
  },
};
const northAction = computed(() => NORTH_ACTIONS[northStep.value]);
const valueProbeSupported = computed(
  () => projectionMode.value !== PROJECTION_TYPES.AZIMUTHAL_HYBRID
);
const showPresenter = !isMobileDevice();
</script>

<template>
  <div class="column">
    <div class="grid">
      <SnapshotButton @on-snapshot="(opts) => $emit('onSnapshot', opts)" />
      <button
        class="button cell"
        :class="{ 'is-info': hoverEnabled && valueProbeSupported }"
        type="button"
        :title="
          !valueProbeSupported
            ? 'Data Picker is unavailable in Azimuthal Hybrid projection'
            : hoverEnabled
              ? 'Disable Data Picker readout on hover'
              : 'Enable Data Picker readout on hover'
        "
        :disabled="!valueProbeSupported"
        @click="store.toggleHoverEnabled"
      >
        <span class="icon">
          <i class="fas fa-crosshairs"></i>
        </span>
        <span> Data Picker </span>
      </button>
      <button
        class="button cell"
        :class="{ 'is-info': showDistanceScale }"
        type="button"
        :title="
          showDistanceScale ? 'Hide distance scale' : 'Show distance scale'
        "
        :aria-pressed="showDistanceScale"
        @click="showDistanceScale = !showDistanceScale"
      >
        <span class="icon">
          <i class="fas fa-ruler-horizontal" aria-hidden="true"></i>
        </span>
        <span> Scale </span>
      </button>
      <button
        class="button cell"
        :class="{ 'is-info': isRotating }"
        type="button"
        :title="
          projectionMode !== PROJECTION_TYPES.NEARSIDE_PERSPECTIVE
            ? 'Rotate the projection around longitude'
            : 'Rotate the globe'
        "
        @click="() => $emit('onRotate')"
      >
        <span class="icon">
          <i class="fas fa-rotate"></i>
        </span>
        <span> Rotate </span>
      </button>
      <button
        class="button cell"
        type="button"
        :title="northAction.title"
        :disabled="
          projectionMode !== PROJECTION_TYPES.NEARSIDE_PERSPECTIVE &&
          !northLocked
        "
        @click="store.stepNorthAction"
      >
        <span class="icon">
          <i class="fas" :class="northAction.icon" aria-hidden="true"></i>
        </span>
        <span> {{ northAction.label }} </span>
      </button>
      <ShareButton class="cell" />
      <button
        v-if="showPresenter"
        class="button cell"
        :class="{ 'is-info': isPresenterActive }"
        type="button"
        :title="
          isPresenterActive
            ? 'Close the presenter window'
            : 'Open a second window for presenting (controls stay here, display goes there)'
        "
        @click="() => $emit('toggleDisplay')"
      >
        <span class="icon">
          <i class="fas fa-display"></i>
        </span>
        <span> Present </span>
      </button>
    </div>
  </div>
</template>
