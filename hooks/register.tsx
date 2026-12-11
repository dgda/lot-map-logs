// The hooks: what the mod listens to, and what each puts on the board. The board is in `board.ts`, the pane's
// drawing in `pane.tsx`, the sums of `contextCost` in `cost.ts`.
import type { EngineInterface, Register } from 'claude-code'

import type { Entry } from '../types'
import { background, begin, change, charge, compactionWindowOf, contextOf, finish, kept, newId, quietly, settle } from './board'
import { stepCosts } from './cost'
import { TASK_TOOLS, classify, clean, firstLine, keepNewest, memoryIds, setupFrom, shortModel, stopOf, taskNotice, taskOf } from './map'
import type { Setup } from './map'
import { inputOf, keepDetail, textOf } from './details'
import { DETAIL_PANE, LOG_PANE, ZOOMS, drawPane, forgetDetailPane, openLog } from './pane'
import { SHELL_TOOLS, clockOf, exitCodeOf, expectedMs, isOpenEnded, keptTimes, mergeTimes, remember, setProject, toolKey, usualHere, usualOf } from './progress'
import { AFTER_MS } from './silk'
import { readBoard } from './board'
import { terminalMap } from './terminal'
import { activeNow, activeOf, endedOf, estimateOf, historyFor, isBehind, learnAll, live, mergeRecords, milestoneOf, newRun, noteFirstEstimate, noteStep, pipelineOf, projectOf, reach, readHistory, rebase, recordOf, reopen, saveHistory, setTodos, shapeOf } from './answer'
import { statsOf } from './backtest'
import { SYNC_FILE, exportOf, importOf, mergeHistory, readSync, writeSync } from './sync'
import type { Run, TodoStatus } from './answer'
import { ANSWER_PANE, ENDED_SHOWN_MS, PAST_PANE, capitalized, drawAnswerBand, pendingOf, runningOf, splitOf } from './answer-view'
import { LIMIT_SPARED, commandOf, kindsByWords, readByHaiku, todoMinutesByHaiku } from './kinds'
import { limitsNow, spendMeter, usdNow, usdText } from './spend'

const PANE = 'lot-map'
/** How many subagents' names are kept for their rows. */
const CREW_NAMES = 32
/** How many refusals are remembered until their calls come by: a call that never comes would stay for the whole session. */
const REFUSALS_KEPT = 64
/** A command typed into the Terminal panel answers once it is typed; its row stays open under this task while its tab runs. */
const TERMINAL_TASK = 'terminal:'
/** How often the pane is drawn again while a call with a key runs, so its progress moves; and how often a tab is asked. */
const PROGRESS_TICK_MS = 1000
const TAB_EVERY_TICKS = 3
/** A Terminal panel command whose tab can't be read is let go after this long. */
const TAB_GIVE_UP_MS = 2 * 60 * 60_000
/** The key a whole answer's durations are kept under, from the person's message to it. */
const TURN_KEY = 'turn'

/** What a settings hook added to the context: shown as the hook acting and, when it brought records, as memory. */
async function noteContext($: EngineInterface, context: readonly string[] | undefined, when: string, setup: Setup): Promise<void> {
  const { t } = setup
  const text = (context ?? []).join('\n')
  if (text.trim() === '') return
  const ids = setup.hookRecords ? memoryIds(text) : []
  if (ids.length === 0) {
    await begin($, { station: 'hooks', label: t.addedContext(when), status: 'ok' })
    return
  }
  await begin($, { station: 'hooks', label: t.addedMemory(when), status: 'ok' })
  const shown = ids.slice(0, 6).map(id => `#${id}`).join(' ')
  await begin($, {
    station: 'memory',
    label: t.records(ids.length, `${shown}${ids.length > 6 ? ' …' : ''}`),
    from: 'inbound',
    status: 'ok',
  })
}

/**
 * Whether the Terminal panel says a command still runs in `tab`: false once it is back at its prompt or closed,
 * undefined when the panel can't be read. Only the tab's id and its running flag are read, never its output.
 */
async function tabIsBusy($: EngineInterface, tab: string): Promise<boolean | undefined> {
  return quietly(async () => {
    const answer = await $.mcp.call('terminal', 'list_terminal_tabs', {})
    const text = answer.content.map(c => (c.type === 'text' && 'text' in c && typeof c.text === 'string' ? c.text : '')).join('\n')
    const parsed: unknown = JSON.parse(text)
    const tabs: unknown[] = Array.isArray(parsed) ? parsed : Array.isArray((parsed as { tabs?: unknown } | null)?.tabs) ? (parsed as { tabs: unknown[] }).tabs : []
    if (tabs.length === 0) return undefined
    const found = tabs.find(x => x !== null && typeof x === 'object' && ((x as Record<string, unknown>).tab_id === tab || (x as Record<string, unknown>).tabId === tab))
    if (found === undefined) return false
    const running = (found as Record<string, unknown>).running ?? (found as Record<string, unknown>).isRunning
    return typeof running === 'boolean' ? running : undefined
  })
}

// While a call with a key runs, the pane is drawn again each second, so that its ring, its row and the foot move; the
// drawing stops when none runs and the foot has said how the last one ended. A reload loses the interval and
// `session.start` starts it again.
let ticker: { cancel(): void } | undefined
let ticks = 0
// The options, for what the tick tells the person; set as the module registers.
let tickSetup: Setup | undefined

async function progressTick($: EngineInterface): Promise<void> {
  ticks += 1
  const b = await readBoard($)
  const now = await $.clock.now()
  const running = b.entries.filter(x => x.status === 'run' && (x.key !== undefined || x.task?.startsWith(TERMINAL_TASK) === true))
  // The foot says how the last command ended, and the answer pane how a background task did, for a few seconds after.
  const isSaying = b.entries.some(
    x => x.key !== undefined && x.endedAt !== undefined && ((x.station === 'shell' && now - x.endedAt <= AFTER_MS + PROGRESS_TICK_MS) || (x.task !== undefined && now - x.endedAt <= ENDED_SHOWN_MS + PROGRESS_TICK_MS)),
  )
  // An answer running keeps the pane moving too, between its calls and while it waits on the person.
  if (live.run !== undefined) {
    if (tickSetup !== undefined) await noteWaiting($, live.run, now, tickSetup)
    noteFirstEstimate(live.run, estimateOf(live.run, now, live.learned, runningOf(b.entries, now, live.run.tasks)))
  }
  if (running.length === 0 && !isSaying && live.run === undefined) {
    ticker?.cancel()
    ticker = undefined
    return
  }
  if (ticks % TAB_EVERY_TICKS === 0) {
    for (const x of running.filter(r => r.task?.startsWith(TERMINAL_TASK))) {
      const task = x.task as string
      const busy = await tabIsBusy($, task.slice(TERMINAL_TASK.length))
      if (busy === false) await settle($, task, 'ok')
      // Let go unread: how long it ran is not known, so it is kept as stopped, not as a time.
      else if (busy === undefined && now - x.startedAt > TAB_GIVE_UP_MS) await settle($, task, 'ok', true)
    }
  }
  $.ui.invalidate('ui.render')
}

/**
 * Time the answer waits on the person, a permission prompt or a question, is no part of its working time. Read from
 * the session's state at each tick: a Claude Code that does not say it leaves the wait in the working time.
 */
export async function noteWaiting($: EngineInterface, run: Run, now: number, setup: Setup): Promise<void> {
  const info = await quietly(() => $.session.info())
  const status = (info as { state?: { status?: unknown } } | undefined)?.state?.status
  if (status === 'waiting' && run.waitingSince === undefined) run.waitingSince = now
  else if (status !== 'waiting' && status !== undefined && run.waitingSince !== undefined) {
    run.waitedMs += now - run.waitingSince
    run.waits = [...run.waits, [run.waitingSince, now] as [number, number]].slice(-64)
    run.waitingSince = undefined
    // The wait is over: a notification of it not yet seen is taken back.
    if (run.isWaitTold === true) void quietly(() => $.ui.cancelNotify(WAIT_KEY))
    run.isWaitTold = false
  }
  // Waiting on the person a while: told once, through their own notifications, and only if they have left.
  if (setup.answerNotify && run.waitingSince !== undefined && run.isWaitTold !== true && now - run.waitingSince >= WAIT_TELL_MS) {
    run.isWaitTold = true
    const { t } = setup
    void quietly(() => $.ui.notify(t.answer.waitingFor(run.folder || t.answer.title, clockOf(now - (run.waitingSince ?? now))), { title: t.answer.waitingTitle, key: WAIT_KEY, delayMs: 1_000, untilBack: true }))
  }
}

/** How long Claude waits on the person before they are told, and how long an answer works before its end is worth a notification. */
const WAIT_TELL_MS = 20_000
const READY_TELL_MS = 60_000
const WAIT_KEY = 'answer-waiting'
const READY_KEY = 'answer-ready'

function watchProgress($: EngineInterface): void {
  if (ticker !== undefined) return
  // A refused interval costs the motion alone: the rows and the ring still say where the command was at each drawing.
  try {
    ticker = $.clock.every(PROGRESS_TICK_MS, () => void quietly(() => progressTick($)))
  } catch {
    ticker = undefined
  }
}

/**
 * What kinds of work the message that started `run` asks for: a slash command names its pipeline; otherwise Haiku
 * reads it, or the word lists do. The text is read here and dropped; only the kinds stay, on the run.
 */
async function readKinds($: EngineInterface, run: Run, text: string, setup: Setup): Promise<void> {
  const command = commandOf(text)
  if (command !== undefined) {
    run.kinds = ['pipeline']
    run.kindsFrom = 'command'
    run.pipeline = command
    reach(run, command, run.startedAt)
  } else {
    // Haiku reads it unless a rate-limit window is nearly full, or Haiku said a while ago that it was limited.
    const isSpared = setup.answerKinds === 'haiku' && (await limitsNow($)).some(l => l.percentUsed >= LIMIT_SPARED)
    // Beside the message, what answers here took before, so Haiku's guess of the size has this machine's scale.
    const byHaiku = setup.answerKinds === 'haiku' && !isSpared ? await quietly(async () => readByHaiku($, text, await $.clock.now(), historyFor(live.learned, live.history, run.project, await usualHere($)))) : undefined
    if (live.run !== run) return
    run.kinds = byHaiku?.kinds ?? kindsByWords(text)
    run.kindsFrom = byHaiku !== undefined ? 'haiku' : 'words'
    if (byHaiku?.f !== undefined) run.f = byHaiku.f
  }
  $.ui.invalidate('ui.render')
}

/** The todo list after a call that writes it: TodoWrite's whole list, or one task created or updated. Counts alone. */
function todosAfter(run: Run, tool: string, input: Record<string, unknown>, result: unknown): Map<string, TodoStatus> | undefined {
  const isStatus = (v: unknown): v is TodoStatus => v === 'pending' || v === 'in_progress' || v === 'completed'
  if (tool === 'TodoWrite' && Array.isArray(input.todos)) {
    return new Map(input.todos.map((x, i) => [`w${i}`, isStatus((x as { status?: unknown } | null)?.status) ? (x as { status: TodoStatus }).status : 'pending']))
  }
  if (tool === 'TaskCreate') {
    const id = (result as { task?: { id?: unknown } } | null)?.task?.id
    return typeof id === 'string' || typeof id === 'number' ? new Map([...run.todos, [`t${String(id)}`, 'pending']]) : undefined
  }
  if (tool === 'TaskUpdate' && (typeof input.taskId === 'string' || typeof input.taskId === 'number')) {
    const id = `t${String(input.taskId)}`
    const next = new Map(run.todos)
    if (input.status === 'deleted') next.delete(id)
    else if (isStatus(input.status)) next.set(id, input.status)
    else return undefined
    return next
  }
  return undefined
}

/** The todos' titles, by id, for `todoEstimate`'s one call: in memory alone, the newest few dozen. */
const titles = new Map<string, string>()
const askedTodos = new WeakSet<Run>()

function noteTitles(tool: string, input: Record<string, unknown>, result: unknown): void {
  if (tool === 'TodoWrite' && Array.isArray(input.todos)) {
    input.todos.forEach((x, i) => {
      const content = (x as { content?: unknown } | null)?.content
      if (typeof content === 'string') titles.set(`w${i}`, content.slice(0, 160))
    })
  }
  if (tool === 'TaskCreate' && typeof input.subject === 'string') {
    const id = (result as { task?: { id?: unknown } } | null)?.task?.id
    if (typeof id === 'string' || typeof id === 'number') titles.set(`t${String(id)}`, input.subject.slice(0, 160))
  }
  keepNewest(titles, 64)
}

/** With `todoFirst`: the one line the mod adds to Claude's system prompt, after everything else, in the session's part. */
const TODO_FIRST = {
  id: 'lot-map-logs:todo-first',
  text: 'For work of several steps, write the todo list (TodoWrite, or TaskCreate) before starting it, and keep it up to date as each item is done: the person watches how far along the answer is by it.',
  scope: 'session' as const,
}

export const register: Register = (on, options) => {
  const setup = setupFrom(options)
  tickSetup = setup
  const { t } = setup

  // Calls a settings hook refused, so that the tool's own row reads as blocked and not as an error.
  // Loses nothing across a reload that matters: a reload never lands in the middle of a call.
  // The newest REFUSALS_KEPT of them: a refusal whose call never reaches `tool.call` is dropped in its turn.
  const refused = new Set<string>()

  // The model the main loop last ran on: in this session, or else in the last session in this folder.
  // The one thing the map keeps between sessions, and only its name.
  let lastModel: string | undefined
  let modelKey = 'model'
  // With `contextWindow` on `compaction`: the window, and the model it was measured for. Measuring costs a pass over the
  // context, so it waits for the step that follows a change, not for a drawing.
  let compactionWindow: number | undefined
  let measuredFor: string | undefined

  // The pane as it is opened: with `paneBackground` set, the surface paints that under it, or nothing.
  const pane = { id: PANE, title: t.title, ...(setup.paneBackground === 'theme' ? {} : { backgroundColor: setup.paneBackground }) }

  // The answer progress pane, opened beside the map.
  const answerPane = { id: ANSWER_PANE, title: t.answer.title, ...(setup.paneBackground === 'theme' ? {} : { backgroundColor: setup.paneBackground }) }

  // In a terminal, the map above the rows, as a picture or in braille dots, for a person who asked for it.
  const above = terminalMap(setup)

  // With `contextCost`: which calls each step of the main loop answered, and what the context grew by over it.
  const costs = stepCosts(setup.contextCost)

  // What model steps and subagents cost, in dollars, as the session's estimated total moved while each ran.
  const spend = spendMeter()

  on('session.start', async ($, e, next) => {
    await quietly(() => $.command.register({ name: 'lot-map', description: t.command }))
    await quietly(() => $.command.register({ name: 'lot-map-log', description: t.progress.logCommand }))
    if (setup.answerPane) await quietly(() => $.command.register({ name: 'lot-map-progress', description: t.answer.command }))
    if (setup.answerPane) await quietly(() => $.command.register({ name: 'lot-map-stats', description: t.answer.statsCommand }))
    if (setup.answerPane) await quietly(() => $.command.register({ name: 'lot-map-export', description: t.answer.exportCommand }))
    if (setup.answerPane) await quietly(() => $.command.register({ name: 'lot-map-import', description: t.answer.importCommand }))
    // The answers before, from the store: what the estimates learn from, a restart included.
    live.cwd = e.cwd
    live.paneSeenAt = undefined
    live.isPaneClosed = undefined
    // Command times are kept per project as well: one project's test suite is not another's.
    setProject(projectOf(e.cwd))
    if (setup.answerPane) {
      await quietly(async () => {
        live.history = await readHistory($)
        live.learned = learnAll(live.history)
      })
    }
    // Where no surface is attached yet, as in the desktop app at its start, an open has nowhere to go and the
    // engine says so in the transcript. The pane is opened once a surface joins instead. If the roster cannot
    // be read, the open is tried as before. With `openAtStart` off the pane waits for `/lot-map`.
    if (setup.openAtStart) {
      const surfaces = await quietly(() => $.session.surfaces())
      if (surfaces === undefined || surfaces.length > 0) {
        void quietly(() => $.ui.open(pane))
        if (setup.answerPane) void quietly(() => $.ui.open(answerPane))
      }
    }
    await quietly(async () => {
      const minimized = (await $.store.get('paneMin')) === true
      const kept = await $.store.get('mapZoom')
      const zoom = typeof kept === 'number' && ZOOMS.includes(kept) ? kept : undefined
      await change($, b => ({ ...b, minimized, zoom }))
    })
    await quietly(async () => {
      modelKey = `model:${e.cwd}`
      const kept = await $.store.get(modelKey)
      if (lastModel === undefined && typeof kept === 'string') lastModel = kept
    })
    await quietly(async () => {
      if ((await readBoard($)).entries.some(x => x.status === 'run' && (x.key !== undefined || x.task?.startsWith(TERMINAL_TASK) === true))) watchProgress($)
    })
    return next(e)
  })

  on('session.attach', async ($, e, next) => {
    if (setup.openAtStart) void quietly(() => $.ui.open(pane))
    if (setup.openAtStart && setup.answerPane) void quietly(() => $.ui.open(answerPane))
    return next(e)
  })

  on('command.run', { command: 'lot-map' }, async $ => {
    const opened = await $.ui.open(pane)
    return { text: opened.isPlaced ? t.opened : t.cannotOpen(String(opened.reason)) }
  })

  // What the last prompt that was not a task's notification would be read as, if it has the look of one: a task's id
  // and how it ended, and none of its text. A person's, a peer's, a trigger's. `turn.start` is not told where its
  // text comes from, and `prompt.submit` is.
  let pasted: ReturnType<typeof taskNotice>
  // The working time of the last answer that ended in this session: the next one's best neighbour.
  let previousMs: number | undefined
  // When the person's message came, for how long the answer took: kept under one key, for the answer's row.
  let askedAt: number | undefined
  // The row of that message, so its card can hold the response as well.
  let askedRow: string | undefined
  on('turn.start', async ($, e, next) => {
    // A message that only looks like a notification, pasted from a log, is a message.
    const read = e.agentId === undefined ? taskNotice(e.text) : undefined
    const notice = read !== undefined && read.id === pasted?.id && read.status === pasted.status ? undefined : read
    if (e.agentId === undefined) pasted = undefined
    if (notice !== undefined) {
      // A background task reporting back is no message of the person's.
      if (notice.status !== undefined) await settle($, notice.id, notice.status, notice.stopped === true)
      // Claude takes up the result of a task the last answer started: that answer goes on, rather than a new one.
      if (setup.answerPane && notice.status !== undefined && reopen(notice.id, await quietly(() => $.clock.now())) !== undefined) {
        watchProgress($)
        $.ui.invalidate('ui.render')
      }
    } else if (e.agentId === undefined && e.text !== '') {
      // A new message clears what went wrong on the way to the last answer.
      await quietly(() => change($, b => (b.faults === undefined ? b : { ...b, faults: {} })))
      askedAt = await quietly(() => $.clock.now())
      const said = await begin($, { station: 'you', label: t.newMessage, from: 'inbound', status: 'ok' })
      askedRow = said
      if (setup.rowDetails) keepDetail(said, { input: e.text })
      // A new answer to estimate: its kinds are read from the message, which is not kept.
      if (setup.answerPane && askedAt !== undefined) {
        const run = newRun(askedAt, live.cwd)
        // How long the message is, as a number: log2 of its characters. The message itself is not kept.
        run.len = Math.round(Math.log2(1 + e.text.length))
        // And what the session said as it was sent, numbers alone: the answer before here, the context, the message's shape.
        const context = (await quietly(() => readBoard($)))?.context
        run.cue = { ...(previousMs !== undefined ? { prev: Math.round(previousMs) } : {}), ...(typeof context === 'number' ? { ctx: Math.round(context) } : {}), ...shapeOf(e.text) }
        const usd = await usdNow($)
        if (usd !== undefined) run.usdAtStart = usd.usd
        live.run = run
        live.ended = undefined
        void quietly(() => readKinds($, run, e.text, setup))
        // What other sessions on this machine learned since this one last read: their answers, merged in.
        void quietly(async () => {
          const stored = await readHistory($)
          if (!isBehind(live.history, stored)) return
          live.history = mergeRecords(stored, live.history)
          live.learned = learnAll(live.history)
        })
        watchProgress($)
      }
    }
    return next(e)
  })

  // Which subagent is which, by the few words it was started with: the same words its row on Agents already shows.
  // Kept for the labels of its model steps and nowhere else; the newest CREW_NAMES of them.
  const crew = new Map<string, string>()
  if (setup.subagentNames) {
    on('agent.spawn', async ($, e, next) => {
      const started = await next(e)
      try {
        const name = clean(e.description, 40)
        if (started.agentId !== undefined && name !== '') {
          crew.set(started.agentId, name)
          keepNewest(crew, CREW_NAMES)
        }
      } catch {
        // A name that cannot be kept is no reason to trouble the spawn.
      }
      return started
    })
  }

  on('turn.step', async function* ($, e, next) {
    const isMain = e.agentId === undefined
    if (isMain && lastModel !== e.model) {
      const before = lastModel
      lastModel = e.model
      void quietly(() => $.store.set(modelKey, e.model))
      if (before !== undefined) {
        const now = await quietly(() => $.clock.now())
        await begin($, {
          station: 'model',
          label: `${shortModel(before)} → ${shortModel(e.model)}`,
          status: 'ok',
          mark: 'switch',
          uncounted: true,
          ...(now !== undefined ? { patch: { switchedAt: now } } : {}),
        })
      }
    }
    // The calls whose answers this step is sent with: those made since the last step. A call this step starts is the next one's.
    const answered = isMain ? costs.stepStarted() : []
    if (isMain && live.run !== undefined) {
      const run = live.run
      await quietly(async () => noteStep(run, await $.clock.now()))
      if (run.model === undefined) run.model = clean(shortModel(e.model), 40)
      if (run.effort === undefined && typeof e.effort === 'string') run.effort = e.effort
    }
    const stepKey = `step:${shortModel(e.model)}`
    const stepExpected = await quietly(() => expectedMs($, stepKey))
    const id = await begin($, {
      key: stepKey,
      ...(stepExpected !== undefined ? { expectedMs: stepExpected } : {}),
      station: 'model',
      label: `${shortModel(e.model)} · ${t.step(e.index + 1)}${isMain ? '' : ` · ${crew.get(e.agentId ?? '') ?? t.subagent}`}`,
      from: isMain ? 'core' : 'agents',
      // The model's name is drawn as text too: cleaned like a label before it is kept.
      ...(isMain ? { patch: { model: clean(e.model, 60), step: e.index + 1 } } : { agentId: e.agentId }),
    })
    watchProgress($)
    spend.start(id, (await usdNow($))?.usd)
    try {
      const stepped = yield* next(e)
      if (setup.rowDetails) keepDetail(id, { output: [stepped.answer, ...(stepped.toolUses ?? []).map(u => `→ ${(u as { name?: string }).name ?? ''}`)].filter(Boolean).join('\n') })
      return stepped
    } finally {
      const spent = spend.end(id, (await usdNow($))?.usd)
      if (isMain) {
        if (setup.contextWindow === 'compaction' && measuredFor !== e.model) {
          measuredFor = e.model
          compactionWindow = await compactionWindowOf($)
        }
        const context = await contextOf($, compactionWindow)
        await finish($, id, 'ok', context.patch, spent)
        await charge($, costs.stepEnded(answered, context.tokens))
      } else {
        await finish($, id, 'ok', undefined, spent)
      }
    }
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) {
      // A subagent's loop is over: it leaves the agents station, and a call of its that never reported back is settled.
      const agentId = e.agentId
      // A subagent sent to the background ends here: its row closes as a task's does, keeping how long it took.
      await settle($, agentId, 'ok', e.isAborted)
      await quietly(async () => {
        const now = await $.clock.now()
        await change($, b => ({
          ...b,
          agents: (b.agents ?? []).filter(id => id !== agentId),
          entries: b.entries.map(x => (x.status === 'run' && (x.agentId === agentId || x.task === agentId) ? { ...x, status: 'ok' as const, endedAt: now } : x)),
        }))
      })
    } else {
      // What the last step's calls added would show only in the next turn's first reading, beside the next message: none.
      costs.turnEnded()
      // The answer's row keeps how long it took against the answers before it; an interrupted one keeps nothing.
      const asked = askedAt
      askedAt = undefined
      const now = await quietly(() => $.clock.now())
      const answerMs = !e.isAborted && asked !== undefined && now !== undefined ? now - asked : undefined
      const answerExpected = answerMs === undefined ? undefined : await quietly(() => expectedMs($, TURN_KEY))
      const answered2 = await begin($, {
        station: 'you',
        label: e.isAborted ? t.turnAborted : t.answerReady,
        status: e.isAborted ? 'err' : 'ok',
        ...(e.isAborted ? {} : { mark: 'done' as const }),
        ...(answerMs !== undefined ? { key: TURN_KEY, ...(answerExpected !== undefined ? { expectedMs: answerExpected } : {}) } : {}),
      })
      if (answerMs !== undefined) await quietly(() => remember($, TURN_KEY, answerMs))
      // The answer leaves its record, and the next estimates learn from it; an interrupted one leaves none.
      // One that died on an API error, retries spent on a rate limit among them, leaves none either: its time says
      // nothing about how long such a message takes.
      const run = live.run
      live.run = undefined
      const usdEnd = run !== undefined ? (await usdNow($))?.usd : undefined
      const answerUsd = run?.usdAtStart !== undefined && usdEnd !== undefined ? Math.max(0, usdEnd - run.usdAtStart) : undefined
      if (run !== undefined && !e.isAborted && e.reason !== 'error' && now !== undefined && setup.answerPane) {
        // Where its time went, from the rows over its span, each moment counted once.
        const waits = [...run.waits, ...(run.waitingSince !== undefined ? [[run.waitingSince, now] as [number, number]] : [])]
        const split = await quietly(async () => splitOf((await readBoard($)).entries, run.startedAt, now, waits))
        const record = recordOf(run, now, usdEnd, false, split)
        const drop = live.reopened !== undefined ? [live.reopened] : []
        live.reopened = undefined
        // Saved into the history every session shares, merged with what the others saved meanwhile.
        live.history = (await quietly(() => saveHistory($, [record], drop))) ?? mergeRecords(live.history, [record], drop)
        live.learned = learnAll(live.history)
        live.ended = endedOf(record)
        live.last = run
        previousMs = activeOf(record)
        // A long answer is ready: told through the person's own notifications, only if they have left the session.
        // Not while tasks it waits on still run: it is not ready yet, and is told when it is, reopened and ended.
        const isWaiting = ((await quietly(async () => pendingOf((await readBoard($)).entries, run.tasks, now))) ?? 0) > 0
        if (setup.answerNotify && !isWaiting && activeOf(record) >= READY_TELL_MS) {
          const what = run.pipeline !== undefined ? run.pipeline.replace(/^skill:/, '/') : run.folder
          const body = [capitalized(t.answer.doneIn(clockOf(record.ms))), what, ...(record.usd !== undefined ? [usdText(record.usd)] : [])].filter(Boolean).join(' · ')
          void quietly(() => $.ui.notify(body, { title: t.answer.readyTitle, key: READY_KEY, delayMs: 1_500, untilBack: true }))
        }
      } else if (run !== undefined && e.isAborted && now !== undefined && setup.answerPane && run.kindsFrom !== 'pending' && activeNow(run, now) >= 5_000) {
        // Interrupted: it took at least as long as it ran. Kept as such, so the forecast is not taught that such
        // answers end sooner than they do; never judged, and never shown as done.
        const record = recordOf(run, now, usdEnd, true)
        live.history = (await quietly(() => saveHistory($, [record]))) ?? mergeRecords(live.history, [record])
        live.learned = learnAll(live.history)
        live.ended = undefined
      } else {
        live.ended = undefined
      }
      // The message's row and the answer's row say what the whole answer cost.
      if (answerUsd !== undefined) {
        const rows = new Set([askedRow, answered2].filter((x): x is string => x !== undefined))
        await quietly(() => change($, b => ({ ...b, entries: b.entries.map(x => (rows.has(x.id) ? { ...x, usd: answerUsd } : x)) })))
      }
      $.ui.invalidate('ui.render')
      if (setup.rowDetails) {
        keepDetail(answered2, { output: e.answer })
        keepDetail(askedRow, { output: e.answer })
      }
      askedRow = undefined
      // An interrupted call never reports back; left alone its row would pulse for the rest of the session.
      await quietly(async () => {
        const now = await $.clock.now()
        await change($, b => ({
          ...b,
          entries: b.entries.map(x => (x.status === 'run' && x.from === 'core' && x.task === undefined ? { ...x, status: 'ok' as const, endedAt: now, ...(e.isAborted ? { stopped: true } : {}) } : x)),
        }))
      })
    }
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const input = e as unknown as Record<string, unknown>
    // A shell command's key and how long it took the last times, for its progress: the key is a program's name and
    // the words that pick what runs, never the command's text.
    const key = toolKey(e.tool, input)
    const id = await quietly(async () => {
      const seen = classify(e.tool, input, setup)
      const usual = key === undefined ? undefined : await quietly(() => usualOf($, key))
      return begin($, {
        ...seen,
        ...(e.agentId === undefined ? { from: 'core' as const } : { from: 'agents' as const, agentId: e.agentId }),
        ...(key !== undefined ? { key, ...(usual !== undefined ? { expectedMs: usual.mid, usual: { lo: usual.lo, hi: usual.hi, n: usual.n, isHere: usual.isHere } } : {}) } : {}),
      })
    })
    if (key !== undefined) watchProgress($)
    if (setup.rowDetails) keepDetail(id, { tool: e.tool, input: textOf(inputOf(input)) })
    // The answer's pipeline, its stages and its subagents, from the main loop's calls: names and keys alone.
    const run = live.run
    if (run !== undefined && e.agentId === undefined) {
      await quietly(async () => {
        const now = await $.clock.now()
        const shell = SHELL_TOOLS.has(e.tool) ? key : undefined
        if (e.tool === 'Agent') run.subagents += 1
        const pipeline = pipelineOf(e.tool, input, shell, setup.pipelines)
        if (pipeline !== undefined && run.pipeline === undefined) run.pipeline = pipeline
        if (run.pipeline !== undefined) {
          const milestone = milestoneOf(e.tool, input, shell ?? (e.tool === 'Agent' ? key : undefined), setup.pipelines)
          if (milestone !== undefined) reach(run, milestone, now)
        }
      })
    }
    // A subagent's calls fill its own context, which the engine does not report: only the main loop's are counted.
    if (id !== undefined && e.agentId === undefined) costs.called(id)
    // A subagent's cost is what its whole run moved the total by.
    if (e.tool === 'Agent') spend.start(id, (await usdNow($))?.usd)
    try {
      const ran = await next(e)
      const spent = e.tool === 'Agent' ? spend.end(id, (await usdNow($))?.usd) : undefined
      if (setup.rowDetails) keepDetail(id, { output: ran.deny ?? ran.text ?? textOf(ran.result) })
      // The todo list, by its counts: what the bar fills by, from the main loop or a subagent, which share the list.
      if (live.run !== undefined && ran.deny === undefined && ran.isError !== true) {
        const run2 = live.run
        await quietly(async () => {
          const todos = todosAfter(run2, e.tool, input, ran.result)
          if (todos !== undefined) {
            setTodos(run2, todos, await $.clock.now())
            $.ui.invalidate('ui.render')
          }
          noteTitles(e.tool, input, ran.result)
          // With `todoEstimate`: once, when the list first has two items or more, Haiku reads its titles for the
          // minutes left. The titles are held in memory for that one call and never kept.
          if (setup.todoEstimate && !askedTodos.has(run2) && run2.todos.size >= 2) {
            askedTodos.add(run2)
            const now = await $.clock.now()
            const at = activeNow(run2, now)
            const list = [...run2.todos].map(([id, status]) => ({ title: titles.get(id) ?? '', done: status === 'completed' })).filter(x => x.title !== '')
            const history = `${historyFor(live.learned, live.history, run2.project)}\nThis answer has worked ${(at / 60_000).toFixed(1)} min so far.`
            void quietly(async () => {
              const minutes = await todoMinutesByHaiku($, list, now, history)
              if (minutes !== undefined && live.run === run2) run2.te = [at, minutes]
            })
          }
        })
      }
      const wasRefused = ran.deny !== undefined || (e.tool_use_id !== undefined && refused.delete(e.tool_use_id))
      // A command typed into the Terminal panel answers once it is typed: its row stays open under its tab.
      const tab = e.tool === 'mcp__terminal__run_in_terminal' && !wasRefused && ran.isError !== true ? /"tab_id"\s*:\s*"([\w-]{1,64})"/.exec(ran.text ?? '')?.[1] : undefined
      const task = wasRefused || ran.isError === true ? undefined : tab !== undefined ? `${TERMINAL_TASK}${tab}` : TASK_TOOLS.has(e.tool) ? taskOf(ran.result) : undefined
      if (task !== undefined) {
        // A server or a watcher keeps going until it is stopped: no end to expect, and none for the answer to wait on.
        const isAgent = e.tool === 'Agent' || (e.tool as string) === 'Task'
        const openEnded = key !== undefined && !isAgent && (await quietly(() => isOpenEnded($, key))) === true
        await background($, id, task, openEnded)
        // The answer's own background tasks, by id: what its estimate waits on, and one that reports back after the
        // reply reopens it.
        if (live.run !== undefined) {
          const run = live.run
          run.tasks = [...run.tasks, task].slice(-32)
          if (!openEnded && !task.startsWith(TERMINAL_TASK) && key !== undefined) {
            await quietly(async () => rebase(run, await $.clock.now(), await expectedMs($, key)))
          }
        }
        return ran
      }
      // A task stopped by hand sends no notification: the stop's own answer closes its row.
      const stopped = wasRefused || ran.isError === true || e.tool !== 'TaskStop' ? undefined : stopOf(ran.result)
      if (stopped !== undefined) await settle($, stopped, 'ok', true)
      const code = ran.isError === true && SHELL_TOOLS.has(e.tool) ? exitCodeOf(ran.text) : undefined
      await finish($, id, wasRefused ? 'block' : ran.isError === true ? 'err' : 'ok', undefined, { ...(code !== undefined ? { exitCode: code } : {}), ...spent })
      return ran
    } catch (failure) {
      spend.end(id, undefined)
      await finish($, id, 'err')
      throw failure
    }
  })

  // On a Team or Enterprise login a guard of the organisation's runs ahead of every mod and sends these five
  // events on past it, with a notice in the transcript each time. With `guardedHooks` off the mod adds no hook
  // on them, so there is nothing to skip and nothing to say.
  if (setup.guardedHooks) {
    on('classic.PreToolUse', async ($, e, next) => {
      const startedAt = (await quietly(() => $.clock.now())) ?? 0
      const decided = await next(e)
      const endedAt = (await quietly(() => $.clock.now())) ?? startedAt
      if (decided.deny !== undefined) {
        if (e.tool_use_id !== undefined) {
          refused.add(e.tool_use_id)
          keepNewest(refused, REFUSALS_KEPT)
        }
        await begin($, { station: 'hooks', label: (setup.hookReasons ? firstLine(decided.deny) : '') || t.stopped(e.tool), status: 'block', startedAt })
      } else if (decided.ask !== undefined) {
        await begin($, { station: 'hooks', label: t.askedPermission(e.tool), status: 'ok', startedAt, endedAt })
      } else if (endedAt - startedAt >= 400) {
        // A check that took a moment is worth seeing; the instant ones are not.
        await begin($, { station: 'hooks', label: t.checkBefore(e.tool), status: 'ok', startedAt, endedAt })
      }
      return decided
    })
  }

  // A notification delivered into a running turn starts no turn of its own; this is where it is seen.
  on('prompt.submit', async ($, e, next) => {
    if (e.origin !== undefined && e.origin.kind !== 'task-notification') pasted = taskNotice(e.text)
    await quietly(async () => {
      if (e.origin?.kind !== 'task-notification') return
      const notice = taskNotice(e.text)
      if (notice?.status !== undefined) await settle($, notice.id, notice.status, notice.stopped === true)
    })
    return next(e)
  })

  if (setup.guardedHooks) {
    on('classic.UserPromptSubmit', async ($, e, next) => {
      const result = await next(e)
      await noteContext($, result.additionalContext, t.toMessage, setup)
      return result
    })

    on('classic.SessionStart', async ($, e, next) => {
      const result = await next(e)
      await noteContext($, result.additionalContext, t.atStart, setup)
      return result
    })

    on('skill.prompt', async ($, e, next) => {
      const result = await next(e)
      // A skill the model called is already on the map as its tool call; this one catches a typed slash command.
      await quietly(async () => {
        const now = await $.clock.now()
        await change($, b => {
          const label = clean(e.skill)
          if (b.entries.some(x => x.station === 'skills' && x.status === 'run' && x.label === label)) return b
          const entry: Entry = { id: newId(now), station: 'skills', label, from: 'core', startedAt: now, endedAt: now, status: 'ok' }
          return { ...b, entries: kept([...b.entries, entry]), counts: { ...b.counts, skills: (b.counts.skills ?? 0) + 1 } }
        })
      })
      return result
    })

    on('session.compact', async ($, e, next) => {
      const compactExpected = await quietly(() => expectedMs($, 'compact'))
      const id = await begin($, { station: 'model', label: t.compacting, key: 'compact', ...(compactExpected !== undefined ? { expectedMs: compactExpected } : {}) })
      watchProgress($)
      // After a compaction the context starts again: no call before it gets a figure, and the next step only sets the mark.
      costs.compacted()
      try {
        return await next(e)
      } finally {
        // A compaction of the main conversation is measured again at the next step; a precompute installs nothing,
        // and a subagent's is not the main window.
        if (e.agentId === undefined && e.trigger !== 'precompute') measuredFor = undefined
        await finish($, id, 'ok', (await contextOf($, compactionWindow)).patch)
      }
    })
  }

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => drawPane($, e, setup, above))
  // The log pane: every row alone, so its own scrolling, the wheel's and its scroll bar, is the list's.
  on('ui.render', { component: 'Pane', requestId: LOG_PANE }, ($, e) => drawPane($, e, setup, above, 'log'))
  // The card of a row pressed under the map, in a pane of its own that Escape closes; closed, the card is forgotten.
  on('ui.render', { component: 'Pane', requestId: DETAIL_PANE }, ($, e) => drawPane($, e, setup, above, 'detail'))
  on('ui.close', { id: DETAIL_PANE }, ($, e, next) => (forgetDetailPane($), next(e)))
  // The answer progress pane closed: the line above the prompt takes over at once.
  if (setup.answerPane) {
    on('ui.close', { id: ANSWER_PANE }, ($, e, next) => {
      live.isPaneClosed = true
      $.ui.invalidate('ui.render')
      return next(e)
    })
  }
  if (setup.answerPane) {
    on('ui.render', { component: 'Pane', requestId: ANSWER_PANE }, ($, e) => drawPane($, e, setup, above, 'answer'))
    // Every past estimate, in a pane of their own opened from the answer pane, as the Work Log is.
    on('ui.render', { component: 'Pane', requestId: PAST_PANE }, ($, e) => drawPane($, e, setup, above, 'past'))
    // With `answerBand`, a line above the prompt while an answer runs; none at rest, so the prompt stays as it was.
    if (setup.answerBand) {
      on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
        const drawn = await quietly(async () => drawAnswerBand($, e, setup, (await readBoard($)).entries, await $.clock.now()))
        return drawn ?? next(e)
      })
    }
    on('command.run', { command: 'lot-map-progress' }, async $ => {
      const opened = await $.ui.open({ ...answerPane, focus: true })
      return { text: opened.isPlaced ? t.answer.title : t.cannotOpen(String(opened.reason)) }
    })
    // How accurate the estimates are: the ranges' share held, the opinions' weights, and a replay on this machine's answers.
    on('command.run', { command: 'lot-map-stats' }, () => ({ text: statsOf(live.history, live.learned, t) }))
    // The history to another machine, by a file in this folder, only when asked.
    on('command.run', { command: 'lot-map-export' }, async $ => {
      await writeSync($, exportOf(live.history, await keptTimes($)))
      return { text: t.answer.exported(live.history.length, SYNC_FILE) }
    })
    on('command.run', { command: 'lot-map-import' }, async $ => {
      const read = importOf((await readSync($)) ?? '')
      if (read === undefined) return { text: t.answer.importNone(SYNC_FILE) }
      const before = live.history.length
      live.history = await saveHistory($, mergeHistory(live.history, read.answers), [], true)
      live.learned = learnAll(live.history)
      await quietly(() => mergeTimes($, read.durations, read.ends))
      $.ui.invalidate('ui.render')
      return { text: t.answer.imported(Math.max(0, live.history.length - before), live.history.length) }
    })
  }
  // With `todoFirst`, one line at the end of Claude's system prompt; off, no hook at all.
  if (setup.todoFirst) {
    on('prompt.compose', async ($, e, next) => {
      const composed = await next(e)
      return { ...composed, sections: [...composed.sections, TODO_FIRST] }
    })
  }
  on('command.run', { command: 'lot-map-log' }, async $ => {
    await openLog($, t.progress.logTitle)
    return { text: t.progress.logTitle }
  })

}
