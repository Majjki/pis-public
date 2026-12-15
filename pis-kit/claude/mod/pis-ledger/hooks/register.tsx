// pis-ledger: shows what delegating to pis costs and saves, from pis-kit's ledger.
//   - a status line under the prompt (works where panes are not allowed)
//   - /pis-ledger opens a small pane with today / 7 days / all and the latest delegations
//   - every `delegate.mjs` command runs with PIS_CLAUDE_USD=<this session's cost> in its environment,
//     so the ledger records Claude's cost at launch and at verdict: a measured figure, not an estimate
// All numbers come from `node tools/ledger.mjs --status` (the one place they are computed); it runs only
// when the ledger file changed or a delegation is running.
import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Snapshot } from '../types'

const PANE = 'pis-ledger'
const snapshot = atom({ plugin: 'pis-ledger', key: 'snapshot' } as const, null, { shape: 'snapshot-1' })

const k = (n: number) => (Math.abs(n) >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))
const signed = (n: number) => (n > 0 ? `+${k(n)}` : k(n))
const mins = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s` : `${s}s`)

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'pis-ledger', description: 'Show pis delegations: cost, estimated saving, what is running' })

    // pis-kit is three folders up from this mod (claude/mod/pis-ledger), wherever it is linked from.
    const kit = `${(await $.fs.stat($.plugin.root, { resolve: true })).realPath}/../../..`
    const home = (await $.env.get('HOME')) ?? ''
    const state = (await $.env.get('PIS_STATE_DIR')) ?? `${home}/.local/state/pis`
    const ledgerFile = `${state}/ledger.jsonl`
    let lastMtime = -1

    const refresh = async () => {
      const prev = await read($, snapshot)
      const mtime = (await $.fs.exists(ledgerFile)) ? (await $.fs.stat(ledgerFile)).mtimeMs : 0
      if (mtime === lastMtime && !prev?.running.length && prev !== null) return
      lastMtime = mtime
      const r = await $.process.run(['node', `${kit}/tools/ledger.mjs`, '--status'], { timeoutMs: 5000 })
      let fresh: Snapshot | null = null
      try {
        fresh = r.exitCode === 0 ? (JSON.parse(r.stdout) as Snapshot) : null
      } catch {}
      if (!fresh) {
        $.ui.status(`pis: ledger unreadable (${r.stderr.trim().split('\n')[0] ?? r.exitCode})`)
        return
      }
      const got = fresh
      await update($, snapshot, () => got)
      const t = got.today
      const run = got.running.length ? `${got.running.length} running · ` : ''
      $.ui.status(got.all.delegations || got.running.length
        ? `pis: ${run}today ${t.delegations} run${t.delegations === 1 ? '' : 's'}${t.pending ? ` (${t.pending} awaiting verdict)` : ''} · net ${signed(t.net)} tok est.`
        : undefined)
    }
    await refresh()
    $.clock.every(5000, refresh)

    return next(e)
  })

  on('command.run', { command: 'pis-ledger' }, async $ => {
    const opened = await $.ui.open({ id: PANE, title: 'pis ledger' })
    return { text: opened.isPlaced ? 'pis ledger pane opened.' : `The pane could not open here (${opened.reason}); the status line still shows the totals, and \`node pis-kit/tools/watch.mjs\` has the full view.` }
  })

  // Give every delegate.mjs call Claude's cost so far, so the ledger measures it. Set in the
  // environment the command inherits, not written into the command: a rewritten command is one
  // auto mode's review didn't see, so it would be refused and have to be sent again.
  // $.env.set lasts for the whole session, so the value is cleared once the command has started.
  // Left in place, every later command (and anything they start, such as another `claude -p`)
  // would inherit a stale cost and record it as its own.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    if (!/\bdelegate\.mjs\b/.test(e.command)) return next(e)
    const usd = (await $.session.usage()).cost?.usd
    await $.env.set('PIS_CLAUDE_USD', typeof usd === 'number' ? usd.toFixed(4) : undefined)
    try {
      return await next(e)
    } finally {
      await $.env.set('PIS_CLAUDE_USD', undefined)
    }
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const s = await read($, snapshot)
    if (!s) return <Text dimColor>No ledger yet.</Text>
    const row = (label: string, t: Snapshot['today']) => (
      <Text>
        {label.padEnd(7)} {String(t.delegations).padStart(3)} runs  <Text color="green">{t.accepted}✓</Text> <Text color="yellow">{t.fixed}~</Text>{' '}
        <Text color="red">{t.redone}✗</Text>  net <Text color={t.net >= 0 ? 'green' : 'red'}>{signed(t.net)}</Text>
      </Text>
    )
    return (
      <Box flexDirection="column">
        {s.running.map(r => (
          <Text color="cyan">▶ {r.repo} round {r.round} · {mins(r.seconds)}</Text>
        ))}
        {row('today', s.today)}
        {row('7 days', s.week)}
        {row('all', s.all)}
        <Text dimColor>paid {k(s.all.paid)} measured · kept out {k(s.all.keptOut)} est. (reads × {s.readDiscount})</Text>
        {s.latest.map(d => (
          <Text dimColor={d.verdict !== null}>
            {d.repo.slice(0, 12).padEnd(12)} {d.status.padEnd(12)} {(d.verdict ?? 'pending').padEnd(8)} {signed(d.net)}
          </Text>
        ))}
      </Box>
    )
  })
}
