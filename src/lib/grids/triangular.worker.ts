/// <reference lib="webworker" />

import {
  averageCells,
  buildIgeo7Grid,
  getIgeo7Cells,
} from "./igeo7Calculations.ts";
import {
  buildTriangularDataBatch,
  buildTriangularGeometryBatch,
  buildTriangularGrid,
  buildTriangularHoverIndexData,
  getTriangularBatchCount,
  type TTriangularGrid,
} from "./triangularCalculations.ts";
import {
  TriangularWorkerOperation,
  type TIgeo7GeometryWorkerRequest,
  type TTriangularDataWorkerRequest,
  type TTriangularGeometryWorkerRequest,
  type TTriangularWorkerRequest,
  type TTriangularWorkerResponse,
} from "./triangularWorkerProtocol.ts";

import { GridGeometryWorkerMessageType } from "@/lib/grids/gridGeometryWorkerProtocol.ts";
import {
  postGridDataValueBatch,
  postGridGeometryHoverIndex,
  postGridGeometryResponse,
  postGridPositionBatch,
} from "@/lib/grids/gridGeometryWorkerUtils.ts";
import { buildSerializedGeoSampleIndexData } from "@/lib/grids/gridWorkerCalculations.ts";
import { ProjectionHelper } from "@/lib/projection/projectionUtils.ts";

const workerScope = self as unknown as DedicatedWorkerGlobalScope;
let cachedGrid: TTriangularGrid | null = null;

function postResponse(
  response: TTriangularWorkerResponse,
  transfer: Transferable[] = []
) {
  postGridGeometryResponse(workerScope, response, transfer);
}

function postDone(requestId: number) {
  postResponse({
    requestId,
    type: GridGeometryWorkerMessageType.DONE,
  });
}

function buildGrid(
  request: TTriangularGeometryWorkerRequest | TIgeo7GeometryWorkerRequest
) {
  if (request.operation === TriangularWorkerOperation.IGEO7_GEOMETRY) {
    const { cellIds, level, compression } = request;
    return buildIgeo7Grid(getIgeo7Cells(cellIds, level, compression));
  }
  return buildTriangularGrid(
    request.vertexOfCell,
    request.vertexX,
    request.vertexY,
    request.vertexZ,
    request.nodeData
  );
}

async function buildGeometry(
  request: TTriangularGeometryWorkerRequest | TIgeo7GeometryWorkerRequest
) {
  cachedGrid = await buildGrid(request);
  const triangleCount = cachedGrid.vertices.length / 9;
  const totalBatches = getTriangularBatchCount(
    triangleCount,
    request.batchSize
  );
  postResponse({
    requestId: request.requestId,
    type: GridGeometryWorkerMessageType.METADATA,
    metadata: {
      operation: request.operation,
      totalBatches,
      level: cachedGrid.level,
    },
  });
  postGridGeometryHoverIndex(
    workerScope,
    request.requestId,
    buildSerializedGeoSampleIndexData(
      new Float64Array(0),
      new Float64Array(0),
      new Float32Array(0)
    )
  );
  const projection = new ProjectionHelper(
    request.projectionType,
    request.projectionCenter
  );
  for (let batchIndex = 0; batchIndex < totalBatches; batchIndex++) {
    postGridPositionBatch(
      workerScope,
      request.requestId,
      buildTriangularGeometryBatch(
        cachedGrid,
        batchIndex,
        request.batchSize,
        projection
      )
    );
  }
  postDone(request.requestId);
}

function buildData(request: TTriangularDataWorkerRequest) {
  if (!cachedGrid) {
    throw new Error("Triangular grid geometry has not been built.");
  }
  const { valueCells, latitudes } = cachedGrid;
  const data = valueCells
    ? averageCells(request.data, valueCells, latitudes.length)
    : request.data;
  const hoverIndexData = buildTriangularHoverIndexData(cachedGrid, data);
  const totalBatches = getTriangularBatchCount(
    cachedGrid.vertices.length / 9,
    request.batchSize
  );
  postResponse({
    requestId: request.requestId,
    type: GridGeometryWorkerMessageType.METADATA,
    metadata: { operation: request.operation, totalBatches },
  });
  postGridGeometryHoverIndex(workerScope, request.requestId, hoverIndexData);
  for (let batchIndex = 0; batchIndex < totalBatches; batchIndex++) {
    postGridDataValueBatch(
      workerScope,
      request.requestId,
      buildTriangularDataBatch(
        data,
        batchIndex,
        request.batchSize,
        cachedGrid.dataIndices
      )
    );
  }
  postDone(request.requestId);
}

workerScope.onmessage = async (
  event: MessageEvent<TTriangularWorkerRequest>
) => {
  try {
    if (event.data.operation === TriangularWorkerOperation.DATA) {
      buildData(event.data);
    } else {
      await buildGeometry(event.data);
    }
  } catch (error) {
    postResponse({
      requestId: event.data.requestId,
      type: GridGeometryWorkerMessageType.ERROR,
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
