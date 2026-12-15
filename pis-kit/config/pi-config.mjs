/**
 * pi-config: build pi's models.json and settings.json from what the running
 * llama-server reports, so thinking settings always match the loaded model.
 *
 *   node pi-config.mjs models   <port> <context>   → models.json on stdout
 *   node pi-config.mjs settings <port> [current]   → settings.json on stdout; keys you
 *                                                     added to [current] are kept
 *   node pi-config.mjs check    <port>             → exit 1 if the server rejects
 *                                                     a thinking value pi will send
 *
 * Why generate instead of a static file: the chat template decides which
 * reasoning_effort values are legal (Qwen4: low/high/xhigh; "medium" is a 400).
 * pi sends its own level names unless models.json maps them, so a hardcoded map
 * breaks every request after a model swap. Reading /props keeps them in sync.
 *
 * The build functions are pure (no I/O) and tested in pi-config.test.mts.
 */

// pi's thinking levels that we expose. xhigh/max are opt-in in pi and left out.
const PI_LEVELS = ["minimal", "low", "medium", "high"];

// Thinking budget per pi level, in tokens (llama.cpp: thinking_budget_tokens).
// 4096 at the default level follows little-coder's default cap.
export const THINKING_BUDGETS = { minimal: 512, low: 1024, medium: 2048, high: 4096 };

// Compact at 80% of the context window (pi: tokens > window - reserveTokens).
export const COMPACT_AT = 0.8;

/**
 * @param {{ modelId: string, contextWindow: number, port: number,
 *           effortLevels: string[] | null }} info
 *   effortLevels: /props chat_template_caps.reasoning_effort_levels, or null
 *   when the template has no reasoning_effort.
 */
export function buildModels(info) {
	const model = { id: info.modelId, contextWindow: info.contextWindow };
	const levels = info.effortLevels ?? [];
	if (levels.length > 0) {
		model.reasoning = true;
		// "off" isn't listed in the caps but Qwen-style templates accept it; it is
		// what stops thinking when pi's level is off (otherwise llama-server falls
		// back to its own default effort, uncapped). `check` verifies it.
		const map = { off: "off" };
		for (const l of PI_LEVELS) map[l] = levels.includes(l) ? l : null;
		model.thinkingLevelMap = map;
	}
	return {
		providers: {
			llamacpp: {
				baseUrl: `http://127.0.0.1:${info.port}/v1`,
				api: "openai-completions",
				apiKey: "local",
				compat: { thinkingTokenBudgetField: "thinking_budget_tokens" },
				models: [model],
			},
		},
	};
}

/** The highest pi level the template accepts, preferring "high". */
export function defaultThinkingLevel(effortLevels) {
	const levels = effortLevels ?? [];
	for (const l of ["high", "medium", "low", "minimal"]) if (levels.includes(l)) return l;
	return "off";
}

export function buildSettings(info) {
	return {
		defaultProvider: "llamacpp",
		defaultModel: info.modelId,
		defaultThinkingLevel: defaultThinkingLevel(info.effortLevels),
		thinkingBudgets: THINKING_BUDGETS,
		compaction: {
			enabled: true,
			reserveTokens: Math.ceil(info.contextWindow * (1 - COMPACT_AT)),
		},
	};
}

/**
 * The generated settings on top of the current file: the keys pi-config owns follow the server,
 * and anything else the user added (for example a "skills" filter) survives a re-install.
 */
export function mergeSettings(generated, current) {
	return { ...(current ?? {}), ...generated };
}

/** Every reasoning_effort string pi can send with these models.json settings. */
export function effortValuesToCheck(models) {
	const out = new Set();
	for (const p of Object.values(models.providers))
		for (const m of p.models)
			for (const v of Object.values(m.thinkingLevelMap ?? {})) if (typeof v === "string") out.add(v);
	return [...out];
}

// ---- CLI (I/O lives only below this line) ---------------------------------
import { readFileSync } from "node:fs";


async function getJson(url) {
	const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
	if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
	return r.json();
}

/** Read model id, context size and reasoning levels from llama-server. */
async function serverInfo(port, contextFallback) {
	const base = `http://127.0.0.1:${port}`;
	const models = await getJson(`${base}/v1/models`);
	const first = models.data?.[0];
	const modelId = first?.id ?? models.models?.[0]?.model;
	if (!modelId) throw new Error("llama-server reported no model");
	let effortLevels = null;
	let nCtx = first?.meta?.n_ctx;
	try {
		const props = await getJson(`${base}/props`);
		const caps = props.chat_template_caps ?? {};
		if (caps.supports_reasoning_effort && Array.isArray(caps.reasoning_effort_levels))
			effortLevels = caps.reasoning_effort_levels;
		nCtx ??= props.default_generation_settings?.n_ctx;
	} catch {
		// /props can be disabled; then the model is treated as non-reasoning.
	}
	return { modelId, port, contextWindow: Number(nCtx) || contextFallback, effortLevels };
}

async function check(port, models) {
	let failed = 0;
	const id = models.providers.llamacpp.models[0].id;
	for (const effort of effortValuesToCheck(models)) {
		const r = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ model: id, max_tokens: 1, reasoning_effort: effort, messages: [{ role: "user", content: "hi" }] }),
			signal: AbortSignal.timeout(120000),
		});
		if (r.ok) console.log(`ok   reasoning_effort "${effort}" accepted`);
		else {
			failed++;
			console.log(`FAIL reasoning_effort "${effort}" rejected: ${(await r.text()).slice(0, 200)}`);
		}
	}
	return failed;
}

/** A JSON file's contents, or null when there is no path, no file, or it doesn't parse. */
function readJson(path) {
	if (!path) return null;
	try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
	const [cmd, port = "8007", context = "131072"] = process.argv.slice(2);
	try {
		const info = await serverInfo(Number(port), Number(context));
		if (cmd === "models") console.log(JSON.stringify(buildModels(info), null, 2));
		else if (cmd === "settings") console.log(JSON.stringify(mergeSettings(buildSettings(info), readJson(process.argv[4])), null, 2));
		else if (cmd === "check") process.exit((await check(Number(port), buildModels(info))) ? 1 : 0);
		else throw new Error("usage: pi-config.mjs models|settings|check <port> [context]");
	} catch (e) {
		console.error(`pi-config: ${e.message}`);
		process.exit(2);
	}
}
