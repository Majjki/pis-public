/**
 * read-guard: when a read would push the context past the compaction point,
 * return only the first lines and tell the model to search instead.
 *
 * Why: a small model often reads whole files "to be safe". pi already caps a
 * read at 2,000 lines / 50KB, but late in a session even that can push the
 * context past the 80% compaction threshold (settings.json), and the read gets
 * summarised away on the next turn. Better to show the head and point at
 * grep / offset+limit.
 *
 * Ported from little-coder's read-guard (ideas only). Theirs trims at 100% of
 * the window; ours at 80%, matching where our compaction starts.
 * Install: copy to ~/.pi/agent/extensions/, then /reload.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const HEAD_LINES = 30;
/** Trim when the read would take the context past this share of the window. */
export const LIMIT = 0.8;
/** Rough tokens per character for code and prose (same estimate as little-coder). */
const CHARS_PER_TOKEN = 3.5;

export const estimateTokens = (text: string) => Math.ceil(text.length / CHARS_PER_TOKEN);

/**
 * Pure decision. Returns the replacement text, or undefined to keep the read.
 * usedTokens null = unknown (e.g. right after compaction): judge the read alone.
 */
export function guardRead(
	text: string,
	path: string,
	usedTokens: number | null,
	contextWindow: number,
): string | undefined {
	const readTokens = estimateTokens(text);
	const budget = Math.floor(contextWindow * LIMIT) - (usedTokens ?? 0);
	if (readTokens <= budget) return undefined;

	const lines = text.split("\n");
	if (lines.length <= HEAD_LINES) return undefined; // nothing to gain by cutting
	return (
		lines.slice(0, HEAD_LINES).join("\n") +
		`\n\n[read-guard] ${path} is too large to read in full now: about ${readTokens} tokens, ` +
		`with ${Math.max(budget, 0)} left before the context is compacted. Only the first ` +
		`${HEAD_LINES} of ${lines.length} lines are shown. Use grep to find what you need, then ` +
		`read with offset and limit. Do not re-read this file in full; it will be cut again.`
	);
}

export default function (pi: ExtensionAPI) {
	pi.on("tool_result", async (event, ctx) => {
		if (event.toolName !== "read" || event.isError) return undefined;
		// Only plain-text reads; images and mixed content are left alone.
		if (event.content.length !== 1 || event.content[0].type !== "text") return undefined;

		const usage = ctx.getContextUsage();
		if (!usage) return undefined;
		const path = String((event.input as { path?: unknown }).path ?? "the file");
		const replacement = guardRead(event.content[0].text, path, usage.tokens, usage.contextWindow);
		return replacement ? { content: [{ type: "text", text: replacement }] } : undefined;
	});
}
