import { useEventListener } from "@vueuse/core";
import * as THREE from "three";
import { afterEach, expect, it, vi } from "vitest";
import { computed, effectScope, ref } from "vue";

import type { TProjectionType } from "@/lib/projection/projectionUtils.ts";
import { EARTH_RADIUS_METERS } from "@/utils/earth.ts";

const { mounted, unmounted, isDisplayMode } = vi.hoisted(() => ({
  mounted: [] as (() => void)[],
  unmounted: [] as (() => void)[],
  isDisplayMode: { value: false },
}));

vi.mock("@/store/usePresenterSync.ts", () => ({
  isDisplayMode,
  isPresenterActive: { value: false },
}));

vi.mock("vue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("vue")>()),
  onMounted: (callback: () => void) => mounted.push(callback),
  onBeforeUnmount: (callback: () => void) => unmounted.push(callback),
}));

vi.mock("@vueuse/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vueuse/core")>()),
  useEventListener: vi.fn(),
  useResizeObserver: vi.fn(),
}));

vi.mock("three", async (importOriginal) => ({
  ...(await importOriginal<typeof import("three")>()),
  WebGLRenderer: class {
    constructor(readonly parameters: object) {}
    domElement = Object.assign(new EventTarget(), {
      ownerDocument: new EventTarget(),
      style: { touchAction: "" },
      clientHeight: 600,
      setPointerCapture() {},
      releasePointerCapture() {},
      getRootNode() {
        return this.ownerDocument;
      },
    });
    render() {}
    dispose() {}
  },
}));

vi.mock("@/ui/grids/composables/useGridSnapshot.ts", () => ({
  useGridSnapshot: () => ({ makeSnapshot: vi.fn() }),
}));

vi.stubGlobal("localStorage", { getItem: () => null });

const { createPinia, setActivePinia } = await import("pinia");
const { useUrlParameterStore } = await import("@/store/paramStore.ts");
const { useGlobeControlStore } = await import("@/store/store.ts");
const { ProjectionHelper, PROJECTION_TYPES } =
  await import("@/lib/projection/projectionUtils.ts");
const { useGridCameraState } =
  await import("@/ui/grids/composables/useGridCameraState.ts");
const { useGridScene } = await import("@/ui/grids/composables/useGridScene.ts");
const { getGlobeView, globePointAt, roundBearing, setGlobeView } =
  await import("@/lib/camera/globeCamera.ts");

type TSceneSetupOptions = {
  alt?: string;
  bearing?: string;
  northLocked?: boolean;
  center?: { lat: number; lon: number };
  lat?: string;
  lon?: string;
  flat?: boolean;
  projection?: TProjectionType;
};

function setupRegionalScene(saved: TSceneSetupOptions = {}) {
  vi.useFakeTimers();
  vi.stubGlobal("window", { innerWidth: 800, innerHeight: 600 });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 16)
  );
  vi.stubGlobal("cancelAnimationFrame", clearTimeout);
  setActivePinia(createPinia());
  const params = useUrlParameterStore();
  params.paramCameraAlt = saved.alt;
  params.paramCameraBearing = saved.bearing;
  useGlobeControlStore().northLocked = saved.northLocked ?? false;
  params.paramLat = saved.lat;
  params.paramLon = saved.lon;
  const scope = effectScope();
  const center = ref(saved.center ?? { lat: 0, lon: 0 });
  const projection = ref(
    saved.projection ??
      (saved.flat
        ? PROJECTION_TYPES.EQUIRECTANGULAR
        : PROJECTION_TYPES.NEARSIDE_PERSPECTIVE)
  );
  const grid = scope.run(() =>
    useGridScene({
      projectionHelper: computed(
        () => new ProjectionHelper(projection.value, center.value)
      ),
      projectionCenter: center,
      controlPanelVisible: ref(false),
      cameraState: useGridCameraState(),
    })
  )!;
  mounted.forEach((callback) => callback());
  grid.box.value = {
    getBoundingClientRect: () => ({ width: 400, height: 800 }),
  } as HTMLDivElement;
  const geometry = new THREE.BufferGeometry().setAttribute(
    "latLon",
    new THREE.Float32BufferAttribute([49, 9, 49, 11, 51, 9, 51, 11], 2)
  );
  return {
    grid,
    center,
    projection,
    params,
    scope,
    mesh: new THREE.Mesh(geometry),
    camera: grid.getCamera()!,
  };
}

it("fits a fresh dataset after its default camera was saved during loading", async () => {
  const { grid, center, params, scope, mesh, camera } = setupRegionalScene();
  const initialDistance = camera.position.length();
  const defaultAltitude = params.paramCameraAlt;
  expect(defaultAltitude).toBeDefined();
  await vi.advanceTimersByTimeAsync(2000);
  // Coordinate-only bounds can arrive before any render mesh or texture exists.
  grid.fitCameraToDataset([{ geometry: mesh.geometry }]);
  expect(params.paramCameraAlt).not.toBe(defaultAltitude);
  expect(camera.position.length()).toBeLessThan(initialDistance);
  expect(camera.aspect).toBe(0.5);
  expect(center.value.lat).toBeCloseTo(50, 1);
  expect(center.value.lon).toBeCloseTo(10, 1);
  expect(Number(params.paramCameraAlt)).toBeCloseTo(
    (camera.position.length() - 1) * EARTH_RADIUS_METERS,
    0
  );
  camera.position.setLength(5);
  grid.fitCameraToDataset([mesh]);
  expect(camera.position.length()).toBeCloseTo(5);
  scope.stop();
});

it("asks the renderer for the stencil buffer that masks a pyramid's backdrop", () => {
  const { grid, scope } = setupRegionalScene();
  expect(grid.getRenderer()).toMatchObject({ parameters: { stencil: true } });
  scope.stop();
});

it.each([{ alt: "1000000" }, { lat: "0" }, { lon: "0" }, { flat: true }])(
  "preserves saved views and flat projections (%j)",
  (saved) => {
    const { grid, scope, mesh, camera } = setupRegionalScene(saved);
    const position = camera.position.clone();
    grid.fitCameraToDataset([mesh]);
    expect(camera.position).toEqual(position);
    scope.stop();
  }
);

it("does not replace a camera the user zoomed while data was loading", () => {
  vi.mocked(useEventListener).mockClear();
  const { grid, scope, mesh, camera } = setupRegionalScene();
  const wheelListener = vi
    .mocked(useEventListener)
    .mock.calls.find((args) => args[1] === "wheel")![2] as () => void;
  wheelListener();
  const position = camera.position.clone();
  grid.fitCameraToDataset([mesh]);
  expect(camera.position).toEqual(position);
  scope.stop();
});

it("updates the distance scale with the picker disabled and clears it on mouse leave", () => {
  vi.mocked(useEventListener).mockClear();
  const { grid, scope, camera } = setupRegionalScene({ flat: true });
  const store = useGlobeControlStore();
  grid.canvas.value = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
  } as HTMLCanvasElement;
  grid.applyCameraPreset({ position: [0, 0, 5], quaternion: [0, 0, 0, 1] });
  camera.updateMatrixWorld();
  const move = vi
    .mocked(useEventListener)
    .mock.calls.find((args) => args[1] === "mousemove")![2] as (
    event: MouseEvent
  ) => void;
  const leave = vi
    .mocked(useEventListener)
    .mock.calls.find((args) => args[1] === "mouseleave")![2] as () => void;
  move({ clientX: 400, clientY: 300 } as MouseEvent);
  expect(store.hoverEnabled).toBe(false);
  expect(grid.hoveredGeoPoint.value).toBeNull();
  const initial = store.distanceScale!;
  expect(initial).not.toBeNull();
  camera.position.z /= 2;
  camera.updateMatrixWorld();
  grid.redraw();
  const zoomed = store.distanceScale!;
  expect(zoomed.distanceMeters / zoomed.widthPx).toBeCloseTo(
    initial.distanceMeters / initial.widthPx / 2
  );
  leave();
  expect(store.distanceScale).toBeNull();
  scope.stop();
});

it.each(Object.values(PROJECTION_TYPES))(
  "publishes the ground scale below the camera on a %s view",
  async (projection) => {
    const { grid, scope, camera } = setupRegionalScene({ projection });
    const store = useGlobeControlStore();
    grid.canvas.value = {
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        width: 800,
        height: 600,
      }),
    } as HTMLCanvasElement;
    camera.updateMatrixWorld();
    // the scale is published at most every 200 ms
    await vi.advanceTimersByTimeAsync(250);
    grid.redraw();
    const initial = store.metersPerPixel!;
    expect(initial).toBeGreaterThan(0);
    // halve the height above the surface: a pixel covers half the ground
    const flat = projection !== PROJECTION_TYPES.NEARSIDE_PERSPECTIVE;
    if (flat) {
      camera.position.z /= 2;
    } else {
      camera.position.setLength(1 + (camera.position.length() - 1) / 2);
    }
    camera.updateMatrixWorld();
    await vi.advanceTimersByTimeAsync(250);
    grid.redraw();
    expect(store.metersPerPixel! / initial).toBeCloseTo(0.5, 1);
    scope.stop();
  }
);

it.each(
  Object.values(PROJECTION_TYPES).filter(
    (type) => type !== PROJECTION_TYPES.NEARSIDE_PERSPECTIVE
  )
)(
  "supports close zoom on a panned %s map without clipping the surface or crop",
  (projection) => {
    const { grid, scope, camera, params } = setupRegionalScene({ projection });
    grid.applyCameraPreset({
      position: [2, 1, 0.0001],
      quaternion: [0, 0, 0, 1],
    });
    expect(camera.position.z).toBeCloseTo(0.001, 6);
    expect(camera.near).toBeCloseTo(0.0005, 6);
    expect(Number(params.paramCameraAlt)).toBe(
      Math.round(0.001 * EARTH_RADIUS_METERS)
    );
    camera.updateMatrixWorld();
    const crop = grid
      .getScene()!
      .children.find((object) => object.renderOrder === -10)!.children[0];
    const cropZ = crop ? crop.getWorldPosition(new THREE.Vector3()).z : 0;
    expect(cropZ).toBe(0);
    for (const z of [0, cropZ]) {
      const depth = new THREE.Vector3(2, 1, z).project(camera).z;
      expect(depth).toBeGreaterThan(-1);
      expect(depth).toBeLessThan(1);
    }
    scope.stop();
  }
);

const CANVAS = { left: 0, top: 0, width: 800, height: 600 };
const LEFT_HELD = { pointerId: 1, buttons: 1 };

/** Frames enough for the camera to get where a drag has it (see followGlobe). */
const settle = () => vi.advanceTimersByTimeAsync(2000);

/** A globe scene with a canvas, and the listeners it put on that canvas. */
function setupGlobeDrag(saved?: TSceneSetupOptions) {
  vi.mocked(useEventListener).mockClear();
  const setup = setupRegionalScene(saved);
  setup.grid.canvas.value = {
    getBoundingClientRect: () => CANVAS,
  } as HTMLCanvasElement;
  const fire = (type: string, event: object = {}) =>
    (
      vi
        .mocked(useEventListener)
        .mock.calls.find((args) => args[1] === type)!
        .at(2) as (event: object) => void
    )(event);
  let timeStamp = 0;
  let pointer = { clientX: 0, clientY: 0 };
  const cursor = () =>
    new THREE.Vector2(
      (pointer.clientX / CANVAS.width) * 2 - 1,
      1 - (pointer.clientY / CANVAS.height) * 2
    );
  const press = (clientX: number, clientY: number) => {
    pointer = { clientX, clientY };
    fire("pointerdown", { pointerId: 1, button: 0, timeStamp, ...pointer });
    fire("mousedown");
  };
  /** A frame, then the pointer `dx`, `dy` further on. */
  const move = async (dx: number, dy: number, shiftKey = false) => {
    await vi.advanceTimersByTimeAsync(16);
    timeStamp += 16;
    pointer = { clientX: pointer.clientX + dx, clientY: pointer.clientY + dy };
    fire("pointermove", { ...LEFT_HELD, timeStamp, shiftKey, ...pointer });
  };
  const release = (heldFor = 4) => {
    timeStamp += heldFor;
    fire("pointerup", { pointerId: 1, timeStamp });
    fire("mouseup");
  };
  return {
    ...setup,
    fire,
    cursor,
    pointer: () => pointer,
    press,
    move,
    release,
    settle,
  };
}

it("drags the globe by the point under the pointer, across a pole", async () => {
  const { grid, scope, camera, cursor, press, move, release } =
    setupGlobeDrag();
  setGlobeView(camera, { lat: -86, lon: 30, bearing: 140 }, 4);
  grid.redraw();
  press(500, 350);
  const grabbed = globePointAt(camera, cursor())!;
  const pole = new THREE.Vector3(0, 0, -1);
  let nearest = camera.position.angleTo(pole);
  for (let step = 0; step < 30; step++) {
    await move(-9, 7);
    await settle();
    expect(globePointAt(camera, cursor())!.distanceTo(grabbed)).toBeLessThan(
      1e-9
    );
    nearest = Math.min(nearest, camera.position.angleTo(pole));
  }
  await vi.advanceTimersByTimeAsync(16);
  expect(globePointAt(camera, cursor())!.distanceTo(grabbed)).toBeLessThan(
    1e-9
  );
  // the camera went past the pole and on, and nothing put north back up
  expect(nearest).toBeLessThan(0.02);
  expect(camera.position.angleTo(pole)).toBeGreaterThan(0.05);
  expect(camera.position.length()).toBeCloseTo(4, 12);
  expect(roundBearing(getGlobeView(camera).bearing)).not.toBe(0);
  release(200);
  scope.stop();
});

// eslint-disable-next-line max-lines-per-function
it("follows a flick on to a camera at rest, and stops where a pointer held still left it", async () => {
  const { grid, scope, camera, fire, press, move, release } = setupGlobeDrag();
  const store = useGlobeControlStore();
  const flick = async () => {
    setGlobeView(camera, { lat: 70, lon: 30, bearing: 140 }, 4);
    grid.redraw();
    press(500, 350);
    for (let step = 0; step < 12; step++) {
      await move(9, -7);
    }
  };
  const turnOver = async (milliseconds: number) => {
    const before = camera.position.clone();
    await vi.advanceTimersByTimeAsync(milliseconds);
    return before.angleTo(camera.position);
  };

  await flick();
  release();
  expect(await turnOver(160)).toBeGreaterThan(0.01);
  expect(camera.position.length()).toBeCloseTo(4, 12);
  await vi.advanceTimersByTimeAsync(5000);
  // at rest: the loop has stopped, and frames drawn later publish no new view
  expect(vi.getTimerCount()).toBe(0);
  const position = camera.position.clone();
  const footprint = store.viewFootprint;
  expect(footprint).not.toBeNull();
  for (let frame = 0; frame < 5; frame++) {
    grid.redraw();
    await vi.advanceTimersByTimeAsync(250);
  }
  expect(camera.position.distanceTo(position)).toBeLessThan(1e-12);
  expect(store.viewFootprint).toBe(footprint);

  await flick();
  await settle();
  release();
  expect(await turnOver(160)).toBeLessThan(1e-12);

  // a wheel step, a press and the rotation switched on each end the follow
  for (const stop of [
    () => fire("wheel"),
    () => fire("mousedown"),
    () => grid.toggleRotate(),
  ]) {
    await flick();
    release();
    expect(await turnOver(32)).toBeGreaterThan(0.001);
    stop();
    if (store.isRotating) {
      // what is left is the rotation, about the globe's axis
      const { lat, bearing } = getGlobeView(camera);
      expect(await turnOver(160)).toBeGreaterThan(0.001);
      expect(getGlobeView(camera).lat).toBeCloseTo(lat, 9);
      expect(getGlobeView(camera).bearing).toBeCloseTo(bearing, 9);
      grid.toggleRotate();
    } else {
      expect(await turnOver(160)).toBeLessThan(1e-12);
    }
    fire("mouseup");
  }
  scope.stop();
});

it("follows a flick on to where the drag left the grabbed point, whichever way the camera is turned", async () => {
  const { grid, scope, camera, cursor, press, move, release } =
    setupGlobeDrag();
  try {
    let flicks = 0;
    for (const lat of [-90, 0, 45]) {
      for (const lon of [-180, 120]) {
        // (0, 121, 120) is a view whose camera quaternion changes sign in the drag
        for (const view of [
          { lat, lon, bearing: 0 },
          { lat, lon: lon + 1, bearing: 120 },
          { lat, lon, bearing: 240 },
        ]) {
          setGlobeView(camera, view, 4);
          grid.redraw();
          press(400, 300);
          const grabbed = globePointAt(camera, cursor())!;
          const start = camera.quaternion.clone();
          for (let step = 0; step < 12; step++) {
            await move(6, -4);
          }
          const released = camera.quaternion.clone();
          release();
          await settle();
          // the short way on, no further than the drag went
          const drag = start.angleTo(camera.quaternion);
          const followed = released.angleTo(camera.quaternion);
          expect(drag).toBeGreaterThan(0.04);
          expect(followed).toBeGreaterThan(0.1 * drag);
          expect(followed).toBeLessThan(drag);
          expect(
            globePointAt(camera, cursor())!.distanceTo(grabbed)
          ).toBeLessThan(1e-9);
          flicks++;
        }
      }
    }
    expect(flicks).toBe(18);
  } finally {
    scope.stop();
  }
});

// eslint-disable-next-line max-lines-per-function
it("twists the view on a shift drag and takes hold again without it", async () => {
  const { grid, scope, camera, cursor, pointer, press, move, release, settle } =
    setupGlobeDrag();
  setGlobeView(camera, { lat: -75, lon: -62, bearing: 30 }, 4);
  grid.redraw();
  const position = camera.position.clone();
  press(500, 350);
  // a plain flick first: the shift drag must not leave its glide pending
  for (let step = 0; step < 6; step++) {
    await move(9, -7);
  }
  await settle();
  const { lat, lon, bearing } = getGlobeView(camera);
  // a first shift move lets go of the globe; then the pointer goes a sixth
  // of a turn round the centre of the canvas, and what is under it with it
  await move(0, 0, true);
  const under = globePointAt(camera, cursor())!;
  const centre = { x: CANVAS.width / 2, y: CANVAS.height / 2 };
  const radius = Math.hypot(
    pointer().clientX - centre.x,
    pointer().clientY - centre.y
  );
  const start = Math.atan2(
    pointer().clientY - centre.y,
    pointer().clientX - centre.x
  );
  for (let step = 1; step <= 8; step++) {
    const angle = start + (step * Math.PI) / 24;
    await move(
      centre.x + radius * Math.cos(angle) - pointer().clientX,
      centre.y + radius * Math.sin(angle) - pointer().clientY,
      true
    );
    await settle();
    expect(globePointAt(camera, cursor())!.distanceTo(under)).toBeLessThan(
      1e-9
    );
  }
  // the pointer went clockwise on screen, so the view turned anticlockwise
  // under it and the bearing fell by that sixth of a turn
  expect(getGlobeView(camera).bearing).toBeCloseTo((bearing + 300) % 360, 6);
  // straight towards the centre turns nothing
  const twisted = camera.quaternion.clone();
  await move(
    (centre.x - pointer().clientX) / 2,
    (centre.y - pointer().clientY) / 2,
    true
  );
  await settle();
  expect(camera.quaternion.angleTo(twisted)).toBeLessThan(1e-9);
  // nor does crossing the centre, where the angle flips by half a turn
  await move(
    centre.x + 3 - pointer().clientX,
    centre.y - pointer().clientY,
    true
  );
  await move(-6, 0, true);
  await settle();
  expect(camera.quaternion.angleTo(twisted)).toBeLessThan(1e-9);
  expect(getGlobeView(camera).lat).toBeCloseTo(lat, 9);
  expect(getGlobeView(camera).lon).toBeCloseTo(lon, 9);
  // every frame of following rounds the altitude a little
  expect(camera.position.length()).toBeCloseTo(4, 11);
  expect(camera.position.angleTo(position)).toBeGreaterThan(0.01);

  // shift let go: that move takes hold and turns nothing, the next ones grab
  const turned = camera.quaternion.clone();
  await move(-5, 3);
  await settle();
  expect(camera.quaternion.angleTo(turned)).toBeLessThan(1e-7);
  const grabbed = globePointAt(camera, cursor())!;
  await move(-9, 6);
  await settle();
  expect(globePointAt(camera, cursor())!.distanceTo(grabbed)).toBeLessThan(
    1e-9
  );
  expect(camera.quaternion.angleTo(turned)).toBeGreaterThan(1e-3);

  // released from a shift drag, nothing goes on past the twist
  await move(10, 0, true);
  await settle();
  const released = camera.quaternion.clone();
  release();
  await vi.advanceTimersByTimeAsync(500);
  expect(camera.quaternion.angleTo(released)).toBeLessThan(1e-7);
  scope.stop();
});

it("grabs with a new touch after one whose release never arrived", async () => {
  const { grid, scope, camera, fire } = setupGlobeDrag();
  setGlobeView(camera, { lat: 10, lon: 20, bearing: 0 }, 4);
  grid.redraw();
  const touch = (type: string, pointerId: number, clientX: number) =>
    fire(type, {
      pointerId,
      pointerType: "touch",
      isPrimary: true,
      button: 0,
      timeStamp: clientX,
      clientX,
      clientY: 300,
    });
  touch("pointerdown", 5, 300);
  // no pointerup for 5; the next finger is the first of a new gesture
  touch("pointerdown", 6, 400);
  const before = camera.position.clone();
  touch("pointermove", 6, 440);
  await vi.advanceTimersByTimeAsync(100);
  expect(camera.position.angleTo(before)).toBeGreaterThan(1e-3);
  touch("pointerup", 6, 440);
  scope.stop();
});

it("lets go of the globe on a move with no button down, its release lost", async () => {
  const { grid, scope, camera, fire } = setupGlobeDrag();
  setGlobeView(camera, { lat: 10, lon: 20, bearing: 0 }, 4);
  grid.redraw();
  const mouse = (type: string, clientX: number, buttons: number) =>
    fire(type, {
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      button: 0,
      buttons,
      timeStamp: clientX,
      clientX,
      clientY: 300,
    });
  const before = camera.position.clone();
  mouse("pointerdown", 300, 1);
  mouse("pointermove", 340, 1);
  await settle();
  const dragged = camera.position.clone();
  expect(dragged.angleTo(before)).toBeGreaterThan(1e-3);
  // the button came up outside the window, the right one still down or not:
  // what follows is a hover
  mouse("pointermove", 380, 2);
  mouse("pointermove", 420, 0);
  await settle();
  expect(camera.position.distanceTo(dragged)).toBe(0);
  scope.stop();
});

const cursorAt = (x: number, y: number) =>
  new THREE.Vector2((x / CANVAS.width) * 2 - 1, 1 - (y / CANVAS.height) * 2);

/**
 * Fingers on the canvas of a scene as a browser reports them, a frame apart:
 * a pointer event and the touch event that goes with it, each to every
 * listener the scene has for it.
 */
function touchesOn() {
  const fireAll = (type: string, event: object) =>
    vi
      .mocked(useEventListener)
      .mock.calls.filter((args) => args[1] === type)
      .forEach((args) => (args.at(2) as (event: object) => void)(event));
  const down = new Map<number, { clientX: number; clientY: number }>();
  const touchTypes: Record<string, string> = {
    pointerdown: "touchstart",
    pointermove: "touchmove",
    pointerup: "touchend",
    pointercancel: "touchcancel",
  };
  let timeStamp = 0;
  return (
    type: string,
    pointerId: number,
    clientX: number,
    clientY: number
  ) => {
    const isPrimary = down.size === 0;
    if (type === "pointerup" || type === "pointercancel") {
      down.delete(pointerId);
    } else {
      down.set(pointerId, { clientX, clientY });
    }
    fireAll(type, {
      pointerId,
      pointerType: "touch",
      isPrimary,
      button: 0,
      clientX,
      clientY,
      timeStamp: (timeStamp += 16),
    });
    fireAll(touchTypes[type], {
      touches: [...down.values()],
      changedTouches: [{ clientX, clientY }],
      preventDefault() {},
    });
  };
}

/** The point of the flat map under a place of the canvas. */
function mapPointAt(camera: THREE.Camera, x: number, y: number) {
  camera.updateMatrixWorld();
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(cursorAt(x, y), camera);
  return raycaster.ray.intersectPlane(
    new THREE.Plane(new THREE.Vector3(0, 0, 1), 0),
    new THREE.Vector3()
  )!;
}

it.each([
  { name: "the globe", bearing: 30 },
  { name: "the globe locked north up", bearing: 0, northLocked: true },
  { name: "a flat map", flat: true },
])(
  "zooms $name about the point between two fingers and moves it with them",
  // eslint-disable-next-line max-lines-per-function
  ({ bearing, northLocked, flat }) => {
    const { grid, scope, camera } = setupGlobeDrag({ flat, northLocked });
    try {
      const touch = touchesOn();
      if (!flat) {
        setGlobeView(camera, { lat: 40, lon: 10, bearing }, 4);
      }
      grid.redraw();
      const under = (x: number, y: number) =>
        flat ? mapPointAt(camera, x, y) : globePointAt(camera, cursorAt(x, y))!;
      const height = () =>
        flat ? camera.position.z : camera.position.length() - 1;

      touch("pointerdown", 1, 500, 200);
      touch("pointerdown", 2, 600, 260);
      const anchor = under(550, 230);
      const start = height();
      // the fingers spread about the point between them, one at a time
      for (let step = 1; step <= 6; step++) {
        touch("pointermove", 1, 500 - 10 * step, 200 - 6 * step);
        touch("pointermove", 2, 600 + 10 * step, 260 + 6 * step);
        expect(under(550, 230).distanceTo(anchor)).toBeLessThan(1e-9);
      }
      // to 2.2 times their spacing
      expect(height()).toBeCloseTo(start / 2.2, 9);
      // and both go the same way
      for (let step = 1; step <= 6; step++) {
        touch("pointermove", 1, 440 - 15 * step, 164 + 10 * step);
        touch("pointermove", 2, 660 - 15 * step, 296 + 10 * step);
        expect(
          under(550 - 15 * step, 230 + 10 * step).distanceTo(anchor)
        ).toBeLessThan(1e-9);
      }
      expect(height()).toBeCloseTo(start / 2.2, 9);
      if (northLocked) {
        expect(roundBearing(getGlobeView(camera).bearing)).toBe(0);
      }
      // closed onto one spot the fingers count as a little apart, and
      // spread again as they were the view is as far off as it was
      touch("pointermove", 1, 460, 290);
      touch("pointermove", 2, 460, 290);
      expect(height()).toBeGreaterThan(start);
      expect(camera.position.toArray().every(Number.isFinite)).toBe(true);
      touch("pointermove", 1, 350, 224);
      touch("pointermove", 2, 570, 356);
      expect(height()).toBeCloseTo(start / 2.2, 9);
      expect(under(460, 290).distanceTo(anchor)).toBeLessThan(1e-9);
      touch("pointerup", 1, 350, 224);
      if (flat) {
        // the finger left on a map moves nothing until it is lifted
        const left = camera.position.clone();
        touch("pointermove", 2, 500, 300);
        expect(camera.position.distanceTo(left)).toBe(0);
      }
      touch("pointerup", 2, 570, 356);
    } finally {
      scope.stop();
    }
  }
);

// eslint-disable-next-line max-lines-per-function
it("hands over between a drag and a pinch without a jump, and goes on drawing", async () => {
  const { grid, scope, camera, fire } = setupGlobeDrag();
  try {
    const touch = touchesOn();
    const render = vi.spyOn(grid.getRenderer()!, "render");
    /** The frames drawn within a tenth of a second from now. */
    const frames = async () => {
      render.mockClear();
      await vi.advanceTimersByTimeAsync(100);
      return render.mock.calls.length;
    };
    const under = (x: number, y: number) =>
      globePointAt(camera, cursorAt(x, y))!;
    /** What an event does to the camera: how far it turns and dollies it. */
    const turnedBy = (act: () => void) => {
      const before = camera.clone();
      act();
      return (
        camera.quaternion.angleTo(before.quaternion) +
        Math.abs(camera.position.length() - before.position.length())
      );
    };
    setGlobeView(camera, { lat: -60, lon: 30, bearing: 140 }, 4);
    grid.redraw();

    // a second finger lands on a drag that would glide on: a pinch, no glide
    touch("pointerdown", 1, 300, 300);
    for (const x of [310, 320, 330]) {
      touch("pointermove", 1, x, 300);
      await vi.advanceTimersByTimeAsync(16);
    }
    expect(turnedBy(() => touch("pointerdown", 2, 500, 300))).toBeLessThan(
      1e-12
    );
    const pinched = camera.clone();
    await vi.advanceTimersByTimeAsync(200);
    expect(camera.quaternion.angleTo(pinched.quaternion)).toBeLessThan(1e-12);
    const anchor = under(415, 300);
    touch("pointermove", 2, 560, 320);
    expect(under(445, 310).distanceTo(anchor)).toBeLessThan(1e-9);
    expect(camera.position.length()).toBeLessThan(4);
    // the rotation waits for the pinch
    const waiting = camera.clone();
    grid.toggleRotate();
    await vi.advanceTimersByTimeAsync(160);
    expect(camera.quaternion.angleTo(waiting.quaternion)).toBeLessThan(1e-12);
    grid.toggleRotate();

    // A finger lifts: the other takes hold of what is under it, and its
    // moves are drawn, also after it rested till the frames had stopped.
    expect(turnedBy(() => touch("pointerup", 2, 560, 320))).toBeLessThan(1e-12);
    await vi.advanceTimersByTimeAsync(1000);
    const altitude = camera.position.length();
    const grabbed = under(330, 300);
    for (const x of [340, 370, 410]) {
      touch("pointermove", 1, x, 310);
      await settle();
      expect(under(x, 310).distanceTo(grabbed)).toBeLessThan(1e-9);
      expect(camera.position.length()).toBeCloseTo(altitude, 12);
    }
    expect(await frames()).toBeGreaterThan(0);

    // a third finger: nothing is held, whichever of them moves
    expect(turnedBy(() => touch("pointerdown", 2, 500, 300))).toBeLessThan(
      1e-12
    );
    expect(turnedBy(() => touch("pointerdown", 3, 600, 400))).toBeLessThan(
      1e-12
    );
    expect(turnedBy(() => touch("pointermove", 1, 380, 280))).toBeLessThan(
      1e-12
    );
    expect(turnedBy(() => touch("pointermove", 3, 640, 420))).toBeLessThan(
      1e-12
    );
    // it is cancelled: the two that are left pinch anew, and that is drawn
    expect(turnedBy(() => touch("pointercancel", 3, 640, 420))).toBeLessThan(
      1e-12
    );
    await vi.advanceTimersByTimeAsync(1000);
    const between = under(440, 290);
    touch("pointermove", 1, 360, 290);
    expect(under(430, 295).distanceTo(between)).toBeLessThan(1e-9);
    expect(camera.position.length()).not.toBeCloseTo(altitude, 6);
    expect(await frames()).toBeGreaterThan(0);

    // both lifted, nothing glides and the frames stop
    touch("pointerup", 1, 360, 290);
    touch("pointerup", 2, 500, 300);
    const lifted = camera.clone();
    await vi.advanceTimersByTimeAsync(2000);
    expect(camera.quaternion.angleTo(lifted.quaternion)).toBeLessThan(1e-12);
    expect(await frames()).toBe(0);

    // a pinch whose releases never arrived leaves the next finger a drag
    for (const [pointerId, clientX] of [
      [4, 300],
      [5, 500],
      [6, 400],
    ]) {
      fire("pointerdown", {
        pointerId,
        pointerType: "touch",
        isPrimary: pointerId !== 5,
        button: 0,
        clientX,
        clientY: 300,
        timeStamp: 9000 + pointerId,
      });
    }
    const held = under(400, 300);
    const distance = camera.position.length();
    fire("pointermove", {
      pointerId: 6,
      pointerType: "touch",
      clientX: 430,
      clientY: 320,
      timeStamp: 9016,
    });
    expect(await frames()).toBeGreaterThan(0);
    await settle();
    expect(under(430, 320).distanceTo(held)).toBeLessThan(1e-9);
    expect(camera.position.length()).toBeCloseTo(distance, 12);
  } finally {
    scope.stop();
  }
});

it("leaves a presenter display's camera alone under a pinch", () => {
  isDisplayMode.value = true;
  try {
    const { scope, camera } = setupGlobeDrag({ alt: "9000000" });
    const touch = touchesOn();
    const before = camera.clone();
    touch("pointerdown", 1, 300, 300);
    touch("pointerdown", 2, 500, 300);
    touch("pointermove", 2, 600, 340);
    expect(camera.position.distanceTo(before.position)).toBe(0);
    expect(camera.quaternion.angleTo(before.quaternion)).toBe(0);
    scope.stop();
  } finally {
    isDisplayMode.value = false;
  }
});

it("opens north up from a centre and from a preset", async () => {
  const { grid, scope, camera, center } = setupGlobeDrag();
  const roll = () => {
    setGlobeView(camera, { bearing: 200 });
    return roundBearing(getGlobeView(camera).bearing);
  };
  expect(roundBearing(getGlobeView(camera).bearing)).toBe(0);

  expect(roll()).toBe(200);
  center.value = { lat: 20, lon: 5 };
  await vi.advanceTimersByTimeAsync(0);
  expect(getGlobeView(camera).lat).toBeCloseTo(20, 9);
  expect(roundBearing(getGlobeView(camera).bearing)).toBe(0);

  expect(roll()).toBe(200);
  grid.applyCameraPreset({ position: [0, 3, 0], quaternion: [0, 0, 0, 1] });
  expect(getGlobeView(camera).lon).toBeCloseTo(90, 9);
  expect(roundBearing(getGlobeView(camera).bearing)).toBe(0);
  scope.stop();
});

it.each([
  { lat: 30, lon: 20, bearing: 77 },
  { lat: -65, lon: -62, bearing: 200.004 },
  { lat: 89.99996, lon: 100, bearing: 300 },
  { lat: 90, lon: 37, bearing: 45 },
  { lat: -90, lon: -120, bearing: 0 },
])("opens the view a link was saved from (%j)", async (view) => {
  const saved = setupRegionalScene();
  setGlobeView(saved.camera, view, 1.3);
  // a frame after an interaction, then the settled camera is written
  saved.grid.registerAnimationCallback(() => {})();
  await vi.advanceTimersByTimeAsync(2000);
  const { paramCameraAlt: alt, paramCameraBearing: bearing } = saved.params;
  const center = { ...saved.center.value };
  // straight above a pole the meridian that is up is the longitude
  expect(bearing === undefined).toBe(Math.abs(view.lat) === 90);
  const camera = saved.camera.clone();
  saved.scope.stop();
  unmounted.splice(0).forEach((callback) => callback());
  mounted.length = 0;

  const opened = setupRegionalScene({ alt, bearing, center });
  // the URL holds metres, 1e-4 degrees of centre and 0.01 of bearing
  expect(opened.camera.quaternion.angleTo(camera.quaternion)).toBeLessThan(
    2e-4
  );
  expect(opened.camera.position.distanceTo(camera.position)).toBeLessThan(2e-6);
  // and a link without a bearing opens north up
  const north = setupRegionalScene({ alt, center });
  expect(roundBearing(getGlobeView(north.camera).bearing)).toBe(0);
  north.scope.stop();
  opened.scope.stop();
});

// eslint-disable-next-line max-lines-per-function
it("turns north up on request, about the point below the camera", async () => {
  const { grid, scope, camera, params, center } = setupRegionalScene();
  const store = useGlobeControlStore();
  setGlobeView(camera, { lat: -65, lon: -62, bearing: 200 }, 2.5);
  // frames until the camera has settled and is written to the URL
  grid.registerAnimationCallback(() => {})();
  await vi.advanceTimersByTimeAsync(2000);
  expect(store.bearing).toBe(200);
  expect(params.paramCameraBearing).toBe("200");
  const position = camera.position.clone();

  store.requestNorthReset();
  // the camera turns there over a few frames
  await vi.advanceTimersByTimeAsync(50);
  const turning = getGlobeView(camera).bearing;
  expect(turning).toBeGreaterThan(200);
  expect(turning).toBeLessThan(359);
  await vi.advanceTimersByTimeAsync(2000);
  expect(camera.position.distanceTo(position)).toBeLessThan(1e-9);
  expect(roundBearing(getGlobeView(camera).bearing)).toBe(0);
  expect(store.bearing).toBe(0);
  expect(params.paramCameraBearing).toBeUndefined();
  // and it stays north up once the camera has settled
  await vi.advanceTimersByTimeAsync(2000);
  expect(store.bearing).toBe(0);
  expect(vi.getTimerCount()).toBe(0);

  // Straight above a pole every way up is north up, and the roll is read as
  // the longitude. The request turns the view as polar maps have it.
  for (const lat of [90, -90]) {
    setGlobeView(camera, { lat, lon: 37, bearing: 45 }, 2.5);
    grid.registerAnimationCallback(() => {})();
    await vi.advanceTimersByTimeAsync(2000);
    expect(store.bearing).toBe(0);
    expect(center.value.lon).toBeCloseTo(lat > 0 ? -8 : 82, 3);
    store.requestNorthReset();
    await vi.advanceTimersByTimeAsync(2000);
    const expected = camera.clone();
    setGlobeView(expected, { lat, lon: 0, bearing: 0 });
    expect(camera.quaternion.angleTo(expected.quaternion)).toBeLessThan(1e-7);
    expect(camera.position.distanceTo(expected.position)).toBeLessThan(1e-9);
    expect(center.value).toEqual({ lat, lon: 0 });
    // the prime meridian is down the screen at the north pole, up at the south
    camera.updateMatrixWorld();
    const greenwich = new THREE.Vector3(1, 0, lat).normalize().project(camera);
    expect(greenwich.x).toBeCloseTo(0, 9);
    expect(Math.sign(greenwich.y)).toBe(lat > 0 ? -1 : 1);
    const turned = camera.quaternion.clone();
    store.requestNorthReset();
    await vi.advanceTimersByTimeAsync(2000);
    expect(camera.quaternion.angleTo(turned)).toBeLessThan(1e-7);
  }

  isDisplayMode.value = true;
  setGlobeView(camera, { lat: 10, lon: 10, bearing: 200 });
  store.requestNorthReset();
  await vi.advanceTimersByTimeAsync(2000);
  expect(getGlobeView(camera).bearing).toBeCloseTo(200, 9);
  isDisplayMode.value = false;
  scope.stop();
});

it("turns to a bearing on request, and north up over a few frames as the view is locked", async () => {
  const { grid, scope, camera } = setupRegionalScene();
  const store = useGlobeControlStore();
  setGlobeView(camera, { lat: 30, lon: 20, bearing: 330 }, 2.5);
  grid.registerAnimationCallback(() => {})();
  await vi.advanceTimersByTimeAsync(2000);
  const position = camera.position.clone();

  store.requestBearing(-30);
  await vi.advanceTimersByTimeAsync(2000);
  expect(camera.position.distanceTo(position)).toBeLessThan(1e-9);
  expect(store.bearing).toBe(330);

  store.requestBearing(45);
  await vi.advanceTimersByTimeAsync(2000);
  expect(store.bearing).toBe(45);
  expect(camera.position.distanceTo(position)).toBeLessThan(1e-9);

  store.toggleNorthLock();
  await vi.advanceTimersByTimeAsync(20);
  expect(store.bearing).toBeGreaterThan(0);
  expect(store.bearing).toBeLessThan(45);
  await vi.advanceTimersByTimeAsync(2000);
  expect(store.bearing).toBe(0);
  expect(camera.position.distanceTo(position)).toBeLessThan(1e-9);
  scope.stop();
});

it("turns a presenter display with its controller's bearing, also at a pole", async () => {
  isDisplayMode.value = true;
  try {
    // the display opens on the camera its controller put in the link
    const { scope, camera, params, center } = setupRegionalScene({
      alt: "9000000",
    });
    params.paramCameraBearing = "140";
    await vi.advanceTimersByTimeAsync(0);
    expect(getGlobeView(camera).bearing).toBeCloseTo(140, 9);
    // the centre arrives apart from the bearing, which must outlast it
    center.value = { lat: 50, lon: 10 };
    await vi.advanceTimersByTimeAsync(2000);
    expect(getGlobeView(camera).lat).toBeCloseTo(50, 9);
    expect(getGlobeView(camera).bearing).toBeCloseTo(140, 9);
    expect(params.paramCameraBearing).toBe("140");

    // a controller within metres of a pole sends its centre as the pole
    const controller = camera.clone();
    for (const lon of [0, 0.0001, 25]) {
      center.value = { lat: 90, lon };
      await vi.advanceTimersByTimeAsync(2000);
      setGlobeView(controller, { lat: 90, lon, bearing: 140 });
      expect(camera.quaternion.angleTo(controller.quaternion)).toBeLessThan(
        1e-7
      );
      expect(params.paramCameraBearing).toBe("140");
    }

    params.paramCameraBearing = undefined;
    await vi.advanceTimersByTimeAsync(0);
    setGlobeView(controller, { lat: 90, lon: 25, bearing: 0 });
    expect(camera.quaternion.angleTo(controller.quaternion)).toBeLessThan(1e-7);
    scope.stop();
  } finally {
    isDisplayMode.value = false;
  }
});

afterEach(() => {
  unmounted.splice(0).forEach((callback) => callback());
  mounted.length = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([
  { frameDuration: 4, center: { lat: 0, lon: 0 } },
  { frameDuration: 16, center: { lat: 0, lon: 0 } },
  { frameDuration: 16, center: { lat: 35, lon: 139 } },
  { frameDuration: 16, center: { lat: 35, lon: 139 }, stopLayer: true },
])(
  "saves the closest altitude ($frameDuration ms, $center, stopLayer=$stopLayer)",
  // eslint-disable-next-line max-lines-per-function
  async ({ frameDuration, center, stopLayer }) => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { innerWidth: 800, innerHeight: 600 });
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      setTimeout(() => callback(performance.now()), frameDuration)
    );
    vi.stubGlobal("cancelAnimationFrame", clearTimeout);
    setActivePinia(createPinia());
    const scope = effectScope();
    const cameraState = useGridCameraState();
    const grid = scope.run(() =>
      useGridScene({
        projectionHelper: computed(
          () =>
            new ProjectionHelper(PROJECTION_TYPES.NEARSIDE_PERSPECTIVE, center)
        ),
        projectionCenter: ref(center),
        controlPanelVisible: ref(false),
        cameraState,
      })
    )!;
    mounted.forEach((callback) => callback());
    const camera = grid.getCamera() as THREE.PerspectiveCamera;
    const previousAltitude = useUrlParameterStore().paramCameraAlt;
    camera.position.setLength(0.5);
    const animateLayer = vi.fn();
    const stopAnimation = grid.registerAnimationCallback(animateLayer);
    if (stopLayer) {
      stopAnimation();
    }

    try {
      await vi.advanceTimersByTimeAsync(1200);
      expect(useUrlParameterStore().paramCameraAlt).not.toBe(previousAltitude);
      expect(useUrlParameterStore().paramCameraAlt).toBe(
        String(Math.round(0.0002 * EARTH_RADIUS_METERS))
      );
      expect(camera.near).toBeCloseTo(0.0001);
      const surfacePoint = camera.position.clone().normalize();
      camera.updateMatrixWorld();
      const surfaceDepth = surfacePoint.project(camera).z;
      expect(surfaceDepth).toBeGreaterThan(-1);
      expect(surfaceDepth).toBeLessThan(1);
      const frameCount = animateLayer.mock.calls.length;
      await vi.advanceTimersByTimeAsync(100);
      if (stopLayer) {
        expect(animateLayer.mock.calls.length).toBe(frameCount);
        expect(vi.getTimerCount()).toBe(0);
      } else {
        expect(animateLayer.mock.calls.length).toBeGreaterThan(frameCount);
      }
    } finally {
      stopAnimation();
      scope.stop();
    }
  }
);

/** How far a bearing is from another, the shorter way round, in degrees. */
function bearingOff(bearing: number, from: number) {
  return Math.abs(((bearing - from + 540) % 360) - 180);
}

// eslint-disable-next-line max-lines-per-function
it("turns a view north up as it is locked and keeps it so under a drag, its follow, the keys and auto-rotation", async () => {
  const { grid, scope, camera, cursor, press, move, release, fire, settle } =
    setupGlobeDrag();
  try {
    const store = useGlobeControlStore();
    setGlobeView(camera, { lat: 86, lon: 30, bearing: 140 }, 4);
    grid.redraw();
    store.toggleNorthLock();
    // it turns north up over a few frames
    await vi.advanceTimersByTimeAsync(2000);
    const view = () => getGlobeView(camera);
    const held = () => {
      expect(bearingOff(view().bearing, 0)).toBeLessThan(1e-6);
      expect(camera.position.length()).toBeCloseTo(4, 12);
    };
    held();
    expect(view().lat).toBeCloseTo(86, 9);
    expect(view().lon).toBeCloseTo(30, 9);

    // away from the pole the grabbed point stays under the pointer
    press(400, 300);
    const grabbed = globePointAt(camera, cursor())!;
    for (let step = 0; step < 5; step++) {
      await move(0, -8);
      await settle();
      held();
      expect(globePointAt(camera, cursor())!.distanceTo(grabbed)).toBeLessThan(
        1e-9
      );
    }
    expect(view().lat).toBeLessThan(85);
    // back and on: up to the pole and no further, north still up
    let last = camera.position.clone();
    for (let step = 0; step < 45; step++) {
      await move(-7, 8);
      held();
      expect(camera.position.angleTo(last)).toBeLessThan(0.02);
      last = camera.position.clone();
    }
    await settle();
    expect(view().lat).toBeCloseTo(90, 6);
    // back down, and let go while moving
    for (let step = 0; step < 45; step++) {
      await move(7, -8);
      held();
    }
    expect(view().lat).toBeLessThan(89);
    const flicked = camera.position.clone();
    release();
    for (let frame = 0; frame < 200; frame++) {
      await vi.advanceTimersByTimeAsync(16);
      held();
    }
    expect(camera.position.angleTo(flicked)).toBeGreaterThan(1e-3);
    await vi.advanceTimersByTimeAsync(2000);
    expect(vi.getTimerCount()).toBe(0);
    expect(store.bearing).toBe(0);

    // the keys step in latitude and longitude, up to the pole
    for (const key of ["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft"]) {
      for (let count = 0; count < 300; count++) {
        fire("keydown", { key, preventDefault() {} });
        held();
      }
      expect(Math.abs(view().lat)).toBeLessThanOrEqual(90);
    }

    // auto-rotation goes round the globe's axis
    setGlobeView(camera, { lat: 50, lon: 30, bearing: 0 });
    store.toggleRotating();
    await vi.advanceTimersByTimeAsync(500);
    held();
    expect(view().lat).toBeCloseTo(50, 9);
    expect(bearingOff(view().lon, 30)).toBeGreaterThan(1);
    store.toggleRotating();
    await vi.advanceTimersByTimeAsync(2000);
  } finally {
    scope.stop();
  }
});

it("drags a locked view on a shift drag, which has nothing to twist", async () => {
  const { grid, scope, camera, cursor, press, move, release } =
    setupGlobeDrag();
  setGlobeView(camera, { lat: -40, lon: -62, bearing: 0 }, 4);
  grid.redraw();
  useGlobeControlStore().northLocked = true;
  press(500, 350);
  const grabbed = globePointAt(camera, cursor())!;
  for (const [dx, dy] of [
    [-50, 50],
    [-50, -50],
  ]) {
    await move(dx, dy, true);
    await settle();
    expect(bearingOff(getGlobeView(camera).bearing, 0)).toBeLessThan(1e-6);
    expect(globePointAt(camera, cursor())!.distanceTo(grabbed)).toBeLessThan(
      1e-9
    );
  }
  expect(getGlobeView(camera).lon).not.toBeCloseTo(-62, 1);
  release(200);
  scope.stop();
});

it("opens a link that locks the view north up, whatever bearing it has besides", () => {
  const { scope, camera } = setupRegionalScene({
    alt: "20000000",
    bearing: "140",
    northLocked: true,
  });
  expect(roundBearing(getGlobeView(camera).bearing)).toBe(0);
  scope.stop();
});

it("opens a view unlocked and turned since its link locked it as it was left", () => {
  // the grid is mounted anew, as for another variable; the link's
  // `northlock=true` is still in the parameters it was opened with
  const { scope, camera, params } = setupRegionalScene({
    alt: "20000000",
    bearing: "140",
  });
  params.paramNorthLock = "true";
  expect(getGlobeView(camera).bearing).toBeCloseTo(140, 9);
  scope.stop();
});

it("turns a presenter display opened locked once its controller unlocks", async () => {
  isDisplayMode.value = true;
  try {
    const { scope, camera, params, center } = setupRegionalScene({
      alt: "9000000",
      northLocked: true,
    });
    // the controller unlocks and twists: the link's lock stays behind
    useGlobeControlStore().northLocked = false;
    params.paramCameraBearing = "140";
    await vi.advanceTimersByTimeAsync(0);
    expect(getGlobeView(camera).bearing).toBeCloseTo(140, 9);
    center.value = { lat: 50, lon: 10 };
    await vi.advanceTimersByTimeAsync(2000);
    expect(getGlobeView(camera).bearing).toBeCloseTo(140, 9);
    scope.stop();
  } finally {
    isDisplayMode.value = false;
  }
});

it("comes back north up and locked from a flat projection", async () => {
  const { grid, scope, camera, params, projection, fire } = setupGlobeDrag();
  setGlobeView(camera, { lat: 10, lon: 5, bearing: 45 }, 4);
  const store = useGlobeControlStore();
  store.toggleNorthLock();
  await vi.advanceTimersByTimeAsync(2000);
  expect(bearingOff(getGlobeView(camera).bearing, 0)).toBeLessThan(1e-6);
  // locked, the link has no bearing
  expect(params.paramCameraBearing).toBeUndefined();

  projection.value = PROJECTION_TYPES.EQUIRECTANGULAR;
  grid.configureCameraForProjection();
  fire("mousedown");
  fire("mouseup");
  await vi.advanceTimersByTimeAsync(2000);

  projection.value = PROJECTION_TYPES.NEARSIDE_PERSPECTIVE;
  grid.configureCameraForProjection();
  expect(bearingOff(getGlobeView(camera).bearing, 0)).toBeLessThan(1e-6);
  fire("mousedown");
  fire("mouseup");
  await vi.advanceTimersByTimeAsync(2000);
  expect(store.northLocked).toBe(true);
  expect(params.paramCameraBearing).toBeUndefined();
  scope.stop();
});
