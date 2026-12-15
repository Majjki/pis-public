# Results, 15 December 2026

One run of each setup. Every run started from a fresh copy of `start/` with the same prompt:
"Read SPEC.md and implement it. Run node check.mjs until it passes." The delegating run also got:
"Use the /pis skill to delegate the parts that suit the local model, and do the rest yourself."

Claude Code ran Claude Opus 5.5. The local model was Qwen4 35B-A3B (UD-Q4_K_M) in llama.cpp with
MTP, on an M3 Max with 64 GB.

| | 1: Claude alone | 2: Claude + /pis | 3: pis alone |
|---|---|---|---|
| Wall-clock time | 6:00 | 5:27 | 11:54 |
| Claude cost at list price, as Claude Code reports it | $1.45 | $1.26 | $0 |
| Claude output tokens | 30.8k | 24.5k | 0 |
| Claude cache reads | 1.47M | 1.26M | 0 |
| Local model output tokens | 0 | 12.9k | 38.7k |
| `node check.mjs` (34 checks) | pass | pass | pass |
| Browser round, 7 players | works | works, list under the podium cut off | works |
| Browser round, 16 players on a phone screen | works, place 16 cut off | results screen broken | works, list overlaps the footer |

## What happened in each run

**1: Claude alone** wrote `server.mjs` and changed `index.html`, drawing the lobby and the podium
on the canvas. It passed the check without help. It caps the lobby list with "+4 MORE" when the
room is full.

**2: Claude + /pis.** Claude gave the server to pis, because the check covers it exactly, and
wrote the client itself while pis worked. pis's server passed 33 of 34 checks. pis blamed the
failing one on a timing race. Claude checked that claim against the test's order of events,
found the real cause (a player who left mid-round was never removed), fixed it, and rewrote
about a quarter of the server. The client Claude wrote breaks when the results list is long.
See `2-delegate/report.md` and `2-delegate/pis-report.md`.

**3: pis alone** did everything in one go, in 14 turns and 12 minutes. It passed all 34 checks on its own and kept the neon look. It also wrote a small script
in `.pis/` to syntax-check the client.

## How to read this

- It's one run each, so the numbers show one outcome, not an average.
- Delegating saved Claude about 13% this time. pis got the well-defined server, and Claude still
  spent tokens on the brief, the review and the fix.
- pis alone was free and worked, but took twice as long. It succeeded because the spec was exact
  and the check ran inside the sandbox. Writing those two took a big model far longer than any of
  the runs, and that time isn't in the table.
- All three pass the same automated check but look different with a full room. The check only
  tests the server, so nobody's layout was tested until a browser played with 16 players.

## Play them

```bash
node experiment/runs/3-pis/game/server.mjs     # or 1-claude, 2-delegate
```

Each game folder has the run's `server.mjs` and `index.html`. Screenshots from the browser
judge are in `shots/` (7 players) and `shots-16-phone/` (16 players, phone-sized screen).
