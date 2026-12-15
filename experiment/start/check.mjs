// Acceptance check for SPEC.md. Run: node check.mjs
// It imports createServer() from server.mjs and talks HTTP to it over in-memory streams, so it
// opens no port and also works inside a sandbox. Don't change this file.
import http from 'node:http';
import { duplexPair } from 'node:stream';
import { readFileSync } from 'node:fs';

let failed = 0;
const pass = (msg) => console.log(`ok    ${msg}`);
const fail = (msg) => { failed++; console.log(`FAIL  ${msg}`); };
const expect = (cond, msg, detail = '') => (cond ? pass(msg) : fail(detail ? `${msg} (${detail})` : msg));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

setTimeout(() => { console.log('FAIL  check timed out after 20 s'); process.exit(1); }, 20000).unref();

function connect(server) {
	const [client, side] = duplexPair();
	server.emit('connection', side);
	return client;
}

function request(server, method, path, body) {
	return new Promise((resolve, reject) => {
		const data = body === undefined ? undefined : JSON.stringify(body);
		const req = http.request({
			method, path, createConnection: () => connect(server),
			headers: data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {},
		}, (res) => {
			let text = '';
			res.setEncoding('utf8');
			res.on('data', (d) => (text += d));
			res.on('end', () => {
				let json;
				try { json = text ? JSON.parse(text) : undefined; } catch {}
				resolve({ status: res.statusCode, type: res.headers['content-type'] ?? '', text, json });
			});
		});
		req.on('error', reject);
		req.end(data);
	});
}

// An open /events stream that collects events and can wait for one.
function events(server, id) {
	return new Promise((resolve, reject) => {
		const socket = connect(server);
		const got = [];
		const waiters = [];
		const req = http.request({ method: 'GET', path: `/events?id=${encodeURIComponent(id)}`, createConnection: () => socket }, (res) => {
			let buf = '';
			res.setEncoding('utf8');
			res.on('data', (d) => {
				buf += d.replace(/\r\n/g, '\n');
				let i;
				while ((i = buf.indexOf('\n\n')) >= 0) {
					const block = buf.slice(0, i);
					buf = buf.slice(i + 2);
					let name = 'message', data = '';
					for (const line of block.split('\n')) {
						if (line.startsWith('event:')) name = line.slice(6).trim();
						else if (line.startsWith('data:')) data += line.slice(5).trim();
					}
					if (!data) continue;
					let parsed;
					try { parsed = JSON.parse(data); } catch { continue; }
					const ev = { name, data: parsed };
					got.push(ev);
					for (const w of [...waiters]) if (w.test(ev)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(ev.data); }
				}
			});
			resolve({
				status: res.statusCode,
				type: res.headers['content-type'] ?? '',
				got,
				// Resolves with the first event named `name` that passes `test`, among those received from
				// index `since` on or arriving later, or with null after `ms`.
				wait(name, test = () => true, ms = 3000, since = 0) {
					const ok = (ev) => ev.name === name && test(ev.data);
					const seen = got.slice(since).find(ok);
					if (seen) return Promise.resolve(seen.data);
					return new Promise((res2) => {
						const w = { test: ok, resolve: res2 };
						waiters.push(w);
						setTimeout(() => { const k = waiters.indexOf(w); if (k >= 0) { waiters.splice(k, 1); res2(null); } }, ms);
					});
				},
				// end() reaches the server as a closed connection; destroy() on an in-memory pair does not.
				close() { socket.end(); },
			});
		});
		req.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); });
		req.end();
	});
}

// ---------------------------------------------------------------------------------------------

let source;
try { source = readFileSync(new URL('./server.mjs', import.meta.url), 'utf8'); }
catch { console.log('FAIL  server.mjs is missing'); process.exit(1); }
const imports = [...source.matchAll(/(?:import\s[^'"]*?from\s*|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)].map((m) => m[1]);
const foreign = imports.filter((m) => !m.startsWith('node:') && !m.startsWith('./') && !m.startsWith('../'));
expect(foreign.length === 0, 'server.mjs only imports node: built-ins and local files', foreign.join(', '));

const { createServer } = await import('./server.mjs');
expect(typeof createServer === 'function', 'server.mjs exports createServer()');
const server = createServer();
expect(server instanceof http.Server, 'createServer() returns an http.Server');
expect(!server.listening, 'the server is not listening after createServer()');

const page = await request(server, 'GET', '/');
expect(page.status === 200 && page.type.includes('text/html') && page.text.includes('<canvas'), 'GET / serves index.html', `status ${page.status}, type ${page.type}`);

expect((await request(server, 'POST', '/join', { name: '   ' })).status === 400, 'a blank name is refused with 400');
expect((await request(server, 'POST', '/join', { name: 'x'.repeat(17) })).status === 400, 'a 17-character name is refused with 400');

const ada = (await request(server, 'POST', '/join', { name: ' Ada ' })).json;
const bo = (await request(server, 'POST', '/join', { name: 'Bo' })).json;
const cy = (await request(server, 'POST', '/join', { name: 'Cy' })).json;
expect(ada?.id && bo?.id && cy?.id && new Set([ada.id, bo.id, cy.id]).size === 3, 'three players join and get different ids');

expect((await request(server, 'GET', '/events?id=nobody')).status === 404, 'events for an unknown id give 404');

const ea = await events(server, ada.id);
const eb = await events(server, bo.id);
const ec = await events(server, cy.id);
expect(ea.status === 200 && ea.type.includes('text/event-stream'), 'GET /events is an event stream', `status ${ea.status}, type ${ea.type}`);

const lobby = await ec.wait('lobby', (d) => d.players?.length === 3);
expect(lobby && lobby.players.map((p) => p.name).join(',') === 'Ada,Bo,Cy', 'the lobby lists the players in join order, names trimmed', JSON.stringify(lobby?.players));
expect(lobby?.hostId === ada.id, 'the first player to join is the host');

expect((await request(server, 'POST', '/start', { id: bo.id })).status === 403, 'a player who is not the host cannot start (403)');
expect((await request(server, 'POST', '/start', { id: ada.id })).status === 200, 'the host starts the round (200)');

const starts = await Promise.all([ea, eb, ec].map((e) => e.wait('start')));
expect(starts.every((s) => s && Number.isInteger(s.seed)), 'everyone gets a start event with an integer seed');
expect(starts.every((s) => s && s.seed === starts[0].seed && s.startsIn === 3000), 'everyone gets the same seed and startsIn 3000', JSON.stringify(starts));

expect((await request(server, 'POST', '/join', { name: 'Late' })).status === 409, 'joining during a round gives 409');
expect((await request(server, 'POST', '/start', { id: ada.id })).status === 409, 'starting during a round gives 409');
expect((await request(server, 'POST', '/update', { id: 'nobody', y: 1, score: 0 })).status === 404, 'an update for an unknown id gives 404');

const upd = await Promise.all([[ada, 111], [bo, 222], [cy, 333]].map(([p, y]) => request(server, 'POST', '/update', { id: p.id, y, score: 1 })));
expect(upd.every((r) => r.status === 204), 'updates are answered with 204');
const state = await eb.wait('state', (d) => d.players?.length === 3 && d.players.every((p) => p.y > 100));
expect(state && state.players.find((p) => p.id === cy.id)?.y === 333 && state.players.every((p) => p.alive === true && p.name), 'state events carry every player with name, y and alive', JSON.stringify(state));

const t0 = Date.now();
await sleep(260);
const n = ea.got.filter((e) => e.name === 'state' && e.data.players?.length === 3).length;
expect(n >= 3, 'state events arrive about every 50 ms during a round', `${n} in ${Date.now() - t0} ms`);

expect((await request(server, 'POST', '/dead', { id: ada.id, score: 5, time: 12 })).status === 204, 'a death is answered with 204');
const after = await ec.wait('state', (d) => d.players?.find((p) => p.id === ada.id)?.alive === false);
expect(after !== null, 'a dead player shows as alive: false in state events');
expect(!ea.got.some((e) => e.name === 'results'), 'no results while players are still alive');

await request(server, 'POST', '/dead', { id: bo.id, score: 9, time: 20 });
await request(server, 'POST', '/dead', { id: cy.id, score: 5, time: 14 });
const results = await Promise.all([ea, eb, ec].map((e) => e.wait('results')));
const r = results[0]?.ranking ?? [];
expect(results.every((x) => x !== null), 'everyone gets results when the last player dies');
expect(r.map((x) => `${x.place}:${x.name}`).join(' ') === '1:Bo 2:Cy 3:Ada', 'the ranking is by score, then by time survived', JSON.stringify(r));
expect(r[0]?.score === 9 && r[0]?.time === 20 && r[0]?.id === bo.id, 'ranking entries carry id, name, score and time');

expect((await request(server, 'POST', '/start', { id: ada.id })).status === 200, 'after results the game is back in the lobby and the host can start again');
for (const p of [ada, bo, cy]) await request(server, 'POST', '/dead', { id: p.id, score: 0, time: 1 });
await ea.wait('results', () => true);
await sleep(50);

ea.close();
const handover = await eb.wait('lobby', (d) => d.players?.length === 2);
expect(handover && handover.hostId === bo.id && !handover.players.some((p) => p.id === ada.id), 'when the host leaves the lobby, they are removed and the next player becomes host', JSON.stringify(handover));

const dee = (await request(server, 'POST', '/join', { name: 'Dee' })).json;
const ed = await events(server, dee.id);
expect((await request(server, 'POST', '/start', { id: bo.id })).status === 200, 'the new host can start');
await ed.wait('start');
ed.close();
const gone = await eb.wait('state', (d) => d.players?.find((p) => p.id === dee.id)?.alive === false, 2000);
expect(gone !== null, 'a player who leaves during a round counts as dead');
const mark = eb.got.length;
await request(server, 'POST', '/dead', { id: bo.id, score: 3, time: 5 });
await request(server, 'POST', '/dead', { id: cy.id, score: 2, time: 4 });
const last = await eb.wait('results', (d) => d.ranking?.length === 3, 2000, mark);
expect(last && last.ranking.map((x) => x.name).join(',') === 'Bo,Cy,Dee', 'the leaver is still ranked in that round', JSON.stringify(last));
const relobby = await eb.wait('lobby', (d) => d.players?.length === 2 && !d.players.some((p) => p.id === dee.id), 2000, mark);
expect(relobby !== null, 'the leaver is removed from the lobby after the round');

for (const e of [eb, ec]) e.close();
server.closeAllConnections?.();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
