<script lang="ts" setup>
import { computed, ref, watch } from "vue";

import queryVariable, { type TNercVariable } from "@/lib/data/variableQuery.ts";
import type { TVarInfo } from "@/lib/types/GlobeTypes.ts";
import CollapsibleText from "@/ui/common/CollapsibleText.vue";

const props = defineProps<{
  varname?: string | null;
  variableLongName: string | null;
  variableStandardName: string | null;
  variableUnits: string | null;
  derivedFrom?: TVarInfo["derivedFrom"];
}>();

const nercInfo = ref<TNercVariable | null>(null);

const relations = computed(() => {
  if (!nercInfo.value) {
    return [];
  }
  const { replacedBy, replaces, alternatives } = nercInfo.value;
  return [
    { label: "Replaced by", links: replacedBy },
    { label: "Replaces", links: replaces },
    { label: "Alternatives", links: alternatives },
  ].filter(({ links }) => links.length);
});

let nercRequestId = 0;

watch(
  () => props.variableStandardName,
  async (standardName) => {
    const requestId = ++nercRequestId;
    nercInfo.value = null;
    if (!standardName) {
      return;
    }
    const result = await queryVariable(standardName);
    if (requestId === nercRequestId) {
      nercInfo.value = result;
    }
  },
  { immediate: true }
);
</script>

<template>
  <section class="info-section">
    <h4
      class="title is-6 is-flex is-justify-content-space-between is-align-items-center"
    >
      <span style="text-wrap: nowrap">Current Variable</span>
      <code>{{ varname }}</code>
    </h4>
    <div class="content">
      <p v-if="derivedFrom" class="is-size-7">
        <span class="tag is-info is-light mr-1">Derived</span>
        The strength of the horizontal vector field shown by the streamlines,
        calculated as <code>√(u² + v²)</code> from
        <code>{{ derivedFrom.u }}</code> (u) and
        <code>{{ derivedFrom.v }}</code> (v). It is computed in GridLook and is
        not stored in the dataset.
      </p>
      <table class="table is-narrow is-fullwidth is-size-7">
        <tbody>
          <tr>
            <td><strong>Long name</strong></td>
            <td>
              <span v-if="variableLongName">{{ variableLongName }}</span>
              <span v-else class="has-text-grey-light">-</span>
            </td>
          </tr>
          <tr>
            <td><strong>Standard name</strong></td>
            <td>
              <div
                class="is-flex is-align-items-baseline is-justify-content-space-between"
                style="gap: 0.25rem"
              >
                <span
                  v-if="variableStandardName"
                  style="word-break: break-all; min-width: 0"
                >
                  <a
                    v-if="nercInfo"
                    :href="nercInfo.variable.Url.value"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <code>{{ variableStandardName }}</code>
                  </a>
                  <code v-else>{{ variableStandardName }}</code>
                </span>
                <span v-else class="has-text-grey-light">-</span>
                <span
                  v-if="nercInfo"
                  class="tag is-success is-light is-size-7 is-flex-shrink-0"
                  title="Recognised CF standard name"
                  >CF</span
                >
              </div>
            </td>
          </tr>
          <tr>
            <td><strong>Units</strong></td>
            <td>
              <code v-if="variableUnits">{{ variableUnits }}</code>
              <span v-else class="has-text-grey-light">-</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <details v-if="nercInfo" class="is-size-7 mt-2">
      <summary class="has-text-grey coord-details-summary">
        CF standard name info (NERC)
        <span
          v-if="nercInfo.variable.Deprecated.value === 'true'"
          class="tag is-danger is-light is-size-7 ml-1"
          >DEPRECATED</span
        >
      </summary>
      <div class="mt-2">
        <div v-if="nercInfo.variable.Definition?.value" class="mb-2">
          <CollapsibleText :text="nercInfo.variable.Definition.value" />
        </div>
        <table
          v-if="relations.length"
          class="table is-narrow is-fullwidth is-size-7"
        >
          <tbody>
            <tr v-for="{ label, links } in relations" :key="label">
              <td>
                <strong>{{ label }}</strong>
              </td>
              <td>
                <span v-for="v in links" :key="v.Url.value" class="mr-2">
                  <a
                    :href="v.Url.value"
                    target="_blank"
                    rel="noopener noreferrer"
                    >{{ v.PrefLabel.value }}</a
                  >
                </span>
              </td>
            </tr>
          </tbody>
        </table>
        <p class="is-size-7 is-italic has-text-grey-light">
          Variable information provided by The NERC Vocabulary Server (NVS),
          National Oceanography Centre – BODC,
          <a
            href="https://vocab.nerc.ac.uk"
            target="_blank"
            rel="noopener noreferrer"
            >vocab.nerc.ac.uk</a
          >
        </p>
      </div>
    </details>
  </section>
</template>
