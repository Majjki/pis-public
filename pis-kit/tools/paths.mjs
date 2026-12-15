// Where pis-kit keeps what it writes outside a project, in one place instead of dot-folders in ~/.
// Follows the XDG convention the rest of the setup uses (~/.local/bin, ~/.config):
//   ~/.local/state/pis/delegate/<id>/   delegations (logs, result.json, change tracking)
//   ~/.local/state/pis/bench/<run>/     benchmark work folders
//   ~/.local/state/pis/tmp/             short-lived folders (validate, rejudge); removed after use
//   ~/.local/state/pis/ledger.jsonl     one line per delegation round and verdict (ledger.mjs, watch.mjs)
// PIS_STATE_DIR overrides the root.
import { readdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const STATE = process.env.PIS_STATE_DIR ?? join(process.env.XDG_STATE_HOME ?? join(homedir(), '.local', 'state'), 'pis');
export const DELEGATE_DIR = join(STATE, 'delegate');
export const BENCH_DIR = join(STATE, 'bench');
export const TMP_DIR = join(STATE, 'tmp');
export const LEDGER = join(STATE, 'ledger.jsonl');

/** Delete subfolders of `dir` last changed more than `days` ago. Returns how many. */
export function pruneOlderThan(dir, days) {
	const cutoff = Date.now() - days * 86400_000;
	let n = 0;
	let names = [];
	try { names = readdirSync(dir); } catch { return 0; }
	for (const name of names) {
		const p = join(dir, name);
		try {
			if (statSync(p).isDirectory() && statSync(p).mtimeMs < cutoff) {
				rmSync(p, { recursive: true, force: true });
				n++;
			}
		} catch {}
	}
	return n;
}
