import {
  useDebounceFn,
  useEventListener,
  useResizeObserver,
  useThrottleFn,
} from "@vueuse/core";
import * as d3 from "d3-geo";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
} from "vue";

import type { THoverGeoPoint } from "./gridHoverUtils.ts";
import {
  altitudeToCameraDistance,
  EARTH_RADIUS_METERS,
  type TCameraState,
  type TCameraUrlState,
  type TGridCameraState,
} from "./useGridCameraState.ts";
import { useGridSnapshot } from "./useGridSnapshot.ts";

import {
  CAMERA_VERTICAL_FOV_DEGREES,
  getGlobeFitCameraDistance,
  getCameraDistanceForVerticalSpan,
} from "@/lib/camera/cameraSettings.ts";
import {
  dragGlobe,
  followGlobe,
  getGlobeView,
  globePointAt,
  roundBearing,
  setGlobeView,
  turnGlobeBy,
  turnGlobeNorthUp,
} from "@/lib/camera/globeCamera.ts";
import {
  handleKeyDown,
  isOrbitControlsBusy,
  pinchZoom,
  surfacePointAt,
  useSurfaceZoom,
} from "@/lib/camera/OrbitControlsAddOn.ts";
import { getRegionalCameraPosition } from "@/lib/camera/regionalCamera.ts";
import {
  getDistanceScale,
  metersPerPixelAt,
} from "@/lib/projection/distanceScale.ts";
import {
  isAzimuthalProjectionType,
  MERCATOR_LAT_LIMIT,
  PROJECTION_TYPES,
  ProjectionHelper,
  type TProjectionCenter,
} from "@/lib/projection/projectionUtils.ts";
import { viewFootprint } from "@/lib/projection/viewFootprint.ts";
import { useUrlParameterStore } from "@/store/paramStore.ts";
import { useGlobeControlStore } from "@/store/store.ts";
import { isDisplayMode, isPresenterActive } from "@/store/usePresenterSync.ts";
import {
  CONTROL_PANEL_WIDTH,
  MOBILE_BREAKPOINT,
} from "@/ui/common/viewConstants.ts";

type UseGridSceneOptions = {
  projectionHelper: ComputedRef<ProjectionHelper>;
  projectionCenter: Ref<TProjectionCenter | undefined>;
  controlPanelVisible: Ref<boolean>;
  cameraState: TGridCameraState;
  onMotionStateChange?: (isInMotion: boolean) => void;
  onReady?: () => void | Promise<void>;
};

const DEFAULT_PROJECTION_CENTER: TProjectionCenter = { lat: 0, lon: 0 };
const PROJECTION_CENTER_PRECISION = 10_000;

function roundProjectionCenter(value: number) {
  return (
    Math.round(value * PROJECTION_CENTER_PRECISION) /
    PROJECTION_CENTER_PRECISION
  );
}

/* eslint-disable-next-line max-lines-per-function */
export function useGridScene(options: UseGridSceneOptions) {
  const {
    projectionHelper,
    projectionCenter,
    controlPanelVisible,
    cameraState,
    onMotionStateChange,
    onReady,
  } = options;

  const store = useGlobeControlStore();
  const northLocked = () => store.northLocked;
  const urlParameterStore = useUrlParameterStore();
  let initialRegionalFitPending =
    !cameraState.decodeCameraFromURL() &&
    urlParameterStore.paramLat === undefined &&
    urlParameterStore.paramLon === undefined &&
    !isDisplayMode.value &&
    !isPresenterActive.value;

  const canvas: Ref<HTMLCanvasElement | undefined> = ref();
  const box: Ref<HTMLDivElement | undefined> = ref();
  const width: Ref<number | undefined> = ref(undefined);
  const height: Ref<number | undefined> = ref(undefined);
  const frameId = ref(0);

  let scene: THREE.Scene | undefined = undefined;
  let camera: THREE.PerspectiveCamera | undefined = undefined;
  let renderer: THREE.WebGLRenderer | undefined = undefined;
  let orbitControls: OrbitControls | undefined = undefined;
  let updateLOD: (() => void) | undefined = undefined;
  let baseSurface: THREE.Mesh | undefined = undefined;
  let pickSurface: THREE.Mesh | undefined = undefined;
  let mouseDown = false;
  let wheelActive = false;
  const raycaster = new THREE.Raycaster();
  const lastRenderedCameraPosition = new THREE.Vector3();
  const lastRenderedCameraQuaternion = new THREE.Quaternion();
  const hoveredGeoPoint = shallowRef<THoverGeoPoint | null>(null);
  let lastPointerPosition: { clientX: number; clientY: number } | null = null;
  let touchPickStart: { clientX: number; clientY: number } | null = null;
  let touchPickMoved = false;
  // A drag of the globe: the pointer, where it last was (normalised device
  // coordinates), and the point of the globe it holds, if it is on the
  // globe.
  let globeDrag:
    | {
        pointerId: number;
        cursor: THREE.Vector2;
        grabbed: THREE.Vector3 | null;
      }
    | undefined = undefined;
  // Where a drag has the camera: the camera drawn follows it (see
  // followGlobe) until it is there. Anything else that moves the camera
  // lets go of it.
  let globeTarget: THREE.PerspectiveCamera | undefined = undefined;

  let projectionDragActive = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartCenterLon = 0;
  let dragStartCenterLat = 0;
  let init = true;
  let currentOffset = 0;
  // Counts consecutive frames where OrbitControls reported no camera change.
  // The loop keeps running until this reaches IDLE_FRAMES_BEFORE_STOP so that
  // the damping delta in OrbitControls is fully drained to zero before we
  // stop calling update(). Without this, residual velocity would be applied
  // the next time anything triggers a render (click, bounds change, etc.).
  let idleFrameCount = 0;
  const IDLE_FRAMES_BEFORE_STOP = 30; // ~500 ms at 60 fps – outlasts any realistic damping
  const WHEEL_END_DELAY_MS = 120;
  const VIEW_FOOTPRINT_INTERVAL_MS = 200;
  const debouncedEndWheelInteraction = useDebounceFn(() => {
    wheelActive = false;
    animationLoop();
  }, WHEEL_END_DELAY_MS);
  const FLAT_CROP_RENDER_ORDER = 5;
  const FLAT_BOUNDARY_STEP_DEGREES = 0.25;
  const TOUCH_PICK_TAP_MAX_DISTANCE_PX = 10;
  // Keep ~1.3 km clearance: close enough for automatic level selection to
  // reach cells of a few metres. Float32 positions resolve about half a
  // metre on the globe, so cell edges get ragged this close; closer views
  // need camera-relative positions (or analytic sphere rendering).
  const GLOBE_MIN_CAMERA_DISTANCE = 1.0002;
  // Auto-rotation: once around in 30 s at 60 frames a second, about the
  // globe's axis.
  const AUTO_ROTATION = new THREE.Vector3(0, 0, (-2 * Math.PI) / 1800);
  let targetOffset = 0;
  let isInMotion = false;
  let updatingProjectionCenterFromCamera = false;
  let lastAnimationTime: number | undefined = undefined;
  const animationCallbacks = new Set<(deltaSeconds: number) => void>();

  function setMotionState(next: boolean) {
    if (isInMotion === next) {
      return;
    }
    isInMotion = next;
    onMotionStateChange?.(next);
  }

  function getScene() {
    return scene;
  }

  function getCamera() {
    return camera;
  }

  function getRenderer() {
    return renderer;
  }

  function getOrbitControls() {
    return orbitControls;
  }

  function getBaseSurface() {
    return baseSurface;
  }

  function registerUpdateLOD(func: () => void) {
    updateLOD = func;
  }

  function registerAnimationCallback(callback: (deltaSeconds: number) => void) {
    animationCallbacks.add(callback);
    lastAnimationTime = undefined;
    animationLoop();
    return () => {
      animationCallbacks.delete(callback);
      if (animationCallbacks.size === 0) {
        lastAnimationTime = undefined;
      }
    };
  }

  function redraw() {
    if (store.isRotating || projectionDragActive || mouseDown || wheelActive) {
      return;
    }
    render();
  }

  function render() {
    if (updateLOD) {
      updateLOD();
    }
    getOrbitControls()?.update();
    // OrbitControls can report movement forever when rounding at minDistance.
    // Ignore sub-millimetre position noise so settling and URL saves complete.
    const controlsUpdated = camera
      ? lastRenderedCameraPosition.distanceToSquared(camera.position) > 1e-20 ||
        1 - Math.abs(lastRenderedCameraQuaternion.dot(camera.quaternion)) >
          1e-12
      : false;
    if (camera) {
      lastRenderedCameraPosition.copy(camera.position);
      lastRenderedCameraQuaternion.copy(camera.quaternion);
    }
    if (camera) {
      const isFlat = projectionHelper.value.isFlat;
      const altitude = isFlat
        ? camera.position.z
        : camera.position.length() - 1;
      const near = Math.min(isFlat ? 0.005 : 0.1, altitude / 2);
      store.bearing = isFlat ? 0 : roundBearing(getGlobeView(camera).bearing);
      if (camera.near !== near) {
        camera.near = near;
        camera.updateProjectionMatrix();
      }
    }
    getRenderer()?.render(getScene()!, getCamera()!);
    refreshDistanceScale();
    refreshViewFootprint();
    return controlsUpdated;
  }

  // What the camera sees and at what scale: level selection and grids that
  // load only the view follow this; a few times a second is enough.
  const refreshViewFootprint = useThrottleFn(
    () => {
      if (!camera || !canvas.value) {
        return;
      }
      const rect = canvas.value.getBoundingClientRect();
      const next = viewFootprint(camera, projectionHelper.value, rect);
      // Compared to a millionth of a degree: damped controls keep moving a
      // resting camera by rounding errors, which is no new view.
      const rounded = (footprint: typeof next) =>
        JSON.stringify(footprint, (_, value) =>
          typeof value === "number" ? Math.round(value * 1e6) : value
        );
      if (rounded(next) !== rounded(store.viewFootprint)) {
        store.viewFootprint = next;
      }
      // The scale is taken at the point of the surface below the camera, as
      // the coarser of the two screen directions: a level sized by the finer
      // one would be far too fine where a flat map is stretched one way.
      const below = projectionHelper.value.isFlat
        ? new THREE.Vector3(camera.position.x, camera.position.y, 0)
        : camera.position.clone().normalize();
      below.project(camera);
      let scale: number | null = null;
      for (const vertical of [false, true]) {
        const along = metersPerPixelAt(
          camera,
          projectionHelper.value,
          rect,
          rect.left + ((below.x + 1) * rect.width) / 2,
          rect.top + ((1 - below.y) * rect.height) / 2,
          EARTH_RADIUS_METERS,
          vertical
        );
        scale = along !== null && along > (scale ?? 0) ? along : scale;
      }
      if (scale !== null) {
        store.metersPerPixel = scale;
      }
    },
    VIEW_FOOTPRINT_INTERVAL_MS,
    true
  );

  function refreshDistanceScale() {
    store.distanceScale =
      lastPointerPosition && camera && canvas.value
        ? getDistanceScale(
            camera,
            projectionHelper.value,
            canvas.value.getBoundingClientRect(),
            lastPointerPosition.clientX,
            lastPointerPosition.clientY,
            EARTH_RADIUS_METERS
          )
        : null;
  }

  function invertFlatProjection(intersection: THREE.Intersection) {
    const projection = projectionHelper.value.getD3Projection();
    const inverted = projection?.invert?.([
      intersection.point.x,
      -intersection.point.y,
    ]);
    if (
      !inverted ||
      !Number.isFinite(inverted[0]) ||
      !Number.isFinite(inverted[1])
    ) {
      return null;
    }

    const [lon, lat] = inverted;
    const [projectedX, projectedY] = projectionHelper.value.project(lat, lon);
    if (
      !Number.isFinite(projectedX) ||
      !Number.isFinite(projectedY) ||
      Math.abs(projectedX - intersection.point.x) > 1e-3 ||
      Math.abs(projectedY - intersection.point.y) > 1e-3
    ) {
      return null;
    }

    return { lat, lon: ProjectionHelper.normalizeLongitude(lon) };
  }

  function getHoveredGeoPoint(clientX: number, clientY: number) {
    if (!canvas.value || !camera || !pickSurface) {
      return null;
    }

    const rect = canvas.value.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }

    const pointer = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(pointer, camera);

    const [intersection] = raycaster.intersectObject(pickSurface, false);
    if (!intersection) {
      return null;
    }

    if (!projectionHelper.value.isFlat) {
      const { lat, lon } = ProjectionHelper.cartesianToLatLon(
        intersection.point.x,
        intersection.point.y,
        intersection.point.z
      );
      return { lat, lon, screenX: clientX, screenY: clientY };
    }

    const geo = invertFlatProjection(intersection);
    if (!geo) {
      return null;
    }
    return { ...geo, screenX: clientX, screenY: clientY };
  }

  function isHoverActive() {
    return (
      store.hoverEnabled &&
      projectionHelper.value.type !== PROJECTION_TYPES.AZIMUTHAL_HYBRID
    );
  }

  function refreshHover() {
    if (!isHoverActive()) {
      hoveredGeoPoint.value = null;
      return;
    }

    if (!lastPointerPosition) {
      hoveredGeoPoint.value = null;
      return;
    }

    hoveredGeoPoint.value = getHoveredGeoPoint(
      lastPointerPosition.clientX,
      lastPointerPosition.clientY
    );
  }

  function getProjectedBounds() {
    const helper = projectionHelper.value;

    if (!helper.isFlat) {
      return {
        minX: -Math.PI,
        maxX: Math.PI,
        minY: -Math.PI / 2,
        maxY: Math.PI / 2,
        width: 2 * Math.PI,
        height: Math.PI,
        centerX: 0,
        centerY: 0,
      };
    }

    const projection = helper.getD3Projection();
    const path = d3.geoPath(projection);

    const [[minX, minY], [maxX, maxY]] = path.bounds({ type: "Sphere" });

    return {
      minX,
      maxX,
      minY,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
      centerX: (minX + maxX) / 2,
      centerY: (minY + maxY) / 2,
    };
  }

  function disposeObject3D(object: THREE.Object3D) {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();

    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) {
        return;
      }
      geometries.add(child.geometry);
      if (Array.isArray(child.material)) {
        child.material.forEach((material) => materials.add(material));
      } else {
        materials.add(child.material);
      }
    });

    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
  }

  function cleanupSurface(mesh: THREE.Object3D | undefined) {
    if (!scene || !mesh) {
      return;
    }
    scene.remove(mesh);
    disposeObject3D(mesh);
  }

  function makePickMaterial(doubleSided = false) {
    const material = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    });
    material.depthWrite = false;
    material.colorWrite = false;
    return material;
  }

  function appendBoundaryPoint(points: THREE.Vector2[], x: number, y: number) {
    const point = new THREE.Vector2(x, y);
    const previous = points[points.length - 1];
    if (previous && previous.distanceToSquared(point) < 1e-10) {
      return;
    }
    points.push(point);
  }

  function projectBoundaryPoint(
    projection: d3.GeoProjection,
    bounds: ReturnType<typeof getProjectedBounds>,
    points: THREE.Vector2[],
    lon: number,
    lat: number
  ) {
    const projected = projection([lon, lat]);
    if (
      !projected ||
      !Number.isFinite(projected[0]) ||
      !Number.isFinite(projected[1])
    ) {
      return;
    }
    appendBoundaryPoint(
      points,
      projected[0] - bounds.centerX,
      -projected[1] - bounds.centerY
    );
  }

  function createFlatBoundaryPoints(
    bounds: ReturnType<typeof getProjectedBounds>
  ) {
    const helper = projectionHelper.value;
    if (isAzimuthalProjectionType(helper.type)) {
      return [];
    }

    const projection = new ProjectionHelper(helper.type, {
      lat: 0,
      lon: 0,
    }).getD3Projection();
    if (!projection) {
      return [];
    }

    const points: THREE.Vector2[] = [];
    const maxLat =
      helper.type === PROJECTION_TYPES.MERCATOR ? MERCATOR_LAT_LIMIT : 90;

    for (let lon = -180; lon <= 180; lon += FLAT_BOUNDARY_STEP_DEGREES) {
      projectBoundaryPoint(projection, bounds, points, lon, maxLat);
    }
    for (
      let lat = maxLat - FLAT_BOUNDARY_STEP_DEGREES;
      lat >= -maxLat;
      lat -= FLAT_BOUNDARY_STEP_DEGREES
    ) {
      projectBoundaryPoint(projection, bounds, points, 180, lat);
    }
    for (
      let lon = 180 - FLAT_BOUNDARY_STEP_DEGREES;
      lon >= -180;
      lon -= FLAT_BOUNDARY_STEP_DEGREES
    ) {
      projectBoundaryPoint(projection, bounds, points, lon, -maxLat);
    }
    for (
      let lat = -maxLat + FLAT_BOUNDARY_STEP_DEGREES;
      lat <= maxLat;
      lat += FLAT_BOUNDARY_STEP_DEGREES
    ) {
      projectBoundaryPoint(projection, bounds, points, -180, lat);
    }

    return points;
  }

  function createFlatCropGeometry(
    bounds: ReturnType<typeof getProjectedBounds>,
    scaledWidth: number,
    scaledHeight: number
  ) {
    const boundaryPoints = createFlatBoundaryPoints(bounds);
    if (boundaryPoints.length < 3) {
      return undefined;
    }

    const halfWidth = scaledWidth / 2;
    const halfHeight = scaledHeight / 2;
    const outerShape = new THREE.Shape([
      new THREE.Vector2(-halfWidth, -halfHeight),
      new THREE.Vector2(halfWidth, -halfHeight),
      new THREE.Vector2(halfWidth, halfHeight),
      new THREE.Vector2(-halfWidth, halfHeight),
    ]);
    outerShape.holes.push(new THREE.Path(boundaryPoints));
    return new THREE.ShapeGeometry(outerShape);
  }

  function createBackgroundMaterial() {
    return new THREE.MeshBasicMaterial({
      color: 0x000000,
      side: THREE.DoubleSide,
    });
  }

  function createFlatSurfaces() {
    const bounds = getProjectedBounds();
    const width = Math.max(bounds.width, 1);
    const height = Math.max(bounds.height, 1);
    const scaledWidth = width * 1.05;
    const scaledHeight = height * 1.05;
    const backgroundMaterial = createBackgroundMaterial();
    baseSurface = new THREE.Mesh(
      new THREE.PlaneGeometry(scaledWidth, scaledHeight),
      backgroundMaterial
    );
    baseSurface.renderOrder = -10;
    baseSurface.position.set(bounds.centerX, bounds.centerY, -0.05);

    const cropGeometry = createFlatCropGeometry(
      bounds,
      scaledWidth,
      scaledHeight
    );
    if (cropGeometry) {
      const cropMaterial = createBackgroundMaterial();
      // Draw the crop over the map without moving it toward the camera.
      cropMaterial.transparent = true;
      cropMaterial.depthTest = false;
      cropMaterial.depthWrite = false;
      const cropSurface = new THREE.Mesh(cropGeometry, cropMaterial);
      cropSurface.renderOrder = FLAT_CROP_RENDER_ORDER;
      cropSurface.position.z = -baseSurface.position.z;
      baseSurface.add(cropSurface);
    }

    pickSurface = new THREE.Mesh(
      new THREE.PlaneGeometry(scaledWidth, scaledHeight),
      makePickMaterial(true)
    );
    pickSurface.position.set(bounds.centerX, bounds.centerY, 0);
  }

  function createGlobeSurfaces() {
    const backgroundMaterial = new THREE.MeshBasicMaterial({
      color: 0x000000,
    });
    baseSurface = new THREE.Mesh(
      new THREE.SphereGeometry(0.99, 64, 64),
      backgroundMaterial
    );
    baseSurface.renderOrder = -10;
    baseSurface.rotation.x = Math.PI / 2;

    pickSurface = new THREE.Mesh(
      new THREE.SphereGeometry(1.0, 64, 64),
      makePickMaterial()
    );
    pickSurface.rotation.x = Math.PI / 2;
  }

  function updateBaseSurface() {
    if (!scene) {
      return;
    }

    cleanupSurface(baseSurface);
    cleanupSurface(pickSurface);
    baseSurface = undefined;
    pickSurface = undefined;

    if (projectionHelper.value.isFlat) {
      createFlatSurfaces();
    } else {
      createGlobeSurfaces();
    }

    if (baseSurface) {
      scene.add(baseSurface);
    }
    if (pickSurface) {
      scene.add(pickSurface);
    }
  }

  function configureFlatProjectionCamera(
    cam: THREE.PerspectiveCamera,
    controls: OrbitControls
  ) {
    const bounds = getProjectedBounds();

    // Compute the tightest distance that keeps the full projection visible,
    // accounting for the camera aspect ratio.
    const vHalfFov = THREE.MathUtils.degToRad(
      (cam.fov ?? CAMERA_VERTICAL_FOV_DEGREES) / 2
    );
    const hHalfFov = Math.atan(Math.tan(vHalfFov) * cam.aspect);
    const zForHeight = getCameraDistanceForVerticalSpan(bounds.height, cam.fov);
    const zForWidth = bounds.width / 2 / Math.tan(hHalfFov);
    const targetDistance = Math.max(zForHeight, zForWidth);

    cam.up.set(0, 1, 0);
    cam.quaternion.identity();
    cam.rotation.set(0, 0, 0);

    cam.near = 0.005;
    cam.far = 200;
    cam.updateProjectionMatrix();

    cam.position.set(
      bounds.centerX,
      bounds.centerY,
      Math.max(targetDistance * 1.1, 3)
    );
    controls.target.set(bounds.centerX, bounds.centerY, 0);

    controls.enablePan = true;
    controls.enableRotate = false;
    controls.touches.ONE = THREE.TOUCH.ROTATE;
    controls.enableDamping = false;
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.PAN,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.ROTATE,
    };
    controls.minDistance = 0.001;
    controls.maxDistance = 200;
  }

  function configureGlobeProjectionCamera(
    cam: THREE.PerspectiveCamera,
    controls: OrbitControls
  ) {
    // Compute the tightest distance at which the globe (radius 1) still fits
    // fully within the viewport on both axes, with a small 5 % margin.
    const targetDistance = getGlobeFitCameraDistance(cam.aspect, cam.fov);

    cam.near = 0.1;
    cam.far = 1000;
    cam.updateProjectionMatrix();
    controls.enablePan = false;
    // The globe is turned here (see globeCamera.ts): OrbitControls would
    // keep north up and stop at the poles. A pinch is zoomed here as well
    // (see pinchZoom), which leaves OrbitControls no touch to act on.
    controls.enableRotate = false;
    controls.touches.ONE = null;
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    controls.minDistance = GLOBE_MIN_CAMERA_DISTANCE;
    controls.maxDistance = 1000;
    applyProjectionCenterToGlobeCamera(cam, controls, targetDistance);
  }

  function applyProjectionCenterToGlobeCamera(
    cam: THREE.PerspectiveCamera,
    controls: OrbitControls,
    distance: number,
    bearing = 0
  ) {
    globeTarget = undefined;
    setGlobeView(
      cam,
      { ...(projectionCenter.value ?? DEFAULT_PROJECTION_CENTER), bearing },
      Math.max(distance, controls.minDistance)
    );
    controls.target.set(0, 0, 0);
    controls.update();
  }

  function syncProjectionCenterFromCamera(cam: THREE.PerspectiveCamera) {
    const center = getGlobeView(cam);
    const nextCenter = {
      lat: roundProjectionCenter(Math.max(-90, Math.min(90, center.lat))),
      lon: roundProjectionCenter(
        ProjectionHelper.normalizeLongitude(center.lon)
      ),
    };
    const currentCenter = projectionCenter.value ?? DEFAULT_PROJECTION_CENTER;
    if (
      currentCenter.lat === nextCenter.lat &&
      currentCenter.lon === nextCenter.lon
    ) {
      return;
    }

    updatingProjectionCenterFromCamera = true;
    projectionCenter.value = nextCenter;
    queueMicrotask(() => {
      updatingProjectionCenterFromCamera = false;
    });
  }

  function applyUrlCameraState(
    cam: THREE.PerspectiveCamera,
    controls: OrbitControls,
    state: TCameraUrlState
  ) {
    const distance = Math.max(
      altitudeToCameraDistance(state.alt, projectionHelper.value.isFlat),
      controls.minDistance
    );
    if (projectionHelper.value.isFlat) {
      cam.quaternion.identity();
      cam.rotation.set(0, 0, 0);
      const x = state.px / EARTH_RADIUS_METERS;
      const y = state.py / EARTH_RADIUS_METERS;
      cam.position.set(x, y, distance);
      controls.target.set(x, y, 0);
      applyCameraTarget(cam, controls);
      return;
    }

    applyProjectionCenterToGlobeCamera(cam, controls, distance, state.bearing);
  }

  function applyCameraTarget(
    cam: THREE.PerspectiveCamera,
    controls: OrbitControls
  ) {
    const target = controls.target.clone();
    cam.lookAt(target);
    cam.updateProjectionMatrix();
    controls.update();
  }

  function syncCameraStateWithUrl(
    cam: THREE.PerspectiveCamera,
    controls: OrbitControls
  ) {
    const state = cameraState.decodeCameraFromURL();
    if (state) {
      applyUrlCameraState(cam, controls, state);
      return;
    }

    cameraState.encodeCameraToURL(cam, projectionHelper.value.isFlat);
  }

  function configureCameraForProjection() {
    const cam = getCamera();
    const controls = getOrbitControls();
    if (!cam || !controls) {
      return;
    }

    globeTarget = undefined;
    if (projectionHelper.value.isFlat) {
      configureFlatProjectionCamera(cam, controls);
    } else {
      configureGlobeProjectionCamera(cam, controls);
    }

    applyCameraTarget(cam, controls);
    syncCameraStateWithUrl(cam, controls);

    // In display mode, disable all direct interaction after camera is set up
    if (isDisplayMode.value) {
      controls.enabled = false;
    }

    updateCameraForPanel();
    redraw();

    if (store.isRotating) {
      animationLoop();
    }
  }

  // set the camera from external preset (e.g. presenter sync) and apply to controls
  function applyCameraPreset(data: TCameraState) {
    initialRegionalFitPending = false;
    const cam = getCamera();
    const controls = getOrbitControls();
    if (!cam || !controls) {
      return;
    }

    cameraState.applyCameraState(cam, data);
    if (projectionHelper.value.isFlat) {
      controls.target.set(cam.position.x, cam.position.y, 0);
    } else {
      controls.target.set(0, 0, 0);
      globeTarget = undefined;
      setGlobeView(cam, { bearing: 0 });
      syncProjectionCenterFromCamera(cam);
    }
    controls.update();
    cameraState.encodeCameraToURL(cam, projectionHelper.value.isFlat);
    redraw();
  }

  function fitCameraToDataset(objects: { geometry: THREE.BufferGeometry }[]) {
    if (
      !initialRegionalFitPending ||
      !camera ||
      !orbitControls ||
      !objects.length
    ) {
      return;
    }
    initialRegionalFitPending = false;
    if (projectionHelper.value.isFlat) {
      return;
    }
    const rect = box.value?.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      camera.aspect = rect.width / rect.height;
    }
    const position = getRegionalCameraPosition(
      objects.map((object) => object.geometry),
      camera
    );
    if (!position) {
      return;
    }
    camera.position
      .copy(position)
      .setLength(Math.max(position.length(), orbitControls.minDistance));
    setGlobeView(camera, { bearing: 0 });
    orbitControls.target.set(0, 0, 0);
    applyCameraTarget(camera, orbitControls);
    syncProjectionCenterFromCamera(camera);
    cameraState.encodeCameraToURL(camera, false);
    redraw();
  }

  function initEssentials() {
    scene = new THREE.Scene();
    const center = new THREE.Vector3();
    camera = new THREE.PerspectiveCamera(
      CAMERA_VERTICAL_FOV_DEGREES,
      window.innerWidth / window.innerHeight,
      0.1,
      1000
    );
    renderer = new THREE.WebGLRenderer({
      canvas: canvas.value,
      powerPreference: "high-performance",
      // a pyramid's backdrop is masked by its level (see levelMaterial)
      stencil: true,
    });

    camera.up = new THREE.Vector3(0, 0, 1);
    camera.position.x = 30;
    camera.lookAt(center);

    orbitControls = new OrbitControls(camera, renderer.domElement);
    useSurfaceZoom(
      orbitControls,
      () => projectionHelper.value.isFlat,
      northLocked
    );
    orbitControls.minDistance = GLOBE_MIN_CAMERA_DISTANCE;
    orbitControls.enablePan = false;
    // two fingers zoom about the point between them (see pinchZoom)
    orbitControls.touches.TWO = null;

    updateBaseSurface();
    configureCameraForProjection();
  }

  function updateCameraForPanel() {
    const camera = getCamera();
    if (!camera || !box.value) {
      return;
    }

    const isMobile = window.innerWidth < MOBILE_BREAKPOINT;
    const panelWidth =
      !isMobile && controlPanelVisible.value ? CONTROL_PANEL_WIDTH : 0;
    const { width: boxWidth } = box.value.getBoundingClientRect();

    targetOffset = panelWidth > 0 ? panelWidth / boxWidth / 2 : 0;
    currentOffset = init ? targetOffset : currentOffset;
    init = false;

    animateCamera();
  }

  function animateCamera() {
    const camera = getCamera();
    if (!camera || !box.value) {
      return;
    }

    currentOffset = THREE.MathUtils.lerp(currentOffset, targetOffset, 0.1);

    if (Math.abs(targetOffset - currentOffset) < 0.001) {
      currentOffset = targetOffset;
    }

    const aspect = camera.aspect;
    const fov = THREE.MathUtils.degToRad(camera.fov);
    const near = camera.near;
    const far = camera.far;

    const top = near * Math.tan(fov / 2);
    const bottom = -top;
    const right = top * aspect;
    const left = -right;

    camera.projectionMatrix.makePerspective(
      left,
      right,
      top,
      bottom,
      near,
      far
    );

    redraw();

    if (currentOffset !== targetOffset) {
      requestAnimationFrame(animateCamera);
    }
  }

  function onCanvasResize() {
    if (!box.value) {
      return;
    }
    const { width: boxWidth, height: boxHeight } =
      box.value.getBoundingClientRect();

    if (boxWidth !== width.value || boxHeight !== height.value) {
      const aspect = boxWidth / boxHeight;
      getCamera()!.aspect = aspect;
      getCamera()!.updateProjectionMatrix();

      const myRenderer = getRenderer() as THREE.WebGLRenderer;
      if (myRenderer) {
        myRenderer.setSize(boxWidth, boxHeight);
      }

      width.value = boxWidth;
      height.value = boxHeight;

      updateCameraForPanel();
      redraw();
    }
  }

  function startProjectionDrag(clientX: number, clientY: number) {
    if (!projectionHelper.value.isFlat || isDisplayMode.value) {
      return false;
    }
    projectionDragActive = true;
    dragStartX = clientX;
    dragStartY = clientY;
    const center = projectionCenter.value ?? { lat: 0, lon: 0 };
    dragStartCenterLon = center.lon;
    dragStartCenterLat = center.lat;
    return true;
  }

  function updateProjectionDrag(clientX: number, clientY: number) {
    if (!projectionDragActive || !projectionHelper.value.isFlat) {
      return;
    }

    const deltaX = clientX - dragStartX;
    const deltaY = clientY - dragStartY;

    const canvasWidth = width.value ?? 800;
    const canvasHeight = height.value ?? 600;

    const lonSensitivity = 180 / canvasWidth;
    const latSensitivity = 90 / canvasHeight;

    let newLon = dragStartCenterLon + deltaX * lonSensitivity;
    let newLat = dragStartCenterLat - deltaY * latSensitivity;

    newLat = Math.round(Math.max(-90, Math.min(90, newLat)) * 100) / 100;
    newLon =
      Math.round(ProjectionHelper.normalizeLongitude(newLon) * 100) / 100;

    projectionCenter.value = { lat: newLat, lon: newLon };
  }

  function handleRightMouseDown(event: MouseEvent) {
    if (event.button !== 2) {
      return;
    }
    if (startProjectionDrag(event.clientX, event.clientY)) {
      event.preventDefault();
    }
  }

  function handleRightMouseMove(event: MouseEvent) {
    if (projectionDragActive) {
      event.preventDefault();
      updateProjectionDrag(event.clientX, event.clientY);
    }
  }

  function toggleRotate() {
    store.toggleRotating();
    animationLoop();
  }

  function syncProjectionCenterAfterCameraChange(
    cam: THREE.PerspectiveCamera | undefined,
    controlsUpdated: boolean,
    userInteractionActive: boolean
  ) {
    if (
      cam &&
      !projectionHelper.value.isFlat &&
      (controlsUpdated || userInteractionActive || store.isRotating)
    ) {
      syncProjectionCenterFromCamera(cam);
    }
  }

  /** Runs the animation callbacks; returns the seconds since the last frame. */
  function runAnimationCallbacks(timestamp: number) {
    const deltaSeconds = Math.min(
      Math.max((timestamp - (lastAnimationTime ?? timestamp)) / 1000, 0),
      0.1
    );
    lastAnimationTime = timestamp;
    for (const callback of animationCallbacks) {
      callback(deltaSeconds);
    }
    return deltaSeconds;
  }

  function updateAutoRotation() {
    if (!store.isRotating) {
      return;
    }
    if (!projectionHelper.value.isFlat) {
      // Paused while the globe is dragged, pinched or dollied.
      if (
        camera &&
        orbitControls &&
        canvasPointers.size === 0 &&
        !isOrbitControlsBusy(orbitControls)
      ) {
        turnGlobeBy(camera, AUTO_ROTATION, northLocked());
        // the end of a drag the camera still follows goes round with it
        if (globeTarget) {
          turnGlobeBy(globeTarget, AUTO_ROTATION, northLocked());
        }
      }
      return;
    }
    const center = projectionCenter.value ?? DEFAULT_PROJECTION_CENTER;
    const newLon = ProjectionHelper.normalizeLongitude(center.lon - 0.3);
    projectionCenter.value = { lat: center.lat, lon: newLon };
  }

  function syncMotionState(
    controlsUpdated: boolean,
    userInteractionActive: boolean
  ) {
    setMotionState(
      userInteractionActive || store.isRotating || controlsUpdated
    );
  }

  /** One frame of the camera following a drag (see globeTarget). */
  function followGlobeTarget(deltaSeconds: number) {
    if (
      camera &&
      globeTarget &&
      !projectionHelper.value.isFlat &&
      followGlobe(camera, globeTarget, deltaSeconds, northLocked())
    ) {
      globeTarget = undefined;
      // the last step can be too small to count as a move
      syncProjectionCenterFromCamera(camera);
    }
  }

  function animationLoop(timestamp = performance.now()) {
    cancelAnimationFrame(frameId.value);
    const deltaSeconds = runAnimationCallbacks(timestamp);

    updateAutoRotation();
    followGlobeTarget(deltaSeconds);

    const controlsUpdated = render();
    const userInteractionActive = mouseDown || wheelActive;
    syncMotionState(controlsUpdated, userInteractionActive);
    if (lastPointerPosition) {
      refreshHover();
    }
    const cam = getCamera();
    syncProjectionCenterAfterCameraChange(
      cam,
      controlsUpdated,
      userInteractionActive
    );
    if (!userInteractionActive && !store.isRotating) {
      if (controlsUpdated) {
        // Controls are still moving (damping draining) – reset idle counter.
        idleFrameCount = 0;
      } else {
        idleFrameCount++;
      }
      if (cam && isPresenterActive.value && !store.isRotating) {
        cameraState.encodeCameraToURL(cam, projectionHelper.value.isFlat);
      }
      if (idleFrameCount >= IDLE_FRAMES_BEFORE_STOP) {
        // Save the settled camera even when layer animations keep running.
        setMotionState(false);
        if (cam && idleFrameCount === IDLE_FRAMES_BEFORE_STOP) {
          cameraState.debouncedEncodeCameraToURL(
            cam,
            projectionHelper.value.isFlat
          );
        }
        if (animationCallbacks.size === 0) {
          idleFrameCount = 0;
          return;
        }
      }
    } else {
      idleFrameCount = 0;
      if (isPresenterActive.value && cam && userInteractionActive) {
        cameraState.encodeCameraToURL(cam, projectionHelper.value.isFlat);
      }
    }
    frameId.value = requestAnimationFrame(animationLoop);
  }

  function onInteractionStart() {
    globeTarget = undefined;
    initialRegionalFitPending = false;
    mouseDown = true;
    idleFrameCount = 0;
    setMotionState(true);
    animationLoop();
  }

  function onInteractionEnd() {
    mouseDown = false;
    animationLoop();
  }

  function onWheelInteraction() {
    globeTarget = undefined;
    initialRegionalFitPending = false;
    wheelActive = true;
    idleFrameCount = 0;
    setMotionState(true);
    debouncedEndWheelInteraction();
    animationLoop();
  }

  function updateHoverPosition(clientX: number, clientY: number) {
    lastPointerPosition = { clientX, clientY };
    refreshDistanceScale();
    refreshHover();
  }

  function onTouchPickStart(event: TouchEvent) {
    const touch = event.touches[0];
    touchPickStart =
      event.touches.length === 1 && touch
        ? { clientX: touch.clientX, clientY: touch.clientY }
        : null;
    touchPickMoved = false;
  }

  function onTouchPickMove(event: TouchEvent) {
    const touch = event.touches[0];
    if (!touchPickStart || !touch) {
      return;
    }
    const deltaX = touch.clientX - touchPickStart.clientX;
    const deltaY = touch.clientY - touchPickStart.clientY;
    if (
      deltaX * deltaX + deltaY * deltaY >
      TOUCH_PICK_TAP_MAX_DISTANCE_PX * TOUCH_PICK_TAP_MAX_DISTANCE_PX
    ) {
      touchPickMoved = true;
    }
  }

  function onTouchPickEnd(event: TouchEvent) {
    const touch = event.changedTouches[0];
    if (!touchPickStart || touchPickMoved || !touch) {
      touchPickStart = null;
      return;
    }
    updateHoverPosition(touch.clientX, touch.clientY);
    touchPickStart = null;
  }

  function setupHoverListeners() {
    useEventListener(
      canvas.value,
      "mousemove",
      (event: MouseEvent) => {
        updateHoverPosition(event.clientX, event.clientY);
      },
      { passive: true }
    );

    useEventListener(canvas.value, "touchstart", onTouchPickStart, {
      passive: true,
    });
    useEventListener(canvas.value, "touchmove", onTouchPickMove, {
      passive: true,
    });
    useEventListener(canvas.value, "touchend", onTouchPickEnd, {
      passive: true,
    });
    useEventListener(canvas.value, "touchcancel", () => {
      touchPickStart = null;
    });

    useEventListener(
      canvas.value,
      "mouseleave",
      () => {
        lastPointerPosition = null;
        hoveredGeoPoint.value = null;
        store.distanceScale = null;
      },
      { passive: true }
    );
  }

  function canvasCursor(event: PointerEvent) {
    const rect = canvas.value!.getBoundingClientRect();
    return new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
  }

  // The pointers pressed on the canvas and where each last was.
  const canvasPointers = new Map<number, THREE.Vector2>();
  // A pinch: where the middle between its two fingers last was and the
  // surface point it holds there, if that is on the surface; how far apart
  // the fingers were and how far off the camera when it began.
  let pinch:
    | {
        cursor: THREE.Vector2;
        anchor: THREE.Vector3 | null;
        spacing: number;
        distance: number;
      }
    | undefined = undefined;
  // Fingers closer together than this, in half heights of the canvas, count
  // as this far apart: the spacing of two that touch is mostly noise.
  const PINCH_MIN_SPACING = 0.05;

  /** The middle between the two fingers of a pinch and how far apart they are. */
  function pinchFingers() {
    const [a, b] = [...canvasPointers.values()];
    return {
      cursor: a.clone().add(b).multiplyScalar(0.5),
      spacing: Math.max(
        PINCH_MIN_SPACING,
        Math.hypot((a.x - b.x) * camera!.aspect, a.y - b.y)
      ),
    };
  }

  /**
   * Take hold with the pointers that are down: of the globe with one, of the
   * point between them with two, a pinch, on the globe or a flat map. More
   * than two hold nothing.
   */
  function takeHold() {
    const [[pointerId, cursor] = []] = canvasPointers;
    const isFlat = projectionHelper.value.isFlat;
    globeDrag =
      camera &&
      !isFlat &&
      pointerId !== undefined &&
      cursor &&
      canvasPointers.size === 1
        ? {
            pointerId,
            cursor,
            grabbed: globePointAt(camera, cursor),
          }
        : undefined;
    pinch = undefined;
    if (camera && orbitControls && canvasPointers.size === 2) {
      const fingers = pinchFingers();
      pinch = {
        ...fingers,
        anchor: surfacePointAt(orbitControls, fingers.cursor, isFlat),
        distance: camera.position.distanceTo(orbitControls.target),
      };
    }
  }

  /** One move of a finger of a pinch (see pinchZoom). */
  function movePinch(held: NonNullable<typeof pinch>) {
    const { cursor, spacing } = pinchFingers();
    held.anchor = pinchZoom(
      orbitControls!,
      held.anchor,
      held.cursor,
      cursor,
      held.distance,
      held.spacing / spacing,
      projectionHelper.value.isFlat,
      northLocked()
    );
    held.cursor = cursor;
    drawPointerMove();
  }

  /**
   * A pointer moved the camera: the loop draws that, also where no press
   * started it or it has come to rest under a finger held still.
   */
  function drawPointerMove() {
    idleFrameCount = 0;
    if (!isInMotion) {
      animationLoop();
    }
  }

  function onGlobePointerDown(event: PointerEvent) {
    if (event.button !== 0 || isDisplayMode.value) {
      return;
    }
    // A second finger makes it a pinch, which lets go of the globe.
    globeTarget = undefined;
    if (event.isPrimary) {
      // the first pointer of a gesture: one whose release never arrived
      // would otherwise count as a finger still down for good
      canvasPointers.clear();
    }
    canvasPointers.set(event.pointerId, canvasCursor(event));
    takeHold();
  }

  function onGlobePointerMove(event: PointerEvent) {
    if (!canvasPointers.has(event.pointerId)) {
      return;
    }
    if (event.pointerType !== "touch" && (event.buttons & 1) === 0) {
      // the button is down no more: its release never arrived
      onGlobePointerUp(event);
      return;
    }
    const cursor = canvasCursor(event);
    canvasPointers.set(event.pointerId, cursor);
    if (pinch) {
      movePinch(pinch);
      return;
    }
    if (!camera || globeDrag?.pointerId !== event.pointerId) {
      return;
    }
    // the drag moves where the camera is going, which is drawn following it
    const target = (globeTarget ??= camera.clone());
    // A view locked north up has no twist: shift then drags as without it.
    if (event.shiftKey && event.pointerType !== "touch" && !northLocked()) {
      // Twist the view about the point below the camera, in the centre of
      // the canvas, by the angle the pointer moves around it: what is under
      // the pointer goes round with it.
      const { aspect } = target;
      const around = (at: THREE.Vector2) => Math.atan2(at.y, at.x * aspect);
      // Next to the centre the angle swings by half a turn within a pixel:
      // no twist within a twentieth of the canvas height of it.
      const steady = (at: THREE.Vector2) =>
        Math.hypot(at.x * aspect, at.y) > 0.1;
      const moved =
        steady(cursor) && steady(globeDrag.cursor)
          ? around(cursor) - around(globeDrag.cursor)
          : 0;
      turnGlobeBy(
        target,
        target.position
          .clone()
          .normalize()
          // the shorter way round, as the angle wraps at half a turn
          .multiplyScalar(-Math.atan2(Math.sin(moved), Math.cos(moved)))
      );
      // Nothing is held: letting go of shift grabs the globe anew.
      globeDrag.grabbed = null;
    } else {
      globeDrag.grabbed = dragGlobe(
        target,
        globeDrag.grabbed,
        globeDrag.cursor,
        cursor,
        northLocked()
      );
    }
    globeDrag.cursor = cursor;
    drawPointerMove();
  }

  function onGlobePointerUp(event: PointerEvent) {
    if (!canvasPointers.delete(event.pointerId)) {
      return;
    }
    // The finger left of a pinch takes hold of the globe again; the two left
    // of three pinch anew.
    takeHold();
  }

  function setupInteractionListeners() {
    setupHoverListeners();

    // OrbitControls captures the pointer it is pressed with, so the moves
    // and the release of a drag arrive here from outside the canvas too.
    useEventListener(canvas.value, "pointerdown", onGlobePointerDown, {
      passive: true,
    });
    useEventListener(canvas.value, "pointermove", onGlobePointerMove, {
      passive: true,
    });
    useEventListener(canvas.value, "pointerup", onGlobePointerUp, {
      passive: true,
    });
    useEventListener(canvas.value, "pointercancel", onGlobePointerUp, {
      passive: true,
    });

    useEventListener(canvas.value, "wheel", onWheelInteraction, {
      passive: true,
    });

    useEventListener(canvas.value, "mouseup", onInteractionEnd, {
      passive: true,
    });
    useEventListener(canvas.value, "mousedown", onInteractionStart, {
      passive: true,
    });
    useEventListener(canvas.value, "touchstart", onInteractionStart, {
      passive: true,
    });
    // lifting one finger of several ends nothing
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length === 0) {
        onInteractionEnd();
      }
    };
    useEventListener(canvas.value, "touchend", onTouchEnd, { passive: true });
    useEventListener(canvas.value, "touchcancel", onTouchEnd, {
      passive: true,
    });
  }

  // Setup right-click drag listeners for projection center adjustment
  function setupRightClickListeners() {
    useEventListener(
      canvas.value,
      "mousedown",
      (e: MouseEvent) => {
        if (e.button === 2) {
          handleRightMouseDown(e);
        }
      },
      { passive: false }
    );

    useEventListener(
      canvas.value,
      "mousemove",
      (e: MouseEvent) => {
        if (projectionDragActive) {
          handleRightMouseMove(e);
        }
      },
      { passive: false }
    );

    useEventListener(
      canvas.value,
      "mouseup",
      (e: MouseEvent) => {
        if (e.button === 2) {
          projectionDragActive = false;
        }
      },
      { passive: false }
    );
  }

  // Setup touch drag listeners for projection center adjustment
  function setupTouchProjectionListeners() {
    useEventListener(
      canvas.value,
      "touchstart",
      (e: TouchEvent) => {
        const shouldPrevent =
          e.touches.length === 1 &&
          startProjectionDrag(e.touches[0].clientX, e.touches[0].clientY);
        if (shouldPrevent) {
          e.preventDefault();
        }
      },
      { passive: false }
    );

    useEventListener(
      canvas.value,
      "touchmove",
      (e: TouchEvent) => {
        if (e.touches.length === 1 && projectionDragActive) {
          e.preventDefault();
          updateProjectionDrag(e.touches[0].clientX, e.touches[0].clientY);
        }
      },
      { passive: false }
    );

    useEventListener(
      canvas.value,
      "touchend",
      () => {
        projectionDragActive = false;
      },
      { passive: false }
    );
  }

  const projectionArrowKeys = [
    "ArrowRight",
    "ArrowLeft",
    "ArrowUp",
    "ArrowDown",
  ];

  // Setup keyboard navigation listeners
  function setupKeyboardListeners() {
    if (isDisplayMode.value) {
      // Disable keyboard navigation in display/presenter mode to avoid
      // interfering with presenter controls
      return;
    }
    useEventListener(box.value, "keydown", (e: KeyboardEvent) => {
      const navigationKeys = [...projectionArrowKeys, "+", "-"];

      if (navigationKeys.includes(e.key)) {
        onInteractionStart();
        handleKeyDown(
          e,
          getOrbitControls()!,
          projectionHelper.value.isFlat,
          northLocked()
        );
        onInteractionEnd();
      }
    });
  }

  onMounted(() => {
    mouseDown = false;

    setupInteractionListeners();
    setupRightClickListeners();
    setupTouchProjectionListeners();
    setupKeyboardListeners();

    initEssentials();
    void onReady?.();
  });

  useResizeObserver(box, onCanvasResize);

  onBeforeUnmount(() => {
    store.distanceScale = null;
    if (frameId.value) {
      cancelAnimationFrame(frameId.value);
      frameId.value = 0;
    }
    animationCallbacks.clear();
    orbitControls?.dispose();
    orbitControls = undefined;
    cleanupSurface(baseSurface);
    cleanupSurface(pickSurface);
    baseSurface = undefined;
    pickSurface = undefined;
    scene?.clear();
    camera?.clear();
    renderer?.dispose();
    scene = undefined;
    renderer = undefined;
    camera = undefined;
  });

  watch(
    () => controlPanelVisible.value,
    () => {
      updateCameraForPanel();
      refreshHover();
    }
  );

  // Sync rotation when store.isRotating is changed externally (e.g. presenter mode)
  watch(
    () => store.isRotating,
    () => {
      globeTarget = undefined;
      animationLoop();
    }
  );

  watch(
    () => store.bearingRequest,
    (request) => {
      const cam = getCamera();
      // A presenter display follows its controller.
      if (
        !cam ||
        !request ||
        projectionHelper.value.isFlat ||
        isDisplayMode.value
      ) {
        return;
      }
      // The camera turns there as it follows a drag, from where it is
      // heading. Timed from now: the first frame of a resting loop would
      // cover the whole frame cap.
      const target = (globeTarget ?? cam).clone();
      if (request.bearing === 0) {
        turnGlobeNorthUp(target);
      } else {
        setGlobeView(target, { bearing: request.bearing });
      }
      globeTarget = target;
      lastAnimationTime = undefined;
      idleFrameCount = 0;
      animationLoop();
    }
  );

  watch(
    () => projectionCenter.value,
    () => {
      initialRegionalFitPending = false;
      if (projectionHelper.value.isFlat || updatingProjectionCenterFromCamera) {
        return;
      }
      const cam = getCamera();
      const controls = getOrbitControls();
      if (!cam || !controls) {
        return;
      }
      // A new centre opens north up. A presenter display's follows its
      // controller's, whose bearing arrives apart from the centre.
      applyProjectionCenterToGlobeCamera(
        cam,
        controls,
        cam.position.length(),
        isDisplayMode.value ? cameraState.decodeCameraFromURL()?.bearing : 0
      );
      cameraState.encodeCameraToURL(cam, projectionHelper.value.isFlat);
      redraw();
    },
    { deep: true }
  );

  watch(
    () => [
      urlParameterStore.paramCameraPx,
      urlParameterStore.paramCameraPy,
      urlParameterStore.paramCameraAlt,
      urlParameterStore.paramCameraBearing,
    ],
    () => {
      // This watcher is only relevant in presenter display mode where camera state is synced via URL.
      // The controller display writes the URL on every camera change, and the
      // display reacts to URL changes by applying the camera state.
      if (!isDisplayMode.value) {
        return;
      }
      const cam = getCamera();
      const controls = getOrbitControls();
      if (!cam || !controls) {
        return;
      }
      const state = cameraState.decodeCameraFromURL();
      if (!state) {
        return;
      }
      applyUrlCameraState(cam, controls, state);
      redraw();
    }
  );

  watch(
    [() => projectionHelper.value.type, () => projectionCenter.value],
    () => {
      refreshDistanceScale();
      refreshHover();
    },
    { deep: true }
  );

  watch(
    () => store.hoverEnabled,
    (enabled) => {
      if (!enabled) {
        hoveredGeoPoint.value = null;
        return;
      }
      refreshHover();
    }
  );

  const { makeSnapshot } = useGridSnapshot({
    canvas,
    getRenderer,
    getScene,
    getCamera,
    getBaseSurface,
    render,
  });

  return {
    canvas,
    box,
    getScene,
    getCamera,
    getRenderer,
    redraw,
    toggleRotate,
    makeSnapshot,
    applyCameraPreset,
    fitCameraToDataset,
    registerUpdateLOD,
    registerAnimationCallback,
    updateBaseSurface,
    configureCameraForProjection,
    hoveredGeoPoint,
  };
}
