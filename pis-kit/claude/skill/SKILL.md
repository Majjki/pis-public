---
name: pis
description: Delegate a bounded coding task to the local model (pis, the sandboxed pi agent) to save tokens. Use when a task needs a lot of finding and reading (searching docs, grepping, trying things) but is cheap to verify, such as a bug with a failing test, a rename, a port, adding tests, or a small extension that follows an existing pattern. Not for design decisions, work that depends on this conversation's context, or anything without a cheap check. Invoke as /pis.
---

# Delegate to pis

Most of the tokens in a coding task go to finding and reading. `delegate.mjs` hands that work to
the local model and returns only its final message, the changed files and a check result, so you
pay for the brief and the review but not the exploration. On one real task that put ~6.8k
characters in your context instead of ~28k.

## When

Delegate when checking the work is much cheaper than doing it, because a test, a script or a small
diff proves it. Don't delegate design choices, anything that needs this conversation as context,
or work with no cheap check. In those cases the brief grows as long as the work, or the review
ends up redoing it.

Count the cost in your own calls, not in characters. Every call you make re-reads your whole
context, so with a large context each call is expensive. A delegation takes about five or six
calls of yours (brief, launch, report, diff, verdict) even when it goes well. It only pays off
when it replaces more than that, which means the searching and reading:

- Delegate before you research. If you have already read the files the change needs, make the
  change yourself. On a real task, delegating 85 lines after reading every file cost about three
  times as much as writing them.
- Don't delegate a change of two or three edits. Briefing and reviewing it costs as much as
  making it.

## The check must run in the sandbox

`--check` runs inside the same sandbox as the model, and a check that can't pass there sends the
worker round in circles until it times out. The sandbox has no internet and allows no local
services except the model, so:

- No downloads. pnpm that switches to the project's `packageManager` version tries to fetch it
  and fails. Call the tools directly: `node_modules/.bin/tsc`, `node_modules/.bin/vitest run`,
  `node --test`.
- No open ports. Listening fails with `EPERM`, so a check can't start a server and call it. Have
  the server module export a factory such as `createServer()` and talk to it in memory: create a
  pair with `duplexPair()` from `node:stream`, pass one end to `server.emit('connection', end)`
  and the other to `http.request({ createConnection: () => other })`. Close a stream with
  `end()`, because `destroy()` doesn't reach the server.
- No databases or other services. Leave tests that need them to yourself.

Try the check yourself in the sandbox before you delegate when you're unsure:
`srt --settings ~/.config/pi-srt.json -- <check>`. It must fail before the work and be able to
pass after it.

## Steps

1. Check the model is up: `curl -s -m 3 localhost:8007/health` should print `{"status":"ok"}`. If
   it doesn't, tell the user to start llama-server. Don't start it yourself.
2. Write the brief to a file in your scratchpad. Hand over what you already know, and don't
   research the task first. The local model searches docs and code itself, and looking things up
   twice wastes the saving.

   ```
   Goal: <one or two sentences: what and why>

   Files:
   - <files to create or change; an existing file whose pattern to copy>
   - <docs worth reading, with a hint what to search for>

   Behaviour:
   - <exact function names and signatures if they matter>
   - <what it must and must not do>

   Done when: <the command that must pass, and what it must cover>

   Do not touch: <files and folders that must stay unchanged>
   ```

3. Run it in the background, one delegation at a time, because the server handles one request at
   a time:

   ```
   node __PISKIT__/tools/delegate.mjs -C <project folder> --check "<test command>" @<brief file>
   ```

   `--check` runs inside the sandbox. Each round times out after 2700 s (change it with
   `--timeout`). While it runs, don't edit files the worker might touch. You can work in other
   files of the same folder: the report's diff only covers the files the worker wrote, and lists
   the folder's other changes separately.

   The report starts with the delegation id and a status: DONE, CHECK-FAILED, TIMEOUT, COMMITTED,
   or KILLED when the run was stopped. The same information is in
   `~/.local/state/pis/delegate/<id>/result.json` (status, finalMessage, touchedFiles,
   otherChanges, check).

4. Review the diff. The report ends with a `git ... diff HEAD` command. Run it and read the whole
   diff, because the local model's work is untrusted until you have. Check that it follows the
   codebase's patterns, resets state on new sessions, actually tests the edge cases from the brief
   and touches nothing outside the brief. Then run the project's stricter checks (type check,
   linter).
5. Fix small findings yourself. For bigger ones, resume the same pi session with a short delta
   brief that names only what to fix. The worker keeps its context and llama.cpp reuses its cache,
   so this is far cheaper than a new full brief:

   ```
   node __PISKIT__/tools/delegate.mjs --resume <id> --check "<test command>" @<delta brief file>
   ```

   The diff stays cumulative from the first round.
6. Commit yourself, and only after the review and checks pass. The worker never commits. If it
   did, the status is COMMITTED. Tell the user and undo it with them instead of building on it.
7. Record the verdict for the ledger once you're done with the delegation, including when you gave
   up on it:

   ```
   node __PISKIT__/tools/delegate.mjs --verdict <id> accepted|fixed|redone
   ```

   Use `accepted` when you kept the work as it was and `fixed` when you kept it after small fixes
   of your own. Use `redone` when you did the work yourself. It counts as a loss, so be honest.
   `node __PISKIT__/tools/ledger.mjs` shows the totals.
8. Tell the user what you delegated, what the check said, and what you changed in review.

## Notes

- It works in any folder. Changes are tracked in a separate git dir under
  `~/.local/state/pis/delegate/`, so the project's own git is untouched. The full event logs are
  there too. Don't read them unless a run failed in a way the report doesn't explain.
- Name exact outputs in the brief (function names, file names), because the local model follows
  it literally.
