// node --experimental-strip-types shell-write.test.mts
// Tests for findShellWrites() in destructive-gate.ts. The allow list matters as
// much as the block list: a gate that asks about `npm test 2>&1 | tail` gets
// switched off.
import { findDestructive, findShellWrites } from "./destructive-gate.ts";

const block: [string, string][] = [
	// redirects into project files
	["echo hi > a.txt", "redirect to a file"],
	["cat x >> notes.md", "redirect to a file"],
	["printf 'x' > src/a.ts", "redirect to a file"],
	["pnpm test 2> err.log", "redirect to a file"],
	['some-cmd > "$OUT"', "redirect to a file"],
	["cmd &> out.txt", "redirect to a file"],
	["cat <<EOF > a.ts\nexport const x = 1;\nEOF", "redirect to a file"],
	["cat > a.ts <<'EOF'\nconst a = 1 > 0;\nEOF", "redirect to a file"],
	// tee
	["echo x | tee a.txt", "tee to a file"],
	["echo x | tee -a log.txt", "tee to a file"],
	// sed in place (GNU and macOS forms)
	["sed -i 's/a/b/' f.ts", "sed -i"],
	["sed -i '' 's/a/b/' f.ts", "sed -i"],
	["sed -i.bak 's/a/b/' f.ts", "sed -i"],
	["sed -Ei 's/a/b/' f.ts", "sed -i"],
	["sed --in-place 's/a/b/' f.ts", "sed -i"],
	["find . -name '*.ts' | xargs sed -i 's/a/b/'", "sed -i"],
	// inline code
	['python3 -c "print(1)"', "inline python"],
	["python -c 'open(\"a\",\"w\").write(\"x\")'", "inline python"],
	['node -e "console.log(1)"', "inline node"],
	["node --eval 'x'", "inline node"],
	["node -p '1+1'", "inline node"],
	["perl -pi -e 's/a/b/' f", "inline perl/ruby"],
	["perl -ne 'print' f", "inline perl/ruby"],
	["ruby -e 'puts 1'", "inline perl/ruby"],
	["php -r 'echo 1;'", "inline php/deno/bun"],
	["python3 - <<'EOF'\nimport os\nEOF", "script fed to an interpreter"],
	["python3 <<EOF\nprint(1)\nEOF", "script fed to an interpreter"],
	["bash <<EOF\nrm -rf x\nEOF", "script fed to an interpreter"],
	["cat s.py | python3", "script fed to an interpreter"],
	// hidden in a shell string
	["bash -c 'echo x > f'", "redirect to a file"],
	['sh -c "sed -i s/a/b/ f"', "sed -i"],
	["bash -lc 'python3 -c \"1\"'", "inline python"],
	["eval 'echo x > f'", "redirect to a file"],
];

const allow = [
	"npm test 2>&1 | tail -20",
	"ls > /dev/null 2>&1",
	"cmd &> /dev/null",
	"echo hi >&2",
	"pnpm build > /tmp/build.log",
	"pnpm build > /private/tmp/build.log 2>&1",
	"echo x | tee /tmp/log",
	"echo x | tee",
	'echo "a > b"',
	"echo 'a >> b'",
	'grep -n "=>" src/a.ts',
	"git log --format='%h > %s'",
	"cat <<'EOF' | grep x\nfoo > bar\nEOF",
	"git commit -m \"$(cat <<'EOF'\nfix: a > b\nEOF\n)\"",
	"[[ $a > $b ]] && echo yes",
	"(( i > 2 )) && echo big",
	"sed -n '1,20p' file.ts",
	"sed 's/a/b/' file.ts",
	"sed -e 's/i/j/' file.ts",
	"python3 script.py",
	"python3 -m pytest -q",
	"python3 --version",
	"node scripts/build.js",
	"node --test",
	"node -v",
	"perl script.pl",
	"rg 'foo' --glob '!*.lock'",
	"git diff --stat",
	"mkdir -p out && cp a b",
	"bash -c 'ls -la'",
	"bash script.sh",
	"cat <<< 'here string'",
];

let fail = 0;
for (const [c, rule] of block) {
	const h = findShellWrites(c);
	if (!h.includes(rule)) { fail++; console.log("MISSED  ", JSON.stringify(c), "want", rule, "got", h); }
}
for (const c of allow) {
	const h = findShellWrites(c);
	if (h.length) { fail++; console.log("FALSE+  ", JSON.stringify(c), h); }
}
// The two gates stay independent: shell writes aren't "destructive" and vice versa.
if (findDestructive("echo hi > a.txt").length) { fail++; console.log("FALSE+ destructive on a redirect"); }
if (findShellWrites("rm -rf build").length) { fail++; console.log("FALSE+ shell-write on rm"); }

console.log(`${block.length} should-catch, ${allow.length} should-pass, ${fail} wrong`);
process.exit(fail ? 1 : 0);
