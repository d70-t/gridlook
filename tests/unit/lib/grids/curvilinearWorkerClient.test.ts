import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  buildCurvilinearHoverIndex,
  terminateCurvilinearWorker,
} from "@/lib/grids/curvilinearWorkerClient.ts";
import type { TCurvilinearWorkerRequest } from "@/lib/grids/curvilinearWorkerProtocol.ts";
import { GridGeometryWorkerMessageType } from "@/lib/grids/gridGeometryWorkerProtocol.ts";

class TMockWorker {
  static instances: TMockWorker[] = [];

  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  messages: TCurvilinearWorkerRequest[] = [];
  transfers: Transferable[][] = [];
  terminated = false;

  constructor() {
    TMockWorker.instances.push(this);
  }

  postMessage(message: TCurvilinearWorkerRequest, transfer: Transferable[]) {
    this.messages.push(message);
    this.transfers.push(transfer);
  }

  terminate() {
    this.terminated = true;
  }

  // Answers the last request the way the worker does: metadata without
  // batches, the result, done.
  respond(result: unknown) {
    const { requestId } = this.messages[this.messages.length - 1];
    const emit = (data: unknown) => this.onmessage?.({ data } as MessageEvent);
    emit({
      requestId,
      type: GridGeometryWorkerMessageType.METADATA,
      metadata: { totalBatches: 0 },
    });
    emit({
      requestId,
      type: GridGeometryWorkerMessageType.HOVER_INDEX,
      hoverIndexData: result,
    });
    emit({ requestId, type: GridGeometryWorkerMessageType.DONE });
  }
}

beforeEach(() => {
  TMockWorker.instances = [];
  vi.stubGlobal("Worker", TMockWorker);
});

afterEach(() => {
  terminateCurvilinearWorker();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// A build left unanswered is cancelled by terminateCurvilinearWorker in
// afterEach; the grid handles that rejection, these tests ignore it.
function dangling<T>(promise: Promise<T>) {
  promise.catch(() => {});
  return promise;
}

function hoverIndexResult(samples: number) {
  return {
    indexData: new ArrayBuffer(8),
    latitudes: new Float64Array(samples),
    longitudes: new Float64Array(samples),
    values: new Float32Array(0),
    sampleIds: new Uint32Array(samples),
  };
}

it("builds a new hover index for every request", async () => {
  const latitudes = new Float32Array(2);
  const longitudes = new Float32Array(2);
  const first = buildCurvilinearHoverIndex(latitudes, longitudes);
  TMockWorker.instances[0].respond(hoverIndexResult(2));
  await first;
  expect(dangling(buildCurvilinearHoverIndex(latitudes, longitudes))).not.toBe(
    first
  );
  expect(TMockWorker.instances).toHaveLength(2);
});

it("forgets a hover index build that was cancelled", async () => {
  const latitudes = new Float32Array([1]);
  const longitudes = new Float32Array([2]);
  const cancelled = buildCurvilinearHoverIndex(latitudes, longitudes);
  terminateCurvilinearWorker();
  await expect(cancelled).rejects.toThrow("terminated");
  const retried = dangling(buildCurvilinearHoverIndex(latitudes, longitudes));
  expect(retried).not.toBe(cancelled);
});
