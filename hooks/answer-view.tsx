// The answer progress pane's head: how long the answer running now will take, as a bar and in words, what the
// estimate rests on and how right past ones were, and a bar for each long call running. The rows under it are the
// map pane's own, drawn by `pane.tsx`.
import type { EngineInterface, RenderElement, RenderInputOf, RenderSurface } from 'claude-code'

import type { Entry } from '../types'
import { estimateOf, live, noteFirstEstimate, smoothed } from './answer'
import { COVERAGE } from './forecast'
import { activeOf } from './answer'
import type { AnswerRecord, Ended, Estimate, Kind, Learned, Pace, Run, Running, Split } from './answer'
import type { Setup } from './map'
import { quietly } from './board'
import { MOST, barOf, clockOf, progressText } from './progress'
import { contrastOf, glideOf, idOf, inkOf, progressFor, ribbonAlt, rowRibbon, rulesOf, stripesOf } from './silk'
import { limitsNow, usdNow, usdText } from './spend'
import type { Strings } from './text'

export const ANSWER_PANE = 'lot-map-progress'
/** Rows of the log under the head. */
export const ANSWER_ROWS = 12
/** Long calls shown with a bar of their own. */
const RUNNING_BARS = 4
/** A call this quick gets no bar on the head: it would come and go before it could be read. */
const QUICK_CALL_MS = 3_000
/** Background tasks shown under the calls, each with a bar like the answer's when it runs long. */
const BACKGROUND_BARS = 3
/** A background task this long, or expected to take this long, gets a bar like the answer's; a shorter one a row. */
const LONG_TASK_MS = 60_000
/** How long a background task that ended still shows how it went. */
export const ENDED_SHOWN_MS = 10_000
/** Tools that only wait on a background task: while one runs, what the answer waits on is the task, not the wait. */
const WAITS = new Set(['tool:Monitor', 'tool:BashOutput', 'tool:TaskOutput', 'tool:AgentOutputTool', 'sleep'])
const TERMINAL_TASK = 'terminal:'

type PaneInput = { [P in RenderSurface]: RenderInputOf<'Pane', P> }[RenderSurface]
type BandInput = { [P in RenderSurface]: RenderInputOf<'AbovePrompt', P> }[RenderSurface]

/** A span of time as an estimate says it: `40 s`, `3 min`, `1 h 05 min`. Rounded, since it is an estimate. */
export function spanOf(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s < 10 ? Math.max(1, s) : Math.round(s / 5) * 5} s`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`
}

/** A range of times with its unit once where both share it: `28–34 min`, `40 s–2 min`, `~32 min` when both round alike. */
export function spanRangeOf(lo: number, hi: number): string {
  const a = spanOf(lo)
  const b = spanOf(hi)
  if (a === b) return `~${a}`
  const unit = (x: string): string | undefined => (x.includes(' h ') ? undefined : /\d (s|min)$/.exec(x)?.[1])
  const u = unit(a)
  return u !== undefined && u === unit(b) ? `${a.slice(0, -(u.length + 1))}–${b}` : `${a}–${b}`
}

/**
 * The calls running now that the answer waits on, for the least it still needs: any with a usual time, model steps
 * among them, and the answer's own background tasks of a kind that ends, a test suite, a build, a subagent, whose
 * result it will take up. Not messages; not another answer's tasks; and not a server or a watcher, whose two hours
 * would hold the answer up for as long. While such a task runs, a call that only waits on it counts for nothing.
 */
export function runningOf(entries: readonly Entry[], now: number, tasks: readonly string[] = []): Running[] {
  const own = new Set(tasks)
  const running = entries.filter(x => x.status === 'run' && x.key !== undefined && x.station !== 'you')
  // A Terminal panel command reports back to no one: the answer never takes up its result, so never waits on it.
  const waited = running.filter(x => x.task !== undefined && own.has(x.task) && x.openEnded !== true && !x.task.startsWith(TERMINAL_TASK))
  return running
    .filter(x => (x.task === undefined ? !(waited.length > 0 && WAITS.has(x.key as string)) : waited.includes(x)))
    .map(x => ({ ...(x.expectedMs !== undefined ? { expectedMs: x.expectedMs } : {}), ...(x.usual !== undefined && x.expectedMs !== undefined && x.usual.hi > x.expectedMs ? { hiMs: x.usual.hi } : {}), elapsedMs: Math.max(0, now - x.startedAt) }))
}

/**
 * The calls running now with a bar on the head, the newest `RUNNING_BARS`, and how many more run. Not background
 * tasks, which have their place below, nor the steps and calls of a subagent sent to the background, which its own
 * bar there stands for; nor a quick call, under three seconds and not one that usually takes ten, whose bar would
 * only flicker.
 */
export function callsOf(entries: readonly Entry[], now = Number.POSITIVE_INFINITY): { shown: Entry[]; more: number } {
  const behind = new Set(entries.filter(x => x.status === 'run' && x.task !== undefined).map(x => x.task as string))
  const calls = entries.filter(
    x =>
      x.status === 'run' &&
      x.key !== undefined &&
      x.station !== 'you' &&
      x.task === undefined &&
      !(x.agentId !== undefined && behind.has(x.agentId)) &&
      (now - x.startedAt >= QUICK_CALL_MS || (x.expectedMs ?? 0) >= 10_000),
  )
  const shown = calls.slice(-RUNNING_BARS)
  return { shown, more: calls.length - shown.length }
}

/** The last answer's background tasks still running that it will take up once they report back. */
export function pendingOf(entries: readonly Entry[], tasks: readonly string[], now = Number.NEGATIVE_INFINITY): number {
  return pendingWorkOf(entries, tasks, now).length
}

/** A task the answer waits on after its reply: its name, how long it has run, and its usual time, where it has one. */
export type PendingTask = { label: string; elapsedMs: number; expectedMs?: number; loMs?: number; hiMs?: number }

/**
 * How long a task the answer waits on can run before the pane stops waiting on it: three times its usual time, and
 * at least half an hour past it; two hours for one never run before. A task killed outside Claude never reports
 * back, and the pane must not say it waits on it for the rest of the session. Past this it is only still running.
 */
export function waitLimitOf(expectedMs: number | undefined): number {
  return expectedMs !== undefined && expectedMs > 0 ? Math.max(3 * expectedMs, expectedMs + 30 * 60_000) : 2 * 60 * 60_000
}

/**
 * The last answer's tasks it will take up once they report back: of a kind that ends, not a Terminal panel command,
 * and not past the limit of how long the pane waits on one. The longest first.
 */
export function pendingWorkOf(entries: readonly Entry[], tasks: readonly string[], now: number): PendingTask[] {
  const own = new Set(tasks)
  return entries
    .filter(x => x.status === 'run' && x.task !== undefined && own.has(x.task) && x.openEnded !== true && !x.task.startsWith(TERMINAL_TASK))
    .map(x => ({ x, elapsedMs: Math.max(0, now - x.startedAt) }))
    .filter(({ x, elapsedMs }) => !Number.isFinite(now) || elapsedMs <= waitLimitOf(x.expectedMs))
    .map(({ x, elapsedMs }) => ({
      label: x.label,
      elapsedMs,
      ...(x.expectedMs !== undefined && x.expectedMs > 0 ? { expectedMs: x.expectedMs } : {}),
      ...(x.usual !== undefined ? { loMs: x.usual.lo, hiMs: x.usual.hi } : {}),
    }))
    .sort((a, b) => (b.expectedMs ?? Number.POSITIVE_INFINITY) - b.elapsedMs - ((a.expectedMs ?? Number.POSITIVE_INFINITY) - a.elapsedMs))
}

/**
 * The last answer's tasks still running that it does not wait on: a server or a watcher, a Terminal panel command,
 * or one past the limit of the wait. Said after `Done`, so it is not read as everything having stopped.
 */
export function stillRunningOf(entries: readonly Entry[], tasks: readonly string[], now: number): string[] {
  const own = new Set(tasks)
  const waited = new Set(pendingWorkOf(entries, tasks, now).map(p => p.label))
  return entries.filter(x => x.status === 'run' && x.task !== undefined && own.has(x.task) && !waited.has(x.label)).map(x => x.label)
}

/** One background task as the pane shows it: its name, how it goes, for how long, on what that rests, and a bar. */
export type TaskLines = {
  id: string
  label: string
  status: string
  elapsed: string
  basis: string
  isLong: boolean
  isFailed: boolean
  bar: AnswerLines['bar']
}

/** The background tasks to show, running ones first, then those that ended a moment ago; and how many more run. */
export function tasksOf(entries: readonly Entry[], now: number, shownMs = ENDED_SHOWN_MS): { shown: Entry[]; more: number } {
  const running = entries.filter(x => x.status === 'run' && x.task !== undefined)
  // One that ended shows how for a moment, if it was long enough to have had a bar; a short one is in the log.
  const ended = entries.filter(
    x => x.status !== 'run' && x.task !== undefined && x.stopped !== true && x.endedAt !== undefined && now - x.endedAt <= shownMs && (x.endedAt - x.startedAt >= LONG_TASK_MS || (x.expectedMs ?? 0) >= LONG_TASK_MS),
  )
  const all = [...running, ...ended]
  return { shown: all.slice(0, BACKGROUND_BARS), more: Math.max(0, running.length - Math.min(BACKGROUND_BARS, running.length)) }
}

/** How a background task stands: against its usual time in this project or anywhere, or as one with no end to expect. */
export function taskLines(x: Entry, entries: readonly Entry[], now: number, t: Strings, folder: string): TaskLines {
  const ranMs = Math.max(0, (x.endedAt ?? now) - x.startedAt)
  const expected = x.expectedMs !== undefined && x.expectedMs > 0 ? x.expectedMs : undefined
  const isRunning = x.status === 'run'
  // A subagent in the background: its newest step, where its own calls would be.
  const steps = entries.filter(s => s.agentId !== undefined && s.agentId === x.task && s.station === 'model').length
  const usual =
    x.usual !== undefined && expected !== undefined
      ? t.answer.usual(spanOf(x.usual.lo) === spanOf(x.usual.hi) ? `~${spanOf(expected)}` : spanRangeOf(x.usual.lo, x.usual.hi), x.usual.isHere ? folder : '')
      : expected !== undefined
        ? t.answer.usual(`~${spanOf(expected)}`, '')
        : ''
  const basis = [
    ...(x.station === 'agents' ? [t.subagent, ...(steps > 0 ? [t.step(steps)] : [])] : []),
    ...(x.task?.startsWith(TERMINAL_TASK) === true ? [t.answer.inTerminal] : []),
    x.openEnded === true ? t.answer.noEnd : expected === undefined ? t.answer.firstRun : usual,
  ]
    .filter(Boolean)
    .join(' · ')
  const isLong = x.openEnded === true || (expected ?? 0) >= LONG_TASK_MS || ranMs >= LONG_TASK_MS
  // Its usual range: the shortest and longest of its runs, the expected time inside it. Late is past the longest, as an
  // answer is late only past its estimate's high end; past the middle it is still within its usual time.
  const lo = expected === undefined ? 0 : Math.min(expected, x.usual?.lo ?? expected)
  const hi = expected === undefined ? 0 : Math.max(expected, x.usual?.hi ?? expected)
  if (!isRunning) {
    const isFailed = x.status === 'err' || x.status === 'block'
    const estimatedAt = !isFailed && expected !== undefined && ranMs > hi ? { estimatedAt: hi / ranMs } : {}
    return {
      id: x.id,
      label: x.label,
      status: isFailed ? t.answer.failedAfter(clockOf(ranMs)) : t.answer.doneIn(clockOf(ranMs)),
      elapsed: '',
      basis,
      isLong,
      isFailed,
      bar: isFailed ? { done: expected !== undefined ? Math.min(1, ranMs / expected) : 1, from: 1, to: 1, tone: 'err' } : { done: 1, from: 1, to: 1, tone: 'done', ...estimatedAt },
    }
  }
  const elapsed = clockOf(ranMs)
  if (x.openEnded === true) return { id: x.id, label: x.label, status: t.answer.running, elapsed, basis, isLong, isFailed: false, bar: { done: 0, from: 0, to: 0, tone: 'idle' } }
  if (expected === undefined) return { id: x.id, label: x.label, status: t.answer.running, elapsed, basis, isLong, isFailed: false, bar: { done: 0, from: 0, to: 0, tone: 'none' } }
  if (ranMs > hi) {
    // Past its usual time: the fill holds short of full until the task reports back, a line where its longest run
    // ended, and the time past it in the second colour.
    return { id: x.id, label: x.label, status: t.answer.pastUsual(spanOf(ranMs - hi)), elapsed, basis, isLong, isFailed: false, bar: { done: MOST, from: MOST, to: MOST, tone: 'long', estimatedAt: (hi / ranMs) * MOST } }
  }
  // The bar is time, as the answer's: the run so far fills it, to its longest usual run, and the bracket under it is
  // when its usual runs ended. The scale is fixed, so the bracket stays put: past its low end it is under the fill,
  // and the task is within its usual time. Past the middle, it may end any moment.
  const isWithin = ranMs >= lo
  return {
    id: x.id,
    label: x.label,
    status: ranMs < expected ? t.answer.leftOne(spanOf(expected - ranMs)) : t.answer.anyMoment(spanOf(hi - ranMs)),
    elapsed: isWithin ? `${elapsed} · ${t.answer.withinUsual}` : elapsed,
    basis,
    isLong,
    isFailed: false,
    bar: { done: Math.min(MOST, ranMs / hi), from: lo / hi, to: 1, tone: 'run' },
  }
}

/**
 * The bar's fill, moved on from where it was last drawn. The bar's far end is always the high end of what is left, so
 * a fill drawn as time over (time + what is left) would stand still, or have to go back, each time the estimate grows:
 * forty seconds left becoming three minutes froze it for minutes. Instead the fill keeps what it showed and spends the
 * rest of the bar over the time left now: `dt` more of it takes `dt / (dt + left)` of what is unfilled. An estimate
 * that grows slows it, one that shrinks speeds it, a right one fills it at an even pace, and it never goes back. The
 * first drawing, or a clock that went back, starts it over as plain time over the whole.
 */
export function paced(prev: Pace | undefined, at: number, left: number): Pace {
  if (prev === undefined || at < prev.at) return { done: Math.min(MOST, at / Math.max(1, at + left)), at }
  const dt = at - prev.at
  if (dt === 0) return prev
  return { ...prev, done: Math.min(MOST, prev.done + ((1 - prev.done) * dt) / (dt + Math.max(0, left))), at }
}

/** Where a moment already passed, `t`, fell on a paced bar between two drawings of it. */
function placed(prev: Pace | undefined, next: Pace, t: number, left: number): number {
  // A first drawing, or one started over: the bar is plain time over the whole.
  if (prev === undefined || next.at <= prev.at) return Math.min(next.done, t / Math.max(1, next.at + left))
  if (t <= prev.at) return prev.done
  return prev.done + (next.done - prev.done) * Math.min(1, (t - prev.at) / (next.at - prev.at))
}

/** The bar after the reply, paced as the answer's is: kept for the reply it goes on from. */
let repliedPace: { key: string; pace: Pace } | undefined

/** The kinds as the pane names them, each once, in the order asked. */
function kindsText(kinds: readonly Kind[], t: Strings): string {
  return [...new Set(kinds)].map(k => t.answer.kinds[k]).join(' + ')
}

/** A pipeline's key as the pane shows it: `skill:pr:self-review` is `/pr:self-review`. */
function pipelineText(pipeline: string): string {
  return pipeline.startsWith('skill:') ? `/${pipeline.slice(6)}` : pipeline.replace(/^(workflow|cmd):/, '')
}

export type AnswerLines = {
  /** What is left, or how it ended: the line in large type. */
  status: string
  /** How long it has run, or took. */
  elapsed: string
  /** What the estimate rests on: todos, a stage, the kinds, the pipeline, the folder. */
  basis: string
  /** How right past estimates were, or how many answers it has learned from. */
  accuracy: string
  /** What the answer cost so far and will likely cost at the end, or what it cost: an estimate, said so. */
  cost: string
  /** The fullest rate-limit window, where the account has any, and whether it is nearly full. */
  limit: string
  isLimitHigh: boolean
  /** Where the bar's fill ends and its band of what is left starts and ends, 0 to 1 of the bar; tone of the fill. */
  bar: { done: number; from: number; to: number; tone: 'run' | 'long' | 'wait' | 'done' | 'err' | 'none' | 'idle'; estimatedAt?: number; repliedAt?: number }
}

/**
 * How right the estimates have been: once the forecast speaks, how often its ranges held, of the answers shown one
 * or, before ten of those, of the answers it was replayed on unseen; before it, the records' old measure.
 */
function accuracyOf(learned: Learned, t: Strings): string {
  const aim = Math.round(COVERAGE * 100)
  const cal = learned.calibration
  if (cal !== undefined && cal.n >= 10) return t.answer.held(Math.round((cal.held / cal.n) * 100), cal.n, aim)
  const check = learned.forecast?.check
  if (check !== undefined && check.n >= 10) return t.answer.held(Math.round((check.held / check.n) * 100), check.n, aim)
  return learned.accuracy.n > 0 ? t.answer.accuracy(Math.round((learned.accuracy.hits / learned.accuracy.n) * 100), learned.accuracy.n) : t.answer.learningFrom(learned.total)
}

/** What the session's estimated cost and its rate-limit windows stand at, and the answers before, for the head. */
export type Money = {
  usd?: number
  isUnknownPrice?: boolean
  limits?: readonly { kind: string; percentUsed: number }[]
  /** The last answer kept, and today's answers on this machine's clock: how many, and what they cost. */
  recent?: { last?: AnswerRecord; today: number; todayUsd: number }
  /** The answer's own background tasks still running after its reply, of a kind that ends: it goes on once they report back. */
  pending?: number
  /** Those tasks, the longest first, and how long ago the message came: what the bar keeps going toward. */
  pendingWork?: { tasks: readonly PendingTask[]; sinceMs: number; startedAt: number }
  /** Its tasks still running that it does not wait on: a server, a watcher, a Terminal panel command. */
  stillRunning?: readonly string[]
}

/** A rate-limit window this full is said in the warning colour. Below it, the fullest window is said quietly. */
export const LIMIT_SHOWN = 80

/** The last answer and today's, from the records, for the head at rest: they outlast a restart. */
export function recentOf(history: readonly AnswerRecord[], now: number): NonNullable<Money['recent']> {
  const day = new Date(now).toDateString()
  const today = history.filter(r => new Date(r.at).toDateString() === day)
  const last = history[history.length - 1]
  return { ...(last !== undefined ? { last } : {}), today: today.length, todayUsd: today.reduce((sum, r) => sum + (r.usd ?? 0), 0) }
}

/** A time of day on the machine's own clock and in its own way: `2:45 PM`, `14:45`. */
export function clockTimeOf(ms: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(ms))
  } catch {
    return new Date(ms).toISOString().slice(11, 16)
  }
}

/**
 * The head after Claude replied while tasks it waits on still run. The bar is the whole answer's time: the part to
 * the reply, a mark where it replied, and the rest toward when the longest task should end, with its usual range
 * outlined. A task never run before has no end to give: the bar glides. One past its usual time is striped past it,
 * with the sheen still moving, so it never reads as frozen.
 */
function repliedLines(ended: Ended, work: NonNullable<Money['pendingWork']>, t: Strings): Pick<AnswerLines, 'status' | 'elapsed' | 'basis' | 'bar'> {
  const lead = work.tasks[0] as PendingTask
  const status = t.answer.replied(clockOf(ended.tookMs))
  const which = work.tasks.length === 1 ? t.answer.waitingOn(lead.label) : t.answer.waitingOnMany(work.tasks.length)
  const since = Math.max(1, work.sinceMs)
  const elapsed = t.answer.elapsed(clockOf(since))
  const repliedAt = Math.min(since, ended.tookMs)
  // Any task without a usual time leaves the end unknown: the bar is indeterminate, as Apple asks of one.
  if (work.tasks.some(x => x.expectedMs === undefined)) {
    return { status, elapsed, basis: `${which} · ${t.answer.firstRun}`, bar: { done: 0, from: 0, to: 0, tone: 'none' } }
  }
  const left = Math.max(...work.tasks.map(x => (x.expectedMs as number) - x.elapsedMs))
  const highest = Math.max(...work.tasks.map(x => Math.max(x.expectedMs as number, x.hiMs ?? 0) - x.elapsedMs))
  if (highest <= 0) {
    // Past its usual time, its longest run: striped past where it should have ended, and still moving.
    const over = Math.min(...work.tasks.map(x => x.elapsedMs - Math.max(x.expectedMs as number, x.hiMs ?? 0)))
    return { status, elapsed, basis: `${which} · ${t.answer.longer}`, bar: { done: 1, from: 1, to: 1, tone: 'long', estimatedAt: Math.max(0, Math.min(1, (since - over) / since)) } }
  }
  const lo = Math.max(0, ...work.tasks.map(x => (x.loMs ?? (x.expectedMs as number)) - x.elapsedMs))
  const hi = Math.max(left, highest)
  // Paced, so a task that starts late or runs slow slows the fill instead of freezing it; the reply's mark is placed
  // once, where the bar first put it.
  const key = `${work.startedAt}|${ended.tookMs}`
  const prev = repliedPace?.key === key ? repliedPace.pace : undefined
  const next = paced(prev, since, hi)
  const placedReply = next.replied !== undefined ? next : { ...next, replied: placed(prev, next, repliedAt, hi) }
  // Every task past the low end of its usual time: the bracket starts where the last of them passed it, under the
  // fill, so the fill is seen inside the range it should end in.
  const isWithin = lo === 0
  const crossed = since - Math.min(...work.tasks.map(x => x.elapsedMs - (x.loMs ?? (x.expectedMs as number))))
  const pace = !isWithin ? { ...placedReply, low: undefined } : placedReply.low !== undefined ? placedReply : { ...placedReply, low: [crossed, placed(prev, next, crossed, hi)] as [number, number] }
  repliedPace = { key, pace }
  const done = pace.done
  const end = clockTimeOf(work.startedAt + since + Math.max(0, left))
  return {
    status,
    elapsed: `${elapsed} · ${isWithin ? t.answer.within : t.answer.endsAround(end)}`,
    basis: `${which} · ${left > 0 ? t.answer.leftOne(spanOf(left)) : t.answer.anyMoment(spanOf(hi))}`,
    bar: { done, from: pace.low !== undefined ? Math.min(done, pace.low[1]) : done + ((1 - done) * lo) / hi, to: 1, tone: 'run', repliedAt: pace.replied ?? 0 },
  }
}

/** A line's first letter capitalized, as every line of the head starts: `About 3–5 min left`, `Done in 1:30`. */
export const capitalized = (text: string): string => (text === '' ? text : text.charAt(0).toLocaleUpperCase() + text.slice(1))

/** A range of times as its two ends, the unit once where they share it: `3`, `5 min`. */
export function spanPair(lo: number, hi: number): [string, string] {
  const a = spanOf(lo)
  const b = spanOf(hi)
  const unit = (x: string): string | undefined => (x.includes(' h ') ? undefined : /\d (s|min)$/.exec(x)?.[1])
  const u = unit(a)
  return u !== undefined && u === unit(b) ? [a.slice(0, -(u.length + 1)), b] : [a, b]
}

/** The head's words and bar, for the answer running now, the one that just ended, or none, each line capitalized. */
export function answerLines(run: Run | undefined, ended: Ended | undefined, est: Estimate | undefined, learned: Learned, t: Strings, money: Money = {}): AnswerLines {
  const lines = linesOf(run, ended, est, learned, t, money)
  return { ...lines, status: capitalized(lines.status), basis: capitalized(lines.basis), accuracy: capitalized(lines.accuracy), cost: capitalized(lines.cost), limit: capitalized(lines.limit) }
}

function linesOf(run: Run | undefined, ended: Ended | undefined, est: Estimate | undefined, learned: Learned, t: Strings, money: Money = {}): AnswerLines {
  const accuracy = accuracyOf(learned, t)
  const fullest = [...(money.limits ?? [])].sort((a, b) => b.percentUsed - a.percentUsed)[0]
  const limit = fullest !== undefined ? t.answer.limit(fullest.kind.replace(/_/g, ' '), Math.round(fullest.percentUsed)) : ''
  const isLimitHigh = fullest !== undefined && fullest.percentUsed >= LIMIT_SHOWN
  const mark = money.isUnknownPrice === true ? '≈' : ''
  // Always at the end of the cost line: the whole session so far and, at rest, today's answers.
  const session = money.usd !== undefined ? [t.answer.session(`${mark}${usdText(money.usd)}`)] : []
  const today = money.recent !== undefined && money.recent.today > 0 ? [t.answer.today(money.recent.today, usdText(money.recent.todayUsd))] : []
  // Every figure here is Claude Code's own estimate, as `/cost` gives it; `≈` marks one that is rougher still.
  const withEst = (parts: string[]): string => parts.join(' · ')
  if (run === undefined || est === undefined) {
    if (ended === undefined) {
      const last = money.recent?.last
      const basis = last !== undefined ? t.answer.last([last.pipeline !== undefined ? pipelineText(last.pipeline) : kindsText(last.kinds, t), clockOf(last.ms), ...(last.usd !== undefined ? [usdText(last.usd)] : [])].join(' · ')) : ''
      return { status: t.answer.idle, elapsed: '', basis, accuracy, cost: withEst([...session, ...today]), limit, isLimitHigh, bar: { done: 0, from: 0, to: 0, tone: 'idle' } }
    }
    // Replied, while tasks it started still run: it goes on once they report back, so it is not judged yet, and its
    // bar keeps going toward when the longest of them should end. A full bar would say it is done.
    const work = money.pendingWork
    if (work !== undefined && work.tasks.length > 0) {
      const cost = withEst([...(ended.usd !== undefined ? [`${mark}${usdText(ended.usd)}`] : []), ...session, ...today])
      return { ...repliedLines(ended, work, t), accuracy, cost, limit, isLimitHigh }
    }
    if ((money.pending ?? 0) > 0) {
      return { status: t.answer.replied(clockOf(ended.tookMs)), elapsed: '', basis: t.answer.background(money.pending ?? 0), accuracy, cost: withEst([...(ended.usd !== undefined ? [`${mark}${usdText(ended.usd)}`] : []), ...session, ...today]), limit, isLimitHigh, bar: { done: 0, from: 0, to: 0, tone: 'none' } }
    }
    const was = ended.est !== undefined ? `${t.answer.estimateWas(...spanPair(ended.est[0], ended.est[1]))} ${ended.isHit === true ? '✓' : '✗'}` : t.answer.noEstimate
    const cost = withEst([...(ended.usd !== undefined ? [`${mark}${usdText(ended.usd)}`] : []), ...session, ...today])
    // One that took longer than its first estimate shows where that estimate ended, and the time past it.
    const estimatedAt = ended.est !== undefined && ended.activeMs > ended.est[1] ? ended.est[1] / ended.activeMs : undefined
    // Done, and what of it still runs without the answer waiting on it, so `Done` is not read as all stopped.
    const still = money.stillRunning ?? []
    const stillText = still.length === 0 ? '' : ` · ${still.length === 1 ? t.answer.stillRunning(still[0] as string) : t.answer.stillRunningMany(still.length)}`
    return { status: t.answer.doneIn(clockOf(ended.tookMs)), elapsed: '', basis: `${was}${stillText}`, accuracy, cost, limit, isLimitHigh, bar: { done: 1, from: 1, to: 1, tone: 'done', ...(estimatedAt !== undefined ? { estimatedAt } : {}) } }
  }
  // What the answer cost so far, and at the pace it spends, what it will likely cost when the estimate says it ends.
  const soFar = money.usd !== undefined && run.usdAtStart !== undefined ? Math.max(0, money.usd - run.usdAtStart) : undefined
  const projected =
    soFar !== undefined && soFar > 0 && est.activeMs >= 15_000 && est.state === 'estimate' && est.loMs !== undefined && est.hiMs !== undefined
      ? t.answer.atEnd(`${mark}${usdText((soFar / est.activeMs) * (est.activeMs + est.loMs))}`, usdText((soFar / est.activeMs) * (est.activeMs + est.hiMs)))
      : undefined
  const cost = withEst([...(soFar !== undefined ? [t.answer.soFar(`${mark}${usdText(soFar)}`)] : []), ...(projected !== undefined ? [projected] : []), ...session])
  const lo = est.loMs ?? 0
  const hi = est.hiMs ?? 0
  // A low end of a few seconds says nothing a person can use: the high end alone, `about 15 s left`.
  const left = spanOf(lo) === spanOf(hi) || lo < 5_000 ? t.answer.leftOne(spanOf(hi)) : t.answer.left(...spanPair(lo, hi))
  const status =
    est.state === 'waiting'
      ? t.answer.waiting
      : est.state === 'long'
        ? t.answer.longer
        : est.state === 'atLeast'
          ? t.answer.atLeast(spanOf(lo))
          : est.state === 'estimate'
            ? left
            : run.kindsFrom === 'pending'
              ? t.answer.reading
              : t.answer.learning
  const basis = [
    ...(est.todos !== undefined ? [t.answer.todos(est.todos.done, est.todos.total)] : []),
    ...(est.stage !== undefined ? [t.answer.stage(est.stage.at, est.stage.of)] : []),
    ...(run.kindsFrom !== 'pending' ? [run.pipeline !== undefined ? pipelineText(run.pipeline) : kindsText(run.kinds, t)] : []),
    ...(run.folder !== '' ? [run.folder] : []),
  ].join(' · ')
  // The bar is time: what has run fills it, its far end is the high end of what is left, and the bracket under it is
  // when the answer should end, low to high. A narrow bracket is a sure estimate. The fill is paced (see `paced`), so
  // it keeps moving as the estimate changes and never goes back. Past the high end of the first estimate a line marks
  // where it ended and the fill past it is striped; past the usual time with nothing left to go on, the bracket is gone.
  const estimateLow = run.est?.[0]
  const estimateEnd = run.est?.[1]
  const isOver = estimateEnd !== undefined && est.activeMs > estimateEnd
  const isPaced = (est.state === 'estimate' || est.state === 'atLeast' || est.state === 'waiting') && hi > 0
  let pace: Pace | undefined
  if (isPaced) {
    const prev = run.pace
    const next = paced(prev, est.activeMs, hi)
    // Where the first estimate ended, placed once, when the fill first passed it; a new first estimate places it anew.
    const over: [number, number] | undefined = !isOver ? undefined : next.over?.[0] === estimateEnd ? next.over : [estimateEnd, placed(prev, next, estimateEnd, hi)]
    // And where its low end fell, once the fill passed that.
    const low: [number, number] | undefined = estimateLow === undefined || est.activeMs < estimateLow ? undefined : next.low?.[0] === estimateLow ? next.low : [estimateLow, placed(prev, next, estimateLow, hi)]
    pace = { done: next.done, at: next.at, ...(over !== undefined ? { over } : {}), ...(low !== undefined ? { low } : {}) }
    run.pace = pace
  }
  // Within the estimate: past the first estimate's low end, short of its high end, and the forecast's own low end still
  // inside it. One that grew past it, a long task started, is not within, whatever the clock passed: the bracket stays
  // ahead of the fill and the head says how long is left.
  const isWithin = pace?.low !== undefined && est.state === 'estimate' && !isOver && estimateEnd !== undefined && est.activeMs + lo <= estimateEnd
  const estimatedAt = est.state === 'long' ? (isOver && est.activeMs > 0 ? { estimatedAt: estimateEnd / est.activeMs } : {}) : pace?.over !== undefined ? { estimatedAt: pace.over[1] } : {}
  const filled = pace?.done ?? 0
  const bar =
    est.state === 'long'
      ? { done: 1, from: 1, to: 1, tone: 'long' as const, ...estimatedAt }
      : pace !== undefined
        ? { done: filled, from: isWithin && pace.low !== undefined ? Math.min(filled, pace.low[1]) : filled + ((1 - filled) * Math.min(lo, hi)) / hi, to: 1, tone: est.state === 'waiting' ? ('wait' as const) : ('run' as const), ...estimatedAt }
        : { done: 0, from: 0, to: 0, tone: est.state === 'waiting' ? ('wait' as const) : ('none' as const) }
  const elapsed = t.answer.elapsed(clockOf(est.elapsedMs))
  // When it should be done, on the clock, as Maps says when you arrive: from the middle of what is left.
  const mid = est.midMs ?? (est.loMs !== undefined && est.hiMs !== undefined ? Math.sqrt(Math.max(1, est.loMs) * Math.max(1, est.hiMs)) : undefined)
  const around = isWithin ? ` · ${t.answer.within}` : est.state === 'estimate' && mid !== undefined && !isOver ? ` · ${t.answer.endsAround(clockTimeOf(run.startedAt + est.elapsedMs + mid))}` : ''
  // Within the estimate with only seconds to its least: it may end any moment, and the most it may still take.
  const said = isWithin && lo < 5_000 ? t.answer.anyMoment(spanOf(hi)) : status
  return { status: said, elapsed: isOver ? `${elapsed} · ${t.answer.over(spanOf(est.activeMs - estimateEnd))}` : `${elapsed}${around}`, basis, accuracy, cost, limit, isLimitHigh, bar }
}

const AW = 400
/** The bar's height: a mark's room above the track, the track, and the bracket's room below it. */
const AH = 18
const AY = 4
const AT = 8

/**
 * The head's bar as SVG markup, or nothing at rest: a progress bar is there only while something runs.
 *
 * - Its fill is the time run so far, in the bar's own color, legible on its track in either appearance. The track
 *   shows progress and nothing else.
 * - The range it should end in is a bracket under the track, its ends turned up, as a dimension is marked on a
 *   drawing: a span, not a second bar, and read by its shape, not a tint.
 * - Time past the first estimate is striped as well as amber, after a line where the estimate ended.
 * - Past the usual time with no end in sight, a segment keeps gliding over it, so it never looks finished or frozen.
 * - Every motion follows the system's Reduce Motion, and Increase Contrast gives the track an edge.
 */
export function answerBar(bar: AnswerLines['bar'], setup: Pick<Setup, 'theme' | 'colors' | 'motion'>, clip = 'ab'): string {
  if (bar.tone === 'idle') return ''
  const k = inkOf(setup)
  const r = AT / 2
  const n1 = (v: number): string => (Math.round(v * 10) / 10).toString()
  const id = `${clip}${idOf(bar.tone, bar.done, bar.from, bar.to, bar.estimatedAt ?? '')}`
  const defs: string[] = []
  const rect = (x: number, w: number, fill: string): string => (w <= 0 ? '' : `<rect x="${n1(x)}" y="${AY}" width="${n1(Math.max(w, AT))}" height="${AT}" rx="${r}" fill="${fill}"/>`)
  let body = `${contrastOf(id)}<rect class="${id}t" x="0" y="${AY}" width="${AW}" height="${AT}" rx="${r}" fill="${k.track}" stroke="${k.text}" stroke-opacity="0" stroke-width="1"/>`
  const ink = bar.tone === 'done' ? k.ok : bar.tone === 'err' ? k.red : bar.tone === 'wait' ? k.sub : k.bar
  if (bar.tone === 'none') return svgOf(body + glideOf(0, AY, AW * 0.2, AT, AW * 0.8, 4, k.bar, 0.85, setup.motion))
  // The range the answer should end in: a bracket under the track, from its low end to its high end, its ends turned
  // up toward the track.
  // On what has finished, a past estimate or a call that failed, the bracket is grey: amber is for what runs.
  if ((bar.tone === 'run' || bar.tone === 'wait' || bar.tone === 'done' || bar.tone === 'err') && bar.to - bar.from > 0.004) {
    const x1 = Math.max(0.75, AW * bar.from)
    const x2 = Math.min(AW - 0.75, AW * Math.min(1, bar.to))
    const top = AY + AT + 1.5
    const foot = AH - 1.25
    body += `<path class="${id}m" d="M${n1(x1)} ${n1(top)}V${n1(foot)}H${n1(x2)}V${n1(top)}" fill="none" stroke="${bar.tone === 'done' || bar.tone === 'err' ? k.sub : ink}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>`
  }
  const end = AW * Math.min(1, bar.done)
  const at = bar.estimatedAt !== undefined ? AW * Math.min(1, bar.estimatedAt) : bar.tone === 'long' ? 0 : undefined
  if (at === undefined) body += rect(0, end, ink)
  else {
    // Before the estimate ended, the fill; after it, stripes: amber while it runs, muted once it is done.
    const over = stripesOf(bar.tone === 'done' ? k.lateDone : k.late)
    defs.push(over.def)
    const clipId = `${id}c`
    body +=
      `<clipPath id="${clipId}"><rect x="0" y="${AY}" width="${n1(Math.max(end, AT))}" height="${AT}" rx="${r}"/></clipPath>` +
      `<g clip-path="url(#${clipId})"><rect x="0" y="${AY}" width="${n1(at)}" height="${AT}" fill="${bar.tone === 'long' ? k.bar : ink}"/><rect x="${n1(at)}" y="${AY}" width="${n1(Math.max(0, end - at))}" height="${AT}" fill="url(#${over.id})"/></g>` +
      (at > 0 ? `<rect class="${id}m" x="${n1(Math.max(0, at - 0.75))}" y="${AY - 2}" width="1.5" height="${AT + 4}" fill="${k.text}"/>` : '')
  }
  // Where Claude replied, on a bar that goes on toward its tasks' end: a short mark above the track, not a line
  // through it, so it is not read as the end of an estimate, and clear of the bracket below.
  if (bar.repliedAt !== undefined && bar.repliedAt > 0 && bar.repliedAt < 1) {
    const x = AW * bar.repliedAt
    body += `<rect class="${id}m" x="${n1(Math.max(0, x - 0.75))}" y="0" width="1.5" height="${AY - 0.5}" fill="${k.text}"/>`
  }
  // Where the fill can only creep, past the usual time, past the first estimate or near its end: a lighter segment
  // keeps moving over it, so the bar never reads as done or stuck. A sheen of white, lighter than the fill in either
  // appearance; still under Reduce Motion, as every glide is.
  const isCreeping = bar.tone === 'long' || (bar.tone === 'run' && (bar.estimatedAt !== undefined || bar.done >= 0.9))
  if (isCreeping) body += glideOf(0, AY, AW * 0.12, AT, Math.max(0, end - AW * 0.12), 3, '#ffffff', 0.35, setup.motion)
  return svgOf(body)

  function svgOf(inner: string): string {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${AW} ${AH}" width="${AW}" height="${AH}" preserveAspectRatio="none">${rulesOf(setup)}${defs.length > 0 ? `<defs>${defs.join('')}</defs>` : ''}${inner}</svg>`
  }
}

/** The pane's head, above the rows. */
export async function drawAnswerHead($: EngineInterface, e: PaneInput, setup: Setup, entries: readonly Entry[], now: number, column: number): Promise<RenderElement[]> {
  // The pane is on screen: what the line above the prompt goes by, so the same progress is not shown twice.
  live.paneSeenAt = now
  live.isPaneClosed = false
  const { t } = setup
  const { Box, Text } = $.ui.resolve(e)
  const run = live.run
  const raw = run === undefined ? undefined : estimateOf(run, now, live.learned, runningOf(entries, now, run.tasks))
  if (run !== undefined && raw !== undefined) noteFirstEstimate(run, raw)
  // Drawn eased, so the range does not jump with each step; the first estimate is fixed from the unsmoothed one.
  const est = run === undefined || raw === undefined ? undefined : smoothed(run, raw, now)
  const usd = await usdNow($)
  const lines = answerLines(run, live.ended, est, live.learned, t, { ...(usd !== undefined ? { usd: usd.usd, isUnknownPrice: usd.isUnknownPrice } : {}), limits: await limitsNow($), recent: recentOf(live.history, now), ...afterReplyOf(entries, now) })
  const isTerminal = e.surface === 'terminal'
  const head: RenderElement[] = [
    <Box key="answer-status" flexDirection="row" gap={2} alignItems="flex-end">
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text size={isTerminal ? undefined : 'heading'} weight="semibold" wrap="truncate-end">
          {lines.status}
        </Text>
      </Box>
      <Text dimColor tabular wrap="truncate-end">
        {lines.elapsed}
      </Text>
    </Box>,
  ]
  if (isTerminal) {
    const filled = lines.bar.tone === 'none' || lines.bar.tone === 'idle' ? '' : barOf(lines.bar.done, 30)
    if (filled !== '') head.push(<Text key="answer-bar" mono color={lines.bar.tone === 'long' ? 'warning' : 'ide'}>{filled}</Text>)
  } else {
    // A progress bar only while something runs: at rest the head keeps its figures and no bar.
    const { Svg } = $.ui.resolve(e)
    const source = answerBar(lines.bar, setup)
    if (source !== '') {
      head.push(
        <Box key="answer-bar" flexDirection="column" marginTop={1}>
          <Svg source={source} alt={`${lines.status}. ${lines.basis}`} />
        </Box>,
      )
    }
  }
  head.push(
    <Box key="answer-basis" flexDirection="row" gap={2} marginTop={isTerminal ? 0 : 1}>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text dimColor size="footnote" wrap="truncate-end">
          {lines.basis}
        </Text>
      </Box>
      <Text dimColor size="footnote" wrap="truncate-end">
        {lines.accuracy}
      </Text>
    </Box>,
  )
  if (lines.cost !== '' || lines.limit !== '') {
    head.push(
      <Box key="answer-cost" flexDirection="row" gap={2}>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Text dimColor size="footnote" tabular wrap="truncate-end">
            {lines.cost}
          </Text>
        </Box>
        <Text {...(lines.isLimitHigh ? { color: 'warning' as const } : { dimColor: true })} size="footnote" wrap="truncate-end">
          {lines.limit}
        </Text>
      </Box>,
    )
  }
  // With nothing running: where the last answer's time went, and today's work across every session.
  if (run === undefined) {
    const split = live.ended?.split
    if (split !== undefined) head.push(...drawSplit($, e, setup, split, t))
    head.push(...drawToday($, e, setup, todayOf(live.history, now), t))
    head.push(...drawPast($, e, setup, pastOf(live.history), t, true))
  }
  head.push(...drawWork($, e, setup, entries, now, column, (run ?? live.last)?.folder ?? live.cwd.split(/[\\/]/).filter(Boolean).pop() ?? ''))
  return head
}

// ---- where an answer's time went -----------------------------------------------------------------

/**
 * Where an answer's time went, from the board's rows over its span: each moment counted once, to the first that held
 * it of waiting on the person, a subagent, a tool and a model step; the rest is Claude Code's own time between them.
 */
export function splitOf(entries: readonly Entry[], from: number, to: number, waits: readonly [number, number][]): Split {
  const span = (x: Entry): [number, number] => [Math.max(from, x.startedAt), Math.min(to, x.endedAt ?? to)]
  const inside = entries.filter(x => x.startedAt < to && (x.endedAt ?? to) > from && x.station !== 'you')
  const agents = inside.filter(x => x.station === 'agents' && x.from === 'core').map(span)
  const tools = inside.filter(x => x.station !== 'model' && x.station !== 'agents' && x.from === 'core' && x.task === undefined).map(span)
  const steps = inside.filter(x => x.station === 'model' && x.from === 'core').map(span)
  const out: Split = { m: 0, t: 0, a: 0, w: 0, o: 0 }
  const STEP = Math.max(100, Math.ceil((to - from) / 20_000))
  const holds = (list: readonly [number, number][], t: number): boolean => list.some(([a, b]) => t >= a && t < b)
  for (let t = from; t < to; t += STEP) {
    const d = Math.min(STEP, to - t)
    if (holds(waits, t)) out.w += d
    else if (holds(agents, t)) out.a += d
    else if (holds(tools, t)) out.t += d
    else if (holds(steps, t)) out.m += d
    else out.o += d
  }
  return { m: Math.round(out.m), t: Math.round(out.t), a: Math.round(out.a), w: Math.round(out.w), o: Math.round(out.o) }
}

/** The split as a thin stacked bar and its legend: model, tools, subagents, waiting and the rest, each with its time. */
function drawSplit($: EngineInterface, e: PaneInput, setup: Setup, split: Split, t: Strings): RenderElement[] {
  const { Box, Text } = $.ui.resolve(e)
  const parts = [
    { key: 'm', ms: split.m, label: t.answer.splitModel },
    { key: 't', ms: split.t, label: t.answer.splitTools },
    { key: 'a', ms: split.a, label: t.answer.splitAgents },
    { key: 'w', ms: split.w, label: t.answer.splitWaiting },
    { key: 'o', ms: split.o, label: t.answer.splitOther },
  ].filter(p => p.ms >= 1_000)
  const whole = parts.reduce((s, p) => s + p.ms, 0)
  if (whole <= 0) return []
  const legend = parts.map(p => `${p.label} ${clockOf(p.ms)}`).join(' · ')
  const out: RenderElement[] = []
  if (e.surface !== 'terminal') {
    const { Svg } = $.ui.resolve(e)
    out.push(
      <Box key="answer-split-bar" flexDirection="column" marginTop={1}>
        <Svg source={splitBar(parts, whole, setup)} alt={legend} />
      </Box>,
    )
  }
  out.push(
    <Text key="answer-split" dimColor size="footnote" tabular wrap="truncate-end">
      {legend}
    </Text>,
  )
  return out
}

/** The split's bar: one segment per part in the legend's order, a gap between them, each in its own ink. */
export function splitBar(parts: readonly { key: string; ms: number }[], whole: number, setup: Pick<Setup, 'theme' | 'colors' | 'motion'>): string {
  const k = inkOf(setup)
  const W = 400
  const H = 6
  // Waiting is grey, as the bar is while it waits on you, and striped, so it is told from the subagents' grey by its shape.
  const waiting = stripesOf(k.sub)
  const ink: Record<string, string> = { m: k.bar, t: k.mem, a: k.faint, w: `url(#${waiting.id})`, o: k.track }
  const gap = 2
  let x = 0
  let body = `<defs>${waiting.def}</defs>`
  for (const p of parts) {
    const w = Math.max(2, (W - gap * (parts.length - 1)) * (p.ms / whole))
    body += `<rect x="${(Math.round(x * 10) / 10).toString()}" y="0" width="${(Math.round(w * 10) / 10).toString()}" height="${H}" rx="${H / 2}" fill="${ink[p.key] ?? k.track}"/>`
    x += w + gap
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" preserveAspectRatio="none">${rulesOf(setup)}${body}</svg>`
}

// ---- today -----------------------------------------------------------------------------------------

/** Today's answers across every session on this machine, by the hour they ended, and the last seven days against the seven before. */
export type Today = { answers: number; workMs: number; usd: number; hours: number[]; hour: number; weekMs: number; weekBeforeMs: number }

export function todayOf(history: readonly AnswerRecord[], now: number): Today {
  const day = new Date(now).toDateString()
  const hours = new Array<number>(24).fill(0)
  let answers = 0
  let workMs = 0
  let usd = 0
  let weekMs = 0
  let weekBeforeMs = 0
  for (const r of history) {
    if (r.cens === true) continue
    const work = activeOf(r)
    const age = now - r.at
    if (age >= 0 && age < 7 * 86_400_000) weekMs += work
    else if (age >= 7 * 86_400_000 && age < 14 * 86_400_000) weekBeforeMs += work
    if (new Date(r.at).toDateString() !== day) continue
    answers += 1
    workMs += work
    usd += r.usd ?? 0
    const h = new Date(r.at).getHours()
    hours[h] = (hours[h] ?? 0) + work
  }
  return { answers, workMs, usd, hours, hour: new Date(now).getHours(), weekMs, weekBeforeMs }
}

/** Today's work as a chart of the hours, the hour now marked, and two lines of what it adds up to. */
function drawToday($: EngineInterface, e: PaneInput, setup: Setup, today: Today, t: Strings): RenderElement[] {
  const { Box, Text } = $.ui.resolve(e)
  const work = today.workMs > 0 ? spanOf(today.workMs) : spanOf(0)
  const lines = [
    t.answer.todayWork(today.answers, work, usdText(today.usd)),
    ...(today.weekMs > 0 || today.weekBeforeMs > 0 ? [t.answer.week(spanOf(today.weekMs), spanOf(today.weekBeforeMs))] : []),
  ]
  const out: RenderElement[] = [
    <Text key="answer-today-title" weight="semibold" size="caption" wrap="truncate-end">
      {capitalized(t.answer.todayTitle)}
    </Text>,
  ]
  if (e.surface !== 'terminal' && today.answers > 0) {
    const { Svg } = $.ui.resolve(e)
    out.push(<Svg key="answer-today-chart" source={todayChart(today, setup)} alt={`${lines.join('. ')}`} />)
  }
  lines.forEach((line, i) =>
    out.push(
      <Text key={`answer-today-${i}`} dimColor size="footnote" tabular wrap="truncate-end">
        {line}
      </Text>,
    ),
  )
  return [
    <Box key="answer-today" flexDirection="column" marginTop={1}>
      {out}
    </Box>,
  ]
}

// ---- a pressed row's card ------------------------------------------------------------------------

/** The head of a pressed row's card: how it went in words, against its usual time, and its bar. */
export type DetailHead = { status: string; verdict: string; caption: string; isFailed: boolean; bar: AnswerLines['bar'] }

/**
 * How a row's call went, for its card, as the answer and its background tasks say it: running, against its usual time
 * with the bracket of its usual range under the bar; ended, the time it took filled, green, red when it failed, grey
 * when stopped, its usual range bracketed in grey and any time past it striped; the result in words beside it.
 */
export function detailHead(x: Entry, now: number, t: Strings, folder: string, took: (ms: number) => string): DetailHead {
  const card = taskLines(x, [], now, t, folder)
  const runs = x.usual !== undefined && x.usual.n > 0 ? ` · ${t.progress.detail.runs(x.usual.n)}` : ''
  const caption = `${capitalized(card.basis)}${x.expectedMs !== undefined && x.openEnded !== true ? runs : ''}`
  if (x.status === 'run') return { status: capitalized(card.status), verdict: card.elapsed, caption, isFailed: false, bar: card.bar }
  const ms = Math.max(0, (x.endedAt ?? now) - x.startedAt)
  const isFailed = x.status === 'err' || x.status === 'block'
  const isStopped = x.stopped === true
  const status = capitalized(isFailed ? t.answer.failedAfter(took(ms)) : isStopped ? t.progress.stoppedAt(took(ms)) : t.progress.doneIn(took(ms)))
  const tone = isFailed ? ('err' as const) : isStopped ? ('wait' as const) : ('done' as const)
  const exit = x.exitCode !== undefined ? [t.progress.exit(x.exitCode)] : []
  const expected = x.expectedMs
  if (expected === undefined || expected <= 0) return { status, verdict: exit.join(' · '), caption, isFailed, bar: { done: 1, from: 1, to: 1, tone } }
  const lo = Math.min(expected, x.usual?.lo ?? expected)
  const hi = Math.max(expected, x.usual?.hi ?? expected)
  const judged = isStopped ? [] : ms < lo ? [t.progress.detail.underUsual(took(lo - ms))] : ms > hi ? [t.progress.detail.overUsual(took(ms - hi))] : [t.progress.detail.withinUsual]
  const whole = Math.max(ms, hi) * 1.08
  return {
    status,
    verdict: [...exit, ...judged].join(' · '),
    caption,
    isFailed,
    bar: { done: ms / whole, from: lo / whole, to: hi / whole, tone, ...(ms > hi && !isFailed && !isStopped ? { estimatedAt: hi / whole } : {}) },
  }
}

/**
 * The last runs of the same command, tool or step as bars, oldest first, this run last in its own colour, the usual
 * range a faint band behind them: whether this run was quick or slow reads at a glance. Said in words too, by the
 * caption above it and the picture's description.
 */
export function runsChart(before: readonly number[], thisMs: number, lo: number, hi: number, tone: 'run' | 'done' | 'err' | 'wait', labels: { before: string; thisRun: string }, setup: Pick<Setup, 'theme' | 'colors' | 'motion'>): string {
  const k = inkOf(setup)
  const W = 400
  const H = 58
  const base = 44
  const n1 = (v: number): string => (Math.round(v * 10) / 10).toString()
  const most = Math.max(1, ...before, thisMs, hi) * 1.1
  const y = (ms: number): number => base - ((base - 4) * ms) / most
  const all = [...before, thisMs]
  const slot = W / all.length
  const font = 'font-family="-apple-system, system-ui, sans-serif" font-size="9.5"'
  let body = hi > lo ? `<rect x="0" y="${n1(y(hi))}" width="${W}" height="${n1(y(lo) - y(hi))}" rx="2" fill="${k.sub}" opacity="0.12"/>` : ''
  body += `<rect x="0" y="${base}" width="${W}" height="1" fill="${k.track}"/>`
  const ink = tone === 'err' ? k.red : tone === 'run' ? k.bar : tone === 'wait' ? k.sub : k.ok
  all.forEach((ms, i) => {
    const isThis = i === all.length - 1
    const height = Math.max(2, base - y(ms))
    const x = i * slot + slot * 0.22
    const w = Math.min(36, slot * 0.56)
    body += `<rect x="${n1(x)}" y="${n1(base - height)}" width="${n1(w)}" height="${n1(height)}" rx="1.5" fill="${isThis ? ink : k.sub}" opacity="${isThis ? 1 : 0.5}"/>`
    if (isThis) body += `<text x="${n1(Math.min(W - 2, x + w))}" y="${H - 3}" text-anchor="end" ${font} fill="${k.text}">${escapeText(labels.thisRun)}</text>`
  })
  body += `<text x="2" y="${H - 3}" ${font} fill="${k.sub}">${escapeText(labels.before)}</text>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" preserveAspectRatio="none">${rulesOf(setup)}${body}</svg>`
}

function escapeText(text: string): string {
  return text.replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c] as string)
}

// ---- past estimates ------------------------------------------------------------------------------

/**
 * How many past estimates the answer pane shows, and how many its summary counts; and how many their own pane lists.
 * The whole list is a pane of its own, as the Work Log is, so the answer pane keeps its height: grown in place under
 * a drawing redrawn each second, the desktop app took the pane back to its top as it was scrolled.
 */
export const PAST_SHOWN = 5
export const PAST_KEPT = 20
export const PAST_ALL = 50

/** The past estimates' own pane. */
export const PAST_PANE = 'lot-map-past'

/** One past answer as the list shows it: when, what, how long it took against what was estimated, and its bar. */
export type PastRow = { at: number; kinds: string; activeMs: number; lo: number; hi: number; verdict: 'early' | 'within' | 'over' }

/** The newest answers that had an estimate and ran to their end, newest first, each against that estimate. */
export function pastOf(history: readonly AnswerRecord[], most = PAST_KEPT): PastRow[] {
  return history
    .filter(r => r.est !== undefined && r.cens !== true)
    .slice(-most)
    .reverse()
    .map(r => {
      const [lo, hi] = r.est as [number, number]
      const activeMs = activeOf(r)
      return { at: r.at, kinds: r.pipeline ?? r.kinds.join(','), activeMs, lo, hi, verdict: activeMs < lo ? 'early' : activeMs > hi ? 'over' : 'within' }
    })
}

/** A past answer's bar: the time it took filled, green as every finished answer is, its estimate bracketed under it, and any time past the estimate striped. Each on its own scale, so where it ended against its range reads at a glance. */
export function pastBar(row: PastRow): AnswerLines['bar'] {
  const whole = Math.max(row.activeMs, row.hi) * 1.08
  return { done: row.activeMs / whole, from: row.lo / whole, to: row.hi / whole, tone: 'done', ...(row.verdict === 'over' ? { estimatedAt: row.hi / whole } : {}) }
}

/** The words of a past answer's row: what it was, and how it went against its estimate. */
export function pastLines(row: PastRow, history: readonly AnswerRecord[], t: Strings): { what: string; how: string; estimated: string } {
  const r = history.find(x => x.at === row.at)
  const what = r === undefined ? '' : r.pipeline !== undefined ? pipelineText(r.pipeline) : capitalized(kindsText(r.kinds, t))
  const verdict = row.verdict === 'within' ? t.answer.pastWithin : row.verdict === 'early' ? t.answer.pastEarly(spanOf(row.lo - row.activeMs)) : t.answer.pastOver(spanOf(row.activeMs - row.hi))
  return { what: `${clockTimeOf(row.at)} · ${what}`, how: `${clockOf(row.activeMs)} · ${verdict}`, estimated: capitalized(t.answer.pastEstimated(spanRangeOf(row.lo, row.hi))) }
}

/** The summary over the list: how many ended within their estimate, and how many early or over. */
export function pastSummary(rows: readonly PastRow[], t: Strings): string {
  const count = (v: PastRow['verdict']): number => rows.filter(r => r.verdict === v).length
  const early = count('early')
  const over = count('over')
  return [t.answer.pastSummary(count('within'), rows.length), ...(early > 0 ? [t.answer.pastEarlyN(early)] : []), ...(over > 0 ? [t.answer.pastOverN(over)] : [])].join(' · ')
}

/**
 * The newest answers' estimates against how long they took, so how right the estimates are is seen answer by answer,
 * not only as a figure. In the answer pane at rest, below Today, the newest few and a button that opens them all in
 * their own pane; in that pane, every one.
 */
function drawPast($: EngineInterface, e: PaneInput, setup: Setup, rows: readonly PastRow[], t: Strings, isShort: boolean): RenderElement[] {
  if (rows.length === 0) return []
  const { Box, Text, Button } = $.ui.resolve(e)
  const { Svg } = e.surface === 'terminal' ? { Svg: undefined } : $.ui.resolve(e)
  const shown = isShort ? rows.slice(0, PAST_SHOWN) : rows
  const out: RenderElement[] = [
    <Text key="answer-past-title" weight="semibold" size="caption" wrap="truncate-end">
      {t.answer.pastTitle}
    </Text>,
    <Text key="answer-past-sum" dimColor size="footnote" tabular wrap="truncate-end">
      {capitalized(pastSummary(rows, t))}
    </Text>,
  ]
  shown.forEach((row, i) => {
    const words = pastLines(row, live.history, t)
    const parts: RenderElement[] = [
      <Box key="top" flexDirection="row" gap={2}>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Text wrap="truncate-end">{words.what}</Text>
        </Box>
        <Text dimColor tabular wrap="truncate-end">
          {words.how}
        </Text>
      </Box>,
    ]
    if (Svg !== undefined) parts.push(<Svg key="bar" source={answerBar(pastBar(row), setup, `past${i}`)} alt={`${words.what}. ${words.how}. ${words.estimated}`} />)
    parts.push(
      <Text key="est" dimColor size="footnote" wrap="truncate-end">
        {words.estimated}
      </Text>,
    )
    out.push(
      <Box key={`answer-past-${row.at}`} flexDirection="column" marginTop={1}>
        {parts}
      </Box>,
    )
  })
  if (isShort && rows.length > PAST_SHOWN) {
    out.push(
      <Box key="answer-past-controls" flexDirection="row" justifyContent="flex-end">
        <Button key="answer-past-all" plain label={t.answer.pastAll} onPress={() => void quietly(() => openPast($, t))} />
      </Box>,
    )
  }
  return [
    <Box key="answer-past" flexDirection="column" marginTop={1}>
      {out}
    </Box>,
  ]
}

/** Opens the past estimates' own pane, or brings it forward. */
export async function openPast($: EngineInterface, t: Strings): Promise<void> {
  await $.ui.open({ id: PAST_PANE, title: t.answer.pastTitle, focus: true })
}

/** The past estimates' own pane: every one of the newest fifty, the pane's own scrolling the list's. */
export function drawPastPane($: EngineInterface, e: PaneInput, setup: Setup): RenderElement {
  const { Box, Text } = $.ui.resolve(e)
  const rows = pastOf(live.history, PAST_ALL)
  const drawn = drawPast($, e, setup, rows, setup.t, false)
  return <Box flexDirection="column">{drawn.length > 0 ? drawn : [<Text dimColor>{setup.t.nothingYet}</Text>]}</Box>
}

/** Twenty-four bars, one per hour of today, as tall as the work that ended in it; the hour now outlined; 0, 6, 12 and 18 marked. */
export function todayChart(today: Today, setup: Pick<Setup, 'theme' | 'colors' | 'motion'>): string {
  const k = inkOf(setup)
  const W = 400
  const H = 44
  const top = 2
  const base = 32
  const most = Math.max(60_000, ...today.hours)
  const slot = W / 24
  const n1 = (v: number): string => (Math.round(v * 10) / 10).toString()
  let body = `<rect x="0" y="${base}" width="${W}" height="1" fill="${k.track}"/>`
  today.hours.forEach((ms, h) => {
    const x = h * slot + 1.5
    const w = slot - 3
    const height = ms > 0 ? Math.max(2, ((base - top) * ms) / most) : 0
    if (height > 0) body += `<rect x="${n1(x)}" y="${n1(base - height)}" width="${n1(w)}" height="${n1(height)}" rx="1.5" fill="${h === today.hour ? k.bar : k.sub}"/>`
    if (h === today.hour) body += `<rect x="${n1(x - 1)}" y="${top - 1}" width="${n1(w + 2)}" height="${n1(base - top + 2)}" rx="2" fill="none" stroke="${k.bar}" stroke-width="1"/>`
    if (h % 6 === 0) body += `<text x="${n1(x)}" y="${H - 2}" font-family="-apple-system, system-ui, sans-serif" font-size="9" fill="${k.sub}">${hourLabel(h)}</text>`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${rulesOf(setup)}${body}</svg>`
}

function hourLabel(h: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).format(new Date(2000, 0, 1, h))
  } catch {
    return String(h)
  }
}

/** After the reply: the tasks the last answer waits on, and those of its still running that it does not. */
export function afterReplyOf(entries: readonly Entry[], now: number): Pick<Money, 'pending' | 'pendingWork' | 'stillRunning'> {
  const last = live.last
  if (live.run !== undefined || last === undefined) return {}
  const tasks = pendingWorkOf(entries, last.tasks, now)
  return { pending: tasks.length, pendingWork: { tasks, sinceMs: now - last.startedAt, startedAt: last.startedAt }, stillRunning: stillRunningOf(entries, last.tasks, now) }
}

// ---- above the prompt ----------------------------------------------------------------------------

/** How recently the pane must have been drawn to count as on screen: it draws each second while an answer runs. */
export const PANE_IN_SIGHT_MS = 2_500

/** Whether the answer progress pane is on screen now: drawn a moment ago, and not closed since. */
export function isPaneInSight(now: number): boolean {
  return live.isPaneClosed !== true && live.paneSeenAt !== undefined && now - live.paneSeenAt <= PANE_IN_SIGHT_MS
}

/**
 * One line above the prompt while an answer runs, as a Live Activity is: what it is, the time left and when it
 * should be done, a small bar, and what it has cost. Nothing at rest, and nothing while a survey takes the place.
 */
export async function drawAnswerBand($: EngineInterface, e: BandInput, setup: Setup, entries: readonly Entry[], now: number): Promise<RenderElement | undefined> {
  const run = live.run
  if ((e.props as { hasSurvey?: boolean }).hasSurvey === true) return undefined
  // As a Live Activity is, the line is for when the app's own view is not in sight: with the answer progress pane on
  // screen, which draws itself each second while an answer runs, the same progress is not shown twice.
  if (isPaneInSight(now)) return undefined
  const { t } = setup
  const { Box, Text } = $.ui.resolve(e)
  // Replied, and still waiting on its tasks: the line stays, as a Live Activity does until the work is over.
  if (run === undefined) {
    const after = afterReplyOf(entries, now)
    if (live.ended === undefined || (after.pending ?? 0) === 0) return undefined
    const lines = answerLines(undefined, live.ended, undefined, live.learned, t, after)
    const source = e.surface === 'terminal' ? '' : answerBar(lines.bar, setup, 'band')
    const { Svg } = e.surface === 'terminal' ? { Svg: undefined } : $.ui.resolve(e)
    return (
      <Box key="answer-band" flexDirection="row" gap={1} alignItems="center">
        <Box flexShrink={1} minWidth={0}>
          <Text dimColor wrap="truncate-end">
            {[lines.status, lines.basis].filter(Boolean).join(' · ')}
          </Text>
        </Box>
        {Svg !== undefined && source !== '' ? [<Box key="answer-band-bar" width={96} flexShrink={0}><Svg source={source} alt={lines.status} width={96} height={6} /></Box>] : []}
      </Box>
    )
  }
  const raw = estimateOf(run, now, live.learned, runningOf(entries, now, run.tasks))
  const est = smoothed(run, raw, now)
  const usd = await usdNow($)
  const lines = answerLines(run, undefined, est, live.learned, t, { ...(usd !== undefined ? { usd: usd.usd, isUnknownPrice: usd.isUnknownPrice } : {}) })
  const what = run.kindsFrom === 'pending' ? '' : run.pipeline !== undefined ? pipelineText(run.pipeline) : kindsText(run.kinds, t)
  const soFar = usd !== undefined && run.usdAtStart !== undefined ? usdText(Math.max(0, usd.usd - run.usdAtStart)) : ''
  const around = /· (.*)$/.exec(lines.elapsed)?.[1] ?? lines.elapsed
  const text = [what !== '' ? capitalized(what) : '', lines.status, around, soFar].filter(Boolean).join(' · ')
  const isTerminal = e.surface === 'terminal'
  const source = isTerminal ? '' : answerBar(lines.bar, setup, 'band')
  const { Svg } = isTerminal ? { Svg: undefined } : $.ui.resolve(e)
  return (
    <Box key="answer-band" flexDirection="row" gap={1} alignItems="center">
      <Box flexShrink={1} minWidth={0}>
        <Text dimColor wrap="truncate-end">
          {text}
        </Text>
      </Box>
      {Svg !== undefined && source !== '' ? [<Box key="answer-band-bar" width={96} flexShrink={0}><Svg source={source} alt={lines.status} width={96} height={6} /></Box>] : isTerminal && lines.bar.tone !== 'none' ? [<Text key="answer-band-bar" mono dimColor>{barOf(lines.bar.done, 10)}</Text>] : []}
    </Box>
  )
}

/**
 * Under the head: a bar for each call running, the newest four and how many more, and below them the background
 * tasks, each held in place. Shared with nothing but `$.ui.resolve`, so a replay draws it as the pane does.
 */
/** The running subagents that get a card of their own: those that have run a minute, or usually take one. */
export function agentCardsOf(shown: readonly Entry[], entries: readonly Entry[], now: number, t: Strings): Entry[] {
  return shown.filter(x => x.station === 'agents' && taskLines(x, entries, now, t, '').isLong)
}

export function drawWork($: EngineInterface, e: PaneInput, setup: Setup, entries: readonly Entry[], now: number, column: number, folder: string, shownMs = ENDED_SHOWN_MS): RenderElement[] {
  const { t } = setup
  const { Box, Text } = $.ui.resolve(e)
  const isTerminal = e.surface === 'terminal'
  const work: RenderElement[] = []
  // A bar for each call running: model steps, subagents side by side, a command, a skill, against their usual times.
  // Background tasks have their own place below, and so do the steps of a subagent sent to the background.
  const tasks = tasksOf(entries, now, shownMs)
  const calls = callsOf(entries, now)
  // A subagent the answer waits on that has run a minute gets a card like a background task's, its time against its
  // usual time; quicker ones, and every other call, a row.
  const agents = agentCardsOf(calls.shown, entries, now, t)
  const long = calls.shown.filter(x => !agents.includes(x))
  const { Svg } = isTerminal ? { Svg: undefined } : $.ui.resolve(e)
  const callRow = (x: Entry, prefix: string): RenderElement => {
    const progress = progressFor(x, 0, now)
    const left = x.expectedMs !== undefined ? x.expectedMs - (now - x.startedAt) : undefined
    const time = left !== undefined && left > 0 ? `~${spanOf(left)}` : (progressText(x, now) ?? clockOf(now - x.startedAt))
    return (
      <Box key={`${prefix}${x.id}`} flexDirection="row" gap={1} alignItems="center">
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Text mono size={setup.textSize} dimColor wrap="truncate-end">
            {`${t.stations[x.station].padEnd(column)} ${x.label}`}
          </Text>
        </Box>
        {Svg !== undefined && progress !== undefined ? [<Svg source={rowRibbon(progress, setup)} alt={ribbonAlt(progress, t)} width={56} height={8} />] : []}
        <Text mono tabular size={setup.textSize} dimColor wrap="truncate-end">
          {time}
        </Text>
      </Box>
    )
  }
  // A long task's card: its name and how it goes, its time, a bar like the answer's, and on what its time rests.
  const cardOf = (x: Entry, prefix: string, card: TaskLines): RenderElement => {
    const color = card.isFailed ? { color: 'error' as const } : {}
    const parts: RenderElement[] = [
      <Box key="top" flexDirection="row" gap={2}>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Text weight="semibold" wrap="truncate-end" {...color}>
            {`${card.label} · ${card.status}`}
          </Text>
        </Box>
        <Text dimColor tabular wrap="truncate-end">
          {card.elapsed}
        </Text>
      </Box>,
    ]
    const source = Svg !== undefined ? answerBar(card.bar, setup, `${prefix.replace(/[^a-z]/g, '')}${x.id.replace(/[^a-z0-9]/gi, '')}`) : ''
    if (Svg !== undefined && source !== '') parts.push(<Svg key="bar" source={source} alt={`${card.label}. ${card.status}. ${card.basis}`} />)
    else if (card.bar.tone !== 'none' && card.bar.tone !== 'idle') parts.push(<Text key="bar" mono color={card.isFailed ? 'error' : card.bar.tone === 'long' ? 'warning' : 'ide'}>{barOf(card.bar.done, 30)}</Text>)
    parts.push(
      <Text key="basis" dimColor size="footnote" wrap="truncate-end">
        {capitalized(card.basis)}
      </Text>,
    )
    return (
      <Box key={`${prefix}${x.id}`} flexDirection="column" marginTop={1}>
        {parts}
      </Box>
    )
  }
  if (agents.length > 0) work.push(...agents.map(x => cardOf(x, 'answer-agent-', taskLines(x, entries, now, t, folder.slice(0, 40)))))
  if (long.length > 0) {
    const more = calls.more
    work.push(
      <Box key="answer-running" flexDirection="column" marginTop={1}>
        {long.map(x => callRow(x, 'answer-run-'))}
        {more > 0 ? [<Text key="answer-run-more" mono size={setup.textSize} dimColor wrap="truncate-end">{t.answer.moreRunning(more)}</Text>] : []}
      </Box>,
    )
  }
  // The background tasks, each held in place however many calls start after it: a long one with a bar like the
  // answer's, its time left against its usual time in this project, a short one with a row like the calls above.
  if (tasks.shown.length > 0) {
    const cards: RenderElement[] = [
      <Text key="answer-bg-title" weight="semibold" size="caption" wrap="truncate-end">
        {capitalized(t.answer.inBackground)}
      </Text>,
    ]
    tasks.shown.forEach(x => {
      const card = taskLines(x, entries, now, t, folder.slice(0, 40))
      cards.push(card.isLong ? cardOf(x, 'answer-bg-', card) : callRow(x, 'answer-bg-'))
    })
    if (tasks.more > 0) {
      cards.push(
        <Text key="answer-bg-more" mono size={setup.textSize} dimColor wrap="truncate-end">
          {t.answer.moreBackground(tasks.more)}
        </Text>,
      )
    }
    work.push(
      <Box key="answer-background" flexDirection="column" marginTop={1}>
        {cards}
      </Box>,
    )
  }
  return work
}
