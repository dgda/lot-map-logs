// How far along a call is: how long it has run against how long the same took the last times. A shell command is
// keyed by its program (and, for a program with subcommands, the words that pick what runs), so
// `~/.nvm/versions/node/v22/bin/npm run build > log` and `npm run build` share their history; any other tool by its name,
// a subagent by its type, a model step by its model, an answer as one. The history is the one thing beside the
// model's name this mod keeps between sessions: durations under keys, never a command's text, a path or a URL.
import type { EngineInterface } from 'claude-code'

import type { Entry } from '../types'

const STORE_KEY = 'shellDurations'
/** Durations kept per key, newest last; a bar expects their median. */
const SAMPLES = 5
/** Keys kept, the least recently used dropped first. */
const KEYS = 400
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

/** How long the command under `key` usually takes, in ms: the median of its last runs; undefined before its first. */
export async function expectedMs($: EngineInterface, key: string): Promise<number | undefined> {
  const xs = (await durations($))[key] ?? []
  if (xs.length === 0) return undefined
  const sorted = [...xs].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

/** Keeps how long a run of `key` took, when it ran to the end. */
export async function remember($: EngineInterface, key: string, ms: number): Promise<void> {
  if (!(ms > 0)) return
  const all = await durations($)
  const samples = [...(all[key] ?? []), ms].slice(-SAMPLES)
  delete all[key]
  all[key] = samples
  const keys = Object.keys(all)
  for (const old of keys.slice(0, Math.max(0, keys.length - KEYS))) delete all[old]
  await $.store.set(STORE_KEY, all)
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
