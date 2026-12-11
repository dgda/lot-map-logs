// How long an answer will take: the person's message to the answer it gets, subagents and all. Each answer that ends
// leaves a record of numbers and labels in the store, never words of the message, and the records teach the next
// estimates: per kind of work, per pipeline, per project, per todo. The estimate of the answer running now starts
// from those and firms up as its todos are done, its pipeline's stages are reached and its calls run.
import type { EngineInterface } from 'claude-code'

import { HAIKU_GUESS, MIN_FIT, NEIGHBOURS, REGRESSION, blendLeft, leftOf, learnForecast, opinionOf, snapshotLeft, snapshotWeight } from './forecast'
import type { Case, Cue, Expert, Forecast, Moment, Sample, Scope, Timeline } from './forecast'

/** The kinds of work a message may ask for, in the order a person would name them. */
export const KINDS = ['question', 'fix', 'build', 'review', 'research', 'test', 'pipeline', 'other'] as const
export type Kind = (typeof KINDS)[number]

/** At most this many parts a message is read as. */
export const MAX_PARTS = 6

/** A finished answer, as the store keeps it: labels and numbers, never the message, a path or a command's text. */
export type AnswerRecord = {
  /** When it ended, ms since the epoch. */
  at: number
  /** The kinds of work it was read as asking for, one per part, in order. */
  kinds: Kind[]
  /** The pipeline it ran, by key: `skill:pr:self-review`, `workflow:review`, `cmd:make release`. */
  pipeline?: string
  /** The project folder, as a short hash of its path: never the path. */
  project: string
  /** From the message to the answer, in ms. */
  ms: number
  /** How much of that the answer waited on the person: a permission prompt, a question. */
  waitedMs: number
  steps: number
  todos: number
  subagents: number
  /** The pipeline's milestones, each by key and how far into the answer's working time it was reached. */
  stages?: { key: string; atMs: number }[]
  /** The estimate first shown, of the whole working time, low and high. */
  est?: [number, number]
  /** About what the answer cost in US dollars, as Claude Code estimates it, Haiku's reading of the message included. */
  usd?: number
  /** The main loop's model, short (`opus 5.5`), and the effort its first step carried. */
  model?: string
  effort?: string
  /** The message's length, as log2 of its characters, rounded: a number, never the message. */
  len?: number
  /** What Haiku read of the message's size beside its kinds, and its guess of minutes. */
  f?: Scope
  /** What the session and the message's shape said: the answer before's time, the context, a follow-up, counts. */
  cue?: Cue
  /** Its timeline: working time at each step of the main loop and at each change of its todos. */
  tl?: Timeline
  /** Interrupted before it ended: it took at least `ms`. Learned from as such, never judged. */
  cens?: true
  /** The first estimate came from the forecast, a range meant to hold COVERAGE of answers: judged by whether it held. */
  v?: 2
  /** Haiku's reading of the todo list, with `todoEstimate`: at what working time, and the minutes it said were left. */
  te?: [number, number]
  /** Where its time went, in ms: model steps, tools, subagents, waiting on the person, and the rest. */
  split?: Split
}

/** Where an answer's time went: each moment counted once, the first of waiting, a subagent, a tool and a model step that held it. */
export type Split = { m: number; t: number; a: number; w: number; o: number }

export const HISTORY_KEY = 'answerHistory'
/** Records kept, newest last: some 1 MB of the store's 4 MiB at most, timelines included. */
export const HISTORY = 2000
/** Steps and todo changes kept per answer's timeline: evenly picked past these. */
const TIMELINE_STEPS = 40
const TIMELINE_TODOS = 20
/** Stages kept per answer. */
const STAGES = 24
/** How many past answers a group needs before it is trusted; a pipeline repeats closely, so fewer. */
const MIN_GROUP = 8
const MIN_PIPELINE = 3
const MIN_ALL = 3
/** Recency: the weight of an answer halves every this many newer answers. */
const HALF_LIFE = 120
/** An estimate counts as right within this much of its midpoint. */
export const HIT_WITHIN = 0.3

const KEY_PATTERN = /^[\w:.@ +-]{1,96}$/
const LABEL = /^[\w. -]{1,40}$/

/** A short, stable hash of a project's path: FNV-1a, 32 bits, as hex. It names the folder for grouping and nothing else. */
export function projectOf(cwd: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < cwd.length; i++) {
    h ^= cwd.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

const isKind = (v: unknown): v is Kind => typeof v === 'string' && (KINDS as readonly string[]).includes(v)
const count = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)

/** A record read back from the store, or undefined for anything that is not one: an older shape, a hand edit. */
export function recordFrom(v: unknown): AnswerRecord | undefined {
  if (v === null || typeof v !== 'object') return undefined
  const r = v as Record<string, unknown>
  const at = count(r.at)
  const ms = count(r.ms)
  const kinds = Array.isArray(r.kinds) ? r.kinds.filter(isKind).slice(0, MAX_PARTS) : []
  if (at === undefined || ms === undefined || !(ms > 0) || kinds.length === 0 || typeof r.project !== 'string' || !/^[0-9a-f]{8}$/.test(r.project)) return undefined
  const stages = Array.isArray(r.stages)
    ? r.stages
        .filter((s): s is { key: string; atMs: number } => s !== null && typeof s === 'object' && typeof (s as { key?: unknown }).key === 'string' && KEY_PATTERN.test((s as { key: string }).key) && count((s as { atMs?: unknown }).atMs) !== undefined)
        .slice(0, STAGES)
        .map(s => ({ key: s.key, atMs: s.atMs }))
    : undefined
  const est = Array.isArray(r.est) && r.est.length === 2 && count(r.est[0]) !== undefined && count(r.est[1]) !== undefined ? ([r.est[0], r.est[1]] as [number, number]) : undefined
  const scope = scopeFrom(r.f)
  const cue = cueFrom(r.cue)
  const tl = timelineFrom(r.tl)
  const split = splitFrom(r.split)
  const te = Array.isArray(r.te) && r.te.length === 2 && count(r.te[0]) !== undefined && count(r.te[1]) !== undefined ? ([r.te[0], r.te[1]] as [number, number]) : undefined
  return {
    at,
    kinds,
    ...(typeof r.pipeline === 'string' && KEY_PATTERN.test(r.pipeline) ? { pipeline: r.pipeline } : {}),
    project: r.project,
    ms,
    waitedMs: Math.min(ms, count(r.waitedMs) ?? 0),
    steps: Math.round(count(r.steps) ?? 0),
    todos: Math.round(count(r.todos) ?? 0),
    subagents: Math.round(count(r.subagents) ?? 0),
    ...(stages !== undefined && stages.length > 0 ? { stages } : {}),
    ...(est !== undefined ? { est } : {}),
    ...(count(r.usd) !== undefined ? { usd: r.usd as number } : {}),
    ...(typeof r.model === 'string' && LABEL.test(r.model) ? { model: r.model } : {}),
    ...(typeof r.effort === 'string' && LABEL.test(r.effort) ? { effort: r.effort } : {}),
    ...(count(r.len) !== undefined && (r.len as number) <= 32 ? { len: Math.round(r.len as number) } : {}),
    ...(scope !== undefined ? { f: scope } : {}),
    ...(cue !== undefined ? { cue } : {}),
    ...(tl !== undefined ? { tl } : {}),
    ...(r.cens === true ? { cens: true as const } : {}),
    ...(r.v === 2 ? { v: 2 as const } : {}),
    ...(te !== undefined ? { te } : {}),
    ...(split !== undefined ? { split } : {}),
  }
}

function splitFrom(v: unknown): Split | undefined {
  if (v === null || typeof v !== 'object') return undefined
  const r = v as Record<string, unknown>
  const ms = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 7 * 86_400_000 ? Math.round(x) : 0)
  const out = { m: ms(r.m), t: ms(r.t), a: ms(r.a), w: ms(r.w), o: ms(r.o) }
  return out.m + out.t + out.a + out.w + out.o > 0 ? out : undefined
}

/** Haiku's reading of a message's size, read back: numbers in their ranges, anything else dropped. */
export function scopeFrom(v: unknown): Scope | undefined {
  if (v === null || typeof v !== 'object') return undefined
  const r = v as Record<string, unknown>
  const int = (x: unknown, lo: number, hi: number): number | undefined => (typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi ? Math.round(x) : undefined)
  const sc = int(r.sc, 0, 4)
  const files = int(r.files, 0, 200)
  const deliv = int(r.deliv, 1, 6)
  const hm = typeof r.hm === 'number' && Number.isFinite(r.hm) && r.hm >= 0.05 && r.hm <= 1440 ? Math.round(r.hm * 100) / 100 : undefined
  const out: Scope = {
    ...(sc !== undefined ? { sc } : {}),
    ...(files !== undefined ? { files } : {}),
    ...(r.tests === 1 || r.tests === true ? { tests: 1 as const } : r.tests === 0 || r.tests === false ? { tests: 0 as const } : {}),
    ...(r.research === 1 || r.research === true ? { research: 1 as const } : r.research === 0 || r.research === false ? { research: 0 as const } : {}),
    ...(deliv !== undefined ? { deliv } : {}),
    ...(hm !== undefined ? { hm } : {}),
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** The cues read back: numbers in their ranges, anything else dropped. */
export function cueFrom(v: unknown): Cue | undefined {
  if (v === null || typeof v !== 'object') return undefined
  const r = v as Record<string, unknown>
  const num = (x: unknown, lo: number, hi: number): number | undefined => (typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi ? Math.round(x) : undefined)
  const prev = num(r.prev, 1, 86_400_000)
  const ctx = num(r.ctx, 0, 100)
  const cb = num(r.cb, 0, 999)
  const pa = num(r.pa, 0, 999)
  const mt = num(r.mt, 0, 999)
  const out: Cue = {
    ...(prev !== undefined ? { prev } : {}),
    ...(ctx !== undefined ? { ctx } : {}),
    ...(r.fu === 1 ? { fu: 1 as const } : {}),
    ...(cb !== undefined ? { cb } : {}),
    ...(pa !== undefined ? { pa } : {}),
    ...(mt !== undefined ? { mt } : {}),
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** A short reply that goes on with the work rather than asking for new work: `yes`, `continue`, `go ahead`. */
const FOLLOW_UP = /^\s*(y|yes|yep|yeah|ok|okay|sure|continue|go|go on|go ahead|do it|proceed|next|keep going|sounds good|looks good|lgtm|thanks|thank you|please do|yes please)\b[\s.!,]*/i

/** The shape of a message as numbers: whether it reads as a follow-up, and how many code blocks, file paths and `@` mentions it holds. The words go nowhere. */
export function shapeOf(text: string): Pick<Cue, 'fu' | 'cb' | 'pa' | 'mt'> {
  const t = text.slice(0, 20_000)
  const isFollowUp = t.trim().length <= 60 && FOLLOW_UP.test(t)
  const cb = Math.floor((t.match(/```/g) ?? []).length / 2)
  const pa = (t.match(/(?:^|[\s(`'"@])(?:~|\.{1,2})?\/?(?:[\w.-]+\/)+[\w.-]+\.[A-Za-z0-9]{1,8}\b/g) ?? []).length
  const mt = (t.match(/(?:^|\s)@[\w./-]+/g) ?? []).length
  return { ...(isFollowUp ? { fu: 1 as const } : {}), cb: Math.min(999, cb), pa: Math.min(999, pa), mt: Math.min(999, mt) }
}

function timelineFrom(v: unknown): Timeline | undefined {
  if (v === null || typeof v !== 'object') return undefined
  const r = v as Record<string, unknown>
  const s = Array.isArray(r.s) ? r.s.filter((x): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0).slice(0, TIMELINE_STEPS) : []
  const t = Array.isArray(r.t)
    ? r.t
        .filter((x): x is [number, number, number] => Array.isArray(x) && x.length === 3 && x.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0) && x[1] <= x[2])
        .slice(0, TIMELINE_TODOS)
        .map(x => [x[0], Math.round(x[1]), Math.round(x[2])] as [number, number, number])
    : []
  return s.length > 0 || t.length > 0 ? { s, ...(t.length > 0 ? { t } : {}) } : undefined
}

/** At most `max` of `xs`, evenly picked, the first and last among them. */
function evenly<T>(xs: readonly T[], max: number): T[] {
  if (xs.length <= max) return [...xs]
  return Array.from({ length: max }, (_, i) => xs[Math.round((i * (xs.length - 1)) / (max - 1))] as T)
}

export async function readHistory($: EngineInterface): Promise<AnswerRecord[]> {
  const kept: unknown = await $.store.get(HISTORY_KEY)
  return Array.isArray(kept) ? kept.map(recordFrom).filter((r): r is AnswerRecord => r !== undefined).slice(-HISTORY) : []
}

export async function writeHistory($: EngineInterface, history: readonly AnswerRecord[]): Promise<void> {
  await $.store.set(HISTORY_KEY, history.slice(-HISTORY))
}

/** Two histories as one: each answer once, by when it ended, its folder's hash and its time; in order; the newest HISTORY. */
/** A record as one string whatever the order of its fields: the same answer read by two sessions or two machines is one. */
export function keyOf(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(keyOf).join(',')}]`
  if (v !== null && typeof v === 'object') return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${keyOf((v as Record<string, unknown>)[k])}`).join(',')}}`
  return JSON.stringify(v) ?? 'null'
}

export function mergeRecords(a: readonly AnswerRecord[], b: readonly AnswerRecord[], drop: readonly AnswerRecord[] = []): AnswerRecord[] {
  // The same answer is the same record whole, as two machines or two sessions read it.
  const key = keyOf
  const dropped = new Set(drop.map(key))
  const seen = new Map<string, AnswerRecord>()
  for (const r of [...a, ...b]) if (!dropped.has(key(r))) seen.set(key(r), r)
  return [...seen.values()].sort((x, y) => x.at - y.at).slice(-HISTORY)
}

/**
 * Adds answers to the history every session on this machine shares, and takes out one reopened: the history as the
 * store holds it now, other sessions' answers since this one read it included, merged and written only if no session
 * wrote in between; tried again if one did. Answers what the store holds after.
 */
export async function saveHistory($: EngineInterface, add: readonly AnswerRecord[], drop: readonly AnswerRecord[] = [], isMerge = false): Promise<AnswerRecord[]> {
  for (let attempt = 0; attempt < 5; attempt++) {
    // A Claude Code without versions in its store, or one that refuses the read: read and write it plainly.
    let held: unknown
    try {
      held = await $.store.get(HISTORY_KEY, { isVersioned: true })
    } catch {
      held = await $.store.get(HISTORY_KEY)
    }
    const isVersioned = held !== null && typeof held === 'object' && !Array.isArray(held) && typeof (held as { version?: unknown }).version === 'number'
    const value = isVersioned ? (held as { value: unknown }).value : held
    const stored = Array.isArray(value) ? value.map(recordFrom).filter((r): r is AnswerRecord => r !== undefined) : []
    // This session's new answers are new whatever they look like; only the one reopened is taken out.
    const key = keyOf
    const dropped = new Set(drop.map(key))
    // An import merges: an answer the store already holds is held once.
    const merged = isMerge ? mergeRecords(stored, add, drop) : [...stored.filter(r => !dropped.has(key(r))), ...add].sort((x, y) => x.at - y.at).slice(-HISTORY)
    if (!isVersioned) {
      await $.store.set(HISTORY_KEY, merged)
      return merged
    }
    let wrote: unknown
    try {
      wrote = await $.store.set(HISTORY_KEY, merged, { ifVersion: (held as { version: number }).version })
    } catch {
      await $.store.set(HISTORY_KEY, merged)
      return merged
    }
    if ((wrote as { isSet?: unknown } | null)?.isSet !== false) return merged
  }
  const dropped = new Set(drop.map(keyOf))
  return [...(await readHistory($)).filter(r => !dropped.has(keyOf(r))), ...add].slice(-HISTORY)
}

/** Whether the shared history has answers this session has not: another session's, since it last read. */
export function isBehind(mine: readonly AnswerRecord[], stored: readonly AnswerRecord[]): boolean {
  const last = (xs: readonly AnswerRecord[]): string => (xs.length === 0 ? '' : `${xs[xs.length - 1]?.at}|${xs.length}`)
  return last(mine) !== last(stored)
}

// ---- what the records teach ---------------------------------------------------------------------

/** A group's working times: the middle half and its median, weighted to the newer answers. */
export type Range = { n: number; lo: number; mid: number; hi: number }

/** A pipeline's usual course: its stages in order, when each is usually reached, and the whole. */
export type Course = { keys: string[]; at: number[]; total: number; n: number }

export type Learned = {
  groups: ReadonlyMap<string, Range>
  /** What one part of each kind usually adds to an answer, worked out from answers of one part or several. */
  kindCost: Partial<Record<Kind, number>>
  /** The usual working time per todo, per project (`''` for all). */
  perTodo: ReadonlyMap<string, number>
  courses: ReadonlyMap<string, Course>
  /** How many past answers had a first estimate, and how many of those came within HIT_WITHIN. */
  accuracy: { n: number; hits: number }
  total: number
  /** The forecast, from MIN_FIT answers on: learned by `learnAll`, absent from `learn`. */
  forecast?: Forecast
  /** Of the answers whose first estimate was the forecast's range, how many fell inside it. */
  calibration?: { n: number; held: number }
}

/** Working time: the answer's own time, less what it spent waiting on the person. */
export const activeOf = (r: Pick<AnswerRecord, 'ms' | 'waitedMs'>): number => Math.max(1, r.ms - r.waitedMs)

/** The kinds as one group's name: their multiset, sorted, so `fix, test` and `test, fix` are one. */
export const signatureOf = (kinds: readonly Kind[]): string => [...kinds].sort().join('+')

function quantile(points: readonly { v: number; w: number }[], q: number): number {
  const sorted = [...points].sort((a, b) => a.v - b.v)
  const whole = sorted.reduce((s, p) => s + p.w, 0)
  let acc = 0
  for (const p of sorted) {
    acc += p.w
    if (acc >= q * whole) return p.v
  }
  return sorted[sorted.length - 1]?.v ?? 0
}

function rangeOf(points: readonly { v: number; w: number }[]): Range {
  return { n: points.length, lo: quantile(points, 0.25), mid: quantile(points, 0.5), hi: quantile(points, 0.75) }
}

/** Every group an answer belongs to, most particular first. */
export function groupsOf(r: Pick<AnswerRecord, 'kinds' | 'pipeline' | 'project'>): string[] {
  const sig = signatureOf(r.kinds)
  return [...(r.pipeline !== undefined ? [`p:${r.pipeline}@${r.project}`, `p:${r.pipeline}`] : []), `k:${sig}@${r.project}`, `k:${sig}`, 'all']
}

/**
 * What each kind of part costs, as the non-negative least squares of the answers' working times on how many parts of
 * each kind they had: an answer that fixed and tested teaches the fix and the test together. Coordinate descent,
 * started from each kind's median alone; a kind seen in fewer than three answers gets no cost.
 */
export function kindCosts(records: readonly AnswerRecord[], weightOf: (i: number) => number): Partial<Record<Kind, number>> {
  const seen = new Map<Kind, number>()
  for (const r of records) for (const k of new Set(r.kinds)) seen.set(k, (seen.get(k) ?? 0) + 1)
  const kinds = KINDS.filter(k => (seen.get(k) ?? 0) >= 3)
  if (kinds.length === 0) return {}
  const rows = records.map((r, i) => ({ x: kinds.map(k => r.kinds.filter(x => x === k).length), y: activeOf(r), w: weightOf(i) }))
  const c = kinds.map((k, j) => {
    const alone = rows.filter(row => row.x[j] === row.x.reduce((s, v) => s + v, 0) && (row.x[j] ?? 0) > 0)
    return alone.length > 0 ? quantile(alone.map(row => ({ v: row.y / (row.x[j] ?? 1), w: row.w })), 0.5) : 0
  })
  for (let pass = 0; pass < 60; pass++) {
    for (let j = 0; j < kinds.length; j++) {
      let num = 0
      let den = 0
      for (const row of rows) {
        const xj = row.x[j] ?? 0
        if (xj === 0) continue
        const others = row.x.reduce((s, xk, k) => (k === j ? s : s + xk * (c[k] ?? 0)), 0)
        num += row.w * xj * (row.y - others)
        den += row.w * xj * xj
      }
      c[j] = den > 0 ? Math.max(0, num / den) : 0
    }
  }
  return Object.fromEntries(kinds.map((k, j) => [k, c[j] ?? 0]).filter(([, v]) => (v as number) > 0))
}

/** What the records teach, worked out whole each time: some milliseconds for 500 records. */
export function learn(all: readonly AnswerRecord[]): Learned {
  // An interrupted answer teaches the forecast that its kind can take at least so long; the percentiles, nothing.
  const history = all.filter(r => r.cens !== true)
  const newest = history.length - 1
  const weightOf = (i: number): number => 0.5 ** ((newest - i) / HALF_LIFE)
  const points = new Map<string, { v: number; w: number }[]>()
  const todoPoints = new Map<string, { v: number; w: number }[]>()
  const runs = new Map<string, { stages: { key: string; atMs: number }[]; total: number }[]>()
  let estimated = 0
  let hits = 0
  history.forEach((r, i) => {
    const v = activeOf(r)
    const w = weightOf(i)
    const push = <K, V>(map: Map<K, V[]>, key: K, value: V): void => {
      const list = map.get(key)
      if (list === undefined) map.set(key, [value])
      else list.push(value)
    }
    for (const g of groupsOf(r)) push(points, g, { v, w })
    if (r.todos >= 2) for (const p of [r.project, '']) push(todoPoints, p, { v: v / r.todos, w })
    if (r.pipeline !== undefined && r.stages !== undefined && r.stages.length > 0) push(runs, r.pipeline, { stages: r.stages, total: v })
    if (r.est !== undefined && r.v !== 2) {
      estimated += 1
      const mid = (r.est[0] + r.est[1]) / 2
      if (mid > 0 && Math.abs(v - mid) <= HIT_WITHIN * mid) hits += 1
    }
  })
  const groups = new Map([...points].map(([g, ps]) => [g, rangeOf(ps)]))
  const perTodo = new Map([...todoPoints].filter(([, ps]) => ps.length >= 3).map(([p, ps]) => [p, quantile(ps, 0.5)]))
  // A pipeline's course: the stages of its most common order, each reached at its median time.
  const courses = new Map<string, Course>()
  for (const [pipeline, all] of runs) {
    const byOrder = new Map<string, typeof all>()
    for (const run of all) {
      const order = run.stages.map(s => s.key).join('>')
      byOrder.set(order, [...(byOrder.get(order) ?? []), run])
    }
    const [order, same] = [...byOrder].sort((a, b) => b[1].length - a[1].length)[0] ?? ['', []]
    if (same.length === 0) continue
    const keys = order.split('>')
    const at = keys.map((_, i) => quantile(same.map(run => ({ v: run.stages[i]?.atMs ?? 0, w: 1 })), 0.5))
    courses.set(pipeline, { keys, at, total: quantile(same.map(run => ({ v: run.total, w: 1 })), 0.5), n: same.length })
  }
  return { groups, kindCost: kindCosts(history, weightOf), perTodo, courses, accuracy: { n: estimated, hits }, total: history.length }
}

export const NOTHING_LEARNED: Learned = learn([])

/** A record as the forecast reads it: its labels, numbers and timeline, and its working time. */
export function sampleOf(r: AnswerRecord): Sample {
  return {
    kinds: r.kinds,
    ...(r.pipeline !== undefined ? { pipeline: r.pipeline } : {}),
    project: r.project,
    ...(r.model !== undefined ? { model: r.model } : {}),
    ...(r.effort !== undefined ? { effort: r.effort } : {}),
    ...(r.len !== undefined ? { len: r.len } : {}),
    ...(r.f !== undefined ? { f: r.f } : {}),
    ...(r.cue !== undefined ? { cue: r.cue } : {}),
    active: activeOf(r),
    ...(r.cens === true ? { cens: true } : {}),
    ...(r.tl !== undefined ? { tl: r.tl } : {}),
  }
}

/** The records' own percentiles as one more opinion beside the forecast's: the median of the group `priorOf` picks. */
export const RECORDS: Expert = {
  name: 'records',
  train(past) {
    const records = past.filter(s => s.cens !== true).map((s, i): AnswerRecord => ({ at: i, kinds: s.kinds as Kind[], ...(s.pipeline !== undefined ? { pipeline: s.pipeline } : {}), project: s.project, ms: s.active, waitedMs: 0, steps: 0, todos: 0, subagents: 0 }))
    const learned = learn(records)
    return c => {
      const prior = priorOf(learned, { kinds: c.kinds as Kind[], ...(c.pipeline !== undefined ? { pipeline: c.pipeline } : {}), project: c.project })
      return prior !== undefined && prior.mid > 0 ? Math.log(prior.mid) : undefined
    }
  },
}

export const EXPERTS: readonly Expert[] = [REGRESSION, NEIGHBOURS, RECORDS, HAIKU_GUESS]
/** How many of the newest answers the forecast learns from. */
const FORECAST_FROM = 1000

/** What the records teach, the forecast and how well its ranges held included: what the pane estimates with. */
export function learnAll(history: readonly AnswerRecord[]): Learned {
  const learned = learn(history)
  // The newest thousand: older answers weigh under a tenth by then, and the cost of learning stays some tenths of a second.
  const forecast = history.length >= MIN_FIT ? learnForecast(history.slice(-FORECAST_FROM).map(sampleOf), EXPERTS) : undefined
  const judged = history.filter(r => r.v === 2 && r.est !== undefined && r.cens !== true)
  const held = judged.filter(r => activeOf(r) >= (r.est as [number, number])[0] && activeOf(r) <= (r.est as [number, number])[1]).length
  return { ...learned, ...(forecast !== undefined ? { forecast } : {}), calibration: { n: judged.length, held } }
}

/** Where a starting estimate came from, most particular first. */
export type Basis = 'pipeline' | 'kind' | 'parts' | 'all'

/** The answer's whole working time as the records expect it before anything has run, or undefined with too few. */
export function priorOf(learned: Learned, r: Pick<AnswerRecord, 'kinds' | 'pipeline' | 'project'>): (Range & { basis: Basis }) | undefined {
  const sig = signatureOf(r.kinds)
  const tries: [string, number, Basis][] = [
    ...(r.pipeline !== undefined ? ([[`p:${r.pipeline}@${r.project}`, MIN_PIPELINE, 'pipeline'], [`p:${r.pipeline}`, MIN_PIPELINE, 'pipeline']] as [string, number, Basis][]) : []),
    [`k:${sig}@${r.project}`, MIN_GROUP, 'kind'],
    [`k:${sig}`, MIN_GROUP, 'kind'],
  ]
  for (const [g, least, basis] of tries) {
    const range = learned.groups.get(g)
    if (range !== undefined && range.n >= least) return { ...range, basis }
  }
  // Parts never seen together: the sum of what each usually costs, with a wide band.
  if (r.kinds.length > 1 && r.kinds.every(k => learned.kindCost[k] !== undefined)) {
    const mid = r.kinds.reduce((s, k) => s + (learned.kindCost[k] ?? 0), 0)
    if (mid > 0) return { n: 0, lo: mid * 0.6, mid, hi: mid * 1.6, basis: 'parts' }
  }
  const single = r.kinds.length === 1 ? learned.kindCost[r.kinds[0] as Kind] : undefined
  if (single !== undefined && single > 0) return { n: 0, lo: single * 0.6, mid: single, hi: single * 1.6, basis: 'parts' }
  const all = learned.groups.get('all')
  return all !== undefined && all.n >= MIN_ALL ? { ...all, basis: 'all' } : undefined
}

// ---- the answer running now ----------------------------------------------------------------------

export type TodoStatus = 'pending' | 'in_progress' | 'completed'

/** The answer running now, held in this module's memory: a reload or a restart in the middle of one forgets it. */
export type Run = {
  startedAt: number
  project: string
  /** The project folder's last name, for the pane: shown, never kept. */
  folder: string
  kinds: Kind[]
  /** How the kinds were read: from the message's slash command, by Haiku, by the word lists, or not yet. */
  kindsFrom: 'command' | 'haiku' | 'words' | 'pending'
  pipeline?: string
  waitedMs: number
  waitingSince?: number
  steps: number
  todos: Map<string, TodoStatus>
  /** Working time at each todo's completion, in order. */
  doneAt: number[]
  subagents: number
  stages: { key: string; atMs: number }[]
  est?: [number, number]
  /** The session's estimated cost when the message came, so the answer's own is what it moved by since. */
  usdAtStart?: number
  /** The background tasks it started, by id: one reporting back after the answer reopens it. */
  tasks: string[]
  /** Its working time when a task's report reopened it: from there on, what is left is a follow-up's wrap-up. */
  reopenedAt?: number
  /** The main loop's model, short, and the effort of its first step. */
  model?: string
  effort?: string
  /** The message's length, as log2 of its characters. */
  len?: number
  /** What Haiku read of the message's size. */
  f?: Scope
  /** What the session and the message's shape said when it was sent. */
  cue?: Cue
  /** Working time at each step of the main loop, and at each change of its todos: done and total. */
  stepAt: number[]
  todoAt: [number, number, number][]
  /** The first estimate was the forecast's: a range meant to hold COVERAGE of answers. */
  isForecast?: boolean
  /** Haiku's reading of the todo list: at what working time, and minutes left. */
  te?: [number, number]
  /** The range last shown, as the working time it ends at, for a drawing that does not jump. */
  shown?: { lo: number; hi: number; at: number; state: string }
  /** The bar's fill as last drawn, and where on it the first estimate ended: see `paced`. */
  pace?: Pace
  /** When it waited on the person, each wait's start and end, for where its time went. */
  waits: [number, number][]
  /** Whether the person was told it waits on them, this wait. */
  isWaitTold?: boolean
}

export function newRun(startedAt: number, cwd: string): Run {
  const folder = cwd.split(/[\\/]/).filter(Boolean).pop() ?? ''
  return { startedAt, project: projectOf(cwd), folder: folder.slice(0, 40), kinds: ['other'], kindsFrom: 'pending', waitedMs: 0, steps: 0, todos: new Map(), doneAt: [], subagents: 0, stages: [], tasks: [], stepAt: [], todoAt: [], waits: [] }
}

/** Working time so far: from the message, less what was spent waiting on the person, a wait still going included. */
export function activeNow(run: Run, now: number): number {
  return Math.max(0, now - run.startedAt - run.waitedMs - (run.waitingSince !== undefined ? now - run.waitingSince : 0))
}

/** The todo list after a change, and the working time of each todo newly done. */
export function setTodos(run: Run, next: Map<string, TodoStatus>, now: number): void {
  const before = [...run.todos.values()].filter(s => s === 'completed').length
  run.todos = next
  const after = [...next.values()].filter(s => s === 'completed').length
  const at = activeNow(run, now)
  for (let i = before; i < after; i++) run.doneAt.push(at)
  if (after < before) run.doneAt.length = Math.max(0, after)
  const last = run.todoAt[run.todoAt.length - 1]
  if (last === undefined || last[1] !== after || last[2] !== next.size) run.todoAt.push([Math.round(at), after, next.size])
}

/** A step of the main loop began: its working time, for the answer's timeline. */
export function noteStep(run: Run, now: number): void {
  run.steps += 1
  run.stepAt.push(Math.round(activeNow(run, now)))
}

/** A milestone of the answer's pipeline: a skill, a subagent's type, a workflow, a pipeline command. */
export function reach(run: Run, key: string, now: number): void {
  if (!KEY_PATTERN.test(key) || run.stages.length >= STAGES) return
  run.stages.push({ key, atMs: activeNow(run, now) })
}

/** How long a follow-up on a task's report usually takes, before anything says otherwise. */
const FOLLOW_UP_MS = 40_000
/** A call running this little while past the usual time does not turn `longer than usual` back into time left. */
const QUICK_MS = 15_000

/** A call running now, for the least the answer still needs: how long it usually takes and how long it has run. */
export type Running = { expectedMs?: number; elapsedMs: number; /** The longest of its usual times, where it has a range. */ hiMs?: number }

export type Estimate = {
  state: 'learning' | 'estimate' | 'atLeast' | 'long' | 'waiting'
  activeMs: number
  elapsedMs: number
  /** What is left, low and high, in working time. */
  loMs?: number
  hiMs?: number
  todos?: { done: number; total: number }
  stage?: { at: number; of: number }
  basis?: Basis | 'todos' | 'stages'
  /** The middle of what is left. */
  midMs?: number
  /** From the forecast, and which of its opinions spoke; else the records' percentiles. */
  source?: 'forecast' | 'records'
  by?: string[]
}

/**
 * What answers on this machine took before, as lines for Haiku beside a message: by kind in this project and
 * anywhere, the last few here, and the long commands here. Labels and numbers alone, never a message or a path.
 */
export function historyFor(learned: Learned, history: readonly AnswerRecord[], project: string, commands: readonly { key: string; mid: number }[] = []): string {
  const min = (ms: number): string => `${ms < 600_000 ? (ms / 60_000).toFixed(1) : Math.round(ms / 60_000)} min`
  const lines: string[] = []
  const tail = `@${project}`
  const here = [...learned.groups].filter(([g, r]) => g.startsWith('k:') && g.endsWith(tail) && r.n >= 3).sort((a, b) => b[1].n - a[1].n).slice(0, 8)
  if (here.length > 0) lines.push(`In this project, by kind, usual working time (middle half, answers): ${here.map(([g, r]) => `${g.slice(2, -tail.length)} ${min(r.lo)}–${min(r.hi)} (${r.n})`).join('; ')}`)
  const anywhere = [...learned.groups].filter(([g, r]) => g.startsWith('k:') && !g.includes('@') && r.n >= 3).sort((a, b) => b[1].n - a[1].n).slice(0, 6)
  if (anywhere.length > 0) lines.push(`In every project: ${anywhere.map(([g, r]) => `${g.slice(2)} ${min(r.lo)}–${min(r.hi)} (${r.n})`).join('; ')}`)
  const last = history.filter(r => r.project === project && r.cens !== true).slice(-6)
  if (last.length > 0) lines.push(`The last answers here: ${last.map(r => `${(r.pipeline ?? r.kinds.join('+')).slice(0, 40)} ${min(activeOf(r))}`).join('; ')}`)
  if (commands.length > 0) lines.push(`Commands here usually take: ${commands.map(c => `${c.key.slice(0, 40)} ${min(c.mid)}`).join('; ')}`)
  return lines.length > 0 ? lines.join('\n') : 'No answers on this machine yet.'
}

/** The case the forecast reads of the answer running now. */
export function caseOfRun(run: Run): Case {
  return {
    kinds: run.kinds,
    ...(run.pipeline !== undefined ? { pipeline: run.pipeline } : {}),
    project: run.project,
    ...(run.model !== undefined ? { model: run.model } : {}),
    ...(run.effort !== undefined ? { effort: run.effort } : {}),
    ...(run.len !== undefined ? { len: run.len } : {}),
    ...(run.f !== undefined ? { f: run.f } : {}),
    ...(run.cue !== undefined ? { cue: run.cue } : {}),
  }
}

/** The least the calls running now still need, and at most, where they have a range of usual times. */
function floorsOf(running: readonly Running[]): { floor: number; floorHi: number } {
  const floor = Math.max(0, ...running.map(r => (r.expectedMs !== undefined ? r.expectedMs - r.elapsedMs : 0)))
  return { floor, floorHi: Math.max(floor, ...running.map(r => (r.hiMs !== undefined ? r.hiMs - r.elapsedMs : 0))) }
}

/**
 * The estimate of the answer running now. With a forecast learned, its calibrated time left given the time spent,
 * blended with the model of moments as that has answers behind it, and with the todos or the pipeline's course
 * while it is young; the calls running set the least. Without one, the records' percentiles, as before.
 */
export function estimateOf(run: Run, now: number, learned: Learned, running: readonly Running[]): Estimate {
  const base = estimateByRecords(run, now, learned, running)
  const fc = learned.forecast
  if (fc === undefined || run.kindsFrom === 'pending' || run.reopenedAt !== undefined) return base
  const op = opinionOf(fc, caseOfRun(run))
  if (op === undefined) return base
  const activeMs = base.activeMs
  const whole = leftOf(fc, op.mu, activeMs)
  const sw = snapshotWeight(fc.snapshot)
  const doneCount = [...run.todos.values()].filter(x => x === 'completed').length
  const moment: Moment = { elapsed: activeMs, steps: run.steps, ...(run.todos.size > 0 ? { todos: { done: doneCount, total: run.todos.size, ...(run.doneAt[doneCount - 1] !== undefined ? { lastDoneAt: run.doneAt[doneCount - 1] as number } : {}) } } : {}) }
  let left: { lo: number; mid: number; hi: number } | undefined = whole === 'long' ? undefined : whole
  if (fc.snapshot !== undefined && activeMs > 1_000) {
    const snap = snapshotLeft(fc.snapshot, op.mu, moment, fc.alpha)
    left = left === undefined ? snap : blendLeft(snap, left, sw)
  }
  // The todos and a pipeline's course, where they speak, beside the forecast while the model of moments is young.
  if (left !== undefined && (base.basis === 'todos' || base.basis === 'stages') && base.loMs !== undefined && base.hiMs !== undefined) {
    left = blendLeft({ lo: base.loMs, mid: base.midMs ?? Math.sqrt(base.loMs * base.hiMs), hi: base.hiMs }, left, 0.5 * (1 - sw))
  }
  // Haiku's reading of the todo list, with `todoEstimate`: one more opinion, a quarter of the say.
  if (left !== undefined && run.te !== undefined) {
    const rest = run.te[1] * 60_000 - (activeMs - run.te[0])
    if (rest > 0) left = blendLeft({ lo: rest * 0.6, mid: rest, hi: rest * 1.6 }, left, 0.25 * (1 - sw))
  }
  const { floor, floorHi } = floorsOf(running)
  const waiting = run.waitingSince !== undefined ? ('waiting' as const) : undefined
  const total = run.todos.size
  const todos = total > 0 ? { todos: { done: doneCount, total } } : {}
  const extra = { ...todos, ...(base.stage !== undefined ? { stage: base.stage } : {}), source: 'forecast' as const, by: op.by, ...(base.basis !== undefined ? { basis: base.basis } : {}) }
  if (left === undefined) {
    if (floor >= QUICK_MS) return { state: waiting ?? 'atLeast', activeMs, elapsedMs: base.elapsedMs, loMs: floor, hiMs: floorHi, midMs: floor, ...extra }
    return { state: waiting ?? 'long', activeMs, elapsedMs: base.elapsedMs, ...extra }
  }
  const lo = Math.max(left.lo, floor)
  const hi = Math.max(left.hi, lo, floor > 0 && lo === floor ? floorHi : 0)
  return { state: waiting ?? 'estimate', activeMs, elapsedMs: base.elapsedMs, loMs: lo, hiMs: hi, midMs: Math.min(hi, Math.max(lo, left.mid)), ...extra }
}

/** The estimate from the records' percentiles, the todos and a pipeline's course alone: before a forecast is learned. */
export function estimateByRecords(run: Run, now: number, learned: Learned, running: readonly Running[]): Estimate {
  const activeMs = activeNow(run, now)
  const elapsedMs = Math.max(0, now - run.startedAt)
  const total = [...run.todos.values()].length
  const done = [...run.todos.values()].filter(s => s === 'completed').length
  const todos = total > 0 ? { todos: { done, total } } : {}
  // The least still to come: the calls running now, each against its usual time. Subagents run side by side, so the
  // longest one, not their sum.
  const floor = Math.max(0, ...running.map(r => (r.expectedMs !== undefined ? r.expectedMs - r.elapsedMs : 0)))
  // And at most, where a call has a range of usual times: a thirty-minute suite that has taken 28 to 34.
  const floorHi = Math.max(floor, ...running.map(r => (r.hiMs !== undefined ? r.hiMs - r.elapsedMs : 0)))
  // While the message is still being read, nothing like it is known yet: no starting estimate, rather than one of
  // every answer that would stand for the kinds the message turns out to ask for.
  const prior = run.kindsFrom === 'pending' ? undefined : priorOf(learned, run)
  let lo: number | undefined
  let hi: number | undefined
  let basis: Estimate['basis']
  let stage: Estimate['stage']
  const course = run.pipeline !== undefined ? learned.courses.get(run.pipeline) : undefined
  let reached = -1
  if (course !== undefined) for (let i = 0; i < run.stages.length; i++) if (course.keys[i] === run.stages[i]?.key) reached = i
  if (total > 0) {
    // The todos: their pace so far, blended with the usual pace per todo in this project as more of them are done.
    const usual = learned.perTodo.get(run.project) ?? learned.perTodo.get('')
    // Todos marked done at the very start say nothing of a pace: no time passed for them.
    const doneAtLast = run.doneAt[done - 1] ?? activeMs
    const pace = done > 0 && doneAtLast > 0 ? doneAtLast / done : undefined
    const w = done / total
    const per = pace !== undefined && usual !== undefined ? w * pace + (1 - w) * usual : (pace ?? usual)
    if (per !== undefined && per > 0) {
      const sinceLast = activeMs - (run.doneAt[done - 1] ?? 0)
      // Every todo done, the answer is still being written: a wrap-up of a fraction of a todo, not nothing.
      const left = done === total ? Math.max(5_000, per * 0.25 - Math.min(sinceLast, per * 0.2)) : Math.max(per * (total - done) * 0.2, per * (total - done) - Math.min(sinceLast, per))
      const spread = done === total ? 0.6 : 0.15 + 0.5 * (1 - w)
      lo = left * (1 - spread)
      hi = left * (1 + spread)
      basis = 'todos'
    }
  }
  if (basis === undefined && course !== undefined && reached >= 0 && course.keys.length >= 2) {
    // The pipeline's course: where its stages usually fall, scaled by how this run kept to them so far.
    const at = run.stages[reached]?.atMs ?? 0
    const usualAt = course.at[reached] ?? 0
    const ratio = usualAt > 0 ? Math.min(2, Math.max(0.5, at / usualAt)) : 1
    const left = (course.total - usualAt) * ratio - (activeMs - at)
    // Run past where its course usually ends: the stages say no more, and the kind's own times decide, `longer
    // than usual` among them. The stage reached is still said.
    stage = { at: reached + 1, of: course.keys.length }
    if (left > 0) {
      const spread = 0.1 + 0.4 * (1 - (reached + 1) / course.keys.length)
      lo = left * (1 - spread)
      hi = left * (1 + spread)
      basis = 'stages'
    }
  }
  if (basis === undefined && run.reopenedAt !== undefined) {
    // Taken up again once its task reported back: what is left is a follow-up, not the kind's whole time again.
    const left = Math.max(5_000, FOLLOW_UP_MS - (activeMs - run.reopenedAt))
    lo = left * 0.5
    hi = left * 1.5
    basis = prior?.basis ?? 'all'
  }
  if (basis === undefined && prior !== undefined) {
    // Past the usual time, a model step or a quick call running says nothing new: still longer than usual, rather
    // than a few seconds left that come and go with each step.
    if (prior.hi - activeMs <= 0 && floor < QUICK_MS) return { state: 'long', activeMs, elapsedMs, ...todos, ...(stage !== undefined ? { stage } : {}), basis: prior.basis }
    lo = Math.max(0, prior.lo - activeMs)
    hi = Math.max(0, prior.hi - activeMs)
    basis = prior.basis
  }
  const waiting = run.waitingSince !== undefined ? { state: 'waiting' as const } : undefined
  if (lo === undefined || hi === undefined) {
    if (floor > 0) return { state: waiting?.state ?? 'atLeast', activeMs, elapsedMs, loMs: floor, hiMs: floorHi, ...todos }
    return { state: waiting?.state ?? 'learning', activeMs, elapsedMs, ...todos }
  }
  lo = Math.max(lo, floor)
  hi = Math.max(hi, lo, floor > 0 && lo === floor ? floorHi : 0)
  const midMs = prior !== undefined && basis === prior.basis ? Math.min(hi, Math.max(lo, prior.mid - activeMs)) : Math.sqrt(Math.max(1, lo) * Math.max(1, hi))
  return { state: waiting?.state ?? 'estimate', activeMs, elapsedMs, loMs: lo, hiMs: hi, midMs, ...todos, ...(stage !== undefined ? { stage } : {}), ...(basis !== undefined ? { basis } : {}), source: 'records' }
}

/**
 * The estimate as the pane draws it: the range eased toward a new one over a few seconds, as the working time it
 * ends at, so it does not jump with each step, but at once when it changes by more than half again or its state does.
 */
export function smoothed(run: Run, est: Estimate, now: number): Estimate {
  if (est.loMs === undefined || est.hiMs === undefined || (est.state !== 'estimate' && est.state !== 'atLeast')) {
    run.shown = undefined
    return est
  }
  const endLo = est.activeMs + est.loMs
  const endHi = est.activeMs + est.hiMs
  const was = run.shown
  if (was === undefined || was.state !== est.state || Math.abs(Math.log(endHi / was.hi)) > Math.log(1.5) || Math.abs(Math.log(endLo / Math.max(1, was.lo))) > Math.log(1.5)) {
    run.shown = { lo: endLo, hi: endHi, at: now, state: est.state }
    return est
  }
  const a = 1 - Math.exp(-Math.max(0, now - was.at) / 2_500)
  const ease = (from: number, to: number): number => Math.exp(Math.log(Math.max(1, from)) + a * (Math.log(Math.max(1, to)) - Math.log(Math.max(1, from))))
  const lo = ease(was.lo, endLo)
  const hi = Math.max(lo, ease(was.hi, endHi))
  run.shown = { lo, hi, at: now, state: est.state }
  const loMs = Math.max(0, lo - est.activeMs)
  const hiMs = Math.max(loMs, hi - est.activeMs)
  return { ...est, loMs, hiMs, ...(est.midMs !== undefined ? { midMs: Math.min(hiMs, Math.max(loMs, est.midMs)) } : {}) }
}

/** The record an answer that ran to its end leaves. */
export function recordOf(run: Run, now: number, usdNow?: number, isInterrupted = false, split?: Split): AnswerRecord {
  const usd = usdNow !== undefined && run.usdAtStart !== undefined ? Math.max(0, usdNow - run.usdAtStart) : undefined
  const waitedMs = run.waitedMs + (run.waitingSince !== undefined ? now - run.waitingSince : 0)
  const ms = Math.max(1, now - run.startedAt)
  return {
    at: now,
    kinds: run.kinds.slice(0, MAX_PARTS),
    ...(run.pipeline !== undefined ? { pipeline: run.pipeline } : {}),
    project: run.project,
    ms,
    waitedMs: Math.min(ms, waitedMs),
    steps: run.steps,
    todos: run.todos.size,
    subagents: run.subagents,
    ...(run.pipeline !== undefined && run.stages.length > 0 ? { stages: run.stages.slice(0, STAGES) } : {}),
    ...(run.est !== undefined ? { est: [Math.round(run.est[0]), Math.round(run.est[1])] as [number, number] } : {}),
    ...(usd !== undefined ? { usd: Math.round(usd * 1e6) / 1e6 } : {}),
    ...(run.model !== undefined && LABEL.test(run.model) ? { model: run.model } : {}),
    ...(run.effort !== undefined && LABEL.test(run.effort) ? { effort: run.effort } : {}),
    ...(run.len !== undefined ? { len: run.len } : {}),
    ...(run.f !== undefined ? { f: run.f } : {}),
    ...(run.cue !== undefined ? { cue: run.cue } : {}),
    ...(run.stepAt.length > 0 || run.todoAt.length > 0
      ? { tl: { s: evenly(run.stepAt, TIMELINE_STEPS).map(x => Math.round(x / 100) * 100), ...(run.todoAt.length > 0 ? { t: evenly(run.todoAt, TIMELINE_TODOS) } : {}) } }
      : {}),
    ...(isInterrupted ? { cens: true as const } : {}),
    ...(run.isForecast === true && run.est !== undefined ? { v: 2 as const } : {}),
    ...(run.te !== undefined ? { te: [Math.round(run.te[0]), run.te[1]] as [number, number] } : {}),
    ...(split !== undefined ? { split } : {}),
  }
}

/** How an answer ended, for the pane until the next message: its time and cost, and the first estimate beside them. */
/**
 * A progress bar's fill, as last drawn: how full, at what time on its own clock, and where on it the first estimate
 * ended once it is past (that estimate's end, and the fill there), and where its low end fell once it is past that.
 */
export type Pace = { done: number; at: number; over?: [number, number]; low?: [number, number]; replied?: number }

export type Ended = { tookMs: number; activeMs: number; est?: [number, number]; isHit?: boolean; usd?: number; split?: Split }

export function endedOf(record: AnswerRecord): Ended {
  const activeMs = activeOf(record)
  const mid = record.est === undefined ? undefined : (record.est[0] + record.est[1]) / 2
  return {
    tookMs: record.ms,
    activeMs,
    ...(record.est !== undefined ? { est: record.est } : {}),
    ...(record.est !== undefined && record.v === 2 ? { isHit: activeMs >= record.est[0] && activeMs <= record.est[1] } : mid !== undefined ? { isHit: Math.abs(activeMs - mid) <= HIT_WITHIN * mid } : {}),
    ...(record.usd !== undefined ? { usd: record.usd } : {}),
    ...(record.split !== undefined ? { split: record.split } : {}),
  }
}

/** The pipeline a call makes the answer: a skill, a workflow, or a command the person named as one. */
export function pipelineOf(tool: string, input: Record<string, unknown>, shellKey: string | undefined, pipelines: readonly string[]): string | undefined {
  if (tool === 'Skill' && typeof input.skill === 'string') {
    const name = input.skill.replace(/^\//, '')
    return /^[\w:.-]{1,64}$/.test(name) ? `skill:${name}` : undefined
  }
  if (tool === 'Workflow') {
    const named = typeof input.name === 'string' ? input.name : typeof input.script === 'string' ? /\bname\s*:\s*['"]([\w:.-]{1,64})['"]/.exec(input.script)?.[1] : undefined
    return named !== undefined && /^[\w:.-]{1,64}$/.test(named) ? `workflow:${named}` : 'workflow'
  }
  if (shellKey !== undefined && pipelines.some(p => shellKey === p || shellKey.startsWith(`${p} `))) return `cmd:${shellKey}`
  return undefined
}

/**
 * A milestone a call marks in a pipeline's course: a skill, a subagent by its type, a workflow, or a command the person
 * named as a pipeline. Other calls are too many and too varied to make a course of.
 */
export function milestoneOf(tool: string, input: Record<string, unknown>, key: string | undefined, pipelines: readonly string[]): string | undefined {
  if (tool === 'Agent' || tool === 'Task') return key
  if (tool === 'Skill' || tool === 'Workflow') return pipelineOf(tool, input, undefined, [])
  return pipelineOf(tool, input, key?.startsWith('tool:') === true || key?.startsWith('agent:') === true ? undefined : key, pipelines)
}

// ---- what the module holds ----------------------------------------------------------------------

/** The answer running now and how the last one ended, the records and what they teach. A reload starts it over. */
export const live: {
  run?: Run
  ended?: Ended
  history: AnswerRecord[]
  learned: Learned
  cwd: string
  last?: Run
  reopened?: AnswerRecord
  /** When the answer progress pane was last drawn, and whether it was closed since: the line above the prompt steps aside while it is on screen. */
  paneSeenAt?: number
  isPaneClosed?: boolean
} = { history: [], learned: NOTHING_LEARNED, cwd: '' }

/**
 * A background task of the last answer reported back and Claude takes up its result: that answer reopens, its record
 * taken back, so that it is kept once, from the message to the end of the follow-up. "Run the tests and tell me" is
 * one answer, however long the tests ran after the first reply. A task of an older answer reopens nothing.
 */
export function reopen(task: string, now?: number): Run | undefined {
  const last = live.last
  if (live.run !== undefined || last === undefined || !last.tasks.includes(task)) return undefined
  const kept = live.history[live.history.length - 1]
  if (kept !== undefined && kept.at >= last.startedAt && kept.project === last.project) {
    live.history = live.history.slice(0, -1)
    live.learned = learnAll(live.history)
    // Taken out of the shared history too, when the answer is saved again whole.
    live.reopened = kept
  }
  // The first estimate stays the one that is judged; the time between the reply and the report is the answer's own.
  live.run = last
  live.last = undefined
  live.ended = undefined
  if (now !== undefined) last.reopenedAt = activeNow(last, now)
  return last
}

/**
 * The answer started a task it will wait on, a test suite of thirty minutes: what it can promise has changed, so a
 * first estimate that falls short of the task's end is fixed again at the next drawing. One that already holds it stays.
 */
export function rebase(run: Run, now: number, leftMs: number | undefined): void {
  if (run.est === undefined || leftMs === undefined || !(leftMs > 0)) return
  if (activeNow(run, now) + leftMs > run.est[1]) run.est = undefined
}

/** Fixes the answer's first estimate, of its whole working time, the first time it has one: what accuracy is judged on. */
export function noteFirstEstimate(run: Run, est: Estimate): void {
  if (run.est !== undefined || run.kindsFrom === 'pending' || est.state !== 'estimate' || est.loMs === undefined || est.hiMs === undefined) return
  run.est = [est.activeMs + est.loMs, est.activeMs + est.hiMs]
  run.isForecast = est.source === 'forecast'
}
