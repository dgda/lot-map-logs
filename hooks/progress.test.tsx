import { expect, test } from 'claude-code/testing'

import type { On } from 'claude-code'

import { prettyJson } from './details'
import { detailCard, escapeDetail, jsonSpans, openDetail, scrolledTo } from './pane'
import { barOf, clockOf, exitCodeOf, outcomeOf, progressText, shellKey, stampOf, toolKey } from './progress'
import { figureOf, footSilk } from './silk'
import { stringsFor } from './text'

const PANE = {
  plugin: 'lot-map-logs',
  component: 'Pane',
  requestId: 'lot-map',
  props: { title: 'Map', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

test('a command is kept under its program and the words that pick what runs, never its text', () => {
  expect(shellKey('cd /x && ~/.nvm/versions/node/v22/bin/npm run build > log 2>&1')).toBe('npm run build')
  expect(shellKey('NODE_ENV=production CI=true docker compose config')).toBe('docker compose config')
  expect(shellKey('timeout 30 docker buildx imagetools inspect x')).toBe('docker buildx imagetools')
  expect(shellKey('git status --short')).toBe('git status')
  expect(shellKey('grep -n "with the" README.md')).toBe('grep')
  expect(shellKey('/usr/bin/python3 /tmp/a/progress.py capture log')).toBe('progress.py')
  expect(shellKey('cd /x')).toBeUndefined()
})

test('a bar and a clock read as a person reads them', () => {
  expect(barOf(0)).toBe('▱▱▱▱▱')
  expect(barOf(0.5)).toBe('▰▰▰▱▱')
  expect(barOf(0.97)).toBe('▰▰▰▰▰')
  expect(clockOf(7_400)).toBe('0:07')
  expect(clockOf(390_000)).toBe('6:30')
  expect(clockOf(3_723_000)).toBe('1:02:03')
  const entry = { id: 'a', station: 'shell', label: 'x', from: 'core', startedAt: 0, status: 'run', key: 'npm run build', expectedMs: 390_000 } as const
  expect(progressText(entry, 134_000)).toBe('2:14/6:30')
  expect(progressText({ ...entry, expectedMs: undefined }, 134_000)).toBe('2:14')
  // Every call with a key has progress, not only a shell command; one with none has none.
  expect(progressText({ ...entry, station: 'files', key: 'tool:Read' }, 134_000)).toBe('2:14/6:30')
  expect(progressText({ ...entry, key: undefined }, 134_000)).toBeUndefined()
})

/** Stands for the engine: a clock that moves when told, a store, and a Bash call that answers when released. */
function engine(on: On): { at: (ms: number) => void; kept: Map<string, unknown> } {
  let now = 1_000_000
  const kept = new Map<string, unknown>()
  on('clock.now', () => ({ value: now }))
  on('clock.every', () => ({ value: undefined }))
  on('store.get', (_, e) => ({ value: kept.get(e.key) ?? null }))
  on('store.set', (_, e) => {
    kept.set(e.key, e.value)
    return { value: undefined }
  })
  on('ui.invalidate', () => ({ value: undefined }))
  return { at: ms => (now = ms), kept }
}


/** The pictures a mount drew: the map first, then the foot's Silk when there is one. */
async function svgs(ui: { findAll: (q: { type: string }) => Promise<{ props: Record<string, unknown> }[]> }): Promise<{ source: string; alt: string }[]> {
  return (await ui.findAll({ type: 'Svg' })).map(x => ({ source: String(x.props.source), alt: String(x.props.alt) }))
}
const foot = async (ui: Parameters<typeof svgs>[0]) => (await svgs(ui)).find(x => x.source.includes('font-size="34"'))

test('every call is kept under a key of its kind: a command\'s program, a tool\'s name, a subagent\'s type', () => {
  expect(toolKey('Bash', { command: 'npm run build' })).toBe('npm run build')
  expect(toolKey('mcp__terminal__run_in_terminal', { command: 'pnpm test --watch=false' })).toBe('pnpm test')
  expect(toolKey('Read', { file_path: '/secret/path.ts' })).toBe('tool:Read')
  expect(toolKey('WebFetch', { url: 'https://example.com/a?b' })).toBe('tool:WebFetch')
  expect(toolKey('mcp__github__get_issue', {})).toBe('tool:mcp__github__get_issue')
  expect(toolKey('Agent', { subagent_type: 'code-reviewer', prompt: 'x' })).toBe('agent:code-reviewer')
  expect(toolKey('Agent', { prompt: 'x' })).toBe('agent:general-purpose')
  expect(exitCodeOf('Exit code 137\nKilled')).toBe(137)
  expect(exitCodeOf('boom')).toBeUndefined()
})

test('a finished call reads as on time, longer than usual, failed or stopped, against its usual time', () => {
  const e = { id: 'a', station: 'shell', label: 'x', from: 'core', startedAt: 0, endedAt: 1, status: 'ok', key: 'k', expectedMs: 10_000 } as const
  expect(outcomeOf(e, 8_000)).toMatchObject({ state: 'ok', fraction: 1 })
  expect(outcomeOf(e, 12_500)).toMatchObject({ state: 'long', usualAt: 0.8 })
  expect(outcomeOf({ ...e, status: 'err' }, 4_000)).toMatchObject({ state: 'err', fraction: 0.4 })
  expect(outcomeOf({ ...e, stopped: true }, 4_000)).toMatchObject({ state: 'stop' })
  expect(outcomeOf({ ...e, key: undefined }, 4_000)).toBeUndefined()
  expect(outcomeOf({ ...e, status: 'run', endedAt: undefined }, 4_000)).toBeUndefined()
})

test('a date and time read on the machine\'s own clock, with its zone', () => {
  const at = stampOf(Date.UTC(2026, 11, 1, 3, 42, 7))
  expect(at.day).toMatch(/2026/)
  expect(at.time).toMatch(/\d{1,2}:42:07/)
  expect(at.zone.length).toBeGreaterThan(0)
})

test('the list scrolls between its newest row and its last', () => {
  expect(scrolledTo(0, -3, 40)).toBe(0)
  expect(scrolledTo(0, 5, 40)).toBe(5)
  expect(scrolledTo(38, 5, 40)).toBe(40)
})

test('a command run before fills its row, the Shell station\'s ring and the Silk foot against how long it took', async ($, on) => {
  const clock = engine(on)
  // The first run: 10 seconds, kept under its key.
  on('tool.call', (() => {
    let n = 0
    return () => {
      n += 1
      if (n === 1) clock.at(1_010_000)
      return n === 1 ? { result: { stdout: '', stderr: '', interrupted: false } } : { result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b9' } }
    }
  })() as never)
  await $.tool.call({ tool: 'Bash', command: 'npm run build', description: 'Build it' } as never)
  expect(clock.kept.get('shellDurations')).toEqual({ 'npm run build': [10_000] })

  // The second runs in the background; five seconds in it is half way.
  clock.at(2_000_000)
  await $.tool.call({ tool: 'Bash', command: 'npm run build', description: 'Build again', run_in_background: true } as never)
  clock.at(2_005_000)
  // In a terminal the row's time, and at the foot the figure over a bar of full and empty glyphs.
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await term.find({ type: 'Text', text: /^0:05\/0:10$/ })).toBeDefined()
  expect(await term.find({ type: 'Text', text: /0:05 \/ 0:10 · 50%/ })).toBeDefined()
  expect(await term.find({ type: 'Text', text: /^█+$/ })).toBeDefined()
  expect(await term.find({ type: 'Text', text: /^░+$/ })).toBeDefined()
  await term.unmount()
  // Off the terminal the row ends in a gold ribbon half full, and the foot is Silk: 50 % under the command's name.
  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^0:05\/0:10$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^░+$/ })).toBeUndefined()
  const pictures = await svgs(ui)
  expect(pictures.some(x => x.alt === '0:05 of 0:10' && x.source.includes('width="28"'))).toBe(true)
  const silk = await foot(ui)
  expect(silk?.source).toContain('>50<')
  expect(silk?.source).toContain('0:05  of  0:10')
  expect(silk?.source).toContain('Build again')
  // The ring sits half filled, moving to just short of full over the five seconds left of its usual time.
  expect(pictures[0]?.source).toContain('stroke-dashoffset="0.5000"')
  expect(pictures[0]?.source).toContain('values="0.5000;0.0300"')
  await ui.unmount()

  // Past its usual time the figure passes 100 in red, and a tick on the ribbon marks the usual time.
  clock.at(2_015_000)
  ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const late = await foot(ui)
  expect(late?.source).toContain('>150<')
  expect(late?.source).toContain('0:05 past usual')
  expect(late?.source).toContain('usual 0:10')
  expect(late?.source).toContain('#e8923f')
  expect(late?.source).toContain('font-weight="700"')
  expect(late?.source).not.toContain('italic')
  expect((await ui.find({ type: 'Text', text: /^0:15\/0:10$/ }))?.props.color).toBe('warning')
  await ui.unmount()
})

test('with no call running and none just ended, the pane has no foot', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^█+$/ })).toBeUndefined()
  expect(await foot(ui)).toBeUndefined()
  await ui.unmount()
})

test('a command not run before says it is running and for how long, glides at the foot, and keeps the ten-minute hand', async ($, on) => {
  const clock = engine(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1' } }) as never)
  await $.tool.call({ tool: 'Bash', command: 'make release', description: 'Build it', run_in_background: true } as never)
  clock.at(1_012_000)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /running 0:12/ })).toBeDefined()
  const silk = await foot(ui)
  expect(silk?.source).toContain('0:12  ·  first run')
  expect(silk?.source).toContain('<animate attributeName="x"')
  expect((await svgs(ui))[0]?.source).not.toContain('values="0.')
  await ui.unmount()
})

test('a command that ends says so at the foot for a few seconds: done, or done but longer than usual', async ($, on) => {
  const clock = engine(on)
  let took = 10_000
  on('tool.call', () => {
    clock.at(start + took)
    return { result: { stdout: '', stderr: '', interrupted: false } }
  })
  let start = 1_000_000
  await $.tool.call({ tool: 'Bash', command: 'pnpm test', description: 'Test' } as never)
  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await foot(ui))?.source).toContain('done in 0:10')
  await ui.unmount()
  // The second run takes 15 s against the usual 10: the row says by how much in red, the foot that it took longer.
  start = 2_000_000
  clock.at(start)
  took = 15_000
  await $.tool.call({ tool: 'Bash', command: 'pnpm test', description: 'Test again' } as never)
  ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^ \+5([.,]0)? s$/ }))?.props.color).toBe('success')
  const silk = await foot(ui)
  // Done, what it took past its usual is the done green a shade deeper; amber is for a run still going past it.
  expect(silk?.source).toContain('#4e9a66')
  expect(silk?.source.split('</style>')[1]).not.toContain('#e8923f')
  expect(silk?.source).toContain('done in 0:15')
  expect(silk?.source).toContain('0:05 longer than usual')
  await ui.unmount()
  // Six seconds on, the foot has said it and is gone.
  clock.at(start + took + 6_000)
  ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await foot(ui)).toBeUndefined()
  await ui.unmount()
})

test('a failed command keeps its exit code and stays at the foot until the next command starts; it keeps no duration', async ($, on) => {
  const clock = engine(on)
  on('tool.call', () => {
    clock.at(1_004_000)
    return { result: {}, isError: true, text: 'Exit code 2\nsomething broke' } as never
  })
  await $.tool.call({ tool: 'Bash', command: 'pnpm test', description: 'Test' } as never)
  expect(clock.kept.get('shellDurations')).toBeUndefined()
  clock.at(1_600_000)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^ ✕ 2$/ }))?.props.color).toBe('error')
  const silk = await foot(ui)
  expect(silk?.source).toContain('✕')
  expect(silk?.source).toContain('failed at 0:04')
  expect(silk?.source).toContain('exit 2')
  await ui.unmount()
})

test('on the desktop a row lights under the pointer, and no card or line is added to the list', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }) as never)
  await $.tool.call({ tool: 'Read', file_path: '/a/b.ts' } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.findAll({ type: 'Box' })).some(b => b.props.display === 'none')).toBe(false)
  expect(JSON.stringify(await ui.drawn())).toContain('"hover":{"backgroundColor":"#80808024"}')
  // Every row's time takes one width, so the columns line up.
  expect((await ui.findAll({ type: 'Box' })).some(b => b.props.width === 18 && b.props.justifyContent === 'flex-end')).toBe(true)
  await ui.unmount()
  // A terminal has no pointer: nothing lights there.
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(JSON.stringify(await term.drawn())).not.toContain('#80808024')
  await term.unmount()
})

test('past 999 % the foot\'s figure says how many times the usual, in four characters at most', () => {
  expect(figureOf(1.5)).toEqual({ figure: '150', unit: '%' })
  expect(figureOf(9.99)).toEqual({ figure: '999', unit: '%' })
  expect(figureOf(12.4)).toEqual({ figure: '×12.4', unit: '' })
  expect(figureOf(123.4)).toEqual({ figure: '×123', unit: '' })
  expect(figureOf(1234)).toEqual({ figure: '×1.2k', unit: '' })
  expect(figureOf(56_789)).toEqual({ figure: '×57k', unit: '' })
  expect(figureOf(5_000_000)).toEqual({ figure: '×999k', unit: '' })
})

test('a run thousands of times its usual keeps the foot in order: a smaller figure, and a name cut before the words at its right', () => {
  const entry = { id: 'a', station: 'shell', label: 'a very long command name that would run into the words at the right', from: 'core', startedAt: 0, status: 'run', key: 'k', expectedMs: 100 } as const
  for (const elapsedMs of [150_000, 2_000_000, 9_000_000]) {
    const svg = footSilk(entry, { kind: 'run', elapsedMs, expectedMs: 100 }, 0, { theme: 'dark', colors: {}, motion: 'full' }, stringsFor('en'))
    const size = Number(/font-size="(\d+)" font-weight="500"/.exec(svg)?.[1])
    const figure = />([^<]+)<\/text>/.exec(svg.split('font-weight="500"')[1] ?? '')?.[1] ?? ''
    // The figure and its unit end before the name begins, at 116.
    expect(6 + figure.length * size * 0.603 + 14).toBeLessThan(116)
    const name = />([^<]*)<\/text>/.exec(svg.split('font-weight="700"')[1] ?? '')?.[1] ?? ''
    const right = />([^<]*)<\/text>/.exec(svg.split('text-anchor="end"')[1] ?? '')?.[1] ?? ''
    // The name, from 116, ends before the right-hand words begin.
    expect(116 + name.length * 8.45).toBeLessThan(640 - right.length * 7.25)
    expect(name.endsWith('…')).toBe(true)
  }
})

test('a tool, a subagent and a whole answer keep their durations as a command does', async ($, on) => {
  const clock = engine(on)
  on('tool.call', () => {
    clock.at(1_002_000)
    return { result: {} } as never
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', () => ({ text: '' }))
  await $.turn.start({ text: 'hi', turnId: 't1' } as never)
  await $.tool.call({ tool: 'Read', file_path: '/a/b.ts' } as never)
  clock.at(1_030_000)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  expect(clock.kept.get('shellDurations')).toEqual({ 'tool:Read': [2_000], turn: [30_000] })
})

test('with rowDetails a pressed row floats its card over the map pane, or takes the list\'s place in the log pane; a message shows its response', { options: { rowDetails: true, logRows: 'fill' } }, async ($, on) => {
  engine(on)
  const opened: unknown[] = []
  on('ui.open', (_, e) => (opened.push(e), { value: { isPlaced: true } }) as never)
  on('tool.call', () => ({ result: {}, text: 'tick 1/2\ntick 2/2' }) as never)
  on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', () => ({ text: '' }))
  await $.turn.start({ text: 'run the demo please', turnId: 't1' } as never)
  await $.tool.call({ tool: 'Bash', command: 'make demo', description: 'Run the demo' } as never)
  await $.turn.complete({ answer: 'The demo **ran**.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  const LOG = { ...PANE, requestId: 'lot-map-log' } as const
  // The log pane lists every row, as tall as they make it: no height of its own, nothing cut.
  let log = await $.ui.mount({ ...LOG, surface: 'desktop' })
  expect((await log.findAll({ type: 'Box' })).some(b => b.props.height !== undefined || b.props.overflow === 'hidden')).toBe(false)
  expect((await log.findAll({ type: 'Text', text: /^[·●✕◆] / })).length).toBeGreaterThanOrEqual(3)
  await log.unmount()
  // A row pressed in the map's pane opens its card there, floating over the map and the list; no pane is opened.
  const FILL = { ...PANE, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 60 } } } as const
  let ui = await $.ui.mount({ ...FILL, surface: 'desktop' })
  const call = (await ui.findAll({ type: 'Button' })).find(b => b.key?.startsWith('detail-') && b.text.includes('Run the demo'))
  expect(call).toBeDefined()
  await ui.press({ key: call?.key ?? '' })
  await ui.unmount()
  ui = await $.ui.mount({ ...FILL, surface: 'desktop' })
  expect(JSON.stringify(opened)).not.toContain('lot-map-log')
  const float = (await ui.findAll({ type: 'Box' })).find(b => b.key === 'detail-float')
  expect(float?.props).toMatchObject({ position: 'absolute', top: 1, bottom: 1, left: 1, right: 1 })
  expect(await ui.find({ type: 'Text', text: /make demo/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^tick 2\/2$/ })).toBeDefined()
  // The list is still there under it.
  expect((await ui.findAll({ type: 'Text', text: /^[·●✕◆] / })).length).toBeGreaterThanOrEqual(3)
  await ui.press({ key: 'detail-close' })
  await ui.unmount()
  ui = await $.ui.mount({ ...FILL, surface: 'desktop' })
  expect((await ui.findAll({ type: 'Box' })).some(b => b.key === 'detail-float')).toBe(false)
  await ui.unmount()
  // In the log pane a pressed row's card takes the list's place, drawn whole.
  log = await $.ui.mount({ ...LOG, surface: 'desktop' })
  const there = (await log.findAll({ type: 'Button' })).find(b => b.key?.startsWith('detail-') && b.text.includes('Run the demo'))
  await log.press({ key: there?.key ?? '' })
  await log.unmount()
  log = await $.ui.mount({ ...LOG, surface: 'desktop' })
  expect((await log.findAll({ type: 'Box' })).some(b => b.key === 'detail-card')).toBe(true)
  expect((await log.findAll({ type: 'Box' })).some(b => b.key === 'detail-float')).toBe(false)
  await log.press({ key: 'detail-close' })
  await log.unmount()
  // Back to the list; the person's message opens its prompt and the response it got, as markdown.
  log = await $.ui.mount({ ...LOG, surface: 'desktop' })
  const message = (await log.findAll({ type: 'Button' })).find(b => b.key?.startsWith('detail-') && /new message/.test(b.text))
  expect(message).toBeDefined()
  await log.press({ key: message?.key ?? '' })
  await log.unmount()
  log = await $.ui.mount({ ...LOG, surface: 'desktop' })
  expect(await log.find({ type: 'Text', text: /^Prompt$/ })).toBeDefined()
  expect(await log.find({ type: 'Markdown', text: /^run the demo please$/ })).toBeDefined()
  expect(await log.find({ type: 'Markdown', text: /^The demo \*\*ran\*\*\.$/ })).toBeDefined()
  await log.unmount()
})

test('a floating card shows what fits, then … and View more, which opens the whole card in the log pane', { options: { rowDetails: true, logRows: 'fill' } }, async ($, on) => {
  engine(on)
  const opened: unknown[] = []
  on('ui.open', (_, e) => (opened.push(e), { value: { isPlaced: true } }) as never)
  const long = Array.from({ length: 300 }, (_, i) => `line ${i + 1} of 300`).join('\n')
  on('tool.call', () => ({ result: {}, text: long }) as never)
  await $.tool.call({ tool: 'Bash', command: 'seq 1 300', description: 'Print three hundred lines' } as never)
  const FILL = { ...PANE, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 40 } } } as const
  let ui = await $.ui.mount({ ...FILL, surface: 'desktop' })
  const row = (await ui.findAll({ type: 'Button' })).find(b => b.key?.startsWith('detail-') && b.text.includes('three hundred'))
  await ui.press({ key: row?.key ?? '' })
  await ui.unmount()
  ui = await $.ui.mount({ ...FILL, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^line 1 of 300$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^line 300 of 300$/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^…$/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', text: /View more/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', text: /▼/ })).toBeUndefined()
  await ui.press({ key: 'detail-view-more' })
  expect(JSON.stringify(opened)).toContain('lot-map-log')
  await ui.unmount()
  // The map's pane is back to its map; the log pane holds the whole card.
  ui = await $.ui.mount({ ...FILL, surface: 'desktop' })
  expect((await ui.findAll({ type: 'Box' })).some(b => b.key === 'detail-float')).toBe(false)
  await ui.unmount()
  const log = await $.ui.mount({ ...PANE, requestId: 'lot-map-log', surface: 'desktop' })
  expect(await log.find({ type: 'Text', text: /^line 300 of 300$/ })).toBeDefined()
  expect(await log.find({ type: 'Button', text: /View more/ })).toBeUndefined()
  await log.unmount()
})

test('a short floating card shows all of it, with no ellipsis', { options: { rowDetails: true, logRows: 'fill' } }, async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {}, text: 'one line' }) as never)
  await $.tool.call({ tool: 'Bash', command: 'echo hi', description: 'Say hi' } as never)
  const FILL = { ...PANE, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 40 } } } as const
  let ui = await $.ui.mount({ ...FILL, surface: 'desktop' })
  const row = (await ui.findAll({ type: 'Button' })).find(b => b.key?.startsWith('detail-') && b.text.includes('Say hi'))
  await ui.press({ key: row?.key ?? '' })
  await ui.unmount()
  ui = await $.ui.mount({ ...FILL, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^one line$/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', text: /View more/ })).toBeUndefined()
  await ui.unmount()
})

test('JSON a call carried is laid out as jq lays it out, with JSON inside its strings opened; anything else is left as it is', () => {
  expect(prettyJson('{"a":1,"b":[true,null]}')).toBe('{\n  "a": 1,\n  "b": [\n    true,\n    null\n  ]\n}')
  expect(prettyJson('[{"type":"text","text":"{\\"ok\\":true}"}]')).toBe('[\n  {\n    "type": "text",\n    "text": {\n      "ok": true\n    }\n  }\n]')
  expect(prettyJson('{"a":1}\n{"a":2}\n')).toBe('{\n  "a": 1\n}\n{\n  "a": 2\n}')
  expect(prettyJson('tick 1/2\ntick 2/2')).toBeUndefined()
  expect(prettyJson('[Image #1]')).toBeUndefined()
  expect(prettyJson('42')).toBeUndefined()
  expect(prettyJson('{"cut": "half')).toBeUndefined()
})

test('a line of JSON reads as runs: keys, strings, numbers, literals, null and the marks between', () => {
  const tones = (line: string) => jsonSpans(line).map(s => [s.text, s.tone ?? '-'])
  expect(tones('  "name": "lot-map",')).toEqual([['  ', '-'], ['"name"', 'key'], [':', 'mark'], [' ', '-'], ['"lot-map"', 'string'], [',', 'mark']])
  expect(tones('  "n": -1.5e3, "ok": false, "x": null')).toEqual([
    ['  ', '-'], ['"n"', 'key'], [':', 'mark'], [' ', '-'], ['-1.5e3', 'number'], [',', 'mark'], [' ', '-'],
    ['"ok"', 'key'], [':', 'mark'], [' ', '-'], ['false', 'literal'], [',', 'mark'], [' ', '-'],
    ['"x"', 'key'], [':', 'mark'], [' ', '-'], ['null', 'null'],
  ])
  expect(tones('  "say": "a \\"quoted\\" word"')[3]).toEqual([' ', '-'])
  expect(tones('  "say": "a \\"quoted\\" word"')[4]).toEqual(['"a \\"quoted\\" word"', 'string'])
  // A string broken off where the part was cut is left plain, not taken for the start of another.
  expect(tones('  "cut": "half a str').map(([, tone]) => tone)).toEqual(['-', 'key', 'mark', '-'])
  expect(jsonSpans('')).toEqual([{ text: ' ' }])
})

test('with rowDetails a call\'s JSON input and output are laid out and drawn in colour; plain output stays plain', { options: { rowDetails: true, logRows: 'fill' } }, async ($, on) => {
  engine(on)
  on('tool.call', (_, e) => ({ result: {}, text: (e as { tool: string }).tool === 'WebFetch' ? '{"status":200,"items":[{"id":7,"done":true}]}' : 'plain words' }) as never)
  await $.tool.call({ tool: 'WebFetch', url: 'https://example.com/api', prompt: 'Read it' } as never)
  await $.tool.call({ tool: 'Bash', command: 'echo plain', description: 'Say plain words' } as never)
  const LOG = { ...PANE, requestId: 'lot-map-log', surface: 'desktop' } as const
  let log = await $.ui.mount(LOG)
  const fetched = (await log.findAll({ type: 'Button' })).find(b => b.key?.startsWith('detail-') && /example\.com|WebFetch|Fetch/.test(b.text))
  expect(fetched).toBeDefined()
  await log.press({ key: fetched?.key ?? '' })
  await log.unmount()
  log = await $.ui.mount(LOG)
  // Input, laid out a key a line, the key blue and the value green.
  expect(await log.find({ type: 'Text', text: /^ {2}"url": "https:\/\/example\.com\/api",$/ })).toBeDefined()
  const key = (await log.findAll({ type: 'Text', text: /^"url"$/ }))[0]
  expect(key?.props).toMatchObject({ color: 'suggestion' })
  expect((await log.findAll({ type: 'Text', text: /^"https:\/\/example\.com\/api"$/ }))[0]?.props).toMatchObject({ color: 'success' })
  // Output, from one compact line to its nesting.
  expect(await log.find({ type: 'Text', text: /^ {2}"status": 200,$/ })).toBeDefined()
  expect(await log.find({ type: 'Text', text: /^ {6}"done": true$/ })).toBeDefined()
  expect((await log.findAll({ type: 'Text', text: /^200$/ }))[0]?.props).toMatchObject({ color: 'claude' })
  expect((await log.findAll({ type: 'Text', text: /^true$/ }))[0]?.props).toMatchObject({ color: 'merged' })
  await log.press({ key: 'detail-close' })
  await log.unmount()
  log = await $.ui.mount(LOG)
  const plain = (await log.findAll({ type: 'Button' })).find(b => b.key?.startsWith('detail-') && b.text.includes('Say plain words'))
  await log.press({ key: plain?.key ?? '' })
  await log.unmount()
  log = await $.ui.mount(LOG)
  expect((await log.findAll({ type: 'Text', text: /^plain words$/ }))[0]?.props.color).toBeUndefined()
  await log.unmount()
})

test('Escape closes the card open in the pane it was pressed in, and only there; with no card it lets the key go on', () => {
  // The harness raises no ui.key, so this holds the hook's decision: the card's state as the module keeps it, with a
  // stand-in for the one call it makes, the redraw.
  const $ = { ui: { invalidate: () => undefined } } as never
  expect(escapeDetail($, 'lot-map')).toBe(false)
  expect(escapeDetail($, 'lot-map-log')).toBe(false)
  openDetail($, 'row-1', 'map')
  expect(escapeDetail($, 'lot-map-log')).toBe(false)
  expect(detailCard.shown).toBe('row-1')
  expect(escapeDetail($, 'lot-map')).toBe(true)
  expect(detailCard.shown).toBeUndefined()
  expect(escapeDetail($, 'lot-map')).toBe(false)
  openDetail($, 'row-2', 'log')
  expect(escapeDetail($, 'lot-map')).toBe(false)
  expect(escapeDetail($, 'lot-map-log')).toBe(true)
  expect(detailCard.shown).toBeUndefined()
})
