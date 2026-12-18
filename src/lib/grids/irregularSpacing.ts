import KDBush from "kdbush";

import { reconcileCoordinateArrays } from "@/lib/data/irregularGridHelpers.ts";

export type TIrregularCoordinates = {
  latitudes: Float32Array;
  longitudes: Float32Array;
  latitudeShape: number[];
  longitudeShape: number[];
};

const NEIGHBORS = 4;
const MAX_LEAF_SIZE = 16;

// A balanced binary tree over the points: node n has the children 2n + 1 and
// 2n + 2, all leaves are on the last level.
type TPointTree = {
  // point ids in tree order: the points of a leaf are next to each other
  ids: ArrayLike<number>;
  // x, y, z on the unit sphere, in tree order. NaN without a position.
  positions: Float64Array;
  firstLeaf: number;
  nodeCount: number;
  // start of each leaf in tree order; it ends where the next one starts
  starts: Uint32Array;
  // per node: lower x, y, z, upper x, y, z
  boxes: Float64Array;
};

function sortPoints(latitudes: Float32Array, longitudes: Float32Array) {
  const index = new KDBush(latitudes.length);
  for (let id = 0; id < latitudes.length; id++) {
    // NaN corrupts the k-d tree. The order does not affect the result.
    index.add(longitudes[id] || 0, latitudes[id] || 0);
  }
  const { ids } = index.finish();
  const positions = new Float64Array(ids.length * 3);
  for (let point = 0; point < ids.length; point++) {
    const lat = (latitudes[ids[point]] * Math.PI) / 180;
    const lon = (longitudes[ids[point]] * Math.PI) / 180;
    positions[point * 3] = Math.cos(lat) * Math.cos(lon);
    positions[point * 3 + 1] = Math.cos(lat) * Math.sin(lon);
    positions[point * 3 + 2] = Math.sin(lat);
  }
  return { ids, positions };
}

function buildPointTree(
  latitudes: Float32Array,
  longitudes: Float32Array
): TPointTree {
  const { ids, positions } = sortPoints(latitudes, longitudes);
  let leafCount = 1;
  while (ids.length / leafCount > MAX_LEAF_SIZE) {
    leafCount *= 2;
  }
  const firstLeaf = leafCount - 1;
  const nodeCount = firstLeaf + leafCount;
  const starts = new Uint32Array(nodeCount + 1);
  const boxes = new Float64Array(nodeCount * 6);

  function extendBox(node: number, corners: Float64Array, offset: number) {
    for (let axis = 0; axis < 3; axis++) {
      const value = corners[offset + axis];
      if (value < boxes[node * 6 + axis]) {
        boxes[node * 6 + axis] = value;
      }
      if (value > boxes[node * 6 + 3 + axis]) {
        boxes[node * 6 + 3 + axis] = value;
      }
    }
  }
  function buildNode(node: number, start: number, end: number) {
    boxes.fill(Infinity, node * 6, node * 6 + 3);
    boxes.fill(-Infinity, node * 6 + 3, node * 6 + 6);
    if (node >= firstLeaf) {
      starts[node] = start;
      starts[node + 1] = end;
      for (let point = start; point < end; point++) {
        extendBox(node, positions, point * 3);
      }
      return;
    }
    const middle = (start + end) >> 1;
    buildNode(2 * node + 1, start, middle);
    buildNode(2 * node + 2, middle, end);
    for (const child of [2 * node + 1, 2 * node + 2]) {
      extendBox(node, boxes, child * 6);
      extendBox(node, boxes, child * 6 + 3);
    }
  }
  buildNode(0, 0, ids.length);
  return { ids, positions, firstLeaf, nodeCount, starts, boxes };
}

/** Distance from a coordinate to an interval, 0 inside of it. */
function distanceToRange(value: number, lower: number, upper: number) {
  if (value < lower) {
    return lower - value;
  }
  return value > upper ? value - upper : 0;
}

/** Finds the distance from a point to its n-th nearest neighbour. */
function createSpacingSearch(tree: TPointTree) {
  const { positions, firstLeaf, starts, boxes } = tree;
  // squared distances, nearest first
  const nearest = new Float64Array(NEIGHBORS);
  const stack: number[] = [];

  function searchLeaf(leaf: number, x: number, y: number, z: number) {
    for (let other = starts[leaf]; other < starts[leaf + 1]; other++) {
      const deltaX = positions[other * 3] - x;
      const deltaY = positions[other * 3 + 1] - y;
      const deltaZ = positions[other * 3 + 2] - z;
      const distance = deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ;
      // Skips the point itself, others at its place and those without one.
      if (!(distance > 0 && distance < nearest[NEIGHBORS - 1])) {
        continue;
      }
      let rank = NEIGHBORS - 1;
      while (rank > 0 && nearest[rank - 1] > distance) {
        nearest[rank] = nearest[rank - 1];
        rank--;
      }
      nearest[rank] = distance;
    }
  }

  return function findSpacing(point: number, ownLeaf: number) {
    const x = positions[point * 3];
    const y = positions[point * 3 + 1];
    const z = positions[point * 3 + 2];
    nearest.fill(Infinity);
    // The own leaf first: its points rule out most of the other leaves.
    searchLeaf(ownLeaf, x, y, z);
    stack.push(0);
    while (stack.length > 0) {
      const node = stack.pop()!;
      const box = node * 6;
      const deltaX = distanceToRange(x, boxes[box], boxes[box + 3]);
      const deltaY = distanceToRange(y, boxes[box + 1], boxes[box + 4]);
      const deltaZ = distanceToRange(z, boxes[box + 2], boxes[box + 5]);
      const distance = deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ;
      if (node === ownLeaf || distance >= nearest[NEIGHBORS - 1]) {
        continue;
      }
      if (node >= firstLeaf) {
        searchLeaf(node, x, y, z);
      } else {
        stack.push(2 * node + 1, 2 * node + 2);
      }
    }
    return Math.sqrt(nearest[NEIGHBORS - 1]);
  };
}

function isSamePosition(positions: Float64Array, a: number, b: number) {
  return (
    positions[a * 3] === positions[b * 3] &&
    positions[a * 3 + 1] === positions[b * 3 + 1] &&
    positions[a * 3 + 2] === positions[b * 3 + 2]
  );
}

/** Per point id; Infinity for points without neighbours or a position. */
function computeSpacings(tree: TPointTree) {
  const { ids, positions, firstLeaf, nodeCount, starts } = tree;
  const findSpacing = createSpacingSearch(tree);
  const spacings = new Float32Array(ids.length).fill(Infinity);
  for (let leaf = firstLeaf; leaf < nodeCount; leaf++) {
    for (let point = starts[leaf]; point < starts[leaf + 1]; point++) {
      if (Number.isNaN(positions[point * 3])) {
        continue;
      }
      // Repeated observations at one station would each search past all others.
      spacings[ids[point]] =
        point > 0 && isSamePosition(positions, point, point - 1)
          ? spacings[ids[point - 1]]
          : findSpacing(point, leaf);
    }
  }
  return spacings;
}

/** Half of the area covered by the points has at most this spacing. */
function getTypicalSpacing(spacings: Float32Array) {
  const sorted = spacings.filter(Number.isFinite).sort();
  const totalArea = sorted.reduce((sum, spacing) => sum + spacing ** 2, 0);
  let area = 0;
  for (const spacing of sorted) {
    area += spacing ** 2;
    if (area >= totalArea / 2) {
      return spacing;
    }
  }
  return Infinity;
}

/**
 * Local point spacing (the inverse of the point density) for each point,
 * relative to the spacing typical for most of the area: 1 there and in sparser
 * regions, towards 0 in dense ones.
 */
export function computeRelativeSpacing(
  coordinates: TIrregularCoordinates,
  pointCount: number
) {
  const { latitudes, longitudes } = reconcileCoordinateArrays(
    coordinates.latitudes,
    coordinates.longitudes,
    coordinates.latitudeShape,
    coordinates.longitudeShape,
    pointCount
  );
  const spacings = computeSpacings(buildPointTree(latitudes, longitudes));
  const typicalSpacing = getTypicalSpacing(spacings);
  return spacings.map((spacing) =>
    Number.isFinite(spacing) ? Math.min(1, spacing / typicalSpacing) : 1
  );
}
