#!/usr/bin/env node
// Proves every hidden check is fair before any model time is spent on it:
//   untouched task (after setup)  → check must FAIL
//   reference solution            → check must PASS
//   trap (a tempting wrong answer) → check must FAIL, for tasks that list one
// No model is involved. Run: node bench/validate.mjs
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { TMP_DIR } from '../tools/paths.mjs';
import { checkContext, FIXTURES, prepare } from './harness.mjs';
import { solutions, traps } from './solutions.mjs';
import { tasks } from './tasks.mjs';

async function prepared(task, solve) {
	mkdirSync(TMP_DIR, { recursive: true });
	const dir = join(mkdtempSync(join(TMP_DIR, 'validate-')), 'w');
	const { baseline } = prepare(task, dir);
	if (solve) solve(dir, FIXTURES);
	const verdict = await task.check(dir, checkContext(dir, task, baseline)).catch((e) => ({ pass: false, detail: `crash: ${e.message}` }));
	rmSync(join(dir, '..'), { recursive: true, force: true });
	return verdict;
}

let bad = 0;
for (const task of tasks) {
	const before = await prepared(task, null);
	const after = await prepared(task, solutions[task.id]);
	const trap = traps[task.id] ? await prepared(task, traps[task.id]) : null;
	const fair = !before.pass && after.pass && !trap?.pass;
	if (!fair) bad++;
	console.log(`${fair ? 'ok  ' : 'BAD '} ${task.id.padEnd(22)} untouched: ${before.pass ? 'PASS (should fail!)' : 'fail'} (${before.detail})`);
	console.log(`${' '.repeat(28)}solution:  ${after.pass ? 'PASS' : 'FAIL (should pass!)'} (${after.detail})`);
	if (trap) console.log(`${' '.repeat(28)}trap:      ${trap.pass ? 'PASS (should fail!)' : 'fail'} (${trap.detail})`);
}
console.log(bad ? `\n${bad} unfair check(s)` : '\nall checks are fair');
process.exit(bad ? 1 : 0);
