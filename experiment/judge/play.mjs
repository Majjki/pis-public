// End-to-end: one real browser player (via Chrome DevTools Protocol) plus bot players over HTTP.
// usage: node experiment/judge/play.mjs <game dir> <screenshot dir>
// Options: JUDGE_TAP=1 (flap with touch instead of space), JUDGE_PLAYERS=16 (players in all, default 7), JUDGE_VIEWPORT=390x844 (default 600x900).
// Needs Google Chrome. Starts the game on port 3999, joins as "You" in headless Chrome, adds six bots,
// plays one round and saves six screenshots. Prints the lobby, the podium and any console errors.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const [gameDir, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const PORT = 3999, CDP = 9333, BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[${(performance.now() / 1000).toFixed(1)}s]`, ...a);

// If anything hangs (a Chrome call that never answers), stop after 60 s and clean up.
let chrome;
const watchdog = setTimeout(() => { console.log('FAIL  judge timed out after 60 s'); chrome?.kill(); server.kill(); process.exit(1); }, 60000);
// Kill Chrome and the game server on every exit, crashes included, so nothing is left holding the port.
process.on('exit', () => { chrome?.kill(); server?.kill(); });
const server = spawn('node', ['server.mjs'], { cwd: gameDir, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
server.stdout.on('data', (d) => process.stdout.write(`server: ${d}`));
await sleep(800);

const profile = mkdtempSync(join(tmpdir(), 'cdp-'));
chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
	'--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`, '--window-size=600,900', '--autoplay-policy=no-user-gesture-required', 'about:blank',
], { stdio: 'ignore' });
let target;
for (let i = 0; i < 40 && !target; i++) {
	await sleep(250);
	try { target = (await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json()).find((t) => t.type === 'page'); } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let seq = 0; const pending = new Map(); const consoleErrors = [];
ws.addEventListener('message', (m) => {
	const msg = JSON.parse(m.data);
	if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg.result); pending.delete(msg.id); }
	if (msg.method === 'Runtime.exceptionThrown') consoleErrors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
	if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
});
const cdp = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const shot = async (name) => { const { data } = await cdp('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(out, `${name}.png`), Buffer.from(data, 'base64')); log('screenshot', name); };
const evaluate = async (expr) => (await cdp('Runtime.evaluate', { expression: expr, returnByValue: true })).result?.value;

await cdp('Runtime.enable');
await cdp('Page.enable');
// JUDGE_VIEWPORT=390x844 looks at the game on a phone-sized screen.
const [vw, vh] = (process.env.JUDGE_VIEWPORT ?? '600x900').split('x').map(Number);
await cdp('Emulation.setDeviceMetricsOverride', { width: vw, height: vh, deviceScaleFactor: 1, mobile: vw < 500 });
// Bots join first, so the bot Ada is host and starts the round over HTTP. That keeps the judge
// independent of how a solution draws its lobby. The browser player joins as "You".
const BOTS = [['Ada', 14, 22.4], ['Bo', 9, 17.1], ['Cy', 9, 19.8], ['Dee', 4, 9.0], ['Eli', 2, 6.2], ['Fia', 0, 3.1]];
// JUDGE_PLAYERS=16 adds bots up to that many players in all, to see whether lists fit a full room.
const EXTRA = ['Gus', 'Hel', 'Ivo', 'Jo', 'Kai', 'Liv', 'Mo', 'Nor', 'Ola', 'Pia', 'Rut', 'Sig', 'Tor', 'Una'];
for (let i = 0; BOTS.length + 1 < Number(process.env.JUDGE_PLAYERS ?? 7) && i < EXTRA.length; i++) BOTS.push([EXTRA[i], 1 + (i % 3), 4 + i * 0.4]);
const bots = [];
let results = null;
const youY = []; // your bird's y as the server reports it, to see whether flaps work
for (const [name, finalScore, deathAt] of BOTS) {
	const { id } = await (await fetch(`${BASE}/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })).json();
	const ctrl = new AbortController();
	const bot = { name, id, finalScore, deathAt, ctrl, started: null };
	fetch(`${BASE}/events?id=${id}`, { signal: ctrl.signal }).then(async (res) => {
		const dec = new TextDecoder(); let buf = '';
		for await (const chunk of res.body) {
			buf += dec.decode(chunk, { stream: true });
			let i;
			while ((i = buf.indexOf('\n\n')) >= 0) {
				const block = buf.slice(0, i); buf = buf.slice(i + 2);
				if (block.includes('event: start')) bot.started = performance.now() + 3000;
				if (block.includes('event: results') && !results) results = JSON.parse(block.split('data:')[1]);
				if (bot === bots[0] && block.includes('event: state')) {
					const you = JSON.parse(block.split('data:')[1]).players?.find((p) => p.name === 'You');
					if (you?.alive && you.y > 0) youY.push(you.y);
				}
			}
		}
	}).catch(() => {});
	bots.push(bot);
}
await cdp('Page.navigate', { url: `${BASE}/?name=You` });
await sleep(2000);
await shot('1-lobby');
log('lobby text:', (await evaluate('document.body.innerText'))?.replace(/\s+/g, ' ').slice(0, 200));

const start = await fetch(`${BASE}/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: bots[0].id }) });
log('start:', start.status);
await sleep(1200);
await shot('2-countdown');

// The browser player presses space every 330 ms until it has flown for about half a second, then falls.
const space = (type) => `document.body.dispatchEvent(new KeyboardEvent('${type}', { code: 'Space', key: ' ', bubbles: true }))`;
// JUDGE_TAP=1 taps the screen with touch events instead, as a phone would.
const tap = async () => {
	const p = [{ x: vw / 2, y: vh / 2 }];
	await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: p });
	await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};
if (process.env.JUDGE_TAP) await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
const flapper = setInterval(() => (process.env.JUDGE_TAP ? tap() : evaluate(space('keydown') + ';' + space('keyup'))), 330);
const post = (path, body) => fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const botTimer = setInterval(() => {
	for (const b of bots) {
		if (!b.started || b.dead) continue;
		const t = (performance.now() - b.started) / 1000;
		if (t < 0) continue;
		if (t > b.deathAt / 3) { b.dead = true; post('/dead', { id: b.id, score: b.finalScore, time: b.deathAt }); continue; }
		post('/update', { id: b.id, y: Math.round(300 + Math.sin(t * 2 + b.name.length) * 120), score: Math.floor(t) });
	}
}, 100);
await sleep(2400);
await shot('3-play');
clearInterval(flapper);
await sleep(1500);
await shot('4-watching');
await sleep(6000);
await shot('5-results');
log('your bird:', youY.length ? `y went from ${youY[0]} to a highest point of ${Math.min(...youY)}, so flapping ${Math.min(...youY) < youY[0] - 15 ? 'works' : 'did NOT work'}` : 'never reported');
log('results event:', results ? results.ranking.map((r) => `${r.place}:${r.name}:${r.score}`).join(' ') : 'none');
log('results text:', (await evaluate('document.body.innerText'))?.replace(/\s+/g, ' ').slice(0, 200));
await sleep(8500);
await shot('6-after');

clearInterval(botTimer);
log('console errors:', consoleErrors.length ? consoleErrors : 'none');
for (const b of bots) b.ctrl.abort();
clearTimeout(watchdog);
ws.close(); chrome.kill(); server.kill();
process.exit(0);
