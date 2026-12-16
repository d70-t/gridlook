import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { gunzipSync } from "node:zlib";

import axios from "axios";
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@developmentseed/epsg/all.csv.gz?url", () => ({
  default: "/epsg.csv.gz",
}));

const gzipped = readFileSync(
  createRequire(import.meta.url).resolve("@developmentseed/epsg/all.csv.gz")
);

function respond(bytes: Uint8Array) {
  return { data: Uint8Array.from(bytes).buffer };
}

// a fresh module, so nothing is cached yet
async function freshLoader() {
  vi.resetModules();
  return (await import("@/lib/data/epsgDatabase.ts")).loadEPSGDatabase;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

it("downloads again after a failure, then keeps the database", async () => {
  const get = vi
    .spyOn(axios, "get")
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(respond(gzipped));
  const loadEPSGDatabase = await freshLoader();

  await expect(loadEPSGDatabase()).rejects.toThrow("offline");
  const database = await loadEPSGDatabase();
  expect(database.get(25832)).toContain("ETRS89 / UTM zone 32N");
  expect(database.size).toBeGreaterThan(7000);
  expect(await loadEPSGDatabase()).toBe(database);
  expect(get).toHaveBeenCalledTimes(2);
});

it("reads a file the browser has decompressed already", async () => {
  vi.spyOn(axios, "get").mockResolvedValue(respond(gunzipSync(gzipped)));
  const database = await (await freshLoader())();
  expect(database.get(25832)).toContain("ETRS89 / UTM zone 32N");
});

it.each([
  ["a page served in place of the file", "<!doctype html>\n<html></html>\n"],
  ["an empty file", ""],
])("rejects %s", async (_case, body) => {
  vi.spyOn(axios, "get").mockResolvedValue(
    respond(new TextEncoder().encode(body))
  );
  await expect((await freshLoader())()).rejects.toThrow("EPSG database");
});
