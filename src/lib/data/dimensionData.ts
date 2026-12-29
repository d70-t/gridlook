import * as zarr from "zarrita";

import { currentLevel } from "./levels.ts";
import { decodeTime, isTimeUnits } from "./timeHandling.ts";
import { ZarrDataManager } from "./ZarrDataManager.ts";

import type {
  TDatasetSource,
  TSourceLevel,
  TZarrFormat,
  TDimensionRange,
  TDimInfo,
  TDimensionSelection,
  TSources,
} from "@/lib/types/GlobeTypes.ts";

export function verticalCoordinateScore(
  dimensionName: string,
  attrs: zarr.Attributes
) {
  const name = dimensionName.toLowerCase();
  const standardName = String(attrs.standard_name ?? "").toLowerCase();
  if (String(attrs.axis ?? "").toUpperCase() === "Z") {
    return 100;
  }
  if (["up", "down"].includes(String(attrs.positive).toLowerCase())) {
    return 90;
  }
  if (
    /(height|depth|altitude|pressure|vertical|model_level|sigma|hybrid)/.test(
      standardName
    )
  ) {
    return 80;
  }
  return /(^|_)(z|lev|level|plev|depth|deptht|height|altitude|pressure|sigma|hybrid)(_|$)/.test(
    name
  )
    ? 70
    : 0;
}

export type TCoordinateInfo = {
  values: ArrayLike<number | bigint | string>;
  attrs: zarr.Attributes;
  units?: string;
  longName?: string;
};

async function readCoordinate(
  source: TDatasetSource,
  path: string,
  format: TZarrFormat
): Promise<TCoordinateInfo> {
  const coordinate = await ZarrDataManager.getVariableInfo(
    source,
    path,
    format
  );
  const { data } = await ZarrDataManager.getVariableDataFromArray(coordinate, [
    null,
  ]);
  const { attrs } = coordinate;
  return {
    values:
      data instanceof zarr.UnicodeStringArray ||
      data instanceof zarr.ByteStringArray
        ? [...data]
        : (data as TCoordinateInfo["values"]),
    attrs,
    units: attrs.units as string | undefined,
    longName: (attrs.long_name ?? attrs.standard_name) as string | undefined,
  };
}

// A level switch keeps the same TSources. Variables in one store and group
// share the axis, including an in-flight read, but each selects its own index.
const coordinateInfoCache = new WeakMap<
  TSourceLevel,
  Map<string, Promise<TCoordinateInfo>>
>();

export async function loadCoordinateInfo(
  datasources: TSources,
  variable: string,
  dimensionName: string
) {
  const level = currentLevel(datasources);
  const source =
    dimensionName === "time" ? level.time : level.datasources[variable];
  const path = ZarrDataManager.resolveVariablePath(variable, dimensionName);
  const key = JSON.stringify([source.store, source.dataset, path]);
  let cache = coordinateInfoCache.get(level);
  if (!cache) {
    cache = new Map();
    coordinateInfoCache.set(level, cache);
  }
  let pending = cache.get(key);
  if (!pending) {
    pending = readCoordinate(source, path, datasources.zarr_format);
    cache.set(key, pending);
    pending.catch(() => cache.delete(key));
  }
  return pending;
}

export async function fetchDimensionDetails(
  currentVariable: string,
  datasources: TSources,
  dimensionRanges: TDimensionRange[],
  dimSlidersValues: TDimensionSelection
): Promise<TDimInfo[]> {
  return Promise.all(
    dimensionRanges.map(async (dim, i): Promise<TDimInfo> => {
      if (!dim?.name) {
        return {};
      }
      try {
        const info = await loadCoordinateInfo(
          datasources,
          currentVariable,
          dim.name
        );
        const { values, attrs } = info;
        const current = values[dimSlidersValues[i] as number];
        // Without "<unit> since <date>" (e.g. "months") time is a plain axis.
        if (dim.name === "time" && isTimeUnits(attrs.units)) {
          return { values, attrs, current: decodeTime(current, attrs) };
        }
        return { ...info, current };
      } catch {
        return {};
      }
    })
  );
}
