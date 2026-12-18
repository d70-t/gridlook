import type { TIrregularCoordinates } from "./irregularSpacing.ts";
import type { TIrregularSpacingRequest } from "./irregularSpacing.worker.ts";

let worker: Worker | undefined;
let latest:
  | { request: TIrregularSpacingRequest; result: Promise<Float32Array> }
  | undefined;

function isSameArray(a: Float32Array, b: Float32Array) {
  return (
    a === b ||
    (a.length === b.length && a.every((value, i) => Object.is(value, b[i])))
  );
}

function isSameRequest(
  a: TIrregularSpacingRequest,
  b: TIrregularSpacingRequest
) {
  return (
    a.pointCount === b.pointCount &&
    isSameArray(a.coordinates.latitudes, b.coordinates.latitudes) &&
    isSameArray(a.coordinates.longitudes, b.coordinates.longitudes)
  );
}

function runWorker(request: TIrregularSpacingRequest) {
  // Only the latest coordinates are of interest.
  worker?.terminate();
  const current = new Worker(
    new URL("./irregularSpacing.worker.ts", import.meta.url),
    { type: "module" }
  );
  worker = current;
  return new Promise<Float32Array>((resolve, reject) => {
    current.onmessage = (event: MessageEvent<Float32Array>) => {
      current.terminate();
      resolve(event.data);
    };
    current.onerror = (event) => {
      current.terminate();
      latest = undefined;
      reject(new Error(event.message));
    };
    current.postMessage(request);
  });
}

/**
 * See computeRelativeSpacing. Kept for the latest coordinates, as the time
 * steps and variables of a dataset usually share them. A request for other
 * coordinates drops a running one, whose promise then stays pending.
 */
export function getRelativeSpacing(
  coordinates: TIrregularCoordinates,
  pointCount: number
) {
  const request = { coordinates, pointCount };
  if (!latest || !isSameRequest(latest.request, request)) {
    latest = { request, result: runWorker(request) };
  }
  return latest.result;
}
