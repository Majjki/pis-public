// node --experimental-strip-types read-guard.test.mts
import { guardRead, HEAD_LINES } from "./read-guard.ts";

let fail = 0;
const ok = (name: string, cond: boolean) => { if (!cond) { fail++; console.log(`FAIL ${name}`); } };

const WINDOW = 131072;
const lines = (n: number, width = 70) => Array.from({ length: n }, (_, i) => `${i}`.padEnd(width, "x")).join("\n");

// ~2,000 lines × 71 chars ≈ 142k chars ≈ 40.6k tokens: pi's own read cap territory.
const big = lines(2000);

ok("early in a session a big read is kept", guardRead(big, "big.ts", 5_000, WINDOW) === undefined);
const cut = guardRead(big, "big.ts", 80_000, WINDOW);
ok("near the compaction point it is cut", cut !== undefined);
ok("cut keeps exactly the head", cut?.split("\n").slice(0, HEAD_LINES).join("\n") === big.split("\n").slice(0, HEAD_LINES).join("\n"));
ok("cut says how many lines exist", cut?.includes(`of 2000 lines`) === true);
ok("cut tells the model what to do", cut?.includes("grep") === true && cut?.includes("offset and limit") === true);

// Exactly at the edge: the 80% line, not 100%.
const t = Math.ceil(big.length / 3.5);
ok("just under 80% is kept", guardRead(big, "b", Math.floor(WINDOW * 0.8) - t, WINDOW) === undefined);
ok("one token over 80% is cut", guardRead(big, "b", Math.floor(WINDOW * 0.8) - t + 1, WINDOW) !== undefined);

// Unknown usage (right after compaction): judge the read on its own.
ok("unknown usage, normal read kept", guardRead(big, "b", null, WINDOW) === undefined);
ok("unknown usage, read bigger than 80% cut", guardRead(lines(2000, 200), "b", null, 65536) !== undefined);

// A short file can't be helped by cutting to 30 lines.
ok("short file never cut", guardRead(lines(20, 5000), "b", 120_000, WINDOW) === undefined);

console.log(fail ? `${fail} failed` : "all read-guard tests passed");
process.exit(fail ? 1 : 0);
