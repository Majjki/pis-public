// node --experimental-strip-types edit-discipline.test.mts
import { mkdtempSync, mkdirSync, realpathSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decide, resolveToolPath, viewedByShell } from "./edit-discipline.ts";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
	if (got !== want) { fail++; console.log(`FAIL ${name}\n  got  ${got}\n  want ${want}`); }
};
const ok = (name: string, cond: boolean) => { if (!cond) { fail++; console.log(`FAIL ${name}`); } };

// A real dir, so realpath and symlinks behave as on disk (/tmp is a symlink on macOS).
const dir = realpathSync(mkdtempSync(join(tmpdir(), "edit-discipline-")));
mkdirSync(join(dir, "src"));
writeFileSync(join(dir, "src", "a.ts"), "x");
symlinkSync(join(dir, "src"), join(dir, "link"));
const a = join(dir, "src", "a.ts");

// Path forms the model uses must all name one file, or "read then edit" fails.
eq("relative", resolveToolPath("src/a.ts", dir), a);
eq("dot-relative", resolveToolPath("./src/a.ts", dir), a);
eq("absolute", resolveToolPath(a, "/"), a);
eq("@ prefix", resolveToolPath("@src/a.ts", dir), a);
eq("parent segments", resolveToolPath("src/../src/a.ts", dir), a);
eq("through a symlink", resolveToolPath("link/a.ts", dir), a);
eq("~ expansion", resolveToolPath("~/src/a.ts", "/", dir), a);
eq("new file (no realpath yet)", resolveToolPath("src/new.ts", dir), join(dir, "src", "new.ts"));

// write: only new files.
eq("write new file allowed", decide("write", "/p/new.ts", { exists: false, seen: false }), undefined);
ok("write over existing refused", (decide("write", "/p/a.ts", { exists: true, seen: false }) ?? "").startsWith("Write refused"));
ok("write over existing refused even if read", (decide("write", "/p/a.ts", { exists: true, seen: true }) ?? "").startsWith("Write refused"));

// edit: only files whose content the model has seen.
ok("edit unread refused", (decide("edit", "/p/a.ts", { exists: true, seen: false }) ?? "").startsWith("Edit refused"));
eq("edit after read allowed", decide("edit", "/p/a.ts", { exists: true, seen: true }), undefined);

// Other tools are not this extension's business.
eq("read never blocked", decide("read", "/p/a.ts", { exists: true, seen: false }), undefined);


// Viewing a file through bash counts as reading it; anything that shows something else doesn't.
const v = (cmd: string) => JSON.stringify(viewedByShell(cmd));
eq("cat one file", v("cat math.mjs"), '["math.mjs"]');
eq("cat two files", v("cat math.mjs test.mjs"), '["math.mjs","test.mjs"]');
eq("cat -n", v("cat -n src/a.ts"), '["src/a.ts"]');
eq("head -n 20", v("head -n 20 a.ts"), '["a.ts"]');
eq("head -20", v("head -20 a.ts"), '["a.ts"]');
eq("tail", v("tail -n 5 log.txt"), '["log.txt"]');
eq("quoted path", v("cat 'my file.ts'"), '["my file.ts"]');
eq("home path", v("cat ~/x.ts"), '["~/x.ts"]');
eq("stderr silenced still counts", v("ls -la && cat AGENTS.md 2>/dev/null"), '["AGENTS.md"]');
eq("stdout redirect doesn't", v("cat a.ts 1>/dev/null"), '[]');
eq("nl -b a", v("nl -b a a.ts"), '["a.ts"]');
eq("chained clean", v("ls && cat a.ts; cat b.ts"), '["a.ts","b.ts"]');
eq("piped: model saw grep output", v("cat a.ts | grep foo"), '[]');
eq("redirect is a write", v("cat a.ts > b.ts"), '[]');
eq("heredoc", v("cat <<EOF\nhi\nEOF"), '[]');
eq("substitution", v("cat $(ls *.ts)"), '[]');
eq("glob", v("cat src/*.ts"), '[]');
eq("after cd nothing counts", v("cd src && cat a.ts"), '[]');
eq("before cd counts", v("cat a.ts && cd src && cat b.ts"), '["a.ts"]');
eq("other commands", v("grep -n foo a.ts"), '[]');
eq("sed -n is not a viewer here", v("sed -n 1,5p a.ts"), '[]');

rmSync(dir, { recursive: true });
console.log(fail ? `${fail} failed` : "all edit-discipline tests passed");
process.exit(fail ? 1 : 0);
