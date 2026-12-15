#!/usr/bin/env node
// Re-score a finished run with the current checks, without running the model again.
// For when a check turns out to be wrong (fix it in tasks.mjs, run validate.mjs, then this).
//
//   node bench/rejudge.mjs <run>          e.g. 2026-12-12T15-23-58 or bench/results/<run>
//
// Reads results/<run>/results.json, re-runs each task's check on its kept work folder
// (~/.local/state/pis/bench/<run>/...), and rewrites results.json and summary.md. The first rejudge keeps the
// original as results.orig.json. Model-written code still runs only inside srt (via the checks).
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TMP_DIR } from '../tools/paths.mjs';
import { checkContext, prepare } from './harness.mjs';
import { renderSummary } from './metrics.mjs';
import { tasks } from './tasks.mjs';

const arg = process.argv[2];
if (!arg) {
	console.error('usage: node bench/rejudge.mjs <run>');
	process.exit(2);
}
const stamp = basename(arg.replace(/\/$/, ''));
const outDir = join(dirname(fileURLToPath(import.meta.url)), 'results', stamp);
const file = join(outDir, 'results.json');
if (!existsSync(file)) {
	console.error(`not found: ${file}`);
	process.exit(2);
}
const results = JSON.parse(readFileSync(file, 'utf8'));

// The checks compare against the task's starting files; rebuild those from a fresh copy.
const baselines = new Map();
function baselineFor(task) {
	if (!baselines.has(task.id)) {
		mkdirSync(TMP_DIR, { recursive: true });
		const tmp = mkdtempSync(join(TMP_DIR, 'rejudge-'));
		baselines.set(task.id, prepare(task, join(tmp, 'w')).baseline);
		rmSync(tmp, { recursive: true, force: true });
	}
	return baselines.get(task.id);
}

const changed = [];
for (const r of results) {
	const task = tasks.find((t) => t.id === r.task);
	if (!task || !existsSync(r.dir)) {
		console.log(`skip  ${r.task} ${r.config} r${r.rep}: ${task ? 'work folder is gone' : 'task no longer exists'}`);
		continue;
	}
	let verdict;
	try {
		verdict = await task.check(r.dir, checkContext(r.dir, task, baselineFor(task)));
	} catch (e) {
		verdict = { pass: false, detail: `check crashed: ${e.message}` };
	}
	rmSync(join(r.dir, '.hidden'), { recursive: true, force: true });
	if (verdict.pass !== r.pass) changed.push(`${r.task} ${r.config} r${r.rep}: ${r.pass ? 'PASS' : 'fail'} → ${verdict.pass ? 'PASS' : 'fail'} (${verdict.detail})`);
	Object.assign(r, { pass: verdict.pass, detail: verdict.detail });
}

const orig = join(outDir, 'results.orig.json');
if (!existsSync(orig)) copyFileSync(file, orig);
const note = `Re-judged ${new Date().toISOString().slice(0, 10)} with the current checks (original verdicts in results.orig.json). ` +
	(changed.length ? `Changed: ${changed.join('; ')}.` : 'No verdict changed.');
writeFileSync(file, JSON.stringify(results, null, 2));
writeFileSync(join(outDir, 'summary.md'), renderSummary(results, stamp, note));
console.log(changed.length ? `${changed.length} verdict(s) changed:\n  ${changed.join('\n  ')}` : 'no verdict changed');
console.log(`rewrote ${join('bench/results', stamp)}/summary.md`);
