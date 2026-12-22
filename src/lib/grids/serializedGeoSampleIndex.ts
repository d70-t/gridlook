import { around } from "geokdbush";
import KDBush from "kdbush";

import type { TSerializedGeoSampleIndexData } from "./gridWorkerTypes.ts";

import { normalizeLongitude } from "@/utils/earth.ts";
import { clamp } from "@/utils/math.ts";

type TSerializedGeoSampleIndex = {
  findNearest(
    lat: number,
    lon: number
  ): { lat: number; lon: number; value: number } | null;
};

export function createSerializedGeoSampleIndex(
  data: TSerializedGeoSampleIndexData
): TSerializedGeoSampleIndex {
  const index = KDBush.from(data.indexData);
  return {
    findNearest(lat, lon) {
      const nearest = around(
        index,
        normalizeLongitude(lon),
        clamp(lat, -90, 90),
        1,
        Infinity,
        // Samples without a position, see buildSerializedGeoSampleIndexData.
        (id: number) => Number.isFinite(data.latitudes[id])
      )[0];
      if (nearest === undefined) {
        return null;
      }
      return {
        lat: data.latitudes[nearest],
        lon: data.longitudes[nearest],
        value: data.values[nearest],
      };
    },
  };
}
