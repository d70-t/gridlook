import type { FeatureCollection } from "geojson";
import { beforeEach, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null });

const { addToast, loadGeoJsonLayerFromUrl, logError } = vi.hoisted(() => ({
  addToast: vi.fn(),
  loadGeoJsonLayerFromUrl: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/lib/layers/geojsonLayerFormats.ts", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/layers/geojsonLayerFormats.ts")
  >()),
  loadGeoJsonLayerFromUrl,
}));
vi.mock("@/ui/common/useLog.ts", () => ({ useLog: () => ({ logError }) }));
vi.mock("@/ui/common/useToast.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ui/common/useToast.ts")>()),
  useToast: () => ({ addToast }),
}));

const { createPinia, setActivePinia } = await import("pinia");
const {
  getGeoJsonLayerData,
  pruneGeoJsonLayerData,
  setGeoJsonLayerDrawFailure,
} = await import("@/lib/layers/geojsonLayerData.ts");
const { MAX_GEOJSON_LAYER_BYTES } =
  await import("@/lib/layers/geojsonLayerFormats.ts");
const { parseLayersParam } = await import("@/store/layerUrlState.ts");
const { LAYER_KINDS, useGlobeControlStore } = await import("@/store/store.ts");
const { useGeoJsonLayers } = await import("@/ui/common/useGeoJsonLayers.ts");

const URL_A = "https://example.com/a.geojson";
const URL_B = "https://example.com/b.geojson";

function collection(properties = {}): FeatureCollection {
  return source(properties).data;
}

// what the loader makes of a document
function source(properties = {}, warning?: string) {
  const data: FeatureCollection = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties,
        geometry: { type: "Point", coordinates: [0, 0] },
      },
    ],
  };
  return { data, warning };
}

// a `geojson` entry of the `layers` parameter
function entry(url: string, head = "1,0.35", style = "") {
  return `geojson,${head},${encodeURIComponent(url).replace(/%/g, "~")}${style}`;
}

function deferred() {
  let resolve!: (loaded: ReturnType<typeof source>) => void;
  const promise = new Promise<ReturnType<typeof source>>((_resolve) => {
    resolve = _resolve;
  });
  return { promise, resolve };
}

function geoJsonLayers() {
  return useGlobeControlStore().layerStack.filter(
    (layer) => layer.kind === LAYER_KINDS.GEOJSON
  );
}

// lets the mocked downloads and what follows them settle
const settle = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  setActivePinia(createPinia());
  pruneGeoJsonLayerData([]);
  loadGeoJsonLayerFromUrl.mockReset();
  logError.mockReset();
  addToast.mockReset();
});

it("adds a URL layer at once and fills in its data when it arrives", async () => {
  const { promise, resolve } = deferred();
  loadGeoJsonLayerFromUrl.mockReturnValue(promise);
  const store = useGlobeControlStore();
  const { addGeoJsonLayerFromUrl } = useGeoJsonLayers();

  expect(addGeoJsonLayerFromUrl(URL_A)).toBe(true);
  expect(store.layerStack[0]).toMatchObject({
    kind: LAYER_KINDS.GEOJSON,
    name: "a.geojson",
    geojsonSourceUrl: URL_A,
  });
  expect(store.layerStack[0].geojsonNumericProperties).toBeUndefined();

  // the same URL again, while the first download is running, is no new layer
  expect(addGeoJsonLayerFromUrl(URL_A)).toBe(false);
  resolve(source({ area: 2, name: "x" }));
  await settle();

  expect(loadGeoJsonLayerFromUrl).toHaveBeenCalledTimes(1);
  expect(geoJsonLayers()).toHaveLength(1);
  expect(store.layerStack[0].geojsonNumericProperties).toEqual(["area"]);
  expect(getGeoJsonLayerData(store.layerStack[0].id)?.features).toHaveLength(1);
});

it("downloads a layer once when restores overlap", async () => {
  const { promise, resolve } = deferred();
  loadGeoJsonLayerFromUrl.mockReturnValue(promise);
  const { applyGeoJsonLayersParam, loadGeoJsonLayers } = useGeoJsonLayers();
  const entries = parseLayersParam(`${entry(URL_A)};grid`);

  applyGeoJsonLayersParam(entries);
  applyGeoJsonLayersParam(entries);
  loadGeoJsonLayers();
  resolve(source());
  await settle();

  expect(loadGeoJsonLayerFromUrl).toHaveBeenCalledTimes(1);
  expect(geoJsonLayers().map((layer) => layer.geojsonSourceUrl)).toEqual([
    URL_A,
  ]);
});

it("reconciles A -> B by removing A's layer and adding B's", async () => {
  loadGeoJsonLayerFromUrl.mockResolvedValue(source());
  const { applyGeoJsonLayersParam } = useGeoJsonLayers();

  applyGeoJsonLayersParam(parseLayersParam(`${entry(URL_A)};grid`));
  await settle();
  const idA = geoJsonLayers()[0].id;
  expect(getGeoJsonLayerData(idA)).toBeDefined();

  applyGeoJsonLayersParam(parseLayersParam(`${entry(URL_B)};grid`));
  await settle();
  expect(geoJsonLayers().map((layer) => layer.geojsonSourceUrl)).toEqual([
    URL_B,
  ]);
  expect(getGeoJsonLayerData(idA)).toBeUndefined();
});

it("takes changed settings without downloading again", async () => {
  loadGeoJsonLayerFromUrl.mockResolvedValue(source());
  const { applyGeoJsonLayersParam } = useGeoJsonLayers();

  applyGeoJsonLayersParam(parseLayersParam(`${entry(URL_A)};grid`));
  await settle();
  applyGeoJsonLayersParam(
    parseLayersParam(`${entry(URL_A, "0,0.8", ",ff0000,,9,,turbo")};grid`)
  );
  await settle();

  expect(loadGeoJsonLayerFromUrl).toHaveBeenCalledTimes(1);
  expect(geoJsonLayers()[0]).toMatchObject({
    visible: false,
    opacity: 0.8,
    geojsonStyle: { fillColor: "#ff0000", pointSize: 9, colormap: "turbo" },
  });
});

it("adds new layers where the parameter has them", async () => {
  loadGeoJsonLayerFromUrl.mockResolvedValue(source());
  const store = useGlobeControlStore();
  const { applyGeoJsonLayersParam } = useGeoJsonLayers();

  applyGeoJsonLayersParam(
    parseLayersParam(
      `${entry(URL_A)};coastlines;${entry(URL_B)};grid;${entry("c.json")}`
    )
  );
  await settle();
  expect(
    store.layerStack.map((layer) => layer.geojsonSourceUrl ?? layer.kind)
  ).toEqual([URL_A, "coastlines", URL_B, "grid", "c.json"]);
});

it("leaves layers from files alone", async () => {
  loadGeoJsonLayerFromUrl.mockResolvedValue(source());
  const store = useGlobeControlStore();
  const { addGeoJsonLayerFromFile, applyGeoJsonLayersParam } =
    useGeoJsonLayers();

  await addGeoJsonLayerFromFile(
    new File([JSON.stringify(collection({ depth: 1 }))], "local.geojson")
  );
  const fileLayer = store.layerStack[0];
  expect(fileLayer).toMatchObject({
    kind: LAYER_KINDS.GEOJSON,
    name: "local.geojson",
    geojsonNumericProperties: ["depth"],
  });
  expect(fileLayer.geojsonSourceUrl).toBeUndefined();

  applyGeoJsonLayersParam(parseLayersParam(`${entry(URL_A)};grid`));
  await settle();
  applyGeoJsonLayersParam(parseLayersParam("grid"));

  expect(geoJsonLayers()).toEqual([fileLayer]);
  expect(getGeoJsonLayerData(fileLayer.id)).toBeDefined();
});

it("keeps a layer whose download failed, with the reason, until retried", async () => {
  loadGeoJsonLayerFromUrl.mockRejectedValue(new Error("404"));
  const { addGeoJsonLayerFromUrl, loadGeoJsonLayers, retryGeoJsonLayer } =
    useGeoJsonLayers();

  addGeoJsonLayerFromUrl(URL_A);
  await settle();

  // still in the stack, so the link keeps it (see useUrlSync)
  expect(geoJsonLayers()).toMatchObject([
    {
      geojsonSourceUrl: URL_A,
      geojsonError: { message: "404", canRetry: true },
    },
  ]);
  expect(geoJsonLayers()[0].geojsonNumericProperties).toBeUndefined();
  expect(logError).toHaveBeenCalledWith(
    expect.objectContaining({ message: "404" }),
    `Couldn't load ${URL_A} as a GeoJSON layer`
  );

  // not downloaded again behind the user's back
  loadGeoJsonLayers();
  await settle();
  expect(loadGeoJsonLayerFromUrl).toHaveBeenCalledTimes(1);

  loadGeoJsonLayerFromUrl.mockResolvedValue(source({ area: 1 }));
  retryGeoJsonLayer(geoJsonLayers()[0]);
  expect(geoJsonLayers()[0].geojsonError).toBeUndefined();
  await settle();
  expect(geoJsonLayers()[0]).toMatchObject({
    geojsonNumericProperties: ["area"],
  });
  expect(geoJsonLayers()[0].geojsonError).toBeUndefined();
  expect(getGeoJsonLayerData(geoJsonLayers()[0].id)).toBeDefined();
});

it("puts the URL layers in the order of a changed parameter", async () => {
  loadGeoJsonLayerFromUrl.mockResolvedValue(source());
  const store = useGlobeControlStore();
  const { addGeoJsonLayerFromFile, applyGeoJsonLayersParam } =
    useGeoJsonLayers();
  const order = () =>
    store.layerStack.map((layer) =>
      layer.kind === LAYER_KINDS.GEOJSON
        ? (layer.geojsonSourceUrl ?? layer.name)
        : layer.kind
    );

  applyGeoJsonLayersParam(
    parseLayersParam(`${entry(URL_A)};coastlines;${entry(URL_B)};grid`)
  );
  await settle();
  await addGeoJsonLayerFromFile(
    new File([JSON.stringify(collection())], "local.geojson")
  );
  expect(order()).toEqual([
    "local.geojson",
    URL_A,
    "coastlines",
    URL_B,
    "grid",
  ]);

  // the two change places; the other layers stay where they are
  applyGeoJsonLayersParam(
    parseLayersParam(`${entry(URL_B)};coastlines;grid;${entry(URL_A)}`)
  );
  expect(order()).toEqual([
    "local.geojson",
    URL_B,
    "coastlines",
    URL_A,
    "grid",
  ]);
  expect(loadGeoJsonLayerFromUrl).toHaveBeenCalledTimes(2);

  // a new layer among built-in layers that do not move (once misordered)
  applyGeoJsonLayersParam(
    parseLayersParam(
      `coastlines;${entry("new.json")};grid;${entry(URL_B)};${entry(URL_A)}`
    )
  );
  expect(order().filter((name) => name.includes("."))).toEqual([
    "local.geojson",
    "new.json",
    URL_B,
    URL_A,
  ]);
});

it("always ends with the URL layers in the parameter's order, and stays there", () => {
  loadGeoJsonLayerFromUrl.mockResolvedValue(source());
  // a small deterministic generator, so a failure can be repeated
  let seed = 12345;
  const random = (below: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % below;
  };
  const shuffled = <T>(items: T[]) => {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
      const j = random(i + 1);
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  };
  const urls = Array.from({ length: 6 }, (_, index) => `g${index}.json`);
  const store = useGlobeControlStore();
  const { applyGeoJsonLayersParam } = useGeoJsonLayers();
  const urlLayers = () =>
    store.layerStack.flatMap((layer) => layer.geojsonSourceUrl ?? []);

  for (let round = 0; round < 300; round++) {
    const chosen = shuffled(urls).slice(0, random(urls.length + 1));
    const parameter = shuffled([
      ...chosen.map((url) => entry(url)),
      "coastlines",
      "grid",
      ...(random(2) ? ["graticules"] : []),
    ]).join(";");
    // the user reorders the stack in between
    if (store.layerStack.length > 1) {
      store.moveLayer(
        store.layerStack[random(store.layerStack.length)].id,
        random(store.layerStack.length)
      );
    }
    const others = store.layerStack.filter((layer) => !layer.geojsonSourceUrl);

    applyGeoJsonLayersParam(parseLayersParam(parameter));
    expect(urlLayers(), parameter).toEqual(
      parseLayersParam(parameter).flatMap((item) =>
        item.kind === LAYER_KINDS.GEOJSON ? [item.url] : []
      )
    );
    // the other layers keep their order
    expect(store.layerStack.filter((layer) => !layer.geojsonSourceUrl)).toEqual(
      others
    );
    const stack = [...store.layerStack];
    applyGeoJsonLayersParam(parseLayersParam(parameter));
    expect(store.layerStack).toEqual(stack);
  }
});

it("shows one warning for the features a load left out", async () => {
  loadGeoJsonLayerFromUrl.mockResolvedValue(
    source(
      {},
      "3 of 120 features were not drawn: they have invalid coordinates"
    )
  );
  const { addGeoJsonLayerFromFile, addGeoJsonLayerFromUrl } =
    useGeoJsonLayers();

  addGeoJsonLayerFromUrl(URL_A);
  await settle();
  expect(addToast).toHaveBeenCalledTimes(1);
  expect(addToast).toHaveBeenCalledWith(
    'GeoJSON layer "a.geojson"',
    expect.objectContaining({
      detail: "3 of 120 features were not drawn: they have invalid coordinates",
      type: "warning",
    })
  );
  expect(geoJsonLayers()[0].geojsonError).toBeUndefined();

  await addGeoJsonLayerFromFile(
    new File(
      [
        JSON.stringify({
          type: "FeatureCollection",
          features: [
            ...collection().features,
            { type: "Feature", properties: {}, geometry: { type: "Circle" } },
          ],
        }),
      ],
      "local.geojson"
    )
  );
  expect(addToast).toHaveBeenLastCalledWith(
    'GeoJSON layer "local.geojson"',
    expect.objectContaining({
      detail:
        "1 of 2 features were not drawn: they have an unknown geometry type",
    })
  );
  expect(geoJsonLayers()).toHaveLength(2);
});

it("does not load a layer again that could not be drawn, until it is added again", async () => {
  loadGeoJsonLayerFromUrl.mockResolvedValue(source());
  const store = useGlobeControlStore();
  const { addGeoJsonLayerFromUrl, applyGeoJsonLayersParam, loadGeoJsonLayers } =
    useGeoJsonLayers();

  addGeoJsonLayerFromUrl(URL_A);
  await settle();
  const { id } = geoJsonLayers()[0];
  // as useGridOverlays does when the fill passes the triangle limit
  setGeoJsonLayerDrawFailure(id, "too many triangles");
  store.setGeoJsonLayerError(id, {
    message: "too many triangles",
    canRetry: false,
  });
  expect(getGeoJsonLayerData(id)).toBeUndefined();

  // the next dataset rebuilds the stack from the URL (GlobeView)
  store.layerStack = store.layerStack.filter((layer) => layer.id !== id);
  applyGeoJsonLayersParam(parseLayersParam(`${entry(URL_A)};grid`));
  loadGeoJsonLayers();
  await settle();
  expect(loadGeoJsonLayerFromUrl).toHaveBeenCalledTimes(1);
  expect(geoJsonLayers()[0].geojsonError).toEqual({
    message: "too many triangles",
    canRetry: false,
  });

  // entering its URL again tries it again
  expect(addGeoJsonLayerFromUrl(URL_A)).toBe(true);
  await settle();
  expect(loadGeoJsonLayerFromUrl).toHaveBeenCalledTimes(2);
  expect(geoJsonLayers()).toHaveLength(1);
  expect(geoJsonLayers()[0].geojsonError).toBeUndefined();
  // and a layer that is fine is not added twice
  expect(addGeoJsonLayerFromUrl(URL_A)).toBe(false);
});

it("discards a download whose layer was removed meanwhile", async () => {
  const { promise, resolve } = deferred();
  loadGeoJsonLayerFromUrl.mockReturnValue(promise);
  const store = useGlobeControlStore();
  const { addGeoJsonLayerFromUrl } = useGeoJsonLayers();

  addGeoJsonLayerFromUrl(URL_A);
  const { id } = store.layerStack[0];
  store.removeLayer(id);
  resolve(source());
  await settle();

  expect(getGeoJsonLayerData(id)).toBeUndefined();
  expect(geoJsonLayers()).toEqual([]);
});

it("rejects a file over the size limit with a message naming the limit", async () => {
  const { addGeoJsonLayerFromFile } = useGeoJsonLayers();
  await addGeoJsonLayerFromFile({
    name: "huge.geojson",
    size: MAX_GEOJSON_LAYER_BYTES + 1,
  } as File);

  expect(geoJsonLayers()).toEqual([]);
  expect(logError).toHaveBeenCalledWith(
    expect.objectContaining({
      message:
        '"huge.geojson" is larger than the 50 MB limit for GeoJSON layers',
    }),
    'Couldn\'t load "huge.geojson" as a GeoJSON layer'
  );
});
