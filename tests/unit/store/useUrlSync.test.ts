import { expect, it, vi } from "vitest";
import { effectScope, nextTick } from "vue";

vi.stubGlobal("localStorage", { getItem: () => null });

const { createPinia, setActivePinia } = await import("pinia");
const { createGeoJsonLayer, useGlobeControlStore } =
  await import("@/store/store.ts");
const { useUrlSync } = await import("@/store/useUrlSync.ts");
const { formatLayersParam, parseLayersParam } =
  await import("@/store/layerUrlState.ts");

it("writes the layer stack and drops the legacy mask parameters", async () => {
  vi.useFakeTimers();
  setActivePinia(createPinia());
  const location = {
    pathname: "/",
    hash: "#https://example.test/data.zarr::varname=temperature::maskmode=off",
  };
  vi.stubGlobal("location", location);
  vi.stubGlobal("document", { location });
  vi.stubGlobal("history", {
    replaceState: (_state: unknown, _title: string, url: string) => {
      location.hash = url.slice(url.indexOf("#"));
    },
  });
  const store = useGlobeControlStore();
  store.varnameSelector = "temperature";
  store.setStreamlineLayerEnabled(true);
  const scope = effectScope();
  scope.run(useUrlSync);
  const flush = async () => {
    await nextTick();
    vi.advanceTimersByTime(100);
  };
  try {
    store.setStreamlineMagnitudeDisplayed(true);
    await flush();
    expect(location.hash).toContain(
      "::layers=streamlines,1,0.55,,,1;coastlines;grid"
    );
    expect(location.hash).toContain("::varname=temperature");
    expect(location.hash).not.toContain("maskmode");

    // the request is shared even when the magnitude cannot be derived
    store.setStreamlineMagnitudeInfo(undefined);
    await flush();
    expect(store.streamlineMagnitudeDisplayed).toBe(false);
    expect(location.hash).toContain("::layers=streamlines,1,0.55,,,1;");

    store.setStreamlineLayerEnabled(false);
    await flush();
    expect(location.hash).toContain("::layers=streamlines,0;coastlines;grid");

    store.removeLayer("streamlines");
    await flush();
    expect(location.hash).not.toContain("layers");
    expect(location.hash).toContain("::varname=temperature");
  } finally {
    scope.stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it("writes the level toggles only when they are not at their default", async () => {
  setActivePinia(createPinia());
  const location = { pathname: "/", hash: "#https://example.test/p.zarr" };
  vi.stubGlobal("location", location);
  vi.stubGlobal("document", { location });
  vi.stubGlobal("history", {
    replaceState: (_state: unknown, _title: string, url: string) => {
      location.hash = url.slice(url.indexOf("#"));
    },
  });
  const store = useGlobeControlStore();
  const scope = effectScope();
  scope.run(useUrlSync);
  try {
    store.setLevelWhole(true);
    store.setLevelRangeShared(false);
    await nextTick();
    expect(location.hash).toContain("::levelwhole=true");
    expect(location.hash).toContain("::levelshared=false");

    store.setLevelWhole(false);
    store.setLevelRangeShared(true);
    await nextTick();
    expect(location.hash).not.toContain("levelwhole");
    expect(location.hash).not.toContain("levelshared");

    // a variable that sums over cells has its levels' ranges apart by default
    store.updateVarInfo(
      {
        dimInfo: [],
        bounds: {},
        dimRanges: [],
        attrs: { cell_methods: "area: sum" }, // eslint-disable-line camelcase
      },
      []
    );
    store.setLevelRangeShared(true);
    await nextTick();
    expect(location.hash).toContain("::levelshared=true");
  } finally {
    scope.stop();
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", { getItem: () => null });
  }
});

it("keeps a negative dimension index while it still matches the slider", async () => {
  vi.stubGlobal("localStorage", { getItem: () => null });
  setActivePinia(createPinia());
  const location = {
    pathname: "/",
    hash: "#https://example.test/data.zarr::dimIndices_time=-1",
  };
  vi.stubGlobal("location", location);
  vi.stubGlobal("document", { location });
  vi.stubGlobal("history", {
    replaceState: (_state: unknown, _title: string, url: string) => {
      location.hash = url.slice(url.indexOf("#"));
    },
  });
  const store = useGlobeControlStore();
  store.varinfo = {
    dimRanges: [{ name: "time", startPos: 9, minBound: 0, maxBound: 9 }, null],
  } as unknown as typeof store.varinfo;
  const scope = effectScope();
  scope.run(useUrlSync);
  try {
    store.dimSlidersDisplay = [9, null];
    await nextTick();
    expect(location.hash).toContain("::dimIndices_time=-1");

    store.dimSlidersDisplay = [8, null];
    await nextTick();
    expect(location.hash).toContain("::dimIndices_time=8");
  } finally {
    scope.stop();
    vi.unstubAllGlobals();
  }
});

it("writes the north lock only while the view is unlocked, as it is not by default", async () => {
  vi.stubGlobal("localStorage", { getItem: () => null });
  setActivePinia(createPinia());
  const location = {
    pathname: "/",
    hash: "#https://example.test/data.zarr::varname=temperature",
  };
  vi.stubGlobal("location", location);
  vi.stubGlobal("document", { location });
  vi.stubGlobal("history", {
    replaceState: (_state: unknown, _title: string, url: string) => {
      location.hash = url.slice(url.indexOf("#"));
    },
  });
  const store = useGlobeControlStore();
  const scope = effectScope();
  scope.run(useUrlSync);
  try {
    store.toggleNorthLock();
    await nextTick();
    expect(location.hash).toContain("::northlock=false");
    store.toggleNorthLock();
    await nextTick();
    expect(location.hash).not.toContain("northlock");
  } finally {
    scope.stop();
    vi.unstubAllGlobals();
    vi.stubGlobal("localStorage", { getItem: () => null });
  }
});

// useUrlSync on a stubbed location, with the `layers` parameter as
// HashGlobeView reads it back
function startLayerSync() {
  vi.stubGlobal("localStorage", { getItem: () => null });
  setActivePinia(createPinia());
  const location = { pathname: "/", hash: "#https://example.test/data.zarr" };
  vi.stubGlobal("location", location);
  vi.stubGlobal("window", { location });
  vi.stubGlobal("document", { location });
  vi.stubGlobal("history", {
    replaceState: (_state: unknown, _title: string, url: string) => {
      location.hash = url.slice(url.indexOf("#"));
    },
  });
  const store = useGlobeControlStore();
  const scope = effectScope();
  scope.run(useUrlSync);
  const flush = async () => {
    await nextTick();
    vi.advanceTimersByTime(100);
  };
  const layersInHash = () =>
    new URLSearchParams(
      location.hash.substring(1).split("::").slice(1).join("&")
    ).get("layers");
  return { store, scope, flush, layersInHash };
}

it("writes GeoJSON layers with a URL, at their place in the stack", async () => {
  vi.useFakeTimers();
  const { store, scope, flush, layersInHash } = startLayerSync();
  try {
    // a layer from a file has no source to share
    store.addGeoJsonLayer(createGeoJsonLayer("local", "local.geojson"));
    await flush();
    expect(window.location.hash).not.toContain("layers");

    const url = "https://example.test/wfs?a=1,2;b::c&d=e";
    store.addGeoJsonLayer(
      createGeoJsonLayer("remote", "wfs", { geojsonSourceUrl: url })
    );
    store.moveLayer("remote", 2);
    await flush();
    const written = layersInHash();
    expect(written).toBe(
      "coastlines;geojson,1,0.35,https~3A~2F~2Fexample.test~2Fwfs~3Fa~3D1~2C2~3Bb~3A~3Ac~26d~3De;grid"
    );
    expect(parseLayersParam(written!)[1]).toMatchObject({ url });

    store.updateGeoJsonLayerStyle("remote", { colorBy: "area", rangeHigh: 5 });
    store.toggleLayerVisibility("remote");
    await flush();
    expect(layersInHash()).toContain(
      "~3De,3388ff,88ccff,6,area,viridis,,5;grid"
    );
    expect(layersInHash()).toContain("geojson,0,0.35,");
    // writing the parameter again from what was read changes nothing
    expect(formatLayersParam(parseLayersParam(layersInHash()!))).toBe(
      layersInHash()
    );

    store.removeLayer("remote");
    await flush();
    expect(window.location.hash).not.toContain("layers");
  } finally {
    scope.stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
