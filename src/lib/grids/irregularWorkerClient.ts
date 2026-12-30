import { createGridGeometryWorkerClient } from "./gridGeometryWorkerClient.ts";
import type { TGridPointBatch } from "./gridWorkerTypes.ts";
import type {
  TIrregularWorkerMetadata,
  TIrregularWorkerRequest,
} from "./irregularWorkerProtocol.ts";
import { prepareIrregularWorkerRequest } from "./irregularWorkerRequest.ts";

const client = createGridGeometryWorkerClient<
  TIrregularWorkerRequest,
  TIrregularWorkerMetadata,
  TGridPointBatch
>(
  () =>
    new Worker(new URL("./irregular.worker.ts", import.meta.url), {
      type: "module",
    })
);

export function buildIrregularGrid(
  request: Omit<TIrregularWorkerRequest, "type" | "requestId">,
  callbacks: {
    onMetadata: (metadata: TIrregularWorkerMetadata) => void;
    onBatch: (batch: TGridPointBatch) => void;
  }
) {
  const { lat, lon } = request.projectionCenter;
  return client.build(
    (requestId) =>
      prepareIrregularWorkerRequest(requestId, {
        ...request,
        projectionCenter: { lat, lon },
      }),
    callbacks
  );
}

export const terminateIrregularWorker = client.terminate;
