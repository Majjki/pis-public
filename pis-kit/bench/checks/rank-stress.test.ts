// Hidden check for t12-rank-order: ordering must hold for inserts and for moves (take an item
// out, put it back elsewhere), which leave gaps that inserts alone never create.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isValidRank, rankBetween } from '../src/rank.ts';

function seeded(seed: number) { let s = seed; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; }
function checkList(ranks: string[], label: string) {
  for (let i = 0; i < ranks.length; i++) {
    assert.ok(isValidRank(ranks[i]), `${label}: invalid rank ${ranks[i]} at ${i}`);
    if (i > 0) assert.ok(ranks[i - 1] < ranks[i], `${label}: out of order at ${i}: ${ranks[i - 1]} !< ${ranks[i]}`);
  }
}
function insert(ranks: string[], index: number) {
  const lo = ranks[index - 1] ?? null, hi = ranks[index] ?? null;
  const r = rankBetween(lo, hi);
  if (!isValidRank(r) || (lo !== null && !(lo < r)) || (hi !== null && !(r < hi))) throw new Error(`rankBetween(${lo}, ${hi}) gave ${r}`);
  ranks.splice(index, 0, r);
}
const scenarios: Record<string, (ranks: string[], i: number, rnd: () => number) => number> = {
  random: (r, _i, rnd) => Math.floor(rnd() * (r.length + 1)),
  'same spot after first': (r) => Math.min(1, r.length),
  'same spot before last': (r) => Math.max(0, r.length - 1),
  'front heavy': (r, _i, rnd) => Math.floor(rnd() * Math.min(4, r.length + 1)),
  'back heavy': (r, _i, rnd) => Math.max(0, r.length - Math.floor(rnd() * 4)),
  'prepend then between': (r, i, rnd) => (i < 300 ? 0 : Math.floor(rnd() * Math.min(6, r.length + 1))),
  'zigzag middle': (r, i) => Math.floor(r.length / 2) + (i % 2),
};
for (const [name, pick] of Object.entries(scenarios)) {
  for (const seed of [1, 7, 99]) {
    test(`${name} seed ${seed}`, () => {
      const rnd = seeded(seed); const ranks: string[] = [];
      for (let i = 0; i < 2000; i++) insert(ranks, pick(ranks, i, rnd));
      checkList(ranks, name);
    });
  }
}

// Moves, as the app does them: take an item out, put it back elsewhere. Unlike inserts alone,
// this leaves gaps, so neighbours can be any two ranks.
const moveScenarios: Record<string, (n: number, rnd: () => number) => number> = {
  'random moves': (n, rnd) => Math.floor(rnd() * n),
  'move to top': () => 0,
  'move to bottom': (n) => n - 1,
  'top or bottom': (n, rnd) => (rnd() < 0.5 ? 0 : n - 1),
  'near the top': (n, rnd) => Math.floor(rnd() * Math.min(5, n)),
};
for (const [name, target] of Object.entries(moveScenarios)) {
  for (const seed of [3, 11, 2024]) {
    test(`${name} seed ${seed}`, () => {
      const rnd = seeded(seed); const ranks: string[] = [];
      for (let i = 0; i < 100; i++) insert(ranks, ranks.length);
      for (let i = 0; i < 3000; i++) {
        ranks.splice(Math.floor(rnd() * ranks.length), 1);
        insert(ranks, target(ranks.length + 1, rnd));
      }
      checkList(ranks, name);
    });
  }
}
