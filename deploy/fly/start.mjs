// Starts the game pis wrote (server.mjs, unchanged) for hosting behind a proxy such as Fly's.
//
// The game's event streams can sit quiet for minutes in the lobby. A proxy may close a connection
// that sends nothing for a while, and the game then drops that player from the lobby without
// telling them. So this adds an SSE comment line (": ping") to every open stream every
// PING_MS (default 15 s). Browsers ignore comment lines.
import { createServer } from './server.mjs';

const port = Number(process.env.PORT) || 8080;
const pingMs = Number(process.env.PING_MS) || 15000;
const server = createServer();

server.on('request', (req, res) => {
	if (!req.url.startsWith('/events')) return;
	const timer = setInterval(() => {
		// Only once the game has opened the stream; a refused request (404) has already ended.
		if (res.headersSent && !res.writableEnded) res.write(': ping\n\n');
	}, pingMs);
	res.on('close', () => clearInterval(timer));
});

server.listen(port, '0.0.0.0', () => console.log(`Neon Flap listening on port ${port}, ping every ${pingMs} ms`));
