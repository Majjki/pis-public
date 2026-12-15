import { findDestructive } from "./destructive-gate.ts";
const block = [
 "rm test-deletefile.txt", "rm -rf build", "cd src && rm x.ts", "/bin/rm a", "\\rm a", "ls | xargs rm",
 "find . -name '*.tmp' -delete", "find . -exec rm {} \;", "rmdir old", "unlink f", "truncate -s 0 log",
 "git reset --hard HEAD~1", "git clean -fd", "git clean -xfd", "git push --force", "git push -f origin main",
 "git push origin +main", "git push --force-with-lease", "git checkout -- src/a.ts", "git checkout .",
 "git restore src/a.ts", "git branch -D feat", "git stash drop", "git stash clear", "git rebase -i HEAD~3",
 "sudo ls", "chmod -R 777 .", "dd if=/dev/zero of=disk.img", "(rm a)", "echo `rm a`", "git commit -m \"x\" && rm y", "bash -c 'rm -rf x'",
];
const allow = [
 "ls -la", "npm run format", "pnpm test", "git status", "git push origin main", "git checkout -b feat",
 "git checkout main", "git commit -m 'remove rm usage'", "grep -rn rmdir_helper src", "cat README.md",
 "echo performance", "git log --oneline", "npm run rm-cache-check", "git stash", "git branch -d merged",
 "mkdir -p out", "chmod +x script.sh", "find . -name '*.ts'", "git diff", "docker compose up",
];
let fail = 0;
for (const c of block) { const h = findDestructive(c); if (!h.length) { fail++; console.log("MISSED  ", c); } }
for (const c of allow) { const h = findDestructive(c); if (h.length) { fail++; console.log("FALSE+  ", c, h); } }
console.log(`${block.length} should-ask, ${allow.length} should-pass, ${fail} wrong`);
