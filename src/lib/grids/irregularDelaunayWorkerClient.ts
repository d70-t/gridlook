import { createGridGeometryWorkerClient } from "./gridGeometryWorkerClient.ts";
import type {
  TIrregularDelaunayBatch,
  TIrregularDelaunayWorkerMetadata,
  TIrregularDelaunayWorkerRequest,
} from "./irregularDelaunayWorkerProtocol.ts";
import { prepareIrregularWorkerRequest } from "./irregularWorkerRequest.ts";

const client = createGridGeometryWorkerClient<
  TIrregularDelaunayWorkerRequest,
  TIrregularDelaunayWorkerMetadata,
  TIrregularDelaunayBatch
>(
  () =>
    new Worker(new URL("./irregularDelaunay.worker.ts", import.meta.url), {
      type: "module",
    }),
  true
);

export function buildIrregularDelaunayGrid(
  request: Omit<TIrregularDelaunayWorkerRequest, "type" | "requestId">,
  callbacks: {
    onMetadata: (metadata: TIrregularDelaunayWorkerMetadata) => void;
    onBatch: (batch: TIrregularDelaunayBatch) => void;
  }
) {
  return client.build(
    (requestId) => prepareIrregularWorkerRequest(requestId, request),
    callbacks
  );
}

export const terminateIrregularDelaunayWorker = client.terminate;
