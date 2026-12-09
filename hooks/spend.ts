// What calls and answers cost in US dollars, as Claude Code estimates it: the session's own total, `/cost`'s, read
// before and after. On a subscription, an Enterprise plan or Bedrock alike it is an estimate at list prices, never
// the bill. A call's cost is how far the total moved while it ran; where other calls ran beside it, that share is
// marked as one, since the total cannot say whose it was.
import type { EngineInterface } from 'claude-code'

import { quietly } from './board'

/** The session's estimated cost so far, and whether a model with no known price is in it. Undefined where none is kept. */
export async function usdNow($: EngineInterface): Promise<{ usd: number; isUnknownPrice: boolean } | undefined> {
  const usage = await quietly(() => $.session.usage())
  const usd = usage?.cost?.usd
  return typeof usd === 'number' && Number.isFinite(usd) ? { usd, isUnknownPrice: usage?.cost?.hasUnknownPrice === true } : undefined
}

/** The account's rate-limit windows as the last response reported them: a subscription's, or a gateway's spend limit. */
export async function limitsNow($: EngineInterface): Promise<{ kind: string; percentUsed: number }[]> {
  const usage = await quietly(() => $.session.usage())
  return (usage?.rateLimits ?? []).filter(l => typeof l.percentUsed === 'number' && Number.isFinite(l.percentUsed)).map(l => ({ kind: String(l.kind), percentUsed: l.percentUsed }))
}

/** Dollars as a row or the pane says them: `$0.042`, `$1.27`, `<$0.001`. */
export function usdText(usd: number): string {
  if (!(usd > 0)) return '$0'
  if (usd < 0.001) return '<$0.001'
  if (usd < 1) return `$${usd.toFixed(3)}`
  return `$${usd.toFixed(2)}`
}

export type Spent = { usd: number; usdShared?: true }

/** Calls whose cost is being measured: what the total stood at when each began, and whether another ran beside it. */
export function spendMeter(): { start(id: string | undefined, at: number | undefined): void; end(id: string | undefined, at: number | undefined): Spent | undefined } {
  const open = new Map<string, { from: number; isShared: boolean }>()
  return {
    start(id, at) {
      if (id === undefined || at === undefined) return
      const isShared = open.size > 0
      for (const o of open.values()) o.isShared = true
      open.set(id, { from: at, isShared })
      // Bounded: a call that never ends must not hold its place for the session.
      for (const key of open.keys()) {
        if (open.size <= 64) break
        open.delete(key)
      }
    },
    end(id, at) {
      if (id === undefined) return undefined
      const o = open.get(id)
      open.delete(id)
      if (o === undefined || at === undefined) return undefined
      return { usd: Math.max(0, at - o.from), ...(o.isShared ? { usdShared: true as const } : {}) }
    },
  }
}
