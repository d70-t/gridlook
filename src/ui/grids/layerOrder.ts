import { LAYER_KINDS, type TLayerEntry } from "@/store/store.ts";

export function getLayerRenderOrder(
  stack: readonly TLayerEntry[],
  layerId: string
) {
  const gridIndex = stack.findIndex((entry) => entry.kind === LAYER_KINDS.GRID);
  const layerIndex = stack.findIndex((entry) => entry.id === layerId);
  const delta = gridIndex - layerIndex;
  return delta > 0 ? 10 + delta : Math.max(delta, -9);
}
