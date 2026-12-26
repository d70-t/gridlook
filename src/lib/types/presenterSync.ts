export const PresenterRole = {
  CONTROLLER: "controller",
  DISPLAY: "display",
} as const;

export type TPresenterRole = (typeof PresenterRole)[keyof typeof PresenterRole];

export const PRESENTER_CHANNEL = "gridlook-presenter";

export type TPresenterStatePayload = {
  // globe control store fields
  varnameSelector?: string;
  colormap?: string;
  invertColormap?: boolean;
  posterizeLevels?: number;
  userBoundsLow?: number;
  userBoundsHigh?: number;
  projectionMode?: string;
  projectionCenter?: { lat: number; lon: number };
  isRotating?: boolean;
  showCoastLines?: boolean;
  showGraticules?: boolean;
  coastlineResolution?: string;
  coastlineColor?: string;
  graticuleSpacing?: number;
  dimSlidersValues?: (number | null)[];
  selection?: { low: number; high: number };
  levelWhole?: boolean;
  // null: the variable's default
  levelRangeShared?: boolean | null;
  northLocked?: boolean;
  // url-parameter store fields
  paramCameraPx?: string;
  paramCameraPy?: string;
  paramCameraAlt?: string;
  paramCameraBearing?: string;
  paramGridType?: string;
};

export type TPresenterMessage =
  | { type: "state-update"; payload: TPresenterStatePayload }
  | { type: "full-state"; payload: TPresenterStatePayload }
  | {
      type: "projection-center-update";
      projectionCenter: { lat: number; lon: number };
    }
  | {
      type: "dim-sliders-update";
      dimSlidersValues: (number | null)[];
    }
  | {
      type: "navigate";
      hash: string;
      // Local datasets have no URL, so the File(s) travel with the message.
      localData?: File | Map<string, File>;
    }
  | { type: "display-ready" };
