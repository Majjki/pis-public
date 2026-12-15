#!/usr/bin/env node
/**
 * tune: find the llama-server flags that make THIS Mac fastest for agent work, with llama-bench.
 *
 *   node tune/tune.mjs --bench <path to llama-bench> --model <first .gguf file> \
 *       [--extra "-ot per_layer_token_embd=CPU"] [--ctx 131072] [--prefill 5000] [--generate 1800]
 *
 * Stop llama-server first: a second copy of the model fights for memory and GPU, and the
 * numbers come out wrong (it refuses to run while one is up; --force overrides).
 *
 * What it measures, in agent terms:
 *   memory      does the model fit the GPU working set? If not, how many MoE expert layers must
 *               stay on the CPU (--n-cpu-moe)
 *   prefill     reading the prompt, at 8k depth: the bottleneck for an agent on Apple Silicon
 *   generation  writing tokens, at depth 0 and 16k (where agent runs actually sit)
 * and ranks configs by estimated seconds per task:
 *   prefill tokens / prefill speed + generated tokens / generation speed.
 *
 * Not measured: speculative decoding (--spec-type draft-mtp etc.). llama-bench has no option for
 * it, so real generation speed with MTP is higher than reported here. Keep your spec flags.
 *
 * The decision functions are pure and tested in tune.test.mts.
 */

// ---- pure part -------------------------------------------------------------------------

const GB = 1024 ** 3;
/** Leave this share of the GPU working set for the KV cache, compute buffers and macOS. */
export const FIT_SHARE = 0.8;

/** Which sweeps to run. `fits` decides whether the --n-cpu-moe sweep is needed. */
export function planSweeps({ modelBytes, workingSetBytes }) {
	const fits = modelBytes <= workingSetBytes * FIT_SHARE;
	return {
		fits,
		memory: fits ? null : ['-ncmoe', '0,8,16,24,32,40', '-p', '512', '-n', '32'],
		prefill: ['-p', '2048', '-n', '0', '-d', '8192', '-fa', 'on,off', '-ub', '512,1024,2048', '-b', '2048'],
		generation: (best) => ['-p', '0', '-n', '128', '-d', '0,16384', '-fa', best.fa, '-ub', String(best.ub), '-b', '2048'],
	};
}

/** Estimated seconds for one agent task with this prefill and generation speed (tokens/s). */
export const taskSeconds = (ppTs, tgTs, w) => w.prefill / ppTs + w.generate / tgTs;

/** Rows are llama-bench jsonl records. Returns the fastest prefill config. */
export function bestPrefill(rows) {
	const pp = rows.filter((r) => r.n_prompt > 0 && r.n_gen === 0);
	if (!pp.length) throw new Error('no prefill results');
	const best = pp.reduce((a, b) => (b.avg_ts > a.avg_ts ? b : a));
	return { fa: flashName(best.flash_attn), ub: best.n_ubatch, ppTs: best.avg_ts };
}

/** flash_attn is reported as a number (-1 auto, 0 off, 1 on) or a string, depending on build. */
export const flashName = (v) => (v === 1 || v === 'on' || v === true ? 'on' : v === 0 || v === 'off' || v === false ? 'off' : 'auto');

/**
 * Pick the KV cache type. q8_0 halves the cache's memory; take it when memory is tight, or when it
 * costs under 3% generation speed at depth (it often does nothing to speed on Metal).
 */
export function chooseKvType(rows, { tight }) {
	const at = (t) => rows.find((r) => r.n_gen > 0 && r.n_depth > 0 && r.type_k === t)?.avg_ts;
	const f16 = at('f16');
	const q8 = at('q8_0');
	if (q8 === undefined) return { type: 'f16', tgTs: f16 };
	if (f16 === undefined || tight || q8 >= f16 * 0.97) return { type: 'q8_0', tgTs: q8 };
	return { type: 'f16', tgTs: f16 };
}

/** The fewest MoE layers on CPU that still let the model run (the sweep fails or slows to a crawl above that). */
export function chooseCpuMoe(rows) {
	const ok = rows.filter((r) => r.avg_ts > 0).sort((a, b) => a.n_cpu_moe - b.n_cpu_moe);
	return ok.length ? ok[0].n_cpu_moe : null;
}

export function serverFlags({ fa, ub, kv, ncmoe }) {
	const f = ['-ngl', '99', '-fa', fa, '-ub', String(ub), '-b', String(Math.max(2048, ub))];
	if (kv !== 'f16') f.push('-ctk', kv, '-ctv', kv);
	if (ncmoe) f.push('--n-cpu-moe', String(ncmoe));
	return f;
}

// ---- I/O part --------------------------------------------------------------------------

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function bench(benchPath, model, extra, sweep) {
	const args = ['-m', model, '-ngl', '99', '-r', '3', '-o', 'jsonl', ...extra, ...sweep];
	console.log(`  llama-bench ${sweep.join(' ')}`);
	const r = spawnSync(benchPath, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
	if (r.status !== 0) console.log(`  (exit ${r.status}: ${r.stderr.trim().split('\n').slice(-2).join(' | ')})`);
	return r.stdout.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
}

/** Total size of a model, all shards of a split gguf included. */
function modelBytes(model) {
	const m = basename(model).match(/^(.*)-\d{5}-of-(\d{5})\.gguf$/);
	if (!m) return statSync(model).size;
	return readdirSync(dirname(model))
		.filter((f) => f.startsWith(`${m[1]}-`) && f.endsWith(`-of-${m[2]}.gguf`))
		.reduce((n, f) => n + statSync(join(dirname(model), f)).size, 0);
}

function workingSetBytes(benchPath) {
	const r = spawnSync(benchPath, ['--list-devices'], { encoding: 'utf8' });
	const mb = (r.stderr + r.stdout).match(/recommendedMaxWorkingSetSize\s*=\s*([\d.]+)\s*MB/);
	if (mb) return Number(mb[1]) * 1024 * 1024;
	const ram = Number(spawnSync('sysctl', ['-n', 'hw.memsize'], { encoding: 'utf8' }).stdout);
	return ram * 0.75; // macOS default for larger Macs; a rough fallback
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
	const a = Object.fromEntries(process.argv.slice(2).reduce((acc, x, i, all) => (x.startsWith('--') ? [...acc, [x.slice(2), all[i + 1]]] : acc), []));
	if (!a.bench || !a.model) {
		console.error('usage: node tune/tune.mjs --bench <llama-bench> --model <model.gguf> [--extra "<flags>"] [--ctx 131072] [--prefill 5000] [--generate 1800]');
		process.exit(2);
	}
	for (const p of [a.bench, a.model]) if (!existsSync(p)) { console.error(`not found: ${p}`); process.exit(2); }
	if (!('force' in a) && spawnSync('pgrep', ['-x', 'llama-server']).status === 0) {
		console.error('llama-server is running. Stop it first (a second model copy skews every number), or pass --force.');
		process.exit(2);
	}
	const extra = a.extra ? a.extra.split(/\s+/).filter(Boolean) : [];
	const workload = { prefill: Number(a.prefill ?? 5000), generate: Number(a.generate ?? 1800) };
	const chip = spawnSync('sysctl', ['-n', 'machdep.cpu.brand_string'], { encoding: 'utf8' }).stdout.trim();
	const ramGB = Math.round(Number(spawnSync('sysctl', ['-n', 'hw.memsize'], { encoding: 'utf8' }).stdout) / GB);
	const size = modelBytes(a.model);
	const ws = workingSetBytes(a.bench);
	const plan = planSweeps({ modelBytes: size, workingSetBytes: ws });

	console.log(`${chip}, ${ramGB} GB. Model ${(size / GB).toFixed(1)} GB, GPU working set ${(ws / GB).toFixed(1)} GB → ${plan.fits ? 'fits' : 'does NOT fit comfortably: sweeping --n-cpu-moe'}`);
	const rows = { memory: [], prefill: [], generation: [] };
	let ncmoe = 0;
	if (plan.memory) {
		console.log('\n1. Memory');
		rows.memory = bench(a.bench, a.model, extra, plan.memory);
		ncmoe = chooseCpuMoe(rows.memory) ?? 0;
		console.log(`  → --n-cpu-moe ${ncmoe}`);
	}
	const moe = ncmoe ? ['-ncmoe', String(ncmoe)] : [];
	console.log('\n2. Prefill (2048 tokens at 8k depth)');
	rows.prefill = bench(a.bench, a.model, [...extra, ...moe], plan.prefill);
	const pp = bestPrefill(rows.prefill);
	console.log(`  → flash attention ${pp.fa}, ubatch ${pp.ub}: ${pp.ppTs.toFixed(0)} tok/s`);
	console.log('\n3. Generation (depth 0 and 16k), KV cache f16 vs q8_0');
	for (const kv of ['f16', 'q8_0']) rows.generation.push(...bench(a.bench, a.model, [...extra, ...moe, '-ctk', kv, '-ctv', kv], plan.generation(pp)));
	const kv = chooseKvType(rows.generation, { tight: !plan.fits });
	const flags = serverFlags({ fa: pp.fa, ub: pp.ub, kv: kv.type, ncmoe });
	const secs = taskSeconds(pp.ppTs, kv.tgTs, workload);

	const report = [
		`# llama tuning: ${chip}, ${ramGB} GB`,
		'',
		`Model \`${basename(a.model)}\` (${(size / GB).toFixed(1)} GB), llama.cpp ${rows.prefill[0]?.build_commit ?? '?'}.`,
		`Workload per task: ${workload.prefill} prefill + ${workload.generate} generated tokens.`,
		'',
		`- Prefill at 8k depth: **${pp.ppTs.toFixed(0)} tok/s** (flash attention ${pp.fa}, ubatch ${pp.ub})`,
		`- Generation at 16k depth: **${kv.tgTs?.toFixed(1)} tok/s** (KV cache ${kv.type}; without speculative decoding)`,
		`- Estimated: **${secs.toFixed(0)} s per task** of model time`,
		'',
		'```',
		`llama-server -m ${basename(a.model)} --jinja -c ${a.ctx ?? 131072} -np 1 ${[...flags, ...extra].join(' ')} --port 8007`,
		'```',
		'',
		'Add your speculative-decoding flags (e.g. `--spec-type draft-mtp`) on top: llama-bench cannot measure them.',
		'',
		'| test | fa | ub | kv | depth | tok/s |',
		'|---|---|---|---|---|---|',
		...[...rows.memory, ...rows.prefill, ...rows.generation].map((r) => `| ${r.n_gen ? `tg${r.n_gen}` : `pp${r.n_prompt}`}${r.n_cpu_moe ? ` ncmoe${r.n_cpu_moe}` : ''} | ${flashName(r.flash_attn)} | ${r.n_ubatch} | ${r.type_k} | ${r.n_depth} | ${r.avg_ts.toFixed(1)} ± ${r.stddev_ts.toFixed(1)} |`),
	].join('\n');

	const out = join(dirname(fileURLToPath(import.meta.url)), 'results');
	mkdirSync(out, { recursive: true });
	const name = `${chip.replace(/[^\w]+/g, '-')}-${ramGB}GB-${basename(a.model).replace(/(-\d{5}-of-\d{5})?\.gguf$/, '')}-${new Date().toISOString().slice(0, 10)}`;
	writeFileSync(join(out, `${name}.md`), report + '\n');
	// No paths, user or host names: only the chip, RAM, model file name and numbers.
	writeFileSync(join(out, `${name}.json`), JSON.stringify({ chip, ramGB, model: basename(a.model), modelGB: size / GB, workload, recommended: flags, rows }, (k, v) => (k === 'model_filename' ? basename(String(v)) : v), 2));
	console.log(`\n${report}\n\nSaved: tune/results/${name}.md`);
}
