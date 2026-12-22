import { copyGridWorkerArray } from "./gridGeometryWorkerClient.ts";
import { GridGeometryWorkerMessageType } from "./gridGeometryWorkerProtocol.ts";
import type { TIrregularCoordinates } from "./gridWorkerTypes.ts";

export type TIrregularWorkerRequestBase = TIrregularCoordinates & {
  requestId: number;
  type: typeof GridGeometryWorkerMessageType.BUILD;
  data: Float32Array;
  batchSize: number;
};

/** Transfer copies so the grid can reuse its coordinates and scalar data. */
export function prepareIrregularWorkerRequest<
  T extends Omit<TIrregularWorkerRequestBase, "type" | "requestId">,
>(requestId: number, request: T) {
  const latitudes = copyGridWorkerArray(request.latitudes);
  const longitudes = copyGridWorkerArray(request.longitudes);
  const data = copyGridWorkerArray(request.data);
  return {
    message: {
      ...request,
      requestId,
      type: GridGeometryWorkerMessageType.BUILD,
      latitudes,
      longitudes,
      data,
      latitudeShape: [...request.latitudeShape],
      longitudeShape: [...request.longitudeShape],
    },
    transfer: [latitudes.buffer, longitudes.buffer, data.buffer],
  };
}
