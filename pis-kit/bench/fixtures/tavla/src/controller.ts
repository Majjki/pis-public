import {
  type Box,
  closestList,
  contains,
  dropIndex,
  indicatorOffset,
  nearestSlot,
  type Point,
  resizedEnd,
  type ScrollRoom,
  scrollDelta,
  slotOffset,
} from './geometry.ts';
import { type KeyboardTarget, keyboardTarget } from './keyboard.ts';

/**
 * How a list places its items, and so what a drop's index means:
 * - `ordered`: the app keeps the items in the order the user gives them; the index is a place
 *   among them, and a line shows where the item will land.
 * - `unordered`: the app orders the items itself; only the list counts, and the index is always 0.
 * - `slots`: the list's height is split into `count` equal slots from top to bottom, such as the
 *   quarter hours of a day; the index is the slot at the dragged item's top edge. A line shows the
 *   slot's top, named by `slotLabel` («18:15»). Give the list no padding, so the slots fill it.
 */
export type ListLayout =
  | { kind: 'ordered' }
  | { kind: 'unordered' }
  | { kind: 'slots'; count: number; slotLabel: (slot: number) => string };

const orderedLayout: ListLayout = { kind: 'ordered' };

/**
 * A place in a list. In an ordered list `index` counts the list's items without the dragged one;
 * in a slot list it is the slot; in an unordered list it is 0.
 */
export type ListPosition = { listId: string; index: number };

/** What a drop asks the app to do: take the item out of `from` and put it in at `to`. */
export type Move = { itemId: string; from: ListPosition; to: ListPosition };

/**
 * What a drag of an item's bottom edge asks the app to do: end the item at the slot boundary `end`
 * of its slot list, counted from the list's top. An item that ends where slot 3 starts has `end` 3;
 * one that ends at the list's bottom has the layout's `count`.
 */
export type Resize = { itemId: string; listId: string; end: number };

/**
 * A drop position as a screen reader user hears it: «Ferdig», 2 of 5; «Uplanlagt»; «tirsdag» at
 * 18:15.
 */
export type SpokenPosition =
  | { kind: 'ordered'; listLabel: string; position: number; total: number }
  | { kind: 'unordered'; listLabel: string }
  | { kind: 'slots'; listLabel: string; slotLabel: string };

/** Texts read by screen readers. The app supplies them, in its own language. */
export type DragTexts = {
  /** How to drag with the keyboard; the description of every drag handle. */
  instructions: string;
  pickedUp: (item: string, at: SpokenPosition) => string;
  /** Only keyboard drags move step by step, and they stay in ordered lists. */
  movedTo: (item: string, to: Extract<SpokenPosition, { kind: 'ordered' }>) => string;
  dropped: (item: string, at: SpokenPosition) => string;
  cancelled: (item: string) => string;
};

export type DragOptions = {
  onMove: (move: Move) => void;
  onResize?: (resize: Resize) => void;
  onDraggingChange?: (dragging: boolean) => void;
  texts: DragTexts;
};

type Registered = { label: string; element: HTMLElement };
type Item = { listId: string; element: HTMLElement };

/** A press on an item moves it; a press on its resize handle moves its bottom edge. */
type PointerAction = 'move' | 'resize';

type PointerStart = { pointerId: number; pointerType: string; start: Point };

/** What every drag by mouse, pen or finger keeps track of. */
type PointerDrag = {
  pointer: Point;
  pointerId: number;
  pointerType: string;
  scrollers: HTMLElement[];
  frame: number;
};

type Session =
  | ({ phase: 'pending'; itemId: string; action: PointerAction; timer?: number } & PointerStart)
  | ({
      phase: 'pointer';
      itemId: string;
      origin: ListPosition;
      target: ListPosition | undefined;
      preview: HTMLElement;
      previewOffset: Point;
    } & PointerDrag)
  | ({
      phase: 'resize';
      itemId: string;
      listId: string;
      /** The slot boundary nearest the edge as drawn when the drag started. */
      start: number;
      /** Whether the edge has been on another boundary; a hold or a wiggle reports nothing. */
      moved: boolean;
      /** The slot boundary the item will end at. */
      target: number;
      /** How far the item's bottom edge is below the pointer. */
      edgeOffset: number;
    } & PointerDrag)
  | {
      phase: 'keyboard';
      itemId: string;
      origin: ListPosition;
      target: ListPosition;
    };

/** The parts of a keyboard event the controller reads; React's and the DOM's both fit. */
export type KeyInput = {
  key: string;
  repeat: boolean;
  target: EventTarget | null;
  currentTarget: EventTarget | null;
  preventDefault: () => void;
  stopPropagation: () => void;
};

/** Mouse and pen: a press becomes a drag after this many pixels, so a click stays a click. */
const pointerThreshold = 4;
/** Touch: a press becomes a drag after this hold, so a swipe still scrolls. */
const touchHoldMilliseconds = 250;
/** Touch: moving farther than this during the hold is a scroll, not a drag. */
const touchTolerance = 8;
/** In the gap between lists, the nearest list within this distance takes the drop. */
const listReach = 32;
const returnMilliseconds = 150;

const editableSelector =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

function boxOf(element: Element): Box {
  const { top, right, bottom, left } = element.getBoundingClientRect();
  return { top, right, bottom, left };
}

/** The element's box inside its padding, where its items are. */
function contentBox(element: HTMLElement): Box {
  const box = boxOf(element);
  const style = getComputedStyle(element);
  return {
    top: box.top + element.clientTop + Number.parseFloat(style.paddingTop),
    left: box.left + element.clientLeft + Number.parseFloat(style.paddingLeft),
    right:
      box.left + element.clientLeft + element.clientWidth - Number.parseFloat(style.paddingRight),
    bottom: box.bottom,
  };
}

function documentOrder(a: { element: Element }, b: { element: Element }): number {
  return a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}

function samePosition(a: ListPosition, b: ListPosition): boolean {
  return a.listId === b.listId && a.index === b.index;
}

function keyboardHandleOf(element: HTMLElement): HTMLElement | null {
  const selector = '[data-drag-keyboard-handle]';
  return element.matches(selector) ? element : element.querySelector<HTMLElement>(selector);
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Scrollable ancestors of the lists, innermost first, then the page itself. */
function scrollersAround(lists: readonly HTMLElement[]): HTMLElement[] {
  const found = new Map<HTMLElement, number>();
  for (const list of lists) {
    let depth = 0;
    for (let element: HTMLElement | null = list; element; element = element.parentElement) {
      depth += 1;
      if (element === document.body || element === document.documentElement) break;
      const style = getComputedStyle(element);
      const scrolls = /(auto|scroll|overlay)/.test(style.overflowX + style.overflowY);
      if (scrolls && !found.has(element)) found.set(element, depth);
    }
  }
  // Depth counts up from the list, so the innermost scroller has the smallest.
  const inner = [...found].sort((a, b) => a[1] - b[1]).map(([element]) => element);
  const page = document.scrollingElement;
  return page instanceof HTMLElement ? [...inner, page] : inner;
}

function visibleBox(scroller: HTMLElement): Box {
  if (scroller === document.scrollingElement) {
    const root = document.documentElement;
    return { top: 0, left: 0, right: root.clientWidth, bottom: root.clientHeight };
  }
  return boxOf(scroller);
}

function scrollRoom(scroller: HTMLElement): ScrollRoom {
  return {
    up: scroller.scrollTop > 0,
    down: scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1,
    left: scroller.scrollLeft > 0,
    right: scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1,
  };
}

/**
 * Runs drags for one group of lists. It works on the DOM directly: a drag changes nothing in the
 * app's state until the drop, when `onMove` reports the move and the app reorders its own data.
 */
export class DragController {
  private readonly items = new Map<string, Item>();
  private readonly lists = new Map<string, Registered>();
  private readonly listLayouts = new Map<string, ListLayout>();
  private session: Session | undefined;
  private options: DragOptions | undefined;
  private indicator: HTMLElement | null = null;
  private liveRegion: HTMLElement | null = null;
  private previewClass = '';
  /** The item whose handle gets focus once it is shown in `listId`, after a keyboard drop. */
  private focusAfterDrop: { itemId: string; listId: string } | undefined;
  private readonly itemLabels = new Map<string, string>();
  private restoreStyles: (() => void) | undefined;

  configure(options: DragOptions, previewClass: string): void {
    this.options = options;
    this.previewClass = previewClass;
  }

  setIndicator = (element: HTMLElement | null): void => {
    this.indicator = element;
  };

  setLiveRegion = (element: HTMLElement | null): void => {
    this.liveRegion = element;
  };

  registerList(id: string, label: string, element: HTMLElement): void {
    this.lists.set(id, { label, element });
  }

  unregisterList(id: string, element: HTMLElement): void {
    if (this.lists.get(id)?.element === element) this.lists.delete(id);
  }

  /** Kept apart from the registration, as labels are, so a new layout doesn't end a drag. */
  setListLayout(id: string, layout: ListLayout): void {
    this.listLayouts.set(id, layout);
  }

  deleteListLayout(id: string, layout: ListLayout): void {
    if (this.listLayouts.get(id) === layout) this.listLayouts.delete(id);
  }

  private layoutOf(listId: string): ListLayout {
    return this.listLayouts.get(listId) ?? orderedLayout;
  }

  registerItem(id: string, listId: string, element: HTMLElement): void {
    this.items.set(id, { listId, element });
    // Blocks the page from scrolling under a touch drag. It has to be in place before the finger
    // lands: the browser decides at touchstart whether it may scroll without asking the page.
    element.addEventListener('touchmove', this.blockTouchScroll, { passive: false });
    element.addEventListener('dragstart', this.blockNativeDrag);
    // An item that moved to another list is a new element; give it the focus the old one had.
    if (this.focusAfterDrop?.itemId === id) this.restoreFocus();
  }

  /** Kept apart from the registration, so a renamed item doesn't end its own drag. */
  setItemLabel(id: string, label: string): void {
    this.itemLabels.set(id, label);
  }

  deleteItemLabel(id: string, label: string): void {
    if (this.itemLabels.get(id) === label) this.itemLabels.delete(id);
  }

  unregisterItem(id: string, element: HTMLElement): void {
    element.removeEventListener('touchmove', this.blockTouchScroll);
    element.removeEventListener('dragstart', this.blockNativeDrag);
    if (this.items.get(id)?.element !== element) return;
    this.items.delete(id);
    if (this.session?.itemId === id) this.cancel();
  }

  /** Ends any drag without moving anything, as when the lists unmount. */
  dispose(): void {
    if (this.session) this.cancel();
  }

  pointerDown(itemId: string, event: PointerEvent): void {
    this.press(itemId, event, 'move');
  }

  /** A press on an item's resize handle. Only an item in a slot list has an end to move. */
  resizePointerDown(itemId: string, event: PointerEvent): void {
    const item = this.items.get(itemId);
    if (item && this.layoutOf(item.listId).kind === 'slots') this.press(itemId, event, 'resize');
  }

  private press(itemId: string, event: PointerEvent, action: PointerAction): void {
    if (this.session || !event.isPrimary || event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest(editableSelector)) return;
    this.session = {
      phase: 'pending',
      itemId,
      action,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      start: { x: event.clientX, y: event.clientY },
    };
    if (event.pointerType === 'touch') {
      const point = { x: event.clientX, y: event.clientY };
      this.session.timer = window.setTimeout(() => this.startPointer(point), touchHoldMilliseconds);
    }
    window.addEventListener('pointermove', this.onPointerMove, true);
    window.addEventListener('pointerup', this.onPointerUp, true);
    window.addEventListener('pointercancel', this.onPointerCancel, true);
    window.addEventListener('contextmenu', this.onContextMenu, true);
  }

  keyDown(itemId: string, event: KeyInput): void {
    const session = this.session;
    if (!session) {
      // Only the handle itself: Enter on a link inside it still opens the link.
      const onHandle = event.target === event.currentTarget;
      if (onHandle && !event.repeat && (event.key === ' ' || event.key === 'Enter')) {
        event.preventDefault();
        this.startKeyboard(itemId);
      }
      return;
    }
    if (session.phase !== 'keyboard' || session.itemId !== itemId) return;
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      if (!event.repeat) this.drop();
    } else if (event.key === 'Escape') {
      // Stopped so that a dialog around the lists doesn't close too.
      event.preventDefault();
      event.stopPropagation();
      this.cancel();
    } else {
      const lists = this.keyboardLists();
      const current: KeyboardTarget = {
        list: lists.findIndex((list) => list.id === session.target.listId),
        index: session.target.index,
      };
      const counts = lists.map((list) => this.itemsIn(list.id, itemId).length);
      const next = keyboardTarget(event.key, current, counts);
      const list = next && lists[next.list];
      if (!next || !list) return;
      event.preventDefault();
      session.target = { listId: list.id, index: next.index };
      this.revealTarget(session.target, itemId);
      this.showTarget(session.origin, session.target, itemId);
      this.announce('movedTo', itemId, session.target);
    }
  }

  /** Focus left the handle during a keyboard drag, for example with Tab. */
  blur(itemId: string): void {
    if (this.session?.phase === 'keyboard' && this.session.itemId === itemId) this.cancel();
  }

  /** Lists on screen; a hidden one, such as in a closed <details>, has an empty box at 0,0. */
  private listsInDocumentOrder(): (Registered & { id: string })[] {
    return [...this.lists]
      .map(([id, list]) => ({ id, ...list }))
      .filter((list) => list.element.isConnected && list.element.checkVisibility())
      .sort(documentOrder);
  }

  /**
   * A keyboard drag steps through places among items, so it moves only between ordered lists. A
   * place in a time grid or an unordered list is set some other way, such as a form field.
   */
  private keyboardLists(): (Registered & { id: string })[] {
    return this.listsInDocumentOrder().filter((list) => this.layoutOf(list.id).kind === 'ordered');
  }

  private itemsIn(listId: string, without: string): (Item & { id: string })[] {
    return [...this.items]
      .map(([id, item]) => ({ id, ...item }))
      .filter((item) => item.listId === listId && item.id !== without && item.element.isConnected)
      .sort(documentOrder);
  }

  private positionOf(itemId: string): ListPosition | undefined {
    const item = this.items.get(itemId);
    const list = item && this.lists.get(item.listId);
    if (!item || !list) return undefined;
    const layout = this.layoutOf(item.listId);
    if (layout.kind === 'unordered') return { listId: item.listId, index: 0 };
    if (layout.kind === 'slots') {
      const top = boxOf(item.element).top;
      return { listId: item.listId, index: nearestSlot(top, boxOf(list.element), layout.count) };
    }
    const before = this.itemsIn(item.listId, itemId).filter(
      (other) => documentOrder(other, item) < 0,
    );
    return { listId: item.listId, index: before.length };
  }

  private startKeyboard(itemId: string): void {
    const origin = this.positionOf(itemId);
    if (!origin || this.layoutOf(origin.listId).kind !== 'ordered') return;
    this.session = { phase: 'keyboard', itemId, origin, target: origin };
    this.focusAfterDrop = undefined;
    this.items.get(itemId)?.element.setAttribute('data-dragging', '');
    window.addEventListener('blur', this.onWindowBlur);
    this.options?.onDraggingChange?.(true);
    this.announce('pickedUp', itemId, origin);
  }

  private startPointer(point: Point): void {
    const session = this.session;
    if (session?.phase !== 'pending') return;
    if (session.action === 'resize') {
      this.startResize(session, point);
      return;
    }
    const item = this.items.get(session.itemId);
    const origin = this.positionOf(session.itemId);
    if (!item || !origin) {
      this.endPending();
      return;
    }
    const box = boxOf(item.element);
    const scrollers = scrollersAround(this.listsInDocumentOrder().map((list) => list.element));
    this.session = {
      phase: 'pointer',
      itemId: session.itemId,
      origin,
      target: origin,
      pointer: point,
      pointerId: session.pointerId,
      pointerType: session.pointerType,
      preview: this.createPreview(item.element, box),
      previewOffset: { x: box.left - session.start.x, y: box.top - session.start.y },
      scrollers,
      frame: requestAnimationFrame(this.onFrame),
    };
    item.element.setAttribute('data-dragging', '');
    this.holdPointer('grabbing', scrollers);
    this.movePreview();
    this.options?.onDraggingChange?.(true);
    this.announce('pickedUp', session.itemId, origin);
  }

  /**
   * The item itself grows or shrinks while its edge is dragged; there is no copy, and the item
   * keeps its place. Screen readers hear nothing: the app offers the keyboard another way to set a
   * length.
   */
  private startResize(session: Extract<Session, { phase: 'pending' }>, point: Point): void {
    const item = this.items.get(session.itemId);
    const list = item && this.lists.get(item.listId);
    const layout = item && this.layoutOf(item.listId);
    if (!item || !list || layout?.kind !== 'slots') {
      this.endPending();
      return;
    }
    const { top, bottom } = boxOf(item.element);
    const start = resizedEnd(bottom, top, boxOf(list.element), layout.count);
    const scrollers = scrollersAround([list.element]);
    this.session = {
      phase: 'resize',
      itemId: session.itemId,
      listId: item.listId,
      start,
      moved: false,
      target: start,
      edgeOffset: bottom - session.start.y,
      pointer: point,
      pointerId: session.pointerId,
      pointerType: session.pointerType,
      scrollers,
      frame: requestAnimationFrame(this.onFrame),
    };
    item.element.setAttribute('data-resizing', '');
    const height = item.element.style.height;
    this.holdPointer('ns-resize', scrollers, () => {
      item.element.style.height = height;
    });
    this.options?.onDraggingChange?.(true);
    this.updateResize();
  }

  /**
   * Sets the page up for a drag by mouse, pen or finger, and `restoreStyles` to undo it; `restore`
   * undoes what the drag itself changed.
   */
  private holdPointer(cursor: string, scrollers: readonly HTMLElement[], restore?: () => void) {
    this.focusAfterDrop = undefined;
    window.getSelection()?.removeAllRanges();
    const body = document.body.style;
    const previous = { userSelect: body.userSelect, cursor: body.cursor };
    body.userSelect = 'none';
    body.cursor = cursor;
    // Auto-scroll moves a few pixels a frame; a scroller with scroll snapping would jump a whole
    // snap point (a board column) each time. It snaps again when the drag ends.
    const snapTypes = scrollers.map((scroller) => scroller.style.scrollSnapType);
    for (const scroller of scrollers) scroller.style.scrollSnapType = 'none';
    this.restoreStyles = () => {
      body.userSelect = previous.userSelect;
      body.cursor = previous.cursor;
      scrollers.forEach((scroller, index) => {
        scroller.style.scrollSnapType = snapTypes[index] ?? '';
      });
      restore?.();
    };
    window.addEventListener('keydown', this.onEscape, true);
    window.addEventListener('blur', this.onWindowBlur);
  }

  private createPreview(element: HTMLElement, box: Box): HTMLElement {
    const copy = element.cloneNode(true) as HTMLElement;
    for (const node of [copy, ...copy.querySelectorAll('[id]')]) node.removeAttribute('id');
    copy.removeAttribute('data-dragging');
    copy.style.margin = '0';
    // An item placed with an offset, such as a plan on a time grid, would be drawn that far from
    // the pointer.
    copy.style.position = 'relative';
    copy.style.inset = 'auto';
    // Out of its list, a copied <li> would show a list marker.
    copy.style.listStyle = 'none';
    copy.style.width = '100%';
    copy.style.height = '100%';
    copy.style.boxSizing = 'border-box';
    const preview = document.createElement('div');
    // Rounds the preview's shadow like the item; inherited, it would take <body>'s square corners.
    preview.style.borderRadius = getComputedStyle(element).borderRadius;
    preview.className = this.previewClass;
    preview.setAttribute('data-drag-preview', '');
    preview.setAttribute('aria-hidden', 'true');
    preview.inert = true;
    preview.style.left = `${box.left}px`;
    preview.style.top = `${box.top}px`;
    preview.style.width = `${box.right - box.left}px`;
    preview.style.height = `${box.bottom - box.top}px`;
    preview.append(copy);
    document.body.append(preview);
    return preview;
  }

  private movePreview(): void {
    const session = this.session;
    if (session?.phase !== 'pointer') return;
    const left = Number.parseFloat(session.preview.style.left);
    const top = Number.parseFloat(session.preview.style.top);
    const x = session.pointer.x + session.previewOffset.x - left;
    const y = session.pointer.y + session.previewOffset.y - top;
    session.preview.style.transform = `translate(${x}px, ${y}px)`;
  }

  /**
   * The drop under the pointer. The pointer picks the list; in a slot list the slot is the one at
   * the dragged item's top edge, `top`, so an item grabbed by its middle lands where it is drawn.
   */
  private findTarget(point: Point, top: number, itemId: string): ListPosition | undefined {
    const lists = this.listsInDocumentOrder();
    const list = this.listAt(point, lists);
    if (!list) return undefined;
    const layout = this.layoutOf(list.id);
    if (layout.kind === 'unordered') return { listId: list.id, index: 0 };
    if (layout.kind === 'slots') {
      return { listId: list.id, index: nearestSlot(top, boxOf(list.element), layout.count) };
    }
    const boxes = this.itemsIn(list.id, itemId).map((item) => boxOf(item.element));
    return { listId: list.id, index: dropIndex(point.y, boxes) };
  }

  /**
   * The list drawn at `point`, or in the gap between lists the nearest one within reach. A list
   * whose box holds the point without being drawn there takes no drop: it is covered, as the hours
   * scrolled under a sticky all-day row are, or clipped, as the hours a scroller doesn't show are.
   * The preview and the drop line let the pointer through.
   */
  private listAt<List extends { element: HTMLElement }>(
    point: Point,
    lists: readonly List[],
  ): List | undefined {
    const drawn = document.elementFromPoint(point.x, point.y);
    // Outside the window, as during a mouse drag past its edge, nothing is drawn to go by.
    const seen = drawn && lists.find((list) => list.element.contains(drawn));
    if (seen) return seen;
    const candidates = drawn
      ? lists.filter((list) => !contains(boxOf(list.element), point))
      : lists;
    const index = closestList(
      point,
      candidates.map((list) => boxOf(list.element)),
      listReach,
    );
    return index === undefined ? undefined : candidates[index];
  }

  /** Draws the drop line at `target`, or hides it where a drop would change nothing. */
  private showTarget(origin: ListPosition, target: ListPosition | undefined, itemId: string): void {
    for (const [id, list] of this.lists) {
      list.element.toggleAttribute('data-drop-target', id === target?.listId);
    }
    const indicator = this.indicator;
    if (!indicator) return;
    const list = target && this.lists.get(target.listId);
    const layout = target && this.layoutOf(target.listId);
    // An unordered list has no place to point at; the app marks it by its data-drop-target.
    if (!target || !list || layout?.kind === 'unordered' || samePosition(origin, target)) {
      indicator.hidden = true;
      return;
    }
    if (layout?.kind === 'slots') {
      const offset = slotOffset(target.index, boxOf(list.element), layout.count);
      this.showLine(list.element, offset, layout.slotLabel(target.index));
      return;
    }
    const boxes = this.itemsIn(target.listId, itemId).map((item) => boxOf(item.element));
    this.showLine(list.element, indicatorOffset(target.index, boxes, contentBox(list.element)));
  }

  /** Draws the line across `list` at `top`, with `label` («18:15») on it when given. */
  private showLine(list: HTMLElement, top: number, label?: string): void {
    const indicator = this.indicator;
    if (!indicator) return;
    const content = contentBox(list);
    indicator.hidden = false;
    indicator.style.left = `${content.left}px`;
    indicator.style.width = `${content.right - content.left}px`;
    indicator.style.top = `${top}px`;
    if (label === undefined) delete indicator.dataset.label;
    else indicator.dataset.label = label;
  }

  /** Scrolls a keyboard target into view: the item it lands next to, or its empty list. */
  private revealTarget(target: ListPosition, itemId: string): void {
    const neighbours = this.itemsIn(target.listId, itemId);
    const element =
      neighbours[target.index]?.element ??
      neighbours[target.index - 1]?.element ??
      this.lists.get(target.listId)?.element;
    element?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /** Moves the item's bottom edge to the slot boundary nearest it, and marks the end it names. */
  private updateResize(): void {
    const session = this.session;
    if (session?.phase !== 'resize') return;
    const item = this.items.get(session.itemId);
    const list = this.lists.get(session.listId);
    const layout = this.layoutOf(session.listId);
    if (!item || !list || layout.kind !== 'slots') return;
    const listBox = boxOf(list.element);
    const top = boxOf(item.element).top;
    const edge = session.pointer.y + session.edgeOffset;
    session.target = resizedEnd(edge, top, listBox, layout.count);
    session.moved ||= session.target !== session.start;
    const end = slotOffset(session.target, listBox, layout.count);
    item.element.style.height = `${end - top}px`;
    this.showLine(list.element, end, layout.slotLabel(session.target));
  }

  private updatePointerTarget(): void {
    const session = this.session;
    if (session?.phase === 'resize') {
      this.updateResize();
      return;
    }
    if (session?.phase !== 'pointer') return;
    const top = session.pointer.y + session.previewOffset.y;
    session.target = this.findTarget(session.pointer, top, session.itemId);
    this.showTarget(session.origin, session.target, session.itemId);
  }

  private readonly onFrame = (): void => {
    const session = this.session;
    if (session?.phase !== 'pointer' && session?.phase !== 'resize') return;
    // Innermost scroller first; once one scrolls along an axis, the ones around it don't.
    let scrolledX = false;
    let scrolledY = false;
    for (const scroller of session.scrollers) {
      const delta = scrollDelta(session.pointer, visibleBox(scroller), scrollRoom(scroller));
      // A resize moves an edge up or down; scrolling sideways would only move the item away.
      const x: number = scrolledX || session.phase === 'resize' ? 0 : delta.x;
      const y: number = scrolledY ? 0 : delta.y;
      if (x === 0 && y === 0) continue;
      scroller.scrollBy(x, y);
      scrolledX ||= x !== 0;
      scrolledY ||= y !== 0;
    }
    if (scrolledX || scrolledY) this.updatePointerTarget();
    session.frame = requestAnimationFrame(this.onFrame);
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const session = this.session;
    if (!session || session.phase === 'keyboard' || event.pointerId !== session.pointerId) return;
    const point = { x: event.clientX, y: event.clientY };
    if (session.phase === 'pending') {
      const moved = Math.hypot(point.x - session.start.x, point.y - session.start.y);
      if (session.pointerType === 'touch') {
        if (moved > touchTolerance) this.endPending();
      } else if (moved > pointerThreshold) {
        this.startPointer(point);
      }
      return;
    }
    session.pointer = point;
    this.movePreview();
    this.updatePointerTarget();
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    const session = this.session;
    if (!session || session.phase === 'keyboard' || event.pointerId !== session.pointerId) return;
    if (session.phase === 'pending') {
      this.endPending();
      return;
    }
    this.swallowNextClick();
    this.drop();
  };

  private readonly onPointerCancel = (event: PointerEvent): void => {
    const session = this.session;
    if (!session || session.phase === 'keyboard' || event.pointerId !== session.pointerId) return;
    if (session.phase === 'pending') this.endPending();
    else this.cancel();
  };

  private readonly onEscape = (event: KeyboardEvent): void => {
    const phase = this.session?.phase;
    if (event.key !== 'Escape' || (phase !== 'pointer' && phase !== 'resize')) return;
    event.preventDefault();
    event.stopPropagation();
    this.cancel();
  };

  private readonly onWindowBlur = (): void => {
    if (this.session) this.cancel();
  };

  // Android opens a context menu on a long press, which would end a touch drag.
  private readonly onContextMenu = (event: Event): void => {
    if (this.session && this.session.phase !== 'keyboard' && this.session.pointerType === 'touch') {
      event.preventDefault();
    }
  };

  private readonly blockTouchScroll = (event: TouchEvent): void => {
    const phase = this.session?.phase;
    if ((phase === 'pointer' || phase === 'resize') && event.cancelable) event.preventDefault();
  };

  // Links and images inside an item are natively draggable; that drag would take the pointer.
  private readonly blockNativeDrag = (event: DragEvent): void => {
    if (this.session && this.session.phase !== 'keyboard') event.preventDefault();
  };

  /** The click that follows a mouse drag would otherwise open the link it started on. */
  private swallowNextClick(): void {
    const swallow = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('click', swallow, { capture: true, once: true });
    // A drop outside the pressed element fires no click; don't wait for the next real one.
    setTimeout(() => window.removeEventListener('click', swallow, true), 0);
  }

  private endPointerListening(): void {
    window.removeEventListener('pointermove', this.onPointerMove, true);
    window.removeEventListener('pointerup', this.onPointerUp, true);
    window.removeEventListener('pointercancel', this.onPointerCancel, true);
    window.removeEventListener('contextmenu', this.onContextMenu, true);
    window.removeEventListener('keydown', this.onEscape, true);
  }

  private endPending(): void {
    if (this.session?.phase === 'pending') clearTimeout(this.session.timer);
    this.endPointerListening();
    this.session = undefined;
  }

  /** Clears everything a started drag set up, and returns the session it ended. */
  private finish(): Exclude<Session, { phase: 'pending' }> | undefined {
    const session = this.session;
    if (!session || session.phase === 'pending') {
      this.endPending();
      return undefined;
    }
    this.session = undefined;
    this.endPointerListening();
    window.removeEventListener('blur', this.onWindowBlur);
    if (session.phase !== 'keyboard') cancelAnimationFrame(session.frame);
    this.restoreStyles?.();
    this.restoreStyles = undefined;
    const element = this.items.get(session.itemId)?.element;
    element?.removeAttribute(session.phase === 'resize' ? 'data-resizing' : 'data-dragging');
    for (const list of this.lists.values()) list.element.removeAttribute('data-drop-target');
    if (this.indicator) this.indicator.hidden = true;
    this.options?.onDraggingChange?.(false);
    return session;
  }

  private drop(): void {
    const session = this.finish();
    if (!session) return;
    // Back where it started, the edge is reported all the same: the edge as drawn may not be the
    // item's end (an app draws short items taller), so only the app knows whether the end changed.
    if (session.phase === 'resize') {
      if (!session.moved) return;
      const { itemId, listId, target } = session;
      this.options?.onResize?.({ itemId, listId, end: target });
      return;
    }
    const target = session.target;
    // Only a pointer drag can end outside every list.
    if (!target) {
      if (session.phase === 'pointer') this.returnPreview(session.preview);
      this.announce('cancelled', session.itemId);
      return;
    }
    if (session.phase === 'pointer') session.preview.remove();
    else this.keepFocus(session.itemId, target.listId);
    if (!samePosition(session.origin, target)) {
      this.options?.onMove({ itemId: session.itemId, from: session.origin, to: target });
    }
    this.announce('dropped', session.itemId, target);
  }

  private cancel(): void {
    const session = this.finish();
    if (!session || session.phase === 'resize') return;
    if (session.phase === 'pointer') this.returnPreview(session.preview);
    this.announce('cancelled', session.itemId);
  }

  /** Slides the preview back to where the drag started, then removes it. */
  private returnPreview(preview: HTMLElement): void {
    if (prefersReducedMotion()) {
      preview.remove();
      return;
    }
    preview.style.transition = `transform ${returnMilliseconds}ms ease-out`;
    preview.style.transform = 'translate(0px, 0px)';
    setTimeout(() => preview.remove(), returnMilliseconds);
  }

  /**
   * Keeps focus on the dropped item's handle. Moved within its list, the item keeps its element,
   * but React moves it by re-inserting it, which may drop focus in some browsers; moved to another
   * list, it is a new element and registers again (see registerItem). The app may move the item
   * after the drop rather than during it (a query cache re-renders a moment later), so until the
   * item is registered in its new list the old element doesn't count; after a second, an app that
   * didn't move it keeps the focus where it is.
   */
  private keepFocus(itemId: string, listId: string): void {
    const intent = { itemId, listId };
    this.focusAfterDrop = intent;
    requestAnimationFrame(() => this.restoreFocus());
    setTimeout(() => {
      if (this.focusAfterDrop === intent) this.focusAfterDrop = undefined;
    }, 1000);
  }

  private restoreFocus(): void {
    const intent = this.focusAfterDrop;
    const item = intent === undefined ? undefined : this.items.get(intent.itemId);
    if (!intent || !item?.element.isConnected || item.listId !== intent.listId) return;
    const handle = keyboardHandleOf(item.element);
    if (handle && document.activeElement !== handle) handle.focus({ preventScroll: true });
    this.focusAfterDrop = undefined;
  }

  private announce(
    text: 'pickedUp' | 'movedTo' | 'dropped',
    itemId: string,
    at: ListPosition,
  ): void;
  private announce(text: 'cancelled', itemId: string): void;
  private announce(
    text: 'pickedUp' | 'movedTo' | 'dropped' | 'cancelled',
    itemId: string,
    at?: ListPosition,
  ): void {
    const texts = this.options?.texts;
    const label = this.itemLabels.get(itemId);
    const region = this.liveRegion;
    if (!texts || label === undefined || !region) return;
    let message: string;
    if (text === 'cancelled' || !at) {
      message = texts.cancelled(label);
    } else {
      const spoken = this.spokenPosition(at, itemId);
      if (text === 'movedTo') {
        // Keyboard drags stay in ordered lists (keyboardLists).
        if (spoken.kind !== 'ordered') return;
        message = texts.movedTo(label, spoken);
      } else {
        message = texts[text](label, spoken);
      }
    }
    // The same text again (an arrow key at the end of a list) would not be read; vary it slightly.
    region.textContent = region.textContent === message ? `${message} ` : message;
  }

  private spokenPosition(at: ListPosition, itemId: string): SpokenPosition {
    const listLabel = this.lists.get(at.listId)?.label ?? '';
    const layout = this.layoutOf(at.listId);
    if (layout.kind === 'unordered') return { kind: 'unordered', listLabel };
    if (layout.kind === 'slots') {
      return { kind: 'slots', listLabel, slotLabel: layout.slotLabel(at.index) };
    }
    const total = this.itemsIn(at.listId, itemId).length + 1;
    return { kind: 'ordered', listLabel, position: at.index + 1, total };
  }
}
