// Neon Flap multiplayer server. Run: node server.mjs  (PORT=3000 by default)
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';

const PAGE = new URL('./index.html', import.meta.url);
const TICK_MS = 50;
const STARTS_IN = 3000;

export function createServer() {
	/** id -> { id, name, stream, y, score, time, alive, inRound } in join order */
	const players = new Map();
	let hostId = null;
	let round = null; // { ids: Set } while a round runs
	let ticker = null;

	const send = (stream, event, data) => stream?.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
	const broadcast = (event, data) => { for (const p of players.values()) send(p.stream, event, data); };
	const lobbyData = () => ({ players: [...players.values()].map(({ id, name }) => ({ id, name })), hostId });
	const roundPlayers = () => [...players.values()].filter((p) => round?.ids.has(p.id));

	function pickHost() {
		if (!players.has(hostId)) hostId = players.keys().next().value ?? null;
	}

	function endRoundIfDone() {
		const inRound = roundPlayers();
		if (!round || inRound.some((p) => p.alive)) return;
		const ranking = inRound
			.sort((a, b) => b.score - a.score || b.time - a.time)
			.map((p, i) => ({ place: i + 1, id: p.id, name: p.name, score: p.score, time: p.time }));
		clearInterval(ticker);
		round = null;
		broadcast('results', { ranking });
		for (const p of [...players.values()]) if (p.left) players.delete(p.id);
		pickHost();
		broadcast('lobby', lobbyData());
	}

	function kill(p, score, time) {
		if (!p.alive) return;
		p.alive = false;
		if (Number.isFinite(score)) p.score = score;
		if (Number.isFinite(time)) p.time = time;
		endRoundIfDone();
	}

	function json(res, status, body) {
		res.writeHead(status, body === undefined ? {} : { 'content-type': 'application/json' });
		res.end(body === undefined ? undefined : JSON.stringify(body));
	}

	async function readBody(req) {
		let text = '';
		for await (const chunk of req) text += chunk;
		try { return JSON.parse(text || '{}'); } catch { return {}; }
	}

	const routes = {
		'GET /': (req, res) => {
			res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
			res.end(readFileSync(PAGE));
		},
		'POST /join': (req, res, body) => {
			const name = typeof body.name === 'string' ? body.name.trim() : '';
			if (name.length < 1 || name.length > 16) return json(res, 400, { error: 'name must be 1 to 16 characters' });
			if (round) return json(res, 409, { error: 'a round is running' });
			const id = randomUUID();
			players.set(id, { id, name, stream: null, y: 0, score: 0, time: 0, alive: false });
			pickHost();
			broadcast('lobby', lobbyData());
			json(res, 200, { id });
		},
		'GET /events': (req, res, body, url) => {
			const p = players.get(url.searchParams.get('id'));
			if (!p) return json(res, 404, { error: 'unknown id' });
			res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
			p.stream = res;
			send(res, 'lobby', lobbyData());
			req.on('close', () => {
				if (p.stream !== res) return; // replaced by a newer stream
				p.stream = null;
				if (round?.ids.has(p.id)) {
					p.left = true;
					kill(p);
				} else {
					players.delete(p.id);
					pickHost();
					broadcast('lobby', lobbyData());
				}
			});
		},
		'POST /start': (req, res, body) => {
			if (round) return json(res, 409, { error: 'a round is running' });
			if (body.id !== hostId) return json(res, 403, { error: 'only the host can start' });
			round = { ids: new Set(players.keys()) };
			for (const p of players.values()) Object.assign(p, { y: 0, score: 0, time: 0, alive: true });
			broadcast('start', { seed: Math.floor(Math.random() * 2 ** 31), startsIn: STARTS_IN });
			ticker = setInterval(() => {
				broadcast('state', { players: roundPlayers().map(({ id, name, y, score, alive }) => ({ id, name, y, score, alive })) });
			}, TICK_MS);
			json(res, 200, { ok: true });
		},
		'POST /update': (req, res, body) => {
			const p = players.get(body.id);
			if (!p) return json(res, 404, { error: 'unknown id' });
			if (Number.isFinite(body.y)) p.y = body.y;
			if (Number.isFinite(body.score)) p.score = body.score;
			json(res, 204);
		},
		'POST /dead': (req, res, body) => {
			const p = players.get(body.id);
			if (!p) return json(res, 404, { error: 'unknown id' });
			kill(p, body.score, body.time);
			json(res, 204);
		},
	};

	return http.createServer(async (req, res) => {
		const url = new URL(req.url, 'http://local');
		const route = routes[`${req.method} ${url.pathname}`];
		if (!route) return json(res, 404, { error: 'not found' });
		const body = req.method === 'POST' ? await readBody(req) : {};
		route(req, res, body, url);
	});
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const port = Number(process.env.PORT) || 3000;
	createServer().listen(port, '0.0.0.0', () => {
		const ips = Object.values(networkInterfaces()).flat().filter((a) => a?.family === 'IPv4' && !a.internal).map((a) => a.address);
		console.log(`Neon Flap is running. Open http://localhost:${port}`);
		for (const ip of ips) console.log(`  on the network: http://${ip}:${port}`);
	});
}
