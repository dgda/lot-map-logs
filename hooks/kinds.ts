// What kinds of work a message asks for, so its answer can be estimated from answers like it. The message is read here
// and nowhere kept: what leaves this file is a list of kinds from a fixed set, or a slash command's name.
//
// With `answerKinds` on `haiku`, the default, the message goes to Haiku through the session's own client, the one model
// call this mod makes, and the reply counts only if it is the fixed set's JSON. With `words`, or when Haiku does not
// answer in time, a list of words reads it here.
import type { EngineInterface } from 'claude-code'

import { KINDS, MAX_PARTS } from './answer'
import type { Kind } from './answer'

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

const SYSTEM = [
  'You sort one message a person sent to a coding assistant into the kinds of work it asks for.',
  'Kinds: question (explain or answer, nothing changed), fix (a small change or a bug fix), build (a feature, a refactor, a larger change), review (review code, a diff or a pull request), research (look things up, read, investigate, compare), test (run tests, builds, linters or checks), pipeline (run a workflow, script or command the person set up), other (anything else, such as a yes or a thank-you).',
  `Give one kind per distinct piece of work, in the order asked, at most ${MAX_PARTS}. A message asking one thing has one.`,
  'Answer with JSON alone: {"parts":["fix","test"]}.',
].join('\n')

const SCHEMA = {
  type: 'object',
  properties: { parts: { type: 'array', items: { type: 'string', enum: [...KINDS] }, minItems: 1, maxItems: MAX_PARTS } },
  required: ['parts'],
  additionalProperties: false,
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

/** The kinds a message asks for, by Haiku; undefined when it does not answer, or not with the fixed set. */
export async function kindsByHaiku($: EngineInterface, text: string, now: number): Promise<Kind[] | undefined> {
  if (now < haikuPause.until) return undefined
  const asked = await $.model.complete({
    model: 'haiku',
    system: SYSTEM,
    prompt: `<message>\n${text.slice(0, READ)}\n</message>`,
    schema: SCHEMA,
    maxTokens: 80,
    effort: 'low',
    timeoutMs: TIMEOUT_MS,
  })
  // Rate limited or overloaded: the word lists read the next messages for a while, so the mod adds no load to an
  // account that is short of it, on a subscription, an Enterprise plan or Bedrock alike.
  if (!asked.isAnswered && asked.reason === 'api-error' && (asked.status === 429 || asked.status === 529 || asked.error === 'rate_limit' || asked.error === 'overloaded')) haikuPause.until = now + PAUSE_MS
  return asked.isAnswered ? kindsFromReply(asked.text) : undefined
}

/** How long Haiku is left alone after it said it was rate limited or overloaded. */
export const PAUSE_MS = 10 * 60_000
/** Until when the word lists read messages in Haiku's place. */
export const haikuPause = { until: 0 }

/** A rate-limit window this full spares the account a call of the mod's own: the word lists read the message. */
export const LIMIT_SPARED = 90
