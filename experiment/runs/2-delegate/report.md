Neon Flap now has a multiplayer server and an online client. `node check.mjs` passes all 34 checks. I haven't run the browser test (three tabs on `localhost:3000`) because I wasn't allowed to start a listening server here, so the client side is only checked for syntax. Nothing is committed yet.

## How the work was split

The server went to the local model through /pis. `check.mjs` checks it exactly and cheaply, so it was a good fit. I wrote the client (`index.html`) myself while it ran: it depends on game-feel choices and has no automated test, so reviewing someone else's version would have cost as much as writing it.

## What the local model got wrong

It finished with 33 of 34 checks passing. The failing one was "the leaver is removed from the lobby after the round." It blamed a race between Dee leaving and the other players' `/dead` requests, and added a workaround that kept the finished round around to accept "late" deaths.

That explanation didn't fit the test: when Dee leaves, Bo and Cy are still alive, so the round can't end yet. The real bug was one line in `endRound`. It removed players who were **not** in the round, but a player who leaves mid-round **is** in the round, so they were never removed.

**Heuristic:** when a fix sounds like "timing" but the order of events is fixed, check the explanation against the test before trusting it. Here, stepping through the test's own sequence ruled the race out.

**The fix I made (`server.mjs`):**
- **Root cause:** the code had no record of who had left. It tried to work that out from round membership, which can't tell a leaver from someone still playing.
- **What changed:** a player who leaves mid-round gets `left: true`, and `endRound` removes exactly those players. I deleted the late-death workaround.
- **One place for deaths:** `/dead` and a closed stream now both go through a single `kill()`, so every way of dying ends the round the same way.
- **Time for leavers:** the spec says a leaver keeps their last time, but players only report time when they die. So a leaver's time is now how long they'd flown since the countdown ended.
- **Smaller cleanups:** I merged the two broadcast helpers and dropped an unused field.

I recorded the delegation as `fixed`. That's generous: I rewrote about a quarter of the file, though I kept its routing and SSE handling.

## The client (`index.html`)

- **Lobby panels:** join, lobby and results are plain HTML laid over the canvas. Names are set with `textContent`, so a name can't inject HTML. `?name=Ada` joins straight away, and if a round is already running it retries every 2 seconds.
- **Same course for everyone:** pipe gaps come from mulberry32 seeded with the round's `seed`, one call per pipe.
  - Gap size and speed depend on score, but everyone who's still alive has the same score at each pipe, so the courses stay identical.
  - After you die, the pipes follow the leader's score so they stay in step with the birds you're watching.
- **Spectating:** after death the screen dims only lightly so you can still see the others. They're drawn as faint (35% opacity) magenta birds with small names, and dead ones aren't drawn.
- **Results:** a podium with second on the left, first in the middle and third on the right, and places 4 and down listed below. Your entry is highlighted. It goes back to the lobby after 12 seconds or when you click LOBBY.
- **Removed:** the single-player "R to restart" and "tap to retry", since the host now starts every round.

To finish the "done when" step, run `node server.mjs` and open `?name=A`, `?name=B` and `?name=C` in three tabs.