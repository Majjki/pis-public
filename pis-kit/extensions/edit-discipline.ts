/**
 * edit-discipline: two rules that stop a small model from editing blind.
 *
 *   1. `write` refuses to overwrite an existing file. It is for NEW files.
 *      Changes to existing files go through `edit`.
 *   2. `edit` refuses a file whose current content the model hasn't seen:
 *      no successful read/write/edit of it since the session started or
 *      since the last compaction (which drops file contents from context).
 *      Viewing a file through bash (`cat f`, `head f`, `tail f`, `nl f`, printed
 *      straight to the model) counts as reading it, like a read with offset/limit.
 *
 * Ported from little-coder's write-guard and read-guard-edit (ideas only).
 * Install: copy to ~/.pi/agent/extensions/, then /reload.
 *
 * Like destructive-gate, this is behaviour steering, not security: bash can
 * still write files. The sandbox (srt) and git are what protect you.
 */

// Type-only import: the pure functions below run under plain Node for tests.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";

/**
 * Resolve a tool's path argument the way pi's tools do (strip a leading "@",
 * expand "~", resolve against cwd), then follow symlinks so `./a.ts`,
 * `a.ts` and a symlinked path all name one file.
 */
export function resolveToolPath(path: string, cwd: string, home = homedir()): string {
	let p = path.trim();
	if (p.startsWith("@")) p = p.slice(1);
	if (p === "~") p = home;
	else if (p.startsWith("~/")) p = home + p.slice(1);
	const abs = isAbsolute(p) ? resolve(p) : resolve(cwd, p);
	try {
		return realpathSync(abs);
	} catch {
		return abs; // doesn't exist yet
	}
}

export function writeRefusal(path: string): string {
	return (
		`Write refused: ${path} already exists. Write is only for creating NEW files. ` +
		`To change this file, read it, then use the edit tool with an exact oldText from it. ` +
		`Do not retry write on this path; it will be refused again.`
	);
}

export function editRefusal(path: string): string {
	return (
		`Edit refused: you have not read ${path} in this session (or it was read before the ` +
		`conversation was compacted). Read it first, then edit using exact text from that read. ` +
		`Do not guess the file's contents.`
	);
}

const VIEWERS = new Set(["cat", "head", "tail", "nl"]);
/** Flags that take a separate value, per viewer: `head -n 20`, `nl -b a`. */
const VALUE_FLAGS: Record<string, Set<string>> = {
	cat: new Set(),
	head: new Set(["-n", "-c"]),
	tail: new Set(["-n", "-c"]),
	nl: new Set(["-b", "-d", "-f", "-h", "-i", "-l", "-n", "-s", "-v", "-w"]),
};

/**
 * Pure: the files a bash command printed straight to the model with a plain viewer
 * (cat, head, tail, nl), so the model has seen them as if through the read tool.
 * Conservative: a segment with a pipe, redirect, substitution or glob counts for nothing
 * (the model saw something else), and nothing after a `cd` counts (paths change meaning).
 */
export function viewedByShell(command: string): string[] {
	const paths: string[] = [];
	for (const segment of command.split(/&&|\|\||;|\n/)) {
		// Silencing errors doesn't change what the model sees of the file.
		const clean = segment.replace(/\s2>(\/dev\/null|&1)/g, "");
		const words = clean.trim().match(/'[^']*'|"[^"]*"|\S+/g) ?? [];
		if (words[0] === "cd" || words[0] === "pushd") break;
		const viewer = words[0] ?? "";
		if (!VIEWERS.has(viewer)) continue;
		if (/[|<>`]|\$\(/.test(clean)) continue;
		for (let i = 1; i < words.length; i++) {
			const w = words[i];
			if (w.startsWith("-")) {
				if (VALUE_FLAGS[viewer]?.has(w)) i++;
				continue;
			}
			const path = w.replace(/^(['"])(.*)\1$/, "$2");
			if (/[*?[\]{}$~]/.test(path) && !path.startsWith("~/")) continue;
			paths.push(path);
		}
	}
	return paths;
}

/** Pure decision: what to do with a write/edit call. undefined = allow. */
export function decide(
	tool: string,
	path: string,
	state: { exists: boolean; seen: boolean },
): string | undefined {
	if (tool === "write" && state.exists) return writeRefusal(path);
	if (tool === "edit" && !state.seen) return editRefusal(path);
	return undefined;
}

export default function (pi: ExtensionAPI) {
	// Files whose current content is in the model's context.
	const seen = new Set<string>();

	pi.on("session_start", () => seen.clear());
	pi.on("session_compact", () => seen.clear());

	pi.on("tool_call", async (event, ctx) => {
		if (event.toolName !== "write" && event.toolName !== "edit") return undefined;
		const raw = (event.input as { path?: unknown }).path;
		if (typeof raw !== "string") return undefined; // let pi's validation report it
		const path = resolveToolPath(raw, ctx.cwd);
		const reason = decide(event.toolName, path, { exists: existsSync(path), seen: seen.has(path) });
		return reason ? { block: true, reason } : undefined;
	});

	pi.on("tool_result", async (event, ctx) => {
		if (event.isError) return undefined;
		if (event.toolName === "bash") {
			const command = (event.input as { command?: unknown }).command;
			if (typeof command === "string") {
				for (const p of viewedByShell(command)) {
					const path = resolveToolPath(p, ctx.cwd);
					if (existsSync(path)) seen.add(path);
				}
			}
			return undefined;
		}
		if (event.toolName !== "read" && event.toolName !== "write" && event.toolName !== "edit") return undefined;
		const raw = (event.input as { path?: unknown }).path;
		if (typeof raw === "string") seen.add(resolveToolPath(raw, ctx.cwd));
		return undefined;
	});
}
