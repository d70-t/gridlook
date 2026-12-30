import type * as zarr from "zarrita";

import type { TVectorVariablePair } from "@/lib/data/vectorField.ts";
import type { TVectorMagnitudeData } from "@/lib/data/vectorMagnitude.ts";
import type { TVarInfo } from "@/lib/types/GlobeTypes.ts";

export function createVectorMagnitudeVarInfo(
  info: TVarInfo | undefined,
  scalar: TVectorMagnitudeData,
  pair?: TVectorVariablePair
) {
  if (!info) {
    return undefined;
  }
  const attrs: zarr.Attributes = {
    ...info.attrs,
    ["long_name"]: scalar.longName,
  };
  delete attrs.standard_name;
  if (scalar.standardName) {
    attrs["standard_name"] = scalar.standardName;
  }
  delete attrs.units;
  attrs.units = scalar.units;
  return {
    ...info,
    attrs,
    derivedFrom: pair ? { u: pair.u, v: pair.v } : undefined,
    bounds: { low: scalar.min, high: scalar.max },
    // the magnitude's own range, never the coarsest level's
    rangeOrigin: undefined,
  };
}
