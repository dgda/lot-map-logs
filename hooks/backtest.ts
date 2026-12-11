// How right the estimates are, measured the only honest way: on answers the estimator had not seen. The records are
// replayed in order; before each block the estimator learns from the answers before it, and for each answer of the
// block it is asked at the start, a quarter, half and three quarters of the way, as the pane would have asked it.
// The same replay scores the records' percentiles and the forecast, so a change is kept only if it scores better.
import { activeOf, estimateByRecords, estimateOf, learn, learnAll, newRun, setTodos } from './answer'
import type { AnswerRecord, Learned, Run, TodoStatus } from './answer'
import { COVERAGE, emptyScore, judge, meanOf } from './forecast'
import type { Score } from './forecast'
import type { Strings } from './text'

/** Where in an answer it is asked: the start, a quarter, half and three quarters of its working time. */
export const POINTS = [0, 0.25, 0.5, 0.75] as const

/** An answer as the pane would have held it `t` ms into its working time: from its record and timeline. */
export function runAt(r: AnswerRecord, t: number): Run {
  const run = newRun(0, '')
  run.project = r.project
  run.kinds = [...r.kinds]
  run.kindsFrom = 'haiku'
  if (r.pipeline !== undefined) run.pipeline = r.pipeline
  if (r.model !== undefined) run.model = r.model
  if (r.effort !== undefined) run.effort = r.effort
  if (r.len !== undefined) run.len = r.len
  if (r.cue !== undefined) run.cue = r.cue
  if (r.f !== undefined) run.f = r.f
  run.stages = (r.stages ?? []).filter(s => s.atMs <= t)
  const steps = (r.tl?.s ?? []).filter(s => s <= t)
  run.steps = steps.length
  run.stepAt = steps
  for (const [at, done, total] of (r.tl?.t ?? []).filter(x => x[0] <= t)) {
    setTodos(run, new Map(Array.from({ length: total }, (_, i) => [`w${i}`, (i < done ? 'completed' : 'pending') as TodoStatus])), at)
    // setTodos takes the working time from the clock; here the clock is the timeline's own.
    run.doneAt = run.doneAt.map(x => Math.min(x, at))
  }
  return run
}

export type Backtest = { all: Score; at: Score[]; none: number }

/** Replays `history` and scores an estimator on what it had not seen. `forecast` off: the records' percentiles alone. */
export function backtest(history: readonly AnswerRecord[], forecast: boolean, from = 10): Backtest {
  const all = emptyScore()
  const at = POINTS.map(() => emptyScore())
  let none = 0
  const n = history.length
  // Learned again every few answers while the history is short, so the forecast speaks as soon as it would have;
  // some twelve times in all once it is long.
  const block = Math.max(5, Math.ceil(n / 12))
  let learned: Learned | undefined
  for (let i = from; i < n; i++) {
    if (learned === undefined || (i - from) % block === 0) learned = forecast ? learnAll(history.slice(0, i)) : learn(history.slice(0, i))
    const r = history[i] as AnswerRecord
    if (r.cens === true) continue
    const active = activeOf(r)
    POINTS.forEach((p, j) => {
      const t = active * p
      const run = runAt(r, t)
      const est = forecast ? estimateOf(run, t, learned as Learned, []) : estimateByRecords(run, t, learned as Learned, [])
      if (est.loMs === undefined || est.hiMs === undefined) {
        none += 1
        // No range is a range that held nothing.
        all.n += 1
        ;(at[j] as Score).n += 1
        return
      }
      const mid = est.midMs ?? Math.sqrt(Math.max(1, est.loMs) * Math.max(1, est.hiMs))
      judge(all, active - t, est.loMs, mid, est.hiMs, t)
      judge(at[j] as Score, active - t, est.loMs, mid, est.hiMs, t)
    })
  }
  return { all, at, none }
}

/** The report `/lot-map-stats` gives: what the forecast learned from, how its ranges held, its opinions, and the replay. */
export function statsOf(history: readonly AnswerRecord[], learned: Learned, t: Strings): string {
  const s = t.answer.stats
  const lines = [`**${s.title}**`, '']
  const timelines = history.filter(r => r.tl !== undefined).length
  const interrupted = history.filter(r => r.cens === true).length
  lines.push(s.learned(history.length, timelines, interrupted))
  const fc = learned.forecast
  if (fc === undefined) {
    lines.push(s.noForecast(history.length, 20))
    return lines.join('\n')
  }
  const cal = learned.calibration
  lines.push(cal !== undefined && cal.n > 0 ? s.held(Math.round((cal.held / cal.n) * 100), cal.n, Math.round(COVERAGE * 100)) : s.noHeld(Math.round(COVERAGE * 100)))
  if (fc.check.n > 0) lines.push(s.unseen(Math.round((fc.check.held / fc.check.n) * 100), fc.check.n, `×${Math.exp(fc.check.mae).toFixed(2)}`))
  const total = fc.experts.reduce((sum, e) => sum + (Number.isFinite(e.weight) ? e.weight : 0), 0)
  lines.push(s.weights(fc.experts.map(e => `${s.expert[e.name as keyof typeof s.expert] ?? e.name} ${total > 0 ? Math.round((e.weight / total) * 100) : 0}%`).join(' · ')))
  lines.push(fc.snapshot !== undefined ? s.moments(fc.snapshot.n, Math.round((fc.snapshot.n / (fc.snapshot.n + 40)) * 100)) : s.noMoments(timelines, 20))
  // The replay, both ways: what this machine's own answers say of the forecast against the percentiles before it.
  const rows = [
    [s.forecast, backtest(history, true)],
    [s.records, backtest(history, false)],
  ] as const
  lines.push('', s.replay)
  for (const [name, b] of rows) {
    const m = meanOf(b.all)
    if (m.n === 0) continue
    const byPoint = b.at.map(x => meanOf(x)).map(x => (x.n > 0 ? `${Math.round(x.held * 100)}%` : '–')).join(' / ')
    lines.push(s.row(name, Math.round(m.held * 100), byPoint, `×${Math.exp(m.width).toFixed(1)}`, `×${Math.exp(m.mae).toFixed(2)}`, m.interval.toFixed(2)))
  }
  return lines.join('\n')
}
