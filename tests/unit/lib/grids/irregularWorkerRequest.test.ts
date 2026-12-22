import { expect, it } from "vitest";

import { GridGeometryWorkerMessageType } from "@/lib/grids/gridGeometryWorkerProtocol.ts";
import { prepareIrregularWorkerRequest } from "@/lib/grids/irregularWorkerRequest.ts";
import { PROJECTION_TYPES } from "@/lib/projection/projectionUtils.ts";

it.each([
  {
    projectionType: PROJECTION_TYPES.MERCATOR,
    projectionCenter: { lat: 1, lon: 2 },
  },
  { forceGeometryRebuild: true },
])("transfers only copies of irregular grid arrays for %o", (options) => {
  const request = {
    ...options,
    latitudes: new Float32Array([10, 20]),
    longitudes: new Float32Array([30, 40]),
    latitudeShape: [2],
    longitudeShape: [2],
    data: new Float32Array([5, 6]),
    batchSize: 2,
  };
  const { message, transfer } = prepareIrregularWorkerRequest(7, request);
  const received = structuredClone(message, { transfer });
  expect(received).toEqual({
    ...request,
    requestId: 7,
    type: GridGeometryWorkerMessageType.BUILD,
  });
  for (const key of ["latitudes", "longitudes", "data"] as const) {
    expect(message[key].byteLength).toBe(0);
    expect(request[key]).toHaveLength(2);
  }
});
