import type { TCurvilinearHoverIndexData } from "./curvilinearCalculations.ts";
import type {
  TGridGeometryWorkerMetadata,
  TGridGeometryWorkerResponse,
} from "./gridGeometryWorkerProtocol.ts";
import type { TGridGeometryBatch } from "./gridWorkerTypes.ts";

export const CurvilinearWorkerRequestType = {
  HOVER_INDEX: "build",
} as const;

export type TCurvilinearHoverIndexRequest = {
  requestId: number;
  type: typeof CurvilinearWorkerRequestType.HOVER_INDEX;
  latitudes: Float32Array;
  longitudes: Float32Array;
};

export type TCurvilinearWorkerRequest = TCurvilinearHoverIndexRequest;

export type TCurvilinearWorkerResponse = TGridGeometryWorkerResponse<
  TGridGeometryWorkerMetadata,
  TGridGeometryBatch,
  TCurvilinearHoverIndexData
>;
