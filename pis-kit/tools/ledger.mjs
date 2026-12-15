#!/usr/bin/env node
/**
 * ledger: what delegating to pis costs and (roughly) saves, one line per event in
 * ~/.local/state/pis/ledger.jsonl. Outside the delegate folders, so the 14-day prune keeps it.
 *
 *   node tools/ledger.mjs                  totals for today, 7 days, all time + the latest delegations
 *   node tools/ledger.mjs --json           the folded delegations, for other tools
 *   node tools/ledger.mjs --status         one small JSON object: totals, latest, running (the Claude Code mod reads it)
 *
 * Also exports what is running right now, for watch.mjs and trace.mjs: runningDelegations() and
 * runningBench().
 *
 * Entries (written by delegate.mjs):
 *   start    a round began (so a round killed before it could report still shows, as "no report")
 *   round    one pis round: local tokens, what the worker read, what reached the caller
 *   verdict  the caller's judgement after review: accepted | fixed | redone
 *
 * Measured vs estimated, kept apart on purpose:
 *   paid      MEASURED  chars that entered the caller's context: brief + report + the diff of the
 *                       files the worker wrote
 *   claudeUsd MEASURED  the caller's session cost at launch and at verdict (from the Claude Code
 *                       mod, when installed); the difference includes any other work in between
 *   keptOut   ESTIMATE  what the worker read × PIS_READ_DISCOUNT (default 0.5: a stronger model
 *                       reads less than the local one, which retries and explores more)
 *   net       ESTIMATE  keptOut − paid; a "redone" delegation keeps nothing out, so it's −paid
 * What net leaves out, and why claudeUsd is the number to trust: every call the caller makes
 * re-reads its whole context, and a delegation adds about five or six of them (brief, launch,
 * report, diff, verdict). With a large context those calls cost far more than the characters
 * counted here. On one real task net showed −7k tokens while the delegation cost the caller about
 * 1.8M extra cache-read tokens.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BENCH_DIR, DELEGATE_DIR, LEDGER } from './paths.mjs';

export const BENCH_RESULTS = join(dirname(fileURLToPath(import.meta.url)), '..', 'bench', 'results');

export const CHARS_PER_TOKEN = 4;
export const READ_DISCOUNT = Number(process.env.PIS_READ_DISCOUNT ?? 0.5);
export const VERDICTS = ['accepted', 'fixed', 'redone'];

export function append(entry) {
	mkdirSync(dirname(LEDGER), { recursive: true });
	appendFileSync(LEDGER, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
}

export function load(file = LEDGER) {
	if (!existsSync(file)) return [];
	return readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}

const tok = (chars) => Math.round(chars / CHARS_PER_TOKEN);

/** Group entries by delegation id, oldest first, with the measured and estimated figures. */
export function fold(entries) {
	const byId = new Map();
	const started = new Map(); // `${id}#${round}` -> its start entry, until the round reports
	for (const e of entries) {
		if (!e.id) continue;
		const d = byId.get(e.id) ?? { id: e.id, dir: null, startedAt: e.at, rounds: [], verdict: null, usdAtLaunch: null, usdAtVerdict: null };
		byId.set(e.id, d);
		if (e.type === 'start') {
			d.dir ??= e.dir;
			started.set(`${e.id}#${e.round}`, e);
			if (d.usdAtLaunch === null && typeof e.claudeUsd === 'number') d.usdAtLaunch = e.claudeUsd;
		}
		if (e.type === 'round') {
			started.delete(`${e.id}#${e.round}`);
			d.dir ??= e.dir;
			d.rounds.push(e);
			if (d.usdAtLaunch === null && typeof e.claudeUsd === 'number') d.usdAtLaunch = e.claudeUsd;
		}
		if (e.type === 'verdict') {
			d.verdict = e.verdict;
			d.note = e.note;
			if (typeof e.claudeUsd === 'number') d.usdAtVerdict = e.claudeUsd;
		}
	}
	// A round that started but never reported is still running, or was killed too hard to report.
	for (const s of started.values()) byId.get(s.id).rounds.push({ type: 'round', id: s.id, round: s.round, dir: s.dir, status: 'no report', seconds: 0 });
	return [...byId.values()].map((d) => {
		d.rounds.sort((a, b) => a.round - b.round);
		const sum = (f) => d.rounds.reduce((n, r) => n + (f(r) ?? 0), 0);
		const paid = tok(sum((r) => r.paid?.briefChars) + sum((r) => r.paid?.reportChars) + sum((r) => r.paid?.diffChars));
		const workerRead = tok(sum((r) => r.workerReadChars));
		const keptOut = d.verdict === 'redone' ? 0 : Math.round(workerRead * READ_DISCOUNT);
		const last = d.rounds.at(-1);
		return {
			...d,
			repo: d.dir ? basename(d.dir) : '?',
			status: last?.status ?? '?',
			seconds: sum((r) => r.seconds),
			local: { prompt: sum((r) => r.local?.prompt), prefilled: sum((r) => r.local?.prefilled), output: sum((r) => r.local?.output) },
			paid,
			workerRead,
			keptOut,
			net: keptOut - paid,
			claudeUsd: d.usdAtLaunch !== null && d.usdAtVerdict !== null ? d.usdAtVerdict - d.usdAtLaunch : null,
		};
	});
}

/** Totals over the delegations started at or after `since` (ms). */
export function totals(delegations, since = 0) {
	const ds = delegations.filter((d) => Date.parse(d.startedAt) >= since);
	const t = { delegations: ds.length, rounds: 0, accepted: 0, fixed: 0, redone: 0, pending: 0, paid: 0, keptOut: 0, net: 0, localPrompt: 0, localOutput: 0, seconds: 0, claudeUsd: 0, claudeUsdKnown: 0 };
	for (const d of ds) {
		t.rounds += d.rounds.length;
		t[d.verdict ?? 'pending']++;
		t.paid += d.paid;
		t.keptOut += d.keptOut;
		t.net += d.net;
		t.localPrompt += d.local.prompt;
		t.localOutput += d.local.output;
		t.seconds += d.seconds;
		if (d.claudeUsd !== null) { t.claudeUsd += d.claudeUsd; t.claudeUsdKnown++; }
	}
	return t;
}

/**
 * Delegations whose pis process is alive right now (found by its --session-id in ps), so a
 * crashed run never counts as running. Returns { id, round, dir, log, started }.
 */
export function runningDelegations() {
	if (!existsSync(DELEGATE_DIR)) return [];
	const ps = spawnSync('ps', ['-axo', 'command'], { encoding: 'utf8' }).stdout ?? '';
	const live = new Set([...ps.matchAll(/--session-id (\S+)/g)].map((m) => m[1]));
	const out = [];
	for (const id of readdirSync(DELEGATE_DIR)) {
		if (!live.has(id)) continue;
		try {
			const state = JSON.parse(readFileSync(join(DELEGATE_DIR, id, 'state.json'), 'utf8'));
			const log = join(DELEGATE_DIR, id, `log-${state.round}.jsonl`);
			const st = statSync(log);
			out.push({ id, round: state.round, dir: state.dir, log, started: st.birthtimeMs || st.ctimeMs });
		} catch {}
	}
	return out;
}

/**
 * The benchmark in progress, if any, found without help from the runner: a `bench/run.mjs`
 * process is alive, its run is the newest folder in bench/results, finished runs are the ones in
 * its results.json, and the run in progress is the newest log not among them.
 * Returns { stamp, done: results.json rows, live: { label, dir, log, started } | null }.
 */
export function runningBench() {
	const ps = spawnSync('ps', ['-axo', 'command'], { encoding: 'utf8' }).stdout ?? '';
	if (!/^\S*node\s[^\n]*bench\/run\.mjs/m.test(ps)) return null;
	let stamp;
	try { stamp = readdirSync(BENCH_RESULTS).filter((n) => /^\d{4}-/.test(n)).sort().at(-1); } catch {}
	if (!stamp) return null;
	const dir = join(BENCH_RESULTS, stamp);
	let done = [];
	try { done = JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8')); } catch {}
	const finished = new Set(done.map((r) => `${r.task}__${r.config}__r${r.rep}`));
	const current = readdirSync(dir)
		.filter((n) => n.endsWith('.jsonl') && !finished.has(n.slice(0, -6)))
		.map((n) => { const st = statSync(join(dir, n)); return { name: n.slice(0, -6), started: st.birthtimeMs || st.ctimeMs }; })
		.sort((a, b) => a.started - b.started)
		.at(-1);
	const live = current && { label: `bench ${stamp}`, dir: join(BENCH_DIR, stamp, current.name), log: join(dir, `${current.name}.jsonl`), started: current.started };
	return { stamp, done, live };
}

export const fmtTokens = (n) => (Math.abs(n) >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

// ---- CLI -------------------------------------------------------------------------------
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	const ds = fold(load());
	if (process.argv.includes('--status')) {
		const day = new Date();
		day.setHours(0, 0, 0, 0);
		console.log(JSON.stringify({
			today: totals(ds, day.getTime()), week: totals(ds, Date.now() - 7 * 86400_000), all: totals(ds),
			latest: ds.slice(-5).reverse().map(({ id, repo, status, verdict, net, rounds, seconds }) => ({ id, repo, status, verdict, net, rounds: rounds.length, seconds })),
			running: runningDelegations().map(({ id, round, dir, started }) => ({ id, round, repo: basename(dir), seconds: Math.round((Date.now() - started) / 1000) })),
			readDiscount: READ_DISCOUNT,
		}));
		process.exit(0);
	}
	if (process.argv.includes('--json')) {
		console.log(JSON.stringify(ds, null, 2));
		process.exit(0);
	}
	if (!ds.length) {
		console.log(`no delegations yet (${LEDGER})`);
		process.exit(0);
	}
	const day = new Date();
	day.setHours(0, 0, 0, 0);
	const rows = [['', 'runs', 'accepted', 'fixed', 'redone', 'pending', 'paid (measured)', 'kept out (est.)', 'net (est.)', 'local tokens']];
	for (const [label, since] of [['today', day.getTime()], ['7 days', Date.now() - 7 * 86400_000], ['all', 0]]) {
		const t = totals(ds, since);
		rows.push([label, t.delegations, t.accepted, t.fixed, t.redone, t.pending, fmtTokens(t.paid), fmtTokens(t.keptOut), fmtTokens(t.net), fmtTokens(t.localPrompt + t.localOutput)]);
	}
	const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
	for (const r of rows) console.log(r.map((c, i) => String(c).padStart(widths[i])).join('  '));
	console.log(`\ntokens ≈ chars/${CHARS_PER_TOKEN}; kept out = worker reads × ${READ_DISCOUNT} (PIS_READ_DISCOUNT); a redone delegation keeps nothing out.`);
	console.log('net counts characters only. It leaves out your extra calls around each delegation, which re-read');
	console.log('your whole context every time, so it flatters delegation when your context is large.');
	const all = totals(ds);
	if (all.claudeUsdKnown) console.log(`measured Claude cost, launch → verdict: $${all.claudeUsd.toFixed(2)} over ${all.claudeUsdKnown} delegation(s) (includes other work done meanwhile). Trust this over net.`);
	console.log('\nlatest:');
	for (const d of ds.slice(-8).reverse()) {
		console.log(`  ${d.id}  ${d.repo.padEnd(14).slice(0, 14)}  ${d.status.padEnd(12)}  ${(d.verdict ?? 'pending').padEnd(8)}  net ${fmtTokens(d.net).padStart(6)}  ${d.rounds.length} round(s), ${d.seconds}s`);
	}
}
