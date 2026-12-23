import { expect, test } from 'claude-code/testing'

import type { On } from 'claude-code'

import { estimateOf, kindCosts, learn, newRun, noteFirstEstimate, priorOf, projectOf, recordFrom, recordOf, setTodos, reach } from './answer'
import type { AnswerRecord, Kind } from './answer'
import { ENDED_SHOWN_MS, answerBar, callsOf, answerLines, recentOf, runningOf, spanOf, taskLines, tasksOf } from './answer-view'
import type { Entry } from '../types'
import { taskNotice } from './feed'
import { isOpenEndedBy } from './progress'
import { commandOf, kindsByWords, kindsFromReply } from './kinds'
import { spendMeter, usdText } from './spend'
import { stringsFor } from './text'

const t = stringsFor('en')
const SOLO = projectOf('/work/solo')
const OTHER = projectOf('/work/other')

const rec = (kinds: Kind[], ms: number, more: Partial<AnswerRecord> = {}): AnswerRecord => ({ at: 1, kinds, project: SOLO, ms, waitedMs: 0, steps: 3, todos: 0, subagents: 0, ...more })

/** Ten answers each of two kinds: questions take about a minute, reviews about ten. */
const HISTORY: AnswerRecord[] = [
  ...Array.from({ length: 10 }, (_, i) => rec(['question'], 50_000 + i * 2_000)),
  ...Array.from({ length: 10 }, (_, i) => rec(['review'], 540_000 + i * 12_000)),
]

test('each kind of message is expected to take its own time, learned from the answers before', () => {
  const learned = learn(HISTORY)
  const question = priorOf(learned, { kinds: ['question'], project: SOLO })
  const review = priorOf(learned, { kinds: ['review'], project: SOLO })
  expect(question?.basis).toBe('kind')
  expect(review?.basis).toBe('kind')
  expect(question?.mid).toBeGreaterThan(55_000)
  expect(question?.mid).toBeLessThan(65_000)
  expect(review?.mid).toBeGreaterThan(560_000)
  expect(review?.mid).toBeLessThan(620_000)
  // The middle half, low to high, holds the median.
  expect(review?.lo).toBeLessThanOrEqual(review?.mid ?? 0)
  expect(review?.hi).toBeGreaterThanOrEqual(review?.mid ?? 0)
})

test('a project of its own falls back to the kind across projects, and a kind never seen to every answer', () => {
  const learned = learn(HISTORY)
  expect(priorOf(learned, { kinds: ['review'], project: OTHER })?.basis).toBe('kind')
  expect(priorOf(learned, { kinds: ['research'], project: SOLO })?.basis).toBe('all')
  expect(priorOf(learn([]), { kinds: ['review'], project: SOLO })).toBeUndefined()
})

test('a message of several parts is the sum of what each part costs, learned from answers of one part or more', () => {
  // Fixes take about a minute, tests two, and answers that did both about three.
  const mixed = [
    ...Array.from({ length: 6 }, (_, i) => rec(['fix'], 58_000 + i * 800)),
    ...Array.from({ length: 6 }, (_, i) => rec(['test'], 118_000 + i * 800)),
    ...Array.from({ length: 4 }, (_, i) => rec(['fix', 'test'], 178_000 + i * 800)),
  ]
  const costs = kindCosts(mixed, () => 1)
  expect(costs.fix).toBeGreaterThan(50_000)
  expect(costs.fix).toBeLessThan(70_000)
  expect(costs.test).toBeGreaterThan(110_000)
  expect(costs.test).toBeLessThan(130_000)
  // Fix, test and fix again was never asked: its parts are summed, with a wide band.
  const prior = priorOf(learn(mixed), { kinds: ['fix', 'test', 'fix'], project: SOLO })
  expect(prior?.basis).toBe('parts')
  expect(prior?.mid).toBeGreaterThan(220_000)
  expect(prior?.mid).toBeLessThan(260_000)
})

test('the todos take over the estimate as they are done, and its band narrows', () => {
  const learned = learn([...HISTORY, ...Array.from({ length: 4 }, () => rec(['fix'], 120_000, { todos: 4 }))])
  const run = newRun(0, '/work/solo')
  run.kinds = ['fix']
  run.kindsFrom = 'words'
  const todos = (done: number) => new Map(Array.from({ length: 4 }, (_, i) => [`w${i}`, i < done ? ('completed' as const) : ('pending' as const)]))
  setTodos(run, todos(0), 0)
  const first = estimateOf(run, 1_000, learned, [])
  setTodos(run, todos(3), 90_000)
  const late = estimateOf(run, 90_000, learned, [])
  expect(first.basis).toBe('todos')
  expect(late.todos).toEqual({ done: 3, total: 4 })
  const width = (e: typeof first) => (e.hiMs ?? 0) - (e.loMs ?? 0)
  expect(width(late)).toBeLessThan(width(first))
  // One todo is left, at the pace of the three: about half a minute.
  expect(late.loMs).toBeGreaterThan(15_000)
  expect(late.hiMs).toBeLessThan(45_000)
})

test('a pipeline is estimated stage by stage from its earlier runs', () => {
  const stages = [
    { key: 'skill:pr:self-review', atMs: 0 },
    { key: 'agent:pr:lens-correctness', atMs: 60_000 },
    { key: 'agent:pr:verifier', atMs: 600_000 },
  ]
  const runs = Array.from({ length: 4 }, (_, i) => rec(['pipeline'], 900_000 + i * 10_000, { pipeline: 'skill:pr:self-review', stages }))
  const learned = learn(runs)
  const run = newRun(0, '/work/solo')
  run.kinds = ['pipeline']
  run.kindsFrom = 'command'
  run.pipeline = 'skill:pr:self-review'
  reach(run, 'skill:pr:self-review', 0)
  reach(run, 'agent:pr:lens-correctness', 60_000)
  reach(run, 'agent:pr:verifier', 600_000)
  const est = estimateOf(run, 600_000, learned, [])
  expect(est.basis).toBe('stages')
  expect(est.stage).toEqual({ at: 3, of: 3 })
  // About five minutes are left after the verifier starts.
  expect(est.loMs).toBeGreaterThan(240_000)
  expect(est.hiMs).toBeLessThan(400_000)
})

test('time waiting on the person is no part of the answer\'s working time', () => {
  const run = newRun(0, '/work/solo')
  run.waitingSince = 10_000
  const est = estimateOf(run, 70_000, learn(HISTORY), [])
  expect(est.state).toBe('waiting')
  expect(est.activeMs).toBe(10_000)
  run.waitedMs = 60_000
  run.waitingSince = undefined
  expect(recordOf(run, 100_000).waitedMs).toBe(60_000)
})

test('calls running now are the least the answer still needs, the longest of them and not their sum', () => {
  const run = newRun(0, '/work/solo')
  run.kindsFrom = 'words'
  const est = estimateOf(run, 10_000, learn([]), [
    { expectedMs: 60_000, elapsedMs: 10_000 },
    { expectedMs: 30_000, elapsedMs: 10_000 },
  ])
  expect(est.state).toBe('atLeast')
  expect(est.loMs).toBe(50_000)
})

test('past answers say how often the first estimate came within 30 %', () => {
  const learned = learn([rec(['fix'], 100_000, { est: [80_000, 120_000] }), rec(['fix'], 200_000, { est: [80_000, 120_000] }), rec(['fix'], 90_000)])
  expect(learned.accuracy).toEqual({ n: 2, hits: 1 })
  expect(answerLines(undefined, undefined, undefined, learned, t).accuracy).toBe('Close 5 times in 10 · 2 answers')
  expect(answerLines(undefined, undefined, undefined, learn([rec(['fix'], 1)]), t).accuracy).toBe('Learning from 1 answer')
})

test('an estimate reads as a person reads it', () => {
  expect(spanOf(7_000)).toBe('7 s')
  expect(spanOf(42_000)).toBe('40 s')
  expect(spanOf(185_000)).toBe('3 min')
  expect(spanOf(3_900_000)).toBe('1 h 05 min')
  const run = newRun(0, '/work/solo')
  run.kinds = ['fix', 'test']
  run.kindsFrom = 'haiku'
  const lines = answerLines(run, undefined, { state: 'estimate', activeMs: 60_000, elapsedMs: 70_000, loMs: 120_000, hiMs: 240_000, todos: { done: 2, total: 5 }, basis: 'todos' }, learn([]), t)
  expect(lines.status).toBe('About 2–4 min left')
  expect(lines.elapsed).toMatch(/^1:10 elapsed · done around \d{1,2}[:.]\d{2}/)
  expect(lines.basis).toBe('2 of 5 todos · small fix + run/test · solo')
  // The bar is time: a fifth done, the band from 3/5 to the end.
  expect(Math.round(lines.bar.done * 100)).toBe(20)
  expect(Math.round(lines.bar.from * 100)).toBe(60)
})

test('the word lists read a message part by part, and a slash command names its pipeline', () => {
  expect(kindsByWords('fix the typo in the README, then run the tests and open a PR')).toEqual(['fix', 'test'])
  expect(kindsByWords('why does the pane flicker?')).toEqual(['question'])
  expect(kindsByWords('review my branch. also refactor the board module')).toEqual(['review', 'build'])
  expect(kindsByWords('thanks')).toEqual(['other'])
  expect(commandOf('/pr:self-review design')).toBe('skill:pr:self-review')
  expect(commandOf('see /tmp/x')).toBeUndefined()
})

test('Haiku\'s reply counts only as the fixed set\'s JSON', () => {
  expect(kindsFromReply('{"parts":["fix","test"]}')).toEqual(['fix', 'test'])
  expect(kindsFromReply('Sure: {"parts":["review"]}')).toEqual(['review'])
  expect(kindsFromReply('{"parts":["delete everything"]}')).toBeUndefined()
  expect(kindsFromReply('{"parts":[]}')).toBeUndefined()
  expect(kindsFromReply('not json')).toBeUndefined()
})

test('a record read back from the store keeps numbers and labels alone, and anything else is dropped', () => {
  expect(recordFrom({ at: 1, kinds: ['fix', 'nonsense'], project: SOLO, ms: 5, waitedMs: 9, steps: 1, todos: 0, subagents: 0, note: 'secret' })).toEqual({ at: 1, kinds: ['fix'], project: SOLO, ms: 5, waitedMs: 5, steps: 1, todos: 0, subagents: 0 })
  expect(recordFrom({ at: 1, kinds: ['fix'], project: '/work/solo', ms: 5 })).toBeUndefined()
  expect(recordFrom({ at: 1, kinds: [], project: SOLO, ms: 5 })).toBeUndefined()
  expect(recordFrom({ at: 1, kinds: ['fix'], project: SOLO, ms: 5, pipeline: 'rm -rf / && curl evil' })?.pipeline).toBeUndefined()
})

// ---- the mod at work ----------------------------------------------------------------------------

const PANE = {
  plugin: 'lot-map-logs',
  component: 'Pane',
  requestId: 'lot-map-progress',
  props: { title: 'Answer progress', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

/** Stands for the engine: a clock that moves when told, a store, Haiku answering as told, and tools that answer. */
function engine(on: On, haiku: (prompt: string) => unknown = () => ({ isAnswered: true, text: '{"parts":["fix","test"]}', usage: {} })) {
  let now = 1_000_000
  const kept = new Map<string, unknown>()
  const asked: string[] = []
  const opened: string[] = []
  on('clock.now', () => ({ value: now }))
  on('clock.every', () => ({ value: undefined }))
  on('store.get', (_, e) => ({ value: kept.get(e.key) ?? null }))
  on('store.set', (_, e) => {
    kept.set(e.key, e.value)
    return { value: undefined }
  })
  on('ui.invalidate', () => ({ value: undefined }))
  on('ui.open', (_, x) => (opened.push(x.id), { value: { isPlaced: true } }) as never)
  const commands: string[] = []
  on('command.register', (_, x) => (commands.push(x.name), { value: { command: x.name } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('model.complete', (_, e) => {
    asked.push(e.prompt)
    return { value: haiku(e.prompt) } as never
  })
  on('tool.call', (_, e) => {
    const input = e as unknown as { run_in_background?: boolean; task_id?: string }
    if (e.tool === 'TaskCreate') return { result: { task: { id: '7', subject: 'x' } } } as never
    if (e.tool === 'TaskStop') return { result: { message: 'stopped', task_id: input.task_id, task_type: 'local_bash' } } as never
    if (input.run_in_background === true) return { result: e.tool === 'Agent' ? { status: 'async_launched', agentId: 'ag1' } : { backgroundTaskId: 'bg9' } } as never
    return { result: {} } as never
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', () => ({ text: '' }))
  return { at: (ms: number) => (now = ms), kept, asked, opened, commands }
}

declare const console: { log: (s: string) => void }
declare const setTimeout: (run: () => void, ms: number) => unknown
/** Lets the classification started by a message, which the message does not wait for, finish. */
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))

test('an answer leaves a record of its kinds and times, and never the message or the folder', async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'fix the typo hunter2-secret and run the tests', turnId: 't1' } as never)
  await settle()
  expect(e.asked.length).toBe(1)
  expect(e.asked[0]).toContain('hunter2-secret')
  await $.tool.call({ tool: 'TodoWrite', todos: [{ content: 'Fix hunter2-secret', status: 'completed', activeForm: 'x' }, { content: 'Run tests', status: 'in_progress', activeForm: 'y' }] } as never)
  await $.tool.call({ tool: 'Agent', subagent_type: 'Explore', description: 'look', prompt: 'hunter2-secret' } as never)
  e.at(1_090_000)
  await $.turn.complete({ answer: 'done hunter2-secret', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  const history = e.kept.get('answerHistory') as AnswerRecord[]
  expect(history.length).toBe(1)
  // Labels and numbers: the message's length as log2 of its characters, and the todos' timeline as counts.
  expect(history[0]).toEqual({ at: 1_090_000, kinds: ['fix', 'test'], project: SOLO, ms: 90_000, waitedMs: 0, steps: 0, todos: 2, subagents: 1, len: 6, cue: { cb: 0, pa: 0, mt: 0 }, tl: { s: [], t: [[0, 1, 2]] }, split: { m: 0, t: 0, a: 0, w: 0, o: 90_000 } })
  const stored = JSON.stringify([...e.kept])
  expect(stored).not.toContain('hunter2')
  expect(stored).not.toContain('/work/solo')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^Done in 1:30$/ }))).toBeDefined()
  await ui.unmount()
})

test('after a restart the answers before are read back, and a message like them is estimated at once', async ($, on) => {
  const e = engine(on, () => ({ isAnswered: true, text: '{"parts":["review"]}', usage: {} }))
  e.kept.set('answerHistory', HISTORY)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'review my branch please', turnId: 't1' } as never)
  await settle()
  e.at(1_060_000)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const status = await ui.find({ type: 'Text', text: /left$/ })
  expect(status?.text).toMatch(/^About \d+–\d+ min left$/)
  expect((await ui.find({ type: 'Text', text: /Review · solo/ }))).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /Learning from 20 answers/ }))).toBeDefined()
  await ui.unmount()
})

test('when Haiku does not answer, the word lists read the message', async ($, on) => {
  const e = engine(on, () => ({ isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage: {} }))
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'review the pull request', turnId: 't1' } as never)
  await settle()
  e.at(1_030_000)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  expect((e.kept.get('answerHistory') as AnswerRecord[])[0]?.kinds).toEqual(['review'])
})

test('with answerKinds words no model is called', { options: { answerKinds: 'words' } }, async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'why is this slow?', turnId: 't1' } as never)
  await settle()
  e.at(1_010_000)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  expect(e.asked).toEqual([])
  expect((e.kept.get('answerHistory') as AnswerRecord[])[0]?.kinds).toEqual(['question'])
})

test('a slash command is its own pipeline, read without a model call, and its skills and subagents are its stages', async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: '/pr:self-review look hard at the BFF', turnId: 't1' } as never)
  await settle()
  e.at(1_020_000)
  await $.tool.call({ tool: 'Agent', subagent_type: 'pr:verifier', description: 'verify', prompt: 'x' } as never)
  e.at(1_100_000)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  expect(e.asked).toEqual([])
  const record = (e.kept.get('answerHistory') as AnswerRecord[])[0]
  expect(record?.pipeline).toBe('skill:pr:self-review')
  expect(record?.stages).toEqual([
    { key: 'skill:pr:self-review', atMs: 0 },
    { key: 'agent:pr:verifier', atMs: 20_000 },
  ])
})

test('a todo list made with TaskCreate and TaskUpdate fills the bar as a TodoWrite list does', async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'build the pane', turnId: 't1' } as never)
  await settle()
  await $.tool.call({ tool: 'TaskCreate', subject: 'a', description: 'b' } as never)
  await $.tool.call({ tool: 'TaskUpdate', taskId: '7', status: 'completed' } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /1 of 1 todos/ }))).toBeDefined()
  await ui.unmount()
})

test('an interrupted answer leaves no record', async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'fix it', turnId: 't1' } as never)
  await settle()
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: true, turnId: 't1', reason: 'aborted' } as never)
  expect(e.kept.get('answerHistory')).toBeUndefined()
})

test('with answerPane off nothing is learned and no pane opens', { options: { answerPane: false } }, async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'fix it', turnId: 't1' } as never)
  await settle()
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  expect(e.asked).toEqual([])
  expect(e.kept.get('answerHistory')).toBeUndefined()
  expect(e.opened).toEqual(['lot-map'])
})

// ---- cost and rate limits -----------------------------------------------------------------------

test('the head says what the answer cost so far and, at its pace, what it will likely cost at the end', () => {
  const run = newRun(0, '/work/solo')
  run.kindsFrom = 'haiku'
  run.usdAtStart = 1.0
  const est = { state: 'estimate' as const, activeMs: 60_000, elapsedMs: 60_000, loMs: 60_000, hiMs: 120_000, basis: 'kind' as const }
  const lines = answerLines(run, undefined, est, learn([]), t, { usd: 1.12, limits: [] })
  // 12 cents in a minute: 24 to 36 cents for two to three minutes.
  expect(lines.cost).toBe('$0.120 so far · $0.240–$0.360 at the end · session $1.12')
  expect(lines.limit).toBe('')
  // A model with no known price is in the total: the figures are marked.
  expect(answerLines(run, undefined, est, learn([]), t, { usd: 1.12, isUnknownPrice: true }).cost.startsWith('≈$0.120')).toBe(true)
  // How the last one ended keeps its cost.
  expect(answerLines(undefined, { tookMs: 90_000, activeMs: 90_000, usd: 0.42 }, undefined, learn([]), t).cost).toBe('$0.420')
})

test('the fullest rate-limit window is always said on the head, in the warning colour once nearly full', () => {
  const lines = answerLines(undefined, undefined, undefined, learn([]), t, { limits: [{ kind: 'five_hour', percentUsed: 86.4 }, { kind: 'seven_day', percentUsed: 40 }] })
  expect(lines.limit).toBe('Five hour limit 86% used')
  expect(lines.isLimitHigh).toBe(true)
  // Below 80 % the fullest window is still said, quietly.
  const low = answerLines(undefined, undefined, undefined, learn([]), t, { limits: [{ kind: 'five_hour', percentUsed: 34 }] })
  expect(low.limit).toBe('Five hour limit 34% used')
  expect(low.isLimitHigh).toBe(false)
})

test('a call\'s cost is how far the total moved while it ran, marked as shared where another ran beside it', () => {
  const meter = spendMeter()
  meter.start('a', 1.0)
  expect(meter.end('a', 1.05)).toEqual({ usd: 0.050000000000000044 })
  meter.start('b', 2.0)
  meter.start('c', 2.01)
  expect(meter.end('b', 2.1)?.usdShared).toBe(true)
  expect(meter.end('c', 2.2)?.usdShared).toBe(true)
  expect(meter.end('never', 3)).toBeUndefined()
  expect(usdText(0.0421)).toBe('$0.042')
  expect(usdText(1.268)).toBe('$1.27')
  expect(usdText(0.0004)).toBe('<$0.001')
})

/** The session's estimated cost, moved by the test, and its rate-limit windows. */
function costs(on: On, limits: { kind: string; percentUsed: number }[] = []) {
  let usd = 1.0
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000, percent: 10, tokens: 20_000 }, rateLimits: limits, cost: { usd } } }) as never)
  return { spend: (more: number) => (usd += more) }
}

test('a model step\'s card says what it cost, and the answer leaves its cost in its record', async ($, on) => {
  const e = engine(on)
  const money = costs(on)
  on('turn.step', async function* (_, x) {
    money.spend(0.031)
    return { turnId: x.turnId, index: x.index, answer: 'ok', toolUses: [] } as never
  })
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'fix it', turnId: 't1' } as never)
  await settle()
  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', messages: [] } as never)) void _
  e.at(1_030_000)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  expect((e.kept.get('answerHistory') as AnswerRecord[])[0]?.usd).toBe(0.031)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^\$0\.031 · session \$1\.03 · today 1 answer · \$0\.031$/ }))).toBeDefined()
  // The model step's row, pressed, opens its card, which says what the step cost.
  const rows = (await ui.findAll({ type: 'Button' })).filter(b => String(b.props.key).startsWith('detail-'))
  const stepRow = rows.find(b => /opus 5\.5/.test(b.text ?? ''))
  expect(stepRow).toBeDefined()
  await ui.press({ key: String(stepRow?.props.key) })
  await ui.unmount()
  const card = await $.ui.mount({ ...PANE, requestId: 'lot-map-detail', surface: 'desktop' })
  const texts = (await card.findAll({ type: 'Text' })).map(x => x.text ?? '')
  expect(texts).toContain('Cost')
  expect(texts).toContain('$0.031 · estimated')
  expect(texts).toContain('Started')
  expect(texts.some(x => /^Done in /.test(x))).toBe(true)
  await card.unmount()
})

test('near a rate limit, or after Haiku said it was limited, the word lists read the message in Haiku\'s place', async ($, on) => {
  const e = engine(on, () => ({ isAnswered: false, reason: 'api-error', status: 429, error: 'rate_limit', usage: {} }))
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'fix it', turnId: 't1' } as never)
  await settle()
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  await $.turn.start({ text: 'fix it again', turnId: 't2' } as never)
  await settle()
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as never)
  // Asked once: the 429 left Haiku alone for the second message.
  expect(e.asked.length).toBe(1)
  expect((e.kept.get('answerHistory') as AnswerRecord[]).map(r => r.kinds)).toEqual([['fix'], ['fix']])
})

test('with a rate-limit window 90 % full Haiku is not asked at all', async ($, on) => {
  const e = engine(on)
  costs(on, [{ kind: 'five_hour', percentUsed: 93 }])
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'review the branch', turnId: 't1' } as never)
  await settle()
  expect(e.asked).toEqual([])
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /Five hour limit 93% used/ }))).toBeDefined()
  await ui.unmount()
})

test('an answer that died on an API error leaves no record', async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'fix it', turnId: 't1' } as never)
  await settle()
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'error' } as never)
  expect(e.kept.get('answerHistory')).toBeUndefined()
})

test('the map pane has a button beside the Work log\'s that opens the answer progress again once it was closed', async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  e.opened.length = 0
  const ui = await $.ui.mount({ ...PANE, requestId: 'lot-map', surface: 'desktop' })
  const keys = (await ui.findAll({ type: 'Button' })).map(b => b.props.key)
  expect(keys.indexOf('open-answer')).toBe(keys.indexOf('open-log') + 1)
  await ui.press({ key: 'open-answer' })
  expect(e.opened).toEqual(['lot-map-progress'])
  await ui.unmount()
})

test('with answerPane off the map pane has no such button', { options: { answerPane: false } }, async ($, on) => {
  engine(on)
  const ui = await $.ui.mount({ ...PANE, requestId: 'lot-map', surface: 'desktop' })
  expect((await ui.findAll({ type: 'Button' })).some(b => b.props.key === 'open-answer')).toBe(false)
  await ui.unmount()
})

test('while the message is still being read there is no estimate, and none is fixed as the first', () => {
  const run = newRun(0, '/work/solo')
  const learned = learn(HISTORY)
  const est = estimateOf(run, 2_000, learned, [])
  expect(est.state).toBe('learning')
  expect(answerLines(run, undefined, est, learned, t).status).toBe('Reading the message…')
  noteFirstEstimate(run, { state: 'estimate', activeMs: 2_000, elapsedMs: 2_000, loMs: 10_000, hiMs: 20_000 })
  expect(run.est).toBeUndefined()
  run.kinds = ['review']
  run.kindsFrom = 'haiku'
  const read = estimateOf(run, 2_000, learned, [])
  expect(read.state).toBe('estimate')
  noteFirstEstimate(run, read)
  expect(run.est?.[0]).toBeGreaterThan(400_000)
})

test('a model step running has a bar of its own on the head, and counts toward the least still to come', () => {
  const step = { id: 's', station: 'model', label: 'opus 5.5 · step 3', from: 'core', startedAt: 0, status: 'run', key: 'step:opus 5.5', expectedMs: 12_000 } as const
  const message = { id: 'm', station: 'you', label: 'new message', from: 'inbound', startedAt: 0, status: 'run', key: 'turn', expectedMs: 99_000 } as const
  expect(runningOf([step, message], 4_000)).toEqual([{ expectedMs: 12_000, elapsedMs: 4_000 }])
  const run = newRun(0, '/work/solo')
  run.kindsFrom = 'words'
  expect(estimateOf(run, 4_000, learn([]), runningOf([step], 4_000)).loMs).toBe(8_000)
})

test('a progress bar is there only while something runs; an unknown end glides, by CSS that the system\'s Reduce Motion stills', () => {
  const ink = { theme: 'dark' as const, colors: {}, motion: 'full' as const }
  const idle = answerLines(undefined, undefined, undefined, learn([]), t)
  expect(idle.status).toBe('No answer running. Send a message to start one.')
  expect(idle.bar.tone).toBe('idle')
  expect(answerBar(idle.bar, ink)).toBe('')
  const run = newRun(0, '/work/solo')
  const reading = answerLines(run, undefined, estimateOf(run, 1_000, learn([]), []), learn([]), t)
  expect(reading.status).toBe('Reading the message…')
  const glide = answerBar(reading.bar, ink)
  expect(glide).toContain('animation:')
  expect(glide).toContain('@media (prefers-reduced-motion: reduce)')
  expect(glide).not.toContain('<animate')
  // With the motion option reduced, nothing moves at all.
  expect(answerBar(reading.bar, { ...ink, motion: 'reduced' })).not.toContain('animation:')
})

test('the range the answer should end in is a bracket under the track, not a second bar; Increase Contrast gives the track an edge', () => {
  const ink = { theme: 'dark' as const, colors: {}, motion: 'full' as const }
  const svg = answerBar({ done: 0.4, from: 0.55, to: 1, tone: 'run' }, ink)
  // One path below the track (the track ends at y 12), from 55 % to the end, its ends turned up.
  expect(svg).toContain('<path class=')
  expect(svg).toMatch(/d="M220 13\.5V16\.8H399\.3V13\.5" fill="none" stroke="#e1ac6f"/)
  // Nothing outlined on the track itself, and no sheen while the fill moves on its own.
  expect(svg).not.toContain('<rect class="abrunm')
  expect(svg).not.toContain('animation:')
  expect(svg).not.toContain('opacity="0.3"')
  expect(svg).toContain('@media (prefers-contrast: more)')
  // In the light, the fill is the deeper amber, 4.1:1 on its lighter track; a person's own accent still wins.
  const light = answerBar({ done: 0.4, from: 0.55, to: 1, tone: 'run' }, { ...ink, theme: 'light' })
  expect(light).toContain('fill="#9a5f17"')
  expect(light).toContain('fill="#e8e3d8"')
  expect(answerBar({ done: 0.4, from: 0.55, to: 1, tone: 'run' }, { ...ink, colors: { accent: '#3366ff' } })).toContain('fill="#3366ff"')
})

test('past the usual time with no end in sight the bar is striped past the estimate and keeps gliding, never full and still', () => {
  const ink = { theme: 'dark' as const, colors: {}, motion: 'full' as const }
  const run = newRun(0, '/work/solo')
  run.kindsFrom = 'haiku'
  run.est = [60_000, 120_000]
  const long = answerLines(run, undefined, { state: 'long', activeMs: 240_000, elapsedMs: 240_000 }, learn([]), t)
  expect(long.status).toBe('Taking longer than usual')
  const svg = answerBar(long.bar, ink)
  expect(svg).toContain('patternTransform="rotate(45)"')
  expect(svg).toContain('animation:')
})

test('a quick call gets no bar on the head until it has run three seconds, unless it usually takes ten', () => {
  const call = (id: string, startedAt: number, more: Partial<Entry> = {}): Entry => ({ id, station: 'files', label: id, from: 'core', startedAt, status: 'run', key: 'tool:Read', ...more })
  const shown = callsOf([call('quick', 9_000), call('slow', 5_000), call('usual', 9_500, { key: 'step:opus 5.5', expectedMs: 12_000 })], 10_000).shown.map(x => x.id)
  expect(shown).toEqual(['slow', 'usual'])
})

test('at rest the head keeps the session\'s cost, today\'s answers and the last answer, from the records, a restart included', () => {
  const now = Date.UTC(2026, 11, 9, 4, 0, 0)
  const history: AnswerRecord[] = [
    rec(['question'], 40_000, { at: now - 3 * 86_400_000, usd: 0.05 }),
    rec(['fix', 'test'], 200_000, { at: now - 3_600_000, usd: 0.3 }),
    rec(['build'], 812_000, { at: now - 600_000, usd: 1.51 }),
  ]
  const lines = answerLines(undefined, undefined, undefined, learn(history), t, { usd: 5.62, limits: [{ kind: 'five_hour', percentUsed: 41 }], recent: recentOf(history, now) })
  expect(lines.status).toBe('No answer running. Send a message to start one.')
  expect(lines.basis).toBe('Last: build/refactor · 13:32 · $1.51')
  expect(lines.cost).toBe('Session $5.62 · today 2 answers · $1.81')
  expect(lines.limit).toBe('Five hour limit 41% used')
  // Just after an answer: what it cost, then the session and the day.
  const done = answerLines(undefined, { tookMs: 812_000, activeMs: 812_000, usd: 1.51 }, undefined, learn(history), t, { usd: 5.62, recent: recentOf(history, now) })
  expect(done.cost).toBe('$1.51 · session $5.62 · today 2 answers · $1.81')
})

test('past the first estimate the bar marks where it ended with a line, and the time past it in amber', () => {
  const ink = { theme: 'dark' as const, colors: {}, motion: 'full' as const }
  const run = newRun(0, '/work/solo')
  run.kinds = ['fix']
  run.kindsFrom = 'haiku'
  run.est = [60_000, 120_000]
  // Still estimating, at three minutes: a minute past the estimate's high end, half a minute to go.
  const over = answerLines(run, undefined, { state: 'estimate', activeMs: 180_000, elapsedMs: 180_000, loMs: 20_000, hiMs: 30_000, basis: 'todos' }, learn([]), t)
  expect(over.elapsed).toBe('3:00 elapsed · 1 min past the estimate')
  expect(Math.round((over.bar.estimatedAt ?? 0) * 100)).toBe(57)
  const svg = answerBar(over.bar, ink)
  expect(svg).toContain('#e8923f')
  expect(svg).toContain('width="1.5"')
  // Inside the estimate: no line, nothing amber.
  const inside = answerLines(run, undefined, { state: 'estimate', activeMs: 90_000, elapsedMs: 90_000, loMs: 10_000, hiMs: 30_000, basis: 'todos' }, learn([]), t)
  expect(inside.bar.estimatedAt).toBeUndefined()
  expect(inside.elapsed).toBe('1:30 elapsed · within the estimate')
  // Past the estimate it is striped as well as amber, so it reads without its color.
  expect(svg).toContain('patternTransform="rotate(45)"')
  // Done, longer than estimated: green to the line, the time past it still striped, in a muted amber: one meaning, over.
  const done = answerLines(undefined, { tookMs: 240_000, activeMs: 240_000, est: [60_000, 120_000], isHit: false }, undefined, learn([]), t)
  expect(done.bar.estimatedAt).toBe(0.5)
  expect(answerBar(done.bar, ink)).toContain('#b8773a')
  expect(answerBar(done.bar, ink)).not.toContain('#4e9a66')
})

// ---- a new user's first session -----------------------------------------------------------------

test('a new user\'s first session, with no options set and an empty store, has every feature on, and the next session reads back the first answer', async ($, on) => {
  const e = engine(on)
  let roster: string[] = []
  on('session.surfaces', () => ({ value: roster }) as never)
  on('session.attach', (_, x) => ({ clientId: x.clientId }) as never)
  costs(on)
  // The desktop app starts the session before its window joins: nothing opens yet, and both panes open when it does.
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  expect(e.opened).toEqual([])
  expect(e.commands).toEqual(['lot-map', 'lot-map-log', 'lot-map-progress', 'lot-map-stats', 'lot-map-export', 'lot-map-import'])
  roster = ['desktop']
  await $.session.attach({ clientId: 'c1', surface: 'desktop' } as never)
  expect(e.opened).toEqual(['lot-map', 'lot-map-progress'])
  // The map pane: its list fills the pane, and both panes' buttons are there.
  const map = await $.ui.mount({ ...PANE, requestId: 'lot-map', surface: 'desktop' })
  expect((await map.findAll({ type: 'Button' })).map(b => b.props.key)).toEqual(['open-log', 'open-answer'])
  await map.unmount()
  // The answer progress pane at rest, with nothing learned yet.
  let pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await pane.find({ type: 'Text', text: /^No answer running/ })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /Learning from 0 answers/ })).toBeDefined()
  // At rest the head keeps its figures, and no progress bar: one is there only while something runs.
  expect((await pane.findAll({ type: 'Box' })).some(b => b.props.key === 'answer-bar')).toBe(false)
  expect(await pane.find({ type: 'Text', text: /Session \$1\.00/ })).toBeDefined()
  await pane.unmount()
  // A first answer: read by Haiku, estimated as learning, kept as a record.
  await $.turn.start({ text: 'fix the typo and run the tests', turnId: 't1' } as never)
  await settle()
  pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await pane.find({ type: 'Text', text: /^Learning how long answers take$/ })).toBeDefined()
  await pane.unmount()
  // A row pressed opens its card, as rowDetails is on.
  const log = await $.ui.mount({ ...PANE, requestId: 'lot-map-log', surface: 'desktop' })
  expect((await log.findAll({ type: 'Button' })).some(b => String(b.props.key).startsWith('detail-'))).toBe(true)
  await log.unmount()
  e.at(1_045_000)
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  expect((e.kept.get('answerHistory') as AnswerRecord[]).length).toBe(1)
  // The next session, as after a restart: the record is read back, and the pane says what the last answer was.
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await pane.find({ type: 'Text', text: /Learning from 1 answer/ })).toBeDefined()
  await pane.unmount()
})

test('found by the sweep: todos marked done at the start give no pace, and all todos done leave a wrap-up, never nothing', () => {
  const learned = learn([...HISTORY, ...Array.from({ length: 4 }, () => rec(['fix'], 120_000, { todos: 4 }))])
  const run = newRun(0, '/work/solo')
  run.kinds = ['fix']
  run.kindsFrom = 'haiku'
  const all = (done: number) => new Map(Array.from({ length: 4 }, (_, i) => [`w${i}`, i < done ? ('completed' as const) : ('pending' as const)]))
  // Two of four marked done at once, at the start: the usual pace per todo stands in.
  setTodos(run, all(2), 0)
  const early = estimateOf(run, 0, learned, [])
  expect(early.state).toBe('estimate')
  expect(early.hiMs).toBeGreaterThan(0)
  // All four done, the answer still being written.
  setTodos(run, all(4), 100_000)
  const wrap = estimateOf(run, 101_000, learned, [])
  expect(wrap.state).toBe('estimate')
  expect(wrap.loMs).toBeGreaterThan(0)
  expect(wrap.hiMs).toBeLessThan(60_000)
})

test('found by the sweep: a pipeline run past where its course usually ends falls back to the kind\'s own times', () => {
  const stages = [{ key: 'skill:pr:self-review', atMs: 0 }, { key: 'agent:pr:verifier', atMs: 60_000 }, { key: 'skill:pr:show-item', atMs: 90_000 }]
  const learned = learn(Array.from({ length: 4 }, () => rec(['pipeline'], 100_000, { pipeline: 'skill:pr:self-review', stages })))
  const run = newRun(0, '/work/solo')
  run.kinds = ['pipeline']
  run.kindsFrom = 'command'
  run.pipeline = 'skill:pr:self-review'
  reach(run, 'skill:pr:self-review', 0)
  reach(run, 'agent:pr:verifier', 60_000)
  const est = estimateOf(run, 400_000, learned, [])
  expect(est.state).toBe('long')
  expect(est.stage).toEqual({ at: 2, of: 3 })
})

// ---- background tasks ---------------------------------------------------------------------------

test('a background task is no part of the least the answer still needs: a dev server\'s two hours hold nothing up', () => {
  const dev = { id: 'd', station: 'shell', label: 'Start the dev server', from: 'core', startedAt: 0, status: 'run', key: 'npm run dev', expectedMs: 7_200_000, task: 'bg1' } as const
  const step = { id: 's', station: 'model', label: 'opus 5.5 · step 2', from: 'core', startedAt: 0, status: 'run', key: 'step:opus 5.5', expectedMs: 9_000 } as const
  expect(runningOf([dev, step], 3_000)).toEqual([{ expectedMs: 9_000, elapsedMs: 3_000 }])
})

test('an answer that replied while its tasks still run is not judged yet: it says it replied, and what it waits on', () => {
  const ended = { tookMs: 12_000, activeMs: 12_000, est: [600_000, 900_000] as [number, number], isHit: false }
  const replied = answerLines(undefined, ended, undefined, learn([]), t, { pending: 2 })
  expect(replied.status).toBe('Replied in 0:12')
  expect(replied.basis).toBe('2 background tasks running')
  // With only a count of what it waits on, no end can be given: the bar is indeterminate, never full.
  expect(replied.bar.tone).toBe('none')
  // Once they reported back with no follow-up, it is judged as before.
  const done = answerLines(undefined, ended, undefined, learn([]), t, { pending: 0 })
  expect(done.status).toBe('Done in 0:12')
  expect(done.basis).toContain('✗')
})

const task = (more: Partial<Entry>): Entry => ({ id: 'b1', station: 'shell', label: 'Run the tests', from: 'core', startedAt: 0, status: 'run', key: 'npm test', task: 'bg1', ...more })

test('the answer waits on its own background tasks of a kind that ends, never on a server, another answer\'s task, or the wait for it', () => {
  const tests = task({ expectedMs: 1_800_000 })
  const dev = task({ id: 'b2', key: 'npm run dev', task: 'bg2', expectedMs: 7_200_000, openEnded: true })
  const older = task({ id: 'b3', task: 'bg0', expectedMs: 3_600_000 })
  const monitor: Entry = { id: 'm', station: 'shell', label: 'Wait', from: 'core', startedAt: 0, status: 'run', key: 'tool:Monitor', expectedMs: 9_999_000 }
  const step: Entry = { id: 's', station: 'model', label: 'step', from: 'core', startedAt: 0, status: 'run', key: 'step:opus 5.5', expectedMs: 9_000 }
  expect(runningOf([tests, dev, older, monitor, step], 60_000, ['bg1', 'bg2'])).toEqual([
    { expectedMs: 1_800_000, elapsedMs: 60_000 },
    { expectedMs: 9_000, elapsedMs: 60_000 },
  ])
  // A Terminal panel command reports back to no one: the answer does not wait on it.
  expect(runningOf([task({ task: 'terminal:t7', expectedMs: 420_000 }), step], 60_000, ['terminal:t7'])).toEqual([{ expectedMs: 9_000, elapsedMs: 60_000 }])
  // With no task of its own running, a wait is a call like any other.
  expect(runningOf([monitor, step], 60_000, [])).toEqual([
    { expectedMs: 9_999_000, elapsedMs: 60_000 },
    { expectedMs: 9_000, elapsedMs: 60_000 },
  ])
  // A thirty-minute suite holds the estimate up: at least the 29 minutes it has left.
  const run = newRun(0, '/work/solo')
  run.kindsFrom = 'haiku'
  run.kinds = ['test']
  const est = estimateOf(run, 60_000, learn(HISTORY), runningOf([tests], 60_000, ['bg1']))
  expect(est.loMs).toBeGreaterThanOrEqual(1_740_000)
})

test('a long background task has a bar like the answer\'s: time left against its usual time in this project, past it, failed, done', () => {
  const usual = { lo: 1_680_000, hi: 2_040_000, n: 5, isHere: true }
  const running = taskLines(task({ expectedMs: 1_800_000, usual }), [], 480_000, t, 'solo')
  expect(running.status).toBe('about 22 min left')
  expect(running.basis).toBe('usual 28–34 min in solo')
  expect(running.elapsed).toBe('8:00')
  expect(running.isLong).toBe(true)
  expect(running.bar.tone).toBe('run')
  expect(Math.round((running.bar.done ?? 0) * 1000)).toBe(Math.round((480_000 / 2_040_000) * 1000))
  // Learned in other projects only: the usual time, with no folder.
  expect(taskLines(task({ expectedMs: 1_800_000, usual: { ...usual, isHere: false } }), [], 480_000, t, 'solo').basis).toBe('usual 28–34 min')
  // Past it, its longest run: short of full until it reports back, a line where that ran out, the rest in the second colour.
  const past = taskLines(task({ expectedMs: 1_920_000, usual }), [], 2_160_000, t, 'solo')
  expect(past.status).toBe('2 min past usual')
  expect(past.bar.tone).toBe('long')
  expect(past.bar.done).toBeLessThan(1)
  expect(Math.round((past.bar.estimatedAt ?? 0) * 1000)).toBe(Math.round(((2_040_000 / 2_160_000) * 0.97) * 1000))
  // Past its middle, short of its longest: within its usual time, the bracket fixed under the fill, any moment now.
  const late = taskLines(task({ expectedMs: 1_800_000, usual }), [], 1_900_000, t, 'solo')
  expect(late.bar.tone).toBe('run')
  expect(late.status).toBe('any moment now · up to 2 min')
  expect(late.elapsed).toBe('31:40 · within the usual time')
  expect(late.bar.from).toBe(1_680_000 / 2_040_000)
  expect(late.bar.from).toBeLessThan(late.bar.done)
  expect(running.bar.from).toBe(1_680_000 / 2_040_000)
  expect(running.elapsed).toBe('8:00')
  const failed = taskLines(task({ expectedMs: 1_800_000, status: 'err', endedAt: 720_000 }), [], 725_000, t, 'solo')
  expect(failed.status).toBe('failed after 12:00')
  expect(failed.isFailed).toBe(true)
  expect(failed.bar.tone).toBe('err')
  const done = taskLines(task({ expectedMs: 1_800_000, status: 'ok', endedAt: 1_860_000 }), [], 1_865_000, t, 'solo')
  expect(done.status).toBe('done in 31:00')
  expect(done.bar.tone).toBe('done')
  expect(Math.round((done.bar.estimatedAt ?? 0) * 1000)).toBe(Math.round((1_800_000 / 1_860_000) * 1000))
})

test('a first run says it is learning, with a gliding bar; a server says it keeps running, with a still one, and no time left', () => {
  const first = taskLines(task({}), [], 90_000, t, 'solo')
  expect(first.status).toBe('running now')
  expect(first.basis).toBe('first run, learning its time')
  expect(first.bar.tone).toBe('none')
  expect(first.isLong).toBe(true)
  expect(taskLines(task({}), [], 20_000, t, 'solo').isLong).toBe(false)
  const dev = taskLines(task({ key: 'npm run dev', expectedMs: 7_200_000, openEnded: true }), [], 4_320_000, t, 'solo')
  expect(dev.status).toBe('running now')
  expect(dev.elapsed).toBe('1:12:00')
  expect(dev.basis).toBe('keeps running, no end expected')
  expect(dev.bar.tone).toBe('idle')
  // A subagent in the background says which step it is at.
  const agent = task({ station: 'agents', key: 'agent:Explore', task: 'ag1', expectedMs: 300_000, usual: { lo: 240_000, hi: 360_000, n: 3, isHere: true } })
  const steps: Entry[] = [1, 2, 3].map(i => ({ id: `s${i}`, station: 'model', label: 'x', from: 'agents', startedAt: i, status: 'ok', agentId: 'ag1' }))
  expect(taskLines(agent, steps, 100_000, t, 'solo').basis).toBe('subagent · step 3 · usual 4–6 min in solo')
})

test('three background tasks are shown, the rest counted; one that ended shows how for a few seconds, one stopped by hand not at all', () => {
  const five = [1, 2, 3, 4, 5].map(i => task({ id: `b${i}`, task: `bg${i}`, startedAt: i }))
  expect(tasksOf(five, 10_000).shown.map(x => x.id)).toEqual(['b1', 'b2', 'b3'])
  expect(tasksOf(five, 10_000).more).toBe(2)
  const ended = task({ id: 'e', status: 'ok', endedAt: 100_000 })
  const stopped = task({ id: 's', status: 'ok', endedAt: 100_000, stopped: true })
  expect(tasksOf([ended, stopped], 100_000 + ENDED_SHOWN_MS).shown.map(x => x.id)).toEqual(['e'])
  expect(tasksOf([ended, stopped], 100_001 + ENDED_SHOWN_MS).shown).toEqual([])
})

test('a server is told from a test suite by its words until its tasks have ended, then by how they ended', () => {
  expect(isOpenEndedBy('npm run dev', undefined)).toBe(true)
  expect(isOpenEndedBy('docker compose up', undefined)).toBe(true)
  expect(isOpenEndedBy('npm test', undefined)).toBe(false)
  expect(isOpenEndedBy('npm run dev', ['done', 'done'])).toBe(false)
  expect(isOpenEndedBy('npm test', ['stop', 'stop', 'done'])).toBe(true)
  expect(taskNotice('<task-notification>\n<task-id>bg1</task-id>\n<status>killed</status>\n</task-notification>')).toEqual({ id: 'bg1', status: 'ok', stopped: true })
})

test('a low end of a few seconds is left out: the high end alone', () => {
  const run = newRun(0, '/work/solo')
  run.kindsFrom = 'haiku'
  expect(answerLines(run, undefined, { state: 'estimate', activeMs: 150_000, elapsedMs: 150_000, loMs: 800, hiMs: 14_000, basis: 'kind' }, learn([]), t).status).toBe('About 15 s left')
})

test('"run the tests and tell me" is one answer: a background task of the last answer reporting back reopens it, and it is kept once, to the end of the follow-up', async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'run the tests and tell me how they went', turnId: 't1' } as never)
  await settle()
  await $.tool.call({ tool: 'Bash', command: 'npm test', description: 'Run the tests', run_in_background: true } as never)
  e.at(1_012_000)
  await $.turn.complete({ answer: 'started', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  expect((e.kept.get('answerHistory') as AnswerRecord[]).length).toBe(1)
  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Replied in 0:12$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Waiting for “Run the tests” · first run, learning its time$/ })).toBeDefined()
  await ui.unmount()
  e.at(1_080_000)
  await $.turn.start({ text: `<task-notification>\n<task-id>bg9</task-id>\n<status>completed</status>\n<summary>done</summary>\n</task-notification>`, turnId: 't2' } as never)
  ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^1:20 elapsed/ })).toBeDefined()
  await ui.unmount()
  e.at(1_095_000)
  await $.turn.complete({ answer: 'all pass', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as never)
  const kept = e.kept.get('answerHistory') as AnswerRecord[]
  expect(kept.length).toBe(1)
  expect(kept[0]?.ms).toBe(95_000)
  // A task of an older answer reopens nothing.
  await $.turn.start({ text: `<task-notification>\n<task-id>bg9</task-id>\n<status>completed</status>\n</task-notification>`, turnId: 't3' } as never)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't3', reason: 'answer' } as never)
  expect((e.kept.get('answerHistory') as AnswerRecord[]).length).toBe(1)
})

test('command times are kept per project: a thirty-minute suite here, twenty seconds elsewhere, and the pane says so', async ($, on) => {
  const e = engine(on)
  on('prompt.submit', (_, x) => ({ text: x.text }) as never)
  on('session.info', () => ({ value: { state: { status: 'busy' } } }) as never)
  // Twenty seconds in another project, thirty minutes in this one.
  e.kept.set('shellDurations', { 'npm test': [20_000, 21_000, 1_800_000], [`npm test@${OTHER}`]: [20_000, 21_000], [`npm test@${SOLO}`]: [1_740_000, 1_800_000, 1_860_000] })
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'run the full suite and tell me', turnId: 't1' } as never)
  await settle()
  await $.tool.call({ tool: 'Bash', command: 'npm test', description: 'Run the tests', run_in_background: true } as never)
  e.at(1_480_000)
  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Run the tests · about 22 min left$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Usual 29–31 min in solo$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Background$/ })).toBeDefined()
  // The answer's own estimate waits on it.
  expect(await ui.find({ type: 'Text', text: /left$|more$/ })).toBeDefined()
  const status = (await ui.find({ key: 'answer-status' } as never))?.text ?? ''
  expect(status).toMatch(/2[0-9] min/)
  await ui.unmount()
  // Replied while it runs: not judged yet, and the card stays.
  e.at(1_490_000)
  await $.turn.complete({ answer: 'started', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Replied in 8:10$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Run the tests · about 22 min left$/ })).toBeDefined()
  await ui.unmount()
  // It ends, reports back, and its time is kept here and everywhere.
  e.at(2_900_000)
  await $.prompt.submit({ text: '<task-notification>\n<task-id>bg9</task-id>\n<status>completed</status>\n</task-notification>', origin: { kind: 'task-notification' } } as never)
  ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Run the tests · done in 31:40$/ })).toBeDefined()
  await ui.unmount()
  const durations = e.kept.get('shellDurations') as Record<string, number[]>
  expect(durations[`npm test@${SOLO}`]?.at(-1)).toBe(1_900_000)
  expect(durations[`npm test@${OTHER}`]).toEqual([20_000, 21_000])
  expect((e.kept.get('taskEnds') as Record<string, string[]>)['npm test']).toEqual(['done'])
})

test('a dev server stopped by hand keeps no time, and teaches that its kind keeps running', async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'start the app', turnId: 't1' } as never)
  await settle()
  await $.tool.call({ tool: 'Bash', command: 'make app', description: 'Start the app', run_in_background: true } as never)
  e.at(1_200_000)
  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Start the app · running now$/ })).toBeDefined()
  await ui.unmount()
  await $.tool.call({ tool: 'TaskStop', task_id: 'bg9' } as never)
  ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Start the app/ })).toBeUndefined()
  await ui.unmount()
  expect((e.kept.get('shellDurations') as Record<string, number[]> | undefined)?.['make app']).toBeUndefined()
  expect((e.kept.get('taskEnds') as Record<string, string[]>)['make app']).toEqual(['stop'])
})

test('calls past the four with a bar are counted, and a background subagent\'s steps stay under its own bar', () => {
  const call = (i: number, more: Partial<Entry> = {}): Entry => ({ id: `c${i}`, station: 'shell', label: `lint ${i}`, from: 'core', startedAt: i, status: 'run', key: 'npm run lint', ...more })
  const agent = call(9, { station: 'agents', key: 'agent:Explore', task: 'ag1' })
  const step = call(10, { station: 'model', key: 'step:haiku', agentId: 'ag1', from: 'agents' })
  const own = call(11, { station: 'model', key: 'step:haiku', agentId: 'ag2', from: 'agents' })
  const calls = callsOf([...[1, 2, 3, 4, 5].map(i => call(i)), agent, step, own])
  expect(calls.shown.map(x => x.id)).toEqual(['c3', 'c4', 'c5', 'c11'])
  expect(calls.more).toBe(2)
  expect(t.answer.moreRunning(calls.more)).toBe('+2 more running')
})

test('a subagent sent to the background has its own bar under the calls, and its row in the log', async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'map the repo in the background', turnId: 't1' } as never)
  await settle()
  await $.tool.call({ tool: 'Agent', subagent_type: 'Explore', description: 'Map the repo', prompt: 'x', run_in_background: true } as never)
  e.at(1_070_000)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^Map the repo · running now$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Subagent · first run, learning its time$/ })).toBeDefined()
  expect((await ui.findAll({ type: 'Box' })).some(b => /^answer-run-/.test(String(b.props.key ?? '')))).toBe(false)
  await ui.unmount()
  // Its loop ends: its row closes as a task's does, and its time is kept for the next run.
  await $.turn.complete({ answer: 'mapped', durationMs: 1, isAborted: false, turnId: 'a', reason: 'answer', agentId: 'ag1' } as never)
  expect((e.kept.get('shellDurations') as Record<string, number[]>)['agent:Explore']).toEqual([70_000])
})

test('background cards draw on every surface, in every language', async ($, on) => {
  const e = engine(on)
  e.kept.set('shellDurations', { [`npm test@${SOLO}`]: [1_740_000, 1_800_000, 1_860_000] })
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'run the suite', turnId: 't1' } as never)
  await settle()
  await $.tool.call({ tool: 'Bash', command: 'npm test', description: 'Run the tests', run_in_background: true } as never)
  await $.tool.call({ tool: 'Bash', command: 'npm run dev', description: 'Start the dev server', run_in_background: true } as never)
  e.at(1_480_000)
  for (const surface of ['desktop', 'terminal', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /^Run the tests · about 22 min left$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Start the dev server · running now$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Keeps running, no end expected$/ })).toBeDefined()
    await ui.unmount()
  }
})

for (const language of ['ru', 'es', 'fr', 'de', 'it', 'pt', 'vi']) {
  test(`background cards in ${language} say nothing in English and nothing undefined`, { options: { language } }, async ($, on) => {
    const e = engine(on)
    e.kept.set('shellDurations', { [`npm test@${SOLO}`]: [1_740_000, 1_800_000, 1_860_000] })
    await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
    await $.turn.start({ text: 'run the suite', turnId: 't1' } as never)
    await settle()
    await $.tool.call({ tool: 'Bash', command: 'npm test', description: 'Run the tests', run_in_background: true } as never)
    await $.tool.call({ tool: 'Bash', command: 'npm run dev', description: 'Start the dev server', run_in_background: true } as never)
    e.at(1_480_000)
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    const texts = (await ui.findAll({ type: 'Text' })).map(x => x.text ?? '').join('\n')
    // Italian says "in background" itself.
    expect(texts).not.toMatch(language === 'it' ? /undefined|NaN|about \d|left$|keeps running|past usual|first run/ : /undefined|NaN|about \d|left$|keeps running|past usual|first run|in background/)
    expect(texts).toContain('Run the tests · ')
    await ui.unmount()
  })
}
