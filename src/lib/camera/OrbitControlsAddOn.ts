import {
  Plane,
  Raycaster,
  Vector2,
  Vector3,
  type CustomOrbitControls,
  type PerspectiveCamera,
  type Quaternion,
} from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import { getGlobeMovementScale } from "./cameraSettings.ts";
import {
  dragGlobe,
  globePointAt,
  holdGlobePoint,
  turnGlobeAboutScreen,
} from "./globeCamera.ts";

import { clamp } from "@/utils/math.ts";

/*
 * The regular OrbitControls type defintion does not include the "private" methods
 * of OrbitControls.
 * The default-behaviour of the OrbitControls keyboardListener moves the earth
 * instead of rotating it, which is not what we want.
 *
 * We declare a custom OrbitControls which expose the rotation-methods write our
 * own keyboardListener
 *
 * Keep in mind that we are using the internal API of OrbitControls here which might change
 * in the future.
 */
declare module "three" {
  interface CustomOrbitControls extends OrbitControls {
    domElement: HTMLElement;
    _pan: (deltaX: number, deltaY: number) => void;
    _getZoomScale: (delta: number) => number;
    _dollyIn: (scale: number) => void;
    _dollyOut: (scale: number) => void;
    _handleMouseWheel: (event: {
      clientX: number;
      clientY: number;
      deltaY: number;
    }) => void;
    _scale: number;
    state: number;
    _quat: Quaternion;
    _quatInverse: Quaternion;
  }
}

const ZOOM_STEP = 96;
const KEYBOARD_ROTATION_SPEED = 0.025; // Radians per key press

const FLAT_MAP = new Plane(new Vector3(0, 0, 1), 0);
// The pole of the frame OrbitControls works in, which it turns the up vector
// the camera has at construction onto.
const ORBIT_POLE = new Vector3(0, 1, 0);
const raycaster = new Raycaster();

/** The point of the flat map's plane under `cursor`. */
function mapPointAt(camera: CustomOrbitControls["object"], cursor: Vector2) {
  camera.updateMatrixWorld();
  raycaster.setFromCamera(cursor, camera);
  return raycaster.ray.intersectPlane(FLAT_MAP, new Vector3());
}

/** The point of the globe, or of the flat map's plane, under `cursor`. */
export function surfacePointAt(
  controls: OrbitControls,
  cursor: Vector2,
  isFlat: boolean
) {
  return (isFlat ? mapPointAt : globePointAt)(controls.object, cursor);
}

/**
 * Move the camera so that `anchor`, a point of the surface, is under
 * `cursor`: the shortest turn about the globe's centre, or the one that
 * keeps a locked view north up; a pan of camera and target on a flat map.
 * The distance to the target, so the altitude, stays. False where the point
 * is not under the cursor after it (see holdGlobePoint).
 */
function holdSurfacePoint(
  orbitControls: OrbitControls,
  anchor: Vector3,
  cursor: Vector2,
  isFlat: boolean,
  northLocked: boolean
) {
  const { object: camera, target } = orbitControls;
  if (!isFlat) {
    return holdGlobePoint(camera, anchor, cursor, northLocked);
  }
  const moved = mapPointAt(camera, cursor);
  if (moved) {
    const shift = anchor.clone().sub(moved);
    camera.position.add(shift);
    target.add(shift);
  }
  return moved !== null;
}

/**
 * After a dolly from `distanceBefore`, move the camera so that the surface
 * point that was under `cursor` is under it again (see holdSurfacePoint).
 * Without a surface point under the cursor, before or after, the camera is
 * left where the dolly put it (zoom towards the centre of the view).
 */
function anchorZoom(
  orbitControls: CustomOrbitControls,
  cursor: Vector2,
  isFlat: boolean,
  distanceBefore: number,
  northLocked = false
) {
  const { object: camera, target } = orbitControls;
  const dollied = camera.position.clone();
  // Where the cursor pointed before the dolly: the same line of sight at
  // the old distance.
  camera.position.sub(target).setLength(distanceBefore).add(target);
  const anchor = surfacePointAt(orbitControls, cursor, isFlat);
  camera.position.copy(dollied);
  if (anchor) {
    holdSurfacePoint(orbitControls, anchor, cursor, isFlat, northLocked);
  }
}

/**
 * One move of a two-finger pinch, the middle between the fingers going from
 * `from` to `to`. The camera is put `scale` times as far off as `distance`,
 * where it was when the pinch began, `scale` being the spacing of the
 * fingers then over their spacing now: closing them and spreading them
 * again so ends where it began. That is within the limits of the controls,
 * and on the globe it scales the altitude. Then `anchor`, the surface point
 * the pinch holds, is brought under the middle, so the view zooms about that
 * point and goes with the fingers: on the globe as a drag of one finger
 * there does (see dragGlobe), on a flat map by a pan. Returns the point held
 * from here on.
 */
export function pinchZoom(
  controls: OrbitControls,
  anchor: Vector3 | null,
  from: Vector2,
  to: Vector2,
  distance: number,
  scale: number,
  isFlat: boolean,
  northLocked = false
) {
  const { object: camera, target, minDistance, maxDistance } = controls;
  camera.position
    .sub(target)
    .setLength(
      clamp(
        isFlat ? distance * scale : 1 + (distance - 1) * scale,
        minDistance,
        maxDistance
      )
    )
    .add(target);
  if (!isFlat) {
    return dragGlobe(
      camera as PerspectiveCamera,
      anchor,
      from,
      to,
      northLocked
    );
  }
  if (anchor && holdSurfacePoint(controls, anchor, to, isFlat, northLocked)) {
    return anchor;
  }
  return mapPointAt(camera, to);
}

/** Whether OrbitControls is in the middle of a drag of its own. */
export function isOrbitControlsBusy(controls: OrbitControls) {
  return (controls as CustomOrbitControls).state !== -1;
}

export function useSurfaceZoom(
  controls: OrbitControls,
  isFlatProjection: () => boolean,
  // whether the globe's view is locked north up
  northLocked?: () => boolean
) {
  const orbitControls = controls as CustomOrbitControls;
  const update = orbitControls.update.bind(orbitControls);
  const flatFrame = orbitControls._quat.clone();
  // The wheel event's pointer, set only while that event's dolly is applied:
  // keyboard zoom has none and zooms towards the centre.
  let cursor: Vector2 | undefined = undefined;
  const handleMouseWheel = orbitControls._handleMouseWheel.bind(orbitControls);
  orbitControls._handleMouseWheel = (event) => {
    const rect = orbitControls.domElement.getBoundingClientRect();
    cursor = new Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    handleMouseWheel(event);
    cursor = undefined;
  };
  orbitControls.update = (deltaTime) => {
    const isFlat = isFlatProjection();
    const distance = orbitControls.object.position.distanceTo(
      orbitControls.target
    );
    // OrbitControls keeps the camera off the poles of its frame. The globe
    // camera turns freely, so there the frame follows the camera's up
    // vector, which has the camera on its equator.
    if (isFlat) {
      orbitControls._quat.copy(flatFrame);
    } else {
      orbitControls._quat.setFromUnitVectors(
        orbitControls.object.up,
        ORBIT_POLE
      );
    }
    orbitControls._quatInverse.copy(orbitControls._quat).invert();
    if (!isFlat && orbitControls._scale !== 1) {
      // Convert the pending wheel/keyboard dolly into altitude scaling.
      orbitControls._scale =
        (1 + (distance - 1) * orbitControls._scale) / distance;
    }
    const updated = update(deltaTime);
    if (cursor) {
      anchorZoom(orbitControls, cursor, isFlat, distance, northLocked?.());
    }
    return updated;
  };
}

function getKeyboardRotationSpeed(
  orbitControls: CustomOrbitControls,
  isFlatProjection: boolean
) {
  const distance = orbitControls.object.position.distanceTo(
    orbitControls.target
  );
  const movementScale = getGlobeMovementScale(distance);
  // Fine arrow steps at low altitude, blending back to full speed farther out.
  const keyboardScale = movementScale * (0.1 + 0.9 * movementScale ** 2);
  return KEYBOARD_ROTATION_SPEED * (isFlatProjection ? 1 : keyboardScale);
}

function handleArrowUp(
  orbitControls: CustomOrbitControls,
  isFlatProjection: boolean,
  northLocked = false
) {
  if (isFlatProjection && orbitControls.enablePan) {
    orbitControls._pan(0, -orbitControls.keyPanSpeed);
  } else {
    turnGlobeAboutScreen(
      orbitControls.object,
      -getKeyboardRotationSpeed(orbitControls, isFlatProjection),
      0,
      northLocked
    );
  }
}

function handleArrowDown(
  orbitControls: CustomOrbitControls,
  isFlatProjection: boolean,
  northLocked = false
) {
  if (isFlatProjection && orbitControls.enablePan) {
    orbitControls._pan(0, orbitControls.keyPanSpeed);
  } else {
    turnGlobeAboutScreen(
      orbitControls.object,
      getKeyboardRotationSpeed(orbitControls, isFlatProjection),
      0,
      northLocked
    );
  }
}

function handleArrowLeft(
  orbitControls: CustomOrbitControls,
  isFlatProjection: boolean,
  northLocked = false
) {
  if (isFlatProjection && orbitControls.enablePan) {
    orbitControls._pan(-orbitControls.keyPanSpeed, 0);
  } else {
    turnGlobeAboutScreen(
      orbitControls.object,
      0,
      -getKeyboardRotationSpeed(orbitControls, isFlatProjection),
      northLocked
    );
  }
}

function handleArrowRight(
  orbitControls: CustomOrbitControls,
  isFlatProjection: boolean,
  northLocked = false
) {
  if (isFlatProjection && orbitControls.enablePan) {
    orbitControls._pan(orbitControls.keyPanSpeed, 0);
  } else {
    turnGlobeAboutScreen(
      orbitControls.object,
      0,
      getKeyboardRotationSpeed(orbitControls, isFlatProjection),
      northLocked
    );
  }
}

export function handleKeyDown(
  event: KeyboardEvent,
  oC: OrbitControls,
  isFlatProjection: boolean,
  northLocked = false
) {
  const orbitControls = oC as CustomOrbitControls;
  switch (event.key) {
    case "ArrowUp":
      handleArrowUp(orbitControls, isFlatProjection, northLocked);
      break;
    case "ArrowDown":
      handleArrowDown(orbitControls, isFlatProjection, northLocked);
      break;
    case "ArrowLeft":
      handleArrowLeft(orbitControls, isFlatProjection, northLocked);
      break;
    case "ArrowRight":
      handleArrowRight(orbitControls, isFlatProjection, northLocked);
      break;
    case "+":
      orbitControls._dollyIn(orbitControls._getZoomScale(-ZOOM_STEP));
      break;
    case "-":
      orbitControls._dollyOut(orbitControls._getZoomScale(ZOOM_STEP));
      break;
  }

  event.preventDefault();
}
