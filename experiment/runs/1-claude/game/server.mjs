// Neon Flap multiplayer server: serves index.html and runs the lobby and rounds.
// All state lives in memory. Run with `node server.mjs` (PORT defaults to 3000).
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const START_DELAY_MS = 3000;
const STATE_INTERVAL_MS = 50;
const MAX_BODY_BYTES = 10_000;

class HttpError extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

export function createServer() {
	const indexHtml = readFileSync(new URL('./index.html', import.meta.url));

	// id -> { id, name, stream, y, score, time, alive, left }. A Map keeps join order, so the
	// first entry is always the host.
	const players = new Map();
	// null in the lobby; { ids, goAt, timer } during a round.
	let round = null;

	const hostId = () => players.keys().next().value ?? null;

	function send(player, event, data) {
		if (player.stream && !player.stream.writableEnded) {
			player.stream.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
		}
	}
	const broadcast = (event, data) => { for (const p of players.values()) send(p, event, data); };

	const lobbyData = () => ({
		players: [...players.values()].map(({ id, name }) => ({ id, name })),
		hostId: hostId(),
	});
	const roundPlayers = () => [...round.ids].map((id) => players.get(id));
	const secondsSinceGo = () => Math.max(0, (Date.now() - round.goAt) / 1000);

	function startRound() {
		round = {
			ids: new Set(players.keys()),
			goAt: Date.now() + START_DELAY_MS,
			timer: setInterval(() => {
				broadcast('state', {
					players: roundPlayers().map(({ id, name, y, score, alive }) => ({ id, name, y, score, alive })),
				});
			}, STATE_INTERVAL_MS),
		};
		for (const p of roundPlayers()) Object.assign(p, { y: null, score: 0, time: 0, alive: true });
		broadcast('start', { seed: Math.floor(Math.random() * 2 ** 31), startsIn: START_DELAY_MS });
	}

	// Called after every death or leave; ends the round once nobody in it is alive.
	function maybeEndRound() {
		if (!round || roundPlayers().some((p) => p.alive)) return;
		clearInterval(round.timer);
		const ranking = roundPlayers()
			.sort((a, b) => b.score - a.score || b.time - a.time)
			.map(({ id, name, score, time }, i) => ({ place: i + 1, id, name, score, time }));
		round = null;
		broadcast('results', { ranking });
		for (const p of [...players.values()]) if (p.left) players.delete(p.id);
		broadcast('lobby', lobbyData());
	}

	function kill(player, score, time) {
		if (!round?.ids.has(player.id) || !player.alive) return;
		player.alive = false;
		player.score = score;
		player.time = time;
		maybeEndRound();
	}

	function leave(player) {
		player.stream = null;
		if (round?.ids.has(player.id)) {
			// Keep them until the round ends so they are still ranked.
			player.left = true;
			kill(player, player.score, secondsSinceGo());
		} else {
			players.delete(player.id);
			broadcast('lobby', lobbyData());
		}
	}

	// ---------- request helpers ----------
	async function readJson(req) {
		let size = 0;
		const chunks = [];
		for await (const chunk of req) {
			size += chunk.length;
			if (size > MAX_BODY_BYTES) throw new HttpError(413, 'body too large');
			chunks.push(chunk);
		}
		try {
			const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
			if (body && typeof body === 'object') return body;
		} catch {}
		throw new HttpError(400, 'body must be a JSON object');
	}

	function playerFrom(id) {
		const player = typeof id === 'string' ? players.get(id) : undefined;
		if (!player) throw new HttpError(404, 'unknown player');
		return player;
	}

	const finite = (v, name) => {
		if (typeof v !== 'number' || !Number.isFinite(v)) throw new HttpError(400, `${name} must be a number`);
		return v;
	};

	function json(res, status, data) {
		res.writeHead(status, { 'content-type': 'application/json' });
		res.end(JSON.stringify(data));
	}

	// ---------- routes ----------
	const routes = {
		'GET /'(req, res) {
			res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
			res.end(indexHtml);
		},

		async 'POST /join'(req, res) {
			const { name } = await readJson(req);
			const trimmed = typeof name === 'string' ? name.trim() : '';
			if (trimmed.length < 1 || trimmed.length > 16) throw new HttpError(400, 'name must be 1 to 16 characters');
			if (round) throw new HttpError(409, 'a round is in progress');
			const id = randomUUID();
			players.set(id, { id, name: trimmed, stream: null, y: null, score: 0, time: 0, alive: false, left: false });
			broadcast('lobby', lobbyData());
			json(res, 200, { id });
		},

		'GET /events'(req, res, url) {
			const player = playerFrom(url.searchParams.get('id'));
			if (player.stream) player.stream.end(); // a reconnect replaces the old stream
			res.writeHead(200, {
				'content-type': 'text/event-stream',
				'cache-control': 'no-cache',
				connection: 'keep-alive',
			});
			player.stream = res;
			res.on('close', () => { if (player.stream === res) leave(player); });
			send(player, 'lobby', lobbyData());
		},

		async 'POST /start'(req, res) {
			const player = playerFrom((await readJson(req)).id);
			if (player.id !== hostId()) throw new HttpError(403, 'only the host can start');
			if (round) throw new HttpError(409, 'a round is in progress');
			startRound();
			json(res, 200, {});
		},

		async 'POST /update'(req, res) {
			const body = await readJson(req);
			const player = playerFrom(body.id);
			if (round?.ids.has(player.id) && player.alive) {
				player.y = finite(body.y, 'y');
				player.score = finite(body.score, 'score');
			}
			res.writeHead(204).end();
		},

		async 'POST /dead'(req, res) {
			const body = await readJson(req);
			const player = playerFrom(body.id);
			kill(player, finite(body.score, 'score'), finite(body.time, 'time'));
			res.writeHead(204).end();
		},
	};
	const knownPaths = new Set(Object.keys(routes).map((k) => k.split(' ')[1]));

	return http.createServer(async (req, res) => {
		const url = new URL(req.url, 'http://localhost');
		const handler = routes[`${req.method} ${url.pathname}`];
		try {
			if (!handler) {
				throw knownPaths.has(url.pathname) ? new HttpError(405, 'method not allowed') : new HttpError(404, 'not found');
			}
			await handler(req, res, url);
		} catch (err) {
			const status = err instanceof HttpError ? err.status : 500;
			if (status === 500) console.error(err);
			if (!res.headersSent) json(res, status, { error: err.message });
			else res.end();
		}
	});
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	const port = Number(process.env.PORT) || 3000;
	createServer().listen(port, '0.0.0.0', () => {
		console.log(`Neon Flap listening on http://0.0.0.0:${port} (open http://localhost:${port}/?name=You)`);
	});
}
