import type { TGridGeometryWorkerResponse } from "./gridGeometryWorkerProtocol.ts";
import type {
  TGridDataValueBatch,
  TGridPositionBatch,
} from "./gridWorkerTypes.ts";
import type { TIgeo7CellIds } from "./igeo7Calculations.ts";

import type {
  TProjectionCenter,
  TProjectionType,
} from "@/lib/projection/projectionUtils.ts";
import type { TZarrDggsMetadata } from "@/lib/types/GlobeTypes.ts";

export const TriangularWorkerOperation = {
  GEOMETRY: "geometry",
  IGEO7_GEOMETRY: "igeo7_geometry",
  DATA: "data",
} as const;

type TTriangularWorkerOperation =
  (typeof TriangularWorkerOperation)[keyof typeof TriangularWorkerOperation];

export type TTriangularGeometryWorkerRequest = {
  requestId: number;
  type: "build";
  operation: typeof TriangularWorkerOperation.GEOMETRY;
  vertexOfCell: Int32Array;
  nodeData?: boolean;
  vertexX: Float32Array | Float64Array;
  vertexY: Float32Array | Float64Array;
  vertexZ: Float32Array | Float64Array;
  batchSize: number;
  projectionType: TProjectionType;
  projectionCenter: TProjectionCenter;
};

export type TIgeo7GeometryWorkerRequest = {
  requestId: number;
  type: "build";
  operation: typeof TriangularWorkerOperation.IGEO7_GEOMETRY;
  cellIds: TIgeo7CellIds;
  level: number;
  compression: TZarrDggsMetadata["compression"];
  batchSize: number;
  projectionType: TProjectionType;
  projectionCenter: TProjectionCenter;
};

export type TTriangularDataWorkerRequest = {
  requestId: number;
  type: "build";
  operation: typeof TriangularWorkerOperation.DATA;
  data: Float32Array;
  batchSize: number;
};

export type TTriangularWorkerRequest =
  | TTriangularGeometryWorkerRequest
  | TIgeo7GeometryWorkerRequest
  | TTriangularDataWorkerRequest;

export type TTriangularWorkerBatch = TGridPositionBatch | TGridDataValueBatch;

export type TTriangularWorkerMetadata = {
  operation: TTriangularWorkerOperation;
  totalBatches: number;
  level?: number;
};

export type TTriangularWorkerResponse = TGridGeometryWorkerResponse<
  TTriangularWorkerMetadata,
  TTriangularWorkerBatch
>;
