// How far along a call is: how long it has run against how long the same took the last times. A shell command is
// keyed by its program (and, for a program with subcommands, the words that pick what runs), so
// `~/.nvm/versions/node/v22/bin/npm run build > log` and `npm run build` share their history; any other tool by its name,
// a subagent by its type, a model step by its model, an answer as one. Each is kept twice: everywhere, and in the
// project it ran in (`npm test@1a2b3c4d`, the folder's hash), since one project's suite can take thirty minutes and
// another's twenty seconds. The history is the one thing beside the model's name this mod keeps between sessions:
// durations under keys, and how background tasks under those keys ended; never a command's text, a path or a URL.
import type { EngineInterface } from 'claude-code'

import type { Entry } from '../types'

const STORE_KEY = 'shellDurations'
/** Durations kept per key, newest last; a bar expects their median. */
const SAMPLES = 5
/** Keys kept, the least recently used dropped first: each key twice, everywhere and in its project. */
const KEYS = 800
/** How background tasks under a key ended, the last few: run to their end, or stopped by hand. */
const ENDS_KEY = 'taskEnds'
const ENDS = 5
const ENDS_KEYS = 200
/** Before any have ended, the words of a key that keeps running until stopped: a dev server, a watcher, a tail. */
const OPEN_WORDS = /(^| )(dev|serve|server|start|watch|up|preview|storybook|tail|logs|tunnel|ngrok|live)( |$)/

// The project the session runs in, by its folder's hash: what a duration is kept under beside its key. Set at the
// session's start; a reload starts it again.
let project: string | undefined
export function setProject(hash: string | undefined): void {
  project = hash !== undefined && /^[0-9a-f]{8}$/.test(hash) ? hash : undefined
}
const here = (key: string): string | undefined => (project !== undefined ? `${key}@${project}` : undefined)
/** A bar with a known end stops short of full until the command answers, so a full bar always means done. */
export const MOST = 0.97

/** Programs whose words after the name pick what runs: `npm run build`, `git push`, `docker compose up`. */
const SUBCOMMANDS = new Set(['git', 'docker', 'npm', 'yarn', 'pnpm', 'bun', 'kubectl', 'gh', 'aws', 'claude', 'make', 'bundle', 'rails', 'rake', 'cargo', 'go', 'terraform', 'brew', 'pip', 'uv', 'helm', 'mvn', 'gradle', 'sbt', 'jj'])
/** Interpreters, which a script names instead: `python x.py` is `x.py`. */
const INTERPRETERS = /^(python[0-9.]*|node|bash|sh|zsh|ruby|deno|ts-node|tsx|perl)$/
/** Wrappers that run the command after them: `timeout 30 docker ...` is `docker ...`. */
const WRAPPERS = /^(sudo|env|nice|nohup|time|timeout|exec|caffeinate|command|builtin)$/
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/

/** The key a command's durations are kept under: from its first segment that runs something. */
export function shellKey(command: string): string | undefined {
  for (const segment of command.split(/&&|\|\||;|\|/).map(s => s.trim()).filter(Boolean)) {
    const words = segment.split(/\s+/).map(w => w.replace(/^["']|["']$/g, ''))
    while (ASSIGNMENT.test(words[0] ?? '')) words.shift()
    // Past a wrapper and what it takes before the command: its flags, a number such as timeout's, a variable.
    while (WRAPPERS.test(words[0] ?? '')) {
      words.shift()
      while (/^-/.test(words[0] ?? '') || /^\d+[smh]?$/.test(words[0] ?? '') || ASSIGNMENT.test(words[0] ?? '')) words.shift()
    }
    const first = words[0]
    if (first === undefined || /^(cd|export|set|source|\.|echo|printf|true|:)$/.test(first)) continue
    const program = first.split('/').pop() ?? first
    if (INTERPRETERS.test(program)) {
      const script = words.slice(1).find(w => !w.startsWith('-') && /\.[A-Za-z]+$/.test(w))
      return script !== undefined ? (script.split('/').pop() ?? script) : program
    }
    if (!SUBCOMMANDS.has(program)) return program
    const rest: string[] = []
    for (const w of words.slice(1)) {
      if (rest.length === 2 || !/^[a-z][\w:-]*$/.test(w)) break
      rest.push(w)
    }
    return [program, ...rest].join(' ')
  }
  return undefined
}

/** The tools whose `command` is a shell command, keyed by `shellKey`. */
export const SHELL_TOOLS = new Set(['Bash', 'mcp__terminal__run_in_terminal'])

/** The key a tool call's durations are kept under: a shell command's, a subagent's type, or else the tool's name. */
export function toolKey(tool: string, input: Record<string, unknown>): string | undefined {
  if (SHELL_TOOLS.has(tool)) return typeof input.command === 'string' ? shellKey(input.command) : undefined
  if (tool === 'Agent' || tool === 'Task') {
    const type = typeof input.subagent_type === 'string' && /^[\w:.-]{1,64}$/.test(input.subagent_type) ? input.subagent_type : 'general-purpose'
    return `agent:${type}`
  }
  return /^[\w:.-]{1,128}$/.test(tool) ? `tool:${tool}` : undefined
}

/** A failed shell command's exit code, from the first line of its answer (`Exit code 1`): the number and nothing else. */
export function exitCodeOf(text: string | undefined): number | undefined {
  const code = /^\s*Exit code (\d{1,3})\b/.exec(text ?? '')?.[1]
  return code === undefined ? undefined : Number(code)
}

type Durations = Record<string, number[]>

async function durations($: EngineInterface): Promise<Durations> {
  const kept: unknown = await $.store.get(STORE_KEY)
  if (kept === null || typeof kept !== 'object' || Array.isArray(kept)) return {}
  const out: Durations = {}
  for (const [k, v] of Object.entries(kept as Record<string, unknown>)) {
    if (Array.isArray(v)) out[k] = v.filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0).slice(-SAMPLES)
  }
  return out
}

/** How long a key usually takes: the median of its last runs, the shortest and longest of them, how many, and whether in this project. */
export type Usual = { mid: number; lo: number; hi: number; n: number; isHere: boolean }

/** The usual time of `key`, in this project when it ran here before, else anywhere; undefined before its first run. */
export async function usualOf($: EngineInterface, key: string): Promise<Usual | undefined> {
  const all = await durations($)
  const own = here(key)
  const mine = own !== undefined ? (all[own] ?? []) : []
  const xs = mine.length > 0 ? mine : (all[key] ?? [])
  if (xs.length === 0) return undefined
  const sorted = [...xs].sort((a, b) => a - b)
  return { mid: sorted[Math.floor(sorted.length / 2)] as number, lo: sorted[0] as number, hi: sorted[sorted.length - 1] as number, n: sorted.length, isHere: mine.length > 0 }
}

/** The last runs of `key`, oldest first: in this project when it ran here before, else anywhere, as `usualOf` reads them. */
export async function runsOf($: EngineInterface, key: string): Promise<number[]> {
  const all = await durations($)
  const own = here(key)
  const mine = own !== undefined ? (all[own] ?? []) : []
  return [...(mine.length > 0 ? mine : (all[key] ?? []))]
}

/** The commands, tools and subagents run in this project, by key, and their usual time: the longest first. For Haiku's scale. */
export async function usualHere($: EngineInterface, most = 8): Promise<{ key: string; mid: number }[]> {
  if (project === undefined) return []
  const tail = `@${project}`
  const all = await durations($)
  return Object.entries(all)
    .filter(([k, xs]) => k.endsWith(tail) && xs.length > 0 && !k.startsWith('step:') && !k.startsWith('turn') && !k.startsWith('tool:'))
    .map(([k, xs]) => ({ key: k.slice(0, -tail.length), mid: [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number }))
    .filter(x => x.mid >= 5_000)
    .sort((a, b) => b.mid - a.mid)
    .slice(0, most)
}

/** How long the command under `key` usually takes, in ms: the median of its last runs; undefined before its first. */
export async function expectedMs($: EngineInterface, key: string): Promise<number | undefined> {
  return (await usualOf($, key))?.mid
}

/** Keeps how long a run of `key` took, when it ran to the end: under the key, and under it in this project. */
export async function remember($: EngineInterface, key: string, ms: number): Promise<void> {
  if (!(ms > 0)) return
  const all = await durations($)
  for (const k of [key, here(key)]) {
    if (k === undefined) continue
    const samples = [...(all[k] ?? []), ms].slice(-SAMPLES)
    delete all[k]
    all[k] = samples
  }
  const keys = Object.keys(all)
  for (const old of keys.slice(0, Math.max(0, keys.length - KEYS))) delete all[old]
  await $.store.set(STORE_KEY, all)
}

type Ends = Record<string, ('done' | 'stop')[]>

async function endsOf($: EngineInterface): Promise<Ends> {
  const kept: unknown = await $.store.get(ENDS_KEY)
  if (kept === null || typeof kept !== 'object' || Array.isArray(kept)) return {}
  const out: Ends = {}
  for (const [k, v] of Object.entries(kept as Record<string, unknown>)) {
    if (Array.isArray(v)) out[k] = v.filter((x): x is 'done' | 'stop' => x === 'done' || x === 'stop').slice(-ENDS)
  }
  return out
}

/** The command times and the tasks' endings as the store holds them, for `/lot-map-export`. */
export async function keptTimes($: EngineInterface): Promise<{ durations: Durations; ends: Ends }> {
  return { durations: await durations($), ends: await endsOf($) }
}

/** Another machine's command times and endings merged into this one's: each key's runs, theirs before ours, the last few. */
export async function mergeTimes($: EngineInterface, durationsIn: unknown, endsIn: unknown): Promise<void> {
  const key = /^[\w:.@ +-]{1,160}$/
  const all = await durations($)
  if (durationsIn !== null && typeof durationsIn === 'object' && !Array.isArray(durationsIn)) {
    for (const [k, v] of Object.entries(durationsIn as Record<string, unknown>)) {
      if (!key.test(k) || !Array.isArray(v)) continue
      const xs = v.filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0)
      all[k] = [...xs, ...(all[k] ?? [])].slice(-SAMPLES)
    }
    const keys = Object.keys(all)
    for (const old of keys.slice(0, Math.max(0, keys.length - KEYS))) delete all[old]
    await $.store.set(STORE_KEY, all)
  }
  const ends = await endsOf($)
  if (endsIn !== null && typeof endsIn === 'object' && !Array.isArray(endsIn)) {
    for (const [k, v] of Object.entries(endsIn as Record<string, unknown>)) {
      if (!key.test(k) || !Array.isArray(v)) continue
      ends[k] = [...v.filter((x): x is 'done' | 'stop' => x === 'done' || x === 'stop'), ...(ends[k] ?? [])].slice(-ENDS)
    }
    await $.store.set(ENDS_KEY, ends)
  }
}

/** Keeps how a background task under `key` ended: it ran to its end (done or failed), or it was stopped. */
export async function noteEnd($: EngineInterface, key: string, how: 'done' | 'stop'): Promise<void> {
  const all = await endsOf($)
  const xs = [...(all[key] ?? []), how].slice(-ENDS)
  delete all[key]
  all[key] = xs
  const keys = Object.keys(all)
  for (const old of keys.slice(0, Math.max(0, keys.length - ENDS_KEYS))) delete all[old]
  await $.store.set(ENDS_KEY, all)
}

/** Whether a key's background tasks mostly keep going until stopped: a server, a watcher. Its words say so before any ended. */
export function isOpenEndedBy(key: string, ends: readonly ('done' | 'stop')[] | undefined): boolean {
  if (ends === undefined || ends.length === 0) return OPEN_WORDS.test(key)
  const stops = ends.filter(x => x === 'stop').length
  return stops > ends.length - stops
}

export async function isOpenEnded($: EngineInterface, key: string): Promise<boolean> {
  return isOpenEndedBy(key, (await endsOf($))[key])
}

/** How far along a running row is: undefined for a row with no key or one that ended, `fraction` undefined before its first run. */
export function progressOf(entry: Entry, now: number): { elapsedMs: number; expectedMs?: number; fraction?: number; isLong: boolean } | undefined {
  if (entry.status !== 'run' || entry.key === undefined) return undefined
  const elapsedMs = Math.max(0, now - entry.startedAt)
  const expected = entry.expectedMs
  if (expected === undefined || !(expected > 0)) return { elapsedMs, isLong: false }
  return { elapsedMs, expectedMs: expected, fraction: Math.min(MOST, elapsedMs / expected), isLong: elapsedMs > expected }
}

/** A clock's figure: `0:07`, `6:30`, `1:02:03`. */
export function clockOf(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** A bar of `cells` glyphs: `▰▰▰▱▱`. */
export function barOf(fraction: number, cells = 5): string {
  const filled = Math.max(0, Math.min(cells, Math.round(fraction * cells)))
  return '▰'.repeat(filled) + '▱'.repeat(cells - filled)
}

/** What a running shell row says in its time column, the bar above it being the picture: `2:14/6:30`, `2:14` before its first run. */
export function progressText(entry: Entry, now: number): string | undefined {
  const p = progressOf(entry, now)
  if (p === undefined) return undefined
  if (p.fraction === undefined || p.expectedMs === undefined) return clockOf(p.elapsedMs)
  return `${clockOf(p.elapsedMs)}/${clockOf(p.expectedMs)}`
}

/** How a row with a key ended, against its usual time. */
export type Outcome = {
  state: 'ok' | 'long' | 'err' | 'stop' | 'block'
  tookMs: number
  expectedMs?: number
  /** Where the usual time falls on a bar as long as the run, for a run that went past it: 0 to 1. */
  usualAt?: number
  /** How full a bar of the usual time the run got, for one that ended short of it or failed. */
  fraction: number
}

/** How a finished row with a key went: undefined for one still running or with no key. `tookMs` is the row's own time. */
export function outcomeOf(entry: Entry, tookMs: number): Outcome | undefined {
  if (entry.status === 'run' || entry.key === undefined) return undefined
  const expected = entry.expectedMs !== undefined && entry.expectedMs > 0 ? entry.expectedMs : undefined
  const fraction = expected === undefined ? 1 : Math.min(1, tookMs / expected)
  const base = { tookMs, ...(expected !== undefined ? { expectedMs: expected } : {}), fraction }
  if (entry.stopped === true) return { ...base, state: 'stop' }
  if (entry.status === 'err') return { ...base, state: 'err' }
  if (entry.status === 'block') return { ...base, state: 'block' }
  if (expected !== undefined && tookMs > expected) return { ...base, state: 'long', usualAt: expected / tookMs, fraction: 1 }
  return { ...base, state: 'ok', fraction: 1 }
}

/** The date and the time of day on the machine's own clock: `Tue, Dec 1, 2026`, `11:42:07 AM`, and its zone, `GMT+8`. */
export function stampOf(ms: number): { day: string; time: string; zone: string } {
  try {
    const at = new Date(ms)
    const day = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(at)
    const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(at)
    const zone = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(at).find(p => p.type === 'timeZoneName')?.value ?? ''
    return { day, time, zone }
  } catch {
    const iso = new Date(ms).toISOString()
    return { day: iso.slice(0, 10), time: iso.slice(11, 19), zone: 'UTC' }
  }
}
