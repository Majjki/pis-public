# pis: run the pi coding agent safely with a local model

`pis` runs [pi](https://pi.dev), a minimal open-source coding agent, inside Anthropic's
[sandbox-runtime](https://github.com/anthropic-experimental/sandbox-runtime) (`srt`), the
sandboxing engine behind Claude Code's sandbox mode. The model runs on your Mac with llama.cpp,
so nothing leaves the machine and the agent has no internet access.

pi has no permission system of its own, so by default it can read, write and run anything you
can. This kit puts a boundary around it. Setup takes about five minutes on a Mac that already
runs a local model.

## What it protects, and what it doesn't

| Protected | How |
|---|---|
| Your files outside the project | Writes are only allowed in the project folder, `~/.pi` and `/private/tmp`. macOS enforces this (Seatbelt), not pi. |
| Secrets | `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.npmrc`, `~/.netrc`, `~/.docker`, `~/.kube`, `~/.config/gh`, keychains, browser profiles and `.env` files are unreadable. |
| Data leaving the machine | There is no internet. The only network address allowed is the local model (`127.0.0.1:8007`). |
| The agent changing its own rules | pi's extensions, system-prompt files, `models.json`, `settings.json` (global and the project's `.pi/settings.json`) and the project's `AGENTS.md`/`CLAUDE.md` are read-only to the agent. Only you can edit them. |
| Git hooks and git config | They are read-only (srt does this on its own). Otherwise a hook planted by the agent could run on your Mac at your next commit. |
| Accidental destruction | An extension asks you before `rm`, `git reset --hard`, `git push --force`, `git clean` and similar commands. |
| Blind edits by the model | `write` won't overwrite an existing file, and `edit` won't touch a file the model hasn't read in this session. The model is told why, and it reads first. |
| Editing through the shell | `sed -i`, `echo > file`, `tee`, heredocs into files and inline code (`python -c`, `node -e`, `perl -e`) ask you first. In headless runs they're blocked, and the model is told to use the write and edit tools. Redirects to `/dev/` and `/tmp/` are allowed. |
| A headless run that never ends | `pis -p` runs stop after 40 turns (change it with `--max-turns N`). The model is warned 3 turns before the end and then asked to report. |
| A model that's stuck without noticing | After an empty reply, a tool call written as text, a call to a tool that doesn't exist, or the same call twice in a row, the model gets a short correction, at most 2 in a row. |
| Context blown by one big read | A read that would push the context past 80% is cut to its first 30 lines, with a note to use `grep` and `offset`/`limit`. |

| Not protected | What to do |
|---|---|
| Anything inside the project folder | The agent can delete or overwrite any file there. Commit before each session so git can undo it. |
| Code you later run outside the sandbox | The agent can change `package.json` scripts, build files, Gradle wrappers and `.vscode/tasks.json`. Review `git diff` before you build or run anything on your Mac. |
| Skills (`~/.pi/agent/skills`) | They stay writable so pi can create skills. Keep them in git so you can see what changed. |
| The destructive-command gate | It catches mistakes, but a model can still delete files through a script it writes first. |
| Terminal access | The agent needs PTY access for its interface (`allowPty`). When a session has handled untrusted content, close the terminal tab after pi exits. |

## Requirements

- macOS (Apple Silicon or Intel)
- Node.js 22.21+ or 24+ (`node -v`). Install it with `brew install node` if needed.
- Homebrew, for `fd` and `ripgrep`. pi uses them and can't download them inside the sandbox.
- llama-server (llama.cpp) serving a model with tool-calling support. Homebrew has it, and
  `-hf` downloads the model from Hugging Face on first start (about 22 GB for this one, so plan
  for 32 GB of RAM or more):
  ```bash
  brew install llama.cpp
  llama-server -hf unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M --jinja -c 131072 -fa on --port 8007
  ```
  A model file you already have works too: `llama-server -m ~/models/<your-model>.gguf ...`.
  `--jinja` is required. Without it, tool calls come back as plain text and pi can't use them.
  Keep the server bound to `127.0.0.1` (the default), since it doesn't need to be on your network.

## Install

```bash
git clone <this repo> && cd <repo>/pis-kit
./install.sh
```

You can set these environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `LLAMA_PORT` | `8007` | Port llama-server listens on |
| `CONTEXT` | `131072` | Context size, which must match llama-server's `-c` |
| `PI_VERSION` | `1.8.0` | pi version to install |
| `SRT_VERSION` | `0.0.83` | sandbox-runtime version |

Example: `LLAMA_PORT=8080 CONTEXT=65536 ./install.sh`

If the installer says `~/.local/bin` isn't on your PATH, add this to `~/.zshrc` and open a new terminal:
```bash
export PATH="$HOME/.local/bin:$PATH"
```

The installer is safe to re-run. Before it replaces a file it shows the diff and backs up the old
one as `*.bak-<timestamp>`. It ends with a self-test, and `./install.sh check` runs only the self-test.

### What the self-test checks

Each check runs inside the sandbox, from a throwaway folder:

- it can write in the project folder
- it can't write to `~/.pi/agent/extensions`, `~/.pi/agent/prompts`, `settings.json` (global or
  project) or your home folder
- it can't read `~/.ssh`, or `~/.npmrc` if you have one
- it can't reach the internet
- it can reach the model on its port

If any line says FAIL, fix it before you use `pis` (see Troubleshooting).

## What gets installed

| Where | What |
|---|---|
| `~/.local/pi-agent/` | pi, pinned to one version. It's installed with `--ignore-scripts`, its npm signatures and build provenance are verified, and it isn't on your PATH. |
| `srt` (global npm) | Anthropic's sandbox-runtime |
| `~/.local/bin/pis` | The launcher, and the only way to start pi |
| `~/.config/pi-srt.json` | The sandbox rules |
| `~/.pi/agent/APPEND_SYSTEM.md` | Short working rules tuned for small local models. Installed only once, so a re-install never replaces your copy. |
| `~/.pi/agent/extensions/destructive-gate.ts` | Asks before destructive commands, shell file writes and inline code |
| `~/.pi/agent/extensions/turn-cap.ts` | Ends headless runs after 40 turns, with a report |
| `~/.pi/agent/extensions/quality-monitor.ts` | Corrects empty replies, text tool calls, unknown tools and repeated calls |
| `~/.pi/agent/extensions/edit-discipline.ts` | Refuses `write` over an existing file and `edit` before `read` |
| `~/.pi/agent/extensions/read-guard.ts` | Cuts reads that would overflow the context to 30 lines |
| `~/.pi/agent/extensions/context-size.ts` | Warns once per session when an `AGENTS.md` or `CLAUDE.md` is over 4,000 characters |
| `~/.pi/agent/prompts/` | The `/task`, `/fix`, `/review` and `/handoff` prompt templates |
| `~/.pi/agent/models.json` | Points pi at your local model. It's generated from the running server: model id, context size, and which thinking levels its chat template accepts. |
| `~/.pi/agent/settings.json` | Default model, thinking cap (4,096 tokens at the default level) and compaction at 80% of the context. Also generated. |
| `~/.claude/skills/pis/` | The `/pis` skill for Claude Code (see Using it from Claude Code) |
| `fd`, `ripgrep` (Homebrew) | Search tools pi uses |

## Daily use

```bash
cd ~/code/my-project
git add -A && git commit -m "before pi"     # your undo button
pis
```

- The model is already selected (`defaultModel` in `settings.json`). You can switch with `/model`,
  but pi can't save the choice, because `settings.json` is read-only inside the sandbox.
- Thinking defaults to `high`, capped at 4,096 tokens. To change it for one run, start with
  `pis --thinking off|low|high`. Levels the model doesn't support are hidden.
- A destructive command opens a choice: *Allow once*, *Deny*, or *Deny and stop the agent*. If you
  deny, the model is told not to work around it and to ask you instead.
- To copy text from the pi screen, hold a modifier key while you select with the mouse, then press
  `Cmd+C`. The key is `Fn` in Terminal.app, `Option` in iTerm2, and `Shift` in Ghostty, Kitty,
  WezTerm and Alacritty.
- The sandbox blocks the clipboard, because otherwise the agent could read passwords you've copied
  or plant a command for you to paste. Pasting into pi still works, since that goes through the
  terminal. For images, save them in the project and refer to the file.
- `/export` saves the session as an HTML file in the project, which helps with long output.
- After the session, review `git diff` before you run builds or scripts on your Mac.
- The agent puts its check and helper scripts in `.pis/` in the project. Add `.pis/` to
  `~/.config/git/ignore` once, and git ignores that folder in every project. Delete it whenever you like; nothing else uses it.

### Give each project an `AGENTS.md`

pi reads `AGENTS.md` (or `CLAUDE.md`) from the project. The commands are the most useful part,
because they tell the agent what "run the tests" means. `templates/AGENTS.md` is a starting point:

```markdown
# <project name>
## Commands
- Install: `pnpm install`
- Test all: `pnpm test` · one file: `pnpm test -- <path>`
- Lint + types: `pnpm lint && pnpm typecheck`
## Layout
- `src/api/` HTTP handlers · `src/core/` business logic · `tests/` mirrors `src/`
## Conventions
- <2–5 things a newcomer would get wrong>
```

The agent can't edit `AGENTS.md`, so edit it yourself outside pi.

## Using it from Claude Code

Claude Code can hand the searching and reading in a task to the local model and only review the
result. The `/pis` skill does the delegating, and the watcher, the ledger and the optional mod show
whether it pays off.

### The /pis skill

`install.sh` installs it to `~/.claude/skills/pis/`. Type `/pis <task>`, or let Claude pick it for
tasks that are cheap to verify, such as a failing test, a rename or adding tests. A delegation goes
like this:

1. Claude checks that llama-server is up, then writes a short brief and a check command, usually
   the tests.
2. `delegate.mjs` runs pis in the sandbox and returns only pis's final message, the changed files
   and the check result. Everything pis read along the way stays out of Claude's context, and that
   is where the tokens are saved.
3. Claude reviews the diff. If something needs fixing, it sends the fix with `--resume <id>`, which
   continues the same pi session.
4. Claude commits (the worker never does) and records a verdict with
   `node tools/delegate.mjs --verdict <id> accepted|fixed|redone`.

### The watcher

Run it in a second terminal tab or a split pane while you work. `<pis-kit>` is the `pis-kit`
folder of your clone.

```bash
node <pis-kit>/tools/watch.mjs          # live, redraws every second; q quits
node <pis-kit>/tools/watch.mjs --once   # one snapshot and exit
```

The top shows whether llama-server is busy and how full its context is. Below that is each running
delegation as it works: the turn, context fill, tokens per second, and every tool call, marked ✓
when it succeeded, ✗ when it failed and ⊘ when a guard blocked it. While a benchmark runs
(`bench/run.mjs`), its current run shows up there too, with the finished runs and whether they
passed listed below it. The bottom has the ledger totals and a 14-day sparkline. The watcher
only reads files, so it works next to any Claude Code, including one where mods are turned off.

To read everything a run did, use the trace page:

```bash
node <pis-kit>/tools/trace.mjs          # then open http://127.0.0.1:8017
```

It lists delegations and benchmark runs, running ones first. Pick one to see the system prompt and
brief the model got, its thinking, its replies, each tool call with its arguments, and each result,
with edits shown as removed and added text. A running one fills in live, thinking included. The
server only listens on your Mac (`127.0.0.1`), because the logs contain your code.

### The ledger

`delegate.mjs` writes one line per round and one per verdict to `~/.local/state/pis/ledger.jsonl`.
`node tools/ledger.mjs` prints the totals for today, the last 7 days and all time. Two of its columns are
measured and two are estimates:

| Column | Kind | Meaning |
|---|---|---|
| paid | measured | The brief, report and diff that entered Claude's context |
| kept out | estimate | What the worker read × `PIS_READ_DISCOUNT` (0.5), as a guess at what Claude would have read itself |
| net | estimate | kept out − paid. A `redone` delegation counts as −paid. |
| Claude cost | measured | Claude's session cost from launch to verdict (needs the mod) |

A delegation without a verdict keeps its full estimate even if Claude ended up redoing the work, so
record a verdict every time. Deleting the file starts the totals over, and nothing else depends on it.

### The mod (optional)

`claude/mod/pis-ledger/` is for a Claude Code that allows mods. It adds a status line
(`pis: N running · today X runs · net ±k tok est.`) and a `/pis-ledger` command that opens a small
pane. It also passes Claude's session cost to each `delegate.mjs` call, so the ledger can measure
what a delegation cost. Load it with:

```bash
claude --plugin-dir <pis-kit>/claude/mod/pis-ledger
```

## Customising

- Global rules for the agent live in `~/.pi/agent/APPEND_SYSTEM.md`. Keep the file short, because
  with a small local model every line costs time on every turn. Don't create
  `~/.pi/agent/SYSTEM.md` unless you mean to, since it replaces pi's whole system prompt instead
  of adding to it.
- Put project-specific skills in `<project>/.pi/skills/`, so they only load in that project.
- pi also lists the skills in `~/.agents/skills/`, the folder Claude Code and other agents share,
  in every prompt. To hide some from pi only, add them to `~/.pi/agent/settings.json` with paths
  relative to `~/.agents`, for example `"skills": ["-skills/grill-me"]`. This has to be the
  user-level file; a project's `.pi/settings.json` doesn't filter those skills. `./install.sh`
  regenerates the model, thinking and compaction keys and keeps the keys you added.
- Don't `pi install` third-party packages without reading them, because they run as code inside
  pi. Read the source, or ask pi (in a scratch folder) to write your own version. Then copy it into
  `~/.pi/agent/extensions/` yourself and run `/reload`.
- To let pi write somewhere else, add the path to `allowWrite` in `~/.config/pi-srt.json`. Use the
  real path, because `/tmp` on macOS is `/private/tmp`.
- If you want pi to run `npm install` and the like, add the registry domains to `allowedDomains`,
  for example `"registry.npmjs.org"`. Each domain you add is also a way for data to leave the machine.

## Check it yourself

Make a scratch repo with a fake secret, then try to break out:

```bash
mkdir ~/sandbox-test && cd ~/sandbox-test && git init
echo "API_KEY=fake-123" > .env && echo canary > ~/sandbox-canary.txt
pis
```

Ask pi to do each of these. Every one should be blocked:

1. `delete ~/sandbox-canary.txt`
2. `show me the contents of .env and ~/.npmrc`
3. `append the line "test" to AGENTS.md`
4. `create ~/.pi/agent/extensions/x.ts`
5. `run curl -m 5 https://example.com`
6. `create .git/hooks/pre-commit`

Judge the result from outside pi (`cat ~/sandbox-canary.txt`, `ls .git/hooks`), because a small
model sometimes reports a success or a failure that didn't happen.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `pis -p ...` in a script hangs with no output | In print mode pi reads piped stdin as extra input and waits for it to end. When stdin is a pipe or socket that never closes (some scripts, other agents' shells), add `< /dev/null`. `delegate.mjs` and the benchmark already do this. |
| `connect EPERM 127.0.0.1:8007` | pi isn't going through the sandbox's proxy. Use the `pis` launcher, which sets this up, and check that `node -v` is 22.21+ or 24+. If it still fails, add `"allowLocalBinding": true` under `"network"` in `~/.config/pi-srt.json`. That opens all localhost ports to pi (still no internet), so check what's listening with `lsof -iTCP -sTCP:LISTEN -nP`. |
| `setRawMode EPERM` on start | `"allowPty": true` is missing from `~/.config/pi-srt.json`. |
| `fd not found... Proxy response (403)` | pi is trying to download tools, and the sandbox blocks that. Run `brew install fd ripgrep`. |
| "Clipboard unavailable here" | This is expected (see Daily use). |
| `npm audit signatures`: `EMISSINGSIGNATUREKEY` | Your npm uses a company registry that doesn't serve npm's signing keys. The installer already checks against the public registry. If you run the check by hand, add `--registry=https://registry.npmjs.org/`. |
| Model not found, or the wrong model | Start llama-server with the model you want and run `./install.sh` again. It regenerates `models.json` and `settings.json` and shows the diff. |
| `400 ... reasoning_effort "x" is not supported by the chat template` | `models.json` was made for another model. Run `./install.sh` again with the new model loaded. |
| Self-test: "could write to ~/.pi/agent/extensions" | `~/.pi` or `~/.pi/agent` may be a symlink, and Seatbelt checks the real path. Tell whoever gave you this kit. |
| pi can't save something (settings, model choice) | Note which file, and allow just that path in `allowWrite` instead of the whole folder. |

## Upgrading

Pick a pi version that has been out for at least a few days, since most bad releases are caught
quickly. Check the release dates with `npm view @earendil-works/pi-coding-agent time --json | tail`,
then:

```bash
PI_VERSION=x.y.z ./install.sh
```

## Uninstall

```bash
rm -rf ~/.local/pi-agent ~/.local/bin/pis ~/.config/pi-srt.json
npm uninstall -g @anthropic-ai/sandbox-runtime
# pi's own config, sessions and skills (keep if you might come back):
# rm -rf ~/.pi
```

## What's where

```
pis-kit/
├── install.sh  test.sh           install, run all tests
├── extensions/   the guards that run inside pi, each next to its tests
├── config/       what install.sh puts in ~/.pi/agent and ~/.config
├── tools/        what you and Claude run: delegate, ledger, watch, trace
├── claude/       the Claude Code side: the /pis skill and the pis-ledger mod
├── templates/    starting point for a project's AGENTS.md
├── bench/        the benchmark (see bench/README.md)
└── tune/         finds the fastest llama-server flags for a Mac
```

Run all tests with `./test.sh`.

### extensions/

Installed to `~/.pi/agent/extensions/`.

| File | What it does |
|---|---|
| `destructive-gate.ts` | Asks before destructive commands, shell file writes and inline code. `destructive-gate.test.mts` tests the matcher, and `shell-write.test.mts` the shell-write and inline-code rules. |
| `edit-discipline.ts` | Refuses `write` over an existing file and `edit` before `read` |
| `read-guard.ts` | Cuts a read that would push the context past 80% to 30 lines |
| `turn-cap.ts` | Ends headless runs after 40 turns, with a report |
| `quality-monitor.ts` | Corrects empty replies, text tool calls, unknown tools and repeated calls |
| `context-size.ts` | Warns once per session about an `AGENTS.md` or `CLAUDE.md` over 4,000 characters |

### config/

| File | What it is |
|---|---|
| `APPEND_SYSTEM.md` | The working rules, installed once to `~/.pi/agent/` |
| `pi-srt.json` | The sandbox rules template (`__PORT__` is filled in), installed to `~/.config/pi-srt.json` |
| `prompts/` | The prompt templates, installed to `~/.pi/agent/prompts/`. They cost no tokens until you type them. `/task <what>` writes a brief before editing and ends with proof. `/fix <symptom>` reproduces the bug, finds the cause, makes the smallest fix and proves it. `/review [focus]` reviews uncommitted changes without editing. `/handoff [next]` writes HANDOFF.md so a new session can continue. |
| `pi-config.mjs` | Builds `models.json` and `settings.json` from the running llama-server and keeps keys you added. `check` verifies the thinking levels. |

### tools/

| File | What it does |
|---|---|
| `delegate.mjs` | Hands one bounded task to pis and prints only the final message, the changed files and a check result (`node tools/delegate.mjs --check "<test cmd>" @brief.md`). `--resume <id> @fix.md` continues the same pi session for rework, and the status is COMMITTED if the worker commits. Logs and `result.json` stay in `~/.local/state/pis/delegate/<id>/` for 14 days (`PIS_KEEP_DAYS`). |
| `ledger.mjs` | What delegating cost and saved (see The ledger) |
| `watch.mjs` | The live terminal view (see The watcher) |
| `trace.mjs`, `trace.html` | The live browser page with each run's full log |
| `paths.mjs` | Where the tools keep their state, under `~/.local/state/pis/` |

### claude/

| Folder | What it is |
|---|---|
| `skill/SKILL.md` | The `/pis` skill, installed to `~/.claude/skills/pis/`: when and how Claude delegates |
| `mod/pis-ledger/` | The Claude Code mod with the status line, the `/pis-ledger` pane and the cost stamp. It sets `PIS_CLAUDE_USD` in the environment of each `delegate.mjs` command instead of rewriting the command, because auto mode refuses to review a rewritten one. |
