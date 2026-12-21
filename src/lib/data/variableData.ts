import { currentLevel } from "./levels.ts";
import { ZarrDataManager } from "./ZarrDataManager.ts";

import type { TDataSource, TSources } from "@/lib/types/GlobeTypes.ts";

export function getVariableDatasource(
  datasources: TSources,
  varname: string
): TDataSource | undefined {
  return currentLevel(datasources)?.datasources[varname];
}

export function fetchDataVariable(varname: string, datasources: TSources) {
  return ZarrDataManager.getVariableInfoByDatasetSources(datasources, varname);
}
