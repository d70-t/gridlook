import loadEPSG from "@developmentseed/epsg/all";
import epsgDatabaseUrl from "@developmentseed/epsg/all.csv.gz?url";
import proj4 from "proj4";

// Attributes naming a CRS, in the order they are read: CF/GDAL WKT or PROJ
// strings, then the GeoZarr `proj` convention.
const CrsAttributeName = {
  CRS_WKT: "crs_wkt",
  SPATIAL_REF: "spatial_ref",
  PROJ_WKT2: "proj:wkt2",
  PROJ_CODE: "proj:code",
  PROJ_EPSG: "proj:epsg",
  PROJ_PROJJSON: "proj:projjson",
} as const;

const EPSG_CODE = /^EPSG:(\d+)$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * The EPSG code an attribute value names: a bare `EPSG:n` string, a number,
 * or the `id` of a PROJJSON object.
 */
function epsgCode(value: unknown): number | undefined {
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "string") {
    const match = EPSG_CODE.exec(value.trim());
    return match ? Number(match[1]) : undefined;
  }
  if (
    isRecord(value) &&
    isRecord(value.id) &&
    String(value.id.authority).toUpperCase() === "EPSG"
  ) {
    return Number(value.id.code) || undefined;
  }
  return undefined;
}

/**
 * A CRS string proj4 accepts for an EPSG code: the code itself when proj4
 * defines it, else the WKT of the EPSG database, null for unknown codes.
 */
async function resolveEpsgCode(code: number): Promise<string | null> {
  const name = `EPSG:${code}`;
  if (proj4.defs(name)) {
    return name;
  }
  return (await loadEPSG(epsgDatabaseUrl)).get(code) ?? null;
}

/**
 * The CRS of `attrs` as a string proj4 accepts: a WKT or PROJ string is
 * passed through, an EPSG code (`EPSG:32612` in a WKT attribute, `proj:code`,
 * `proj:epsg`, or the `id` of `proj:projjson`) is resolved with the EPSG
 * database. Null without a usable CRS.
 */
export async function lookupCRS(
  attrs: Record<string, unknown>
): Promise<string | null> {
  for (const name of Object.values(CrsAttributeName)) {
    const value = attrs[name];
    const code = epsgCode(value);
    if (code !== undefined) {
      return await resolveEpsgCode(code);
    }
    if (typeof value === "string" && value.trim() !== "") {
      return value;
    }
  }
  return null;
}
