export type StationId =
  | 'you' | 'model' | 'memory' | 'files' | 'shell'
  | 'web' | 'browser' | 'agents' | 'skills' | 'hooks'

export type Status = 'run' | 'ok' | 'err' | 'block'

/** One action on the map. Labels carry names and record numbers, never the text of a memory. */
export type Entry = {
  id: string
  station: StationId
  label: string
  /** Where the pulse starts: the core, the agents station, or the station itself (a signal coming in). */
  from: 'core' | 'agents' | 'inbound'
  startedAt: number
  endedAt?: number
  status: Status
  /** The subagent whose loop made the call; absent for the main loop. */
  agentId?: string
  /**
   * The background task the call started; the row stays open until that task reports back. A command typed into
   * the Terminal panel is `terminal:<tab>`, open while that tab says a command runs.
   */
  task?: string
  /**
   * The key the row's durations are kept under: a shell command's program and subcommand (`npm run build`), a
   * tool's name (`tool:Read`), a subagent's type (`agent:code-reviewer`), a model step, an answer. Never a command's text.
   */
  key?: string
  /** How long the same took the last times, in ms, when it ran before: what the row's progress fills against. */
  expectedMs?: number
  /** The shortest and longest of those times, how many there were, and whether they were in this project. */
  usual?: { lo: number; hi: number; n: number; isHere: boolean }
  /** A background task whose kind keeps running until stopped, a server or a watcher: no end to expect. */
  openEnded?: boolean
  /** Closed by an interrupted turn, or a background task stopped by hand: it neither failed nor finished. */
  stopped?: boolean
  /** A failed shell command's exit code, when its answer said it. */
  exitCode?: number
  /** A moment the map marks: the model changed, or the answer is ready. */
  mark?: 'switch' | 'done'
  /** With `contextCost`: about how many tokens the context grew by with this call's answer. A number, never content. */
  tokens?: number
  /** The growth was one step's, shared evenly with the other calls of that step: shown with `~`. */
  shared?: boolean
  /** About what the call cost in US dollars, as Claude Code estimates it: a model step, a subagent, a whole answer. A number, never content. */
  usd?: number
  /** Other calls ran beside it, so its cost is the session's total over that time, theirs included: shown with `≈`. */
  usdShared?: boolean
}

export type Board = {
  entries: Entry[]
  counts: Partial<Record<StationId, number>>
  model?: string
  step?: number
  /** How many of the memory station's count a hook brought unasked. */
  pushed?: number
  /** Errors and refusals per station since the person's last message. */
  faults?: Partial<Record<StationId, number>>
  /** Subagents whose loops are still going. */
  agents?: string[]
  /** How full the context window is, 0 to 100. */
  context?: number
  /** With `contextCost`: about how many tokens each station's calls added to the context this session. */
  spent?: Partial<Record<StationId, number>>
  /** When the model last changed. */
  switchedAt?: number
  /** The row of the feed the person opened to read whole: its entry's id. */
  open?: string
  /** The editor's pane folded to its line of now; kept between sessions as well. */
  minimized?: boolean
  /** How wide the editor draws the map, in CSS pixels; absent, as wide as the pane. Kept between sessions as well. */
  zoom?: number
  /** How many rows the docked pane's list is scrolled down from its newest. */
  logOffset?: number
  /** The answer progress pane's past estimates shown whole, not only the newest few. */
  pastOpen?: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'lot-map-logs': { board: Shaped<Board> }
  }
}
