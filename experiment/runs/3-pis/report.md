Everything is clean — no leftover single-player references, all helpers defined. The final run of `node check.mjs` above already passed against these exact files.

## Summary

**`server.mjs`** (new) — exports `createServer()` returning an un-listening `http.Server`; running it directly listens on `PORT` (default 3000) at `0.0.0.0`:
- In-memory state: one game, lobby or round. First joiner is host; host handover to next joiner on leave.
- Routes: `GET /` (serves index.html), `POST /join` (trim, 1–16 chars else 400; 409 during round), `GET /events?id=` (SSE, 404 unknown), `POST /start` (403 non-host, 409 during round), `POST /update`/`POST /dead` (204, 404 unknown).
- Events: `lobby` (on stream open + every change), `start` (`{seed, startsIn: 3000}`), `state` every 50 ms, `results` when the last player dies. Ranking by score desc, then time desc.
- Stream close in lobby → remove + rebroadcast lobby; during a round → member stays ranked but `alive: false` with last reported score/time, removed from the lobby when the round ends.

**`index.html`** — rewritten client, original neon look kept:
- DOM lobby overlay: name input + JOIN, player list with HOST tag, START button for host / "waiting for the host…" otherwise; `?name=Ada` auto-joins; SSE via `EventSource`.
- On `start`: 3-2-1 countdown over `startsIn`, then play. Pipe gaps come from `mulberry32(seed)` — one number per pipe with fixed bounds, so every player flies the same course regardless of score; stars/particles/shake stay `Math.random`.
- Other birds drawn at the same x at their reported `y`, 35% opacity, small names, dead ones skipped; your bird keeps its look with your name above; HUD shows your score + alive count; after death you spectate until `results`.
- `/update` every 100 ms while alive, `/dead` once on death. Results overlay: podium (1st center/highest, 2nd left, 3rd right), places 4+ listed below, your entry highlighted, auto-return to lobby (or press space). Space/↑/W and tap all work.

**Verification:** `node check.mjs` → all 34 checks pass. Inline script syntax-checked via `.pis/check-client.mjs`. A live-port smoke test isn't possible here — the sandbox blocks listening (`EPERM` on port 3000), which is exactly why the spec has `check.mjs` use in-memory streams.