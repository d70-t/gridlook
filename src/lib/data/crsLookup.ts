import loadEPSG from "@developmentseed/epsg/all";
import epsgDatabaseUrl from "@developmentseed/epsg/all.csv.gz?url";
import proj4 from "proj4";

// Attributes naming a CRS, in the order they are read: CF/GDAL WKT or PROJ
// strings, the GeoZarr `proj` convention, then the loosely used `projection`.
const CrsAttributeName = {
  CRS_WKT: "crs_wkt",
  PROJ4_PARAMS: "proj4_params",
  PROJ_PARAMS: "proj_params",
  SPATIAL_REF: "spatial_ref",
  PROJ_WKT2: "proj:wkt2",
  PROJ_CODE: "proj:code",
  PROJ_EPSG: "proj:epsg",
  PROJ_PROJJSON: "proj:projjson",
  PROJECTION: "projection",
} as const;

const EPSG_CODE = /^EPSG:(\d+)$/i;

/**
 * The EPSG code an attribute value names: a bare `EPSG:n` string or the `id`
 * of a PROJJSON object.
 */
function epsgCode(value: unknown): number | undefined {
  if (typeof value === "string") {
    const match = EPSG_CODE.exec(value.trim());
    return match ? Number(match[1]) : undefined;
  }
  const id = (value as { id?: { authority?: unknown; code?: unknown } } | null)
    ?.id;
  return String(id?.authority).toUpperCase() === "EPSG"
    ? Number(id?.code) || undefined
    : undefined;
}

function isProj4CRS(crs: string) {
  try {
    return Boolean(new proj4.Proj(crs));
  } catch {
    return false;
  }
}

/** The CRSs `attrs` name, in reading order: EPSG codes and WKT/PROJ strings. */
function crsReferences(attrs: Record<string, unknown>) {
  const references: (number | string)[] = [];
  for (const name of Object.values(CrsAttributeName)) {
    const value = attrs[name];
    const code =
      name === CrsAttributeName.PROJ_EPSG && typeof value === "number"
        ? value
        : epsgCode(value);
    if (code !== undefined) {
      references.push(code);
    } else if (
      typeof value === "string" &&
      value.trim() !== "" &&
      // often free text, e.g. "Lambert Conformal"
      (name !== CrsAttributeName.PROJECTION || isProj4CRS(value))
    ) {
      references.push(value);
    }
  }
  return references;
}

/** The name of an EPSG code proj4 defines itself, else null. */
function builtInCRS(code: number) {
  const name = `EPSG:${code}`;
  return proj4.defs(name) ? name : null;
}

/**
 * A CRS string proj4 accepts for an EPSG code: the code itself when proj4
 * defines it, else the WKT of the EPSG database, null for unknown codes.
 */
async function resolveEpsgCode(code: number): Promise<string | null> {
  return (
    builtInCRS(code) ?? (await loadEPSG(epsgDatabaseUrl)).get(code) ?? null
  );
}

/**
 * The CRS of `attrs` as a string proj4 accepts: a WKT or PROJ string is
 * passed through, an EPSG code (`EPSG:32612` in any of the attributes,
 * `proj:epsg`, or the `id` of `proj:projjson`) is resolved with the EPSG
 * database. Null without a usable CRS.
 */
export async function lookupCRS(
  attrs: Record<string, unknown>
): Promise<string | null> {
  for (const reference of crsReferences(attrs)) {
    const crs =
      typeof reference === "number"
        ? await resolveEpsgCode(reference)
        : reference;
    if (crs !== null) {
      return crs;
    }
  }
  return null;
}

/** `lookupCRS` without the EPSG database: only codes proj4 defines itself. */
export function lookupBuiltInCRS(
  attrs: Record<string, unknown>
): string | null {
  return (
    crsReferences(attrs)
      .map((reference) =>
        typeof reference === "number" ? builtInCRS(reference) : reference
      )
      .find((crs) => crs !== null) ?? null
  );
}
