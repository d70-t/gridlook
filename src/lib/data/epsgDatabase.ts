import epsgDatabaseUrl from "@developmentseed/epsg/all.csv.gz?url";
import axios from "axios";

import { createBoundedPromiseCache } from "@/utils/boundedPromiseCache.ts";

const SEPARATOR = "|";

// The package's own loader keeps a failed download until the page is reloaded;
// this cache forgets it, so the next lookup downloads again.
const cache = createBoundedPromiseCache<string, Map<number, string>>(1);

/** The WKT of every EPSG code, downloaded on first use. */
export function loadEPSGDatabase() {
  return cache.get(epsgDatabaseUrl, 1, downloadDatabase);
}

async function downloadDatabase() {
  const { data } = await axios.get<ArrayBuffer>(epsgDatabaseUrl, {
    responseType: "arraybuffer",
  });
  const text = await new Response(decompressed(data)).text();
  const database = new Map<number, string>();
  for (const line of text.split("\n")) {
    if (line === "") {
      continue;
    }
    const separator = line.indexOf(SEPARATOR);
    if (separator === -1) {
      throw new Error("The EPSG database could not be read.");
    }
    database.set(Number(line.slice(0, separator)), line.slice(separator + 1));
  }
  if (database.size === 0) {
    throw new Error("The EPSG database is empty.");
  }
  return database;
}

// A server that sends the file with `Content-Encoding: gzip` has the browser
// decompress it already.
function decompressed(data: ArrayBuffer) {
  const [first, second] = new Uint8Array(data);
  return first === 0x1f && second === 0x8b
    ? new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"))
    : data;
}
