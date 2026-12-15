// node --experimental-strip-types pi-config.test.mts
import { buildModels, buildSettings, defaultThinkingLevel, effortValuesToCheck, mergeSettings } from "./pi-config.mjs";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
	const a = JSON.stringify(got), b = JSON.stringify(want);
	if (a !== b) { fail++; console.log(`FAIL ${name}\n  got  ${a}\n  want ${b}`); }
};

// Qwen4 template as reported by /props on this machine (b13205).
const qwen4 = { modelId: "qwen4", port: 8007, contextWindow: 131072, effortLevels: ["low", "high", "xhigh"] };
const m = buildModels(qwen4).providers.llamacpp.models[0];
eq("qwen4 is a reasoning model", m.reasoning, true);
eq("qwen4 level map: unsupported levels hidden, off sends off", m.thinkingLevelMap,
	{ off: "off", minimal: null, low: "low", medium: null, high: "high" });
eq("budget field is llama.cpp's", buildModels(qwen4).providers.llamacpp.compat.thinkingTokenBudgetField, "thinking_budget_tokens");
eq("values the self-test sends", effortValuesToCheck(buildModels(qwen4)).sort(), ["high", "low", "off"]);

const s = buildSettings(qwen4);
eq("default model follows the server", s.defaultModel, "qwen4");
eq("default level is high", s.defaultThinkingLevel, "high");
eq("80% of 131072 compacts with reserve 26215", s.compaction.reserveTokens, 26215);
eq("80% of 65536", buildSettings({ ...qwen4, contextWindow: 65536 }).compaction.reserveTokens, 13108);

// Re-installing keeps keys the user added, while generated keys follow the server.
const kept = mergeSettings(s, { skills: ["-skills/grill-me"], defaultModel: "old-model" });
eq("user keys survive a re-install", kept.skills, ["-skills/grill-me"]);
eq("generated keys win over stale ones", kept.defaultModel, "qwen4");
eq("no current file: just the generated settings", mergeSettings(s, null), s);

// A template with no reasoning_effort: no thinking fields at all, so pi sends none.
const plain = buildModels({ ...qwen4, effortLevels: null }).providers.llamacpp.models[0];
eq("non-reasoning model has no reasoning flag", plain.reasoning, undefined);
eq("non-reasoning model has no level map", plain.thinkingLevelMap, undefined);
eq("non-reasoning default level", defaultThinkingLevel(null), "off");
eq("medium-only template defaults to medium", defaultThinkingLevel(["low", "medium"]), "medium");

console.log(fail ? `${fail} failed` : "all pi-config tests passed");
process.exit(fail ? 1 : 0);
