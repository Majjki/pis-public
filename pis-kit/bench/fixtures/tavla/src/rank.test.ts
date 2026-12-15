import { describe, expect, it } from '../test-support/expect.ts';
import { firstRank, isValidRank, rankBetween } from './rank.ts';

// A small seeded generator, so a failing sequence can be replayed.
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

describe('rankBetween', () => {
  it('starts at the first rank', () => {
    expect(rankBetween(null, null)).toBe(firstRank);
  });

  it('appends after, prepends before and fits between neighbours', () => {
    const middle = rankBetween(null, null);
    const after = rankBetween(middle, null);
    const before = rankBetween(null, middle);
    const between = rankBetween(middle, after);

    expect([after, before, between].every(isValidRank)).toBe(true);
    expect(before < middle && middle < between && between < after).toBe(true);
  });

  it('keeps ranks short when items are appended one after another', () => {
    let rank = rankBetween(null, null);
    for (let count = 0; count < 10_000; count++) {
      rank = rankBetween(rank, null);
    }

    expect(rank.length).toBeLessThanOrEqual(5);
  });

  it('keeps ranks short when items are prepended one before another', () => {
    let rank = rankBetween(null, null);
    for (let count = 0; count < 10_000; count++) {
      rank = rankBetween(null, rank);
    }

    expect(rank.length).toBeLessThanOrEqual(5);
  });

  it('keeps every list in order through thousands of random moves', () => {
    const random = seededRandom(42);
    const ranks: string[] = [];
    for (let move = 0; move < 5_000; move++) {
      const index = Math.floor(random() * (ranks.length + 1));
      const rank = rankBetween(ranks[index - 1] ?? null, ranks[index] ?? null);
      ranks.splice(index, 0, rank);
    }

    expect(ranks.every(isValidRank)).toBe(true);
    expect(new Set(ranks).size).toBe(ranks.length);
    expect([...ranks].sort()).toEqual(ranks);
  });

  it('fits a rank between two that are next to each other', () => {
    expect(rankBetween('a0', 'a1')).toBe('a0V');
    expect(rankBetween('a0V', 'a1')).toBe('a0l');
    expect(rankBetween('a0', 'a0V')).toBe('a0G');
  });

  it('refuses neighbours in the wrong order or equal', () => {
    expect(() => rankBetween('a1', 'a0')).toThrow('is not before');
    expect(() => rankBetween('a1', 'a1')).toThrow('is not before');
  });

  it.each(['', 'a', 'a00', 'a0 ', 'b0', '!a0'])('refuses the invalid rank "%s"', (rank) => {
    expect(isValidRank(rank)).toBe(false);
    expect(() => rankBetween(rank, null)).toThrow('Invalid rank');
  });
});
