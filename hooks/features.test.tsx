import { expect, test } from 'claude-code/testing'

import type { On } from 'claude-code'

import type { Entry } from '../types'
import { newRun, projectOf } from './answer'
import type { AnswerRecord } from './answer'
import { answerLines, clockTimeOf, splitBar, splitOf, todayChart, todayOf } from './answer-view'
import { learn } from './answer'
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
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.notify', (_, e) => (told.push(e as never), { value: { isSent: true, channel: 'test' } }) as never)
  on('ui.cancelNotify', (_, e) => (cancelled.push((e as unknown as { key: string }).key), { value: { isSent: true } }) as never)
  on('session.info', () => ({ value: { state: { status: state } } }) as never)
  on('command.register', (_, x) => ({ value: { command: x.name } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('model.complete', () => ({ value: { isAnswered: true, text: '{"parts":["fix"]}', usage: {} } }) as never)
  on('tool.call', () => ({ result: {} }) as never)
  on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', () => ({ text: '' }))
  return { at: (ms: number) => (now = ms), kept, told, cancelled, waiting: (s: string) => (state = s) }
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
