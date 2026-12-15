#!/usr/bin/env node
/**
 * delegate: hand one bounded task to pis (the local model) and get back only what's needed to
 * judge it: the final message, what changed, and whether a check passes.
 *
 *   node tools/delegate.mjs [-C <dir>] [--check "<cmd>"] [--timeout 2700] <brief text | @brief-file>
 *   node tools/delegate.mjs --resume <id> [--check "<cmd>"] <delta brief | @file>
 *   node tools/delegate.mjs --verdict <id> accepted|fixed|redone [note]
 *
 * Why: the expensive part of a coding task is finding and reading (opening files, grepping,
 * trying things, reading errors). Here the local model does that; the caller pays only for the
 * brief and for this short report. The full event logs are kept on disk, never printed.
 *
 *   -C        folder to work in (default: current). Need not be a git repo: changes are tracked
 *             in a separate git dir under ~/.local/state/pis/delegate/<id>, so the folder's own
 *             git is untouched (in a git repo it borrows the repo's objects read-only, so only
 *             changed files are stored).
 *   --check   command that proves the work (tests, a script). Runs inside srt, like the model.
 *   --resume  rework: continue the same pi session with a short delta brief (what to fix), instead
 *             of a new full brief. The diff stays cumulative from the first round.
 *   --timeout seconds per round (default 2700: local models are slow on real tasks).
 *   --verdict after review, record what happened to the work, for the ledger (ledger.mjs):
 *             accepted as is, fixed (small fixes by the caller), or redone (the caller did it).
 *
 * Every round and verdict is appended to ~/.local/state/pis/ledger.jsonl. PIS_CLAUDE_USD, when set
 * (the Claude Code mod sets it), is the caller's session cost at that moment and is recorded too.
 *
 * The worker must never commit: if the folder's own git HEAD moves during a round, the run is
 * reported as COMMITTED and fails. Committing is the caller's job, after review.
 *
 * Writes ~/.local/state/pis/delegate/<id>/result.json (status, finalMessage, touchedFiles, otherChanges,
 * check) per round. touchedFiles are the files the worker wrote with its write and edit tools;
 * otherChanges are the rest of the folder's changes (the caller's own edits, or bash-made files).
 * Status is done, check-failed, timeout, committed, or killed when the run was stopped.
 * Delegations older than PIS_KEEP_DAYS (default 14) are deleted at the start of each run.
 *
 * Exit code: 0 when pis finished, didn't commit, and the check (if any) passed.
 */
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { boxed } from '../bench/harness.mjs';
import { summarize } from '../bench/metrics.mjs';
import { append, VERDICTS } from './ledger.mjs';
import { DELEGATE_DIR, pruneOlderThan } from './paths.mjs';

const argv = process.argv.slice(2);
const claudeUsd = process.env.PIS_CLAUDE_USD ? Number(process.env.PIS_CLAUDE_USD) : undefined;

if (argv[0] === '--verdict') {
	const [, vid, verdict, ...note] = argv;
	if (!vid || !VERDICTS.includes(verdict)) {
		console.error(`usage: node tools/delegate.mjs --verdict <id> ${VERDICTS.join('|')} [note]`);
		process.exit(2);
	}
	if (!existsSync(join(DELEGATE_DIR, vid))) {
		console.error(`no delegation ${vid} in ${DELEGATE_DIR}`);
		process.exit(2);
	}
	append({ type: 'verdict', id: vid, verdict, ...(note.length ? { note: note.join(' ') } : {}), ...(Number.isFinite(claudeUsd) ? { claudeUsd } : {}) });
	console.log(`recorded: ${vid} ${verdict}`);
	process.exit(0);
}
const opt = (name, fallback) => {
	const i = argv.indexOf(name);
	if (i < 0) return fallback;
	const [v] = argv.splice(i, 2).slice(1);
	return v;
};
const resumeId = opt('--resume');
const dirOpt = opt('-C');
const check = opt('--check');
const timeoutS = Number(opt('--timeout', 2700));
const briefArg = argv.join(' ').trim();
if (!briefArg) {
	console.error('usage: node tools/delegate.mjs [-C <dir>] [--check "<cmd>"] [--timeout 2700] <brief | @file>\n' +
		'       node tools/delegate.mjs --resume <id> [--check "<cmd>"] <delta brief | @file>');
	process.exit(2);
}
const brief = briefArg.startsWith('@') ? readFileSync(briefArg.slice(1), 'utf8') : briefArg;

// One id names the delegation: its folder under DELEGATE_DIR and its pi session.
const root = DELEGATE_DIR;
const pruned = pruneOlderThan(root, Number(process.env.PIS_KEEP_DAYS ?? 14));
const id = resumeId ?? new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const logDir = join(root, id);
const stateFile = join(logDir, 'state.json');
let state;
if (resumeId) {
	if (!existsSync(stateFile)) {
		console.error(`no delegation ${resumeId} in ${root}`);
		process.exit(2);
	}
	state = JSON.parse(readFileSync(stateFile, 'utf8'));
	state.round++;
} else {
	mkdirSync(logDir, { recursive: true });
	state = { dir: resolve(dirOpt ?? '.'), round: 1 };
}
const { dir, round } = state;
writeFileSync(stateFile, JSON.stringify(state, null, 2));

// Checkpoint once, in a separate git dir: works in any folder, never touches its own .git.
const gitDir = join(logDir, 'git');
const git = (...a) => spawnSync('git', [`--git-dir=${gitDir}`, `--work-tree=${dir}`, ...a], { encoding: 'utf8' });
if (round === 1) {
	git('init', '-q');
	// In a git repo, borrow its objects (read-only) so unchanged files aren't stored a second time.
	const common = spawnSync('git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' });
	if (common.status === 0) writeFileSync(join(gitDir, 'objects', 'info', 'alternates'), join(common.stdout.trim(), 'objects') + '\n');
	// Borrowing only skips files the repo already stores; untracked, non-ignored files are copied.
	const untracked = common.status === 0 ? spawnSync('git', ['-C', dir, 'ls-files', '-o', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout.split('\n').filter(Boolean).length : 0;
	if (untracked > 1000) state.warning = `${untracked} untracked files that .gitignore doesn't cover were copied into the change tracking; ignore build output to make delegation cheaper.`;
	writeFileSync(stateFile, JSON.stringify(state, null, 2));
	git('add', '-A');
	git('-c', 'user.name=delegate', '-c', 'user.email=delegate@localhost', 'commit', '-q', '--allow-empty', '-m', 'before');
}

// The folder's own git, if any: HEAD must not move (the worker never commits).
const ownHead = () => spawnSync('git', ['-C', dir, 'rev-parse', '-q', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
const headBefore = ownHead();

const logFile = join(logDir, `log-${round}.jsonl`);
const t0 = Date.now();
// Logged before the run, so the ledger still knows about a round whose process was killed too
// hard to report (SIGKILL). A stop it can catch is reported below with status "killed".
append({ type: 'start', id, round, dir, ...(Number.isFinite(claudeUsd) ? { claudeUsd } : {}) });
let killed = false;
const timedOut = await new Promise((done) => {
	const out = openSync(logFile, 'w');
	const err = openSync(`${logFile}.stderr`, 'w');
	// Same --session-id every round: round 1 creates the session, later rounds continue it.
	const p = spawn('pis', ['-p', '--mode', 'json', '--session-id', id, brief], { cwd: dir, stdio: ['ignore', out, err], detached: true });
	const awake = spawn('caffeinate', ['-i', '-w', String(p.pid)], { stdio: 'ignore' });
	let late = false;
	const stopWorker = () => { try { process.kill(-p.pid, 'SIGTERM'); } catch {} };
	const timer = setTimeout(() => {
		late = true;
		stopWorker();
	}, timeoutS * 1000);
	// Stopped by the caller (Ctrl-C, a task stop): stop pis too, then report what it did so far.
	const onStop = () => { killed = true; stopWorker(); };
	process.once('SIGTERM', onStop);
	process.once('SIGINT', onStop);
	p.on('close', () => {
		clearTimeout(timer);
		process.off('SIGTERM', onStop);
		process.off('SIGINT', onStop);
		awake.kill();
		closeSync(out);
		closeSync(err);
		done(late);
	});
});
const seconds = Math.round((Date.now() - t0) / 1000);
const headAfter = ownHead();
const committed = headBefore !== headAfter;

const events = readFileSync(logFile, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
const m = summarize(events);

// What the local model read so the caller didn't have to: result size per tool.
const toolOf = new Map();
const read = {};
for (const e of events) {
	const msg = e.type === 'message_end' ? e.message : null;
	if (msg?.role === 'assistant') for (const c of msg.content ?? []) if (c.type === 'toolCall') toolOf.set(c.id, c.name);
	if (msg?.role === 'toolResult') {
		const name = msg.toolName ?? toolOf.get(msg.toolCallId) ?? '?';
		const chars = (msg.content ?? []).filter((c) => c.type === 'text').reduce((n, c) => n + c.text.length, 0);
		read[name] ??= { calls: 0, chars: 0 };
		read[name].calls++;
		read[name].chars += chars;
	}
}

// The files the worker wrote with its write and edit tools, over all rounds. The folder's diff
// can also hold the caller's own edits made while the worker ran, and those aren't the worker's
// to report or the ledger's to count.
const workerFiles = new Set(state.workerFiles ?? []);
for (const e of events) {
	const msg = e.type === 'message_end' ? e.message : null;
	if (msg?.role !== 'assistant') continue;
	for (const c of msg.content ?? []) {
		if (c.type !== 'toolCall' || (c.name !== 'write' && c.name !== 'edit')) continue;
		const path = String(c.arguments?.path ?? '');
		const rel = path && relative(dir, resolve(dir, path));
		if (rel && !rel.startsWith('..')) workerFiles.add(rel);
	}
}
state.workerFiles = [...workerFiles].sort();
writeFileSync(stateFile, JSON.stringify(state, null, 2));

// Cumulative since round 1's checkpoint.
git('add', '-A');
const allChanged = git('diff', '--cached', '--name-status', 'HEAD').stdout.trim().split('\n').filter(Boolean)
	.map((l) => { const [status, ...p] = l.split('\t'); return { status, path: p.at(-1) }; });
const touchedFiles = allChanged.filter((f) => workerFiles.has(f.path));
// Changed, but not through the worker's write or edit tools: the caller's own edits, or files the
// worker changed through bash (generated files, a moved file). Listed so nothing goes unseen.
const otherChanges = allChanged.filter((f) => !workerFiles.has(f.path));
const workerPaths = touchedFiles.map((f) => f.path);
const workerDiff = (...a) => (workerPaths.length ? git('diff', '--cached', ...a, 'HEAD', '--', ...workerPaths).stdout : '');
const stat = workerDiff('--stat').trimEnd();

let checkResult = null;
if (check) {
	const r = await boxed(dir, check);
	checkResult = { cmd: check, pass: r.code === 0, exit: r.code, tail: r.tail };
}

const status = killed ? 'killed' : timedOut ? 'timeout' : committed ? 'committed' : checkResult && !checkResult.pass ? 'check-failed' : 'done';
writeFileSync(join(logDir, 'result.json'), JSON.stringify({
	id, round, status, seconds, dir, finalMessage: m.finalText, touchedFiles, otherChanges, check: checkResult,
	turns: m.turns, toolCalls: m.toolCalls, guardBlocks: m.guardBlocks, prefilledTokens: m.uncachedPromptTokens,
	headBefore: headBefore || null, headAfter: headAfter || null,
}, null, 2));

const readSummary = Object.entries(read).map(([k, v]) => `${k} ×${v.calls} (${Math.round(v.chars / 1000)}k chars)`).join(', ') || 'nothing';
const checkLine = checkResult && `check ${checkResult.pass ? 'PASS' : `FAIL (exit ${checkResult.exit})`}: ${check}${checkResult.pass ? '' : `\n${checkResult.tail}`}`;
const reportText = [
	`delegation ${id}, round ${round}: ${status.toUpperCase()} in ${seconds}s, ${m.turns} turns, ${m.toolCalls} tool calls${m.guardBlocks ? `, ${m.guardBlocks} guard blocks` : ''}${m.providerErrors ? `, ${m.providerErrors} provider errors` : ''}`,
	...(state.warning ? [`note: ${state.warning}`] : []),
	...(committed ? [`WORKER COMMITTED: the folder's git HEAD moved ${headBefore.slice(0, 8) || '(none)'} → ${headAfter.slice(0, 8)}. Review and undo it; committing is yours.`] : []),
	`local model read: ${readSummary}; prefilled ${m.uncachedPromptTokens} tokens`,
	'',
	'final message:',
	m.finalText || '(none)',
	'',
	`changes by the worker${round > 1 ? ' (all rounds)' : ''}:`,
	stat || '(no changes)',
	...(otherChanges.length ? ['', `also changed in the folder, not through the worker's write or edit tools (your own edits, or files it changed with bash):`, ...otherChanges.map((f) => `  ${f.status} ${f.path}`)] : []),
	...(checkLine ? ['', checkLine] : []),
	'',
	...(pruned ? [`(removed ${pruned} delegation(s) older than ${process.env.PIS_KEEP_DAYS ?? 14} days)`] : []),
	`full diff: git --git-dir=${gitDir} --work-tree=${dir} diff HEAD${workerPaths.length ? ` -- ${workerPaths.map((p) => `'${p.replaceAll("'", "'\\''")}'`).join(' ')}` : ''}`,
	`rework:    node ${join(import.meta.dirname, 'delegate.mjs')} --resume ${id} [--check "..."] @<delta brief>`,
	`verdict:   node ${join(import.meta.dirname, 'delegate.mjs')} --verdict ${id} ${VERDICTS.join('|')}`,
].join('\n');
console.log(reportText);

// The ledger: what this round cost the caller (measured), and what the worker read instead.
const diffChars = workerDiff().length;
append({
	type: 'round', id, round, dir, status, seconds, turns: m.turns, toolCalls: m.toolCalls, guardBlocks: m.guardBlocks,
	local: { prompt: m.promptTokens, prefilled: m.uncachedPromptTokens, output: m.outputTokens },
	workerReadChars: Object.values(read).reduce((n, v) => n + v.chars, 0),
	paid: { briefChars: brief.length, reportChars: reportText.length, diffChars },
	...(Number.isFinite(claudeUsd) ? { claudeUsd } : {}),
});
process.exit(status === 'done' ? 0 : 1);
