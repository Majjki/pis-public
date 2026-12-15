// Neon Flap: multiplayer lobby and round server. See SPEC.md.
import http from 'node:http';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export function createServer() {
	// players: [{ id, name, left }] in join order; `left` marks someone whose stream closed
	// mid-round and who is removed when the round ends. streams: id -> current EventSource response.
	const players = [];
	const streams = new Map();
	let round = null; // active round { ids, players: Map<id, {id,name,y,score,alive,time}>, timer, flyAt }, or null in the lobby

	const send = (res, name, data) => {
		if (!res || res.writableEnded) return;
		res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
	};

	const lobbyData = () => ({
		players: players.map((p) => ({ id: p.id, name: p.name })),
		hostId: players[0]?.id ?? null,
	});

	const broadcastLobby = () => {
		const data = lobbyData();
		for (const p of players) send(streams.get(p.id), 'lobby', data);
	};

	const stateData = () => ({
		players: round.ids.map((id) => {
			const s = round.players.get(id);
			return { id, name: s.name, y: s.y, score: s.score, alive: s.alive };
		}),
	});

	const broadcast = (name, data) => {
		for (const p of players) send(streams.get(p.id), name, data);
	};

	const endRound = () => {
		clearInterval(round.timer);
		const ranking = [...round.players.values()]
			.map((s) => ({ id: s.id, name: s.name, score: s.score, time: s.time }))
			.sort((a, b) => b.score - a.score || b.time - a.time)
			.map((s, i) => ({ place: i + 1, ...s }));
		broadcast('results', { ranking });
		// Back to the lobby, without the players who left during the round.
		for (let i = players.length - 1; i >= 0; i--) if (players[i].left) players.splice(i, 1);
		round = null;
		broadcastLobby();
	};

	// The single place a round player dies, whether by /dead or by leaving.
	const kill = (s, score, time) => {
		if (!s.alive) return;
		s.alive = false;
		s.score = score;
		s.time = time;
		if ([...round.players.values()].every((x) => !x.alive)) endRound();
	};

	const readBody = (req) => new Promise((resolve, reject) => {
		let text = '';
		req.setEncoding('utf8');
		req.on('data', (d) => (text += d));
		req.on('end', () => resolve(text));
		req.on('error', reject);
	});

	const json = (res, status, data) => {
		const body = JSON.stringify(data);
		res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
		res.end(body);
	};

	const server = http.createServer(async (req, res) => {
		const url = new URL(req.url, 'http://localhost');
		const route = `${req.method} ${url.pathname}`;

		if (route === 'GET /') {
			const html = fs.readFileSync(new URL('./index.html', import.meta.url));
			res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': html.length });
			res.end(html);
			return;
		}

		if (route === 'POST /join') {
			let body;
			try { body = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: 'bad request' }); }
			if (round) return json(res, 409, { error: 'round in progress' });
			const name = typeof body?.name === 'string' ? body.name.trim() : '';
			if (!name || name.length > 16) return json(res, 400, { error: 'name must be 1 to 16 characters' });
			const id = randomUUID();
			players.push({ id, name, left: false });
			json(res, 200, { id });
			broadcastLobby();
			return;
		}

		if (route === 'GET /events') {
			const id = url.searchParams.get('id');
			const player = players.find((p) => p.id === id);
			if (!player) return json(res, 404, { error: 'unknown id' });
			streams.set(id, res); // replace any previous stream; its close must not count as a leave
			res.writeHead(200, {
				'content-type': 'text/event-stream',
				'cache-control': 'no-cache',
				'connection': 'keep-alive',
			});
			send(res, 'lobby', lobbyData());
			res.on('close', () => {
				if (streams.get(id) !== res) return; // a newer stream replaced this one
				streams.delete(id);
				const s = round?.players.get(id);
				if (s) {
					// Dead with their last reported score; time is what they had flown so far.
					player.left = true;
					kill(s, s.score, s.alive ? Math.max(0, (Date.now() - round.flyAt) / 1000) : s.time);
				} else {
					const i = players.indexOf(player);
					if (i >= 0) players.splice(i, 1);
					broadcastLobby();
				}
			});
			return;
		}

		if (route === 'POST /start') {
			let body;
			try { body = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: 'bad request' }); }
			if (round) return json(res, 409, { error: 'round in progress' });
			if (!players.length || players[0].id !== body?.id) return json(res, 403, { error: 'not the host' });
			const rp = new Map();
			for (const p of players) rp.set(p.id, { id: p.id, name: p.name, y: 0, score: 0, alive: true, time: 0 });
			const startsIn = 3000;
			round = {
				ids: players.map((p) => p.id),
				players: rp,
				flyAt: Date.now() + startsIn,
				timer: setInterval(() => broadcast('state', stateData()), 50),
			};
			round.timer.unref();
			broadcast('start', { seed: Math.floor(Math.random() * 0x100000000), startsIn });
			json(res, 200, {});
			return;
		}

		if (route === 'POST /update') {
			let body;
			try { body = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: 'bad request' }); }
			const s = round?.players.get(body?.id);
			if (!players.some((p) => p.id === body?.id)) return json(res, 404, { error: 'unknown id' });
			if (!s || !s.alive) return res.writeHead(204).end();
			s.y = body.y;
			s.score = body.score;
			return res.writeHead(204).end();
		}

		if (route === 'POST /dead') {
			let body;
			try { body = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: 'bad request' }); }
			if (!players.some((p) => p.id === body?.id)) return json(res, 404, { error: 'unknown id' });
			const s = round?.players.get(body.id);
			if (s) kill(s, Number(body.score) || 0, Number(body.time) || 0);
			return res.writeHead(204).end();
		}

		json(res, 404, { error: 'not found' });
	});

	return server;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	const server = createServer();
	server.listen(Number(process.env.PORT) || 3000, '0.0.0.0', () => {
		const { port } = server.address();
		console.log(`Neon Flap server on http://0.0.0.0:${port}`);
	});
}