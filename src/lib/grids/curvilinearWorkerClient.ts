import type { TCurvilinearHoverIndexData } from "./curvilinearCalculations.ts";
import {
  CurvilinearWorkerRequestType,
  type TCurvilinearWorkerRequest,
} from "./curvilinearWorkerProtocol.ts";
import {
  copyGridWorkerArray,
  createGridGeometryWorkerClient,
} from "./gridGeometryWorkerClient.ts";
import type { TGridGeometryWorkerMetadata } from "./gridGeometryWorkerProtocol.ts";
import type { TGridGeometryBatch } from "./gridWorkerTypes.ts";

const hoverIndexClient = createGridGeometryWorkerClient<
  TCurvilinearWorkerRequest,
  TGridGeometryWorkerMetadata,
  TGridGeometryBatch,
  TCurvilinearHoverIndexData
>(
  () =>
    new Worker(new URL("./curvilinear.worker.ts", import.meta.url), {
      type: "module",
    })
);

export function buildCurvilinearHoverIndex(
  latitudes: Float32Array,
  longitudes: Float32Array
) {
  return hoverIndexClient
    .build(
      (requestId) => {
        const latitudesCopy = copyGridWorkerArray(latitudes);
        const longitudesCopy = copyGridWorkerArray(longitudes);
        return {
          message: {
            requestId,
            type: CurvilinearWorkerRequestType.HOVER_INDEX,
            latitudes: latitudesCopy,
            longitudes: longitudesCopy,
          },
          transfer: [latitudesCopy.buffer, longitudesCopy.buffer],
        };
      },
      { onMetadata: () => {}, onBatch: () => {} }
    )
    .then((result) => result.hoverIndexData);
}

export function terminateCurvilinearWorker() {
  hoverIndexClient.terminate();
}
