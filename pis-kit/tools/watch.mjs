#!/usr/bin/env node
/**
 * watch: a live terminal view of pis delegations. No dependencies; redraws once a second.
 *
 *   node tools/watch.mjs            full screen, q or ctrl-c to quit
 *   node tools/watch.mjs --once     print one frame and exit (also when stdout isn't a terminal)
 *
 * Shows: llama-server status; each running delegation as it works (turn, context fill, speed,
 * what it is doing, its recent tool calls and guard blocks); a benchmark in progress (its current
 * run shown the same way, and its finished runs with pass/fail); and the ledger (ledger.mjs): what
 * delegating cost the caller (measured) and kept out of its context (estimated).
 *
 * A delegation is "running" while a pis process with its --session-id exists (from ps), so a
 * crashed run never shows as running. Logs are read incrementally from where the last read
 * stopped: a long run's log grows to megabytes, and only the new bytes are parsed.
 */
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { fmtTokens, fold, load, READ_DISCOUNT, runningBench, runningDelegations, totals } from './ledger.mjs';
import { LEDGER } from './paths.mjs';

const LLAMA = process.env.PIS_LLAMA_URL ?? 'http://127.0.0.1:8007';
const once = process.argv.includes('--once') || !process.stdout.isTTY;
const GUARD_PREFIX = /^(Blocked \(|Write refused|Edit refused|\[turn-cap\]|The user denied)/;

// ---- terminal helpers ------------------------------------------------------------------
const color = !process.env.NO_COLOR && process.stdout.isTTY;
const sgr = (code) => (s) => (color ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const c = { dim: sgr(2), bold: sgr(1), red: sgr(31), green: sgr(32), yellow: sgr(33), blue: sgr(34), magenta: sgr(35), cyan: sgr(36), gray: sgr(90) };
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const visible = (s) => s.replace(ANSI, '').length;

/** Cut a line to `width` visible columns, keeping colour codes intact. */
function fit(line, width) {
	if (visible(line) <= width) return line;
	let out = '', n = 0;
	for (let i = 0; i < line.length && n < width - 1; ) {
		const m = line.slice(i).match(/^\x1b\[[0-9;?]*[A-Za-z]/);
		if (m) { out += m[0]; i += m[0].length; continue; }
		out += line[i++];
		n++;
	}
	return out + '…' + (color ? '\x1b[0m' : '');
}
const pad = (s, n) => s + ' '.repeat(Math.max(0, n - visible(s)));
const lpad = (s, n) => ' '.repeat(Math.max(0, n - visible(String(s)))) + s;
const bar = (frac, width) => {
	const f = Math.max(0, Math.min(1, frac || 0));
	const full = Math.round(f * width);
	const paint = f > 0.85 ? c.red : f > 0.6 ? c.yellow : c.green;
	return paint('█'.repeat(full)) + c.gray('░'.repeat(width - full));
};
const SPARK = '▁▂▃▄▅▆▇█';
const spark = (values) => {
	const max = Math.max(1, ...values.map(Math.abs));
	return values.map((v) => (v === 0 ? c.gray('·') : (v > 0 ? c.green : c.red)(SPARK[Math.min(7, Math.floor((Math.abs(v) / max) * 7.99))]))).join('');
};
const duration = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m` : s >= 60 ? `${Math.floor(s / 60)}m${String(Math.floor(s % 60)).padStart(2, '0')}s` : `${Math.floor(s)}s`);
const signed = (n) => (n > 0 ? c.green(`+${fmtTokens(n)}`) : n < 0 ? c.red(fmtTokens(n)) : c.gray('0'));

// ---- llama-server ----------------------------------------------------------------------
async function llama() {
	try {
		const health = await fetch(`${LLAMA}/health`, { signal: AbortSignal.timeout(700) });
		if (!health.ok) return { up: false, note: `health ${health.status}` };
		const slots = await fetch(`${LLAMA}/slots`, { signal: AbortSignal.timeout(700) }).then((r) => (r.ok ? r.json() : []), () => []);
		const busy = Array.isArray(slots) && slots.some((s) => s.is_processing);
		return { up: true, busy, ctx: slots?.[0]?.n_ctx };
	} catch {
		return { up: false, note: 'not reachable' };
	}
}

// ---- live delegation logs --------------------------------------------------------------
const tails = new Map(); // log path -> incremental state

function newTail() {
	return {
		offset: 0, rest: '', turns: 0, tools: 0, errors: 0, blocks: 0, prompt: 0, prefilled: 0, output: 0,
		context: 0, phase: 'starting', recent: [], pending: new Map(), stamps: [], lastText: '', live: false,
	};
}

function argSummary(name, args = {}) {
	if (name === 'bash') return String(args.command ?? '').replace(/\s+/g, ' ');
	return String(args.path ?? args.file_path ?? args.pattern ?? JSON.stringify(args)).replace(/\s+/g, ' ');
}

function feed(t, e) {
	switch (e.type) {
		case 'turn_start':
			t.turns++;
			break;
		case 'message_update': {
			const k = e.assistantMessageEvent?.type ?? '';
			// Speed counts only bytes read live: a first read catches up on history with no real timing.
			if (k.endsWith('_delta') && t.live) t.stamps.push(Date.now());
			t.phase = k.startsWith('thinking') ? 'thinking' : k.startsWith('text') ? 'writing' : k.startsWith('toolcall') ? 'writing a tool call' : t.phase;
			break;
		}
		case 'message_end': {
			const m = e.message;
			if (m?.role !== 'assistant') break;
			const u = m.usage ?? {};
			t.prompt += (u.input ?? 0) + (u.cacheRead ?? 0);
			t.prefilled += u.input ?? 0;
			t.output += u.output ?? 0;
			t.context = (u.input ?? 0) + (u.cacheRead ?? 0) + (u.output ?? 0);
			const text = (m.content ?? []).filter((x) => x.type === 'text').map((x) => x.text).join('').trim();
			if (text) t.lastText = text;
			t.phase = 'waiting for the model';
			break;
		}
		case 'tool_execution_start':
			t.tools++;
			t.phase = `running ${e.toolName}`;
			t.pending.set(e.toolCallId, { name: e.toolName, arg: argSummary(e.toolName, e.args), mark: 'run', at: Date.now() });
			t.recent.push(t.pending.get(e.toolCallId));
			if (t.recent.length > 30) t.recent.shift();
			break;
		case 'tool_execution_end': {
			const call = t.pending.get(e.toolCallId);
			t.pending.delete(e.toolCallId);
			const text = (e.result?.content ?? []).filter((x) => x.type === 'text').map((x) => x.text).join('');
			const blocked = e.isError && GUARD_PREFIX.test(text);
			if (blocked) t.blocks++;
			else if (e.isError) t.errors++;
			if (call) {
				call.mark = blocked ? 'blocked' : e.isError ? 'error' : 'ok';
				call.note = blocked || e.isError ? text.split('\n')[0] : '';
			}
			t.phase = 'waiting for the model';
			break;
		}
	}
}

/** Parse only what was appended to the log since the last call. */
function readTail(path) {
	const t = tails.get(path) ?? newTail();
	tails.set(path, t);
	let size;
	try { size = statSync(path).size; } catch { return t; }
	if (size < t.offset) Object.assign(t, newTail()); // replaced: start over
	if (size > t.offset) {
		const fd = openSync(path, 'r');
		const buf = Buffer.alloc(size - t.offset);
		readSync(fd, buf, 0, buf.length, t.offset);
		closeSync(fd);
		t.offset = size;
		const lines = (t.rest + buf.toString('utf8')).split('\n');
		t.rest = lines.pop();
		for (const l of lines) {
			if (!l) continue;
			try { feed(t, JSON.parse(l)); } catch {}
		}
	}
	t.live = true;
	const now = Date.now();
	t.stamps = t.stamps.filter((s) => now - s < 5000);
	return t;
}

function running(bench) {
	const runs = runningDelegations().map((r) => ({ ...r, label: `${r.id}  round ${r.round}` }));
	if (bench?.live) runs.push(bench.live);
	return runs.map((r) => ({ ...r, t: readTail(r.log) }));
}

// ---- ledger (re-read only when it changes) ---------------------------------------------
let ledgerCache = { mtime: -1, ds: [] };
function ledger() {
	let mtime = 0;
	try { mtime = statSync(LEDGER).mtimeMs; } catch {}
	if (mtime !== ledgerCache.mtime) ledgerCache = { mtime, ds: fold(load()) };
	return ledgerCache.ds;
}

// ---- the frame -------------------------------------------------------------------------
const MARK = { ok: c.green('✓'), error: c.red('✗'), blocked: c.magenta('⊘'), run: c.yellow('…') };
const STATUS = { done: c.green, timeout: c.yellow, committed: c.red, 'check-failed': c.red, killed: c.yellow, 'no report': c.yellow };
const VERDICT = { accepted: c.green('accepted'), fixed: c.yellow('fixed'), redone: c.red('redone') };

function section(title, width) {
	return c.gray('─ ') + c.bold(title) + ' ' + c.gray('─'.repeat(Math.max(0, width - visible(title) - 3)));
}

async function frame(width, height) {
	const bench = runningBench();
	const [server, runs, ds] = [await llama(), running(bench), ledger()];
	const lines = [];
	const clock = new Date().toTimeString().slice(0, 8);
	const serverText = server.up
		? `${c.green('●')} llama ${server.busy ? c.yellow('busy') : c.gray('idle')}${server.ctx ? c.gray(` · ctx ${fmtTokens(server.ctx)}`) : ''}`
		: `${c.red('●')} llama ${c.red(server.note)}`;
	const title = `${c.bold(c.cyan('pis'))} ${c.gray('watch')}`;
	lines.push(pad(title, width - visible(serverText) - visible(clock) - 3) + serverText + '   ' + c.gray(clock));
	lines.push('');

	// Running delegations.
	lines.push(section(runs.length ? `running (${runs.length})` : 'running', width));
	if (!runs.length) lines.push(c.gray('  nothing running'));
	for (const r of runs) {
		const t = r.t;
		const elapsed = (Date.now() - r.started) / 1000;
		const rate = t.stamps.length / 5;
		lines.push(`  ${c.bold(basename(r.dir))} ${c.gray(r.label)}  ${c.cyan(duration(elapsed))}  turn ${c.bold(t.turns)}  ${t.tools} tools` +
			`${t.errors ? `  ${c.red(`${t.errors} error${t.errors === 1 ? '' : 's'}`)}` : ''}${t.blocks ? `  ${c.magenta(`${t.blocks} guard blocks`)}` : ''}`);
		const ctxW = Math.max(10, Math.min(30, width - 60));
		lines.push(`    context ${bar(server.ctx ? t.context / server.ctx : 0, ctxW)} ${fmtTokens(t.context)}${server.ctx ? c.gray(` / ${fmtTokens(server.ctx)}`) : ''}` +
			`   ${rate ? c.yellow(`${rate.toFixed(0)} tok/s`) : c.gray('— tok/s')}   ${c.cyan(t.phase)}`);
		lines.push(c.gray(`    local tokens: ${fmtTokens(t.prompt)} read (${fmtTokens(t.prefilled)} prefilled), ${fmtTokens(t.output)} written`));
		const room = Math.max(3, Math.min(10, height - 22 - (runs.length - 1) * 8));
		for (const call of t.recent.slice(-room)) {
			const arg = call.arg.split(`cd ${r.dir} && `).join('').split(`${r.dir}/`).join('');
			lines.push(`    ${MARK[call.mark]} ${c.bold(call.name.padEnd(5))} ${arg}${call.note ? c.gray(`  ← ${call.note}`) : ''}`);
		}
	}
	lines.push('');

	// The benchmark in progress: its finished runs so far.
	if (bench) {
		const passed = bench.done.filter((r) => r.pass).length;
		lines.push(section(`benchmark ${bench.stamp}  ${bench.done.length} done, ${passed} passed`, width));
		if (!bench.done.length) lines.push(c.gray('  first run in progress'));
		for (const r of bench.done) {
			const mark = r.pass ? c.green('PASS') : c.red('fail');
			lines.push(`  ${mark}  ${pad(r.task, 20)} ${pad(r.config, 7)} r${r.rep}  ${lpad(String(r.turns), 3)} turns  ${lpad(duration(r.seconds), 7)}${r.timedOut ? c.yellow(' timeout') : ''}  ${c.gray(r.detail ?? '')}`);
		}
		lines.push('');
	}

	// Ledger totals.
	lines.push(section('ledger', width));
	if (!ds.length) {
		lines.push(c.gray(`  no delegations recorded yet (${LEDGER})`));
	} else {
		const day = new Date();
		day.setHours(0, 0, 0, 0);
		const head = ['', 'runs', 'accepted', 'fixed', 'redone', 'pending', 'paid', 'kept out', 'net', 'local tok'];
		const w = [8, 5, 9, 6, 7, 8, 8, 9, 8, 10];
		lines.push(c.gray(head.map((h, i) => (i ? lpad(h, w[i]) : pad(h, w[i]))).join('')));
		for (const [label, since] of [['today', day.getTime()], ['7 days', Date.now() - 7 * 86400_000], ['all', 0]]) {
			const t = totals(ds, since);
			const cells = [label, t.delegations, t.accepted ? c.green(t.accepted) : c.gray(0), t.fixed ? c.yellow(t.fixed) : c.gray(0),
				t.redone ? c.red(t.redone) : c.gray(0), t.pending ? c.cyan(t.pending) : c.gray(0), fmtTokens(t.paid), fmtTokens(t.keptOut), signed(t.net),
				fmtTokens(t.localPrompt + t.localOutput)];
			lines.push(cells.map((x, i) => (i ? lpad(String(x), w[i]) : pad(String(x), w[i]))).join(''));
		}
		// Net per day over the last 14 days.
		const days = Array.from({ length: 14 }, (_, i) => {
			const start = new Date(day.getTime() - (13 - i) * 86400_000).getTime();
			return ds.filter((d) => { const t = Date.parse(d.startedAt); return t >= start && t < start + 86400_000; }).reduce((n, d) => n + d.net, 0);
		});
		const usd = totals(ds);
		lines.push(`  net per day, 14 days ${spark(days)}` + (usd.claudeUsdKnown ? c.gray(`   measured Claude cost launch→verdict: $${usd.claudeUsd.toFixed(2)} over ${usd.claudeUsdKnown}`) : ''));
		lines.push('');
		lines.push(section('latest', width));
		const room = Math.max(2, height - lines.length - 3);
		for (const d of ds.slice(-room).reverse()) {
			const st = (STATUS[d.status] ?? c.gray)(d.status.padEnd(12));
			lines.push(`  ${c.gray(d.id)}  ${pad(d.repo.slice(0, 16), 16)}  ${st} ${pad(VERDICT[d.verdict] ?? c.cyan('pending'), 9)} ${lpad(signed(d.net), 7)}  ${c.gray(`${d.rounds.length}r ${duration(d.seconds)}`)}`);
		}
	}
	while (!once && lines.length < height - 1) lines.push('');
	lines.length = Math.min(lines.length, height - 1);
	lines.push(c.gray(`q quit · paid = measured chars into Claude's context · kept out ≈ worker reads × ${READ_DISCOUNT} · tokens ≈ chars/4`));
	return lines.map((l) => fit(l, width));
}

// ---- main loop -------------------------------------------------------------------------
if (once) {
	const lines = await frame(process.stdout.columns || 100, 40);
	console.log(lines.join('\n').replace(/\n+$/, ''));
	process.exit(0);
}

const out = process.stdout;
const restore = () => out.write('\x1b[?25h\x1b[?1049l');
out.write('\x1b[?1049h\x1b[?25l');
process.on('exit', restore);
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
if (process.stdin.isTTY) {
	process.stdin.setRawMode(true);
	process.stdin.resume();
	process.stdin.on('data', (k) => { if (k[0] === 3 || String(k).toLowerCase() === 'q') process.exit(0); });
}
let drawing = false;
async function draw() {
	if (drawing) return;
	drawing = true;
	try {
		const lines = await frame(out.columns || 100, out.rows || 30);
		out.write('\x1b[H' + lines.map((l) => l + '\x1b[K').join('\n') + '\x1b[J');
	} finally {
		drawing = false;
	}
}
out.on('resize', draw);
await draw();
setInterval(draw, 1000);
