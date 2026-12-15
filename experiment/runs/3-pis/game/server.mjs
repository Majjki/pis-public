// Neon Flap multiplayer server. Run: node server.mjs  (PORT, default 3000)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const INDEX = path.join(HERE, 'index.html');
const STATE_MS = 50;

export function createServer() {
  // players: Map<id, {id, name, res|null, seq}> in join order. First key is host.
  const players = new Map();
  let round = null; // { members: Map<id, {id,name,y,score,time,alive}>, timer }
  let seq = 0;

  const send = (p, name, data) => {
    if (p.res && !p.res.writableEnded) p.res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const broadcast = (name, data) => { for (const p of players.values()) send(p, name, data); };
  const lobbyData = () => ({
    players: [...players.values()].map((p) => ({ id: p.id, name: p.name })),
    hostId: players.size ? players.keys().next().value : null,
  });
  const broadcastLobby = () => broadcast('lobby', lobbyData());

  const sendState = () => {
    if (!round) return;
    broadcast('state', {
      players: [...round.members.values()].map((m) => ({
        id: m.id, name: m.name, y: m.y, score: m.score, alive: m.alive,
      })),
    });
  };

  function endRound() {
    const r = round;
    round = null;
    clearInterval(r.timer);
    r.timer = null;
    const ranking = [...r.members.values()]
      .sort((a, b) => b.score - a.score || b.time - a.time)
      .map((m, i) => ({ place: i + 1, id: m.id, name: m.name, score: m.score, time: m.time }));
    broadcast('results', { ranking });
    for (const [id, m] of r.members) if (m.left) players.delete(id); // leavers are gone for good
    broadcastLobby();
  }

  // score/time null: keep the player's last reported values.
  function markDead(id, score = null, time = null) {
    if (!round) return;
    const m = round.members.get(id);
    if (!m || !m.alive) return;
    m.alive = false;
    if (score !== null) { m.score = score; m.time = time; }
    if (![...round.members.values()].some((x) => x.alive)) endRound();
  }

  const json = (res, code, data) => {
    const body = data === undefined ? '' : JSON.stringify(data);
    res.writeHead(code, {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(body),
    });
    res.end(body);
  };

  const readBody = (req) => new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { resolve(null); }
    });
    req.on('error', () => resolve(null));
  });

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const route = url.pathname;

    if (req.method === 'GET' && route === '/') {
      try {
        const html = await readFile(INDEX);
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-length': html.length,
          'cache-control': 'no-store',
        });
        res.end(html);
      } catch {
        res.writeHead(500);
        res.end('server error');
      }
      return;
    }

    if (req.method === 'POST' && route === '/join') {
      if (round) { json(res, 409, { error: 'a round is in progress' }); return; }
      const body = await readBody(req);
      const name = body && typeof body.name === 'string' ? body.name.trim() : '';
      if (!name || name.length > 16) { json(res, 400, { error: 'name must be 1-16 characters' }); return; }
      const id = `p${++seq}-${Date.now().toString(36)}`;
      players.set(id, { id, name, res: null });
      json(res, 200, { id });
      broadcastLobby();
      return;
    }

    if (req.method === 'GET' && route === '/events') {
      const p = players.get(url.searchParams.get('id') || '');
      if (!p) { json(res, 404, { error: 'unknown player' }); return; }
      if (p.res) p.res.end();
      p.res = res;
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        'connection': 'keep-alive',
      });
      send(p, 'lobby', lobbyData());
      const bye = () => {
        if (p.res !== res) return;
        p.res = null;
        const m = round && round.members.get(p.id);
        if (m) {
          m.left = true;            // leave during round: counts as dead with last reported score/time
          markDead(p.id);           // removed from the lobby when the round ends
        } else {
          players.delete(p.id);     // leave in lobby: gone now
          broadcastLobby();
        }
      };
      req.on('close', bye);
      return;
    }

    if (req.method === 'POST' && route === '/start') {
      if (round) { json(res, 409, { error: 'a round is in progress' }); return; }
      const body = await readBody(req);
      const hostId = players.size ? players.keys().next().value : null;
      if (!body || !body.id || body.id !== hostId) { json(res, 403, { error: 'only the host can start' }); return; }
      round = { members: new Map(), timer: null };
      for (const p of players.values()) {
        round.members.set(p.id, { id: p.id, name: p.name, y: 300, score: 0, time: 0, alive: true, left: false });
      }
      const seed = Math.floor(Math.random() * 0x7fffffff);
      broadcast('start', { seed, startsIn: 3000 });
      round.timer = setInterval(sendState, STATE_MS);
      json(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && route === '/update') {
      const body = await readBody(req);
      const p = body && players.get(body.id);
      if (!p) { json(res, 404, { error: 'unknown player' }); return; }
      const m = round && round.members.get(p.id);
      if (m && m.alive) { m.y = body.y; m.score = body.score; }
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'POST' && route === '/dead') {
      const body = await readBody(req);
      const p = body && players.get(body.id);
      if (!p) { json(res, 404, { error: 'unknown player' }); return; }
      markDead(p.id, body.score, body.time);
      res.writeHead(204);
      res.end();
      return;
    }

    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  }

  return http.createServer((req, res) => {
    handle(req, res).catch(() => {
      try { if (!res.headersSent) json(res, 500, { error: 'server error' }); else res.end(); } catch {}
    });
  });
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, '0.0.0.0', () => {
    console.log(`Neon Flap server listening on http://0.0.0.0:${port}`);
  });
}