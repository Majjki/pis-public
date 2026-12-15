import { describe, expect, it } from '../test-support/expect.ts';
import { keyboardTarget } from './keyboard.ts';

// Item counts per list, without the item being dragged.
const counts = [3, 0, 5];

describe('keyboardTarget', () => {
  it('moves up and down within a list, stopping at its ends', () => {
    expect(keyboardTarget('ArrowDown', { list: 0, index: 1 }, counts)).toEqual({
      list: 0,
      index: 2,
    });
    expect(keyboardTarget('ArrowDown', { list: 0, index: 3 }, counts)).toEqual({
      list: 0,
      index: 3,
    });
    expect(keyboardTarget('ArrowUp', { list: 0, index: 0 }, counts)).toEqual({
      list: 0,
      index: 0,
    });
  });

  it('moves to the next list on the right, into an empty list at its start', () => {
    expect(keyboardTarget('ArrowRight', { list: 0, index: 2 }, counts)).toEqual({
      list: 1,
      index: 0,
    });
  });

  it('keeps the position when moving sideways, as far as the list allows', () => {
    expect(keyboardTarget('ArrowLeft', { list: 2, index: 4 }, counts)).toEqual({
      list: 1,
      index: 0,
    });
    expect(keyboardTarget('ArrowRight', { list: 1, index: 0 }, counts)).toEqual({
      list: 2,
      index: 0,
    });
    expect(keyboardTarget('ArrowLeft', { list: 2, index: 5 }, [3, 4, 5])).toEqual({
      list: 1,
      index: 4,
    });
  });

  it('stays in the first and last list', () => {
    expect(keyboardTarget('ArrowLeft', { list: 0, index: 1 }, counts)).toEqual({
      list: 0,
      index: 1,
    });
    expect(keyboardTarget('ArrowRight', { list: 2, index: 1 }, counts)).toEqual({
      list: 2,
      index: 1,
    });
  });

  it('ignores other keys', () => {
    expect(keyboardTarget('Tab', { list: 0, index: 1 }, counts)).toBeUndefined();
  });
});
