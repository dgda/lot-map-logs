// Silk: the pictures of progress. A slim ribbon at the end of a row, and at the pane's foot a wide one under a large
// figure, in the rows' own monospace. Gold while a call runs, amber while it runs past its usual time, green once it is
// done and a deeper green for what it took past its usual, red where it failed, grey where it was stopped. A tick marks the usual time on a run that went past it. Nothing here touches the engine.
import type { Entry } from '../types'
import { DARK, LIGHT } from './palette'
import type { Palette } from './palette'
import { MOST, clockOf, outcomeOf, progressOf } from './progress'
import type { Outcome } from './progress'
import type { Setup } from './map'
import type { Strings } from './text'

/** Silk's own colors beside the palette's: the green of done, the ribbon's track, each for a dark and a light ground. */
const OWN = {
  // `late`: a deeper, warmer amber than the gold, for time past the usual; red stays for what failed. It is drawn
  // striped as well, so it reads without its color. `lateDone`: the same time, muted, once the run is over.
  // `deep`: the done green a shade darker, kept for the map's foot figure.
  // `bar`: a progress bar's fill. In the dark it is the accent, one step away so the light rules can tell it apart;
  // in the light a deeper amber, 4.1:1 on its track, where the accent's 2.5:1 was too faint to read.
  // `track`: the empty track, a shade off the pane so its length shows (1.4:1 dark, 1.2:1 light).
  dark: { ok: '#8ccf9c', deep: '#4e9a66', track: '#3a3f4a', stop: '#7d838d', late: '#e8923f', lateDone: '#b8773a', bar: '#e1ac6f' },
  light: { ok: '#2e7d4f', deep: '#1d5535', track: '#e8e3d8', stop: '#8b909a', late: '#b5611a', lateDone: '#c98a4f', bar: '#9a5f17' },
} as const

type Ink = { gold: string; ok: string; deep: string; red: string; late: string; lateDone: string; bar: string; track: string; text: string; sub: string; faint: string; stop: string; mem: string }

/** The colors in the dark palette (or the light one when the theme says light), the person's own colors kept. */
export function inkOf(setup: Pick<Setup, 'theme' | 'colors'>): Ink {
  const isLight = setup.theme === 'light'
  const c: Palette = { ...(isLight ? LIGHT : DARK), ...setup.colors }
  const own = isLight ? OWN.light : OWN.dark
  // A person's own accent fills the bars as it is; otherwise the bar's own fill, legible on its track in both appearances.
  const bar = setup.colors?.accent ?? own.bar
  return { gold: c.accent, ok: own.ok, deep: own.deep, red: c.red, late: own.late, lateDone: own.lateDone, bar, track: own.track, text: c.bone, sub: c.ash, faint: c.dim, stop: own.stop, mem: c.mem }
}

/** With the theme on `auto`, the rules that repaint the dark drawing where the surface around it is light. */
export function rulesOf(setup: Pick<Setup, 'theme' | 'colors'>): string {
  if (setup.theme !== 'auto') return ''
  const dark = inkOf({ theme: 'dark', colors: setup.colors })
  const light = inkOf({ theme: 'light', colors: setup.colors })
  const pairs = (Object.keys(dark) as (keyof Ink)[]).filter(k => dark[k] !== light[k])
  return `<style>@media (prefers-color-scheme: light){${pairs.map(k => `[fill="${dark[k]}"]{fill:${light[k]}}[stroke="${dark[k]}"]{stroke:${light[k]}}`).join('')}}</style>`
}

/** A short id from what a drawing's definitions hold, so two pictures on one page never take each other's. */
export function idOf(...parts: readonly (string | number)[]): string {
  let h = 0x811c9dc5
  for (const ch of parts.join('|')) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0
  return `l${h.toString(36)}`
}

/**
 * A segment that glides back and forth along a track: an indeterminate bar, for work whose end is not known. Moved
 * by CSS, so that the system's Reduce Motion setting holds it still; with the `motion` option reduced it never moves.
 */
export function glideOf(x: number, y: number, w: number, h: number, travel: number, seconds: number, fill: string, opacity: number, motion: string | undefined): string {
  const id = idOf('g', x, y, w, h, travel, seconds, fill, opacity)
  const rect = `<rect class="${id}" x="${n1(x)}" y="${n1(y)}" width="${n1(w)}" height="${n1(h)}" rx="${n1(h / 2)}" fill="${fill}"${opacity < 1 ? ` opacity="${opacity}"` : ''}/>`
  if (motion === 'reduced') return rect
  return `<style>@keyframes ${id}k{0%,100%{transform:translateX(0)}50%{transform:translateX(${n1(travel)}px)}}.${id}{animation:${id}k ${seconds}s ease-in-out infinite}@media (prefers-reduced-motion: reduce){.${id}{animation:none}}</style>${rect}`
}

/** Diagonal stripes in `color` over a paler ground of it: time past the usual, readable in grayscale and to the color blind. */
export function stripesOf(color: string): { id: string; def: string } {
  const id = idOf('s', color)
  return { id, def: `<pattern id="${id}" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="${color}" opacity=".45"/><rect width="2.5" height="5" fill="${color}"/></pattern>` }
}

/** With Increase Contrast on, the track gets an edge and the lines that mark a range or an estimate get heavier. */
export function contrastOf(id: string): string {
  return `<style>@media (prefers-contrast: more){.${id}t{stroke-opacity:1}.${id}m{stroke-width:2}}</style>`
}

/** The rows' monospace, as the map writes its own words. */
const MONO = 'font-family="SF Mono, ui-monospace, Menlo, monospace"'

function escapeXml(text: string): string {
  return text.replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c] as string)
}

const n1 = (v: number): string => (Math.round(v * 10) / 10).toString()

/**
 * The foot's figure for a run `ratio` times its usual time, and its unit: a percentage up to 999 (`150`, `%`), then
 * how many times the usual it has taken, which stays four characters at most (`×12.4`, `×123`, `×1.2k`, `×99k`).
 */
export function figureOf(ratio: number): { figure: string; unit: string } {
  const percent = Math.round(ratio * 100)
  if (percent < 1000) return { figure: String(percent), unit: '%' }
  if (ratio < 99.95) return { figure: `×${ratio.toFixed(1)}`, unit: '' }
  if (ratio < 999.5) return { figure: `×${Math.round(ratio)}`, unit: '' }
  const k = ratio / 1000
  return { figure: k < 9.95 ? `×${k.toFixed(1)}k` : `×${Math.min(999, Math.round(k))}k`, unit: '' }
}

/** What a row's ribbon or the foot shows: running against a known time, a first run, or how it ended. */
export type Progress =
  | { kind: 'run'; elapsedMs: number; expectedMs?: number }
  | { kind: 'end'; outcome: Outcome }

/** The progress a row shows, if any: a running call with a key once it has run a second, or a finished one with a key. */
export function progressFor(entry: Entry, tookMs: number, now: number): Progress | undefined {
  const p = progressOf(entry, now)
  if (p !== undefined) return p.elapsedMs >= 1_000 ? { kind: 'run', elapsedMs: p.elapsedMs, ...(p.expectedMs !== undefined ? { expectedMs: p.expectedMs } : {}) } : undefined
  const o = outcomeOf(entry, tookMs)
  return o === undefined ? undefined : { kind: 'end', outcome: o }
}

/** How long the foot still says how a shell command ended, once it did; a failure stays until the next command starts. */
export const AFTER_MS = 5_000

/** What the foot shows: the call running now (a shell command first, else the one running longest), or how the last shell command ended. */
export function footLead(entries: readonly Entry[], now: number, tookOf: (e: Entry) => number): { entry: Entry; progress: Progress; more: number } | undefined {
  const running = entries.map(e => ({ e, p: progressFor(e, 0, now) })).filter((x): x is { e: Entry; p: Progress } => x.p !== undefined && x.p.kind === 'run')
  if (running.length > 0) {
    const shells = running.filter(x => x.e.station === 'shell')
    const lead = shells.length > 0 ? shells[shells.length - 1] : running.reduce((a, b) => (b.e.startedAt < a.e.startedAt ? b : a))
    if (lead !== undefined) return { entry: lead.e, progress: lead.p, more: running.length - 1 }
  }
  const last = [...entries].reverse().find(e => e.station === 'shell' && e.key !== undefined)
  if (last === undefined || last.status === 'run' || last.endedAt === undefined) return undefined
  const outcome = outcomeOf(last, tookOf(last))
  if (outcome === undefined) return undefined
  const isFailure = outcome.state === 'err'
  if (!isFailure && now - last.endedAt > AFTER_MS) return undefined
  return { entry: last, progress: { kind: 'end', outcome }, more: 0 }
}

// The row's ribbon, in its own small picture: 56 by 8.
const RW = 56
const RH = 8
const RY = 2
const RT = 4

/** A row's ribbon as SVG markup. A first run's segment glides back and forth by itself, between drawings. */
export function rowRibbon(progress: Progress, setup: Pick<Setup, 'theme' | 'colors' | 'motion'>): string {
  const k = inkOf(setup)
  const r = RT / 2
  const id = idOf('r', RW)
  const track = `${contrastOf(id)}<rect class="${id}t" x="0" y="${RY}" width="${RW}" height="${RT}" rx="${r}" fill="${k.track}" stroke="${k.text}" stroke-opacity="0" stroke-width=".5"/>`
  const bar = (x: number, w: number, fill: string, opacity = 1): string =>
    w <= 0 ? '' : `<rect x="${n1(x)}" y="${RY}" width="${n1(Math.max(w, RT))}" height="${RT}" rx="${r}" fill="${fill}"${opacity < 1 ? ` opacity="${opacity}"` : ''}/>`
  let body = track
  if (progress.kind === 'run') {
    const { elapsedMs, expectedMs } = progress
    if (expectedMs === undefined) {
      const w = RW * 0.3
      body += glideOf(0, RY, w, RT, RW - w, 3, k.bar, 1, setup.motion)
    } else if (elapsedMs <= expectedMs) {
      body += bar(0, RW * Math.min(MOST, elapsedMs / expectedMs), k.bar)
    } else {
      const at = RW * (expectedMs / elapsedMs)
      const over = stripesOf(k.late)
      body += `<defs>${over.def}</defs>` + split(at, k.bar, `url(#${over.id})`, 1) + tick(at, k.text)
    }
  } else {
    const o = progress.outcome
    if (o.state === 'ok') body += bar(0, RW * o.fraction, k.ok)
    else if (o.state === 'long') {
      const over = stripesOf(k.lateDone)
      body += `<defs>${over.def}</defs>` + split(RW * (o.usualAt ?? 1), k.ok, `url(#${over.id})`, 1) + tick(RW * (o.usualAt ?? 1), k.text)
    }
    else body = `<rect x=".25" y="${RY + 0.25}" width="${RW - 0.5}" height="${RT - 0.5}" rx="${r}" fill="none" stroke="${k.track}" stroke-width=".5"/>` + cut(RW * (o.expectedMs === undefined ? 1 : o.fraction), o.state === 'err' ? k.red : k.stop, o.state === 'err' ? 1 : 0.6)
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${RW} ${RH}" width="${RW}" height="${RH}">${rulesOf(setup)}${body}</svg>`

  function split(at: number, left: string, right: string, rightOpacity: number): string {
    const clip = idOf('c', at, left, right)
    return `<clipPath id="${clip}"><rect x="0" y="${RY}" width="${RW}" height="${RT}" rx="${r}"/></clipPath><g clip-path="url(#${clip})"><rect x="0" y="${RY}" width="${n1(at)}" height="${RT}" fill="${left}"/><rect x="${n1(at)}" y="${RY}" width="${n1(RW - at)}" height="${RT}" fill="${right}" opacity="${rightOpacity}"/></g>`
  }
  function tick(at: number, color: string): string {
    return `<line x1="${n1(at)}" y1="0" x2="${n1(at)}" y2="${RH}" stroke="${color}" stroke-width="1"/>`
  }
  function cut(w: number, color: string, opacity: number): string {
    if (w <= r) return ''
    return `<path d="M${r} ${RY}H${n1(w)}V${RY + RT}H${r}A${r} ${r} 0 0 1 ${r} ${RY}Z" fill="${color}" opacity="${opacity}"/>`
  }
}

/** What the ribbon says, for a reader that cannot see it. */
export function ribbonAlt(progress: Progress, t: Strings): string {
  if (progress.kind === 'run') {
    if (progress.expectedMs === undefined) return `${t.running} ${clockOf(progress.elapsedMs)}, ${t.progress.firstRun}`
    return `${clockOf(progress.elapsedMs)} ${t.progress.of} ${clockOf(progress.expectedMs)}`
  }
  const o = progress.outcome
  if (o.state === 'long') return t.progress.longer(clockOf(o.tookMs - (o.expectedMs ?? o.tookMs)))
  if (o.state === 'err') return t.progress.failedAt(clockOf(o.tookMs))
  if (o.state === 'stop') return t.progress.stoppedAt(clockOf(o.tookMs))
  return t.progress.doneIn(clockOf(o.tookMs))
}

// The foot: 640 by 64 in its own units, drawn twice as large so it fills the pane's width.
const FW = 640
const BX = 116
const BW = FW - BX
const BY = 32
const BH = 8

/** The pane's foot as SVG markup: the call, a large figure, where it stands against its usual time, and a ribbon. */
export function footSilk(entry: Entry, progress: Progress, more: number, setup: Pick<Setup, 'theme' | 'colors' | 'motion'>, t: Strings): string {
  const k = inkOf(setup)
  const r = BH / 2
  const p = t.progress
  let figure = ''
  let unit = ''
  let figureInk = k.text
  let right = ''
  let rightInk = k.sub
  let ribbon = ''
  let usual = ''
  const track = (opacity = 1): string => `<rect x="${BX}" y="${BY}" width="${BW}" height="${BH}" rx="${r}" fill="${k.track}"${opacity < 1 ? ` opacity="${opacity}"` : ''}/>`
  const pill = (x: number, w: number, fill: string): string => (w <= 0 ? '' : `<rect x="${n1(x)}" y="${BY}" width="${n1(Math.max(w, BH))}" height="${BH}" rx="${r}" fill="${fill}"/>`)
  // Time past the usual is striped as well as colored, so it reads without the color.
  const split = (at: number, left: string, right2: string, opacity: number): string => {
    const clip = idOf('f', at, left, right2)
    const over = stripesOf(right2)
    return `<defs>${over.def}</defs><clipPath id="${clip}"><rect x="${BX}" y="${BY}" width="${BW}" height="${BH}" rx="${r}"/></clipPath><g clip-path="url(#${clip})"><rect x="${BX}" y="${BY}" width="${n1(at - BX)}" height="${BH}" fill="${left}"/><rect x="${n1(at)}" y="${BY}" width="${n1(BX + BW - at)}" height="${BH}" fill="url(#${over.id})" opacity="${opacity}"/></g>`
  }
  const tickAt = (at: number, expectedMs: number): string =>
    `<line x1="${n1(at)}" y1="${BY - 5}" x2="${n1(at)}" y2="${BY + BH + 5}" stroke="${k.sub}" stroke-width="1"/>` +
    `<text x="${n1(Math.min(FW - 30, Math.max(BX + 30, at)))}" y="${BY + BH + 18}" text-anchor="middle" ${MONO} font-size="11" fill="${k.faint}">${escapeXml(p.usual(clockOf(expectedMs)))}</text>`
  const cut = (w: number, color: string, opacity: number): string =>
    w <= r ? '' : `<path d="M${BX + r} ${BY}H${n1(BX + w)}V${BY + BH}H${BX + r}A${r} ${r} 0 0 1 ${BX + r} ${BY}Z" fill="${color}" opacity="${opacity}"/>`

  if (progress.kind === 'run') {
    const { elapsedMs, expectedMs } = progress
    if (expectedMs === undefined) {
      figure = '—'
      figureInk = k.gold
      right = `${clockOf(elapsedMs)}  ·  ${p.firstRun}`
      const w = 140
      ribbon = track(0.6) + glideOf(BX, BY, w, BH, BW - w, 4, k.bar, 1, setup.motion)
    } else if (elapsedMs <= expectedMs) {
      figure = String(Math.min(99, Math.round((elapsedMs / expectedMs) * 100)))
      unit = '%'
      right = `${clockOf(elapsedMs)}  ${p.of}  ${clockOf(expectedMs)}`
      ribbon = track(0.6) + pill(BX, BW * Math.min(MOST, elapsedMs / expectedMs), k.bar)
    } else {
      const shown = figureOf(elapsedMs / expectedMs)
      figure = shown.figure
      unit = shown.unit
      figureInk = k.late
      right = `${clockOf(elapsedMs)}  ·  ${p.pastUsual(clockOf(elapsedMs - expectedMs))}`
      rightInk = k.late
      const at = BX + BW * (expectedMs / elapsedMs)
      ribbon = split(at, k.bar, k.late, 1)
      usual = tickAt(at, expectedMs)
    }
  } else {
    const o = progress.outcome
    if (o.state === 'ok') {
      figure = '✓'
      figureInk = k.ok
      right = p.doneIn(clockOf(o.tookMs))
      ribbon = pill(BX, BW, k.ok)
    } else if (o.state === 'long') {
      figure = '✓'
      figureInk = k.ok
      unit = '+'
      right = `${p.doneIn(clockOf(o.tookMs))}  ·  ${p.longer(clockOf(o.tookMs - (o.expectedMs ?? o.tookMs)))}`
      rightInk = k.deep
      const at = BX + BW * (o.usualAt ?? 1)
      ribbon = split(at, k.ok, k.lateDone, 1)
      if (o.expectedMs !== undefined) usual = tickAt(at, o.expectedMs)
    } else if (o.state === 'err') {
      figure = '✕'
      figureInk = k.red
      right = `${p.failedAt(clockOf(o.tookMs))}${entry.exitCode !== undefined ? `  ·  ${p.exit(entry.exitCode)}` : ''}`
      rightInk = k.red
      if (o.expectedMs === undefined) ribbon = track(0.35) + `<rect x="${BX + 0.4}" y="${BY + 0.4}" width="${BW - 0.8}" height="${BH - 0.8}" rx="${r}" fill="none" stroke="${k.red}" stroke-width=".8" opacity=".6"/>`
      else {
        const w = BW * o.fraction
        ribbon = track(0.35) + cut(w, k.red, 1) + `<line x1="${n1(BX + w + 3)}" y1="${BY - 4}" x2="${n1(BX + w + 3)}" y2="${BY + BH + 4}" stroke="${k.red}" stroke-width="1.25"/>`
      }
    } else {
      figure = '◼'
      figureInk = k.stop
      right = `${p.stoppedAt(clockOf(o.tookMs))}  ·  ${p.interrupted}`
      ribbon = track(0.35) + cut(BW * (o.expectedMs === undefined ? 1 : o.fraction), k.stop, 0.6)
    }
  }
  // A monospace figure is as wide as its characters: the unit stands right after them. A figure longer than three
  // characters is drawn smaller, so that with its unit it never reaches the name at BX.
  const size = figure.length <= 3 ? 34 : Math.floor(34 * (3.4 / figure.length))
  const unitX = 6 + figure.length * size * 0.603
  const unitInk = unit === '+' ? k.deep : k.sub
  // The name gives way to what stands at its right: it is cut to the room the right-hand words leave it.
  const room = Math.max(8, Math.floor((FW - BX - right.length * 7.25 - 18) / 8.45))
  const whole = `${entry.label}${more > 0 ? t.andMore(more) : ''}`
  const label = whole.length > room ? `${whole.slice(0, room - 1)}…` : whole
  const body =
    `<text x="0" y="44" ${MONO} font-size="${size}" font-weight="500" fill="${figureInk}">${escapeXml(figure)}</text>` +
    (unit === '' ? '' : `<text x="${unitX}" y="${unit === '+' ? 24 : 44}" ${MONO} font-size="14" fill="${unitInk}">${unit}</text>`) +
    `<text x="${BX}" y="17" ${MONO} font-weight="700" font-size="14" fill="${k.text}">${escapeXml(label)}</text>` +
    `<text x="${FW}" y="17" text-anchor="end" ${MONO} font-size="12" fill="${rightInk}">${escapeXml(right)}</text>` +
    ribbon +
    usual
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${FW} 64" width="${FW * 2}" height="128">${rulesOf(setup)}${body}</svg>`
}
