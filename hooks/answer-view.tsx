// The answer progress pane's head: how long the answer running now will take, as a bar and in words, what the
// estimate rests on and how right past ones were, and a bar for each long call running. The rows under it are the
// map pane's own, drawn by `pane.tsx`.
import type { EngineInterface, RenderElement, RenderInputOf, RenderSurface } from 'claude-code'

import type { Entry } from '../types'
import { estimateOf, live, noteFirstEstimate } from './answer'
import type { AnswerRecord, Ended, Estimate, Kind, Learned, Run, Running } from './answer'
import type { Setup } from './map'
import { barOf, clockOf, progressText } from './progress'
import { inkOf, progressFor, ribbonAlt, rowRibbon, rulesOf } from './silk'
import { limitsNow, usdNow, usdText } from './spend'
import type { Strings } from './text'

export const ANSWER_PANE = 'lot-map-progress'
/** Rows of the log under the head. */
export const ANSWER_ROWS = 12
/** Long calls shown with a bar of their own. */
const RUNNING_BARS = 4

type PaneInput = { [P in RenderSurface]: RenderInputOf<'Pane', P> }[RenderSurface]

/** A span of time as an estimate says it: `40 s`, `3 min`, `1 h 05 min`. Rounded, since it is an estimate. */
export function spanOf(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s < 10 ? Math.max(1, s) : Math.round(s / 5) * 5} s`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`
}

/**
 * The calls running now that the answer waits on, for the least it still needs: any with a usual time, model steps
 * among them. Not messages, and not background tasks: the answer goes on without them, and a dev server's two hours
 * would hold it up for as long.
 */
export function runningOf(entries: readonly Entry[], now: number): Running[] {
  return entries
    .filter(x => x.status === 'run' && x.key !== undefined && x.station !== 'you' && x.task === undefined)
    .map(x => ({ ...(x.expectedMs !== undefined ? { expectedMs: x.expectedMs } : {}), elapsedMs: Math.max(0, now - x.startedAt) }))
}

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
  bar: { done: number; from: number; to: number; tone: 'run' | 'long' | 'wait' | 'done' | 'none' | 'idle'; estimatedAt?: number }
}

function accuracyOf(learned: Learned, t: Strings): string {
  return learned.accuracy.n > 0 ? t.answer.accuracy(Math.round((learned.accuracy.hits / learned.accuracy.n) * 100), learned.accuracy.n) : t.answer.learningFrom(learned.total)
}

/** What the session's estimated cost and its rate-limit windows stand at, and the answers before, for the head. */
export type Money = {
  usd?: number
  isUnknownPrice?: boolean
  limits?: readonly { kind: string; percentUsed: number }[]
  /** The last answer kept, and today's answers on this machine's clock: how many, and what they cost. */
  recent?: { last?: AnswerRecord; today: number; todayUsd: number }
  /** Background tasks still running: said where the time would be, once the answer is done. */
  background?: number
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

/** The head's words and bar, for the answer running now, the one that just ended, or none. */
export function answerLines(run: Run | undefined, ended: Ended | undefined, est: Estimate | undefined, learned: Learned, t: Strings, money: Money = {}): AnswerLines {
  const accuracy = accuracyOf(learned, t)
  const fullest = [...(money.limits ?? [])].sort((a, b) => b.percentUsed - a.percentUsed)[0]
  const limit = fullest !== undefined ? t.answer.limit(fullest.kind.replace(/_/g, ' '), Math.round(fullest.percentUsed)) : ''
  const isLimitHigh = fullest !== undefined && fullest.percentUsed >= LIMIT_SHOWN
  const mark = money.isUnknownPrice === true ? '≈' : ''
  // Always at the end of the cost line: the whole session so far and, at rest, today's answers.
  const session = money.usd !== undefined ? [t.answer.session(`${mark}${usdText(money.usd)}`)] : []
  const today = money.recent !== undefined && money.recent.today > 0 ? [t.answer.today(money.recent.today, usdText(money.recent.todayUsd))] : []
  // The answer is over, its background work is not: said, so a bar still moving below is not taken for the answer.
  const busy = (money.background ?? 0) > 0 ? t.answer.background(money.background ?? 0) : ''
  const withEst = (parts: string[]): string => (parts.length > 0 ? `${parts.join(' · ')} ${t.answer.est}` : '')
  if (run === undefined || est === undefined) {
    if (ended === undefined) {
      const last = money.recent?.last
      const basis = last !== undefined ? t.answer.last([last.pipeline !== undefined ? pipelineText(last.pipeline) : kindsText(last.kinds, t), clockOf(last.ms), ...(last.usd !== undefined ? [usdText(last.usd)] : [])].join(' · ')) : ''
      return { status: t.answer.idle, elapsed: busy, basis, accuracy, cost: withEst([...session, ...today]), limit, isLimitHigh, bar: { done: 0, from: 0, to: 0, tone: 'idle' } }
    }
    const was = ended.est !== undefined ? `${t.answer.estimateWas(spanOf(ended.est[0]), spanOf(ended.est[1]))} ${ended.isHit === true ? '✓' : '✗'}` : t.answer.noEstimate
    const cost = withEst([...(ended.usd !== undefined ? [`${mark}${usdText(ended.usd)}`] : []), ...session, ...today])
    // One that took longer than its first estimate shows where that estimate ended, and the time past it.
    const estimatedAt = ended.est !== undefined && ended.activeMs > ended.est[1] ? ended.est[1] / ended.activeMs : undefined
    return { status: t.answer.doneIn(clockOf(ended.tookMs)), elapsed: busy, basis: was, accuracy, cost, limit, isLimitHigh, bar: { done: 1, from: 1, to: 1, tone: 'done', ...(estimatedAt !== undefined ? { estimatedAt } : {}) } }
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
  const left = spanOf(lo) === spanOf(hi) || lo < 5_000 ? t.answer.leftOne(spanOf(hi)) : t.answer.left(spanOf(lo), spanOf(hi))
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
  // The bar is time: what has run fills it, and the band after it is when the answer should end, low to high. A
  // narrow band is a sure estimate. Past the high end of the first estimate a line marks where it ended and the fill
  // past it turns amber; past the usual time with nothing left to go on, the band is gone.
  const estimateEnd = run.est?.[1]
  const isOver = estimateEnd !== undefined && est.activeMs > estimateEnd
  const whole = est.state === 'long' ? est.activeMs : est.activeMs + hi
  const estimatedAt = isOver && whole > 0 ? { estimatedAt: estimateEnd / whole } : {}
  const bar =
    est.state === 'long'
      ? { done: 1, from: 1, to: 1, tone: 'long' as const, ...estimatedAt }
      : whole > 0 && (est.state === 'estimate' || est.state === 'atLeast' || est.state === 'waiting') && hi > 0
        ? { done: est.activeMs / whole, from: (est.activeMs + lo) / whole, to: 1, tone: est.state === 'waiting' ? ('wait' as const) : ('run' as const), ...estimatedAt }
        : { done: 0, from: 0, to: 0, tone: est.state === 'waiting' ? ('wait' as const) : ('none' as const) }
  const elapsed = t.answer.elapsed(clockOf(est.elapsedMs))
  return { status, elapsed: isOver ? `${elapsed} · ${t.answer.over(spanOf(est.activeMs - estimateEnd))}` : elapsed, basis, accuracy, cost, limit, isLimitHigh, bar }
}

const AW = 400
const AH = 12
const AY = 2
const AT = 8

/** The head's bar as SVG markup. With nothing to go on yet, a segment glides along the track. */
export function answerBar(bar: AnswerLines['bar'], setup: Pick<Setup, 'theme' | 'colors' | 'motion'>): string {
  const k = inkOf(setup)
  const r = AT / 2
  const n1 = (v: number): string => (Math.round(v * 10) / 10).toString()
  const rect = (x: number, w: number, fill: string, opacity = 1): string =>
    w <= 0 ? '' : `<rect x="${n1(x)}" y="${AY}" width="${n1(Math.max(w, AT))}" height="${AT}" rx="${r}" fill="${fill}"${opacity < 1 ? ` opacity="${opacity}"` : ''}/>`
  let body = `<rect x="0" y="${AY}" width="${AW}" height="${AT}" rx="${r}" fill="${k.track}"/>`
  if (bar.tone === 'idle') {
    // Nothing running: an empty track, outlined and dashed, that stands still. Unlike the glide of an answer whose
    // message is still being read, it says there is nothing to wait for.
    body = `<rect x=".5" y="${AY + 0.5}" width="${AW - 1}" height="${AT - 1}" rx="${r}" fill="none" stroke="${k.sub}" stroke-width="1" stroke-dasharray="3 4" opacity=".55"/>`
  } else if (bar.tone === 'none') {
    const w = AW * 0.2
    const glide = setup.motion === 'reduced' ? '' : `<animate attributeName="x" values="0;${n1(AW - w)};0" dur="4s" repeatCount="indefinite" calcMode="spline" keySplines=".45 0 .55 1;.45 0 .55 1"/>`
    body += `<rect x="0" y="${AY}" width="${n1(w)}" height="${AT}" rx="${r}" fill="${k.sub}" opacity=".5">${glide}</rect>`
  } else {
    const fill = bar.tone === 'done' ? k.ok : bar.tone === 'long' ? k.late : bar.tone === 'wait' ? k.sub : k.gold
    body += rect(AW * bar.from, AW * (bar.to - bar.from), k.gold, 0.3)
    if (bar.estimatedAt === undefined) body += rect(0, AW * Math.min(1, bar.done), fill)
    else {
      // Past the first estimate: the fill up to where it ended in its own colour, the time past it in a second one,
      // amber while running and the deeper green once done, and a line where the estimate ended.
      const at = AW * Math.min(1, bar.estimatedAt)
      const end = AW * Math.min(1, bar.done)
      const before = bar.tone === 'done' ? k.ok : bar.tone === 'wait' ? k.sub : k.gold
      const past = bar.tone === 'done' ? k.deep : k.late
      body +=
        `<clipPath id="ab"><rect x="0" y="${AY}" width="${n1(Math.max(end, AT))}" height="${AT}" rx="${r}"/></clipPath>` +
        `<g clip-path="url(#ab)"><rect x="0" y="${AY}" width="${n1(at)}" height="${AT}" fill="${before}"/><rect x="${n1(at)}" y="${AY}" width="${n1(Math.max(0, end - at))}" height="${AT}" fill="${past}"/></g>` +
        `<rect x="${n1(Math.max(0, at - 0.75))}" y="0" width="1.5" height="${AH}" fill="${k.text}"/>`
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${AW} ${AH}" width="${AW}" height="${AH}" preserveAspectRatio="none">${rulesOf(setup)}${body}</svg>`
}

/** The pane's head, above the rows. */
export async function drawAnswerHead($: EngineInterface, e: PaneInput, setup: Setup, entries: readonly Entry[], now: number, column: number): Promise<RenderElement[]> {
  const { t } = setup
  const { Box, Text } = $.ui.resolve(e)
  const run = live.run
  const est = run === undefined ? undefined : estimateOf(run, now, live.learned, runningOf(entries, now))
  if (run !== undefined && est !== undefined) noteFirstEstimate(run, est)
  const usd = await usdNow($)
  const lines = answerLines(run, live.ended, est, live.learned, t, { ...(usd !== undefined ? { usd: usd.usd, isUnknownPrice: usd.isUnknownPrice } : {}), limits: await limitsNow($), recent: recentOf(live.history, now), background: entries.filter(x => x.status === 'run' && x.task !== undefined).length })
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
    const { Svg } = $.ui.resolve(e)
    head.push(
      <Box key="answer-bar" flexDirection="column" marginTop={1}>
        <Svg source={answerBar(lines.bar, setup)} alt={`${lines.status}. ${lines.basis}`} />
      </Box>,
    )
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
  // A bar for each call running: model steps, subagents side by side, a command, a skill, against their usual times.
  const long = entries.filter(x => x.status === 'run' && x.key !== undefined && x.station !== 'you').slice(-RUNNING_BARS)
  if (long.length > 0) {
    const { Svg } = isTerminal ? { Svg: undefined } : $.ui.resolve(e)
    head.push(
      <Box key="answer-running" flexDirection="column" marginTop={1}>
        {long.map(x => {
          const progress = progressFor(x, 0, now)
          const left = x.expectedMs !== undefined ? x.expectedMs - (now - x.startedAt) : undefined
          const time = left !== undefined && left > 0 ? `~${spanOf(left)}` : (progressText(x, now) ?? clockOf(now - x.startedAt))
          return (
            <Box key={`answer-run-${x.id}`} flexDirection="row" gap={1} alignItems="center">
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text mono size={setup.textSize} dimColor wrap="truncate-end">
                  {`${t.stations[x.station].padEnd(column)} ${x.label}${x.task !== undefined ? ` · ${t.answer.inBackground}` : ''}`}
                </Text>
              </Box>
              {Svg !== undefined && progress !== undefined ? [<Svg source={rowRibbon(progress, setup)} alt={ribbonAlt(progress, t)} width={56} height={8} />] : []}
              <Text mono tabular size={setup.textSize} dimColor wrap="truncate-end">
                {time}
              </Text>
            </Box>
          )
        })}
      </Box>,
    )
  }
  return head
}
