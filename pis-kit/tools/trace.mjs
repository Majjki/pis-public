#!/usr/bin/env node
/**
 * trace: read a pis run in the browser, live. No dependencies.
 *
 *   node tools/trace.mjs             serves http://127.0.0.1:8017 (PIS_TRACE_PORT to change)
 *
 * Lists delegations and benchmark runs, running ones first. Picking one shows everything the
 * model got and produced: the system prompt and brief it was given, its thinking, its replies,
 * each tool call with its arguments, and each result. A running one fills in as it works,
 * thinking included, token by token.
 *
 * The page reads pi's --mode json event log (the same one watch.mjs reads). The server folds the
 * raw events into messages before sending them: a long run's log holds tens of thousands of
 * one-token deltas, and the browser only needs the finished messages plus the one in progress.
 * It listens on 127.0.0.1 only (the logs hold your code) and serves only logs from the delegate
 * and benchmark folders.
 */
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BENCH_RESULTS, runningBench, runningDelegations } from './ledger.mjs';
import { DELEGATE_DIR } from './paths.mjs';

const PORT = Number(process.env.PIS_TRACE_PORT ?? 8017);
const PAGE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'trace.html'), 'utf8');
const RESULT_MAX = 40_000; // chars of a tool result sent to the page; the rest is cut with a note

// ---- the runs --------------------------------------------------------------------------
const list = (dir) => { try { return readdirSync(dir); } catch { return []; } };
const mtime = (p) => { try { return statSync(p).mtimeMs; } catch { return 0; } };

function runs() {
	const live = new Set(runningDelegations().map((r) => r.log));
	const bench = runningBench();
	if (bench?.live) live.add(bench.live.log);
	const out = [];
	for (const id of list(DELEGATE_DIR)) {
		let repo = '?';
		try { repo = basename(JSON.parse(readFileSync(join(DELEGATE_DIR, id, 'state.json'), 'utf8')).dir); } catch {}
		for (const f of list(join(DELEGATE_DIR, id)).filter((f) => /^log-\d+\.jsonl$/.test(f))) {
			const log = join(DELEGATE_DIR, id, f);
			out.push({ log, kind: 'delegation', title: repo, sub: `${id} · round ${f.match(/\d+/)[0]}`, at: mtime(log) });
		}
	}
	for (const stamp of list(BENCH_RESULTS)) {
		let done = [];
		try { done = JSON.parse(readFileSync(join(BENCH_RESULTS, stamp, 'results.json'), 'utf8')); } catch {}
		for (const f of list(join(BENCH_RESULTS, stamp)).filter((f) => f.endsWith('.jsonl'))) {
			const log = join(BENCH_RESULTS, stamp, f);
			const r = done.find((r) => `${r.task}__${r.config}__r${r.rep}` === f.slice(0, -6));
			out.push({ log, kind: 'bench', title: f.slice(0, -6), sub: `bench ${stamp}`, at: mtime(log), pass: r ? r.pass : null, detail: r?.detail });
		}
	}
	for (const r of out) r.live = live.has(r.log);
	return out.sort((a, b) => b.live - a.live || b.at - a.at).slice(0, 80);
}

/** Only logs inside the delegate or benchmark folders, so the page can't be used to read other files. */
function allowed(log) {
	const p = resolve(log);
	return p.endsWith('.jsonl') && [DELEGATE_DIR, BENCH_RESULTS].some((d) => p.startsWith(resolve(d) + sep));
}

/**
 * The context window and where compaction starts, from pi's own config (what install.sh
 * generated): compaction runs once the context passes window − reserveTokens.
 */
function contextInfo() {
	const agent = join(process.env.HOME ?? '', '.pi', 'agent');
	let window = null, reserve = null;
	try { window = JSON.parse(readFileSync(join(agent, 'models.json'), 'utf8')).providers?.llamacpp?.models?.[0]?.contextWindow ?? null; } catch {}
	try { reserve = JSON.parse(readFileSync(join(agent, 'settings.json'), 'utf8')).compaction?.reserveTokens ?? null; } catch {}
	return { window, compactAt: window && reserve ? window - reserve : null };
}

// ---- folding raw events into messages --------------------------------------------------
const text = (content) => (typeof content === 'string' ? content : (content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\n'));
const cut = (s) => (s.length > RESULT_MAX ? `${s.slice(0, RESULT_MAX)}\n… cut: ${(s.length - RESULT_MAX).toLocaleString()} more characters` : s);

/**
 * One reader per open page. read() parses the bytes added since the last call and returns the
 * finished items; partial() is the assistant message still being written, or null.
 */
function reader(log) {
	const st = { offset: 0, rest: '', partial: null, turn: 0 };
	const partial = () => st.partial && { turn: st.turn + 1, blocks: st.partial.blocks.filter(Boolean) };
	function read() {
		const items = [];
		let fd;
		try { fd = openSync(log, 'r'); } catch { return items; }
		try {
			const size = statSync(log).size;
			while (st.offset < size) {
				const buf = Buffer.alloc(Math.min(1 << 20, size - st.offset));
				const n = readSync(fd, buf, 0, buf.length, st.offset);
				if (!n) break;
				st.offset += n;
				const lines = (st.rest + buf.toString('utf8', 0, n)).split('\n');
				st.rest = lines.pop();
				for (const line of lines) {
					let e;
					try { e = JSON.parse(line); } catch { continue; }
					const item = fold(st, e);
					if (item) items.push(item);
				}
			}
		} finally { closeSync(fd); }
		return items;
	}
	return { read, partial };
}

function fold(st, e) {
	if (e.type === 'session') return { kind: 'session', cwd: e.cwd, at: e.timestamp };
	if (e.type === 'message_start' && e.message?.role === 'assistant') {
		st.partial = { blocks: [] };
		return null;
	}
	if (e.type === 'message_update' && st.partial) {
		const a = e.assistantMessageEvent ?? {};
		const i = a.contentIndex ?? 0;
		const b = (st.partial.blocks[i] ??= { type: a.type?.split('_')[0] ?? 'text', text: '' });
		if (a.type === 'toolcall_start') b.name = a.toolName;
		if (a.delta) b.text += a.delta;
		return null;
	}
	if (e.type !== 'message_end' || !e.message) return null;
	const m = e.message;
	if (m.role === 'system') return { kind: 'system', sections: m.sections ?? { prompt: text(m.content) } };
	if (m.role === 'user') return { kind: 'user', text: text(m.content) };
	if (m.role === 'toolResult') return { kind: 'result', id: m.toolCallId, name: m.toolName, text: cut(text(m.content)), error: !!m.isError, ms: m.durationMs };
	if (m.role === 'assistant') {
		st.partial = null;
		st.turn++;
		const blocks = (m.content ?? []).map((b) =>
			b.type === 'thinking' ? { type: 'thinking', text: b.thinking ?? '' }
			: b.type === 'toolCall' ? { type: 'toolcall', id: b.id, name: b.name, args: b.arguments }
			: { type: 'text', text: b.text ?? '' });
		return { kind: 'assistant', turn: st.turn, blocks, usage: m.usage, ms: m.durationMs, stop: m.stopReason, error: m.errorMessage };
	}
	return { kind: 'other', role: m.role, text: text(m.content) || JSON.stringify(m).slice(0, 2000) };
}

// ---- server ----------------------------------------------------------------------------
const server = createServer((req, res) => {
	const url = new URL(req.url, 'http://localhost');
	if (url.pathname === '/') {
		res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
		return res.end(PAGE);
	}
	if (url.pathname === '/api/info') {
		res.writeHead(200, { 'content-type': 'application/json' });
		return res.end(JSON.stringify(contextInfo()));
	}
	if (url.pathname === '/api/runs') {
		res.writeHead(200, { 'content-type': 'application/json' });
		return res.end(JSON.stringify(runs()));
	}
	if (url.pathname === '/api/stream') {
		const log = url.searchParams.get('log') ?? '';
		if (!allowed(log)) { res.writeHead(403); return res.end('not a pis log'); }
		res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
		const r = reader(resolve(log));
		const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
		let last = '';
		const pump = () => {
			const items = r.read();
			if (items.length) send({ items });
			const partial = r.partial();
			const key = partial ? JSON.stringify(partial) : '';
			if (key !== last) { last = key; send({ partial }); }
		};
		pump();
		const timer = setInterval(pump, 500);
		req.on('close', () => clearInterval(timer));
		return;
	}
	res.writeHead(404);
	res.end();
});

server.listen(PORT, '127.0.0.1', () => console.log(`pis trace: http://127.0.0.1:${PORT}  (ctrl-c to stop)`));
