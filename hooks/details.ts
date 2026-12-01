// With `rowDetails` on: what each call carried, for a row pressed to read. A tool's input and its answer, a message, a
// model step's words, held in this module's memory alone, never in the session's state or the store, so nothing of it
// outlives the session or a reload. Bounded: the newest KEPT calls, each cut to MAX characters a part.

/** What one row's call carried, as text. */
export type Detail = {
  /** The tool the call went to, for a tool call. */
  tool?: string
  input?: string
  output?: string
  /** The input is JSON, laid out two spaces an indent and drawn in colour. */
  isInputJson?: boolean
  /** The output is JSON, laid out and drawn as the input is. */
  isOutputJson?: boolean
}

const KEPT = 400
const MAX = 20_000
/** Past this many characters a part is kept as it came, not parsed for JSON. */
const PARSED = 1_000_000
/** How deep a string holding JSON inside JSON is opened. */
const DEPTH = 16

const held = new Map<string, Detail>()

/** A part cut to its bound, saying how much was left out. */
function bounded(text: string): string {
  return text.length <= MAX ? text : `${text.slice(0, MAX)}\n… ${text.length - MAX} more characters`
}

/** Text from whatever a call carried: a string as it is, anything else as indented JSON. */
export function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2) ?? ''
  } catch {
    return String(value)
  }
}

/** A JSON object or array parsed from `text`, or undefined when it is not one. */
function parsed(text: string): unknown {
  const trimmed = text.trim()
  if (!/^[[{]/.test(trimmed)) return undefined
  try {
    return JSON.parse(trimmed) as unknown
  } catch {
    return undefined
  }
}

/** `value` with each string that holds a JSON object or array opened in place, as a tool's text often carries one. */
function opened(value: unknown, depth = 0): unknown {
  if (depth > DEPTH) return value
  if (typeof value === 'string') {
    const inner = value.length <= PARSED ? parsed(value) : undefined
    return inner === undefined ? value : opened(inner, depth + 1)
  }
  if (Array.isArray(value)) return value.map(item => opened(item, depth + 1))
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, opened(item, depth + 1)]))
  }
  return value
}

/**
 * `text` laid out as jq lays out JSON, two spaces an indent, when it is a JSON object or array, or lines of them, one
 * a line; undefined when it is anything else. A string inside that holds JSON is opened too.
 */
export function prettyJson(text: string): string | undefined {
  if (text.length > PARSED) return undefined
  const whole = parsed(text)
  if (whole !== undefined) return JSON.stringify(opened(whole), null, 2)
  const lines = text.split('\n').filter(line => line.trim() !== '')
  if (lines.length < 2) return undefined
  const each = lines.map(parsed)
  if (each.some(value => value === undefined)) return undefined
  return each.map(value => JSON.stringify(opened(value), null, 2)).join('\n')
}

/** Keeps what the row `id`'s call carried, adding to what it already has. JSON is laid out before it is cut. */
export function keepDetail(id: string | undefined, part: Detail): void {
  if (id === undefined) return
  const before = held.get(id) ?? {}
  const input = part.input === undefined ? undefined : prettyJson(part.input)
  const output = part.output === undefined ? undefined : prettyJson(part.output)
  held.delete(id)
  held.set(id, {
    ...before,
    ...(part.tool !== undefined ? { tool: part.tool } : {}),
    ...(part.input !== undefined ? { input: bounded(input ?? part.input), isInputJson: input !== undefined } : {}),
    ...(part.output !== undefined ? { output: bounded(output ?? part.output), isOutputJson: output !== undefined } : {}),
  })
  for (const key of held.keys()) {
    if (held.size <= KEPT) break
    held.delete(key)
  }
}

export function detailOf(id: string): Detail | undefined {
  return held.get(id)
}

/** A tool call's input without what only names the call. */
export function inputOf(call: Record<string, unknown>): Record<string, unknown> {
  const { tool: _tool, agentId: _agent, tool_use_id: _use, ...rest } = call
  void _tool
  void _agent
  void _use
  return rest
}
