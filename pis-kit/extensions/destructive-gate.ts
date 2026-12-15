/**
 * destructive-gate: ask before the agent runs a bash command that deletes
 * files or throws away git history/work.
 *
 * Install: copy this file to ~/.pi/agent/extensions/destructive-gate.ts,
 * then run /reload in pi (or restart it).
 *
 * This is a seatbelt against mistakes by the model, NOT a security boundary:
 * a determined or prompt-injected model can delete files in ways a pattern
 * list can't see (python -c, a script it writes first, the write tool...).
 * The sandbox (srt) and git are what actually protect you.
 */

// Type-only import: the file has no runtime dependencies, so you can test
// findDestructive() with plain Node anywhere.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// A command word: at the start, or after a separator, pipe, subshell,
// backtick, path slash or backslash (so `/bin/rm`, `\rm`, `xargs rm`,
// `cd x && rm y` all match, but `npm run form` does not).
const W = String.raw`(?:^|[\s;&|()\`'"\\/])`;
const END = String.raw`(?=\s|$|[;&|)'"])`;

export const RULES: { name: string; re: RegExp }[] = [
	// Deleting files
	{ name: "rm", re: new RegExp(`${W}rm${END}`) },
	{ name: "rmdir", re: new RegExp(`${W}rmdir${END}`) },
	{ name: "unlink", re: new RegExp(`${W}unlink${END}`) },
	{ name: "shred", re: new RegExp(`${W}shred${END}`) },
	{ name: "find -delete", re: /\bfind\b.*\s-delete\b/ },
	{ name: "find -exec rm", re: /\bfind\b.*-exec(dir)?\s+(\S*\/)?rm\b/ },
	{ name: "truncate", re: new RegExp(`${W}truncate${END}`) },
	{ name: "dd", re: new RegExp(`${W}dd\\s.*\\bof=`) },
	{ name: "mkfs", re: /\bmkfs(\.\w+)?\b/ },

	// Throwing away git work or history
	{ name: "git reset --hard", re: /\bgit\b.*\breset\b.*--hard\b/ },
	{ name: "git clean", re: /\bgit\b.*\bclean\b.*\s-\w*[fdxX]/ },
	{ name: "git push --force", re: /\bgit\b.*\bpush\b.*(\s--force(-with-lease)?\b|\s-\w*f\b|\s\+\S)/ },
	{ name: "git checkout -- / .", re: /\bgit\b.*\bcheckout\b.*(\s--\s|\s\.(\s|$))/ },
	{ name: "git restore", re: /\bgit\b.*\brestore\b/ },
	{ name: "git branch -D", re: /\bgit\b.*\bbranch\b.*\s(-D|--delete\s+--force|-d\s+-f)\b/ },
	{ name: "git stash drop/clear", re: /\bgit\b.*\bstash\s+(drop|clear)\b/ },
	{ name: "git rebase", re: /\bgit\b.*\brebase\b/ },
	{ name: "git filter-branch/filter-repo", re: /\bgit\b.*\bfilter-(branch|repo)\b/ },
	{ name: "git reflog expire / gc --prune", re: /\bgit\b.*\b(reflog\s+expire|gc\b.*--prune)/ },

	// Privilege and blanket permission changes
	{ name: "sudo", re: new RegExp(`${W}sudo${END}`) },
	{ name: "chmod/chown -R", re: /\b(chmod|chown)\b.*\s-\w*R/ },
];

/** Names of all rules the command matches (empty = allowed without asking). */
export function findDestructive(command: string): string[] {
	// Ignore commit/tag messages, so `git commit -m "remove rm usage"` doesn't ask.
	// Other quoted text is still checked on purpose: `bash -c 'rm -rf x'` must ask.
	const scrubbed = command.replace(/\s(-m|--message)(=|\s+)("(?:[^"\\]|\\.)*"|'[^']*')/g, " -m MSG");
	return RULES.filter((r) => r.re.test(scrubbed)).map((r) => r.name);
}

// ---------------------------------------------------------------------------
// Shell file writes and inline code.
//
// Not destructive in themselves, but they route around edit-discipline.ts
// (write only new files, edit only what you've read): `sed -i`, `echo > f`,
// `cat <<EOF > f`, `python -c "open(...).write(...)"`. A small model reaches for
// them when edit fails. Steering it back to the write/edit tools keeps every
// change visible and checked. Like the rules above, this is a seatbelt, not a
// lock: a script file it writes first and then runs is not caught.
// ---------------------------------------------------------------------------

/** Redirect/tee targets that are not project files. */
const SCRATCH_TARGET = /^(\/dev\/|\/tmp\/|\/private\/tmp\/)/;

/** Drop heredoc bodies, keeping the `<<WORD` marker (its body is data, not shell). */
function stripHeredocBodies(cmd: string): string {
	const out: string[] = [];
	const pending: { delim: string; dash: boolean }[] = [];
	for (const line of cmd.split("\n")) {
		if (pending.length) {
			const d = pending[0];
			if ((d.dash ? line.replace(/^\t+/, "") : line) === d.delim) pending.shift();
			continue;
		}
		out.push(line);
		for (const m of line.matchAll(/(?<!<)<<(-?)\s*(['"]?)([A-Za-z_]\w*)\2/g)) {
			pending.push({ delim: m[3], dash: m[1] === "-" });
		}
	}
	return out.join("\n");
}

/** Shell code passed as a string: `bash -c '...'`, `sh -lc "..."`, `eval '...'`. */
function innerScripts(cmd: string): string[] {
	const re = /\b(?:(?:ba|z|da|k)?sh\s+(?:-[a-zA-Z]+\s+)*-[a-zA-Z]*c|eval)\s+(?:'([^']*)'|"((?:[^"\\]|\\.)*)")/g;
	return [...cmd.matchAll(re)].map((m) => m[1] ?? m[2].replace(/\\(.)/g, "$1"));
}

/** Replace quoted strings with Q and drop arithmetic/test brackets, so `>` inside them isn't a redirect. */
function unquote(cmd: string): string {
	return cmd
		.replace(/\$?'[^']*'|"(?:[^"\\]|\\.)*"/g, "Q")
		.replace(/\(\([^()]*\)\)/g, " ")
		.replace(/\[\[[^\]]*\]\]/g, " ");
}

function redirectsToFiles(s: string): boolean {
	for (const m of s.matchAll(/(\d*|&)(>>?|>\|)(&?)\s*([^\s;&|<>()]*)/g)) {
		const before = s[(m.index ?? 0) - 1];
		if (before === "-" || before === "=") continue; // `->`, `=>` outside quotes: not a redirect
		if (m[3] === "&") continue; // `2>&1`, `>&2`: duplicating a descriptor
		if (!SCRATCH_TARGET.test(m[4])) return true; // a file, a variable, or a quoted (unknown) path
	}
	return false;
}

function teesToFiles(s: string): boolean {
	for (const m of s.matchAll(/(?:^|[|;&\n(]\s*)tee\b((?:\s+[^\s;&|)]+)*)/g)) {
		const targets = m[1].trim().split(/\s+/).filter((a) => a && !a.startsWith("-"));
		if (targets.some((t) => !SCRATCH_TARGET.test(t))) return true;
	}
	return false;
}

const INTERPRETER = String.raw`(?:python[\d.]*|node|ruby|perl|php)`;

export const SHELL_WRITE_RULES: { name: string; test: (s: string) => boolean }[] = [
	{ name: "redirect to a file", test: redirectsToFiles },
	{ name: "tee to a file", test: teesToFiles },
	{ name: "sed -i", test: (s) => /\bsed\b[^;&|\n]*\s(?:-[a-zA-Z]*i\S*|--in-place)(?=\s|=|$)/.test(s) },
	{ name: "inline python", test: (s) => /\bpython[\d.]*\s+(?:-[a-zA-Z]+\s+)*-[a-zA-Z]*c\b/.test(s) },
	{ name: "inline node", test: (s) => /\bnode\s+(?:--?[a-zA-Z-]+\s+)*(?:-e|--eval|-p|--print)\b/.test(s) },
	{ name: "inline perl/ruby", test: (s) => /\b(?:perl|ruby)\s+(?:-[a-zA-Z]+\s+)*-[a-zA-Z]*[eE]\b/.test(s) },
	{ name: "inline php/deno/bun", test: (s) => /\bphp\s+(?:-[a-zA-Z]+\s+)*-r\b|\b(?:deno|bun)\s+(?:eval|-e)\b/.test(s) },
	{
		name: "script fed to an interpreter",
		test: (s) =>
			new RegExp(String.raw`\b(?:${INTERPRETER}|(?:ba|z)?sh)\b(?:\s+-[a-zA-Z]*)*\s*(?:-\s*)?<<(?!<)`).test(s) ||
			new RegExp(String.raw`\|\s*${INTERPRETER}(?:\s+-)?\s*(?=$|[;&|)\n])`).test(s),
	},
];

/** Names of the shell-write / inline-code rules the command matches (empty = fine). */
export function findShellWrites(command: string, depth = 0): string[] {
	const body = stripHeredocBodies(command);
	const hits = new Set(SHELL_WRITE_RULES.filter((r) => r.test(unquote(body))).map((r) => r.name));
	if (depth < 3) for (const inner of innerScripts(body)) for (const h of findShellWrites(inner, depth + 1)) hits.add(h);
	return [...hits];
}

const DENIED =
	"The user denied this command. Do not try to achieve the same result another way " +
	"(other commands, scripts, or the write/edit tools). Explain what you wanted to do and ask the user.";

const USE_TOOLS =
	"Don't change files or run code through the shell. To create a file, use the write tool. " +
	"To change one, read it and use the edit tool. To run code, write it to a script file with " +
	"the write tool in .pis/ (import project code with ../ paths), then run that file. " +
	"For output you need later, use /tmp.";

export default function (pi: ExtensionAPI) {
	pi.on("tool_call", async (event, ctx) => {
		if (event.toolName !== "bash") return undefined;

		const command = String((event.input as { command?: unknown }).command ?? "");
		const destructive = findDestructive(command);
		const writes = findShellWrites(command);
		const hits = [...destructive, ...writes];
		if (hits.length === 0) return undefined;

		// Tell the model what to do instead: a shell write has a right tool, a destructive command needs a person.
		const advice = destructive.length ? DENIED : USE_TOOLS;

		// Print mode / RPC without a UI: never run it silently.
		if (!ctx.hasUI) {
			return { block: true, reason: `Blocked (${hits.join(", ")}): no UI to confirm. ${advice}` };
		}

		const title = destructive.length ? "Destructive command" : "Shell file write / inline code";
		const choice = await ctx.ui.select(
			`⚠️  ${title} (${hits.join(", ")}):\n\n  ${command}\n`,
			["Allow once", "Deny", "Deny and stop the agent"],
		);

		if (choice === "Allow once") return undefined;
		return {
			block: true,
			reason: destructive.length ? DENIED : `The user denied this. ${USE_TOOLS}`,
			terminate: choice === "Deny and stop the agent",
		};
	});
}
