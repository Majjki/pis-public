# Multiplayer for Neon Flap

`index.html` is a single-player Flappy Bird. Turn it into a game everyone in a room can play
together over the local network: they join a lobby from their own browser, the host starts a
round, everyone flies the same course and sees the other birds, and a podium shows who won.

Use Node.js 22 or newer and nothing else: no npm packages, no build step, no `package.json`.

## Files

- `server.mjs`: the server. It serves `index.html` and runs the lobby and the rounds.
- `index.html`: the game, changed to play online.
- `check.mjs`: the acceptance check. Don't change it. `node check.mjs` must pass.

## The server

`server.mjs` exports `createServer()`, which returns a Node `http.Server` that is not
listening yet. When the file is run directly (`node server.mjs`), it listens on `PORT`
(default `3000`) on `0.0.0.0` and prints the address. `check.mjs` imports `createServer()` and
talks to it without opening a port, so the check also works where ports are blocked.

The server keeps all state in memory. There is one game at a time, and it is either in the
lobby or in a round.

### Routes

Request and response bodies are JSON unless noted.

| Route | Body | Response |
|---|---|---|
| `GET /` | | `200`, `index.html` as `text/html` |
| `POST /join` | `{ "name": "Ada" }` | `200 { "id": "<string>" }`. The name is trimmed and must be 1 to 16 characters, otherwise `400`. During a round: `409`. |
| `GET /events?id=<id>` | | `200`, a `text/event-stream` that stays open. Unknown id: `404`. |
| `POST /start` | `{ "id": "<id>" }` | `200` when the id is the host's. Another player: `403`. During a round: `409`. |
| `POST /update` | `{ "id", "y", "score" }` | `204`. The player's latest position. Unknown id: `404`. |
| `POST /dead` | `{ "id", "score", "time" }` | `204`. `time` is seconds survived. Unknown id: `404`. |

The first player to join is the host. When the host leaves, the player who joined next becomes
host.

### Events

Each event on `/events` is sent as `event: <name>` and `data: <json>` lines followed by a blank
line.

| Event | Data | When |
|---|---|---|
| `lobby` | `{ "players": [{ "id", "name" }], "hostId" }` | Right after a stream opens, and to everyone whenever the lobby changes |
| `start` | `{ "seed": <integer>, "startsIn": 3000 }` | To everyone when the host starts. Same seed for all. |
| `state` | `{ "players": [{ "id", "name", "y", "score", "alive" }] }` | To everyone about every 50 ms during a round |
| `results` | `{ "ranking": [{ "place", "id", "name", "score", "time" }] }` | To everyone when the last player in the round has died |

The players in `lobby` are in the order they joined.

### Rounds

- A round includes every player in the lobby when it starts.
- When every player in the round has died, the server sends `results` and goes back to the
  lobby. Players stay joined, and the host can start again.
- The ranking is by score, highest first. Equal scores are ranked by `time`, longest first.
  `place` counts from 1.
- When a player's event stream closes, they leave. In the lobby they are removed and everyone
  gets a new `lobby` event. During a round they count as dead with their last reported score
  and time, and they're removed when the round ends.

## The game

- **Lobby.** Before playing, a player types a name and joins. `?name=Ada` in the URL fills in the
  name and joins straight away. The lobby lists everyone who has joined. The host sees a START
  button, and the others see "waiting for the host".
- **Same course for everyone.** On `start`, every client counts down 3, 2, 1 over `startsIn`
  milliseconds and then starts flying. Pipe gaps come from a seeded generator (for example
  mulberry32) fed with `seed`, one number per pipe, so all players get the same pipes. Other
  randomness (stars, particles, shake) can stay `Math.random`.
- **Your bird and the others.** Your own bird looks as it does today, with your name above it.
  The other birds are drawn at the same x, at the `y` from the latest `state` event, faint
  (about 35% opacity) and with their names in small text. Birds that have died aren't drawn.
- **During a round** the screen shows your score and how many players are still alive.
- **After you die** you keep watching the others until the round ends.
- **Results.** On `results`, show a podium for places 1 to 3 (first in the middle and highest,
  second on the left, third on the right) with name and score. Places 4 and down are listed
  below it. Your own entry is highlighted. Then go back to the lobby view.
- The game must still work with the keyboard (space) and by tapping on a phone.

Send `/update` about every 100 ms during a round, and `/dead` once when you die.

## Done when

- `node check.mjs` passes.
- `node server.mjs`, then three browser tabs on `http://localhost:3000/?name=A`, `?name=B` and
  `?name=C` can play a round together and see the podium.
