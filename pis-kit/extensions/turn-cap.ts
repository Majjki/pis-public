/**
 * turn-cap: stop a headless run that has taken too many turns.
 *
 * A turn is one model response plus the tools it called. A small model that is
 * stuck (same failing command, edit that never matches) keeps going until the
 * relay's timeout, burning an hour of local compute. The cap ends it with a
 * report instead.
 *
 * Only in headless runs (pis -p / --mode json): interactively, you are the cap.
 *
 *   pis -p --max-turns 60 "..."      (default 40; little-coder's benchmark value)
 *
 * How it ends, softest first:
 *   - WARN_AT turns before the cap: a steer message asks the model to wrap up and report.
 *   - Past the cap: every tool call is refused with "stop and report", so the
 *     next response should be the report.
 *   - GRACE turns past the cap, still calling tools: the run is aborted.
 *
 * Ported from little-coder's turn-cap + finalize-warn (ideas only).
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const DEFAULT_MAX_TURNS = 40;
export const WARN_AT = 3;
export const GRACE = 2;

export type TurnAction = "continue" | "warn" | "refuse-tools" | "abort";

/** Pure: what to do at the start of turn n (1-based) with this cap. */
export function turnAction(n: number, cap: number): TurnAction {
	if (n > cap + GRACE) return "abort";
	if (n > cap) return "refuse-tools";
	if (n === cap - WARN_AT) return "warn";
	return "continue";
}

/** Parse the --max-turns flag; anything that isn't a positive integer falls back to the default. */
export function parseCap(flag: unknown): number {
	const n = typeof flag === "string" ? Number(flag) : NaN;
	return Number.isInteger(n) && n > 0 ? n : DEFAULT_MAX_TURNS;
}

export const warnText = (left: number) =>
	`[turn-cap] ${left} turns left in this run. Finish the step you are on, run the checks the ` +
	`task asks for, and then write your final report. Don't start anything new.`;

export const refuseText = (cap: number) =>
	`[turn-cap] This run has used its ${cap} turn${cap === 1 ? "" : "s"}. No more tool calls will run. Stop now and ` +
	`write your final report: what you changed, what you ran and its real result, and what is ` +
	`still open.`;

export default function (pi: ExtensionAPI) {
	pi.registerFlag("max-turns", {
		description: `Headless runs only: stop after this many turns (default ${DEFAULT_MAX_TURNS})`,
		type: "string",
	});

	let turn = 0;
	let action: TurnAction = "continue";

	// Count per user prompt, so a follow-up brief in the same session starts fresh.
	// Extension messages (steers, follow-ups) don't reset it.
	pi.on("before_agent_start", (event) => {
		if (event.messageType === "user") {
			turn = 0;
			action = "continue";
		}
		return undefined;
	});

	pi.on("turn_start", (_event, ctx) => {
		if (ctx.hasUI) return;
		const cap = parseCap(pi.getFlag("max-turns"));
		action = turnAction(++turn, cap);
		if (action === "warn") {
			pi.sendMessage(
				{ customType: "turn-cap", content: warnText(WARN_AT), display: true },
				{ deliverAs: "steer" },
			);
		} else if (action === "abort") {
			ctx.abort();
		}
	});

	pi.on("tool_call", (_event, ctx) => {
		if (ctx.hasUI || action !== "refuse-tools") return undefined;
		return { block: true, reason: refuseText(parseCap(pi.getFlag("max-turns"))) };
	});
}
