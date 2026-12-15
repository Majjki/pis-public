# pis: a local coding agent in a sandbox

Run the Qwen model on your own Mac with llama.cpp, and let the [pi](https://pi.dev) coding agent
work on your code inside a sandbox. Nothing leaves the machine. Claude Code can also hand small,
well-defined tasks to it.

```mermaid
flowchart LR
    you([You]) --> pis
    cc([Claude Code]) -- "/pis brief + check" --> pis
    subgraph sandbox["srt sandbox: no internet, no secrets, writes only in the project"]
        pis[pi agent + guardrails]
    end
    pis -- "127.0.0.1:8007" --> llama["llama-server<br/>Qwen4 35B-A3B"]
    pis --> repo[(your project)]
```

## 1. Run the model

You need a Mac with Apple Silicon and 32 GB of RAM or more (64 GB is comfortable).

```bash
brew install llama.cpp
llama-server -hf unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M --jinja -c 131072 -fa on --port 8007
```

The first start downloads about 22 GB. Open http://127.0.0.1:8007 for a plain chat page.
`--jinja` matters: without it, tool calls come back as text and the agent can't use them.

## 2. Install pis

```bash
brew install node fd ripgrep
cd pis-kit && ./install.sh
```

The installer shows a diff before it changes any file and ends with a self-test of the sandbox.

## 3. Use it

```bash
cd ~/code/my-project
git add -A && git commit -m "before pi"   # your undo button
pis                            # interactive
pis -p "add tests for formatTime in src/time.ts"   # one-shot
```

From Claude Code, type `/pis` and Claude writes a brief and a check command, runs pis, and
reviews the diff. This pays off for tasks that need a lot of searching and reading and have a
cheap check, such as adding tests, a rename, or a bug with a failing test. It doesn't pay off for
a two-line edit Claude could make itself.

## Tinker

| To change | Edit |
|---|---|
| The rules the model gets | `pis-kit/config/APPEND_SYSTEM.md` |
| Guardrails (ask before `rm`, read before edit, turn cap, ...) | `pis-kit/extensions/*.ts` |
| What the sandbox allows | `pis-kit/config/pi-srt.json` |
| Fastest llama-server flags for your Mac | `node pis-kit/tune/tune.mjs` |
| Benchmark guards against a bare agent | `pis-kit/bench/` |

Run `./install.sh` again after an edit. [pis-kit/README.md](pis-kit/README.md) has the full
reference: what is and isn't protected, troubleshooting, and how each piece works.

## The experiment

[experiment/](experiment/) has one task done three ways: Claude Code alone, Claude Code
delegating to pis, and pis alone. The task turns a single-player neon Flappy Bird into a
multiplayer game for a room. All three passed the same 34-check acceptance test, and pis alone
did it without any help from Claude. [The results](experiment/runs/RESULTS.md) have the
numbers, and each run's game can be played:

```bash
node experiment/runs/3-pis/game/server.mjs
```

The slides from the show and tell are in [slides/index.html](slides/index.html), with a
presenter guide in Norwegian in [slides/GUIDE.md](slides/GUIDE.md).
