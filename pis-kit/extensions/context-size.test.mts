// node --experimental-strip-types context-size.test.mts
import { oversized, LIMIT } from "./context-size.ts";

let fail = 0;
const ok = (name: string, cond: boolean) => { if (!cond) { fail++; console.log(`FAIL ${name}`); } };

const f = (path: string, chars: number) => ({ path, content: "x".repeat(chars) });

ok("no files", oversized([]).length === 0);
ok("under the limit", oversized([f("AGENTS.md", 3999)]).length === 0);
ok("exactly at the limit is fine", oversized([f("AGENTS.md", LIMIT)]).length === 0);
const over = oversized([f("CLAUDE.md", 4001)]);
ok("over the limit is flagged", over.length === 1);
ok("flag reports path", over[0]?.path === "CLAUDE.md");
ok("flag reports size", over[0]?.chars === 4001);
const mixed = oversized([f("AGENTS.md", 1000), f("CLAUDE.md", 5000)]);
ok("only the over-limit file is flagged", mixed.length === 1 && mixed[0]?.path === "CLAUDE.md");
ok("custom limit works", oversized([f("A.md", 101)], 100).length === 1);

console.log(fail ? `${fail} failed` : "all context-size tests passed");
process.exit(fail ? 1 : 0);