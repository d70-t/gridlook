import {
  MathUtils,
  Quaternion,
  Raycaster,
  Sphere,
  Vector3,
  type Camera,
  type PerspectiveCamera,
  type Vector2,
} from "three";

import { getVisibleVerticalSpan } from "./cameraSettings.ts";

import { degToRad, radToDeg } from "@/utils/angles.ts";

/*
 * The globe camera is a rigid rotation about the globe's centre plus an
 * altitude: every move turns its position and its up vector together and
 * then looks at the centre. Nothing keeps north up, unless a move is told
 * that the view is locked north up: it then keeps north up and stops at the
 * poles instead of crossing them.
 */

/** The point below a globe camera and which way up it is seen, in degrees. */
export type TGlobeView = {
  lat: number;
  lon: number;
  // compass direction of screen-up at that point, clockwise from north
  bearing: number;
};

const CENTRE = new Vector3();
const GLOBE = new Sphere(CENTRE, 1);
const raycaster = new Raycaster();

/**
 * The directions north and east at a point of the globe (radians). At a
 * pole, where there are none, those of the meridian `lon` running into it:
 * that is what lets lat/lon/bearing describe every view.
 */
function northAndEast(lat: number, lon: number) {
  return {
    north: new Vector3(
      -Math.sin(lat) * Math.cos(lon),
      -Math.sin(lat) * Math.sin(lon),
      Math.cos(lat)
    ),
    east: new Vector3(-Math.sin(lon), Math.cos(lon), 0),
  };
}

function isAbovePole(camera: Camera) {
  const { x, y, z } = camera.position;
  return Math.hypot(x, y) <= 1e-9 * Math.abs(z);
}

export function getGlobeView(camera: Camera): TGlobeView {
  const { x, y, z } = camera.position;
  const lat = Math.atan2(z, Math.hypot(x, y));
  // Straight above a pole the position has no longitude, only rounding
  // noise. The view is then given as north up along the meridian it has up
  // the screen (down, above the north pole).
  const lon = isAbovePole(camera)
    ? Math.atan2(-Math.sign(z) * camera.up.y, -Math.sign(z) * camera.up.x)
    : Math.atan2(y, x);
  const { north, east } = northAndEast(lat, lon);
  const bearing = Math.atan2(camera.up.dot(east), camera.up.dot(north));
  return {
    lat: radToDeg(lat),
    lon: radToDeg(lon),
    bearing: (radToDeg(bearing) + 360) % 360,
  };
}

/** Place the camera; what `view` leaves out stays as the camera has it. */
export function setGlobeView(
  camera: Camera,
  view: Partial<TGlobeView>,
  distance = camera.position.length()
) {
  const { lat, lon, bearing } = { ...getGlobeView(camera), ...view };
  const latRad = degToRad(lat);
  const lonRad = degToRad(lon);
  const bearingRad = degToRad(bearing);
  const { north, east } = northAndEast(latRad, lonRad);
  camera.position
    .set(
      Math.cos(latRad) * Math.cos(lonRad),
      Math.cos(latRad) * Math.sin(lonRad),
      Math.sin(latRad)
    )
    .multiplyScalar(distance);
  camera.up
    .copy(north)
    .multiplyScalar(Math.cos(bearingRad))
    .addScaledVector(east, Math.sin(bearingRad));
  camera.lookAt(CENTRE);
}

/**
 * Turn the view about the point below the camera until north is up. Straight
 * above a pole every way up is north up; there the view is turned as maps of
 * the poles have it, the prime meridian down the screen at the north pole
 * and up it at the south.
 */
export function turnGlobeNorthUp(camera: Camera) {
  setGlobeView(
    camera,
    isAbovePole(camera) ? { lon: 0, bearing: 0 } : { bearing: 0 }
  );
}

/** A bearing as the URL and the compass give it: hundredths, in [0, 360). */
export function roundBearing(bearing: number) {
  return (Math.round(bearing * 100) / 100) % 360;
}

/** Turn the camera about the globe's centre. */
function turnGlobe(camera: Camera, turn: Quaternion) {
  camera.position.applyQuaternion(turn);
  camera.up.applyQuaternion(turn);
  camera.lookAt(CENTRE);
}

/**
 * Move a camera locked north up north and east by angles in radians, as far
 * as the poles: the same step of longitude at every latitude, as
 * OrbitControls took it.
 */
function moveGlobeNorthUp(camera: Camera, north: number, east: number) {
  const { lat, lon } = getGlobeView(camera);
  setGlobeView(camera, {
    lat: MathUtils.clamp(lat + radToDeg(north), -90, 90),
    lon: lon + radToDeg(east),
    bearing: 0,
  });
}

/**
 * Turn the camera about `turn`, by its length in radians. Locked north up
 * only by the parts of the turn that keep it so: the one about the globe's
 * axis and the one about the east of the camera.
 */
export function turnGlobeBy(
  camera: Camera,
  turn: Vector3,
  northLocked = false
) {
  if (northLocked) {
    const { lon } = getGlobeView(camera);
    const { east } = northAndEast(0, degToRad(lon));
    moveGlobeNorthUp(camera, -turn.dot(east), turn.z);
    return;
  }
  turnGlobe(
    camera,
    new Quaternion().setFromAxisAngle(turn.clone().normalize(), turn.length())
  );
}

/**
 * The turn, as `turnGlobeBy` takes it, between two camera quaternions: the
 * shorter way round, as a quaternion and its negative are the same rotation
 * and `lookAt` gives either.
 */
export function turnBetween(before: Quaternion, after: Quaternion) {
  const { x, y, z, w } = after.clone().multiply(before.clone().invert());
  const turn = new Vector3(x, y, z).multiplyScalar(w < 0 ? -1 : 1);
  const sine = turn.length();
  return turn.multiplyScalar(
    sine && (2 * Math.atan2(sine, Math.abs(w))) / sine
  );
}

/**
 * Turn the camera about the screen's axes: a positive angle about the one
 * to the right moves the camera down the screen, about the one up, to the
 * right. Locked north up the angles are steps of latitude and longitude
 * that way instead.
 */
export function turnGlobeAboutScreen(
  camera: Camera,
  aboutRight: number,
  aboutUp: number,
  northLocked = false
) {
  if (northLocked) {
    moveGlobeNorthUp(camera, -aboutRight, aboutUp);
    return;
  }
  turnGlobeBy(
    camera,
    new Vector3(aboutRight, aboutUp, 0).applyQuaternion(camera.quaternion)
  );
}

/** The point of the globe under `cursor` (normalised device coordinates). */
export function globePointAt(camera: Camera, cursor: Vector2) {
  camera.updateMatrixWorld();
  raycaster.setFromCamera(cursor, camera);
  return (
    raycaster.ray.intersectSphere(GLOBE, new Vector3())?.normalize() ?? null
  );
}

// A locked view keeps a point under the cursor only where that turns the
// camera by no more than this many times the angle between the point and
// the one under the cursor, which is what the turn of a free view would be.
// Next to a pole the turn that keeps the point there has no such bound: the
// longitude of a point beside the pole changes by any amount within a pixel.
const NORTH_HOLD_TURNS = 4;

/**
 * Move a camera locked north up so that `point` of the globe is seen where
 * `under` is. False, and no move, where no view on this side of the poles
 * has it there or the turn to the one that has is out of proportion.
 */
function holdGlobePointNorthUp(camera: Camera, point: Vector3, under: Vector3) {
  // The point under the cursor in the camera's frame (x right, y up, z out
  // of the globe) is the same wherever the camera is at this altitude. North
  // up those axes are east, north and the camera's direction, which gives
  // the latitude from the point's z and then the longitude.
  const q = under.clone().applyQuaternion(camera.quaternion.clone().invert());
  const reach = Math.hypot(q.y, q.z);
  if (Math.abs(point.z) > reach) {
    return false;
  }
  const off = Math.acos(point.z / reach);
  const from = getGlobeView(camera);
  // the turn allowed, and a little for the rounding of a point held still
  let turn = NORTH_HOLD_TURNS * point.angleTo(under) + 1e-6;
  let held = false;
  // Two latitudes have the point there, one with it on the camera's side of
  // the pole and one with it beyond the pole: the nearer view is the one the
  // camera is at, so that a point grabbed beyond the pole stays there.
  for (const angle of [
    Math.atan2(q.z, q.y) - off,
    Math.atan2(q.z, q.y) + off,
  ]) {
    const lat = Math.atan2(Math.sin(angle), Math.cos(angle));
    // a point at a pole is under the cursor at every longitude
    const lon =
      Math.hypot(point.x, point.y) > 1e-9
        ? radToDeg(
            Math.atan2(point.y, point.x) -
              Math.atan2(q.x, q.z * Math.cos(lat) - q.y * Math.sin(lat))
          )
        : from.lon;
    // no less than the turn of the camera, and beyond a pole there is none
    const needed =
      Math.abs(lat) > Math.PI / 2
        ? Infinity
        : Math.abs(lat - degToRad(from.lat)) +
          degToRad(
            Math.abs(MathUtils.euclideanModulo(lon - from.lon + 180, 360) - 180)
          );
    if (needed <= turn) {
      turn = needed;
      held = true;
      setGlobeView(camera, { lat: radToDeg(lat), lon, bearing: 0 });
    }
  }
  return held;
}

/**
 * Turn the camera the shortest way that brings `point` of the globe under
 * `cursor`; locked north up, the way that keeps it so. False where the point
 * is not under the cursor after it, which turns nothing: with the cursor off
 * the globe, and where a locked view cannot keep it there next to a pole.
 */
export function holdGlobePoint(
  camera: Camera,
  point: Vector3,
  cursor: Vector2,
  northLocked = false
) {
  const under = globePointAt(camera, cursor);
  if (under && northLocked) {
    return holdGlobePointNorthUp(camera, point, under);
  }
  if (under) {
    turnGlobe(camera, new Quaternion().setFromUnitVectors(under, point));
  }
  return under !== null;
}

/**
 * One pointer move of a drag, from `from` to `to`: `grabbed`, the point of
 * the globe taken hold of, stays under the pointer. With the pointer off the
 * globe the drag turns it as a grab in the middle of the view would, by at
 * most a full turn per height of the view, and lets go: the point the
 * pointer comes back onto is grabbed anew, so nothing jumps. Returns the
 * point held from here on. Locked north up the drag keeps it so; where it
 * cannot keep the grabbed point next to a pole (see holdGlobePoint) it turns
 * the globe as off it, in steps of latitude and longitude, and the point
 * then under the pointer is held from there.
 */
export function dragGlobe(
  camera: PerspectiveCamera,
  grabbed: Vector3 | null,
  from: Vector2,
  to: Vector2,
  northLocked = false
) {
  if (grabbed && holdGlobePoint(camera, grabbed, to, northLocked)) {
    return grabbed;
  }
  if (grabbed || !globePointAt(camera, to)) {
    const turnPerHeight = Math.min(
      2 * Math.PI,
      getVisibleVerticalSpan(camera.position.length() - 1, camera.fov)
    );
    turnGlobeAboutScreen(
      camera,
      ((to.y - from.y) * turnPerHeight) / 2,
      ((from.x - to.x) * camera.aspect * turnPerHeight) / 2,
      northLocked
    );
  }
  return globePointAt(camera, to);
}

// The camera follows a drag with a lag of this many seconds: the time it
// takes to come within 1/e of where the drag has it. The damping of
// OrbitControls it replaces (dampingFactor 0.08 a frame, at 60 frames a
// second) lagged by 0.2 s.
const FOLLOW_SECONDS = 0.1;
// The camera is there once it is off by less than this share of its
// altitude: about a hundredth of a pixel.
const FOLLOW_REST = 1e-6;

/**
 * One frame, `seconds` long, of the camera following `target`: a camera at
 * the same altitude that the drag moves. It covers a share of the way left
 * that depends on the time only, so a drag is drawn smoothly however
 * unevenly the pointer moves and the frames come, and it goes on from a
 * flick until it catches up, as OrbitControls did with damping. Locked north
 * up it goes by latitude and longitude, which keeps it so, and turns north up
 * if it is not yet. Returns whether the camera is there.
 */
export function followGlobe(
  camera: Camera,
  target: Camera,
  seconds: number,
  northLocked = false
) {
  const turn = turnBetween(camera.quaternion, target.quaternion);
  const share =
    turn.length() < (camera.position.length() - 1) * FOLLOW_REST
      ? 1
      : 1 - Math.exp(-seconds / FOLLOW_SECONDS);
  if (northLocked) {
    const from = getGlobeView(camera);
    const to = getGlobeView(target);
    // the shorter way round
    const angle = (a: number, b: number) =>
      a + (MathUtils.euclideanModulo(b - a + 180, 360) - 180) * share;
    // the target is north up; the camera turns so too, just after the lock
    setGlobeView(camera, {
      lat: from.lat + (to.lat - from.lat) * share,
      lon: angle(from.lon, to.lon),
      bearing: angle(from.bearing, to.bearing),
    });
  } else {
    turnGlobeBy(camera, turn.multiplyScalar(share));
  }
  return share === 1;
}
