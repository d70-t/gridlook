import type { TGridGeometryWorkerResponse } from "./gridGeometryWorkerProtocol.ts";
import type { TGridPointBatch } from "./gridWorkerTypes.ts";
import type { TIrregularWorkerRequestBase } from "./irregularWorkerRequest.ts";

import type {
  TProjectionCenter,
  TProjectionType,
} from "@/lib/projection/projectionUtils.ts";

export type TIrregularWorkerRequest = TIrregularWorkerRequestBase & {
  projectionType: TProjectionType;
  projectionCenter: TProjectionCenter;
};

export type TIrregularWorkerMetadata = {
  totalBatches: number;
  estimatedSpacing: number;
};

export type TIrregularWorkerResponse = TGridGeometryWorkerResponse<
  TIrregularWorkerMetadata,
  TGridPointBatch
>;
