import { expect, it, vi } from "vitest";

import type { TSources } from "@/lib/types/GlobeTypes.ts";
import { useIrregularGridData } from "@/ui/grids/composables/useIrregularGridData.ts";

const fetchVariableData = vi.fn(async () => new Float32Array([5]));

vi.mock("@/store/store.ts", () => ({
  useGlobeControlStore: () => ({ isStreamlineLayerEnabled: () => false }),
}));
vi.mock("@/ui/grids/composables/useGridVariable.ts", () => ({
  useGridVariable: () => ({
    buildDimensions: () => ({ dimensionRanges: [null], indices: [null] }),
    fetchVariableData,
    getDimensionValues: async () => [],
  }),
}));
vi.mock("@/lib/data/coordinateVariables.ts", () => ({
  getIrregularLatLonData: async () => ({
    dimensions: ["cell"],
    geographicDimensions: [0],
    timeDimensions: [],
    latitudes: { data: new Float32Array([10]), shape: [1] },
    longitudes: { data: new Float32Array([20]), shape: [1] },
    latitudesAttrs: { dimensionNames: ["cell"] },
    longitudesAttrs: { dimensionNames: ["cell"] },
  }),
}));

function setupGrid() {
  fetchVariableData.mockClear();
  const captureScalar = vi.fn();
  const setContext = vi.fn();
  let current = true;
  const prepareScalar = vi.fn(async () => vi.fn());
  const grid = useIrregularGridData({
    getSources: () => ({}) as TSources,
    scalarCache: { captureScalar, restoreScalar: vi.fn() },
    streamlines: { setContext },
    prepareScalar,
  });
  const datavar = { attrs: {} } as Parameters<
    typeof grid.fetchAndRenderData
  >[0];
  const load = () => grid.fetchAndRenderData(datavar, () => current, false);
  function changeSelection() {
    current = false;
  }
  return {
    grid,
    load,
    changeSelection,
    prepareScalar,
    captureScalar,
    setContext,
  };
}

it("skips the variable fetch if the selection changes while coordinates load", async () => {
  const { load, changeSelection } = setupGrid();
  const pending = load();
  changeSelection();
  await pending;
  expect(fetchVariableData).not.toHaveBeenCalled();
});

it("keeps the previous coordinates when a worker finishes after the selection changes", async () => {
  const {
    grid,
    load,
    changeSelection,
    prepareScalar,
    captureScalar,
    setContext,
  } = setupGrid();
  await load();
  const previous = grid.getMagnitudeCoordinates();
  expect(previous?.latitudes[0]).toBe(10);
  prepareScalar.mockImplementationOnce(async () => {
    changeSelection();
    return vi.fn();
  });
  await load();
  expect(grid.getMagnitudeCoordinates()).toBe(previous);
  expect(captureScalar).toHaveBeenCalledTimes(1);
  expect(setContext).toHaveBeenCalledTimes(1);
});
