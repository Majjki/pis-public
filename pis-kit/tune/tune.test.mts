// node --experimental-strip-types tune/tune.test.mts
import { bestPrefill, chooseCpuMoe, chooseKvType, flashName, planSweeps, serverFlags, taskSeconds } from './tune.mjs';

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
	const a = JSON.stringify(got), b = JSON.stringify(want);
	if (a !== b) { fail++; console.log(`FAIL ${name}\n  got  ${a}\n  want ${b}`); }
};
const GB = 1024 ** 3;

// Memory: this Mac (33 GB model, 55.6 GB working set) fits; a 36 GB Mac (~27 GB working set) doesn't.
eq('M3 Max 64 GB fits', planSweeps({ modelBytes: 33 * GB, workingSetBytes: 55.6 * GB }).fits, true);
eq('36 GB Mac does not fit', planSweeps({ modelBytes: 33 * GB, workingSetBytes: 27 * GB }).fits, false);
eq('memory sweep only when needed', planSweeps({ modelBytes: 33 * GB, workingSetBytes: 55.6 * GB }).memory, null);

// Prefill: highest tok/s wins; flash_attn may come as a number or a string.
const pp = [
	{ n_prompt: 2048, n_gen: 0, flash_attn: 1, n_ubatch: 512, avg_ts: 600 },
	{ n_prompt: 2048, n_gen: 0, flash_attn: 1, n_ubatch: 2048, avg_ts: 750 },
	{ n_prompt: 2048, n_gen: 0, flash_attn: 0, n_ubatch: 2048, avg_ts: 700 },
	{ n_prompt: 0, n_gen: 128, flash_attn: 1, n_ubatch: 512, avg_ts: 9999 }, // generation row, ignored
];
eq('best prefill', bestPrefill(pp), { fa: 'on', ub: 2048, ppTs: 750 });
eq('flash name from string', flashName('off'), 'off');
eq('flash name auto', flashName(-1), 'auto');

// KV cache: q8_0 when it's nearly as fast, or when memory is tight.
const tg = (f16: number, q8: number) => [
	{ n_gen: 128, n_depth: 16384, type_k: 'f16', avg_ts: f16 },
	{ n_gen: 128, n_depth: 16384, type_k: 'q8_0', avg_ts: q8 },
	{ n_gen: 128, n_depth: 0, type_k: 'q8_0', avg_ts: 999 }, // depth 0 ignored
];
eq('q8_0 when within 3%', chooseKvType(tg(40, 39.5), { tight: false }).type, 'q8_0');
eq('f16 when q8_0 clearly slower', chooseKvType(tg(40, 35), { tight: false }).type, 'f16');
eq('q8_0 when memory is tight', chooseKvType(tg(40, 35), { tight: true }).type, 'q8_0');

// --n-cpu-moe: fewest layers on CPU that produced a result.
eq('cpu moe', chooseCpuMoe([{ n_cpu_moe: 0, avg_ts: 0 }, { n_cpu_moe: 16, avg_ts: 20 }, { n_cpu_moe: 8, avg_ts: 25 }]), 8);
eq('cpu moe none worked', chooseCpuMoe([{ n_cpu_moe: 0, avg_ts: 0 }]), null);

eq('flags, roomy Mac', serverFlags({ fa: 'on', ub: 2048, kv: 'f16', ncmoe: 0 }), ['-ngl', '99', '-fa', 'on', '-ub', '2048', '-b', '2048']);
eq('flags, small Mac', serverFlags({ fa: 'on', ub: 512, kv: 'q8_0', ncmoe: 16 }),
	['-ngl', '99', '-fa', 'on', '-ub', '512', '-b', '2048', '-ctk', 'q8_0', '-ctv', 'q8_0', '--n-cpu-moe', '16']);

// 5000 prefill at 500 tok/s + 1800 generated at 40 tok/s = 10 + 45 s.
eq('task seconds', taskSeconds(500, 40, { prefill: 5000, generate: 1800 }), 55);

console.log(fail ? `${fail} failed` : 'all tune tests passed');
process.exit(fail ? 1 : 0);
