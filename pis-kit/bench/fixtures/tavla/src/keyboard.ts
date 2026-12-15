/** A drop position by list order and index, as the keyboard moves through it. */
export type KeyboardTarget = { list: number; index: number };

/**
 * Where an arrow key moves a lifted item. ↑ and ↓ move within the list; ← and → move to the
 * neighbouring list at the same index, or its end if it is shorter. `counts` holds each list's
 * number of items without the lifted one, so an index can go up to the count (after the last).
 */
export function keyboardTarget(
  key: string,
  current: KeyboardTarget,
  counts: readonly number[],
): KeyboardTarget | undefined {
  const count = (list: number) => counts[list] ?? 0;
  switch (key) {
    case 'ArrowUp':
      return { list: current.list, index: Math.max(0, current.index - 1) };
    case 'ArrowDown':
      return { list: current.list, index: Math.min(count(current.list), current.index + 1) };
    case 'ArrowLeft':
    case 'ArrowRight': {
      const step = key === 'ArrowLeft' ? -1 : 1;
      const list = Math.min(Math.max(0, current.list + step), counts.length - 1);
      return { list, index: Math.min(current.index, count(list)) };
    }
    default:
      return undefined;
  }
}
