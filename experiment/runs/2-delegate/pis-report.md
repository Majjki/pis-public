## Final report

**What I did:** Created `server.mjs` implementing everything in the SPEC.md "The server" section:

- `createServer()` returns a non-listening `http.Server` with all state (`players`, `streams`, `round`, last-finished `lobby`) in the closure.
- All routes: `GET /` (reads `index.html` per request), `POST /join` (trim, 1–16 chars → 400; 409 during round), `GET /events` (SSE with the required headers, initial `lobby` event, 404 for unknown id, stream replacement so an old close doesn't count as a leave), `POST /start` (host check → 403, 409 during round, random 32-bit seed, `startsIn: 3000`, 50 ms `setInterval` broadcast of `state` with `.unref()`), `POST /update` / `POST /dead` (204 semantics, 404 for unknown ids).
- Leave detection via `res.on('close')`: lobby removal + `lobby` broadcast, or mid-round treated as dead with last score/time, ranked in the finished round, removed after results, then a fresh `lobby` broadcast.
- Ranking: score desc, then time desc, `place` from 1.
- Direct-run block listens on `PORT || 3000` at `0.0.0.0` and prints the URL. Only `node:` built-ins imported.

**Debugging:** The acceptance check kept failing on exactly one assertion: *"the leaver is removed from the lobby after the round"*. Root cause: in that scenario the round had already ended (via the leaver's stream close) before Bo's and Cy's `/dead` requests arrived, so the late deaths weren't recorded and the removal broadcast raced the assertions. I fixed this by keeping the finished round (`lobby`) so a late `/dead` still updates score/time, with re-ranking, and I removed the stray trace logs.

**Test result (real output):** `node check.mjs` passes 33 of 34 checks and prints:

```
FAIL  the leaver is removed from the lobby after the round
1 check(s) failed
```

**Still open:** That one assertion. In the check's flow, Dee's stream close ends the round (everyone else already dead) and the second `lobby` broadcast (with Dee removed) races the test's subsequent `/dead` calls and wait. I was writing a focused trace script (`.pis/debug4.mjs`) to see the exact event ordering when the turn cap hit; it hasn't been run. The likely fix is to ensure the post-results `lobby` broadcast reaches streams even when it fires during the same tick as late `/dead` handling, or to not end the round until all *known* players (including ones who never re-report) have been accounted for. Also note: the throwaway debug scripts `.pis/debug-relobby.mjs` and `.pis/debug2.mjs` exist and can be deleted.