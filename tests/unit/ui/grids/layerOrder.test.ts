import { expect, it } from "vitest";

import { createBuiltinLayer, LAYER_KINDS } from "@/store/store.ts";
import { getLayerRenderOrder } from "@/ui/grids/layerOrder.ts";

// The first entry of the stack is drawn on top.
function stackAround(above: number, below: number) {
  const layer = createBuiltinLayer(LAYER_KINDS.COASTLINES);
  return [
    ...Array.from({ length: above }, (_, i) => ({
      ...layer,
      id: `above-${above - i}`,
    })),
    createBuiltinLayer(LAYER_KINDS.GRID),
    ...Array.from({ length: below }, (_, i) => ({
      ...layer,
      id: `below-${i + 1}`,
    })),
  ];
}

it.each([
  ["above-2", 12],
  ["above-1", 11],
  ["grid", 0],
  ["below-1", -1],
  ["below-9", -9],
  ["below-10", -9],
])("gives layer %s the render order %i", (id, order) => {
  expect(getLayerRenderOrder(stackAround(2, 10), id)).toBe(order);
});
