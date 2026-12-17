import {
  GeoProjAttrsSchema,
  SpatialAttrsSchema,
} from "@developmentseed/geozarr";

import { ZarrDataManager } from "./ZarrDataManager.ts";

import type { TSources } from "@/lib/types/GlobeTypes.ts";

type TGeoZarrGrid = {
  spatial: ReturnType<typeof SpatialAttrsSchema.parse>;
  // whether the `proj` convention is there too (`proj:code`, `proj:wkt2` or
  // `proj:projjson`)
  hasCRS: boolean;
  shape: readonly number[];
};

/**
 * What the GeoZarr `spatial` and `proj` conventions say of a variable, on the
 * array or inherited from its parent group. Null without the `spatial`
 * convention or readable metadata.
 */
export async function loadGeoZarrGrid(
  datasources: TSources,
  variable: string
): Promise<TGeoZarrGrid | null> {
  try {
    const [array, group] = await Promise.all([
      ZarrDataManager.getVariableInfoByDatasetSources(datasources, variable),
      ZarrDataManager.getParentGroup(
        datasources,
        variable,
        datasources.zarr_format
      ).catch(() => ({ attrs: {} })),
    ]);
    const attrs = { ...group.attrs, ...array.attrs };
    // The schema only knows the `layout` form of `multiscales` and rejects all
    // attributes over another one, e.g. a tile matrix set (multiscales.ts).
    const complete = SpatialAttrsSchema.safeParse(attrs);
    const spatial = complete.success
      ? complete
      : SpatialAttrsSchema.safeParse({ ...attrs, multiscales: undefined });
    return spatial.success
      ? {
          spatial: spatial.data,
          hasCRS: GeoProjAttrsSchema.safeParse(attrs).success,
          shape: array.shape,
        }
      : null;
  } catch {
    return null;
  }
}

/**
 * The projected y and x dimension names of a GeoZarr array: the last two
 * entries of `spatial:dimensions`, which lists Y before X.
 */
export function geoZarrXYNames({ spatial }: TGeoZarrGrid) {
  const [yName, xName] = spatial["spatial:dimensions"].slice(-2);
  return { xName, yName };
}

/**
 * The cell-centre x and y axes of a GeoZarr array (trailing dimensions y, x)
 * from its `spatial:transform` `[a, b, c, d, e, f]`: x = a·col + c,
 * y = e·row + f. Null without an axis-aligned transform.
 */
export function geoZarrAxes({
  spatial,
  shape,
}: TGeoZarrGrid): { x: Float32Array; y: Float32Array } | null {
  const transform = spatial["spatial:transform"];
  if (!transform || shape.length < 2) {
    return null;
  }
  const [a, b, c, d, e, f] = transform;
  if (b !== 0 || d !== 0) {
    // ponytail: a rotated or sheared transform has no separable axes; such
    // grids need 2-D coordinates (curvilinear).
    return null;
  }
  // `pixel` registration (the default) places the value at the cell centre.
  const offset = spatial["spatial:registration"] === "node" ? 0 : 0.5;
  const [height, width] = shape.slice(-2);
  return {
    x: Float32Array.from({ length: width }, (_, i) => a * (i + offset) + c),
    y: Float32Array.from({ length: height }, (_, j) => e * (j + offset) + f),
  };
}
