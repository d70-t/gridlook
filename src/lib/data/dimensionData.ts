import * as zarr from "zarrita";

import { currentLevel } from "./levels.ts";
import { decodeTime, isTimeUnits } from "./timeHandling.ts";
import { ZarrDataManager } from "./ZarrDataManager.ts";

import type {
  TDataSource,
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

async function getTimeInfo(
  datasources: TSources,
  dimensionRanges: TDimensionRange[],
  dimensionIndex: number,
  index: number,
  variable: string
): Promise<TDimInfo> {
  if (dimensionRanges[dimensionIndex]?.name !== "time") {
    return {};
  }
  try {
    const myDatasource = currentLevel(datasources).time;
    const timevalues = (
      await ZarrDataManager.getVariableData(
        myDatasource,
        ZarrDataManager.resolveVariablePath(variable, "time"),
        [null]
      )
    ).data as ArrayLike<number | bigint | string>;

    const timevar = await ZarrDataManager.getVariableInfo(
      myDatasource,
      ZarrDataManager.resolveVariablePath(variable, "time")
    );
    // Without "<unit> since <date>" (e.g. units "months") it is a plain axis.
    if (!isTimeUnits(timevar.attrs.units)) {
      return await getDimensionInfo(
        myDatasource,
        dimensionRanges[dimensionIndex],
        index,
        variable
      );
    }
    return {
      values: timevalues,
      current: decodeTime(timevalues[index], timevar.attrs),
      attrs: timevar.attrs,
    };
  } catch {
    return {};
  }
}

async function getDimensionInfo(
  datasource: TDataSource,
  dimension: TDimensionRange,
  index: number,
  variable: string
): Promise<TDimInfo> {
  try {
    const dimensionName = dimension?.name;
    if (!dimensionName) {
      return {};
    }

    const dimArray = await ZarrDataManager.getVariableData(
      datasource,
      ZarrDataManager.resolveVariablePath(variable, dimensionName),
      [null]
    );

    type TCoordinateValue = number | bigint | string;

    const rawValues = dimArray.data;
    let dimValues: ArrayLike<TCoordinateValue>;
    let current: TCoordinateValue;

    if (
      rawValues instanceof zarr.UnicodeStringArray ||
      rawValues instanceof zarr.ByteStringArray
    ) {
      const stringValues = [...rawValues];
      dimValues = stringValues;
      current = stringValues[index] as TCoordinateValue;
    } else {
      const numericValues = rawValues as ArrayLike<TCoordinateValue>;
      dimValues = numericValues;
      current = numericValues[index] as TCoordinateValue;
    }

    const dimvar = await ZarrDataManager.getVariableInfo(
      datasource,
      ZarrDataManager.resolveVariablePath(variable, dimensionName)
    );
    return {
      values: dimValues,
      current,
      attrs: dimvar.attrs,
      units: dimvar.attrs.units as string,
      longName: (dimvar.attrs.long_name ??
        dimvar.attrs.standard_name) as string,
    };
  } catch {
    return {};
  }
}

export async function fetchDimensionDetails(
  currentVariable: string,
  datasources: TSources,
  dimensionRanges: TDimensionRange[],
  dimSlidersValues: TDimensionSelection
): Promise<TDimInfo[]> {
  return await Promise.all(
    dimensionRanges.map((dim, i) => {
      if (dim?.name === "time") {
        return getTimeInfo(
          datasources,
          dimensionRanges,
          i,
          dimSlidersValues[i] as number,
          currentVariable
        );
      }
      return getDimensionInfo(
        currentLevel(datasources).datasources[currentVariable],
        dim!,
        dimSlidersValues[i] as number,
        currentVariable
      );
    })
  );
}
