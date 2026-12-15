// Pure geometry for dragging within and between vertical lists. Coordinates are viewport pixels,
// as getBoundingClientRect and pointer events report them.

export type Point = { x: number; y: number };
export type Box = { top: number; right: number; bottom: number; left: number };

/** How far outside the first or last item the drop line is drawn. */
const edgeOffset = 4;
/** The widest band along a scroller's edge where auto-scroll starts. */
const scrollEdge = 48;
/** Pixels per animation frame at the very edge. */
const maxScrollSpeed = 16;

/**
 * Where an item dropped at pointer height `y` lands among a list's other items (the dragged item
 * left out): after every item whose vertical midpoint is above the pointer.
 */
export function dropIndex(y: number, items: readonly Box[]): number {
  return items.filter((item) => (item.top + item.bottom) / 2 < y).length;
}

/** The vertical position of the drop line for `index`, given the list's other items. */
export function indicatorOffset(index: number, items: readonly Box[], list: Box): number {
  const before = items[index - 1];
  const after = items[index];
  if (before && after) return (before.bottom + after.top) / 2;
  if (after) return after.top - edgeOffset;
  if (before) return before.bottom + edgeOffset;
  return list.top + edgeOffset;
}

/**
 * A slot list's boundaries apart less than this, in slots, are one: an item drawn on a boundary
 * may measure a rounding error off it.
 */
export const sameBoundary = 0.01;

/** How far down a list of `count` equal slots `y` is, in slots: 2.5 is halfway into the third. */
export function slotPosition(y: number, list: Box, count: number): number {
  return ((y - list.top) / (list.bottom - list.top)) * count;
}

/**
 * In a list split into `count` equal slots from top to bottom, the slot whose top boundary is
 * nearest `y`: where an item whose top edge is at `y` lands. An edge past either end of the list
 * lands on the first or last slot.
 */
export function nearestSlot(y: number, list: Box, count: number): number {
  const slot = Math.round(slotPosition(y, list, count));
  return Math.min(Math.max(slot, 0), count - 1);
}

/**
 * The slot boundary where an item whose top edge is at `top` ends when its bottom edge is dragged
 * to `y`: the boundary nearest `y`, but one whole slot below the top at least, and the list's
 * bottom, boundary `count`, at most.
 */
export function resizedEnd(y: number, top: number, list: Box, count: number): number {
  const shortest = Math.ceil(slotPosition(top, list, count) + 1 - sameBoundary);
  return Math.min(Math.max(Math.round(slotPosition(y, list, count)), shortest), count);
}

/** The vertical position of the top boundary of `slot`. */
export function slotOffset(slot: number, list: Box, count: number): number {
  return list.top + (slot * (list.bottom - list.top)) / count;
}

export function contains(box: Box, point: Point): boolean {
  return point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom;
}

function distance(point: Point, box: Box): number {
  const x = Math.max(box.left - point.x, 0, point.x - box.right);
  const y = Math.max(box.top - point.y, 0, point.y - box.bottom);
  return Math.hypot(x, y);
}

/**
 * The list under the pointer or, in the gap between lists, the nearest one within `maxDistance`.
 * Undefined when the pointer is farther from every list, so a drop there is cancelled.
 */
export function closestList(
  point: Point,
  lists: readonly Box[],
  maxDistance: number,
): number | undefined {
  let closest: number | undefined;
  let closestDistance = maxDistance;
  lists.forEach((list, index) => {
    const listDistance = distance(point, list);
    if (listDistance <= closestDistance) {
      closest = index;
      closestDistance = listDistance;
    }
  });
  return closest;
}

/**
 * Speed for a pointer `distanceToEdge` pixels inside an edge band of `edgeSize`: zero outside the
 * band, rising with the square of the closeness so the start is gentle, and full at the edge.
 */
export function scrollSpeed(distanceToEdge: number, edgeSize: number, maxSpeed: number): number {
  if (distanceToEdge >= edgeSize) return 0;
  const closeness = Math.min(1, (edgeSize - distanceToEdge) / edgeSize);
  return maxSpeed * closeness * closeness;
}

export type ScrollRoom = { up: boolean; down: boolean; left: boolean; right: boolean };

/**
 * How far to scroll a scroller this frame, given its visible `box`. Along each axis the pointer may
 * be a little past the edge (a finger at the screen edge, beside a board inset by page padding),
 * but across that axis it must be within the box: a pointer in the next column scrolls that
 * column, not this one.
 */
export function scrollDelta(point: Point, box: Box, room: ScrollRoom): Point {
  const acrossX = point.x >= box.left && point.x <= box.right;
  const acrossY = point.y >= box.top && point.y <= box.bottom;
  const alongX = point.x >= box.left - scrollEdge && point.x <= box.right + scrollEdge;
  const alongY = point.y >= box.top - scrollEdge && point.y <= box.bottom + scrollEdge;
  // A quarter of the size at most, so the middle of a small scroller never scrolls.
  const edgeY = Math.min(scrollEdge, (box.bottom - box.top) / 4);
  const edgeX = Math.min(scrollEdge, (box.right - box.left) / 4);
  const y = acrossX && alongY;
  const x = acrossY && alongX;
  const down = y && room.down ? scrollSpeed(box.bottom - point.y, edgeY, maxScrollSpeed) : 0;
  const up = y && room.up ? scrollSpeed(point.y - box.top, edgeY, maxScrollSpeed) : 0;
  const right = x && room.right ? scrollSpeed(box.right - point.x, edgeX, maxScrollSpeed) : 0;
  const left = x && room.left ? scrollSpeed(point.x - box.left, edgeX, maxScrollSpeed) : 0;
  return { x: right - left, y: down - up };
}
