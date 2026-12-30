import type { TGridGeometryWorkerResponse } from "./gridGeometryWorkerProtocol.ts";
import type {
  TGridDataValueBatch,
  TGridPointBatch,
} from "./gridWorkerTypes.ts";
import type { TIrregularWorkerRequestBase } from "./irregularWorkerRequest.ts";

export type TIrregularDelaunayBatch = TGridPointBatch | TGridDataValueBatch;

export type TIrregularDelaunayWorkerRequest = TIrregularWorkerRequestBase & {
  forceGeometryRebuild: boolean;
};

export type TIrregularDelaunayWorkerMetadata = {
  totalBatches: number;
  rebuildGeometry: boolean;
};

export type TIrregularDelaunayWorkerResponse = TGridGeometryWorkerResponse<
  TIrregularDelaunayWorkerMetadata,
  TIrregularDelaunayBatch
>;
