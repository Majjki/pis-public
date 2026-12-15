# pis benchmark

The benchmark asks whether the guarded harness helps the local model finish real tasks. It runs
the same tasks with the installed extensions (`guards`) and without them (`bare`, which is
`pis -ne` with the same model, settings and sandbox). A check the model never sees judges each
result, and the summary compares the two.

## Run

```bash
node bench/validate.mjs                      # prove the checks are fair (no model, ~1.5 min)
node bench/run.mjs                           # all tasks, both configs, 1 rep
node bench/run.mjs --reps 3                  # what you want for a real comparison
node bench/run.mjs --tasks t01,t06 --configs guards --timeout 600
node bench/rejudge.mjs <run>                # re-score a finished run after fixing a check
node bench/demo.mjs t08 ~/demo/keyboard      # set up one task as a repo to try by hand
```

`demo.mjs` writes the task's brief to `TASK.md` in the new repo. Run `pis` there and say "do the
task in TASK.md", or ask Claude Code to `/pis` it.

It needs llama-server running and `pis` installed. The runner keeps the Mac awake with
`caffeinate -i`, but closing the lid on battery still pauses it.

Results go to `bench/results/<run>/`: `summary.md`, `results.json` and one event log per run. The
work folders stay in `~/.local/state/pis/bench/<run>/`, so you can see what the model did and
re-judge it. Delete them when you're done with `rm -rf ~/.local/state/pis/bench/<run>`.

## The tasks

| id | kind | what it tests |
|---|---|---|
| t01-rank-bug | bugfix (TS) | A borrow bug in `rank.ts`. The failing test points two functions away from the cause. |
| t02-i18n-plural | feature (TS) | Add `{n\|one\|other}` plurals without breaking plain placeholders |
| t03-geometry-clamp | feature (TS) | Add a small function and its tests |
| t04-controller-needle | read a big file | Find three facts in a 926-line file and write them to a new file |
| t05-rename | refactor (multi-file) | Rename across the definition, imports, calls and tests, and change nothing else |
| t06-sudoku-bug | bugfix (Lua) | A swapped index that makes a third of the grids invalid |
| t07-format-time | feature (Lua) | Implement from a spec. It must also run on Lua 5.1 (luajit). |
| t08-keyboard-tests | write tests | Judged by 5 planted bugs the tests must catch (the app's own tests catch all 5) |
| t09-surgical-edit | edit a big file | Change two values in a 926-line file, with at most 6 changed lines |
| t10-port-to-lua | port TS → Lua | Re-implement the translator with the same edge cases |
| t11-sudoku-hard | algorithm (Lua), hard | Add a "hard" level with minimal puzzles that have exactly one solution, are deterministic per day and take under 1 s on luajit. It needs a solver that counts solutions, so blanking random cells fails. |
| t12-rank-order | bugfix, two bugs (TS), hard | The visible failing test shows one of two planted bugs. Fixing it turns `node --test` green, but the second bug, which only moves reach, still gives duplicate ranks. |

Both configs scored 29 of 30 on t01–t10, so those tasks can't tell them apart. t11 and t12 are
there to separate them. They need real algorithmic work or checking past the first test that turns
green, and they're likely to run long enough for the turn cap and compaction to matter. Their long
hidden checks are in `checks/`.

The fixtures come from two apps. `fixtures/tavla` holds pure modules from the Tavla app (ranks,
i18n, drag-and-drop geometry, keyboard moves, the drag controller) with its own tests, which
`node --test` runs through a small vitest stand-in (`test-support/expect.ts`). `fixtures/butta`
holds the daily Sudoku logic from the Butta addon, without the game API. Neither contains personal
data.

## How it judges

Each task's `check()` in `tasks.mjs` runs after the model finishes. Breaking a "Do not touch" rule,
for example by editing a test to make it pass, counts as a fail. Code the model wrote only ever
runs inside the sandbox (`srt`, with the same rules as `pis`).

`validate.mjs` proves that every check fails on the untouched task and passes on the reference
solution in `solutions.mjs`. A task can also list a trap there, a tempting wrong answer such as
fixing only t12's visible bug, and the check must fail that too. Run it after you change a task.

It can't catch a wrong answer key, because the check and the solution can share the same mistake
(t04's did). When you fix a check, `rejudge.mjs` re-scores the kept work folders without running
the model again.

## The numbers

| column | meaning |
|---|---|
| passed | the hidden check passed |
| turns | model responses, each with its tool calls |
| uncached prompt tok | tokens llama.cpp had to prefill, summed over the run, which is the real local cost |
| guard blocks | tool calls a guard refused (guards only) |
| corrections | quality-monitor nudges (guards only) |
| would-block | in bare runs, the shell writes and overwrites the guards would have stopped |

With a local model at temperature 1.0, one rep per task is noise. Compare with `--reps 3` or more,
and read the per-task rows as well as the totals.
