import { expect, test } from 'claude-code/testing'

import type { On } from 'claude-code'

import type { Entry } from '../types'
import { live, newRun, projectOf } from './answer'
import type { AnswerRecord } from './answer'
import { PANE_IN_SIGHT_MS, agentCardsOf, answerBar, answerLines, detailHead, pastBar, runsChart, taskLines, pastLines, pastOf, pastSummary, clockTimeOf, isPaneInSight, pendingWorkOf, splitBar, splitOf, stillRunningOf, todayChart, todayOf, waitLimitOf } from './answer-view'
import { learn } from './answer'
import { commandOf } from './pane'
import { setupFrom } from './setup'
import { noteWaiting } from './register'
import { stringsFor } from './text'

declare const setTimeout: (run: () => void, ms: number) => unknown
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))
const t = stringsFor('en')
const SOLO = projectOf('/work/solo')

const PANE = { plugin: 'lot-map-logs', component: 'Pane', requestId: 'lot-map-progress', props: { title: 'Answer Progress', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as const
const BAND = { plugin: 'lot-map-logs', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 6, bodyColumns: 80, scroll: { offset: 0, bodyRows: 6 } } } as const

function engine(on: On) {
  let now = 1_000_000
  const kept = new Map<string, unknown>()
  const told: { text: string; title?: string; key?: string; delayMs?: number; untilBack?: boolean }[] = []
  const cancelled: string[] = []
  let state = 'busy'
  on('clock.now', () => ({ value: now }))
  on('clock.every', () => ({ value: undefined }))
  on('store.get', (_, e) => ({ value: kept.get(e.key) ?? null }))
  on('store.set', (_, e) => (kept.set(e.key, e.value), { value: undefined }))
  on('ui.invalidate', () => ({ value: undefined }))
  const opened: { id: string; title?: string }[] = []
  on('ui.open', (_, x) => (opened.push(x as never), { value: { isPlaced: true } }) as never)
  on('ui.notify', (_, e) => (told.push(e as never), { value: { isSent: true, channel: 'test' } }) as never)
  on('ui.cancelNotify', (_, e) => (cancelled.push((e as unknown as { key: string }).key), { value: { isSent: true } }) as never)
  on('session.info', () => ({ value: { state: { status: state } } }) as never)
  on('command.register', (_, x) => ({ value: { command: x.name } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('model.complete', () => ({ value: { isAnswered: true, text: '{"parts":["fix"]}', usage: {} } }) as never)
  on('tool.call', (_, x) => ({ result: (x as unknown as { run_in_background?: boolean }).run_in_background === true ? { backgroundTaskId: 'bg1' } : {} }) as never)
  on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', () => ({ text: '' }))
  return { at: (ms: number) => (now = ms), kept, told, cancelled, opened, waiting: (s: string) => (state = s) }
}

// ---- 1. when it should be done, on the clock ---------------------------------------------------

test('a running estimate says when the answer should be done, on the machine\'s own clock, from the middle of what is left', () => {
  const run = newRun(1_765_000_000_000, '/work/solo')
  run.kindsFrom = 'haiku'
  const lines = answerLines(run, undefined, { state: 'estimate', activeMs: 60_000, elapsedMs: 60_000, loMs: 120_000, hiMs: 300_000, midMs: 180_000 }, learn([]), t)
  expect(lines.elapsed).toBe(`1:00 elapsed · done around ${clockTimeOf(1_765_000_000_000 + 60_000 + 180_000)}`)
  // Not while the estimate is only a floor, nor past the estimate's end.
  expect(answerLines(run, undefined, { state: 'atLeast', activeMs: 60_000, elapsedMs: 60_000, loMs: 120_000, hiMs: 120_000 }, learn([]), t).elapsed).toBe('1:00 elapsed')
})

// ---- 2. a line above the prompt ------------------------------------------------------------------

test('while an answer runs a line above the prompt says what it is, the time left and when it should be done; at rest, nothing', async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  let band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect((await band.findAll({ type: 'Text' })).some(x => /Learning|About|Reading/.test(x.text ?? ''))).toBe(false)
  await band.unmount()
  await $.turn.start({ text: 'fix the export', turnId: 't1' } as never)
  await settle()
  e.at(1_005_000)
  band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  const text = (await band.findAll({ type: 'Text' })).map(x => x.text ?? '').join(' | ')
  expect(text).toMatch(/^Small fix · Learning how long answers take/)
  await band.unmount()
  // Yields to a survey.
  band = await $.ui.mount({ ...BAND, props: { ...BAND.props, hasSurvey: true }, surface: 'desktop' } as never)
  expect((await band.findAll({ type: 'Text' })).some(x => /Small fix/.test(x.text ?? ''))).toBe(false)
  await band.unmount()
})

test('with answerBand off there is no line above the prompt', { options: { answerBand: false } }, async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'fix the export', turnId: 't1' } as never)
  await settle()
  e.at(1_005_000)
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect((await band.findAll({ type: 'Text' })).some(x => /Small fix/.test(x.text ?? ''))).toBe(false)
  await band.unmount()
})

// ---- 4. a long answer is ready -------------------------------------------------------------------

test('a long answer that is ready is told through the person\'s own notifications, only once they have left; a quick one is not', async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'fix it', turnId: 't1' } as never)
  await settle()
  e.at(1_020_000)
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  expect(e.told.length).toBe(0)
  await $.turn.start({ text: 'build the export', turnId: 't2' } as never)
  await settle()
  e.at(1_200_000)
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as never)
  expect(e.told.length).toBe(1)
  expect(e.told[0]?.title).toBe('Answer ready')
  expect(e.told[0]?.text).toMatch(/^Done in 3:00 · solo/)
  expect(e.told[0]?.untilBack).toBe(true)
  expect(e.told[0]?.delayMs).toBeGreaterThan(0)
})

test('with answerNotify off nothing is told', { options: { answerNotify: false } }, async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'build the export', turnId: 't1' } as never)
  await settle()
  e.at(1_200_000)
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  expect(e.told.length).toBe(0)
})

// ---- 5. Claude waits on you ------------------------------------------------------------------------

test('Claude waiting on the person twenty seconds is told once, only if they have left, and taken back once the wait is over', async () => {
  const told: { text: string; title?: string; key?: string; delayMs?: number; untilBack?: boolean }[] = []
  const cancelled: string[] = []
  let status = 'waiting'
  // Stands for the engine: what noteWaiting asks of it, and nothing else.
  const $ = {
    session: { info: async () => ({ state: { status } }) },
    ui: {
      notify: async (text: string, o: { title?: string; key?: string; delayMs?: number; untilBack?: boolean }) => (told.push({ text, ...o }), { isSent: true }),
      cancelNotify: async (key: string) => (cancelled.push(key), { isSent: true }),
    },
  }
  const setup = setupFrom({})
  const run = newRun(1_000_000, '/work/solo')
  await noteWaiting($ as never, run, 1_001_000, setup)
  await noteWaiting($ as never, run, 1_010_000, setup)
  await settle()
  expect(told.length).toBe(0)
  await noteWaiting($ as never, run, 1_022_000, setup)
  await noteWaiting($ as never, run, 1_030_000, setup)
  await settle()
  expect(told.length).toBe(1)
  expect(told[0]?.title).toBe('Claude is waiting for you')
  expect(told[0]?.text).toBe('solo · waiting 0:21')
  expect(told[0]?.untilBack).toBe(true)
  expect(told[0]?.key).toBe('answer-waiting')
  status = 'busy'
  await noteWaiting($ as never, run, 1_040_000, setup)
  await settle()
  expect(cancelled).toEqual(['answer-waiting'])
  expect(run.waits).toEqual([[1_001_000, 1_040_000]])
  expect(run.waitedMs).toBe(39_000)
  // With answerNotify off, no wait is told.
  const quiet = newRun(2_000_000, '/work/solo')
  status = 'waiting'
  await noteWaiting($ as never, quiet, 2_000_000, setupFrom({ answerNotify: false }))
  await noteWaiting($ as never, quiet, 2_030_000, setupFrom({ answerNotify: false }))
  await settle()
  expect(told.length).toBe(1)
})

// ---- 7. today ----------------------------------------------------------------------------------------

test('today is the answers that ended today across every session, by the hour, and the last seven days against the seven before', () => {
  const now = new Date(2026, 11, 11, 15, 30).getTime()
  const at = (d: number, h: number): number => new Date(2026, 11, d, h, 10).getTime()
  const rec = (when: number, ms: number, usd = 0.1): AnswerRecord => ({ at: when, kinds: ['fix'], project: SOLO, ms, waitedMs: 0, steps: 1, todos: 0, subagents: 0, usd })
  const history = [rec(at(11, 9), 120_000), rec(at(11, 9), 60_000), rec(at(11, 14), 300_000), rec(at(8, 10), 600_000), rec(at(1, 10), 900_000), { ...rec(at(11, 15), 50_000), cens: true as const }]
  const today = todayOf(history, now)
  expect(today.answers).toBe(3)
  expect(today.workMs).toBe(480_000)
  expect(Math.round(today.usd * 100)).toBe(30)
  expect(today.hours[9]).toBe(180_000)
  expect(today.hours[14]).toBe(300_000)
  expect(today.hour).toBe(15)
  expect(today.weekMs).toBe(1_080_000)
  expect(today.weekBeforeMs).toBe(900_000)
  const chart = todayChart(today, { theme: 'dark', colors: {}, motion: 'full' })
  // Two hours with work, the hour now outlined, four hour marks.
  expect((chart.match(/<rect x="[\d.]+" y="[\d.]+" width="[\d.]+" height="[\d.]+" rx="1.5"/g) ?? []).length).toBe(2)
  expect(chart).toContain('fill="none" stroke="#e1ac6f"')
  expect((chart.match(/<text /g) ?? []).length).toBe(4)
})

test('at rest the pane says what today added up to, and where the last answer\'s time went', async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'fix it', turnId: 't1' } as never)
  await settle()
  e.at(1_090_000)
  await $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = (await ui.findAll({ type: 'Text' })).map(x => x.text ?? '')
  expect(texts).toContain('Today')
  expect(texts.some(x => /^1 answer · 1 min 30 s of work|^1 answer · 90 s of work|^1 answer · 2 min of work/.test(x))).toBe(true)
  expect(texts.some(x => /^Other 1:30$/.test(x))).toBe(true)
  await ui.unmount()
})

// ---- 8. where an answer's time went -------------------------------------------------------------

test('each moment of an answer is counted once, to the first that held it: waiting, a subagent, a tool, a model step, else the rest', () => {
  const row = (id: string, station: Entry['station'], startedAt: number, endedAt: number, more: Partial<Entry> = {}): Entry => ({ id, station, label: id, from: 'core', startedAt, endedAt, status: 'ok', ...more })
  const entries = [
    row('s1', 'model', 0, 10_000),
    row('read', 'files', 10_000, 12_000),
    row('s2', 'model', 12_000, 20_000),
    row('agent', 'agents', 20_000, 50_000),
    row('agent-step', 'model', 22_000, 40_000, { from: 'agents', agentId: 'a1' }),
    row('test', 'shell', 50_000, 80_000),
    row('s3', 'model', 85_000, 95_000),
  ]
  const split = splitOf(entries, 0, 100_000, [[80_000, 85_000]])
  expect(split).toEqual({ m: 28_000, t: 32_000, a: 30_000, w: 5_000, o: 5_000 })
  const bar = splitBar([{ key: 'm', ms: split.m }, { key: 't', ms: split.t }, { key: 'a', ms: split.a }, { key: 'w', ms: split.w }, { key: 'o', ms: split.o }], 100_000, { theme: 'dark', colors: {}, motion: 'full' })
  expect((bar.match(/<rect [^>]*rx="3"/g) ?? []).length).toBe(5)
  expect(bar).toContain('patternTransform="rotate(45)"')
})

// ---- after the reply: the bar goes on while the answer's own tasks run ------------------------------

const ended = { tookMs: 42_000, activeMs: 42_000, est: [60_000, 120_000] as [number, number], isHit: true }
const work = (tasks: import('./answer-view').PendingTask[], sinceMs = 100_000) => ({ pendingWork: { tasks, sinceMs, startedAt: 1_765_000_000_000 }, pending: tasks.length })

test('replied while its tests run: the bar goes on toward when they should end, with a mark where Claude replied, never full', () => {
  const lines = answerLines(undefined, ended, undefined, learn([]), t, work([{ label: 'Run the tests', elapsedMs: 58_000, expectedMs: 1_800_000, loMs: 1_700_000, hiMs: 1_900_000 }]))
  expect(lines.status).toBe('Replied in 0:42')
  expect(lines.basis).toBe('Waiting for “Run the tests” · about 29 min left')
  expect(lines.elapsed).toBe(`1:40 elapsed · done around ${clockTimeOf(1_765_000_000_000 + 100_000 + 1_742_000)}`)
  expect(lines.bar.tone).toBe('run')
  expect(lines.bar.done).toBeLessThan(0.1)
  expect(lines.bar.repliedAt).toBeGreaterThan(0)
  expect(lines.bar.repliedAt).toBeLessThan(lines.bar.done)
  // Not judged yet: no ✓ or ✗ while it waits.
  expect(lines.basis).not.toMatch(/[✓✗]/)
})

test('replied while a task with no usual time runs: no end is invented, the bar glides', () => {
  const lines = answerLines(undefined, ended, undefined, learn([]), t, work([{ label: 'Run the integration tests', elapsedMs: 30_000 }]))
  expect(lines.basis).toBe('Waiting for “Run the integration tests” · first run, learning its time')
  expect(lines.bar.tone).toBe('none')
  expect(lines.elapsed).not.toContain('done around')
})

test('replied while a task runs past its usual time: striped past where it should have ended, and still moving', () => {
  const lines = answerLines(undefined, ended, undefined, learn([]), t, work([{ label: 'Run the tests', elapsedMs: 2_000_000, expectedMs: 1_800_000 }], 2_100_000))
  expect(lines.basis).toBe('Waiting for “Run the tests” · taking longer than usual')
  expect(lines.bar.tone).toBe('long')
  expect(lines.bar.estimatedAt).toBeGreaterThan(0.9)
})

test('several tasks: the bar goes by the one that should end last, and says how many', () => {
  const lines = answerLines(undefined, ended, undefined, learn([]), t, work([
    { label: 'Run the tests', elapsedMs: 60_000, expectedMs: 300_000 },
    { label: 'Build', elapsedMs: 60_000, expectedMs: 900_000 },
  ]))
  expect(lines.basis).toBe('Waiting for 2 background tasks · about 14 min left')
})

test('done, with a server it started still running: the head says so after Done, so it is not read as all stopped', () => {
  const lines = answerLines(undefined, ended, undefined, learn([]), t, { stillRunning: ['Start the dev server'] })
  expect(lines.status).toBe('Done in 0:42')
  expect(lines.basis).toBe('Estimate was 1–2 min ✓ · “Start the dev server” still running')
  expect(answerLines(undefined, ended, undefined, learn([]), t, { stillRunning: ['a', 'b'] }).basis).toMatch(/· 2 tasks still running$/)
})

test('a task that never reports back is not waited on forever: past three times its usual time, or two hours with none, it is only still running', () => {
  const row = (id: string, startedAt: number, more: Partial<Entry> = {}): Entry => ({ id, station: 'shell', label: id, from: 'core', startedAt, status: 'run', key: 'npm test', task: id, ...more })
  const now = 10_000_000
  const entries = [
    row('tests', now - 1_000_000, { expectedMs: 600_000 }),
    row('stale', now - 3_000_000, { expectedMs: 600_000 }),
    row('first', now - 7_300_000),
    row('dev', now - 100_000, { openEnded: true }),
    row('tab', now - 100_000, { task: 'terminal:t7' }),
  ]
  const tasks = ['tests', 'stale', 'first', 'dev', 'terminal:t7']
  expect(waitLimitOf(600_000)).toBe(2_400_000)
  expect(waitLimitOf(undefined)).toBe(7_200_000)
  expect(pendingWorkOf(entries, tasks, now).map(x => x.label)).toEqual(['tests'])
  expect(stillRunningOf(entries, tasks, now)).toEqual(['stale', 'first', 'dev', 'tab'])
})

test('Claude replied while its tests run: no "Answer ready" yet; it is told when the reopened answer ends', async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'run the full suite and tell me', turnId: 't1' } as never)
  await settle()
  await $.tool.call({ tool: 'Bash', command: 'npm test', description: 'Run the tests', run_in_background: true } as never)
  e.at(1_080_000)
  await $.turn.complete({ answer: 'started', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  expect(e.told.length).toBe(0)
  // The band stays while it waits, as a Live Activity does.
  let band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect((await band.findAll({ type: 'Text' })).some(x => /^Replied in 1:20 · Waiting for “Run the tests”/.test(x.text ?? ''))).toBe(true)
  await band.unmount()
  e.at(1_900_000)
  await $.turn.start({ text: '<task-notification>\n<task-id>bg1</task-id>\n<status>completed</status>\n</task-notification>', turnId: 't2' } as never)
  e.at(1_920_000)
  await $.turn.complete({ answer: 'all pass', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as never)
  expect(e.told.length).toBe(1)
  expect(e.told[0]?.text).toMatch(/^Done in 15:20/)
  band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect((await band.findAll({ type: 'Text' })).some(x => /Replied/.test(x.text ?? ''))).toBe(false)
  await band.unmount()
})

test('the line above the prompt steps aside while the answer progress pane is on screen, and comes back once it is closed or out of sight', async ($, on) => {
  const e = engine(on)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'fix the export', turnId: 't1' } as never)
  await settle()
  e.at(1_005_000)
  const shows = async (): Promise<boolean> => {
    const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
    const is = (await band.findAll({ type: 'Text' })).some(x => /^Small fix · /.test(x.text ?? ''))
    await band.unmount()
    return is
  }
  expect(await shows()).toBe(true)
  // The pane draws: the same progress is on screen, so the line is not.
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await shows()).toBe(false)
  // A pane not drawn for a few seconds is out of sight: a hidden tab, a collapsed layout.
  await pane.unmount()
  e.at(1_009_000)
  expect(await shows()).toBe(true)
})

test('the pane counts as on screen only while drawn a moment ago and not closed since', () => {
  live.paneSeenAt = 1_000_000
  live.isPaneClosed = false
  expect(isPaneInSight(1_002_000)).toBe(true)
  expect(isPaneInSight(1_000_000 + PANE_IN_SIGHT_MS + 1)).toBe(false)
  live.isPaneClosed = true
  expect(isPaneInSight(1_001_000)).toBe(false)
  live.paneSeenAt = undefined
  live.isPaneClosed = undefined
  expect(isPaneInSight(1_001_000)).toBe(false)
})

// ---- the fill keeps moving as the estimate changes ------------------------------------------------

test('an estimate that grows from 40 s to 3 min slows the fill and never stops or reverses it', () => {
  const run = newRun(0, '/work/solo')
  run.kindsFrom = 'haiku'
  run.kinds = ['question']
  const at = (s: number, lo: number, hi: number) => answerLines(run, undefined, { state: 'estimate', activeMs: s * 1000, elapsedMs: s * 1000, loMs: lo * 1000, hiMs: hi * 1000, basis: 'kind' }, learn([]), t).bar
  // At 0:06, 9–40 s left: plain time over the whole, 6 of 46.
  const first = at(6, 9, 40)
  expect(Math.round(first.done * 1000)).toBe(Math.round((6 / 46) * 1000))
  expect(Math.round(first.from * 1000)).toBe(Math.round((15 / 46) * 1000))
  // Then the estimate grows to three minutes; every second the fill still moves on.
  let last = first.done
  for (let s = 7; s <= 60; s++) {
    const bar = at(s, s < 20 ? 9 : 60, s < 20 ? 40 : 180)
    expect(bar.done).toBeGreaterThan(last)
    expect(bar.from).toBeGreaterThanOrEqual(bar.done)
    expect(bar.to).toBe(1)
    last = bar.done
  }
  expect(last).toBeLessThan(0.97)
})

test('a right estimate fills the bar at an even pace, and one that shrinks catches it up', () => {
  const run = newRun(0, '/work/solo')
  run.kindsFrom = 'haiku'
  run.kinds = ['question']
  const at = (s: number, hi: number) => answerLines(run, undefined, { state: 'estimate', activeMs: s * 1000, elapsedMs: s * 1000, loMs: hi * 500, hiMs: hi * 1000, basis: 'kind' }, learn([]), t).bar.done
  // 100 s in all, the time left shrinking as it should: a tenth each ten seconds.
  for (let s = 10; s <= 90; s += 10) expect(Math.round(at(s, 100 - s) * 1e6)).toBe(s * 1e4)
  const fast = newRun(0, '/work/solo')
  fast.kindsFrom = 'haiku'
  fast.kinds = ['question']
  const on = (s: number, hi: number) => answerLines(fast, undefined, { state: 'estimate', activeMs: s * 1000, elapsedMs: s * 1000, loMs: hi * 500, hiMs: hi * 1000, basis: 'kind' }, learn([]), t).bar.done
  on(10, 90)
  // Ninety seconds left becomes ten: the fill takes half of what is unfilled in the next ten seconds.
  expect(Math.round(on(20, 10) * 1e6)).toBe(Math.round((0.1 + 0.9 * 0.5) * 1e6))
})

test('past the first estimate the line stays where the fill passed it, and the fill creeps with a sheen', () => {
  const ink = { theme: 'dark' as const, colors: {}, motion: 'full' as const }
  const run = newRun(0, '/work/solo')
  run.kindsFrom = 'haiku'
  run.kinds = ['fix']
  run.est = [20_000, 40_000]
  const at = (s: number) => answerLines(run, undefined, { state: 'estimate', activeMs: s * 1000, elapsedMs: s * 1000, loMs: 10_000, hiMs: 60_000, basis: 'kind' }, learn([]), t).bar
  expect(at(30).estimatedAt).toBeUndefined()
  const before = at(35)
  const crossing = at(45)
  const line = crossing.estimatedAt as number
  expect(line).toBeGreaterThan(before.done)
  expect(line).toBeLessThan(crossing.done)
  // Later drawings keep the line where it was placed.
  expect(at(80).estimatedAt).toBe(line)
  expect(answerBar(at(81), ink)).toContain('animation:')
  // Under Reduce Motion, still.
  expect(answerBar(at(82), { ...ink, motion: 'reduced' })).not.toContain('animation:')
})

test('replied while a task runs that slows: the bar after the reply keeps moving, the reply\'s mark stays put', () => {
  const tasks = (elapsedMs: number, hiMs: number) => [{ label: 'Run the tests', elapsedMs, expectedMs: hiMs, loMs: hiMs * 0.9, hiMs }]
  const a = answerLines(undefined, ended, undefined, learn([]), t, work(tasks(58_000, 120_000), 100_000)).bar
  // The task's usual time grows past where the first drawing put it.
  const b = answerLines(undefined, ended, undefined, learn([]), t, work(tasks(68_000, 600_000), 110_000)).bar
  expect(b.done).toBeGreaterThan(a.done)
  expect(b.repliedAt).toBe(a.repliedAt)
  expect(b.repliedAt).toBeLessThan(b.done)
})

// ---- within the estimate: past its low end, short of its high end ---------------------------------

test('past the first estimate\'s low end the bracket starts under the fill, where it passed it, and the head says so', () => {
  const run = newRun(0, '/work/solo')
  run.kindsFrom = 'haiku'
  run.kinds = ['fix']
  run.est = [30_000, 60_000]
  const at = (s: number, lo: number, hi: number) => answerLines(run, undefined, { state: 'estimate', activeMs: s * 1000, elapsedMs: s * 1000, loMs: lo * 1000, hiMs: hi * 1000, basis: 'kind' }, learn([]), t)
  const before = at(20, 10, 40)
  expect(before.bar.from).toBeGreaterThan(before.bar.done)
  expect(before.elapsed).toMatch(/done around/)
  at(28, 3, 32)
  const inside = at(34, 8, 26)
  const low = inside.bar.from
  // The bracket's low end is behind the fill now, between the drawings either side of 30 s, and stays there.
  expect(low).toBeLessThan(inside.bar.done)
  expect(inside.elapsed).toBe('0:34 elapsed · within the estimate')
  expect(inside.status).toBe('About 8–25 s left')
  const near = at(40, 2, 18)
  expect(near.bar.from).toBe(low)
  expect(near.status).toBe('Any moment now · up to 20 s')
  // Past its high end: over, the bracket ahead again.
  const over = at(62, 2, 10)
  expect(over.elapsed).toBe('1:02 elapsed · 2 s past the estimate')
  expect(over.bar.from).toBeGreaterThan(over.bar.done)
})

test('an estimate that grew past the first one is not within it, whatever the clock passed', () => {
  const run = newRun(0, '/work/solo')
  run.kindsFrom = 'haiku'
  run.kinds = ['test']
  run.est = [30_000, 60_000]
  const lines = answerLines(run, undefined, { state: 'estimate', activeMs: 40_000, elapsedMs: 40_000, loMs: 1_500_000, hiMs: 1_900_000, basis: 'kind' }, learn([]), t)
  expect(lines.elapsed).toMatch(/done around/)
  expect(lines.bar.from).toBeGreaterThan(lines.bar.done)
  expect(lines.status).toBe('About 25–32 min left')
})

test('replied, with its task past the low end of its usual time: the bracket starts under the fill', () => {
  const tasks = (elapsedMs: number) => [{ label: 'Build', elapsedMs, expectedMs: 300_000, loMs: 240_000, hiMs: 360_000 }]
  const early = answerLines(undefined, { tookMs: 41_000, activeMs: 41_000 }, undefined, learn([]), t, work(tasks(200_000), 240_000)).bar
  expect(early.from).toBeGreaterThan(early.done)
  const later = answerLines(undefined, { tookMs: 41_000, activeMs: 41_000 }, undefined, learn([]), t, work(tasks(260_000), 300_000))
  expect(later.bar.from).toBeLessThan(later.bar.done)
  expect(later.elapsed).toBe('5:00 elapsed · within the estimate')
})

// ---- past estimates ---------------------------------------------------------------------------------

test('at rest the past estimates say, answer by answer, how each ended against its estimate, newest first', () => {
  const rec = (at: number, ms: number, est: [number, number] | undefined, more: Partial<AnswerRecord> = {}): AnswerRecord => ({ at, kinds: ['fix'], project: 'p', ms, waitedMs: 0, steps: 1, todos: 0, subagents: 0, ...(est !== undefined ? { est } : {}), ...more })
  const history = [
    rec(1, 50_000, [30_000, 60_000]),
    rec(2, 10_000, [30_000, 60_000]),
    rec(3, 90_000, [30_000, 60_000], { waitedMs: 20_000 }),
    rec(4, 40_000, undefined),
    rec(5, 70_000, [30_000, 60_000], { cens: true }),
  ]
  const rows = pastOf(history)
  expect(rows.map(r => [r.at, r.verdict])).toEqual([[3, 'over'], [2, 'early'], [1, 'within']])
  expect(pastSummary(rows, t)).toBe('1 of 3 within the estimate · 1 early · 1 over')
  const over = pastLines(rows[0]!, history, t)
  expect(over.how).toBe('1:10 · 10 s over')
  expect(over.estimated).toBe('Estimated 30 s–1 min')
  expect(pastLines(rows[1]!, history, t).how).toBe('0:10 · 20 s early')
  expect(pastLines(rows[2]!, history, t).how).toBe('0:50 · within ✓')
  // Its bar: done, green, its estimate bracketed in grey under it, the time past it striped.
  const bar = answerBar(pastBar(rows[0]!), { theme: 'dark', colors: {}, motion: 'full' })
  expect(bar).toContain('stroke="#9ba1ab"')
  expect(bar).toContain('patternTransform="rotate(45)"')
  expect(answerBar(pastBar(rows[2]!), { theme: 'dark', colors: {}, motion: 'full' })).not.toContain('patternTransform')
})

test('a subagent the answer waits on gets a card like a background task\'s once it has run a minute; a quicker one a row', () => {
  const agent = (id: string, startedAt: number, expectedMs: number): Entry => ({ id, station: 'agents', label: id, from: 'core', startedAt, status: 'run', key: 'agent:Explore', expectedMs, usual: { lo: expectedMs * 0.75, hi: expectedMs * 1.25, n: 3, isHere: true } })
  const entries = [agent('slow', 0, 120_000), agent('quick', 90_000, 10_000), agent('new', 20_000, 0)]
  expect(agentCardsOf(entries, entries, 100_000, t).map(x => x.id)).toEqual(['slow', 'new'])
  const slow = taskLines(entries[0]!, entries, 100_000, t, 'solo')
  expect(slow.status).toBe('about 20 s left')
  expect(slow.elapsed).toBe('1:40 · within the usual time')
  expect(slow.basis).toBe('subagent · usual 2–3 min in solo')
})

test('at rest the pane lists the newest five past estimates, and Show All opens every one in a pane of its own', async ($, on) => {
  const e = engine(on)
  const history: AnswerRecord[] = Array.from({ length: 7 }, (_, i) => ({ at: 1_765_000_000_000 + i * 60_000, kinds: ['fix'], project: '09a6272b', ms: 40_000 + i * 5_000, waitedMs: 0, steps: 1, todos: 0, subagents: 0, est: [30_000, 60_000] as [number, number] }))
  e.kept.set('answerHistory', history)
  await $.session.start({ cwd: '/work/solo', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)
  expect((await ui.findAll({ type: 'Text' })).map(x => x.text ?? '')).toContain('Past estimates')
  expect(await ui.find({ type: 'Text', text: /^5 of 7 within the estimate · 2 over$/ })).toBeDefined()
  expect(await ui.find({ key: `answer-past-${history[6]!.at}` } as never)).toBeDefined()
  expect(await ui.find({ key: `answer-past-${history[1]!.at}` } as never)).toBeUndefined()
  // The answer pane keeps its height: the whole list opens in its own pane, which scrolls it.
  await ui.press({ key: 'answer-past-all' })
  expect(e.opened.some(x => x.id === 'lot-map-past' && x.title === 'Past estimates')).toBe(true)
  expect(await ui.find({ key: `answer-past-${history[1]!.at}` } as never)).toBeUndefined()
  await ui.unmount()
  const past = await $.ui.mount({ ...PANE, requestId: 'lot-map-past', props: { ...PANE.props, title: 'Past estimates' }, surface: 'desktop' } as never)
  expect(await past.find({ key: `answer-past-${history[0]!.at}` } as never)).toBeDefined()
  expect(await past.find({ key: 'answer-past-all' } as never)).toBeUndefined()
  await past.unmount()
})

// ---- a pressed row's card ----------------------------------------------------------------------

test('a row\'s card says how its call went in words, against its usual time, with a bar like the answer\'s', () => {
  const took = (ms: number) => `${(ms / 1000).toFixed(1)} s`
  const call = (more: Partial<Entry>): Entry => ({ id: 'c1', station: 'shell', label: 'Push the branch', from: 'core', startedAt: 0, status: 'ok', key: 'git push', expectedMs: 2_000, usual: { lo: 1_200, hi: 3_000, n: 8, isHere: true }, ...more })
  const done = detailHead(call({ endedAt: 1_900, exitCode: 0 }), 5_000, t, 'solo', took)
  expect(done.status).toBe('Done in 1.9 s')
  expect(done.verdict).toBe('exit 0 · within the usual time ✓')
  expect(done.caption).toMatch(/ · 8 runs$/)
  expect(done.bar.tone).toBe('done')
  expect(done.bar.from).toBeLessThan(done.bar.done)
  expect(done.bar.to).toBeGreaterThan(done.bar.done)
  // Failed, past its usual time: red, said so, and by how much.
  const failed = detailHead(call({ endedAt: 4_100, status: 'err', exitCode: 1 }), 5_000, t, 'solo', took)
  expect(failed.status).toBe('Failed after 4.1 s')
  expect(failed.isFailed).toBe(true)
  expect(failed.verdict).toBe('exit 1 · 1.1 s over usual')
  expect(failed.bar.tone).toBe('err')
  expect(failed.bar.estimatedAt).toBeUndefined()
  // Quicker than usual, and one past it, striped past its high end.
  expect(detailHead(call({ endedAt: 500 }), 5_000, t, 'solo', took).verdict).toBe('0.7 s under usual')
  expect(detailHead(call({ endedAt: 3_600 }), 5_000, t, 'solo', took).bar.estimatedAt).toBeDefined()
  // Stopped: grey, not judged.
  const stopped = detailHead(call({ endedAt: 2_500, stopped: true }), 5_000, t, 'solo', took)
  expect(stopped.bar.tone).toBe('wait')
  expect(stopped.verdict).toBe('')
  // Running: as a background task's card says it.
  const running = detailHead(call({ status: 'run', expectedMs: 300_000, usual: { lo: 240_000, hi: 360_000, n: 5, isHere: true } }), 270_000, t, 'solo', took)
  expect(running.verdict).toBe('4:30 · within the usual time')
  expect(running.bar.tone).toBe('run')
  // A first run: no usual time to set it against.
  const first = detailHead(call({ endedAt: 900, expectedMs: undefined, usual: undefined }), 5_000, t, 'solo', took)
  expect(first.bar).toEqual({ done: 1, from: 1, to: 1, tone: 'done' })
  expect(first.caption).toBe('First run, learning its time')
})

test('the card names a shell call by its command line, and draws its last runs with this one last', () => {
  expect(commandOf('{\n  "command": "git push origin logs",\n  "description": "Push"\n}', true)).toBe('git push origin logs')
  expect(commandOf('{"command": "a\\nb"}', true)).toBe('a')
  expect(commandOf('not json', true)).toBeUndefined()
  expect(commandOf('{"command": 1}', true)).toBeUndefined()
  const svg = runsChart([1_400, 2_200, 1_100], 1_900, 1_100, 2_200, 'done', { before: '3 runs before', thisRun: 'This run' }, { theme: 'dark', colors: {}, motion: 'full' })
  expect((svg.match(/<rect [^>]*rx="1\.5"/g) ?? []).length).toBe(4)
  expect(svg).toContain('#8ccf9c')
  expect(svg).toContain('3 runs before')
  expect(runsChart([1, 2], 3, 1, 2, 'err', { before: 'a<b', thisRun: 'x' }, { theme: 'light', colors: {}, motion: 'full' })).toContain('a&lt;b')
})
