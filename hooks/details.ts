// With `rowDetails` on: what each call carried, for a row pressed to read. A tool's input and its answer, a message, a
// model step's words, held in this module's memory alone, never in the session's state or the store, so nothing of it
// outlives the session or a reload. Bounded: the newest KEPT calls, each cut to MAX characters a part.

/** What one row's call carried, as text. */
export type Detail = {
  /** The tool the call went to, for a tool call. */
  tool?: string
  input?: string
  output?: string
}

const KEPT = 400
const MAX = 20_000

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

/** Keeps what the row `id`'s call carried, adding to what it already has. */
export function keepDetail(id: string | undefined, part: Detail): void {
  if (id === undefined) return
  const before = held.get(id) ?? {}
  held.delete(id)
  held.set(id, {
    ...before,
    ...(part.tool !== undefined ? { tool: part.tool } : {}),
    ...(part.input !== undefined ? { input: bounded(part.input) } : {}),
    ...(part.output !== undefined ? { output: bounded(part.output) } : {}),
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
