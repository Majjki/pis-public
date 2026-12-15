// node --experimental-strip-types quality-monitor.test.mts
import { assessTurn, callSignature, looksLikeTextToolCall } from "./quality-monitor.ts";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
	if (got !== want) { fail++; console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};
const known = ["read", "write", "edit", "bash", "grep", "find", "ls"];
const kind = (t: Partial<Parameters<typeof assessTurn>[0]>) =>
	assessTurn({ text: "", calls: [], prevSignature: null, known, ...t })?.kind ?? null;

// Empty
eq("empty reply", kind({ text: "" }), "empty");
eq("whitespace only", kind({ text: "  \n " }), "empty");
eq("normal final answer", kind({ text: "Done. Tests pass." }), null);

// Tool call written as text
eq("json tool call in text", kind({ text: '```json\n{"name": "read", "arguments": {"path": "a.ts"}}\n```' }), "text-call");
eq("<tool_call> tag", kind({ text: "<tool_call>\n<function=bash>ls</function>\n</tool_call>" }), "text-call");
eq("qwen-style function tag", kind({ text: "<function=read><parameter=path>a</parameter></function>" }), "text-call");
eq("json mentioning an unrelated name", kind({ text: '{"name": "my-package", "version": "1.0.0"}' }), null);
eq("package.json in an answer, known word but no args key", kind({ text: '{"name": "read"}' }), null);
eq("text call wins over empty check", assessTurn({ text: '<tool_call>{"name":"ls"}</tool_call>', calls: [], prevSignature: null, known })?.continue, true);

// Unknown tool
eq("unknown tool", kind({ calls: [{ name: "search_files", args: {} }] }), "unknown-tool");
eq("known tool", kind({ calls: [{ name: "grep", args: { pattern: "x" } }] }), null);
eq("unknown-tool message lists real tools", assessTurn({ text: "", calls: [{ name: "cat", args: {} }], prevSignature: null, known })?.message.includes("read, write, edit"), true);
eq("unknown-tool does not force a turn", assessTurn({ text: "", calls: [{ name: "cat", args: {} }], prevSignature: null, known })?.continue, false);

// Repeat
const a = [{ name: "bash", args: { command: "npm test", timeout: 60 } }];
eq("same call as last turn", kind({ calls: a, prevSignature: callSignature(a) }), "repeat");
eq("argument order doesn't matter", kind({ calls: [{ name: "bash", args: { timeout: 60, command: "npm test" } }], prevSignature: callSignature(a) }), "repeat");
eq("different args is fine", kind({ calls: [{ name: "bash", args: { command: "npm test -- a" } }], prevSignature: callSignature(a) }), null);
eq("first turn can't repeat", kind({ calls: a, prevSignature: null }), null);
eq("call order in a batch doesn't matter",
	callSignature([{ name: "read", args: { path: "a" } }, { name: "read", args: { path: "b" } }]),
	callSignature([{ name: "read", args: { path: "b" } }, { name: "read", args: { path: "a" } }]));

eq("looksLikeTextToolCall plain prose", looksLikeTextToolCall("I will read the file next.", known), false);

console.log(fail ? `${fail} failed` : "all quality-monitor tests passed");
process.exit(fail ? 1 : 0);
