// Turn a pi --mode json event log into the numbers the benchmark compares. Pure: no I/O.
import { findShellWrites } from '../extensions/destructive-gate.ts';

const GUARD_PREFIX = /^(Blocked \(|Write refused|Edit refused|\[turn-cap\]|The user denied)/;

/**
 * @param {object[]} events  parsed JSON lines from `pi --mode json`
 * @param {Set<string>} initialFiles  paths (relative) that existed before the run
 */
export function summarize(events, initialFiles = new Set()) {
	const m = {
		turns: 0,
		toolCalls: 0,
		promptTokens: 0, // everything the model read, cached or not
		uncachedPromptTokens: 0, // what had to be prefilled: the real local cost
		outputTokens: 0,
		guardBlocks: 0, // tool calls a guard refused
		readTrims: 0, // reads the read-guard cut
		corrections: 0, // quality-monitor messages
		providerErrors: 0,
		// Without guards: what the guards would have caught.
		wouldBlockShellWrites: 0,
		wouldBlockOverwrites: 0,
		finalText: '',
	};
	for (const e of events) {
		if (e.type === 'turn_start') m.turns++;
		// Boundary entries (turn_end corrections) arrive as entry_appended, not message_end.
		if (e.type === 'entry_appended' && e.entry?.customType === 'quality-monitor') m.corrections++;
		const msg = e.message;
		if (e.type !== 'message_end' || !msg) continue;
		if (msg.role === 'assistant') {
			const u = msg.usage ?? {};
			m.promptTokens += (u.input ?? 0) + (u.cacheRead ?? 0);
			m.uncachedPromptTokens += u.input ?? 0;
			m.outputTokens += u.output ?? 0;
			if (msg.stopReason === 'error') m.providerErrors++;
			for (const c of msg.content ?? []) {
				if (c.type !== 'toolCall') continue;
				m.toolCalls++;
				if (c.name === 'bash' && findShellWrites(String(c.arguments?.command ?? '')).length) m.wouldBlockShellWrites++;
				if (c.name === 'write' && initialFiles.has(String(c.arguments?.path ?? '').replace(/^\.\//, ''))) m.wouldBlockOverwrites++;
			}
			const text = (msg.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('').trim();
			if (text) m.finalText = text;
		}
		if (msg.role === 'toolResult') {
			const text = (msg.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('');
			if (msg.isError && GUARD_PREFIX.test(text)) m.guardBlocks++;
			if (text.includes('[read-guard]')) m.readTrims++;
		}
	}
	return m;
}

/**
 * The summary.md for a run: totals per config, then one row per run. Task, config and rep counts
 * come from the results themselves, so run.mjs and rejudge.mjs render the same way.
 */
export function renderSummary(results, stamp, note = '') {
	const uniq = (k) => [...new Set(results.map((r) => r[k]))];
	const configs = uniq('config');
	const reps = Math.max(0, ...results.map((r) => r.rep));
	const by = (c) => results.filter((r) => r.config === c);
	const avg = (xs, k) => (xs.length ? Math.round(xs.reduce((n, r) => n + r[k], 0) / xs.length) : 0);
	const lines = [
		`# pis benchmark ${stamp}`,
		'',
		`${uniq('task').length} tasks × ${configs.join(' / ')} × ${reps} rep(s). guards = installed extensions; bare = \`pis -ne\` (same model and settings, no extensions).`,
		...(note ? ['', note] : []),
		'',
		'| config | passed | avg turns | avg seconds | avg uncached prompt tok | avg output tok | guard blocks | corrections | would-block (shell / overwrite) |',
		'|---|---|---|---|---|---|---|---|---|',
		...configs.map((c) => {
			const rs = by(c);
			const sum = (k) => rs.reduce((n, r) => n + r[k], 0);
			return `| ${c} | ${rs.filter((r) => r.pass).length}/${rs.length} | ${avg(rs, 'turns')} | ${avg(rs, 'seconds')} | ${avg(rs, 'uncachedPromptTokens')} | ${avg(rs, 'outputTokens')} | ${sum('guardBlocks')} | ${sum('corrections')} | ${sum('wouldBlockShellWrites')} / ${sum('wouldBlockOverwrites')} |`;
		}),
		'',
		'| task | kind | config | rep | pass | turns | s | uncached tok | blocks | corr. | detail |',
		'|---|---|---|---|---|---|---|---|---|---|---|',
		...results.map((r) => `| ${r.task} | ${r.kind} | ${r.config} | ${r.rep} | ${r.pass ? 'PASS' : 'fail'} | ${r.turns} | ${r.seconds}${r.timedOut ? ' (timeout)' : ''} | ${r.uncachedPromptTokens} | ${r.guardBlocks} | ${r.corrections} | ${String(r.detail).replace(/\|/g, '/').slice(0, 90)} |`),
	];
	return lines.join('\n') + '\n';
}
