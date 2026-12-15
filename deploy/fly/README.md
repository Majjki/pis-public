# Host Neon Flap on Fly.io

This puts the game pis made (`experiment/runs/3-pis/game/`) on a public address, so people can
join from their phones over any network. It avoids two things that stop a game hosted on a
laptop: a firewall that blocks incoming connections to Node, and guest Wi-Fi that blocks devices
from reaching each other.

The game code is unchanged. `start.mjs` starts it and sends a keep-alive line on each open
event stream every 15 seconds, so a proxy doesn't close a quiet lobby connection. Without it,
a dropped connection quietly removes that player from the lobby.

## Deploy

Run these from the repo root. Pick an app name that is free on Fly, put it in `fly.toml` (the
`app` line), and use it below.

```bash
fly auth login
fly apps create neon-flap-<your initials>
fly deploy --config deploy/fly/fly.toml --dockerfile deploy/fly/Dockerfile --ha=false
fly scale count 1 --config deploy/fly/fly.toml
```

`--ha=false` and `scale count 1` keep it to exactly one machine. The game holds the lobby in
memory, so a second machine would split the players into two lobbies.

The game is then at `https://neon-flap-<your initials>.fly.dev`. Open the slides with
`slides/index.html?play=https://neon-flap-<your initials>.fly.dev` to put it and a QR code on the
play slide.

## Before the talk

Play a round with two or three phones on mobile data. That tests the whole path: Fly's proxy,
the event streams and tapping.

## After the talk

The machine runs all the time while it is deployed. Stop it, or delete the app:

```bash
fly scale count 0 --config deploy/fly/fly.toml     # stop, keep the app
fly apps destroy neon-flap-<your initials>         # remove it
```

## Test the image locally

```bash
docker build -f deploy/fly/Dockerfile -t neon-flap .
docker run --rm -p 3000:8080 neon-flap
```

Then open http://localhost:3000.
