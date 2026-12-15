// node --experimental-strip-types turn-cap.test.mts
import { DEFAULT_MAX_TURNS, parseCap, turnAction } from "./turn-cap.ts";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
	if (got !== want) { fail++; console.log(`FAIL ${name}: got ${got}, want ${want}`); }
};

// Walk a whole run with cap 10.
const seq = Array.from({ length: 14 }, (_, i) => turnAction(i + 1, 10)).join(",");
eq("cap 10 sequence", seq,
	"continue,continue,continue,continue,continue,continue,warn,continue,continue,continue," +
	"refuse-tools,refuse-tools,abort,abort");

eq("the cap turn itself still runs tools", turnAction(10, 10), "continue");
eq("a tiny cap never warns at turn 0 or below", [1, 2].map((n) => turnAction(n, 2)).join(), "continue,continue");
eq("cap 1: second turn refuses tools", turnAction(2, 1), "refuse-tools");

eq("flag missing → default", parseCap(undefined), DEFAULT_MAX_TURNS);
eq("flag '60' → 60", parseCap("60"), 60);
eq("flag '0' → default", parseCap("0"), DEFAULT_MAX_TURNS);
eq("flag 'abc' → default", parseCap("abc"), DEFAULT_MAX_TURNS);
eq("flag '2.5' → default", parseCap("2.5"), DEFAULT_MAX_TURNS);

console.log(fail ? `${fail} failed` : "all turn-cap tests passed");
process.exit(fail ? 1 : 0);
