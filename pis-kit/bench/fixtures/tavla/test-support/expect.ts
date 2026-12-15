// A small stand-in for the parts of vitest these tests use, on top of node:test.
// Run the tests with: node --test
import assert from 'node:assert/strict';
import { describe as nodeDescribe, it as nodeIt } from 'node:test';

export const describe = nodeDescribe;

type TestFn = () => void | Promise<void>;
type EachFn<T> = (...args: T extends readonly unknown[] ? T : [T]) => void | Promise<void>;

function format(name: string, args: readonly unknown[]): string {
  let i = 0;
  return name.replace(/%[sdio]|%j/g, () => String(args[i++]));
}

export const it = Object.assign((name: string, fn: TestFn) => nodeIt(name, fn), {
  each:
    <T>(cases: readonly T[]) =>
    (name: string, fn: EachFn<T>) => {
      for (const c of cases) {
        const args = (Array.isArray(c) ? c : [c]) as unknown[];
        nodeIt(format(name, args), () => (fn as (...a: unknown[]) => void)(...args));
      }
    },
});

export function expect(actual: unknown) {
  return {
    toBe: (expected: unknown) => assert.ok(Object.is(actual, expected), `expected ${String(actual)} to be ${String(expected)}`),
    toEqual: (expected: unknown) => assert.deepStrictEqual(actual, expected),
    toBeUndefined: () => assert.strictEqual(actual, undefined),
    toBeGreaterThan: (n: number) => assert.ok((actual as number) > n, `expected ${String(actual)} > ${n}`),
    toBeLessThan: (n: number) => assert.ok((actual as number) < n, `expected ${String(actual)} < ${n}`),
    toBeLessThanOrEqual: (n: number) => assert.ok((actual as number) <= n, `expected ${String(actual)} <= ${n}`),
    toThrow: (message?: string | RegExp) =>
      assert.throws(actual as () => unknown, message === undefined ? undefined : typeof message === 'string' ? { message: new RegExp(message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) } : message),
  };
}
