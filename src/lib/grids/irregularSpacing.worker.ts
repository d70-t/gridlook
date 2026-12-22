/// <reference lib="webworker" />

import {
  computeRelativeSpacing,
  type TIrregularCoordinates,
} from "./irregularSpacing.ts";

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

export type TIrregularSpacingRequest = {
  coordinates: TIrregularCoordinates;
  pointCount: number;
};

workerScope.onmessage = ({ data }: MessageEvent<TIrregularSpacingRequest>) => {
  const spacing = computeRelativeSpacing(data.coordinates, data.pointCount);
  workerScope.postMessage(spacing, [spacing.buffer]);
};
