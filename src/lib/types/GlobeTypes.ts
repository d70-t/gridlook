import type { Dayjs } from "dayjs";
import type { IndexingScheme, EllipsoidInput } from "healpix-geo";
import * as zarr from "zarrita";

import type { TLevelRangeOrigin } from "@/lib/data/levels.ts";
import type { TVectorVariablePair } from "@/lib/data/vectorField.ts";
import type { TColorMap } from "@/lib/shaders/colormapShaders.ts";

export const ZARR_FORMAT = {
  V2: 2,
  V3: 3,
  ICECHUNK: -1, // Not a standard Zarr format, but used internally to indicate icechunk stores
  NETCDF: -2, // Not a Zarr format; keeps the existing datasource interface small
} as const;

export type TZarrFormat = (typeof ZARR_FORMAT)[keyof typeof ZARR_FORMAT];

type EmptyObj = Record<PropertyKey, never>;

export type TBounds = EmptyObj | { low: number; high: number };

export type TDataVar = zarr.Array<zarr.DataType, zarr.AsyncReadable>;

export type TDimensionSelection = (number | null | zarr.Slice)[];

export type TDimensionRange = {
  name: string;
  startPos: number;
  minBound: number;
  maxBound: number;
} | null;

export type TDimInfo =
  | EmptyObj
  | {
      current: Dayjs | number | bigint | string;
      values: ArrayLike<number | bigint | string>;
      units?: string;
      attrs: zarr.Attributes;
      longName?: string;
    };

export type TVarInfo = {
  dimInfo: TDimInfo[];
  bounds: TBounds;
  dimRanges: TDimensionRange[];
  attrs: zarr.Attributes;
  derivedFrom?: Pick<TVectorVariablePair, "u" | "v">;
  // a level of a pyramid whose range is not its whole own one
  rangeOrigin?: TLevelRangeOrigin;
};

export const DggsCompression = {
  COMPACTED: "compacted",
  RANGES: "ranges",
} as const;
type TDggsCompression = (typeof DggsCompression)[keyof typeof DggsCompression];

export type TZarrDggsMetadata = {
  name: string;
  refinement_level: number;
  coordinate: string | null;
  compression?: TDggsCompression;
  indexing_scheme: IndexingScheme;
  ellipsoid: EllipsoidInput;
};

export type TDatasetSource = {
  store: string;
  dataset: string;
  file?: File;
};

export type TDataSource = TDatasetSource & {
  default_colormap?: {
    name: TColorMap;
    inverted: boolean;
  };
  dtype?: string;
  shape?: number[];
  hidden?: boolean;
  default_range?: TBounds;
  attrs?: zarr.Attributes;
  groupAttrs?: zarr.Attributes;
};

export type TModelInfo = {
  vars: Record<string, TDataSource>;
  defaultVar: string;
  title: string;
  colormaps: TColorMap[];
  levels?: TSourceLevel[];
};

export type TSourceLevel = {
  name?: string;
  // the level's group relative to the dataset group: its variables are keyed
  // `<path>/<name>`. Unset when the levels share their keys (a JSON index).
  path?: string;
  grid: TDatasetSource;
  time: TDatasetSource;
  datasources: Record<string, TDataSource>;
  // ground size of one cell in metres, when known (drives level selection)
  resolution?: number;
  // cells one horizontal slice of the level holds (the values one timestep
  // of a variable fetches), when known; caps automatic selection
  cellCount?: number;
};

export type TSources = {
  name?: string;
  zarr_format: TZarrFormat;
  default_var?: string;
  // finest first when discovered from `multiscales`; as listed otherwise
  levels: TSourceLevel[];
  // index into `levels` read by every consumer (see currentLevel); 0 if unset
  selectedLevel?: number;
};

export const SnapshotBackgrounds = {
  BLACK: "black",
  WHITE: "white",
  TRANSPARENT: "transparent",
} as const;
export type TSnapshotBackground =
  (typeof SnapshotBackgrounds)[keyof typeof SnapshotBackgrounds];
export type TSnapshotResolutionScale = 1 | 2 | 4;

export type TSnapshotOptions = {
  background: TSnapshotBackground;
  resolutionScale: TSnapshotResolutionScale;
  showDatasetInfo: boolean;
  showColormap: boolean;
};

export const DEFAULT_SNAPSHOT_OPTIONS: TSnapshotOptions = {
  background: SnapshotBackgrounds.BLACK,
  resolutionScale: 1,
  showDatasetInfo: true,
  showColormap: true,
};
