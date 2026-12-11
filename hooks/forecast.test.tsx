import { expect, test } from 'claude-code/testing'

import type { On } from 'claude-code'

import { activeOf, cueFrom, estimateOf, historyFor, learn, learnAll, newRun, projectOf, recordFrom, shapeOf, smoothed } from './answer'
import type { AnswerRecord, Kind } from './answer'
import { backtest, statsOf } from './backtest'
import { COVERAGE, emptyScore, fitLinear, leftOf, meanOf, opinionOf, predictLinear } from './forecast'
const emptyScoreStub = emptyScore
import { readingFromReply } from './kinds'
import { exportOf, importOf, mergeHistory } from './sync'
import { stringsFor } from './text'

declare const console: { log: (s: string) => void }
declare const performance: { now(): number }
declare const setTimeout: (run: () => void, ms: number) => unknown
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))
const t = stringsFor('en')

// ---- a history with the structure real ones have -----------------------------------------------

/** A seeded generator, so every run of the tests sees the same answers. */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296)
}
const normal = (r: () => number): number => Math.sqrt(-2 * Math.log(Math.max(1e-9, r()))) * Math.cos(2 * Math.PI * r())

const PROJECTS = ['/work/solo', '/work/platform-ui', '/work/backstage'].map(projectOf)
const BASE: Record<string, number> = { question: 40_000, fix: 120_000, build: 600_000, review: 300_000, research: 240_000, test: 180_000, other: 15_000 }

/**
 * Answers whose working time is a product of what was asked, where, on which model, and how big Haiku read it to be,
 * with log-normal noise; steps at a pace; todos on the larger ones; Haiku's own guess right in scale but noisy; one
 * in twenty interrupted early.
 */
export function synthetic(n: number, seed = 7, withTimelines = true): AnswerRecord[] {
  const r = rng(seed)
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T
  const out: AnswerRecord[] = []
  // Sessions of a few answers each: a session's work runs alike (its answers share a factor), its context fills up,
  // and the answer before is the best clue to the next.
  let sessionFactor = 1
  let prev: number | undefined
  let ctx = 5
  for (let i = 0; i < n; i++) {
    if (i % 6 === 0) {
      sessionFactor = Math.exp(0.45 * normal(r))
      prev = undefined
      ctx = 5
    }
    const isFollowUp = prev !== undefined && r() < 0.2
    const paths = Math.floor(r() * 4)
    const kinds: Kind[] = r() < 0.25 ? [pick(['fix', 'build', 'review'] as const), 'test'] : [pick(['question', 'fix', 'fix', 'build', 'review', 'research', 'test', 'other'] as const)]
    const project = pick(PROJECTS)
    const model = r() < 0.7 ? 'opus 5.5' : 'sonnet 5.5'
    const sc = Math.min(4, Math.max(0, Math.round((kinds.includes('build') ? 3 : kinds.includes('question') ? 0 : 2) + normal(r) * 0.7)))
    const files = Math.max(0, Math.round(sc * 2 + normal(r)))
    const projectFactor = project === PROJECTS[1] ? 1.8 : project === PROJECTS[2] ? 0.7 : 1
    const mean = kinds.reduce((s, k) => s + (BASE[k] ?? 60_000), 0) * projectFactor * (model === 'sonnet 5.5' ? 0.75 : 1) * 1.45 ** (sc - 2) * sessionFactor * (isFollowUp ? 0.35 : 1) * (1 + ctx / 200) * 1.08 ** paths
    const active = Math.max(3_000, mean * Math.exp(0.45 * normal(r)))
    const hm = Math.max(0.05, (mean / 60_000) * Math.exp(0.6 * normal(r)) * 0.6)
    const isCut = r() < 0.05
    const ran = isCut ? active * (0.2 + 0.5 * r()) : active
    const pace = 9_000 * Math.exp(0.3 * normal(r))
    const steps = Array.from({ length: Math.max(1, Math.floor(ran / pace)) }, (_, k) => Math.round(k * pace))
    const todoTotal = active > 240_000 ? 2 + Math.floor(r() * 5) : 0
    const todoAt: [number, number, number][] = todoTotal > 0 ? Array.from({ length: todoTotal + 1 }, (_, k) => [Math.round(k === 0 ? 5_000 : (active * k) / (todoTotal + 0.4)), k, todoTotal] as [number, number, number]).filter(x => x[0] < ran) : []
    out.push({
      at: 1_700_000_000_000 + i * 600_000,
      kinds,
      project,
      ms: Math.round(ran),
      waitedMs: 0,
      steps: steps.length,
      todos: todoTotal,
      subagents: 0,
      model,
      len: Math.round(5 + sc + normal(r)),
      f: { sc, files, tests: kinds.includes('test') ? 1 : 0, research: kinds.includes('research') ? 1 : 0, deliv: kinds.length, hm: Math.round(hm * 100) / 100 },
      ...(withTimelines ? { tl: { s: steps.slice(0, 40), ...(todoAt.length > 0 ? { t: todoAt } : {}) } } : {}),
      ...(isCut ? { cens: true as const } : {}),
      cue: { ...(prev !== undefined ? { prev: Math.round(prev) } : {}), ctx: Math.round(ctx), ...(isFollowUp ? { fu: 1 as const } : {}), cb: 0, pa: paths, mt: 0 },
    })
    if (!isCut) prev = active
    ctx = Math.min(95, ctx + 8 + r() * 10)
  }
  return out
}

// ---- the gate: a change is kept only if it scores better ------------------------------------------

test('the gate: on answers it had not seen, the forecast beats the records\' percentiles on every measure, and its ranges hold about as often as they say', () => {
  const history = synthetic(360)
  const forecast = backtest(history, true, 30)
  const records = backtest(history, false, 30)
  const f = meanOf(forecast.all)
  const r = meanOf(records.all)
  console.log(`@@GATE forecast ${JSON.stringify(f)} none ${forecast.none} · records ${JSON.stringify(r)} none ${records.none}`)
  for (const [i, s] of forecast.at.entries()) console.log(`@@GATE at ${['start', '1/4', '1/2', '3/4'][i]}: forecast ${JSON.stringify(meanOf(s))} · records ${JSON.stringify(meanOf(records.at[i] ?? s))}`)
  // Better: a lower interval score, a smaller miss of the middle, a range that holds more.
  expect(f.interval).toBeLessThan(r.interval)
  expect(f.mae).toBeLessThan(r.mae)
  expect(f.held).toBeGreaterThan(r.held)
  // Calibrated: about COVERAGE of answers inside the range, neither lazy nor overconfident.
  expect(f.held).toBeGreaterThan(COVERAGE - 0.12)
  expect(f.held).toBeLessThan(COVERAGE + 0.12)
  // And it tightens as the answer goes: the end it expects is nearer the real end at each point than at the one before.
  const ends = forecast.at.map(s => meanOf(s).end)
  expect(ends[1] ?? 1).toBeLessThan(ends[0] ?? 0)
  expect(ends[2] ?? 1).toBeLessThan(ends[1] ?? 0)
  expect(ends[3] ?? 1).toBeLessThan(ends[2] ?? 0)
})

test('what the session and the message\'s shape say earn their place: with them the forecast scores better at the start than without', () => {
  const history = synthetic(360, 61)
  const stripped = history.map(r => {
    const { cue: _cue, ...rest } = r
    void _cue
    return rest as AnswerRecord
  })
  const withCues = meanOf(backtest(history, true, 30).at[0] ?? emptyScoreStub())
  const without = meanOf(backtest(stripped, true, 30).at[0] ?? emptyScoreStub())
  console.log(`@@CUES at start with ${JSON.stringify(withCues)} · without ${JSON.stringify(without)}`)
  expect(withCues.interval).toBeLessThan(without.interval)
  expect(withCues.mae).toBeLessThan(without.mae)
})

test('a message\'s shape is numbers alone: a follow-up, code blocks, file paths and mentions', () => {
  expect(shapeOf('yes, go ahead')).toEqual({ fu: 1, cb: 0, pa: 0, mt: 0 })
  expect(shapeOf('continue')).toEqual({ fu: 1, cb: 0, pa: 0, mt: 0 })
  expect(shapeOf('yes but first rewrite the whole export module, then add tests for hooks/answer.ts and src/app/main.tsx')).toEqual({ cb: 0, pa: 2, mt: 0 })
  expect(shapeOf('look at @hooks/kinds.ts\n```ts\nconst a = 1\n```\nand ```b```')).toEqual({ cb: 2, pa: 1, mt: 1 })
  // Read back: numbers in range or dropped.
  expect(cueFrom({ prev: 61_234.6, ctx: 140, fu: 1, cb: -1, pa: 3, mt: 'x' })).toEqual({ prev: 61_235, fu: 1, pa: 3 })
})

test('with no timelines the forecast still beats the percentiles at the start, where only the message is known', () => {
  const history = synthetic(300, 11, false)
  const f = meanOf(backtest(history, true, 30).at[0] ?? backtest(history, true, 30).all)
  const r = meanOf(backtest(history, false, 30).at[0] ?? backtest(history, false, 30).all)
  expect(f.interval).toBeLessThan(r.interval)
  expect(f.mae).toBeLessThan(r.mae)
})

test('the ranges, scored as they were learned on answers not yet seen, hold close to their aim', () => {
  const learned = learnAll(synthetic(400, 3))
  const check = learned.forecast?.check
  expect(check?.n).toBeGreaterThan(300)
  const held = (check?.held ?? 0) / (check?.n ?? 1)
  expect(held).toBeGreaterThan(COVERAGE - 0.08)
  expect(held).toBeLessThan(COVERAGE + 0.08)
  // Every opinion spoke and has a weight; the regression, which sees the most, weighs at least as much as Haiku's raw guess.
  const by = new Map(learned.forecast?.experts.map(e => [e.name, e.weight]))
  expect([...by.keys()]).toEqual(['regression', 'neighbours', 'records', 'haiku'])
  expect(by.get('regression') ?? 0).toBeGreaterThanOrEqual((by.get('haiku') ?? 0) * 0.8)
})

// ---- the parts ---------------------------------------------------------------------------------

test('the regression learns effects that multiply, leans a group seen twice toward the rest, and resists one answer you walked away from', () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({ x: { '1': 1, 'k:fix': 1, ...(i % 2 === 0 ? { 'j:a': 1 } : { 'j:b': 1 }) }, y: Math.log(i % 2 === 0 ? 60_000 : 120_000), w: 1 }))
  const fit = fitLinear(rows)
  // Twice as long in project b: learned close to it, pulled a little toward no difference by the penalty.
  const ratio = Math.exp(predictLinear(fit, { '1': 1, 'k:fix': 1, 'j:b': 1 }) - predictLinear(fit, { '1': 1, 'k:fix': 1, 'j:a': 1 }))
  expect(ratio).toBeGreaterThan(1.6)
  expect(ratio).toBeLessThanOrEqual(2)
  // One answer of ten hours among them barely moves the fit.
  const outlier = fitLinear([...rows, { x: { '1': 1, 'k:fix': 1, 'j:a': 1 }, y: Math.log(36_000_000), w: 1 }])
  expect(Math.exp(predictLinear(outlier, { '1': 1, 'k:fix': 1, 'j:a': 1 }))).toBeLessThan(80_000)
})

test('an interrupted answer teaches that its kind takes at least as long as it ran, never less', () => {
  const ended = Array.from({ length: 30 }, () => ({ x: { '1': 1 }, y: Math.log(60_000), w: 1 }))
  const cut = Array.from({ length: 10 }, () => ({ x: { '1': 1 }, y: Math.log(90_000), w: 1, cens: true }))
  expect(Math.exp(predictLinear(fitLinear([...ended, ...cut]), { '1': 1 }))).toBeGreaterThan(Math.exp(predictLinear(fitLinear(ended), { '1': 1 })))
  // As a record: kept, marked, never judged, and absent from the percentiles.
  const history = synthetic(60, 5)
  const record = recordFrom({ ...history[0], cens: true })
  expect(record?.cens).toBe(true)
  expect(learn([...history, { ...(history[0] as AnswerRecord), cens: true, ms: 99_000_000 }]).groups.get('all')?.n).toBe(learn(history).groups.get('all')?.n)
})

test('the time left is the share of answers like it still going: a range at the start, a later end once past the middle, and "long" far past every one', () => {
  const learned = learnAll(synthetic(300, 9))
  const fc = learned.forecast
  expect(fc).toBeDefined()
  const op = opinionOf(fc as NonNullable<typeof fc>, { kinds: ['fix'], project: PROJECTS[0] as string, model: 'opus 5.5', f: { sc: 2, files: 4 } })
  const mu = op?.mu ?? 0
  const atStart = leftOf(fc as NonNullable<typeof fc>, mu, 0)
  const pastMiddle = leftOf(fc as NonNullable<typeof fc>, mu, Math.exp(mu) * 1.5)
  expect(atStart).not.toBe('long')
  expect(pastMiddle).not.toBe('long')
  if (atStart !== 'long' && pastMiddle !== 'long') {
    expect(atStart.lo).toBeLessThan(atStart.mid)
    expect(atStart.mid).toBeLessThan(atStart.hi)
    // Past the usual time, the end it expects is later than the start's expected end.
    expect(Math.exp(mu) * 1.5 + pastMiddle.mid).toBeGreaterThan(atStart.mid)
  }
  expect(leftOf(fc as NonNullable<typeof fc>, mu, Math.exp(mu) * 200)).toBe('long')
})

test('during an answer the model of moments narrows the range as the todos are done', () => {
  const learned = learnAll(synthetic(300, 13))
  expect(learned.forecast?.snapshot?.n).toBeGreaterThan(50)
  const run = newRun(0, '/work/solo')
  run.kinds = ['build']
  run.kindsFrom = 'haiku'
  run.model = 'opus 5.5'
  run.f = { sc: 3, files: 6 }
  const early = estimateOf(run, 30_000, learned, [])
  run.steps = 40
  run.todos = new Map([['w0', 'completed'], ['w1', 'completed'], ['w2', 'completed'], ['w3', 'in_progress']])
  run.doneAt = [150_000, 300_000, 450_000]
  const late = estimateOf(run, 500_000, learned, [])
  expect(early.source).toBe('forecast')
  expect(late.source).toBe('forecast')
  const width = (e: typeof early): number => Math.log((e.hiMs ?? 1) / Math.max(1, e.loMs ?? 1))
  expect(width(late)).toBeLessThan(width(early))
  expect(late.hiMs ?? 0).toBeLessThan(early.hiMs ?? 0)
})

test('the range drawn eases toward a new one over a few seconds, and jumps at once when it changes by more than half again', () => {
  const run = newRun(0, '/work/solo')
  const est = (lo: number, hi: number, at: number) => ({ state: 'estimate' as const, activeMs: at, elapsedMs: at, loMs: lo, hiMs: hi })
  smoothed(run, est(100_000, 200_000, 10_000), 10_000)
  const eased = smoothed(run, est(120_000, 240_000, 11_000), 11_000)
  expect(eased.hiMs ?? 0).toBeGreaterThan(200_000 - 1_000)
  expect(eased.hiMs ?? 0).toBeLessThan(240_000)
  const jumped = smoothed(run, est(600_000, 900_000, 12_000), 12_000)
  expect(jumped.hiMs).toBe(900_000)
})

test('Haiku\'s reading of size counts only within its ranges, and the kinds alone still count when the rest is wrong', () => {
  expect(readingFromReply('{"parts":["fix","test"],"scope":"file","files":2,"tests":true,"research":false,"deliverables":2,"minutes":6.234}')).toEqual({ kinds: ['fix', 'test'], f: { sc: 2, files: 2, tests: 1, research: 0, deliv: 2, hm: 6.23 } })
  expect(readingFromReply('{"parts":["fix"],"scope":"galaxy","files":-3,"minutes":99999}')).toEqual({ kinds: ['fix'] })
  expect(readingFromReply('{"parts":["nonsense"]}')).toBeUndefined()
})

test('what Haiku is told of this machine\'s answers is labels and numbers alone', () => {
  const history = synthetic(80, 21).map(r => ({ ...r, project: PROJECTS[0] as string }))
  const text = historyFor(learn(history), history, PROJECTS[0] as string, [{ key: 'npm test', mid: 1_800_000 }])
  expect(text).toContain('In this project, by kind')
  expect(text).toContain('npm test 30 min')
  expect(text).not.toMatch(/\/work|solo/)
})

test('a history carried to another machine merges each answer once, in order, and a file of anything else is refused', () => {
  const a = synthetic(30, 1)
  const b = [...synthetic(30, 2).map(r => ({ ...r, at: r.at + 1 })), ...a.slice(0, 10)]
  const text = exportOf(b, { durations: { 'npm test': [70_000] }, ends: { 'npm run dev': ['stop'] } })
  const read = importOf(text)
  expect(read?.answers.length).toBe(40)
  const merged = mergeHistory(a, read?.answers ?? [])
  expect(merged.length).toBe(60)
  expect(merged.every((r, i) => i === 0 || r.at >= (merged[i - 1] as AnswerRecord).at)).toBe(true)
  expect(importOf('{"answers":[]}')).toBeUndefined()
  expect(importOf('not json')).toBeUndefined()
})

test('the stats say what was learned, how the ranges held and how the forecast replays against the percentiles', () => {
  const history = synthetic(120, 17)
  const text = statsOf(history, learnAll(history), t)
  console.log(`@@STATS\n${text}`)
  expect(text).toContain('Learned from 120 answers')
  expect(text).toMatch(/Opinions, by how right they have been lately: regression \d+%/)
  expect(text).toMatch(/- forecast: held \d+%/)
  expect(text).toMatch(/- records' percentiles: held \d+%/)
  expect(statsOf(history.slice(0, 5), learnAll(history.slice(0, 5)), t)).toContain('The forecast starts at 20 answers; 5 so far')
})

test('principle 3: learning from 2000 answers stays within its budget, and an estimate while drawing within a millisecond or so', () => {
  const history = synthetic(2000, 23)
  const t0 = performance.now()
  const learned = learnAll(history)
  const learnMs = performance.now() - t0
  const run = newRun(0, '/work/solo')
  run.kinds = ['fix']
  run.kindsFrom = 'haiku'
  const t1 = performance.now()
  for (let i = 0; i < 100; i++) estimateOf(run, 60_000 + i, learned, [])
  const estimateMs = (performance.now() - t1) / 100
  console.log(`@@COST learnAll(2000) ${learnMs.toFixed(0)} ms · estimate ${estimateMs.toFixed(3)} ms`)
  expect(learnMs).toBeLessThan(4_000)
  expect(estimateMs).toBeLessThan(5)
  // The store holds them: 2000 records with timelines well under the 4 MiB it allows.
  expect(JSON.stringify(history).length).toBeLessThan(2_000_000)
  expect(history.every(r => activeOf(r) > 0)).toBe(true)
})

// ---- through the mod -----------------------------------------------------------------------------

const PANE = { plugin: 'lot-map-logs', component: 'Pane', requestId: 'lot-map-progress', props: { title: 'Answer progress', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as const

function engine(on: On, reply = '{"parts":["fix"],"scope":"file","files":2,"tests":false,"research":false,"deliverables":1,"minutes":3}') {
  let now = 1_000_000
  const kept = new Map<string, unknown>()
  const asked: { system: string; prompt: string }[] = []
  const files = new Map<string, string>()
  const composed: string[] = []
  on('clock.now', () => ({ value: now }))
  on('clock.every', () => ({ value: undefined }))
  on('store.get', (_, e) => ({ value: kept.get(e.key) ?? null }))
  on('store.set', (_, e) => (kept.set(e.key, e.value), { value: undefined }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('command.register', (_, x) => ({ value: { command: x.name } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('model.complete', (_, e) => {
    asked.push({ system: e.system ?? '', prompt: e.prompt })
    return { value: { isAnswered: true, text: e.system?.includes('todo list') === true ? '{"minutes":12}' : reply, usage: {} } } as never
  })
  on('fs.write', (_, e) => {
    const w = e as unknown as { path: string; text: string }
    files.set(w.path, w.text)
    return { value: undefined } as never
  })
  on('fs.read', (_, e) => {
    const text = files.get((e as unknown as { path: string }).path)
    if (text === undefined) throw new Error('ENOENT')
    return { value: text } as never
  })
  on('prompt.compose', () => ({ sections: [{ id: 'engine', text: 'base', scope: 'shared' }] }) as never)
  on('tool.call', (_, e) => (e.tool === 'TaskCreate' ? { result: { task: { id: '7', subject: 'x' } } } : { result: {} }) as never)
  on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', () => ({ text: '' }))
  on('command.run', () => ({ text: '' }) as never)
  return { at: (ms: number) => (now = ms), kept, asked, files, composed }
}

test('Haiku is given what answers here took before beside the message, and what it reads of the size is kept as numbers', async ($, on) => {
  const e = engine(on)
  e.kept.set('answerHistory', synthetic(40, 31).map(r => ({ ...r, project: projectOf('/work/solo'), at: 1 })))
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'fix the typo hunter2-secret in the export', turnId: 't1' } as never)
  await settle()
  expect(e.asked.length).toBe(1)
  expect(e.asked[0]?.prompt).toContain('<history>')
  expect(e.asked[0]?.prompt).toContain('In this project, by kind')
  e.at(1_120_000)
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  const kept = e.kept.get('answerHistory') as AnswerRecord[]
  expect(kept[kept.length - 1]?.f).toEqual({ sc: 2, files: 2, tests: 0, research: 0, deliv: 1, hm: 3 })
  // What the session and the message's shape said: numbers, no words.
  expect(kept[kept.length - 1]?.cue).toEqual({ cb: 0, pa: 0, mt: 0 })
  expect(JSON.stringify([...e.kept])).not.toContain('hunter2')
})

test('an interrupted answer is kept as at least as long as it ran, and never shown as done', async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'fix it', turnId: 't1' } as never)
  await settle()
  e.at(1_030_000)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: true, turnId: 't1', reason: 'aborted' } as never)
  const kept = e.kept.get('answerHistory') as AnswerRecord[]
  expect(kept.length).toBe(1)
  expect(kept[0]?.cens).toBe(true)
  expect(kept[0]?.ms).toBe(30_000)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^done in/ })).toBeUndefined()
  await ui.unmount()
})

test('with todoFirst off, the default, the mod adds nothing to the system prompt', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  const composed = (await $.prompt.compose({ model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: [], tools: [], outputStyle: null, traits: [] } as never)) as unknown as { sections: { id: string }[] }
  expect(composed.sections.map(s => s.id)).toEqual(['engine'])
})

test('with todoFirst on, one line asking for the todo list first goes at the end of the system prompt, in the session\'s part', { options: { todoFirst: true } }, async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  const composed = (await $.prompt.compose({ model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: [], tools: [], outputStyle: null, traits: [] } as never)) as unknown as { sections: { id: string; text: string; scope: string }[] }
  expect(composed.sections.map(s => s.id)).toEqual(['engine', 'lot-map-logs:todo-first'])
  expect(composed.sections[1]?.scope).toBe('session')
  expect(composed.sections[1]?.text).toContain('todo list')
})

test('with todoEstimate on, Haiku reads the todo list once, and its titles are never kept', { options: { todoEstimate: true } }, async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'build the export', turnId: 't1' } as never)
  await settle()
  await $.tool.call({ tool: 'TodoWrite', todos: [{ content: 'Write the hunter2-secret parser', status: 'in_progress', activeForm: 'x' }, { content: 'Add tests', status: 'pending', activeForm: 'y' }] } as never)
  await settle()
  await $.tool.call({ tool: 'TodoWrite', todos: [{ content: 'Write the hunter2-secret parser', status: 'completed', activeForm: 'x' }, { content: 'Add tests', status: 'pending', activeForm: 'y' }] } as never)
  await settle()
  const todoCalls = e.asked.filter(a => a.system.includes('todo list'))
  expect(todoCalls.length).toBe(1)
  expect(todoCalls[0]?.prompt).toContain('hunter2-secret parser')
  e.at(1_200_000)
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  const kept = e.kept.get('answerHistory') as AnswerRecord[]
  expect(kept[0]?.te).toEqual([0, 12])
  expect(JSON.stringify([...e.kept])).not.toContain('hunter2')
})

test('with todoEstimate off, the default, a todo list goes to no model', async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'build the export', turnId: 't1' } as never)
  await settle()
  await $.tool.call({ tool: 'TodoWrite', todos: [{ content: 'A', status: 'in_progress', activeForm: 'x' }, { content: 'B', status: 'pending', activeForm: 'y' }] } as never)
  await settle()
  expect(e.asked.filter(a => a.system.includes('todo list')).length).toBe(0)
})

test('/lot-map-export writes the history to one file in the folder, and /lot-map-import merges it back once', async ($, on) => {
  const e = engine(on)
  e.kept.set('answerHistory', synthetic(25, 41))
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  const wrote = (await $.command.run({ command: 'lot-map-export', args: '', origin: { kind: 'composer' } } as never)) as unknown as { text: string }
  expect(wrote.text).toContain('Wrote 25 answers to lot-map-history.json')
  expect([...e.files.keys()].map(k => k.split('/').pop())).toEqual(['lot-map-history.json'])
  e.kept.set('answerHistory', synthetic(25, 42))
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  const merged = (await $.command.run({ command: 'lot-map-import', args: '', origin: { kind: 'composer' } } as never)) as unknown as { text: string }
  expect(merged.text).toBe('Merged: 25 answers added, 50 kept.')
  const again = (await $.command.run({ command: 'lot-map-import', args: '', origin: { kind: 'composer' } } as never)) as unknown as { text: string }
  expect(again.text).toBe('Merged: 0 answers added, 50 kept.')
})

test('/lot-map-stats reports in the transcript, and with no file /lot-map-import says so', async ($, on) => {
  const e = engine(on)
  e.kept.set('answerHistory', synthetic(40, 43))
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  const stats = (await $.command.run({ command: 'lot-map-stats', args: '', origin: { kind: 'composer' } } as never)) as unknown as { text: string }
  expect(stats.text).toContain('Answer progress: how accurate')
  const none = (await $.command.run({ command: 'lot-map-import', args: '', origin: { kind: 'composer' } } as never)) as unknown as { text: string }
  expect(none.text).toBe('No lot-map-history.json in this folder, or not one this mod wrote.')
  void e
})

test('once the forecast speaks, the head says how often its ranges held', async ($, on) => {
  const e = engine(on)
  e.kept.set('answerHistory', synthetic(120, 47))
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'fix the export', turnId: 't1' } as never)
  await settle()
  e.at(1_010_000)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Right \d+ times in 10 · \d+ answers$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^About .* left$/ })).toBeDefined()
  await ui.unmount()
})

test('sessions share one history: an answer saved here keeps the ones another session saved meanwhile, and the next message here learns from them', async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'fix it', turnId: 't1' } as never)
  await settle()
  // Meanwhile another session on this machine saves 30 answers of its own.
  e.kept.set('answerHistory', synthetic(30, 51))
  e.at(1_060_000)
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  expect((e.kept.get('answerHistory') as AnswerRecord[]).length).toBe(31)
  // This session's first answer has no answer before it to go by.
  expect((e.kept.get('answerHistory') as AnswerRecord[]).find(r => r.at === 1_060_000)?.cue?.prev).toBeUndefined()
  // And 30 more while this one is idle: the next message reads them in, and the forecast speaks from them.
  e.kept.set('answerHistory', [...(e.kept.get('answerHistory') as AnswerRecord[]), ...synthetic(30, 52).map(r => ({ ...r, at: r.at + 5 }))])
  await $.turn.start({ text: 'fix the export', turnId: 't2' } as never)
  await settle()
  await settle()
  e.at(1_070_000)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /Right \d+ times in 10|Learning from 61 answers/ })).toBeDefined()
  await ui.unmount()
  e.at(1_130_000)
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as never)
  expect((e.kept.get('answerHistory') as AnswerRecord[]).length).toBe(62)
  // The second carries the first's working time: the session's own clue to the next.
  expect((e.kept.get('answerHistory') as AnswerRecord[]).find(r => r.at === 1_130_000)?.cue?.prev).toBe(60_000)
})
