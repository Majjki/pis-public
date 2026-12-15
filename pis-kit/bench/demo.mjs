#!/usr/bin/env node
/**
 * demo: set up one benchmark task as a git repo you can run pis in by hand, for a demo or to
 * try the model yourself.
 *
 *   node bench/demo.mjs t08 ~/demo/keyboard     copies the fixture, applies the task's setup,
 *                                                commits it, and writes the brief to TASK.md
 *
 * Then: cd ~/demo/keyboard && pis, and paste the brief (or say "do the task in TASK.md").
 * TASK.md is committed with the start, so `git diff` afterwards shows only the model's work.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { tasks } from './tasks.mjs';
import { prepare } from './harness.mjs';

const [prefix, target] = process.argv.slice(2);
const task = prefix && tasks.find((t) => t.id.startsWith(prefix));
if (!task || !target) {
	console.error('usage: node bench/demo.mjs <task id or prefix> <new folder>\n');
	for (const t of tasks) console.error(`  ${t.id.padEnd(24)} ${t.kind}`);
	process.exit(1);
}
const dir = resolve(target);
if (existsSync(dir)) {
	console.error(`${dir} already exists. Pick a new folder.`);
	process.exit(1);
}

prepare(task, dir);
writeFileSync(join(dir, 'TASK.md'), task.brief);
execFileSync('git', ['-C', dir, 'add', 'TASK.md']);
execFileSync('git', ['-C', dir, '-c', 'user.name=demo', '-c', 'user.email=demo@localhost', 'commit', '-qm', 'task brief']);

console.log(`${task.id} is ready in ${dir}\n\n${task.brief}\n\ncd ${dir} && pis`);
