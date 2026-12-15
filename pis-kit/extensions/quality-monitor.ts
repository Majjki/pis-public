/**
 * quality-monitor: notice when a turn went wrong in a way a small model
 * doesn't notice itself, and add one short correction at the end of the
 * conversation.
 *
 *   empty          no text and no tool call: the run would just end
 *   text-call      a tool call written as text (JSON / <tool_call>), so nothing ran
 *   unknown-tool   a call to a tool that doesn't exist (pi reports "not found",
 *                  but doesn't say which tools do exist)
 *   repeat         exactly the same call(s) as the previous turn: a loop
 *
 * At most MAX_STREAK corrections in a row; a clean turn resets the count, so
 * the monitor can't keep a broken run going forever. The correction is a
 * custom message appended after the turn (turn_end boundary entry), so the
 * cached prompt prefix stays intact.
 *
 * Ported from little-coder's quality-monitor + output-parser (ideas only).
 * Like the other guards, it detects and nudges; it doesn't repair calls.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const MAX_STREAK = 2;

export type Call = { name: string; args: unknown };
export type Problem = { kind: "empty" | "text-call" | "unknown-tool" | "repeat"; message: string; continue: boolean };

/** Stable signature of a turn's calls: same tools with the same arguments, in any order. */
export function callSignature(calls: Call[]): string {
	const stable = (v: unknown): string =>
		Array.isArray(v)
			? `[${v.map(stable).join(",")}]`
			: v && typeof v === "object"
				? `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`
				: JSON.stringify(v);
	return calls.map((c) => `${c.name}(${stable(c.args)})`).sort().join("|");
}

/** Does this text contain a tool call the model meant to make (but wrote as text)? */
export function looksLikeTextToolCall(text: string, known: string[]): boolean {
	if (/<tool_call>|<function=|<\|tool_call/.test(text)) return true;
	// {"name": "read", "arguments": {...}}: a known tool name plus an arguments-like key.
	for (const m of text.matchAll(/"name"\s*:\s*"([\w.-]+)"/g)) {
		if (known.includes(m[1]) && /"(arguments|parameters|input|args)"\s*:/.test(text)) return true;
	}
	return false;
}

export function assessTurn(turn: {
	text: string;
	calls: Call[];
	prevSignature: string | null;
	known: string[];
}): Problem | null {
	const { text, calls, known } = turn;

	if (calls.length === 0) {
		if (looksLikeTextToolCall(text, known)) {
			return {
				kind: "text-call",
				continue: true,
				message:
					"[quality-monitor] Your last reply wrote a tool call as text, so it did not run. " +
					"Make the call again as a real tool call, not inside your message.",
			};
		}
		if (text.trim() === "") {
			return {
				kind: "empty",
				continue: true,
				message:
					"[quality-monitor] Your last reply was empty. Continue the task: make the next tool " +
					"call, or if you are finished, write your final answer.",
			};
		}
		return null;
	}

	const unknown = [...new Set(calls.map((c) => c.name).filter((n) => !known.includes(n)))];
	if (unknown.length) {
		return {
			kind: "unknown-tool",
			continue: false, // the failed call's error result already brings another turn
			message:
				`[quality-monitor] There is no tool called ${unknown.join(", ")}. ` +
				`The tools you can call are: ${known.join(", ")}.`,
		};
	}

	if (turn.prevSignature !== null && callSignature(calls) === turn.prevSignature) {
		return {
			kind: "repeat",
			continue: false,
			message:
				"[quality-monitor] You just made exactly the same call as in your previous turn, and " +
				"its result is above. Repeating it won't change the outcome. Try a different approach, " +
				"or stop and report what is blocking you.",
		};
	}
	return null;
}

export default function (pi: ExtensionAPI) {
	let prevSignature: string | null = null;
	let streak = 0;

	// A new user prompt is a new task: forget the previous turn and the streak.
	pi.on("before_agent_start", (event) => {
		if (event.messageType === "user") {
			prevSignature = null;
			streak = 0;
		}
		return undefined;
	});

	pi.on("turn_end", (event) => {
		const msg = event.message;
		// Aborted or failed turns are pi's (retry/abort) business, not a quality problem.
		if (event.outcome !== "completed" || msg.role !== "assistant") return undefined;

		const text = msg.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("");
		const calls = msg.content.flatMap((c) => (c.type === "toolCall" ? [{ name: c.name, args: c.arguments }] : []));
		const problem = assessTurn({ text, calls, prevSignature, known: pi.getActiveTools() });
		prevSignature = calls.length ? callSignature(calls) : null;

		if (!problem) {
			streak = 0;
			return undefined;
		}
		if (streak >= MAX_STREAK) return undefined; // stop nudging; turn-cap and the user take it from here
		streak++;

		return {
			entries: [
				...event.entries,
				{ type: "custom_message" as const, customType: "quality-monitor", content: problem.message, display: true },
			],
			...(problem.continue ? { continue: true } : {}),
		};
	});
}
