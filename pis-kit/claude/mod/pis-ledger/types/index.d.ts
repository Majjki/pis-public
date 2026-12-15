export type Totals = {
  delegations: number; accepted: number; fixed: number; redone: number; pending: number
  paid: number; keptOut: number; net: number; localPrompt: number; localOutput: number
}
export type Latest = { id: string; repo: string; status: string; verdict: string | null; net: number; rounds: number; seconds: number }
export type Running = { id: string; round: number; repo: string; seconds: number }
export type Snapshot = {
  today: Totals; week: Totals; all: Totals; latest: Latest[]; running: Running[]; readDiscount: number
  error?: string
}

declare module 'claude-code' {
  interface PluginState {
    'pis-ledger': { snapshot: Shaped<Snapshot | null> }
  }
}
