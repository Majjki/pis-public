import { describe, expect, it } from '../test-support/expect.ts';
import {
  type Box,
  closestList,
  contains,
  dropIndex,
  indicatorOffset,
  nearestSlot,
  resizedEnd,
  scrollDelta,
  scrollSpeed,
  slotOffset,
} from './geometry.ts';

function box(top: number, bottom: number, left = 0, right = 200): Box {
  return { top, bottom, left, right };
}

// Three cards, 40 px tall with 10 px between them: midpoints at 20, 70 and 120.
const cards = [box(0, 40), box(50, 90), box(100, 140)];

describe('dropIndex', () => {
  it('lands before the first card above its midpoint', () => {
    expect(dropIndex(5, cards)).toBe(0);
    expect(dropIndex(19, cards)).toBe(0);
  });

  it('lands after each card whose midpoint the pointer has passed', () => {
    expect(dropIndex(21, cards)).toBe(1);
    expect(dropIndex(95, cards)).toBe(2);
    expect(dropIndex(121, cards)).toBe(3);
  });

  it('lands at the end below the last card and at the start of an empty list', () => {
    expect(dropIndex(500, cards)).toBe(3);
    expect(dropIndex(500, [])).toBe(0);
  });
});

describe('indicatorOffset', () => {
  it('puts the line in the middle of the gap between two cards', () => {
    expect(indicatorOffset(1, cards, box(0, 400))).toBe(45);
    expect(indicatorOffset(2, cards, box(0, 400))).toBe(95);
  });

  it('puts the line just outside the first and the last card', () => {
    expect(indicatorOffset(0, cards, box(0, 400))).toBe(-4);
    expect(indicatorOffset(3, cards, box(0, 400))).toBe(144);
  });

  it('puts the line at the top of an empty list', () => {
    expect(indicatorOffset(0, [], box(300, 400))).toBe(304);
  });
});

// A day of 96 quarter-hour slots, 14 px each, starting 100 px down the viewport.
const day = box(100, 100 + 96 * 14);

describe('nearestSlot', () => {
  it('snaps to the slot boundary nearest the top edge', () => {
    expect(nearestSlot(100, day, 96)).toBe(0);
    expect(nearestSlot(100 + 14 * 72 + 6, day, 96)).toBe(72);
    expect(nearestSlot(100 + 14 * 72 + 8, day, 96)).toBe(73);
  });

  it('keeps a top edge above or below the list on its first or last slot', () => {
    expect(nearestSlot(40, day, 96)).toBe(0);
    expect(nearestSlot(100 + 14 * 96, day, 96)).toBe(95);
    expect(nearestSlot(5000, day, 96)).toBe(95);
  });
});

describe('resizedEnd', () => {
  // A plan starting at 18:00, slot 72.
  const top = 100 + 14 * 72;

  it('snaps the bottom edge to the nearest slot boundary', () => {
    expect(resizedEnd(100 + 14 * 76 + 6, top, day, 96)).toBe(76);
    expect(resizedEnd(100 + 14 * 76 + 8, top, day, 96)).toBe(77);
  });

  it('keeps the item at least one slot long', () => {
    expect(resizedEnd(top, top, day, 96)).toBe(73);
    expect(resizedEnd(0, top, day, 96)).toBe(73);
  });

  it('ends an item that starts between boundaries a whole slot after its start, or later', () => {
    // 18:07: 18:22 is a slot later, and the first boundary after it is 18:30.
    expect(resizedEnd(top, 100 + 14 * (72 + 7 / 15), day, 96)).toBe(74);
  });

  it('reads a top edge a rounding error off a boundary as on it', () => {
    expect(resizedEnd(top, top + 0.001, day, 96)).toBe(73);
    expect(resizedEnd(top, top - 0.001, day, 96)).toBe(73);
  });

  it('ends the item at the list’s bottom at the latest', () => {
    expect(resizedEnd(5000, top, day, 96)).toBe(96);
    expect(resizedEnd(5000, 100 + 14 * 95.5, day, 96)).toBe(96);
  });
});

describe('slotOffset', () => {
  it('is the top edge of the slot', () => {
    expect(slotOffset(0, day, 96)).toBe(100);
    expect(slotOffset(72, day, 96)).toBe(100 + 14 * 72);
  });
});

describe('contains', () => {
  it('holds a point inside the box or on its edge, and none outside', () => {
    expect(contains(box(0, 40), { x: 100, y: 20 })).toBe(true);
    expect(contains(box(0, 40), { x: 200, y: 40 })).toBe(true);
    expect(contains(box(0, 40), { x: 100, y: 41 })).toBe(false);
    expect(contains(box(0, 40), { x: 201, y: 20 })).toBe(false);
  });
});

describe('closestList', () => {
  // Two columns, 200 px wide with a 16 px gap.
  const lists = [box(0, 600, 0, 200), box(0, 600, 216, 416)];

  it('picks the list under the pointer', () => {
    expect(closestList({ x: 100, y: 300 }, lists, 32)).toBe(0);
    expect(closestList({ x: 300, y: 300 }, lists, 32)).toBe(1);
  });

  it('picks the nearer list when the pointer is in the gap between them', () => {
    expect(closestList({ x: 205, y: 300 }, lists, 32)).toBe(0);
    expect(closestList({ x: 212, y: 300 }, lists, 32)).toBe(1);
  });

  it('picks no list when the pointer is farther than the limit from all of them', () => {
    expect(closestList({ x: 600, y: 300 }, lists, 32)).toBeUndefined();
    expect(closestList({ x: 100, y: 700 }, lists, 32)).toBeUndefined();
  });
});

describe('scrollSpeed', () => {
  it('does not scroll outside the edge zone', () => {
    expect(scrollSpeed(48, 48, 20)).toBe(0);
    expect(scrollSpeed(200, 48, 20)).toBe(0);
  });

  it('scrolls faster the closer the pointer is to the edge', () => {
    const far = scrollSpeed(40, 48, 20);
    const near = scrollSpeed(10, 48, 20);
    expect(far).toBeGreaterThan(0);
    expect(near).toBeGreaterThan(far);
  });

  it('scrolls at full speed at or past the edge', () => {
    expect(scrollSpeed(0, 48, 20)).toBe(20);
    expect(scrollSpeed(-30, 48, 20)).toBe(20);
  });
});

describe('scrollDelta', () => {
  const scroller = box(100, 500, 0, 300);
  const everyWay = { up: true, down: true, left: true, right: true };

  it('scrolls down near the bottom edge and up near the top edge', () => {
    expect(scrollDelta({ x: 150, y: 495 }, scroller, everyWay).y).toBeGreaterThan(0);
    expect(scrollDelta({ x: 150, y: 105 }, scroller, everyWay).y).toBeLessThan(0);
  });

  it('scrolls sideways near the left and right edges', () => {
    expect(scrollDelta({ x: 295, y: 300 }, scroller, everyWay).x).toBeGreaterThan(0);
    expect(scrollDelta({ x: 5, y: 300 }, scroller, everyWay).x).toBeLessThan(0);
  });

  it('does not scroll in the middle or in a direction that is already at its end', () => {
    expect(scrollDelta({ x: 150, y: 300 }, scroller, everyWay)).toEqual({ x: 0, y: 0 });
    expect(scrollDelta({ x: 150, y: 495 }, scroller, { ...everyWay, down: false }).y).toBe(0);
  });

  it('keeps scrolling, at full speed, with the pointer just past an edge', () => {
    // A board inset by page padding: the finger rests at the screen edge, outside the board.
    expect(scrollDelta({ x: 320, y: 300 }, scroller, everyWay).x).toBe(16);
    expect(scrollDelta({ x: 150, y: 520 }, scroller, everyWay).y).toBe(16);
  });

  it('ignores a pointer beside the scroller or far past its edge', () => {
    // Beside it: in the next column, whose own list should scroll instead.
    expect(scrollDelta({ x: 320, y: 495 }, scroller, everyWay).y).toBe(0);
    expect(scrollDelta({ x: 150, y: 600 }, scroller, everyWay)).toEqual({ x: 0, y: 0 });
  });

  it('shrinks the edge zone for a small scroller, so its middle never scrolls', () => {
    // 30 px from the bottom: inside a 48 px band, outside this 80 px scroller's 20 px band.
    const small = box(0, 80, 0, 300);
    expect(scrollDelta({ x: 150, y: 50 }, small, everyWay).y).toBe(0);
    expect(scrollDelta({ x: 150, y: 75 }, small, everyWay).y).toBeGreaterThan(0);
  });
});
