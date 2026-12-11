// The answer history between two machines, by a file you carry: `/lot-map-export` writes the answers' records and the
// learned command times to `lot-map-history.json` in the session's folder, and `/lot-map-import` on the other machine
// reads that file from its folder and merges it. Only on those commands, only that file, and only labels and numbers:
// the same records the store holds, never a message, a path or a command line. This file is the mod's only use of
// the file system.
import type { EngineInterface } from 'claude-code'

import { mergeRecords, recordFrom } from './answer'
import type { AnswerRecord } from './answer'

export const SYNC_FILE = 'lot-map-history.json'
const KIND = 'lot-map-logs answer history'

/** What the file holds: the records, the command times and how background tasks ended. */
export function exportOf(history: readonly AnswerRecord[], kept: { durations: unknown; ends: unknown }): string {
  return JSON.stringify({ kind: KIND, version: 1, answers: history, durations: kept.durations, ends: kept.ends })
}

/** The file read back: its records as `recordFrom` takes them, and the rest for the store to check; undefined for any other file. */
export function importOf(text: string): { answers: AnswerRecord[]; durations: unknown; ends: unknown } | undefined {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    if (parsed?.kind !== KIND || !Array.isArray(parsed.answers)) return undefined
    return { answers: parsed.answers.map(recordFrom).filter((r): r is AnswerRecord => r !== undefined), durations: parsed.durations, ends: parsed.ends }
  } catch {
    return undefined
  }
}

/** Two histories as one: each answer once, by when it ended, its folder's hash and its time; in order; the newest HISTORY. */
export function mergeHistory(local: readonly AnswerRecord[], incoming: readonly AnswerRecord[]): AnswerRecord[] {
  return mergeRecords(incoming, local)
}

export async function writeSync($: EngineInterface, text: string): Promise<void> {
  await $.fs.write('lot-map-history.json', text)
}

export async function readSync($: EngineInterface): Promise<string | undefined> {
  try {
    return await $.fs.read('lot-map-history.json')
  } catch {
    return undefined
  }
}
