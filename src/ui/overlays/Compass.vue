<script lang="ts" setup>
import { onLongPress, useEventListener } from "@vueuse/core";
import { storeToRefs } from "pinia";
import { computed, ref } from "vue";

import { useGlobeControlStore } from "@/store/store.ts";

const store = useGlobeControlStore();
const { bearing, northLocked } = storeToRefs(store);
const title = computed(() =>
  northLocked.value
    ? "North. The view is locked north up. Shift + click or long press to unlock"
    : "North. Click to turn it up, shift + click or long press to lock the view north up"
);

const button = ref<HTMLButtonElement>();
// A long press is the shift + click of a screen without a shift key. The
// click its release makes is none.
let longPressed = false;
useEventListener(button, "pointerdown", () => {
  longPressed = false;
});
onLongPress(button, (event) => {
  if (event.button !== 0) {
    return;
  }
  longPressed = true;
  store.toggleNorthLock();
});

function onClick(event: MouseEvent) {
  // Only a click made with the pointer can be the release of a long press
  // (`detail` counts its clicks). One from the keyboard is none, also after
  // a long press whose release made no click and left the flag set.
  const released = longPressed && event.detail > 0;
  longPressed = false;
  if (released) {
    return;
  }
  if (event.shiftKey) {
    store.toggleNorthLock();
  } else {
    store.requestNorthReset();
  }
}
</script>

<template>
  <button
    ref="button"
    class="compass button is-rounded"
    :class="northLocked ? 'is-link' : 'is-dark'"
    type="button"
    :title="title"
    :aria-label="title"
    @click="onClick"
    @contextmenu.prevent
  >
    <span class="icon" :style="{ transform: `rotate(${-bearing}deg)` }">
      <i class="fas fa-arrow-up" aria-hidden="true"></i>
    </span>
    <span v-if="northLocked" class="icon">
      <i class="fas fa-lock" aria-hidden="true"></i>
    </span>
  </button>
</template>

<style scoped>
/* the corner no other overlay takes, below the 56px title bar that lies over
   it while the controls panel is closed */
.compass {
  position: absolute;
  top: 66px;
  left: 18px;
}
</style>
