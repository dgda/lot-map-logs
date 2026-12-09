// The board: what the map shows, kept in the session's state, and the few ways it is written. Every write goes
// through `quietly`, so that nothing that goes wrong here reaches the tool, the turn or the conversation.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Board, Entry, StationId, Status } from '../types'
import { charged } from './cost'
import type { StepCost } from './cost'
import { clean } from './map'
import { noteEnd, remember } from './progress'

// Enough for a long session's every row: the docked pane lists them all and scrolls.
export const KEEP = 500
const CREW = 12

// Change the tag when a field of Entry or Board changes: it declines what an earlier version stored.
const board = atom({ plugin: 'lot-map-logs', key: 'board' } as const, { entries: [], counts: {} } as Board, { shape: 'board-5' })

/** The board as it stands. The engine lists what a module reads and writes from the file that names the atom, so every read and write of the board is made here. */
export function readBoard($: EngineInterface): Promise<Board> {
  return read($, board)
}

/** The board changed by `by`. Not quiet: the caller says what a failure may reach. */
export function change($: EngineInterface, by: (b: Board) => Board): Promise<unknown> {
  return update($, board, by)
}

export const newId = (now: number): string => `${now.toString(36)}${Math.random().toString(36).slice(2, 7)}`

/** Whatever goes wrong on the map must never reach the tool, the turn or the conversation. */
export async function quietly<T>(work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work()
  } catch {
    return undefined
  }
}

export type Start = {
  station: StationId
  label: string
  from?: Entry['from']
  status?: Status
  agentId?: string
  mark?: Entry['mark']
  /** Adds nothing to the station's count: a second view of something already counted. */
  uncounted?: boolean
  startedAt?: number
  endedAt?: number
  patch?: Partial<Pick<Board, 'model' | 'step' | 'switchedAt'>>
  /** A shell command's key, and how long it took the last times: the row's progress. */
  key?: string
  expectedMs?: number
  usual?: Entry['usual']
}

/** How many background tasks still going are kept beside the newest rows. */
export const HELD = 40

/**
 * The newest rows, and beside them the background tasks still going, however long ago they started: the newest
 * `HELD` of those. More than that the board does not hold, so that it has an end whatever a session starts and
 * never hears of again; an older task that ends later closes no row.
 */
export const kept = (entries: Entry[]): Entry[] => {
  const from = entries.length - KEEP
  if (from <= 0) return entries
  let room = HELD
  const held = new Set<Entry>()
  for (let i = from - 1; i >= 0 && room > 0; i--) {
    const e = entries[i] as Entry
    if (e.status === 'run' && e.task !== undefined) {
      held.add(e)
      room--
    }
  }
  return entries.filter((e, i) => i >= from || held.has(e))
}

const isFault = (status: Status): boolean => status === 'err' || status === 'block'

const oneMore = (faults: Board['faults'], station: StationId): Board['faults'] => ({ ...faults, [station]: (faults?.[station] ?? 0) + 1 })

export async function begin($: EngineInterface, start: Start): Promise<string | undefined> {
  return quietly(async () => {
    const now = await $.clock.now()
    const entry: Entry = {
      id: newId(now),
      station: start.station,
      label: clean(start.label),
      from: start.from ?? 'core',
      startedAt: start.startedAt ?? now,
      status: start.status ?? 'run',
      ...(start.status !== undefined ? { endedAt: start.endedAt ?? now } : {}),
      ...(start.agentId !== undefined ? { agentId: start.agentId } : {}),
      ...(start.mark !== undefined ? { mark: start.mark } : {}),
      ...(start.key !== undefined ? { key: start.key } : {}),
      ...(start.expectedMs !== undefined ? { expectedMs: start.expectedMs } : {}),
      ...(start.usual !== undefined ? { usual: start.usual } : {}),
    }
    await update($, board, b => ({
      ...b,
      ...start.patch,
      entries: kept([...b.entries, entry]),
      counts: start.uncounted ? b.counts : { ...b.counts, [entry.station]: (b.counts[entry.station] ?? 0) + 1 },
      // What a hook brought to memory unasked is counted apart from what was asked for.
      ...(entry.station === 'memory' && entry.from === 'inbound' && !start.uncounted ? { pushed: (b.pushed ?? 0) + 1 } : {}),
      // An interrupted turn lands on the person's own station and is no fault of anything.
      ...(isFault(entry.status) && entry.station !== 'you' ? { faults: oneMore(b.faults, entry.station) } : {}),
      ...(entry.agentId !== undefined && !(b.agents ?? []).includes(entry.agentId)
        ? { agents: [...(b.agents ?? []), entry.agentId].slice(-CREW) }
        : {}),
    }))
    return entry.id
  })
}

export async function finish($: EngineInterface, id: string | undefined, status: Status, patch?: Pick<Board, 'context'>, more?: Partial<Pick<Entry, 'exitCode' | 'usd' | 'usdShared'>>): Promise<void> {
  if (id === undefined) return
  await quietly(async () => {
    const now = await $.clock.now()
    let closed: Entry | undefined
    await update($, board, b => {
      const open = b.entries.find(e => e.id === id && e.status === 'run')
      closed = open
      return {
        ...b,
        ...patch,
        entries: b.entries.map(e => (e === open ? { ...e, ...more, status, endedAt: now } : e)),
        ...(open !== undefined && isFault(status) ? { faults: oneMore(b.faults, open.station) } : {}),
      }
    })
    await keepDuration($, closed, status, now)
  })
}

/** The call started work that goes on after it answered: its row stays open under the task's id. */
export async function background($: EngineInterface, id: string | undefined, task: string, openEnded = false): Promise<void> {
  if (id === undefined) return
  await quietly(() => update($, board, b => ({ ...b, entries: b.entries.map(e => (e.id === id && e.status === 'run' ? { ...e, task, ...(openEnded ? { openEnded } : {}) } : e)) })))
}

/**
 * A background task ended: its row closes, as a fault when the task failed. One stopped by hand, or killed, is
 * marked so: it neither failed nor finished, and its time says nothing of how long the task takes.
 */
export async function settle($: EngineInterface, task: string, status: Status, stopped = false): Promise<void> {
  await quietly(async () => {
    const now = await $.clock.now()
    let closed: Entry | undefined
    await update($, board, b => {
      const open = b.entries.find(e => e.task === task && e.status === 'run')
      closed = open === undefined ? undefined : { ...open, ...(stopped ? { stopped } : {}) }
      if (open === undefined) return b
      return {
        ...b,
        entries: b.entries.map(e => (e === open ? { ...e, status, endedAt: now, ...(stopped ? { stopped } : {}) } : e)),
        ...(isFault(status) && !stopped ? { faults: oneMore(b.faults, open.station) } : {}),
      }
    })
    await keepDuration($, closed, status, now)
    // Whether tasks under this key end on their own or are stopped: what tells a test suite from a dev server.
    if (closed?.key !== undefined) await noteEnd($, closed.key, stopped ? 'stop' : 'done')
  })
}

/** A call that ran to its end keeps how long it took, for the next run's progress; a failed or stopped one does not. */
async function keepDuration($: EngineInterface, closed: Entry | undefined, status: Status, now: number): Promise<void> {
  if (closed?.key === undefined || status !== 'ok' || closed.stopped === true) return
  await remember($, closed.key, now - closed.startedAt)
}

/**
 * The auto-compact window, when it is below the model's. The call estimates the whole context, so it is made only at a
 * session's first model step, the first after a compaction and the first on another model, never for a drawing.
 */
export async function compactionWindowOf($: EngineInterface): Promise<number | undefined> {
  const context = await quietly(async () => (await $.session.usage({ breakdown: 'summary' })).context)
  const raw = context?.breakdown?.rawMaxTokens
  return typeof raw === 'number' && raw > 0 && raw < (context?.window ?? 0) && context?.breakdown?.isAutoCompactEnabled !== false ? raw : undefined
}

/**
 * How full the context window is, as the status line has it, and its tokens; costs nothing. With a `window`, the
 * auto-compact window from `compactionWindowOf`, the percentage is the tokens over that instead.
 */
export async function contextOf($: EngineInterface, window?: number): Promise<{ patch: Pick<Board, 'context'>; tokens: number | undefined }> {
  const context = await quietly(async () => (await $.session.usage()).context)
  const percent = window !== undefined && typeof context?.tokens === 'number' ? Math.min(100, Math.round((context.tokens / window) * 100)) : context?.percent
  return {
    patch: typeof percent === 'number' ? { context: percent } : {},
    tokens: typeof context?.tokens === 'number' ? context.tokens : undefined,
  }
}

/** With `contextCost`: what a step of the main loop added to the context, put on the calls it answered. */
export async function charge($: EngineInterface, cost: StepCost | undefined): Promise<void> {
  if (cost === undefined) return
  await quietly(() => update($, board, b => charged(b, cost.calls, cost.before, cost.after)))
}
