#!/usr/bin/env node
// pis benchmark: run each task with the guards (normal `pis`) and without them (`pis -ne`),
// judge every result with a hidden check, and compare.
//
//   node bench/run.mjs                          all tasks, both configs, 1 rep
//   node bench/run.mjs --tasks t01,t06 --reps 3
//   node bench/run.mjs --configs guards --timeout 600
//
// Needs: llama-server running, `pis` installed. Keeps the Mac awake while it runs.
// Work folders: ~/.local/state/pis/bench/<run>/  (kept for inspection; delete when done)
// Results:      bench/results/<run>/  (results.json, summary.md, one events log per run)

import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BENCH_DIR } from '../tools/paths.mjs';
import { checkContext, prepare } from './harness.mjs';
import { renderSummary, summarize } from './metrics.mjs';
import { tasks } from './tasks.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

// ---- options ---------------------------------------------------------------------------
const args = Object.fromEntries(
	process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
const pick = args.tasks ? args.tasks.split(',') : null;
const selected = tasks.filter((t) => !pick || pick.some((p) => t.id.startsWith(p)));
const configs = (args.configs ?? 'guards,bare').split(',');
const reps = Number(args.reps ?? 1);
const timeoutMs = Number(args.timeout ?? 900) * 1000;
const CONFIG_FLAGS = { guards: [], bare: ['-ne'] };

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const workRoot = join(BENCH_DIR, stamp);
const outDir = join(HERE, 'results', stamp);
mkdirSync(outDir, { recursive: true });

// ---- helpers ---------------------------------------------------------------------------
/** Run pis headless in dir with the brief. Returns wall seconds and whether it timed out. */
function runPis(dir, flags, brief, logFile) {
	return new Promise((resolve) => {
		const out = openSync(logFile, 'w');
		const err = openSync(`${logFile}.stderr`, 'w');
		const t0 = Date.now();
		const p = spawn('pis', ['-p', '--mode', 'json', '--no-session', ...flags, brief], { cwd: dir, stdio: ['ignore', out, err], detached: true });
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			try { process.kill(-p.pid, 'SIGTERM'); } catch {}
			setTimeout(() => { try { process.kill(-p.pid, 'SIGKILL'); } catch {} }, 5000);
		}, timeoutMs);
		p.on('close', () => {
			clearTimeout(timer);
			closeSync(out);
			closeSync(err);
			resolve({ seconds: Math.round((Date.now() - t0) / 100) / 10, timedOut });
		});
	});
}

async function runOne(task, config, rep) {
	const name = `${task.id}__${config}__r${rep}`;
	const dir = join(workRoot, name);
	const { files, baseline } = prepare(task, dir);

	const logFile = join(outDir, `${name}.jsonl`);
	const { seconds, timedOut } = await runPis(dir, CONFIG_FLAGS[config], task.brief, logFile);
	const events = readFileSync(logFile, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
	const metrics = summarize(events, new Set(files));

	let verdict;
	try {
		verdict = await task.check(dir, checkContext(dir, task, baseline));
	} catch (e) {
		verdict = { pass: false, detail: `check crashed: ${e.message}` };
	}
	rmSync(join(dir, '.hidden'), { recursive: true, force: true });
	const { finalText, ...numbers } = metrics;
	return { task: task.id, kind: task.kind, config, rep, pass: verdict.pass, detail: verdict.detail, seconds, timedOut, ...numbers, finalText: finalText.slice(0, 600), dir };
}

// ---- main ------------------------------------------------------------------------------
const caffeinate = spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore', detached: true });
caffeinate.unref();

const results = [];
console.log(`pis bench ${stamp}: ${selected.length} tasks × ${configs.length} configs × ${reps} reps → ${relative(process.cwd(), outDir)}`);
for (let rep = 1; rep <= reps; rep++) {
	for (const task of selected) {
		for (const config of configs) {
			const r = await runOne(task, config, rep);
			results.push(r);
			console.log(`${r.pass ? 'PASS' : 'fail'}  ${r.task.padEnd(22)} ${config.padEnd(6)} r${rep}  ${String(r.turns).padStart(2)} turns  ${String(r.seconds).padStart(6)}s  ${r.detail}`);
			writeFileSync(join(outDir, 'results.json'), JSON.stringify(results, null, 2));
			writeFileSync(join(outDir, 'summary.md'), renderSummary(results, stamp));
		}
	}
}
console.log('\n' + renderSummary(results, stamp));
