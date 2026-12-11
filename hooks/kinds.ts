// What kinds of work a message asks for, so its answer can be estimated from answers like it. The message is read here
// and nowhere kept: what leaves this file is a list of kinds from a fixed set, or a slash command's name.
//
// With `answerKinds` on `haiku`, the default, the message goes to Haiku through the session's own client, and the
// reply counts only if it is the fixed set's JSON: the kinds, and the message's size as numbers and a word from a
// fixed set, with Haiku's guess of the minutes it will take. Beside the message Haiku is given what this machine's
// answers took before, numbers and labels alone, to set its scale. With `words`, or when Haiku does not answer in
// time, a list of words reads the kinds here and the size is not known.
//
// With `todoEstimate` on, off unless set, a todo list's titles go to Haiku once, when the list first appears, for the
// minutes it says are left. That is the mod's second model call, and the only other.
import type { EngineInterface } from 'claude-code'

import { KINDS, MAX_PARTS } from './answer'
import type { Kind } from './answer'
import type { Scope } from './forecast'

/** How much of a message is read: the start says what it asks. */
const READ = 4000
const TIMEOUT_MS = 8000

/** A message that is a slash command names its pipeline: `/pr:self-review 328` is `skill:pr:self-review`. */
export function commandOf(text: string): string | undefined {
  const name = /^\s*\/([\w:.-]{1,64})(?=\s|$)/.exec(text)?.[1]
  return name === undefined ? undefined : `skill:${name}`
}

/** The words that mark each kind, first match per clause. English, with a few of the mod's other languages. */
const WORDS: [Kind, RegExp][] = [
  ['review', /\b(review|audit|critique|look over|check my (pr|diff|branch)|revis|überprüf|рев)/i],
  ['test', /\b(run (the )?(tests?|suite|build|lint|checks?)|tests? (pass|fail)|typecheck|ci\b|make sure .* (pass|build))/i],
  ['research', /\b(research|investigate|find out|look (up|into)|search|compare|which is better|dig into|explore)/i],
  ['build', /\b(implement|build|add (a |an |the )?(feature|pane|page|endpoint|option|support)|create|refactor|rewrite|migrate|design|scaffold|new (feature|module|component))/i],
  ['fix', /\b(fix|bug|typo|broken|error|fails?|crash|rename|tweak|change|update|bump|adjust|remove|delete)/i],
  ['question', /(\?\s*$|^\s*(what|why|how|where|when|who|which|is|are|can|could|does|do|should)\b|\b(explain|tell me|describe))/i],
]

/** The kinds a message asks for, by its words alone: one per clause that names one, in order, `other` for none. */
export function kindsByWords(text: string): Kind[] {
  const clauses = text
    .slice(0, READ)
    .split(/(?:[.;!\n]|\bthen\b|\balso\b|\band\b|,)/i)
    .map(c => c.trim())
    .filter(c => c.length >= 3)
  const kinds: Kind[] = []
  for (const clause of clauses) {
    const kind = WORDS.find(([, words]) => words.test(clause))?.[0]
    if (kind !== undefined) kinds.push(kind)
    if (kinds.length === MAX_PARTS) break
  }
  return kinds.length > 0 ? kinds : ['other']
}

const SCOPES = ['none', 'line', 'file', 'module', 'repo'] as const

const SYSTEM = [
  'You read one message a person sent to a coding assistant, and say what work it asks for and how big that work is.',
  'Kinds: question (explain or answer, nothing changed), fix (a small change or a bug fix), build (a feature, a refactor, a larger change), review (review code, a diff or a pull request), research (look things up, read, investigate, compare), test (run tests, builds, linters or checks), pipeline (run a workflow, script or command the person set up), other (anything else, such as a yes or a thank-you).',
  `Give one kind per distinct piece of work, in the order asked, at most ${MAX_PARTS}. A message asking one thing has one, however many sentences it takes to say it; a question about the change it asks for is part of that change, not a part of its own.`,
  'Then its size: scope, how much of the code it reaches (none, line, file, module, repo); files, how many files it will likely touch; tests, whether it asks to run tests, builds or checks; research, whether it needs reading or investigating first; deliverables, how many separate things it asks for; minutes, how many minutes of the assistant\'s working time the whole answer will likely take.',
  'The history gives what answers on this machine took before. Use it for the scale, and the message for how this one differs: a one-line change is quicker than the usual fix, a whole-repo refactor slower than the usual build, a full test suite as long as the history says it runs.',
  'Answer with JSON alone: {"parts":["fix","test"],"scope":"file","files":2,"tests":true,"research":false,"deliverables":2,"minutes":6}.',
].join('\n')

const SCHEMA = {
  type: 'object',
  properties: {
    parts: { type: 'array', items: { type: 'string', enum: [...KINDS] }, minItems: 1, maxItems: MAX_PARTS },
    scope: { type: 'string', enum: [...SCOPES] },
    files: { type: 'integer', minimum: 0, maximum: 200 },
    tests: { type: 'boolean' },
    research: { type: 'boolean' },
    deliverables: { type: 'integer', minimum: 1, maximum: 6 },
    minutes: { type: 'number', minimum: 0.05, maximum: 1440 },
  },
  required: ['parts', 'scope', 'files', 'tests', 'research', 'deliverables', 'minutes'],
  additionalProperties: false,
}

/** What Haiku read of a message: its kinds, and its size where Haiku said it. */
export type Reading = { kinds: Kind[]; f?: Scope }

/** Haiku's reading in its reply: the kinds as `kindsFromReply` takes them, and each size field in its range, or dropped. */
export function readingFromReply(text: string): Reading | undefined {
  const kinds = kindsFromReply(text)
  if (kinds === undefined) return undefined
  try {
    const r = JSON.parse(/\{[\s\S]*\}/.exec(text)?.[0] ?? '') as Record<string, unknown>
    const int = (x: unknown, lo: number, hi: number): number | undefined => (typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi ? x : undefined)
    const sc = typeof r.scope === 'string' ? (SCOPES as readonly string[]).indexOf(r.scope) : -1
    const files = int(r.files, 0, 200)
    const deliv = int(r.deliverables, 1, 6)
    const hm = typeof r.minutes === 'number' && Number.isFinite(r.minutes) && r.minutes >= 0.05 && r.minutes <= 1440 ? Math.round(r.minutes * 100) / 100 : undefined
    const f: Scope = {
      ...(sc >= 0 ? { sc } : {}),
      ...(files !== undefined ? { files } : {}),
      ...(typeof r.tests === 'boolean' ? { tests: r.tests ? (1 as const) : (0 as const) } : {}),
      ...(typeof r.research === 'boolean' ? { research: r.research ? (1 as const) : (0 as const) } : {}),
      ...(deliv !== undefined ? { deliv } : {}),
      ...(hm !== undefined ? { hm } : {}),
    }
    return { kinds, ...(Object.keys(f).length > 0 ? { f } : {}) }
  } catch {
    return { kinds }
  }
}

/** The kinds in Haiku's reply, or undefined for a reply that is not the fixed set's JSON. */
export function kindsFromReply(text: string): Kind[] | undefined {
  try {
    const parsed: unknown = JSON.parse(/\{[\s\S]*\}/.exec(text)?.[0] ?? '')
    const parts = (parsed as { parts?: unknown } | null)?.parts
    if (!Array.isArray(parts) || parts.length === 0) return undefined
    const kinds = parts.slice(0, MAX_PARTS)
    return kinds.every((k): k is Kind => typeof k === 'string' && (KINDS as readonly string[]).includes(k)) ? kinds : undefined
  } catch {
    return undefined
  }
}

/**
 * What a message asks for and how big it is, by Haiku, beside `history`: lines of what answers here took before,
 * numbers and labels alone. Undefined when it does not answer, or not with the fixed set.
 */
export async function readByHaiku($: EngineInterface, text: string, now: number, history = ''): Promise<Reading | undefined> {
  if (now < haikuPause.until) return undefined
  const asked = await $.model.complete({
    model: 'haiku',
    system: SYSTEM,
    prompt: `<history>\n${history.slice(0, HISTORY_READ)}\n</history>\n<message>\n${text.slice(0, READ)}\n</message>`,
    schema: SCHEMA,
    maxTokens: 200,
    effort: 'low',
    timeoutMs: TIMEOUT_MS,
  })
  noteLimited(asked, now)
  return asked.isAnswered ? readingFromReply(asked.text) : undefined
}

/** The kinds alone, by Haiku. */
export async function kindsByHaiku($: EngineInterface, text: string, now: number): Promise<Kind[] | undefined> {
  return (await readByHaiku($, text, now))?.kinds
}

// Rate limited or overloaded: the word lists read the next messages for a while, so the mod adds no load to an
// account that is short of it, on a subscription, an Enterprise plan or Bedrock alike.
function noteLimited(asked: { isAnswered: boolean; reason?: string; status?: number | null; error?: string }, now: number): void {
  if (!asked.isAnswered && asked.reason === 'api-error' && (asked.status === 429 || asked.status === 529 || asked.error === 'rate_limit' || asked.error === 'overloaded')) haikuPause.until = now + PAUSE_MS
}

const HISTORY_READ = 1500
const TODO_READ = 2000

const TODO_SYSTEM = [
  'A coding assistant has written the todo list of the work it is doing for a person. Say how many minutes of its working time the rest of the work will likely take.',
  'The history gives what answers on this machine took before, and how long this one has run. Answer with JSON alone: {"minutes":7}.',
].join('\n')

const TODO_SCHEMA = { type: 'object', properties: { minutes: { type: 'number', minimum: 0.05, maximum: 1440 } }, required: ['minutes'], additionalProperties: false }

/** The minutes Haiku says a todo list still needs, with `todoEstimate`; undefined when it does not answer in range. */
export async function todoMinutesByHaiku($: EngineInterface, todos: readonly { title: string; done: boolean }[], now: number, history = ''): Promise<number | undefined> {
  if (now < haikuPause.until || todos.length === 0) return undefined
  const list = todos.map(x => `- [${x.done ? 'x' : ' '}] ${x.title.replace(/\s+/g, ' ').slice(0, 160)}`).join('\n')
  const asked = await $.model.complete({
    model: 'haiku',
    system: TODO_SYSTEM,
    prompt: `<history>\n${history.slice(0, HISTORY_READ)}\n</history>\n<todos>\n${list.slice(0, TODO_READ)}\n</todos>`,
    schema: TODO_SCHEMA,
    maxTokens: 40,
    effort: 'low',
    timeoutMs: TIMEOUT_MS,
  })
  noteLimited(asked, now)
  if (!asked.isAnswered) return undefined
  try {
    const m = (JSON.parse(/\{[\s\S]*\}/.exec(asked.text)?.[0] ?? '') as { minutes?: unknown }).minutes
    return typeof m === 'number' && Number.isFinite(m) && m >= 0.05 && m <= 1440 ? Math.round(m * 100) / 100 : undefined
  } catch {
    return undefined
  }
}

/** How long Haiku is left alone after it said it was rate limited or overloaded. */
export const PAUSE_MS = 10 * 60_000
/** Until when the word lists read messages in Haiku's place. */
export const haikuPause = { until: 0 }

/** A rate-limit window this full spares the account a call of the mod's own: the word lists read the message. */
export const LIMIT_SPARED = 90
