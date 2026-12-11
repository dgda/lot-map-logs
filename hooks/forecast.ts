// How long an answer will take, as a forecast that is checked against what happened. Pure arithmetic over the
// answers' records: no engine, no store, nothing kept here.
//
//   - Several opinions of the whole working time, each in log time, since durations scale: a regression on what the
//     message was read as asking for (kinds, project, pipeline, model, effort, its length, Haiku's reading of its
//     scope), robust to outliers and leaning small groups toward the larger ones; the past answers most like it; the
//     records' own percentiles; Haiku's guess of minutes, recalibrated. Each opinion is scored on answers it had not
//     seen, and they are weighted by how right they have been lately.
//   - A range around the weighted opinion that is calibrated: it is as wide as the errors on unseen answers say it
//     must be for COVERAGE of answers to fall inside it, and its level moves when recent answers fall out of it.
//   - Time left given the time already spent, from the same errors: an answer past its usual time has more to go,
//     not none.
//   - Once answers carry their timelines, a second model of the time left at a moment of the answer, from how far it
//     is, its steps and their pace, and its todos, trained on moments of past answers.
//
// Answers interrupted are right-censored: they took at least as long as they ran, and the regression learns that.

/** The share of answers a range should hold. */
export const COVERAGE = 0.8
/** Answers before the forecast speaks at all; until then the records' percentiles alone. */
export const MIN_FIT = 20
/** Answers with a timeline before the model of time left speaks. */
export const MIN_TIMELINES = 20
/** Refit every this many answers when scoring on answers not yet seen. */
const BLOCK = 50
/** Recency: an answer's weight halves every this many newer answers. */
const HALF_LIFE = 300
/** Errors kept for the ranges, the newest. */
const WINDOW = 400

/** What Haiku read of a message beside its kinds: its scope (0 none, 1 a line, 2 a file, 3 a module, 4 the repo), files likely touched, whether tests or research are asked, how many deliverables, and its own guess of minutes. */
export type Scope = { sc?: number; files?: number; tests?: 0 | 1; research?: 0 | 1; deliv?: number; hm?: number }

/** An answer's timeline: working time at each step of the main loop, and at each change of its todos (done, total), in ms. */
export type Timeline = { s: number[]; t?: [number, number, number][] }

/** What the forecast reads of an answer: labels and numbers alone. */
export type Case = {
  kinds: readonly string[]
  pipeline?: string
  project: string
  model?: string
  effort?: string
  /** The message's length, as log2 of its characters, rounded. */
  len?: number
  f?: Scope
  cue?: Cue
}

/**
 * What the session and the message's shape said when it was sent, numbers alone: the working time of the answer
 * before it in the same session, how full the context was (0 to 100), whether it reads as a follow-up (`yes`,
 * `continue`, a short reply), and how many code blocks, file paths and `@` mentions it holds.
 */
export type Cue = { prev?: number; ctx?: number; fu?: 1; cb?: number; pa?: number; mt?: number }

/** A past answer as the forecast learns from it: its case, its working time, and whether it was interrupted first. */
export type Sample = Case & { active: number; cens?: boolean; tl?: Timeline }

// ---- small numerics ------------------------------------------------------------------------------

/** The standard normal's density and distribution. */
const phi = (x: number): number => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI)
function Phi(x: number): number {
  // Abramowitz and Stegun 7.1.26, to about 1e-7.
  const t = 1 / (1 + 0.3275911 * Math.abs(x / Math.SQRT2))
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2)
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2
}

/** A weighted quantile of values. */
export function wquantile(points: readonly { v: number; w: number }[], q: number): number {
  const sorted = [...points].sort((a, b) => a.v - b.v)
  const whole = sorted.reduce((s, p) => s + p.w, 0)
  if (sorted.length === 0 || !(whole > 0)) return 0
  let acc = 0
  for (const p of sorted) {
    acc += p.w
    if (acc >= q * whole) return p.v
  }
  return sorted[sorted.length - 1]?.v ?? 0
}

/** Solves (A) x = b for a symmetric positive definite A, by Cholesky; a little added to the diagonal when it is not. */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length
  for (let jitter = 0; jitter < 6; jitter++) {
    const l: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0))
    let ok = true
    const add = jitter === 0 ? 0 : 1e-6 * 10 ** jitter
    for (let i = 0; i < n && ok; i++) {
      const li = l[i] as number[]
      const ai = a[i] as number[]
      for (let j = 0; j <= i; j++) {
        const lj = l[j] as number[]
        let s = (ai[j] as number) + (i === j ? add : 0)
        for (let k = 0; k < j; k++) s -= (li[k] as number) * (lj[k] as number)
        if (i === j) {
          if (!(s > 0)) ok = false
          else li[i] = Math.sqrt(s)
        } else li[j] = s / (lj[j] as number)
      }
    }
    if (!ok) continue
    const y = new Array<number>(n).fill(0)
    for (let i = 0; i < n; i++) {
      let s = b[i] as number
      for (let k = 0; k < i; k++) s -= ((l[i] as number[])[k] as number) * (y[k] as number)
      y[i] = s / ((l[i] as number[])[i] as number)
    }
    const x = new Array<number>(n).fill(0)
    for (let i = n - 1; i >= 0; i--) {
      let s = y[i] as number
      for (let k = i + 1; k < n; k++) s -= ((l[k] as number[])[i] as number) * (x[k] as number)
      x[i] = s / ((l[i] as number[])[i] as number)
    }
    return x
  }
  return new Array<number>(n).fill(0)
}

// ---- a robust, regularised linear model in log time -----------------------------------------------

export type Linear = { names: string[]; beta: number[]; sigma: number }
type Row = { x: Record<string, number>; y: number; w: number; cens?: boolean }

/** How hard each feature is pulled toward nothing, so a group seen a few times leans on the larger ones it is part of. */
function penaltyOf(name: string): number {
  if (name === '1') return 0
  const kind = name.slice(0, name.indexOf(':') + 1)
  return { 'k:': 1, 's:': 3, 'j:': 3, 'js:': 6, 'p:': 2, 'pj:': 4, 'm:': 2, 'e:': 2, 'sc:': 2 }[kind] ?? 1
}

/**
 * Least squares in log time, with a Huber loss so that one answer you walked away from does not pull the rest, a
 * ridge penalty by feature kind, and interrupted answers taken as at least as long as they ran (their expected log
 * time above the cut, under the current fit).
 */
export function fitLinear(rows: readonly Row[], penalty: (name: string) => number = penaltyOf, scale = 3, passes = 6): Linear {
  const seen = new Map<string, number>()
  for (const r of rows) for (const k in r.x) seen.set(k, (seen.get(k) ?? 0) + 1)
  // A one-hot seen once says nothing the intercept does not; numeric features are kept from the first.
  const names = [...seen].filter(([k, n]) => k === '1' || n >= 2 || !k.includes(':')).map(([k]) => k)
  const index = new Map(names.map((k, i) => [k, i]))
  const p = names.length
  // Each row once as the indexes and values of its features, so the passes are plain arithmetic.
  const enc = rows.map(r => {
    const ids: number[] = []
    const vals: number[] = []
    for (const k in r.x) {
      const i = index.get(k)
      if (i !== undefined) {
        ids.push(i)
        vals.push(r.x[k] as number)
      }
    }
    return { ids, vals, y: r.y, w: r.w, cens: r.cens === true }
  })
  const ridge = names.map(k => scale * penalty(k) + 1e-9)
  let beta = new Array<number>(p).fill(0)
  const meanY = rows.reduce((s, r) => s + r.w * r.y, 0) / Math.max(1e-9, rows.reduce((s, r) => s + r.w, 0))
  beta[index.get('1') ?? 0] = Number.isFinite(meanY) ? meanY : 0
  let sigma = 1
  const DELTA = 0.7
  const a = Array.from({ length: p }, () => new Float64Array(p))
  const b = new Float64Array(p)
  for (let pass = 0; pass < passes; pass++) {
    for (const row of a) row.fill(0)
    b.fill(0)
    let squares = 0
    let weights = 0
    for (const r of enc) {
      let mu = 0
      for (let q = 0; q < r.ids.length; q++) mu += (beta[r.ids[q] as number] as number) * (r.vals[q] as number)
      let y = r.y
      if (r.cens && pass > 0) {
        const z = (r.y - mu) / sigma
        y = mu + (sigma * phi(z)) / Math.max(1e-6, 1 - Phi(z))
      }
      const res = y - mu
      const h = pass === 0 || Math.abs(res) <= DELTA ? 1 : DELTA / Math.abs(res)
      const w = r.w * h
      if (!r.cens) {
        squares += r.w * res * res
        weights += r.w
      }
      for (let q = 0; q < r.ids.length; q++) {
        const i = r.ids[q] as number
        const vi = r.vals[q] as number
        b[i] = (b[i] as number) + w * vi * y
        const ai = a[i] as Float64Array
        for (let u = 0; u < r.ids.length; u++) {
          const j = r.ids[u] as number
          ai[j] = (ai[j] as number) + w * vi * (r.vals[u] as number)
        }
      }
    }
    const dense = a.map((row, i) => {
      const copy = Array.from(row)
      copy[i] = (copy[i] as number) + (ridge[i] as number)
      return copy
    })
    beta = solve(dense, Array.from(b))
    sigma = Math.max(0.15, Math.sqrt(squares / Math.max(1e-9, weights)))
  }
  return { names, beta, sigma }
}

export function predictLinear(model: Linear, x: Record<string, number>): number {
  let s = 0
  model.names.forEach((k, i) => {
    const v = x[k]
    if (v !== undefined) s += (model.beta[i] as number) * v
  })
  return s
}

/** The features of a case: one-hots for its labels and their pairs, numbers for its length and Haiku's reading. */
export function featuresOf(c: Case): Record<string, number> {
  const f: Record<string, number> = { '1': 1 }
  const sig = [...c.kinds].sort().join('+')
  for (const k of c.kinds) f[`k:${k}`] = (f[`k:${k}`] ?? 0) + 1
  f.parts = Math.log(Math.max(1, c.kinds.length))
  f[`s:${sig}`] = 1
  f[`j:${c.project}`] = 1
  f[`js:${c.project}:${sig}`] = 1
  if (c.pipeline !== undefined) {
    f[`p:${c.pipeline}`] = 1
    f[`pj:${c.pipeline}@${c.project}`] = 1
  }
  if (c.model !== undefined) f[`m:${c.model}`] = 1
  if (c.effort !== undefined) f[`e:${c.effort}`] = 1
  if (c.len !== undefined) f.len = c.len / 10
  const q = c.cue
  if (q !== undefined) {
    // The answer before in this session, around a minute; the context, as a share; the shape of the message.
    if (q.prev !== undefined && q.prev > 0) f.prev = (Math.log(q.prev) - Math.log(60_000)) / 2
    if (q.ctx !== undefined) f.ctx = q.ctx / 100
    if (q.fu === 1) f.fu = 1
    if (q.cb !== undefined) f.cb = Math.log1p(q.cb)
    if (q.pa !== undefined) f.pa = Math.log1p(q.pa)
    if (q.mt !== undefined) f.mt = Math.log1p(q.mt)
  }
  const s = c.f
  if (s !== undefined) {
    if (s.sc !== undefined) f[`sc:${s.sc}`] = 1
    if (s.files !== undefined) f.files = Math.log1p(s.files)
    if (s.tests === 1) f.tests = 1
    if (s.research === 1) f.research = 1
    if (s.deliv !== undefined) f.deliv = Math.log(Math.max(1, s.deliv))
  }
  return f
}

// ---- the opinions --------------------------------------------------------------------------------

/** An opinion of an answer's log working time, trained on the answers before it. */
export type Expert = { name: string; train(past: readonly Sample[]): (c: Case) => number | undefined }

const recencyOf = (n: number, i: number): number => 0.5 ** ((n - 1 - i) / HALF_LIFE)

export const REGRESSION: Expert = {
  name: 'regression',
  train(past) {
    if (past.length < MIN_FIT) return () => undefined
    const model = fitLinear(past.map((r, i) => ({ x: featuresOf(r), y: Math.log(r.active), w: recencyOf(past.length, i), ...(r.cens === true ? { cens: true } : {}) })))
    return c => predictLinear(model, featuresOf(c))
  },
}

/** How unlike two answers are, by their labels: the same kinds and project weigh most. */
function distanceOf(a: Case, sigA: string, b: Case, sigB: string): number {
  let d = sigA === sigB ? 0 : 1
  if (a.project !== b.project) d += 0.6
  if ((a.pipeline ?? '') !== (b.pipeline ?? '')) d += 0.8
  if (a.model !== undefined && b.model !== undefined && a.model !== b.model) d += 0.4
  if (a.len !== undefined && b.len !== undefined) d += Math.abs(a.len - b.len) * 0.12
  if (a.f?.sc !== undefined && b.f?.sc !== undefined) d += Math.abs(a.f.sc - b.f.sc) * 0.25
  if (a.f?.files !== undefined && b.f?.files !== undefined) d += Math.abs(Math.log1p(a.f.files) - Math.log1p(b.f.files)) * 0.2
  if ((a.cue?.fu ?? 0) !== (b.cue?.fu ?? 0)) d += 0.5
  if (a.cue?.prev !== undefined && b.cue?.prev !== undefined && a.cue.prev > 0 && b.cue.prev > 0) d += Math.abs(Math.log(a.cue.prev) - Math.log(b.cue.prev)) * 0.1
  return d
}

export const NEIGHBOURS: Expert = {
  name: 'neighbours',
  train(past) {
    const pool = past
      .filter(r => r.cens !== true)
      .slice(-300)
      .map(r => ({ r, sig: [...r.kinds].sort().join('+'), y: Math.log(r.active) }))
    if (pool.length < 10) return () => undefined
    const recency = pool.map((_, i) => recencyOf(pool.length, i))
    return c => {
      const sig = [...c.kinds].sort().join('+')
      // The nine nearest, kept in order as they are found: no sort of the whole pool for each answer.
      const near: { d: number; y: number; w: number }[] = []
      for (let i = 0; i < pool.length; i++) {
        const p = pool[i] as (typeof pool)[number]
        const d = distanceOf(c, sig, p.r, p.sig)
        if (near.length === 9 && d >= (near[8] as { d: number }).d) continue
        let at = near.length
        while (at > 0 && (near[at - 1] as { d: number }).d > d) at--
        near.splice(at, 0, { d, y: p.y, w: recency[i] as number })
        if (near.length > 9) near.pop()
      }
      return wquantile(near.map(n => ({ v: n.y, w: n.w * Math.exp(-2 * n.d) })), 0.5)
    }
  },
}

/** Haiku's guess of minutes, put on the scale of what happened: a line through its guesses and the times they turned out. */
export const HAIKU_GUESS: Expert = {
  name: 'haiku',
  train(past) {
    const rows = past.filter(r => r.cens !== true && r.f?.hm !== undefined && r.f.hm > 0)
    if (rows.length < 10) return () => undefined
    const model = fitLinear(
      rows.map((r, i) => ({ x: { '1': 1, g: Math.log((r.f?.hm ?? 1) * 60_000) }, y: Math.log(r.active), w: recencyOf(rows.length, i) })),
      name => (name === '1' ? 0 : 0.5),
    )
    return c => (c.f?.hm !== undefined && c.f.hm > 0 ? predictLinear(model, { '1': 1, g: Math.log(c.f.hm * 60_000) }) : undefined)
  },
}

// ---- weighting, calibration, the time left -------------------------------------------------------

/** What the forecast learned: the opinions trained on every answer, their weights, and the errors that set its ranges. */
export type Forecast = {
  n: number
  experts: { name: string; weight: number; error: number; predict: (c: Case) => number | undefined }[]
  /** Errors of the weighted opinion on answers it had not seen, in log time, newest last, with their recency weights. */
  residuals: { v: number; w: number }[]
  /** The miss rate the ranges aim at now: moved toward 1 − COVERAGE by how recent answers fell. */
  alpha: number
  /** How the weighted opinion did on answers it had not seen: the share inside its range, and its median error. */
  check: { n: number; held: number; mae: number }
  snapshot?: Snapshot
}

/**
 * The errors, with a wide spread of the forecast's own added, worth PRIOR answers: few errors under-state how far an
 * answer can stray, and an agent's answers stray far, by four times either way is common. As errors pile up the added
 * spread weighs less and less; it never narrows the range below what the errors themselves say.
 */
const PRIOR = 30
const PRIOR_Z = [-1.64, -1.28, -0.84, -0.52, -0.25, 0, 0.25, 0.52, 0.84, 1.28, 1.64]
export function withPrior(errors: readonly { v: number; w: number }[]): { v: number; w: number }[] {
  const whole = errors.reduce((sum, e) => sum + e.w, 0)
  const mean = whole > 0 ? errors.reduce((sum, e) => sum + e.w * e.v, 0) / whole : 0
  const sd = whole > 0 ? Math.sqrt(errors.reduce((sum, e) => sum + e.w * (e.v - mean) ** 2, 0) / whole) : 0
  const spread = Math.max(1, sd)
  const each = ((errors.length > 0 ? whole / errors.length : 1) * PRIOR) / PRIOR_Z.length
  return [...errors, ...PRIOR_Z.map(z => ({ v: z * spread, w: each }))]
}

/** How strongly the weights follow a lower error: e^(−η × mean absolute log error). */
const ETA = 4

/**
 * Learns the forecast from the answers in order: each opinion trained on the answers before each block and scored on
 * the block, the weights from those scores, the weighted opinion's errors for the ranges, and its level of coverage
 * moved online. Then every opinion trained on all of them, for the next answer.
 */
export function learnForecast(samples: readonly Sample[], experts: readonly Expert[]): Forecast | undefined {
  const n = samples.length
  if (n < MIN_FIT) return undefined
  const oos: (number | undefined)[][] = samples.map(() => experts.map(() => undefined))
  // Some six refits at most, however long the history: what it costs stays bounded.
  const block = Math.max(BLOCK, Math.ceil((n - MIN_FIT) / 6))
  for (let start = MIN_FIT; start < n; start += block) {
    const past = samples.slice(0, start)
    const trained = experts.map(e => e.train(past))
    for (let i = start; i < Math.min(n, start + block); i++) trained.forEach((t, j) => ((oos[i] as (number | undefined)[])[j] = t(samples[i] as Sample)))
  }
  // Weights, from each opinion's recent errors; the weighted opinion's error on each answer, from the weights before it.
  const loss = experts.map(() => ({ sum: 0, w: 0 }))
  const residuals: { v: number; w: number }[] = []
  const weightsNow = (): number[] => loss.map(l => (l.w > 0 ? Math.exp(-ETA * (l.sum / l.w)) : 0.05))
  let alpha = 1 - COVERAGE
  let held = 0
  let judged = 0
  let absErr = 0
  for (let i = MIN_FIT; i < n; i++) {
    const s = samples[i] as Sample
    const y = Math.log(s.active)
    const preds = oos[i] as (number | undefined)[]
    const ws = weightsNow()
    let num = 0
    let den = 0
    preds.forEach((p, j) => {
      if (p === undefined) return
      num += (ws[j] as number) * p
      den += ws[j] as number
    })
    if (den > 0 && s.cens !== true) {
      const mu = num / den
      const r = y - mu
      // The range this answer would have had, from the errors before it, at the level aimed at then.
      if (residuals.length >= 5) {
        const recent = withPrior(residuals.slice(-WINDOW))
        const lo = wquantile(recent, alpha / 2)
        const hi = wquantile(recent, 1 - alpha / 2)
        const miss = r < lo || r > hi ? 1 : 0
        judged += 1
        held += 1 - miss
        absErr += Math.abs(r)
        alpha = Math.min(0.6, Math.max(0.02, alpha + 0.02 * (1 - COVERAGE - miss)))
      }
      residuals.push({ v: r, w: 1 })
    }
    // Each opinion's error decays with time, so the weights follow who has been right lately.
    loss.forEach(l => {
      l.sum *= 0.98
      l.w *= 0.98
    })
    if (s.cens !== true) {
      preds.forEach((p, j) => {
        if (p === undefined) return
        const l = loss[j] as { sum: number; w: number }
        l.sum += Math.abs(y - p)
        l.w += 1
      })
    }
  }
  const recent = withPrior(residuals.slice(-WINDOW).map((r, i, all) => ({ v: r.v, w: recencyOf(all.length, i) })))
  const ws = weightsNow()
  return {
    n,
    experts: experts.map((e, j) => ({ name: e.name, weight: ws[j] as number, error: (loss[j] as { sum: number; w: number }).w > 0 ? (loss[j] as { sum: number }).sum / (loss[j] as { w: number }).w : Number.NaN, predict: e.train(samples) })),
    residuals: recent,
    alpha,
    check: { n: judged, held, mae: judged > 0 ? absErr / judged : Number.NaN },
    ...(learnSnapshot(samples, oos.map((preds, i) => combine(preds, ws, i < MIN_FIT))) ?? {}),
  }
}

function combine(preds: readonly (number | undefined)[], ws: readonly number[], skip: boolean): number | undefined {
  if (skip) return undefined
  let num = 0
  let den = 0
  preds.forEach((p, j) => {
    if (p === undefined) return
    num += (ws[j] as number) * p
    den += ws[j] as number
  })
  return den > 0 ? num / den : undefined
}

/** The weighted opinion of a case's log working time, and which opinions spoke. */
export function opinionOf(forecast: Forecast, c: Case): { mu: number; by: string[] } | undefined {
  let num = 0
  let den = 0
  const by: string[] = []
  for (const e of forecast.experts) {
    const p = e.predict(c)
    if (p === undefined || !Number.isFinite(p)) continue
    num += e.weight * p
    den += e.weight
    by.push(e.name)
  }
  return den > 0 ? { mu: num / den, by } : undefined
}

/** What is left, low, middle and high, in ms; or `long` when hardly any answer like it ever ran this long. */
export type Left = { lo: number; mid: number; hi: number } | 'long'

/**
 * The time left of an answer whose log working time is expected at `mu`, given it has worked `elapsed` ms: from the
 * whole times the errors say it could take, those still ahead of `elapsed`. At the start, the calibrated range itself.
 */
export function leftOf(forecast: Forecast, mu: number, elapsed: number): Left {
  const totals = forecast.residuals.map(r => ({ v: Math.exp(mu + r.v), w: r.w }))
  const whole = totals.reduce((s, x) => s + x.w, 0)
  const ahead = totals.filter(x => x.v > elapsed + 1_000).map(x => ({ v: x.v - elapsed, w: x.w }))
  const share = ahead.reduce((s, x) => s + x.w, 0) / Math.max(1e-9, whole)
  if (ahead.length < 3 || share < 0.03) return 'long'
  const a = forecast.alpha
  return { lo: wquantile(ahead, a / 2), mid: wquantile(ahead, 0.5), hi: wquantile(ahead, 1 - a / 2) }
}

// ---- the time left at a moment of the answer ---------------------------------------------------

/** A moment of an answer as the model of time left reads it. */
export type Moment = { elapsed: number; steps: number; todos?: { done: number; total: number; lastDoneAt?: number } }

export type Snapshot = { model: Linear; residuals: { gap: number; v: number; w: number }[]; n: number }

function momentFeatures(mu: number, m: Moment): Record<string, number> {
  const lt = Math.log(Math.max(1_000, m.elapsed))
  const x: Record<string, number> = { '1': 1, mu, lt, gap: lt - mu, st: Math.log1p(m.steps), pace: lt - Math.log(Math.max(1, m.steps)) }
  if (m.todos !== undefined && m.todos.total > 0) {
    x.td = 1
    x.tf = m.todos.done / m.todos.total
    x.tl = Math.log1p(m.todos.total - m.todos.done)
    if (m.todos.done > 0 && m.todos.lastDoneAt !== undefined) x.tp = Math.log(Math.max(1_000, m.todos.lastDoneAt / m.todos.done))
  }
  return x
}

/** The moments of a past answer the model trains on: at its steps, some of them, and at a quarter, half and three quarters. */
export function momentsOf(s: Sample): Moment[] {
  const tl = s.tl
  if (tl === undefined) return []
  const steps = tl.s
  const picked = steps.length <= 8 ? steps : Array.from({ length: 8 }, (_, i) => steps[Math.floor(((i + 0.5) * steps.length) / 8)] as number)
  const at = [...new Set([...picked, s.active * 0.25, s.active * 0.5, s.active * 0.75])].filter(t => t > 1_000 && t < s.active - 1_000).sort((a, b) => a - b)
  return at.map(t => momentAt(tl, t))
}

/** An answer's moment at `t` from its timeline. */
export function momentAt(tl: Timeline, t: number): Moment {
  const steps = tl.s.filter(x => x <= t).length
  const last = (tl.t ?? []).filter(x => x[0] <= t).pop()
  const firstDone = last !== undefined && last[1] > 0 ? (tl.t ?? []).filter(x => x[0] <= t && x[1] === last[1])[0]?.[0] : undefined
  return { elapsed: t, steps, ...(last !== undefined && last[2] > 0 ? { todos: { done: last[1], total: last[2], ...(firstDone !== undefined ? { lastDoneAt: firstDone } : {}) } } : {}) }
}

const gapBucket = (gap: number): number => (gap < -1 ? 0 : gap < 0 ? 1 : 2)

function learnSnapshot(samples: readonly Sample[], mus: readonly (number | undefined)[]): { snapshot: Snapshot } | undefined {
  const usable = samples.map((s, i) => ({ s, mu: mus[i], i })).filter((x): x is { s: Sample; mu: number; i: number } => x.mu !== undefined && x.s.tl !== undefined && x.s.cens !== true)
  if (usable.length < MIN_TIMELINES) return undefined
  const rowsOf = (xs: typeof usable): Row[] =>
    xs.flatMap(({ s, mu, i }) => {
      const ms = momentsOf(s)
      return ms.map(m => ({ x: momentFeatures(mu, m), y: Math.log(s.active - m.elapsed), w: recencyOf(samples.length, i) / ms.length }))
    })
  const residuals: { gap: number; v: number; w: number }[] = []
  const block = Math.max(10, Math.ceil(usable.length / 3))
  for (let start = Math.min(MIN_TIMELINES, usable.length - 1); start < usable.length; start += block) {
    const model = fitLinear(rowsOf(usable.slice(Math.max(0, start - 600), start)), () => 0.5, 1, 4)
    for (const { s, mu, i } of usable.slice(start, start + block)) {
      for (const m of momentsOf(s)) {
        const x = momentFeatures(mu, m)
        residuals.push({ gap: gapBucket(x.gap as number), v: Math.log(s.active - m.elapsed) - predictLinear(model, x), w: recencyOf(samples.length, i) })
      }
    }
  }
  if (residuals.length < 20) return undefined
  return { snapshot: { model: fitLinear(rowsOf(usable.slice(-800)), () => 0.5, 1, 4), residuals: residuals.slice(-WINDOW * 4), n: usable.length } }
}

/** The time left at a moment of the answer running now, by the model of moments: low, middle and high, in ms. */
export function snapshotLeft(snapshot: Snapshot, mu: number, m: Moment, alpha: number): { lo: number; mid: number; hi: number } {
  const x = momentFeatures(mu, m)
  const pred = predictLinear(snapshot.model, x)
  const bucket = gapBucket(x.gap as number)
  const own = snapshot.residuals.filter(r => r.gap === bucket)
  const rs = own.length >= 15 ? own : snapshot.residuals
  return { lo: Math.exp(pred + wquantile(rs, alpha / 2)), mid: Math.exp(pred + wquantile(rs, 0.5)), hi: Math.exp(pred + wquantile(rs, 1 - alpha / 2)) }
}

/** How much the model of moments is trusted beside the whole-time forecast: more with more answers behind it. */
export const snapshotWeight = (snapshot: Snapshot | undefined): number => (snapshot === undefined ? 0 : snapshot.n / (snapshot.n + 40))

/** Two ranges of time left blended in log time: `w` of the first. */
export function blendLeft(a: { lo: number; mid: number; hi: number }, b: { lo: number; mid: number; hi: number }, w: number): { lo: number; mid: number; hi: number } {
  const g = (x: number, y: number): number => Math.exp(w * Math.log(Math.max(1, x)) + (1 - w) * Math.log(Math.max(1, y)))
  return { lo: g(a.lo, b.lo), mid: g(a.mid, b.mid), hi: g(a.hi, b.hi) }
}

// ---- scoring -------------------------------------------------------------------------------------

/** How an estimator did: the share of answers inside its range, its range's width and its middle's error, in log time; and the interval score. */
export type Score = { n: number; held: number; width: number; mae: number; interval: number; end: number }

export const emptyScore = (): Score => ({ n: 0, held: 0, width: 0, mae: 0, interval: 0, end: 0 })

/** Adds one judgement: what was left, against a range of it and its middle. The interval score is width plus the misses' distance, scaled by the level. */
export function judge(score: Score, actual: number, lo: number, mid: number, hi: number, elapsed = 0): void {
  const y = Math.log(Math.max(1_000, actual))
  const l = Math.log(Math.max(1_000, Math.min(lo, hi)))
  const h = Math.log(Math.max(1_000, Math.max(lo, hi)))
  const m = Math.log(Math.max(1_000, mid))
  const a = 1 - COVERAGE
  score.n += 1
  score.held += y >= l - 1e-9 && y <= h + 1e-9 ? 1 : 0
  score.width += h - l
  score.mae += Math.abs(y - m)
  score.interval += h - l + (2 / a) * Math.max(0, l - y) + (2 / a) * Math.max(0, y - h)
  // How far the end it expects is from the real end, as a share of the whole: what a person watching the bar feels.
  score.end += Math.abs(Math.log((elapsed + Math.max(1_000, mid)) / (elapsed + Math.max(1_000, actual))))
}

export const meanOf = (s: Score): Score => (s.n === 0 ? s : { n: s.n, held: s.held / s.n, width: s.width / s.n, mae: s.mae / s.n, interval: s.interval / s.n, end: s.end / s.n })
