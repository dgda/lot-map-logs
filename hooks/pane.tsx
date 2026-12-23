// The pane: the map, the line of now and the rows under it, drawn from the board for the surface that asked.
// Its buttons write the board and nothing else: a row opened to read, the editor's map folded or zoomed.
import type { EngineInterface, RenderElement, RenderInputOf, RenderSurface } from 'claude-code'

import type { Board, Entry, StationId } from '../types'
import { change, quietly, readBoard } from './board'
import { LIST_ROWS, MAP_ASPECT, STATIONS, describeNow, drawMap, foldRows, formatMs, formatTokens, nowParts } from './map'
import type { Row, Setup } from './map'
import { barOf, clockOf, outcomeOf, progressOf, progressText, runsOf, stampOf } from './progress'
import { detailOf } from './details'
import { footLead, progressFor, ribbonAlt, rowRibbon } from './silk'
import type { Progress } from './silk'
import { drawTerminalMap } from './terminal'
import { ANSWER_PANE, ANSWER_ROWS, answerBar, detailHead, drawAnswerHead, drawPastPane, runsChart } from './answer-view'
import { live } from './answer'
import { usdText } from './spend'
import type { TerminalMap } from './terminal'

/** A label longer than this may not fit a docked pane, so its row gets a control that opens it. */
const LONG_LABEL = 28
/** The least the time takes at the end of a row, so that short times line up: `107 ms`. A longer one widens its own row. */
const TIME_COLUMN = 6
/** The same with `contextCost`, which puts what a call added to the context after its time: `85 ms ~+42k`. */
const TIME_AND_COST_COLUMN = 12
/** Off the terminal the time takes a column of one width on every row, so the columns line up: `1 min 02 s +12.0 s`. */
const TIME_WIDTH = 18
const TIME_AND_COST_WIDTH = 24
/** A row under the pointer, lit faintly on any theme. */
const HOVER_LIGHT = '#80808024'
/** An empty ribbon, where a row has none, so every row's time starts at the same place. */
const NO_RIBBON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 8" width="56" height="8"></svg>'
/** The foot's bar: glyphs for done and to go, how many each run holds (more than any pane is wide), and the sweep's steps. */
const FULL = '█'
const EMPTY = '░'
const BAR_GLYPHS = 240
const SWEEP_STEPS = 9
/**
 * The docked pane's own scrolling of its list, for the `ui.scroll` hook: whether the pane drawn last lists every row
 * under a map and a foot that stay, and the furthest the list may be scrolled from its newest row.
 */
export const listWindow = { last: 0 }

/** How many rows a press of the list's page buttons moves it. */
const PAGE = 10

/** Where the list lands after a scroll of `by` rows from `offset`, kept between its newest row and `last`. */
export const scrolledTo = (offset: number, by: number, last: number): number => Math.max(0, Math.min(last, offset + by))

/** The second pane: every row of the session, alone, so the pane's own scrolling is the list's. */
export const LOG_PANE = 'lot-map-log'

/**
 * The third pane: the card of a pressed row, under the map or in the log pane, opened as a pane of its own so Escape
 * closes it, the desktop app's own close for a pane opened with `closeOnEscape`. A card inside a pane hears no Escape.
 */
export const DETAIL_PANE = 'lot-map-detail'

/** Which pane is drawn: the map with its short list and its foot, the whole log, a pressed row's card, or the answer's progress. */
export type PaneMode = 'map' | 'log' | 'detail' | 'answer' | 'past'

/** The row whose card the card's pane shows. Lost at a reload, as the details themselves are. */
export const detailCard = { shown: undefined as string | undefined }

/** Opens the log pane, or brings it forward. */
/** Opens the answer progress pane again, or brings it forward: for one closed by mistake. */
export async function openAnswer($: EngineInterface, setup: Setup): Promise<void> {
  await $.ui.open({ id: ANSWER_PANE, title: setup.t.answer.title, focus: true, ...(setup.paneBackground === 'theme' ? {} : { backgroundColor: setup.paneBackground }) })
}

export async function openLog($: EngineInterface, title: string): Promise<void> {
  await $.ui.open({ id: LOG_PANE, title, focus: true })
}

/** Forgets the card, so its pane, still drawn, shows none. */
function closeDetail($: EngineInterface): void {
  detailCard.shown = undefined
  $.ui.invalidate('ui.render')
}

/** The card pane's title: the row's station and words, cut short enough for a tab. */
export function detailTitle(station: string, label: string): string {
  const title = `${station}: ${label}`
  return title.length <= DETAIL_TITLE ? title : `${title.slice(0, DETAIL_TITLE - 1)}…`
}

const DETAIL_TITLE = 48

/**
 * Opens the card of the row `id` in its own pane, asking for the keys so Escape closes it at once. The app gives them
 * only when nothing else holds them; otherwise a click in the card gives them, and Escape closes it from then on.
 */
export async function openDetailPane($: EngineInterface, id: string, title: string): Promise<void> {
  detailCard.shown = id
  $.ui.invalidate('ui.render')
  await $.ui.open({ id: DETAIL_PANE, title, focus: true, closeOnEscape: true })
}

/** Closes the card's pane from its own Close, as Escape does. */
export async function closeDetailPane($: EngineInterface): Promise<void> {
  closeDetail($)
  await $.ui.close({ id: DETAIL_PANE })
}

/** The card's pane closed by the person, Escape or its own close: the card is forgotten with it. */
export function forgetDetailPane($: EngineInterface): void {
  if (detailCard.shown !== undefined) closeDetail($)
}

/**
 * The widths, in CSS pixels, the editor may draw the map at. Its pane is a third of the panel tall and cannot be made
 * taller, so the person zooms the map out until it fits, rows and all. Past the last, the map is as wide as the pane.
 */
export const ZOOMS = [160, 200, 240, 280, 340, 400]

/** What the person set in the editor's pane: the map folded away, or zoomed. Kept between sessions: never what it shows. */
export async function setView($: EngineInterface, view: Pick<Board, 'minimized' | 'zoom'>): Promise<void> {
  await change($, b => ({ ...b, ...view }))
  if ('minimized' in view) await $.store.set('paneMin', view.minimized === true)
  if ('zoom' in view) await $.store.set('mapZoom', view.zoom ?? null)
}

/** One step of zoom out (-1) or in (+1) from a width; undefined is the pane's whole width. */
function zoomStep(zoom: number | undefined, by: -1 | 1): number | undefined {
  const at = zoom === undefined ? ZOOMS.length : ZOOMS.indexOf(zoom)
  return ZOOMS[Math.min(ZOOMS.length, Math.max(0, (at < 0 ? ZOOMS.length : at) + by))]
}

/** The pane's render input on any surface: `e.surface` narrows it. */
type PaneInput = { [P in RenderSurface]: RenderInputOf<'Pane', P> }[RenderSurface]



/** The pane as it stands now. `above` is the terminal's map, for a person who asked for one. */
export async function drawPane($: EngineInterface, e: PaneInput, setup: Setup, above: TerminalMap, mode: PaneMode = 'map'): Promise<RenderElement> {
  const { t } = setup
  // The feed's second column fits the longest station name of the language.
  const column = Math.max(8, ...Object.values(t.stations).map(name => name.length))
  const state = await readBoard($)
  const now = await $.clock.now()
  const { Box, Text, Button } = $.ui.resolve(e)
  const size = setup.textSize

  // How long each answer took, from the person's message to it: the one time a row of the moment has to show.
  const turnMs = new Map<string, number>()
  let askedAt: number | undefined
  for (const x of state.entries) {
    if (x.station === 'you' && x.from === 'inbound' && x.mark === undefined) askedAt = x.startedAt
    if (x.mark === 'done' && askedAt !== undefined) {
      turnMs.set(x.id, x.startedAt - askedAt)
      askedAt = undefined
    }
  }

  // Fill only in the desktop's docked pane: a terminal's map takes its height from the same rows, and the other
  // surfaces and seats are untried.
  const isDocked = e.surface === 'desktop' && e.props.placement !== 'inline' && e.props.placement !== 'widget'
  const bodyRows = isDocked ? (e.props.scroll?.bodyRows ?? 0) : 0
  // Any docked pane with rows to its name lists them all and scrolls them itself, a short one too: its list takes the
  // rows left under the map and the foot.
  const isFill = setup.logRows === 'fill' && isDocked && bodyRows > 0
  const kept = foldRows(state.entries, LIST_ROWS, setup.subagentNames)
  // Off the terminal, a row with a key ends in a slim ribbon of how it went, and its date and time show on hover.
  let ribbonOf: (p: Progress | undefined) => RenderElement[] = () => []
  if (e.surface !== 'terminal') {
    const { Svg } = $.ui.resolve(e)
    ribbonOf = p => [
      <Box flexShrink={0} alignSelf="center">
        {p === undefined ? <Svg source={NO_RIBBON} alt="" width={56} height={8} /> : <Svg source={rowRibbon(p, setup)} alt={ribbonAlt(p, t)} width={56} height={8} />}
      </Box>,
    ]
  }
  const hasHover = e.surface === 'desktop'
  const drawRow = ({ entry, times, tookMs, tokens, isShared }: Row): RenderElement => {
    const isSwitch = entry.mark === 'switch'
    const mark = isSwitch ? '◆' : entry.status === 'run' ? '●' : entry.status === 'ok' ? '·' : '✕'
    const whole = turnMs.get(entry.id)
    // A row of one moment (a message, what a hook added) took no time: its place in the column holds a dash.
    // A running shell command says how far along it is: `▰▰▰▱▱ 2:14/6:30` against its last runs, or, before its
    // first, "running" and how long it has run.
    const run = progressOf(entry, now)
    const runningText = run === undefined ? t.running : run.fraction === undefined ? `${t.running} ${clockOf(run.elapsedMs)}` : (progressText(entry, now) ?? t.running)
    const took = entry.endedAt === undefined ? runningText : whole !== undefined && whole > 0 ? formatMs(whole, t) : tookMs > 0 ? formatMs(tookMs, t) : '—'
    const isMoment = took === '—'
    // A folded row's ribbon is its newest call's: the time of that one alone, not the row's sum.
    const ownMs = whole !== undefined && whole > 0 ? whole : entry.endedAt !== undefined ? Math.max(0, entry.endedAt - entry.startedAt) : 0
    const progress = progressFor(entry, ownMs, now)
    const outcome = outcomeOf(entry, ownMs)
    // A finished run that took longer than usual says by how much, in green: `7.2 s +2.1 s`; one still running past it
    // is amber; a failed shell command says its exit code, in red.
    const over =
      outcome?.state === 'long' && outcome.expectedMs !== undefined
        ? ` +${formatMs(outcome.tookMs - outcome.expectedMs, t)}`
        : entry.status === 'err' && entry.exitCode !== undefined
          ? ` ✕ ${entry.exitCode}`
          : ''
    const isRunLong = run?.isLong === true
    // With `contextCost`, what the call added to the context stands after its time, in the time's own colour: whatever
    // reads on this theme for the time reads for the figure. A call whose step was not read yet has none.
    const cost = setup.contextCost && tokens !== undefined ? ` ${isShared ? '~' : ''}+${formatTokens(tokens)}` : ''
    // Theme keys, so the rows read on a light theme as well as on a dark one. A running row is not in Claude's own
    // colour: on a light theme that one stands next to the colour of a failure, and a running call read as a failed one.
    const color = entry.status === 'run' ? (isRunLong ? 'warning' : 'ide') : isSwitch ? 'claude' : entry.status === 'ok' ? undefined : 'error'
    const line = `${mark} ${t.stations[entry.station].padEnd(column)} ${entry.label}${times > 1 ? `  +${times - 1}` : ''}`
    const isDim = entry.status === 'ok' && !isSwitch
    // One row of the pane a row of the feed: the words are cut at the edge, the time keeps a column of its own at the
    // right, so a long label neither wraps nor pushes the time about. A long one can be opened, one at a time.
    const isLong = entry.label.length > LONG_LABEL
    const isOpen = isLong && state.open === entry.id
    // On hover the row lights. Pressed, with `rowDetails`, it opens the card's pane: what its call carried, and when it ran.
    const words = (
      <Text mono size={size} color={color} dimColor={isDim} wrap={isOpen ? 'wrap' : 'truncate-end'}>
        {line}
      </Text>
    )
    const canOpen = setup.rowDetails && e.surface !== 'terminal'
    return (
      <Box flexDirection="row" gap={1} alignItems="flex-start" {...(hasHover ? { key: `row-${entry.id}`, hover: { backgroundColor: HOVER_LIGHT } } : {})}>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          {canOpen ? (
            <Button
              key={`detail-${entry.id}`}
              plain
              onPress={() => void quietly(() => openDetailPane($, entry.id, detailTitle(t.stations[entry.station], entry.label)))}
            >
              {words}
            </Button>
          ) : (
            words
          )}
        </Box>
        {isLong
          ? [
              <Button
                key={`open-${entry.id}`}
                plain
                dimColor
                label={isOpen ? '▾' : '▸'}
                onPress={() => void quietly(() => change($, b => ({ ...b, open: isOpen ? undefined : entry.id })))}
              />,
            ]
          : []}
        {ribbonOf(progress)}
        <Box
          flexShrink={0}
          flexDirection="row"
          alignItems="flex-start"
          justifyContent="flex-end"
          {...(e.surface === 'terminal' ? { minWidth: setup.contextCost ? TIME_AND_COST_COLUMN : TIME_COLUMN } : { width: setup.contextCost ? TIME_AND_COST_WIDTH : TIME_WIDTH })}
        >
          <Text mono tabular size={size} color={isMoment ? undefined : color} dimColor={isDim || isMoment} wrap="truncate-end">
            {`${took}${cost}`}
          </Text>
          {over === ''
            ? []
            : [
                <Text mono tabular size={size} color={outcome?.state === 'long' ? 'success' : 'error'} wrap="truncate-end">
                  {over}
                </Text>,
              ]}
        </Box>
      </Box>
    )
  }
  // The card's own pane: the pressed row's card, drawn whole, the pane scrolling it.
  if (mode === 'detail') {
    const shown = detailCard.shown === undefined ? undefined : state.entries.find(x => x.id === detailCard.shown)
    return shown !== undefined ? await drawDetail($, e, shown, setup, now, () => void quietly(() => closeDetailPane($))) : <Text dimColor>{t.progress.noDetail}</Text>
  }
  // The log pane: every row of the session, newest first, each on its own, as tall as they make it, so the pane
  // scrolls them as it scrolls anything.
  if (mode === 'log') {
    const all = foldRows(state.entries, state.entries.length, setup.subagentNames, false)
    return <Box flexDirection="column">{all.length > 0 ? all.map(drawRow) : [<Text dimColor>{t.nothingYet}</Text>]}</Box>
  }
  // The past estimates, all of them, in a pane that scrolls them.
  if (mode === 'past') return drawPastPane($, e, setup)
  // The answer progress pane: how long the answer running now will take, over the newest rows.
  if (mode === 'answer') {
    const head = await drawAnswerHead($, e, setup, state.entries, now, column)
    const newest = kept.slice(0, ANSWER_ROWS).map(drawRow)
    return (
      <Box flexDirection="column">
        {head}
        <Box key="answer-rows" flexDirection="column" marginTop={1}>
          {newest.length > 0 ? newest : [<Text dimColor>{t.nothingYet}</Text>]}
        </Box>
        {e.surface !== 'terminal'
          ? [
              <Box key="answer-controls" flexDirection="row" justifyContent="flex-end">
                <Button key="open-log" plain label={t.progress.logTitle} onPress={() => void quietly(() => openLog($, t.progress.logTitle))} />
              </Box>,
            ]
          : []}
      </Box>
    )
  }
  const rows = kept.map(drawRow)
  // The docked pane that fills lists every row, each on its own, under its map and over its foot, exactly as tall as
  // the pane: the pane never scrolls, and the list pages with its buttons. The log pane is the one that scrolls.
  const every = isFill ? foldRows(state.entries, state.entries.length, setup.subagentNames, false) : []
  // How far the list pages: until its oldest rows stand near its top. How many rows the box shows is not known, so
  // the bound is generous; past what shows, the box holds less, never too little.
  listWindow.last = isFill ? Math.max(0, every.length - 5) : 0
  const offset = isFill ? Math.min(state.logOffset ?? 0, listWindow.last) : 0
  const feed = rows.length > 0 ? rows : [<Text dimColor>{t.nothingYet}</Text>]
  // What runs now at the left, cut if it must be. Where there is no drawing to say them, the context and the model
  // stand at the right, whole; beside the drawing they would be said a second time.
  const now2 = nowParts(state, t)
  const what = now2.what
  const meter = e.surface === 'terminal' ? now2.meter : ''
  // At the foot of the pane, under everything, a wide bar for the shell command running now (the newest, when
  // several are): filled against how long it took the last times, or, before its first run, a block that sweeps the
  // track. Its line above names the command and says where it is. Gone when no shell command runs.
  const running = state.entries.filter(x => x.station === 'shell').map(x => ({ entry: x, p: progressOf(x, now) })).filter(x => x.p !== undefined)
  const lead = running[running.length - 1]
  const footer: RenderElement[] = []
  // Off the terminal the foot is drawn as the answer progress's head is: for the call running now, and for a few
  // seconds after a shell command ends how it went (a failure stays until the next shell command starts), the time
  // left or how it ended in large type, its time at the right, the answer's bar against its usual time, and under it
  // the call and its usual time.
  const silkLead = e.surface === 'terminal' ? undefined : footLead(state.entries, now, x => turnMs.get(x.id) ?? (x.endedAt === undefined ? 0 : x.endedAt - x.startedAt))
  if (silkLead !== undefined && e.surface !== 'terminal') {
    footer.push(drawFoot($, e, setup, silkLead.entry, silkLead.more, now))
  } else if (e.surface === 'terminal' && lead !== undefined && lead.p !== undefined) {
    const { entry, p } = lead
    const known = p.fraction !== undefined && p.expectedMs !== undefined
    const percent = known ? Math.round((p.fraction ?? 0) * 100) : 0
    const figure = known ? `${clockOf(p.elapsedMs)} / ${clockOf(p.expectedMs ?? 0)} · ${p.isLong ? '100%+' : `${percent}%`}` : `${t.running} ${clockOf(p.elapsedMs)}`
    const more = running.length > 1 ? t.andMore(running.length - 1) : ''
    const fill = p.isLong ? 'warning' : 'ide'
    // A run of glyphs longer than any pane, cut at its box: the boxes set the widths, so the bar spans the pane exactly.
    const glyphs = (char: string, color: string | undefined, isDim: boolean, key: string, width?: string): RenderElement => (
      <Box key={key} {...(width !== undefined ? { width, flexShrink: 0 } : { flexGrow: 1, flexShrink: 1 })} minWidth={0}>
        <Text mono size="heading" color={color} dimColor={isDim} wrap="clip">
          {char.repeat(BAR_GLYPHS)}
        </Text>
      </Box>
    )
    // Before a command's first run there is no end to fill toward: a fifth of the track sweeps across it, a step a second.
    const sweep = (Math.floor(p.elapsedMs / 1000) % SWEEP_STEPS) * (80 / (SWEEP_STEPS - 1))
    const bar = known
      ? [glyphs(FULL, fill, false, 'bar-done', `${Math.min(100, percent)}%`), glyphs(EMPTY, undefined, true, 'bar-left')]
      : [glyphs(EMPTY, undefined, true, 'bar-before', `${Math.round(sweep)}%`), glyphs(FULL, fill, false, 'bar-sweep', '20%'), glyphs(EMPTY, undefined, true, 'bar-after')]
    footer.push(
      <Box key="progress-foot" flexDirection="column" flexShrink={0} marginTop={1}>
        <Box flexDirection="row" gap={1} alignItems="flex-start">
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            <Text mono size={size} color="text" wrap="truncate-end">
              {`${t.stations.shell}: ${entry.label}${more}`}
            </Text>
          </Box>
          <Box flexShrink={0}>
            <Text mono tabular size={size} color={fill}>
              {figure}
            </Text>
          </Box>
        </Box>
        <Box flexDirection="row" minWidth={0}>
          {bar}
        </Box>
      </Box>,
    )
  }
  const current = (
    <Box flexDirection="row" gap={1} alignItems="flex-start">
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        {/* The theme's own text colour: with none, a terminal draws its default, black on a light profile, over Claude Code's dark pane. */}
        <Text mono size={size} color="text" wrap="truncate-end">
          {what}
        </Text>
      </Box>
      {meter === ''
        ? []
        : [
            <Box flexShrink={0}>
              <Text mono tabular size={size} dimColor>
                {meter}
              </Text>
            </Box>,
          ]}
    </Box>
  )

  if (e.surface === 'terminal') {
    // With `contextCost`, each station's sum after its count, as the braille map writes it: `Files 9 +180k`.
    const sum = (id: StationId): string => (setup.contextCost && (state.spent?.[id] ?? 0) > 0 ? ` +${formatTokens(state.spent?.[id] ?? 0)}` : '')
    const tally = STATIONS.filter(s => (state.counts[s.id] ?? 0) > 0).map(s => `${t.stations[s.id]} ${state.counts[s.id]}${sum(s.id)}`).join(' · ')
    const map = await quietly(() => drawTerminalMap($, e, state, now, above))
    return (
      <Box flexDirection="column">
        {map !== undefined ? [map] : []}
        {current}
        <Text dimColor>{tally === '' ? t.noCounts : tally}</Text>
        {feed}
        {footer}
      </Box>
    )
  }

  const { Svg } = $.ui.resolve(e)
  // The editor's pane cannot be made taller: there the person zooms the map or folds it away. Elsewhere, as before.
  if (e.surface === 'vscode' && state.minimized === true) {
    return (
      <Box flexDirection="row" gap={1} alignItems="flex-start">
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          {current}
        </Box>
        <Button key="show" plain dimColor label={t.showMap} onPress={() => quietly(() => setView($, { minimized: false }))} />
      </Box>
    )
  }
  const isEditor = e.surface === 'vscode'
  const zoom = isEditor ? state.zoom : undefined
  // The Work log's own pane, opened from every layout but the terminal's, whatever the rows under the map.
  // Title-style labels with no arrow, in the text's own color: an arrow says a link leaves the app, and these open a pane beside the chat.
  const openLogButton = <Button key="open-log" plain label={t.progress.logTitle} onPress={() => void quietly(() => openLog($, t.progress.logTitle))} />
  // Beside it, the answer progress pane's own, to open it again once it was closed.
  const openAnswerButtons = setup.answerPane ? [<Button key="open-answer" plain label={t.answer.title} onPress={() => void quietly(() => openAnswer($, setup))} />] : []
  const map = <Svg source={drawMap(state, now, setup)} alt={`${t.title}. ${describeNow(state, t)}`} {...(zoom !== undefined ? { width: zoom, height: Math.round(zoom * MAP_ASPECT) } : {})} />
  if (!isEditor) {
    if (isFill) {
      // Every row, newest first, in a box the surface cuts at its bottom; the wheel moves the list, not the pane, so
      // the map stays at the top and the foot at the bottom. Scrolled down, the list's first line goes back to the newest.
      // Above the list, a line that pages it ten rows at a time, for a pointer with no wheel: newer, back to the
      // newest, older. Each part only while there is somewhere to go.
      const page = (by: number): void => void quietly(() => change($, b => ({ ...b, logOffset: scrolledTo(b.logOffset ?? 0, by, listWindow.last) })))
      const controls = [
        ...(offset > 0 ? [<Button key="page-newer" plain dimColor label={`▲ ${t.progress.pageNewer}`} onPress={() => page(-PAGE)} />] : []),
        ...(offset > 0 ? [<Button key="newest" plain dimColor label={t.progress.newer(offset)} onPress={() => void quietly(() => change($, b => ({ ...b, logOffset: 0 })))} />] : []),
        ...(offset < listWindow.last ? [<Button key="page-older" plain dimColor label={`▼ ${t.progress.pageOlder}`} onPress={() => page(PAGE)} />] : []),
        openLogButton,
        ...openAnswerButtons,
      ]
      const back =
        controls.length > 0
          ? [
              <Box key="list-controls" flexDirection="row" gap={2} justifyContent="flex-end" alignItems="flex-start" flexShrink={0}>
                {controls}
              </Box>,
            ]
          : []
      // Exactly as tall as the pane, so the pane itself never scrolls: the desktop app sends the wheel to a whole pane
      // or to nothing, never to a part of one, so the list pages with its buttons and the log pane scrolls it whole.
      return (
        <Box flexDirection="column" height={Math.floor(bodyRows)}>
          <Box flexDirection="column" flexShrink={0}>
            {map}
          </Box>
          <Box flexDirection="column" flexShrink={0}>
            {current}
          </Box>
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minHeight={0} overflow="hidden">
            {back}
            {every.length > 0 ? every.slice(offset).map(drawRow) : feed}
          </Box>
          {footer}
        </Box>
      )
    }
    return (
      <Box flexDirection="column">
        {map}
        {current}
        <Box key="list-controls" flexDirection="row" gap={2} justifyContent="flex-end">
          {openLogButton}
          {openAnswerButtons}
        </Box>
        {feed}
        {footer}
      </Box>
    )
  }
  // The pane is short, so its buttons take no row of their own: they share the line of now, at its right.
  return (
    <Box flexDirection="column">
      <Box key="map" flexDirection="row" justifyContent="center">
        {map}
      </Box>
      <Box flexDirection="row" gap={2} alignItems="flex-start">
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          {current}
        </Box>
        <Button key="zoom-out" plain dimColor label={t.zoomOut} onPress={() => quietly(() => setView($, { zoom: zoomStep(zoom, -1) }))} />
        <Button key="zoom-in" plain dimColor label={t.zoomIn} onPress={() => quietly(() => setView($, { zoom: zoomStep(zoom, 1) }))} />
        <Button key="hide" plain dimColor label={t.hideMap} onPress={() => quietly(() => setView($, { minimized: true }))} />
        {openLogButton}
        {openAnswerButtons}
      </Box>
      {feed}
      {footer}
    </Box>
  )
}

/** What a run of a JSON line is, for its colour. */
type JsonTone = 'key' | 'string' | 'number' | 'literal' | 'null' | 'mark'

/** Each run's colour, as jq draws them: keys blue and bold, strings green, null and the marks between them quiet. */
const JSON_TONES: Record<JsonTone, { color?: string; dimColor?: boolean; weight?: 'semibold' }> = {
  key: { color: 'suggestion', weight: 'semibold' },
  string: { color: 'success' },
  number: { color: 'claude' },
  literal: { color: 'merged' },
  null: { dimColor: true },
  mark: { dimColor: true },
}

const JSON_TOKEN = /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false)\b|\b(null)\b|([{}[\],:])/g

/**
 * One line of laid-out JSON as runs to colour. It reads the line alone, so a line cut where the part was bounded, or
 * a string broken off, still draws: what it cannot read is left plain.
 */
export function jsonSpans(line: string): { text: string; tone?: JsonTone }[] {
  if (line === '') return [{ text: ' ' }]
  const spans: { text: string; tone?: JsonTone }[] = []
  let at = 0
  for (const match of line.matchAll(JSON_TOKEN)) {
    const index = match.index ?? 0
    if (index > at) spans.push({ text: line.slice(at, index) })
    const [whole, string, colon, number, literal, empty] = match
    if (string !== undefined && colon !== undefined) spans.push({ text: string, tone: 'key' }, { text: colon, tone: 'mark' })
    else if (string !== undefined) spans.push({ text: string, tone: 'string' })
    else if (number !== undefined) spans.push({ text: number, tone: 'number' })
    else if (literal !== undefined) spans.push({ text: literal, tone: 'literal' })
    else if (empty !== undefined) spans.push({ text: empty, tone: 'null' })
    else spans.push({ text: whole, tone: 'mark' })
    at = index + whole.length
  }
  if (at < line.length) spans.push({ text: line.slice(at) })
  return spans
}

/** The map pane's foot off the terminal: the call running now, or how the last shell command ended, as the answer's head. */
function drawFoot($: EngineInterface, e: PaneInput, setup: Setup, entry: Entry, more: number, now: number): RenderElement {
  const { t } = setup
  const { Box, Text } = $.ui.resolve(e)
  const { Svg } = e.surface === 'terminal' ? { Svg: undefined } : $.ui.resolve(e)
  const head = detailHead(entry, now, t, ((live.run ?? live.last)?.folder ?? '').slice(0, 40), ms => formatMs(ms, t))
  const what = `${t.stations[entry.station]}: ${entry.label}${more > 0 ? t.andMore(more) : ''}`
  const source = answerBar(head.bar, setup, 'foot')
  return (
    <Box key="progress-foot" flexDirection="column" flexShrink={0} marginTop={1}>
      <Box key="foot-status" flexDirection="row" gap={2} alignItems="flex-end">
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Text size="heading" weight="semibold" wrap="truncate-end" {...(head.isFailed ? { color: 'error' as const } : {})}>
            {head.status}
          </Text>
        </Box>
        <Text dimColor tabular wrap="truncate-end">
          {head.verdict}
        </Text>
      </Box>
      {Svg !== undefined && source !== '' ? [<Box key="foot-bar" flexDirection="column" marginTop={1}><Svg source={source} alt={`${what}. ${head.status}. ${head.verdict}. ${head.caption}`} /></Box>] : []}
      <Box key="foot-what" flexDirection="row" gap={2}>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Text size="footnote" dimColor wrap="truncate-end">
            {what}
          </Text>
        </Box>
        <Text size="footnote" dimColor wrap="truncate-end">
          {head.caption}
        </Text>
      </Box>
    </Box>
  )
}

/** A part's kind as its heading says it, and how many lines it has. */
function partMeta(kind: 'mono' | 'md' | 'json', text: string, t: Setup['t']): string {
  const lines = text.split('\n').length
  return `${kind === 'json' ? t.progress.detail.json : kind === 'md' ? t.progress.detail.markdown : t.progress.detail.text} · ${t.progress.detail.lines(lines)}`
}

/** A shell call's command line, from its laid-out input, cut to a line: what the card's facts name it by. */
export function commandOf(input: string | undefined, isJson: boolean | undefined): string | undefined {
  if (input === undefined || isJson !== true) return undefined
  try {
    const parsed: unknown = JSON.parse(input)
    const command = parsed !== null && typeof parsed === 'object' ? (parsed as { command?: unknown }).command : undefined
    if (typeof command !== 'string' || command.trim() === '') return undefined
    const line = command.trim().split('\n')[0] as string
    return line.length > 160 ? `${line.slice(0, 159)}…` : line
  } catch {
    return undefined
  }
}

/**
 * A pressed row's card, drawn whole and scrolled by its pane, as the answer's progress is drawn. On top what the row
 * is, how it went in words and its bar against its usual time; under it the facts, label and value, only those it
 * has; then the last runs of the same key against this one; then what its call carried, each part under a heading
 * that says what it is and how long. Commands, codes and the parts are in monospace; the rest in the system's type.
 */
async function drawDetail($: EngineInterface, e: PaneInput, entry: Entry, setup: Setup, now: number, onClose: () => void): Promise<RenderElement> {
  const { t } = setup
  const d = t.progress.detail
  const { Box, Text, Button, Markdown } = $.ui.resolve(e)
  const { Svg } = e.surface === 'terminal' ? { Svg: undefined } : $.ui.resolve(e)
  const detail = detailOf(entry.id)
  const isMessage = entry.station === 'you'
  const isWords = isMessage || entry.station === 'model'
  const took = (ms: number): string => formatMs(ms, t)
  const folder = ((live.run ?? live.last)?.folder ?? '').slice(0, 40)
  // What the row is: its station, the tool, and where it ran when not in the answer's own loop.
  const eyebrow = [
    t.stations[entry.station],
    ...(detail?.tool !== undefined && detail.tool !== t.stations[entry.station] ? [detail.tool] : []),
    ...(entry.task?.startsWith('terminal:') === true ? [d.terminal] : entry.task !== undefined ? [d.background] : []),
    ...(entry.agentId !== undefined ? [d.bySubagent] : []),
  ].join(' · ')
  const head = isMessage ? undefined : detailHead(entry, now, t, folder, took)
  // The facts, only those the row has.
  const start = stampOf(entry.startedAt)
  const facts: [string, string, boolean][] = [[d.started, `${start.day} · ${start.time}`, false]]
  if (entry.endedAt !== undefined) facts.push([d.ended, `${stampOf(entry.endedAt).time} · ${start.zone}`, false])
  else if (!isMessage) facts.push([d.runningFor, clockOf(Math.max(0, now - entry.startedAt)), false])
  if (entry.exitCode !== undefined) facts.push([d.exitCode, String(entry.exitCode), true])
  // What the call cost, as Claude Code estimates it, and said so; `≈` where other calls ran beside it, whose share the
  // total cannot tell apart.
  if (entry.usd !== undefined) facts.push([d.cost, `${entry.usdShared === true ? '≈ ' : ''}${usdText(entry.usd)} · ${entry.usdShared === true ? d.shared : d.estimated}`, false])
  if (entry.tokens !== undefined) facts.push([d.context, `${entry.shared === true ? '~' : ''}${d.tokens(formatTokens(entry.tokens))}`, false])
  const command = entry.station === 'shell' ? commandOf(detail?.input, detail?.isInputJson) : undefined
  if (command !== undefined) facts.push([d.command, command, true])
  // The last runs of the same key, this one last: shown once there are two before it to set it against.
  const runs = entry.key === undefined || isMessage ? [] : await quietly(() => runsOf($, entry.key as string)) ?? []
  const ms = Math.max(0, (entry.endedAt ?? now) - entry.startedAt)
  const before = entry.endedAt !== undefined && runs.length > 0 && Math.abs((runs[runs.length - 1] as number) - ms) < 1 ? runs.slice(0, -1) : runs
  const shownBefore = before.slice(-11)
  // What the call carried, each part with its kind.
  const parts: { name: string; text: string; kind: 'mono' | 'md' | 'json' }[] = []
  if (detail !== undefined) {
    if (detail.input !== undefined && detail.input !== '') parts.push({ name: isMessage ? t.progress.prompt : t.progress.input, text: detail.input, kind: isMessage ? 'md' : detail.isInputJson === true ? 'json' : 'mono' })
    if (detail.output !== undefined && detail.output !== '') parts.push({ name: isMessage ? t.progress.response : t.progress.output, text: detail.output, kind: isWords ? 'md' : detail.isOutputJson === true ? 'json' : 'mono' })
  }
  const lineOf = (text: string, kind: 'mono' | 'json', i: number): RenderElement =>
    kind === 'json' ? (
      <Text key={`l${i}`} mono size="caption" wrap="wrap">
        {jsonSpans(text).map(span => (span.tone === undefined ? span.text : <Text {...JSON_TONES[span.tone]}>{span.text}</Text>))}
      </Text>
    ) : (
      <Text key={`l${i}`} mono size="caption" wrap="wrap">
        {text === '' ? ' ' : text}
      </Text>
    )
  const sectionHead = (key: string, name: string, meta: string): RenderElement => (
    <Box key={key} flexDirection="row" gap={2} marginTop={1} flexShrink={0}>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text size="caption" weight="semibold" wrap="truncate-end">
          {name}
        </Text>
      </Box>
      <Text size="caption" dimColor tabular wrap="truncate-end">
        {meta}
      </Text>
    </Box>
  )
  const out: RenderElement[] = [
    <Box key="detail-top" flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text size="caption" dimColor wrap="truncate-end">
          {eyebrow}
        </Text>
      </Box>
      <Button key="detail-close" plain dimColor label={`✕ ${t.progress.close}`} onPress={onClose} />
    </Box>,
    <Box key="detail-title" flexShrink={0}>
      <Text weight="semibold" size={e.surface === 'terminal' ? undefined : 'heading'} wrap="wrap">
        {entry.label}
      </Text>
    </Box>,
  ]
  if (head !== undefined) {
    out.push(
      <Box key="detail-status" flexDirection="row" gap={2} alignItems="flex-end" marginTop={1} flexShrink={0}>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Text weight="semibold" wrap="truncate-end" {...(head.isFailed ? { color: 'error' as const } : {})}>
            {head.status}
          </Text>
        </Box>
        <Text dimColor tabular wrap="truncate-end">
          {head.verdict}
        </Text>
      </Box>,
    )
    const source = Svg !== undefined ? answerBar(head.bar, setup, `detail${entry.id.replace(/[^a-z0-9]/gi, '')}`) : ''
    if (Svg !== undefined && source !== '') out.push(<Box key="detail-bar" flexDirection="column" flexShrink={0}><Svg source={source} alt={`${head.status}. ${head.verdict}. ${head.caption}`} /></Box>)
    else if (head.bar.tone !== 'none' && head.bar.tone !== 'idle') out.push(<Text key="detail-bar" mono color={head.isFailed ? 'error' : 'ide'}>{barOf(head.bar.done, 30)}</Text>)
    if (head.caption !== '') {
      out.push(
        <Text key="detail-caption" size="footnote" dimColor wrap="wrap">
          {head.caption}
        </Text>,
      )
    }
  }
  // The facts: label and value, the labels in a column of their own, as an inspector lists them.
  out.push(
    <Box key="detail-facts" flexDirection="column" marginTop={1} flexShrink={0}>
      {facts.map(([label, value, isMono], i) => (
        <Box key={`f${i}`} flexDirection="row" gap={1}>
          <Box width={15} flexShrink={0} justifyContent="flex-end">
            <Text size="caption" dimColor wrap="truncate-end">
              {label}
            </Text>
          </Box>
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            <Text size="caption" mono={isMono} wrap="wrap">
              {value}
            </Text>
          </Box>
        </Box>
      ))}
    </Box>,
  )
  if (Svg !== undefined && shownBefore.length >= 2 && head !== undefined) {
    const all = [...shownBefore, ms]
    const lo = Math.min(entry.expectedMs ?? Number.POSITIVE_INFINITY, entry.usual?.lo ?? Number.POSITIVE_INFINITY)
    const hi = Math.max(entry.expectedMs ?? 0, entry.usual?.hi ?? 0)
    const range = d.range(took(Math.min(...shownBefore)), took(Math.max(...shownBefore)))
    const thisLabel = entry.status === 'run' ? d.thisRunSoFar : d.thisRun
    const tone = entry.status === 'run' ? 'run' : head.bar.tone === 'err' ? 'err' : head.bar.tone === 'wait' ? 'wait' : 'done'
    out.push(sectionHead('detail-runs-head', d.recentRuns, range))
    out.push(
      <Box key="detail-runs" flexDirection="column" flexShrink={0}>
        <Svg source={runsChart(shownBefore, ms, Number.isFinite(lo) ? lo : 0, hi, tone, { before: d.runsBefore(shownBefore.length), thisRun: thisLabel }, setup)} alt={`${d.recentRuns}: ${all.map(took).join(', ')}. ${thisLabel} ${took(ms)}. ${range}`} />
      </Box>,
    )
  }
  if (detail === undefined) {
    out.push(
      <Box key="detail-none" marginTop={1} flexShrink={0}>
        <Text size="caption" dimColor wrap="wrap">
          {t.progress.noDetail}
        </Text>
      </Box>,
    )
  }
  // Each part: its heading, then its lines, a tool's in a well of their own, what the model wrote as a reply is drawn.
  parts.forEach((part, p) => {
    out.push(sectionHead(`detail-part-${p}`, part.name, partMeta(part.kind, part.text, t)))
    if (part.kind === 'md') {
      // A markdown block in a box that does not shrink: in the floating card's clipped column it was squeezed to
      // nothing, while a line of text keeps its height.
      out.push(
        <Box key={`detail-body-${p}`} flexShrink={0} flexDirection="column">
          <Markdown text={part.text} />
        </Box>,
      )
      return
    }
    const kind = part.kind
    out.push(
      <Box key={`detail-body-${p}`} flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1} flexShrink={0}>
        {part.text.split('\n').slice(0, 2000).map((line, i) => lineOf(line, kind, i))}
      </Box>,
    )
  })
  return (
    <Box key="detail-card" flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1} paddingY={1}>
      {out}
    </Box>
  )
}
