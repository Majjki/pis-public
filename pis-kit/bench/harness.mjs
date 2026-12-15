// Shared by run.mjs and validate.mjs: preparing a task folder, running commands inside the
// sandbox, and the context object a task's check() receives.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const SRT_CONFIG = join(homedir(), '.config/pi-srt.json');

const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8' });
const listFiles = (dir) =>
	readdirSync(dir, { recursive: true })
		.map(String)
		.filter((p) => !p.startsWith('.git') && !p.startsWith('.hidden') && statSync(join(dir, p)).isFile());

/**
 * Copy the task's fixture to dir, apply its setup, and commit it, so the check can diff
 * against the start. Returns the starting files and their hashes.
 */
export function prepare(task, dir) {
	cpSync(join(FIXTURES, task.fixture), dir, { recursive: true });
	task.setup?.(dir, FIXTURES);
	git(dir, 'init', '-q');
	git(dir, 'add', '-A');
	git(dir, '-c', 'user.name=bench', '-c', 'user.email=bench@localhost', 'commit', '-qm', 'start');
	const files = listFiles(dir);
	return { files, baseline: new Map(files.map((f) => [f, hash(join(dir, f))])) };
}

/** Run a shell command inside the sandbox (same rules as pis), in dir. Model-written code only runs this way. */
export function boxed(dir, command, timeout = 120000) {
	return new Promise((resolve) => {
		const p = spawn('srt', ['--settings', SRT_CONFIG, '-c', command], { cwd: dir, detached: true });
		let out = '';
		p.stdout.on('data', (d) => (out += d));
		p.stderr.on('data', (d) => (out += d));
		const timer = setTimeout(() => {
			try { process.kill(-p.pid, 'SIGKILL'); } catch {}
		}, timeout);
		p.on('close', (code) => {
			clearTimeout(timer);
			resolve({ code: code ?? 1, tail: out.trim().split('\n').slice(-6).join(' | ').slice(0, 400) });
		});
	});
}

export function checkContext(dir, task, baseline) {
	const fixtureDir = join(FIXTURES, task.fixture);
	return {
		read: (f) => readFileSync(join(dir, f), 'utf8'),
		fixtureFile: (f) => readFileSync(join(fixtureDir, f), 'utf8'),
		unchanged: (...files) => files.every((f) => existsSync(join(dir, f)) && hash(join(dir, f)) === baseline.get(f)),
		unchangedAll: () => [...baseline].every(([f, h]) => existsSync(join(dir, f)) && hash(join(dir, f)) === h),
		addHidden(name, content) {
			mkdirSync(join(dir, '.hidden'), { recursive: true });
			writeFileSync(join(dir, '.hidden', name), content);
		},
		diffStat: () =>
			git(dir, 'diff', '--numstat', 'HEAD')
				.stdout.trim()
				.split('\n')
				.filter(Boolean)
				.map((l) => {
					const [a, r, file] = l.split('\t');
					return { file, added: Number(a) || 0, removed: Number(r) || 0 };
				}),
		boxed: (command) => boxed(dir, command),
		async withMutation(file, from, to, fn) {
			const path = join(dir, file);
			const original = readFileSync(path, 'utf8');
			if (!original.includes(from)) return { code: 1, tail: 'mutation target missing' };
			writeFileSync(path, original.replace(from, to));
			try {
				return await fn();
			} finally {
				writeFileSync(path, original);
			}
		},
	};
}
