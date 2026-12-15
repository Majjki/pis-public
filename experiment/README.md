# Experiment: one task, three ways

The same task done three times: Claude Code alone, Claude Code delegating to pis, and pis
alone. The task is to turn a single-player neon Flappy Bird into a multiplayer game for a room:
a lobby, everyone flying the same course, the other birds shown faint, and a podium at the end.

| Folder | What it is |
|---|---|
| `start/` | What each run starts from: the single-player game (`index.html`), the task (`SPEC.md`) and the acceptance check (`check.mjs`) |
| `reference/` | A solution that passes the check, to prove the task can be done |
| `judge/play.mjs` | Plays one round in headless Chrome with six bots and takes screenshots |
| `runs/` | Results from the runs: transcripts, numbers and screenshots |
| `new-run.sh` | Copies `start/` into a new git repo for a run |

## The check works inside the sandbox

pis runs in a sandbox that can't open network ports, so a check that starts the server on a
port could never pass there. `check.mjs` instead imports `createServer()` and talks real HTTP
to it over in-memory streams (`stream.duplexPair()`), so it runs the same everywhere. It plays
through joining, the lobby, two rounds, the ranking and players leaving: 34 checks in all. It
fails on `start/` and passes on `reference/`. Planting a mistake in the reference (ranking
without the time tiebreak, letting anyone start, a non-integer seed, allowing joins mid-round)
makes it fail each time.

## Run it yourself

```bash
./new-run.sh ~/demo/neon-claude
cd ~/demo/neon-claude
claude "Read SPEC.md and implement it. Run node check.mjs until it passes."
```

For the delegating run, add: "Use the /pis skill to delegate the parts that suit the local
model, and do the rest yourself." For pis alone, run `pis` in the folder with the first prompt.

To play: `node server.mjs` in the run folder, then open the address it prints on each device.
