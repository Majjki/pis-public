/**
 * context-size: warn when a loaded context file (AGENTS.md / CLAUDE.md) is
 * longer than the limit, because context files cost prompt tokens on every
 * request. The rule: keep them under 4000 characters.
 *
 * Only warns, once per session per file. Never changes the system prompt or
 * the files.
 * Install: copy to ~/.pi/agent/extensions/, then /reload.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** Context files should stay under this many characters. */
export const LIMIT = 4000;

/**
 * Pure decision. Returns the files over the limit, with their sizes.
 * A file exactly at the limit is fine (the rule is "under 4000" → strictly
 * over is flagged).
 */
export function oversized(
	files: { path: string; content: string }[],
	limit = LIMIT,
): { path: string; chars: number }[] {
	return files
		.filter((file) => file.content.length > limit)
		.map((file) => ({ path: file.path, chars: file.content.length }));
}

export default function (pi: ExtensionAPI) {
	// Warn once per session, not on every prompt.
	const warned = new Set<string>();
	pi.on("session_start", async () => warned.clear());

	pi.on("before_agent_start", async (event, ctx) => {
		const files = event.systemPromptOptions.contextFiles ?? [];
		for (const { path, chars } of oversized(files)) {
			if (warned.has(path)) continue;
			warned.add(path);
			const text =
				`[context-size] ${path} is ${chars} characters; ` +
				`context files cost prompt tokens on every request. Keep it under ${LIMIT}.`;
			if (ctx.hasUI) ctx.ui.notify(text, "warning");
			else console.error(text);
		}
		return undefined;
	});
}