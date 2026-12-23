# Changelog

What changed in each version of lot-map, newest first. To get a new version, see [Updating](README.md#updating).

## 0.17.0-logs.10 (2026-12-23)

- Removed the line above the prompt, its small bar and the `answerBand` option. The answer's progress is in the answer progress pane and at the map pane's foot; nothing is drawn above the prompt. A setting of `answerBand` left in your settings is ignored.
- Fixed: the bar on a row's card, its last runs and the bar at the map pane's foot drew at a fixed width, short of the pane's; they span it now, as the answer progress's bar does.

## 0.17.0-logs.9 (2026-12-23)

- The map pane's foot is drawn as the answer progress's head, in place of its large monospace figure and ribbon: the time left or how the call ended in large type, its time at the right, the answer's bar against its usual time with its usual range bracketed under it, and under that the call and its usual time. A failure is said in red and stays until the next shell command starts, as before. In a terminal the foot is unchanged.

## 0.17.0-logs.8 (2026-12-23)

- A row's card is drawn like the answer progress: what the row is, its name in the system's type rather than monospace, how it went in words (`Done in 1.9 s` · `exit 0 · within the usual time ✓`, `Failed after 4.1 s` in red, `Any moment now · up to 30 s`), and the answer's bar against its usual time, with its usual range bracketed under it. Its facts are a list of label and value in place of one line of small print: started, ended, exit code, cost marked as an estimate, context, a shell call's command line. New: its last runs as bars, this one last, over a faint band of its usual range, with the fastest and slowest; and a heading on each part saying what it is and how long, a tool's input and output framed.

## 0.17.0-logs.7 (2026-12-11)

- Fixed: after `Show More` under Past estimates, scrolling the answer progress pane down took it back up. The list grew the pane in place, under a drawing redrawn each second. `Show All` now opens the newest fifty in a pane of their own, as the Work Log is, which scrolls them, and the answer pane keeps its height.

## 0.17.0-logs.6 (2026-12-11)

- **Past estimates**: at rest, below Today, the newest five answers against what was estimated for them: the time each took in green, its estimate bracketed in grey under it, any time past it striped, and `within ✓`, `30 s early` or `6 min over` in words. A summary of the last twenty above them, and `Show More` for all twenty.
- Background tasks' cards are within their usual time like the answer is within its estimate: the bracket of their usual range stays under the fill once past its low end, and the card says `within the usual time`, then `any moment now · up to 30 s` past the middle. A task is `past usual` only past its longest usual run, not its middle: a 4–6 min suite at 5:10 is on time. The bar after Claude replies goes by the same rule.
- A subagent the answer waits on that has run a minute, or usually takes one, gets a card like a background task's in place of its row.

## 0.17.0-logs.5 (2026-12-11)

- Past the low end of the first estimate, the bar shows the answer is within it: the bracket starts where the fill passed that low end, under the fill, and the head says `0:34 elapsed · within the estimate`, or `Any moment now · up to 20 s` with only seconds to the least it may take. Shown by shape and words, not a new color, which is kept for running over, done, failed and waiting. An estimate that grew past the first one is not within it. The bar after Claude replies does the same once every task it waits on is past the low end of its usual time.

## 0.17.0-logs.4 (2026-12-11)

- The answer's bar no longer stands still when the estimate grows. Its fill used to be time over (time + what is left), so forty seconds left becoming three minutes froze it for minutes, held from going back. Now the fill keeps what it showed and spends the rest of the bar over the time left now: it slows when the estimate grows, catches up when it shrinks, fills at an even pace when the estimate is right, and never goes back. The same goes for the bar after Claude replies while its tasks run. Where it can only creep, near its end or past the first estimate, a sheen keeps moving over it, stilled by Reduce Motion.
- The range the answer should end in is a bracket under the bar, its ends turned up, in place of an outlined stretch of the track that read as a second progress bar. The track shows progress and nothing else; the mark where Claude replied moves above it.

## 0.17.0-logs.3 (2026-12-11)

- The line above the prompt steps aside while the answer progress pane is on screen, as a Live Activity does while its app is in use, so the same progress is not shown twice. It comes back once the pane is closed, or has not been drawn for a few seconds: a hidden tab, a collapsed layout.

## 0.17.0-logs.2 (2026-12-11)

- After Claude replies while tasks the answer waits on still run, the large bar no longer stands full. It goes on toward when the longest of them should end, `Waiting for “Run the tests” · about 22 min left`, with the finish time, and a small mark under it where Claude replied. A task never run before makes it glide, as its end is not known; one past its usual time is striped past it and keeps moving. The line above the prompt stays meanwhile, and `Answer ready` is told when the reopened answer ends, not at the reply.
- A task the answer waits on that never reports back, killed outside Claude, is waited on for three times its usual time and at least half an hour past it, or two hours with none; past that the pane no longer waits on it.
- After `Done`, what the answer started that still runs without being waited on is said: `“Start the dev server” still running`, or how many.

## 0.17.0-logs.1 (2026-12-11)

- **When it should be done**: the answer progress head says the time of day an answer should be done by, as Maps says when you arrive: `1:30 elapsed · done around 2:45 PM`.
- **Above the prompt**: while an answer runs, one line above the prompt with what it is, the time left, when it should be done, a small bar and its cost, as a Live Activity is; nothing at rest. `answerBand`, on by default.
- **Notifications**: a long answer that is ready (a minute or more), and Claude waiting on you 20 seconds, are told through your own notification settings, Focus included, only once you have left the session; a wait that ends takes its notification back. `answerNotify`, on by default.
- **Today**: at rest, a chart of today's work by the hour across every session, the answers, their working time and cost, and the last seven days against the seven before.
- **Where the time went**: a finished answer's time split into model, tools, subagents, waiting and the rest, as a thin bar and a line, kept in its record as numbers.

## 0.16.0-logs.3 (2026-12-11)

Reviewed against Apple's Human Interface Guidelines (accessibility, color, progress indicators, motion, writing, buttons):

- Every motion of the answer progress pane, the rows' ribbons and the foot follows the system's Reduce Motion setting: the glides are CSS now, held still by `prefers-reduced-motion`. The `motion` option still stills them too.
- Light mode bars are legible: the fill is a deeper amber, 4.1:1 on a lighter track (2.5:1 before). The dark track is a shade lighter, so a bar's length shows on the pane.
- The range the answer should end in is outlined, with a mark at each end, instead of a pale tint that was 1.3:1 to 1.8:1 on the track. Time past the estimate, and past a call's usual time, is striped as well as amber, so it reads without its color; once done it stays striped, in a muted amber, instead of turning a deeper green.
- With Increase Contrast on, the track gets an edge and the range and estimate marks get heavier.
- No progress bar at rest: a progress bar is there only while something runs. The figures stay.
- Past the usual time with no end in sight, the bar no longer stands full and still: it is striped past the estimate and a lighter segment keeps gliding over it, beside `Taking longer than usual`.
- Each line of the head starts with a capital: `About 3–5 min left`, `Done in 1:30`, `Replied in 0:42`. Ranges say their unit once. Accuracy says `Right 8 times in 10 · 41 answers`, or `Close 7 times in 10 · 24 answers` before the forecast speaks; `est.` is gone from the cost line.
- The background section's heading is a plain `Background` instead of a line of box-drawing characters that VoiceOver read aloud.
- The buttons read `Work Log` and `Answer Progress`, in the text's own color, without an arrow, which says a link leaves the app.
- A call of under three seconds gets no bar on the head.

## 0.16.0-logs.2 (2026-12-11)

- The forecast reads four cues more, as numbers: the working time of the answer before in the same session, how full the context is, whether the message reads as a follow-up (`yes`, `continue`, a short reply), and how many code blocks, file paths and `@` mentions it holds. On a replay of answers in sessions, they lower its miss at the start (×1.70 against ×1.75) and its interval score (2.39 against 2.46); a test holds them to that.
- `/lot-map-stats`'s replay learns again every five answers while the history is short. Before, with fewer than 35 answers, it never learned past the first ten, and the forecast's row was the percentiles'.
- Records are matched whole whatever the order of their fields, so an import never keeps the same answer twice.

## 0.16.0-logs.1 (2026-12-11)

- The answer progress estimate is a forecast, from 20 answers on, checked on answers it had not seen. Four opinions in log time, weighted by how right each has been lately: a robust, regularised regression on the kinds, project, pipeline, model, effort, the message's length and Haiku's reading of its size; the past answers most like it; the records' percentiles; and Haiku's guess of minutes, recalibrated. Its range is calibrated to hold 80 % of answers, from their errors on unseen answers, starting wide while there are few, its level moving when recent answers fall outside it. The time left is what answers like it still had to go at this point, so one past its usual time has more left, not none. Once 20 answers carry timelines, a model of moments, trained on points inside past answers, reads how far this one is by its steps, their pace and its todos.
- On a replay of 360 answers of a realistic shape, unseen: ranges held 80 % against the percentiles' 43 %, the interval score halved (2.23 against 4.55), the middle missed by ×1.64 against ×2.26, and the end it expects tightened from ×1.56 at the start to ×1.25 at three quarters. The same replay is a test: a change that scores worse fails it. On this machine's own 53 answers, most from before these fields, it beats the percentiles on every measure, but its ranges hold about half; they need answers with the new fields to calibrate.
- Haiku reads each message's size beside its kinds: scope, files, tests, research, deliverables and a guess of minutes, given numbers and labels of what answers here took before. Its instruction now says a message asking one thing is one part however many sentences it takes.
- Records keep the model, the effort, the message's length as a number, Haiku's reading of its size, and the answer's timeline; 2,000 are kept instead of 500. An interrupted answer is kept, marked, as at least as long as it ran, and never judged.
- Every session on the machine shares one history safely: an answer is saved merged with what other sessions saved meanwhile, by a versioned write, and a new message reads theirs in. Before, two sessions running at once could each write over the other's answers.
- The range drawn eases toward a new one over a few seconds, and the bar's fill never goes back.
- Accuracy says `80% ranges held 78% of 41` once the forecast speaks.
- `/lot-map-stats`: what the forecast learned from, how its ranges held, its opinions' weights, and a replay on this machine's answers against the percentiles.
- `/lot-map-export` and `/lot-map-import`: the history to and from another machine, by `lot-map-history.json` in the session's folder, only when run.
- `todoFirst`, off by default: one line in Claude's system prompt asking for the todo list before work of several steps. `todoEstimate`, off by default: a todo list's titles go to Haiku once, for the minutes left.

## 0.15.0-logs.6 (2026-12-09)

- Background tasks have their own place under the answer progress head, up to three and `+N more in background`, that newer calls never push out. A long one, a minute or more, has a bar like the answer's: time left against its usual time, `usual 28–34 min in solo`, a line and amber past it, `done in` or `failed after` in red for a few seconds after. A first run says it is learning; a server or a watcher says it keeps running, with no time left. A background subagent has one bar with its step, and its own steps leave the call bars. A task stopped by hand leaves at once.
- Command times are learned per project as well as everywhere: one project's thirty-minute suite no longer sets another's twenty seconds.
- The answer waits on its own background tasks of a kind that ends, a test suite, a build, a subagent: a thirty-minute suite counts toward the estimate, and starting one fixes the first estimate again. Not a server, another answer's task, or a Terminal panel command; and a call that only waits on a task, a monitor or a sleep, counts for nothing while the task runs. Servers and watchers are told from suites by their words until their tasks have ended, then by whether they ended or were stopped.
- When Claude replies before its tasks are done, the head says `replied in 0:42` and how many still run, and judges nothing until they report back. An answer reopened by a task's report has a follow-up's wrap-up left, instead of turning `longer than usual`.
- Past the usual time, a model step running no longer turns `longer than usual` into a few seconds left and back.
- `+N more running` under the four call bars.
- A background task stopped by hand, killed, or a Terminal panel command let go unread, keeps no time; a background subagent's time is now kept when its loop ends.

## 0.15.0-logs.5 (2026-12-09)

- Background tasks no longer hold up the estimate: the least an answer still needs counts only the calls it waits on, so a dev server's two hours in the background no longer read as two hours left. Their bars stay, marked `background`.
- Once an answer is done, its background tasks still running are said where the time was: `1 background task running`.
- "Run the tests and tell me" is one answer: when a background task the last answer started reports back and Claude takes up its result, that answer reopens, its estimate and cost go on, and it is kept once, to the end of the follow-up. A task of an older answer reopens nothing.
- Found by a sweep of some 46,000 combinations: todos marked done at the very start, or all done while the answer is still written, no longer read as `about 1 s left`; a pipeline run past where its course usually ends falls back to the kind's own times, `longer than usual` among them.
- A low end of a few seconds is left out: `about 15 s left`, not `about 1 s–15 s left`.

## 0.15.0-logs.4 (2026-12-09)

- At rest the answer progress head keeps its figures: the last answer (its kinds, time and cost, read back from the records after a restart), the session's estimated cost and today's answers and their cost, the fullest rate-limit window and the accuracy. The session's cost stands at the end of the cost line in every state.
- The fullest rate-limit window is always said where the account has one: quietly below 80 %, in the warning colour from it.
- Past the high end of an answer's first estimate, the bar marks where it ended with a line and fills the time past it in amber, or the deeper green once done, and the elapsed time says how far past it is.

## 0.15.0-logs.3 (2026-12-09)

- With no answer running, the answer progress bar is an empty dashed track that stands still, instead of the gliding segment that reads as something loading. The glide is kept for a message still being read.

## 0.15.0-logs.2 (2026-12-09)

- While Haiku is still reading a message the answer progress pane says `reading the message…`, and the answer's first estimate is fixed only once its kinds are known. Before, a first estimate taken from every answer could be fixed before Haiku answered, and an answer scored against it.
- A model step running has a bar of its own on the answer progress head, beside subagents and commands, against its model's usual step, and counts toward the least the answer still needs.

## 0.15.0-logs.1 (2026-12-09)

- An answer progress pane, opened beside the map at a session's start and with `/lot-map-progress`: how long the answer to your message will take, subagents and all, as a range of time left over a bar, with the newest rows under it. It rests on Claude's todo list first, then a pipeline's stages, then how long messages of the same kind took before, in the same project and then any; calls running now set the least it can be. Time waiting on you does not count.
- It learns: each answer that ends leaves a record of labels and numbers in the plugin's store, the last 500, so the estimates survive a restart. Haiku reads each message's kinds of work, through your own session, and a message of several parts is the sum of what each part costs; with `answerKinds: words` word lists read it instead and nothing is sent. Skills, workflows and commands listed in `pipelines` are estimated stage by stage from their earlier runs. The pane says how often its first estimate came within 30 %.
- Cost: the pane says what the answer has cost and will likely cost at the end, and a row's card what its model step, subagent or whole answer cost, as Claude Code estimates it at list prices, on a subscription, an Enterprise plan or Bedrock alike.
- Rate limits: Haiku is left alone while a rate-limit window is 90 % full and for ten minutes after it answers that it is limited or overloaded, and a window 80 % full is said on the pane. An answer that died on an API error leaves no record.
- An `Answer progress ↗` button beside `Work log ↗` in the map pane opens the answer progress again after it was closed.
- New options: `answerPane` (on), `answerKinds` (`haiku`), `pipelines`.

## 0.14.2-logs.6 (2026-12-08)

- The fork's features are on in a new install: `rowDetails` is on and `logRows` is `fill` by default. Set `rowDetails` off or `logRows` to `16` for upstream's behaviour.
- The `Work log ↗` button shows in every pane off the terminal, whatever `logRows` is: above the 16-row list, and on the editor's line of now beside the zoom buttons.

## 0.14.2-logs.5 (2026-12-03)

- A row pressed in the Work log opens its card in the card's own pane too, which Escape closes, as a row under the map does. The Work log keeps its list.

## 0.14.2-logs.4 (2026-12-03)

- A row pressed under the map opens its card in a pane of its own, opened with `closeOnEscape`, so Escape closes it in the desktop app: a card drawn inside a pane hears no Escape there. The card is drawn whole and its pane scrolls it; the floating card, its `…` and `View more ↗` are gone. The Work log keeps its card in the list's place.
- The `ui.key` hook of 0.14.2-logs.3 is gone: the desktop app never raises it. The fork loads on Claude Code before 2.1.334 again.

## 0.14.2-logs.3 (2026-12-03)

- Escape closes a row's card: the one floating over the map, in the map's pane, and the one in the Work log, in that pane. A row pressed gives its pane the keys, so the first Escape after it closes the card. With no card open Escape does as it did, handing the keys back to the prompt. Needs Claude Code 2.1.334 or later, the first this fork found with the `ui.key` event; an older Claude Code does not load the mod.

## 0.14.2-logs.2 (2026-12-01)

- A row's card lays out JSON as jq does: a call's input and any output that is a JSON object or array, or lines of them, two spaces an indent, keys blue, strings green, numbers orange, `true` and `false` purple, `null` and the marks between quiet. A string inside that holds JSON, as a tool's text often does, is opened too. JSON is laid out before a part is cut at its bound; a line cut there still draws, and anything else is drawn as it came.

## 0.14.2-logs.1 (2026-12-01)

Upstream 0.14.0 to 0.14.2 merged in, with this fork's changes kept: a background task stopped by hand closes its row, a task's id is read from the tools that start tasks alone (and still from a Terminal panel tab), a pasted notification is read for its id and status and none of its text, the outside audit's findings of 0.14.0 closed, and the rest listed under those versions below.

## 0.13.1-logs.1 (2026-12-01)

The local copy published as its own plugin, lot-map-logs, a fork of lot-map 0.13.1: the plugin, its marketplace and its state are named `lot-map-logs`, so it can stand beside upstream; the examples in its code and tests are generic. Everything else is `0.13.1-progress.13`.

## 0.13.1-progress.13 (local, 2026-12-01)

- The card floating over the map shows what fits it, from the top; where there is more, its last line is a quiet `…` and `View more ↗`, which opens the whole card in the log pane, where the pane scrolls it. Its `▲` and `▼` are gone.

## 0.13.1-progress.12 (local, 2026-12-01)

- Fixed: in the floating card a prompt and a response showed nothing. A markdown block in the card's clipped column was squeezed to no height; it is drawn in a box that does not shrink.
- The details of the newest 400 calls are kept, up from 150, so a long session's first prompts keep theirs.

## 0.13.1-progress.11 (local, 2026-12-01)

- A row pressed in the map's pane opens its card floating over the map and the list, a row in from each edge, with `▲` and `▼` paging its lines ten at a time and `✕ Close`; a row pressed in the log pane still opens its card there, in the list's place, drawn whole.

## 0.13.1-progress.10 (local, 2026-12-01)

- A second pane, Work log (its button above the list, or `/lot-map-log`), holds every row of the session alone, so its own scrolling, the wheel's and its scroll bar, is the list's. A row pressed in either pane opens its card there, drawn whole, the pane scrolling it.
- The map's pane is exactly as tall as it shows again and never scrolls: its list pages with `▲ newer`, `▼ older` and `↑ N newer`. The desktop app sends the wheel to a whole pane or to nothing, never to a part of one, so a list that scrolls alone under a map that stays cannot be had in one pane.
- The scroll readings kept in the store for a while are gone.

## 0.13.1-progress.9 (local, 2026-12-01)

- Above the docked list, `▲ newer` and `▼ older` page it ten rows at a time, and `↑ N newer` goes back to the newest: for a pointer with no wheel, and where the wheel cannot reach the list alone.

## 0.13.1-progress.8 (local, 2026-12-01)

- A card's prompt and response, and a model step's words, are drawn as markdown, as a reply is; a tool's input and output stay monospace.
- The row to spare is back: with a tree exactly as tall as the pane, the desktop app sends no `ui.scroll` at all, and nothing scrolls.

## 0.13.1-progress.7 (local, 2026-12-01)

- The docked pane's tree is exactly as tall as the pane again, so the pane itself never scrolls: only the list moves under the wheel.

## 0.13.1-progress.6 (local, 2026-12-01)

- The wheel moves the list alone: each scroll puts the pane back at its top, so the map and the foot never shift by the row the pane keeps to spare.
- A pressed row opens a card over the list, in the same pane, instead of a second pane: the row, when it ran, and what its call carried, its lines scrolled by the wheel while it is open, closed by `✕ Close`.
- A message's card holds its prompt and the response it got.

## 0.13.1-progress.5 (local, 2026-12-01)

- Fixed: the docked list did not scroll. Its tree was exactly as tall as the pane, so the wheel had nothing to move and the engine sent no `ui.scroll`; the tree is now one empty row taller, the hook keeps the window still and moves the list. The list scrolls until its oldest rows stand near its top.

## 0.13.1-progress.4 (local, 2026-12-01)

- The hover card with a row's date and time is gone: a row lights under the pointer, and its times are in the pane a press opens.
- Past 999 % the foot's figure says how many times the usual a run has taken, four characters at most (`×12.4`, `×123`, `×1.2k`), drawn smaller past three; the name is cut to the room the words at its right leave it, so nothing overlaps however long a run goes.
- For a while: a reading of the docked pane and of each scroll is kept in the store (`debugPane`, `debugScroll`), to find why the list does not scroll.

## 0.13.1-progress.3 (local, 2026-12-01)

- The foot is in the rows' monospace, the call's name bold, never italic: `opus 5.5 · step 1`.
- A run still going past its usual time is amber, not red; once done, what it took past its usual is the done green a shade deeper, on the ribbon, at the foot and in the row's `+2.1 s`. Red is for what failed alone.
- On the desktop a row lights under the pointer, and its date and time float over its right end in a small card instead of a line pushed into the list.
- Off the terminal every row's time takes one width, and a row with no ribbon keeps its place, so the columns line up.
- With `rowDetails` on (off by default), pressing a row opens a pane of its own, scrolling, closed by Escape or its button, with what the call carried: a tool's input and its answer, the person's message, a model step's words and the tools it called, the answer. Held in the module's memory for the session alone, the newest 150 calls, each part cut at 20,000 characters; never in the session's state or the store.
- With `logRows` on `fill`, any docked pane lists every row and scrolls them itself, a short one too: before, a pane lot-map guessed too short for more than 16 rows kept 16 and did not scroll.

## 0.13.1-progress.2 (local, 2026-12-01)

Silk: progress for every call, a foot that says how a command ended, and a docked list that keeps every row and scrolls. Not from upstream.

- Every call with a key has progress, not only a shell command: a tool by its name (`tool:Read`, `tool:mcp__github__get_issue`), a subagent by its type (`agent:code-reviewer`), a model step by its model, a compaction, and a whole answer from the person's message to it (`turn`). Only a call that ran to its end keeps its time; a failed or interrupted one keeps nothing. Still never a command's text, a path or a URL.
- Off the terminal, a row with a key ends in a slim ribbon: gold while it runs (once it has run a second), gliding on a first run; green once done; green then red past a tick at its usual time when it took longer, with `+2.1 s` in red after its time; red and cut where it failed, with ` ✕ 2` for a shell command's exit code; grey where an interrupted turn stopped it.
- On the desktop, hovering a row shows a line under it with its date and time on the machine's clock and zone: `Tue, Dec 1, 2026 · 11:42:07 AM – 11:48:19 AM GMT+8 · usual 6.5 s`.
- Off the terminal the foot is Silk: the call's name in italic serif, a large figure and a wide gold ribbon. Past the usual time the figure goes past 100 in red and a tick marks the usual time. For five seconds after a shell command ends it says `done in 6:12`, or `done in 7:12 · 0:42 longer than usual`; a failure says `failed at 2:44 · exit 1` and stays until the next shell command starts; an interrupted one says `stopped at 3:32 · interrupted`. The terminal keeps the glyph bar.
- With `logRows` on `fill`, the docked pane keeps every row of the session (500 at most, up from 80), each on its own, folding none; the wheel scrolls the list alone while the map and the foot stay, and `↑ 12 newer` at its top goes back to the newest.

## 0.13.1-progress.1 (local, 2026-12-01)

A local copy of 0.13.1 with progress for shell commands. Not from upstream.

- A shell command that ran before fills the Shell station's outer ring as it goes, against the median of its last five runs, stopping just short of full until it answers; past its usual time the ring is full, in the accent colour. A command not seen before keeps the ten-minute hand.
- At the foot of the pane, under everything, a wide bar of large glyphs (`█` done, `░` to go) for the shell command running now, spanning the pane, with a line above it naming the command and saying `2:14 / 6:30 · 34%`. Before a command's first run a block sweeps the track and the line says "running 0:12". Gone when no shell command runs.
- Its row says `2:14/6:30` in place of "running"; before its first run, "running 0:12".
- A command typed into the Terminal panel stays open on the map while its tab says a command runs.
- Runs are kept under a command's program and the words that pick what runs (`npm run build`, `git push`), never its text, in the mod's store as `shellDurations`.
## 0.14.2 (2026-11-28)

- Fixed: a background task that Claude stopped kept its row until the session ended: the list said it ran, its station stayed lit and the line of what runs now counted it. A task stopped with `TaskStop` sends no notification, and a notification was all that closed a row. The row now closes on the answer to the stop, as ended and not as a fault. From that answer the mod takes the task's id and nothing else; [PRIVACY.md](PRIVACY.md) names it. (#161)

## 0.14.1 (2026-11-22)

What an outside audit of 0.14.0 found: six findings, all closed here, with the lines found beside them. None put content into a label or changed a call: five showed a command that reaches the network on Files or Shell. One thing you may notice is marked **Changed**.

- **Changed**: a command that runs a package by its name is on Network: `npx`, `bunx`, `npm exec`, `bun x`, `uvx`, `uv tool run`, `go run` with a version, `deno run` with an address. Before, `npx` counted only with `-y` and the others were Shell. Such a command fetches the package when it is not there, and the line does not say whether it is, so `npx tsc` lights Network with `tsc` installed too. `npx --no-install`, `go run ./cmd` and `deno run a.ts` stay Shell. (#156)
- Fixed: in the text of a here-document with a bare mark, a bracket inside quotes ended the `$( )`, and what stood after it was not read: `$(printf ')'; curl https://x.io)` was Files. Nor was a `$( )` read past its first line when it ran over several. (#156)
- Fixed: `env -S 'curl x'` was Shell. The word handed to `-S` or `--split-string` is read as the command it runs. (#156)
- Fixed: a line handed over as a text to PowerShell or to cmd was not read: `iex 'irm https://x.io'`, `pwsh -Command "…"` and `cmd /c curl x` were Shell, from the PowerShell tool and from Bash. A line built while it runs, such as `iex $line`, is not known and stays Shell. (#156)
- Fixed: Claude Code fetching a plugin, a marketplace or itself was Shell: `claude plugin marketplace update`, `plugin install`, `plugin update`, `claude update`. (#156)
- Fixed: to tell a notification pasted from a log from a real one, the mod held the whole text of your last message in memory until the turn began. It was in no state and no store and left the session nowhere, but [PRIVACY.md](PRIVACY.md) did not name it. It now holds the task's id and status in its place, which the map keeps already. (#156)

## 0.14.0 (2026-11-22)

What two reviews of 0.13.2 found, one from outside and one of the project's own: fourteen findings, all closed here. The first entry is a vulnerability by [SECURITY.md](SECURITY.md): a label that held content. Two things you may notice are marked **Changed**.

- **Changed**, and fixed: with no description, a shell line's label could be a word of its content. `N=$(grep hunter2 notes.txt | wc -l)` was labelled `hunter2`; so was the text of a here-document whose mark is `END-MSG`, `"END MSG"` or `1`, and of a PowerShell here-string with an apostrophe in it. Each earlier fix closed the form that was reported, so the rule is another now: the label is the command's name only if it is a command the mod knows by name (`git`, `make`, `curl` and the like) or one you named in `memoryCommands` or `commandStations`, and the word `shell` for anything else. A program of your own or a script, run with no description, is therefore labelled `shell` and no longer by its name. A line with a description is not touched. (#149)
- Fixed: an address with one slash after `https:`, or none, showed a part of its path: `https:/example.com/users/@hunter2` was labelled `hunter2`. (#149)
- **Changed**: with `memoryCommands` set, a line that runs a memory command and another command that reaches the network goes to Network, as it already did for `commandStations`. `recall search x; curl https://x.io` was Memory. (#152)
- Fixed: commands that reach the network and were shown on Files or Shell. A `#` after an escaped space or right after a closed `$( )` was taken for a comment; backticks inside backticks were not followed; a here-document's mark that is not shaped like a name (`EOF-1`, `E"O"F`) hid every line after it; a comment after `;`, a line joined by a backslash and a shift in `$[ ]` or in a quoted `$(( ))` misled the search for marks; a function's body was not read; `env --unset` and the long flags of `sudo`, `timeout` and `nice` were not known to take a word; an assignment after `if`, `{`, `!` or `do` stood for the command. A line longer than the 8,000 characters read is no longer shown as Files. (#150)
- Fixed: a PowerShell script block was not read: `gci | % { irm https://x.io }` was Files. (#150)
- Fixed: a here-document in backticks hid the lines after it when the backticks closed on its own line; and the text of a here-document with a bare mark, `<<EOF` and not `<<'EOF'`, was not read for what the shell runs in it: `cat > .env <<EOF` with `TOKEN=$(curl …)` was Files. (#153)
- Fixed: the board grew without end when a tool that is not Claude Code's answered with a field named `backgroundTaskId`: each call left a row that nothing closes, and the word from that field was kept in the session's state. Only the tools that start background work are read for a task now, and the board keeps the newest forty tasks still going. (#151)
- Fixed: a line of nothing but brackets, 7,800 characters, took 60 ms to read on the machine it was measured on; under 5 ms now. (#151)
- Fixed: the terminal picture's budget of 450 KB a second held the loop's frames only. Each drawing of the pane sent a frame past it, so a burst of calls could make the picture go away in kitty again. A drawing that comes too soon keeps the frame on show, and the loop sends the new one when it may. (#153)

## 0.13.2 (2026-11-22)

Fixes only. The first two come from a second outside review, of 0.13.1.

- Fixed: the text of a commit message was read as commands, since 0.13.0. Claude Code writes a commit as `git commit -m "$(cat <<'EOF' … EOF)"`, and a here-document inside `"$( )"` or backticks was not taken for one: a message with `(curl timeout)`, with `` `wget` `` or with a line beginning with `curl` lit Network. No label held the message. (#146)
- Fixed: `>|` was cut as a pipe, so with no description `>|SECRET make` was labelled `SECRET`, the file's name, and not `make`. It is a redirection now. (#146)
- Fixed: a call still running left the map once forty more calls had begun, while its row still said it ran: a background task's station went to rest, and the core with it. Both maps and the terminal picture now keep every running call. (#144)
- Fixed: in kitty the terminal picture went away now and then while the map moved. It is how much is sent in a second that counts: above some 530 to 630 KB a second kitty 0.50 stops showing the picture, and the picture sent about 660. It is now 460 by 430 pixels, two thirds of the size it was and less sharp, in every terminal, and a frame waits long enough for no second to send more than 450 KB. [PRINCIPLES.md](PRINCIPLES.md) has the eight measurements. (#145, #110)
- [SECURITY.md](SECURITY.md) counts a tool call held back as a vulnerability: the mod names a call before the call runs. (#146)

## 0.13.1 (2026-11-21)

- Vietnamese labels: `language` takes `vi`. The terminal picture's fonts get the two letters its station names need, `ạ` and `ỹ`, and the braille map lets through the letters Vietnamese writes with. Contributed by dung997tb. (#141)

## 0.13.0 (2026-11-21)

All but the new option come from a security review of 0.12.1. The first is a vulnerability by [SECURITY.md](SECURITY.md): a label that held content.

- Fixed: when Claude wrote no description for a shell line, the label was the first word of its first command, and that word could be a value. In PowerShell `$token = "ghp_…"; Invoke-RestMethod …` was labelled `ghp_…`, and `$env:KEY="…"`, `$h = @{…}` and a JSON body did the same; in the shell `<<<"…" gh auth login` and `TOKEN[0]=… ./deploy.sh` did. A command now begins past the assignments and the redirections before it, in PowerShell what is kept in a variable is the command only when it is a bare name, and a label that is not shaped like a name is the word `shell`. A line with a description was never touched by this. (#135)
- Fixed: an address with a backslash was shown with the wrong host. `https://attacker.example\@github.com/x` read `github.com`, while a browser goes to `attacker.example`; the label is `attacker.example` now. (#135)
- Fixed: a short command line could hold its tool call for seconds. A `find` with one `-exec` inside another and no `\;` between them was read twice as long with each one more: nineteen deep, 250 characters, held the call for six seconds. Each `-exec` is read once now, and one line follows at most 256 commands run by other commands; a line with more is read no further and shown at Shell. Nineteen deep takes about a millisecond. (#136)
- Fixed: a `<<` inside quotes or a comment hid the lines after it, so `grep -n "std::cout << value" src/main.cpp` with `curl` on the next line was Files; it is Network. And a line of many `<<` cost the square of its length: 8,000 characters took half a second and 48,000 six; both take 8 ms. Here-documents are found in one pass now, outside quotes and comments. `bash -s 2>&1 <<EOF` is read as a shell with no script, so what it runs is seen. (#137)
- New option `commandStations`: put a shell command on a station of your choice, each as `command=station`, with the stations `serverStations` takes. A name counts as it does in `memoryCommands` and is found wherever a command is, behind `sudo`, in `bash -c`, in a container. The command stays where you put it whatever its own name says; another command on the line that reaches the network still takes the line to Network; Memory wins when a command is in both. None is set by default. Contributed by lizhuojunx86. (#103, #111)
- A label loses every character that takes no room and changes how the rest reads: the zero-width space, the soft hyphen, U+061C and the separators of lines and paragraphs went through before. The zero-width joiner and non-joiner stay, for emoji of several parts and the scripts written with them. A label is cut by whole characters, so no cut leaves half an emoji. The core's name and the model's name are cleaned the same way. (#138)
- Fixed: a message that began like a background task's notification, pasted from a log, was taken for one: it got no row, and the task named in it was closed. (#138)
- PRINCIPLES.md: the limit on followed commands and what a nested line and a line of here-document marks cost, beside the other costs of reading a line. (#136, #137)
- Inside: the test of principle 2 reads shell lines with no description; a test of principle 4 holds the time a nested line keeps its call; the test of a long line's cost takes the middle of five readings. (#135, #136, #138)

## 0.12.1 (2026-11-20)

- Fixed: a `case` was not read by its branches. The `|` of a pattern cut it in two, so `case x in a|b) ls;; *) cat f;; esac` got the label `b)` at the Shell station, and a command on the line of the `case` itself was not read at all. A pattern is now read to its bracket and is no command, and what each branch runs is: that line is `ls` at Files. A network command in a branch shows as Network, as before. (#132)
- Fixed: a line that begins with a word of the shell which only sets something went to Shell: `local x=1; ls`, `unset X; ls`, `pushd d; ls; popd`. `local`, `declare`, `typeset`, `readonly`, `unset`, `shopt`, `umask`, `pushd`, `popd` and `wait` now say nothing either way, as `export` and `cd` did, so these are Files. `source`, `.`, `eval`, `trap` and `alias` stay Shell's. (#130)
- The six on-off options are read one way: `true`, `false`, or either word as a string, as a settings file written by hand may hold it; anything else keeps the default. Before, `guardedHooks` took the string `'false'`, `openAtStart` did not, and `hookRecords`, `hookReasons`, `subagentNames` and `contextCost` took no string. Set through `claude plugin configure` nothing changes. (#130)
- README: the title is Lot Map for Claude Code, and it links a [page that plays the map in the browser](https://alexeyw.github.io/lot-map/) on the mod's own code. (#129)
- Inside: the check holds the seven stills of [docs/options.md](docs/options.md) against what the mod paints now, pixel by pixel, so a change to the drawing that leaves a picture behind fails; `background-transparent.png` is painted again for it, laid over its colour by the script and not by ffmpeg; the tests name `console`, and the validator's seven warnings are gone. (#130, #131)

## 0.12.0 (2026-11-19)

- New option `openAtStart`: with `false` the pane stays closed when a session starts and opens on `/lot-map` alone. The map is kept from the session's first call all the same, so it is whole when it is opened. `true`, as before, stays the default. Suggested by Thombutter. (#116, #117)
- The terminal picture is back in iTerm2, from iTerm2 3.7.8 on. iTerm2 3.7.7 kept every picture it was sent, so since 0.9.0 the mod drew none there; iTerm2 fixed that on its side. Measured in 3.7.8: 1466 frames in four and a half minutes left its memory between 327 and 351 MB. An earlier iTerm2, or one that does not give its version, keeps the rows and a line that says why. For this the mod reads `TERM_PROGRAM_VERSION` or `LC_TERMINAL_VERSION`, which PRIVACY.md names. Confirmed over a day of use by castigator. (#81, #118)
- A time of an hour or more reads in hours and minutes: `1 h 5 min` where it read `65 min 0 s`, and `24 h 0 min` for a task that ran a day. Under an hour nothing changes. (#121)
- Fixed: the list of a bash array was read as a command, so `arr=(a b c); ls` got the label `b` at the Shell station. The list is now read to its closing bracket and is no part of the command; a command run inside it, or kept in it to be run later, still shows as Network. (#124)
- A new page, [docs/options.md](docs/options.md), shows the options that change what you see with a picture of each value, and `motion` as two GIFs. `scripts/option-pictures.mjs` paints the map's pictures with the mod's own code. (#126)
- PRINCIPLES.md: what `contextWindow` set to `compaction` costs (15 ms at a session's first step with 34k tokens in the context; a long session is not measured), that with `guardedHooks` off the window is read again only on a change of model, and that the terminal picture's share of a processor core is the measuring machine's. (#122)
- Inside: the surface check lists what each engine call is given first, so a call that asks for more than it did changes `scripts/surface.txt` (the `breakdown` of `contextWindow` had not), it reads every file of `hooks/`, and it runs under `TERM=linux`; two more tests of the principles; `hooks/raster.ts` is three files, `scene.ts`, `raster.ts` and `png.ts`; three more tests have the time they take on a slow runner. (#119, #120, #123, #125)

## 0.11.0 (2026-11-19)

- New option `contextWindow`: with `compaction` the ring and its percentage measure the context against the auto-compact window, such as one set with `autoCompactWindow`, where it is smaller than the model's; at 450k tokens of a 1M model with compaction at 600k it reads 75%, not 45%. `model`, as before, stays the default. For this the mod asks Claude Code how the context divides up, at a session's first model step and again after a compaction or a change of model, and takes only the window's size from the answer; PRIVACY.md says so. Contributed by philarete173. (#97, #101)
- New option `logRows`: with `fill`, in the desktop app's docked pane the list under the map takes the rows the pane has left below the map. The oldest rows that do not fit are cut off at the bottom, above the calls still running. `16`, as before, stays the default; a terminal, the editor and the mobile app keep 16. Contributed by philarete173. (#98, #102)
- `contextCost`: each station's sum is on every drawing of the map, where it was on the desktop map alone: VS Code's map and the terminal picture show `9 · 180k`, the braille map writes it after the count, `Files 9 +180k`, and a terminal that shows the rows alone has it in its line of counts. The braille map draws the sums for every station or for none: where its grid has no room for them all, the names stay whole and the rows keep their figures. Contributed by Obsessi0n. (#80, #105)
- Fixed: the terminal picture was painted up to thirty times a second, and in kitty none of those frames reached the screen while the map moved; the picture came back only when everything stood still. It now gets a frame five times a second, and each is shown: measured in kitty 0.50 on macOS, of twenty shots of the window taken while a command ran, none showed a map at 33 ms a frame and all twenty did at 200 ms. That is about a tenth of a processor core where it was six tenths. Why the quicker frames are not shown is not known. (#109, #110)
- Fixed: a row's time could show a part as large as the next unit: `1 min 60 s`, `60.0 s`, `1000 ms`. A time is now rounded before its unit is chosen, so 119.5 seconds reads `2 min 0 s`; a time exactly on half a tenth rounds up, so 1150 ms reads `1.2 s`. Contributed by Shyam-Makwana. (#112)
- Fixed: a command that ends a subshell was read with the closing bracket on its name, so `(cd sub; ls)` lit Shell where `cd sub && ls` lights Files, and `(ls)` got the label `ls)`. Contributed by Shyam-Makwana. (#113)
- README: the options are in four groups, how it looks, what it shows, memory and servers, in a terminal only; the Install section says what to do about the notices on a Team or Enterprise login; two more examples of `claude plugin configure`, with every value written as a string. (#106)
- The pull request form asks whose code it is: that the author wrote the change, and where anything copied comes from and under which licence. (#104)
- Inside: the check runs a second time on the newest Claude Code, on every pull request and once a day, and blocks no merge; two tests that ran close to the test kit's five seconds have the time they take. (#107, #108)

## 0.10.0 (2026-11-18)

- New option `serverStations`: put an MCP server's tools on a station of your choice, each as `server=station`, with `files`, `shell`, `web`, `browser`, `agents`, `skills` or `you`. The row still reads `server: tool`. Memory keeps `memoryServers`, which wins if a server is in both. Contributed by arandevcode. (#55, #86)
- New option `paneBackground`: `transparent` takes the pane's grey away in a terminal, so the terminal shows behind the map and the rows alike, wallpaper and blur included; a colour as `#rrggbb` paints the pane in it. `theme`, Claude Code's own, stays the default. Contributed by Wesley-Gomes. (#87, #88)
- New option `guardedHooks`, on by default. On a Team or Enterprise login an organisation's guard keeps mods away from five events, and the transcript got notices like `lot-map: its classic.PreToolUse hook was skipped`. Turned off, the mod adds no hook on them. The map then loses the Hooks station, the records a hook adds, the row of a typed slash command and the mark of a compaction; a call a hook refused still gets its `✕`, as a failed call and not as a blocked one. Reported by arandevcode and kjbrick, tested on a Team login by whermeling. (#54, #89, #91)
- Fixed: in the desktop app a session can start before a surface is attached, and the transcript then got a `no-surface` line from the mod. The pane is opened at the start only where a surface is attached, and again when one joins. Described by kjbrick. (#54, #90)
- Fixed: a `|`, `;` or `&&` inside quotes parted a shell command in two, so `grep -E "ssh|curl" log.txt` lit Shell and `git commit -m "fix: retry; curl fallback"` lit Network. A line is now read in one pass that knows which quotes it is in. With it, a single `&` ends a command, a comment is no command, a backslash at a line's end joins two lines, and a command inside `$(…)` or backticks counts inside double quotes and not inside single ones. (#92)
- Shell commands land on the right station more often: a here-document handed to a shell (`bash <<EOF`) is read as that shell's script, and `docker exec`, `docker run` and the same two under `docker compose` are read by the command they run in the container. (#94)
- The ids of calls a hook refused, which the mod remembers until each call comes by, are held to the newest 64. (#93)
- README: the list of what the braille map leaves out has one more line, a subagent's call leaving from the Agents station; in braille every call flies from the centre. (#95)
- Inside: a test holds an inventory of everything the first drawing shows against the braille map, and the check holds the README's list to it; `hooks/register.tsx` keeps the hooks, and the board, the pane and the sums of `contextCost` have files of their own. (#95, #96)

## 0.9.0 (2026-11-16)

- Fixed: in iTerm2, `terminalView: picture` made iTerm2's memory grow without limit. iTerm2 keeps every picture it is sent until its tab is closed: measured in iTerm2 3.7.7, a moving map took about 2 MB a frame, 17 GB in five minutes. In iTerm2 the picture is now off and a line above the rows says so; `braille` gives the map there. kitty, Ghostty and other terminals keep the picture. For this the mod reads `TERM_PROGRAM` and `LC_TERMINAL`, which PRIVACY.md names. Reported by castigator. (#81, #82)
- New option `contextCost`, off by default: a call's row says about how many tokens the context grew by with its answer, after its time (`85 ms +42k`), and the desktop map adds each station's sum to its count (`9 · 180k`). An estimate, shown one step late: the growth also holds the model's own words and what hooks added. Two or three calls in one step share it evenly, marked `~`; more get no figure. Contributed by Obsessi0n. (#80, #83)
- A running row has a colour of its own, the theme's blue. It was in Claude's colour, which on a light theme stands next to the colour of a failed row, and a running call read as a failed one. The demo and the pictures in `docs/` show it. (#77)
- SECURITY.md and README: two sentences set right. Contributed by lunar-me. (#78, #79)

## 0.8.0 (2026-11-14)

- New terminal view, `terminalView: braille`: the map above the rows in braille dots and letters, for a terminal that shows no pictures, such as Windows Terminal. With `background` on `solid` it stands on its own ground and reads in any pane. `text` stays the default. Contributed by Obsessi0n. (#52, #68)
- New option `subagentNames`, off by default: a subagent's model step says which subagent it is, by the few words it was started with, up to 40 characters. With it on, the calls of two subagents never share a folded row. (#70, #71)
- Fixed: a call still running, such as a background task, was pushed out of the list by sixteen newer rows while its station still beat on the map. It stays as the last row until it ends. Such rows take half the list at most; with more still running, the last is marked `+22` for the rest. (#72)
- Shell commands land on the right station more often. A command inside `for … do`, `if … then`, `while`, `!` or `{ … }`, a line handed to `bash -c` or `eval`, and a command behind `watch` are read as the command itself. The text of a here-document is no longer read as commands, so a file written through one shows as Files. (#73)
- More commands are known to reach the network: `kubectl`, `aws`, `gcloud`, `az`, `nmap`, HTTPie, `pip3.12`, bare `yarn`, `bun i`, and subcommands of `svn`, `hg`, `terraform`, `helm`, `deno`, `openssl` and `git`. (#73)
- A command line is read up to its first 8,000 characters. Naming a call whose command is a 19,000-character script takes 0.4 ms where it took 15. (#73)
- More built-in tools that lit Shell land by what they are for: an MCP server's resources on Memory or Network by their server, code intelligence on Files, what agents hand to each other on Agents, designs and published plugins on Network. Each label is the tool's name. Contributed by anand-krishanu. (#66)
- PRINCIPLES.md: the terminal picture's frame has a cost test and its figures. A frame takes 19 to 20 ms with the map at work, which the page names as the one cost that is not small. (#74)
- README: its opening says what local means: the mod sends nothing anywhere, and it is handed each call whole and takes names from it. PRIVACY.md says what `subagentNames` adds. (#74, #71)

## 0.7.0 (2026-11-13)

- In VS Code the line of now has three buttons. **Zoom out** and **Zoom in** draw the map at one of six widths, and **Hide map** folds the pane to one line; what you chose is kept for the next session. The desktop app and the terminal are as they were. Contributed by 5m0k3. (#57, #59)
- The terminal picture follows the terminal: with `theme` on `auto` it is light on a light terminal that sets `COLORFGBG` (iTerm2, rxvt, Konsole), where it used to be dark on white. Where nothing says, it stays dark. Contributed by jwechsler. (#49)
- Fixed in a terminal: the line of now had no colour of its own and was black on Claude Code's dark pane under a light profile. It takes the theme's text colour. (#58)
- Built-in tools that lit Shell land by what they are for: the task list, plan mode and notifications on You, schedules and routines on Agents, the skill and plugin catalogue on Skills, an artifact's comments and data and Claude Projects on Network. Each label is the tool's name. Contributed by anand-krishanu. (#60)
- The browser reached from a cloud session linked to your computer lights Browser, where it lit Network. Contributed by anand-krishanu. (#50)
- README: the terminal picture needs Claude Code to draw in fullscreen, and how to turn that on; a section on the VS Code pane. (#58, #59)
- New page, [PRINCIPLES.md](PRINCIPLES.md): six things the mod holds to, the test or check behind each, and what was measured. (#61)
- PRIVACY.md and the README said a shell command's and a subagent's label may be the short description the model wrote; a monitor's is too, and they now say so. PRIVACY.md also has a paragraph on `COLORFGBG` and a line on the two values the VS Code pane keeps. (#61, #49, #59)
- Inside: the check on every pull request also holds the mod to the list of what it hooks and calls, `scripts/surface.txt`; the marketplace has a description; the bug form asks whether the reporter will send a fix. (#61, #62, #63)

## 0.6.0 (2026-11-12)

- The rows under the map are one line each. A row used to be one string and wrapped when its label was long, so the rows slid sideways and changed height while the work went on. Now the words are cut at the pane's edge and the time stands in a column at the right. (#46)
- A row with a long label has a `▸`: press it to read the row whole, and again to close it. One row is open at a time.
- What took no time, such as a message arriving, shows a dash in the time column, and the answer's row shows how long the whole turn took.
- The line of now says only what runs. In a terminal it also has the context percentage and the model at its right; beside the drawing it leaves them to the drawing. The model on that line was contributed by gandharvahardikar. (#41)
- New option `textSize`: `caption`, `footnote` or `body` for the rows under the map.
- New option `terminalView`: with `picture`, a terminal that shows pictures (iTerm2 3.5 and later, kitty, Ghostty) gets the map itself above the rows, painted by the mod from the same drawing as the desktop app's. Off by default. `cellShape` fits the picture to the terminal's cells. Contributed by buddyatkins. (#33)
- New option `motion`: with `reduced`, nothing on the map flies, spreads or spins; a call still lights its station and its spoke, and what changes only fades. (#40)
- The Russian line for when nothing runs is shorter: "Ожидание".
- The demo and the screenshots are made again with the new rows.
- README: the install in two steps, for when Claude Code answers that the plugin is not found in any marketplace; and what a search is called on the map. (#44, #39)
- Inside: `hooks/map.ts` is split into `setup`, `palette`, `classify`, `draw` and `feed`, and still hands the same names on; a check validates and tests every pull request and every push to `main` and `next`. (#45, #35, #43)

## 0.5.3 (2026-11-12)

- Portuguese labels: `language` takes `pt`. Contributed by Obsessi0n. (#31)
- A shell command behind `sudo`, `env`, `time`, `timeout`, `nohup`, `nice`, `xargs`, `command` or `exec` is read as the command it runs: `sudo curl` lights Network, where it used to light Shell.
- Fixed: `find … -exec curl` lit Files, the station for commands that work on files and nothing else. `find` with `-exec` is now read by the command it runs.
- More commands light Network: `git -C dir push`, `python -m pip install`, `uv`, `pipx`, `poetry`, `pnpm dlx`, `npx -y`, `docker compose pull`, `go get`, `apt install`.
- `rm` and `rmdir` light Files.
- Fixed: a typed slash command could drop the row of a background task still running, once more than 80 rows had passed since it began.
- Control characters are taken out of a typed slash command's name, as out of every other label.
- An MCP tool's name with doubled underscores reads with single spaces.

## 0.5.2 (2026-11-12)

- Fixed: for a web address with an IPv6 host and an `@` in its path or query, the label could show the text after the `@` instead of the host: `https://[::1]/x?tok=@secret` was drawn as `secret`. It now shows `[::1]`, and `[::1]:8080` keeps its port. Contributed by markedwardcampos. (#29)

## 0.5.1 (2026-11-11)

- The MP4 copy of the demo is back at `docs/demo.mp4`, where links from outside point; it was removed in 0.3.9. The README links to it again.

## 0.5.0 (2026-11-11)

- Back on the Hooks station: the rows for a hook that asked for permission and for a check that took a moment. They went in 0.4.0, when the hook that sees them was removed for a plugin catalogue's rules; that catalogue takes mods only from organizations it has verified, so the hook is back as it was in 0.3.9.
- The README and the privacy page say what that hook does: it reads what settings hooks decided and hands the decision on unchanged.

## 0.4.2 (2026-11-11)

- A privacy page, [PRIVACY.md](PRIVACY.md): what the mod is handed, what it keeps and what it does not do. `plugin.json` links to it. The map itself is unchanged.

## 0.4.1 (2026-11-11)

- More for a plugin catalogue's listing: a support link to this repository's issues, and keywords. The map itself is unchanged.

## 0.4.0 (2026-11-11)

- The mod no longer has a hook on permission checks. A settings hook's refusal is read from the error the refused call returns, so a refused call and the hook that stopped it still show, with the first line of the reason when `hookReasons` is on.
- Gone with that hook: the rows for a hook that asked for permission and for a check that took a moment.
- The README says what each of the mod's hooks does.

## 0.3.9 (2026-11-11)

- What a plugin catalogue shows about the mod: an icon, the author, and links to this repository. The map itself is unchanged.
- The MP4 copy of the demo is no longer in the repository; the GIF in the README shows the same session.

## 0.3.8 (2026-11-11)

- Italian labels: `language` takes `it`. Contributed by kesi26. (#20)

## 0.3.7 (2026-11-11)

- Background work stays on the map until it ends: a command sent to the background, a monitor, a background subagent or a workflow keeps its row open, and the row closes when the task reports back. A task that failed leaves a fault on its station. (#17)
- A background task's report is no longer drawn as a new message of yours.
- Monitor has its own label on the Shell station.

## 0.3.6 (2026-11-11)

- New option `colors`: colours of your own, by name, as `name=#rrggbb`. (#15)

## 0.3.5 (2026-11-11)

- The route is softer on a light surface, and each leg fades by itself: it stays for 40 seconds and fades over 20. (#14)

## 0.3.4 (2026-11-11)

- The PowerShell tool is read the same way as Bash, with PowerShell's own command names. (#13)
- A quoted path with a space is read as one word, and a Windows program is read by its name: `CURL.EXE` is `curl`.

## 0.3.3 (2026-11-11)

- Windows paths with backslashes are read: the label of a file, the memory folders and the names of commands. Contributed by davidkinsler. (#11)

## 0.3.2 (2026-11-11)

- New option `background`: with `transparent` the map leaves its ground out and the surface shows through. (#10)

## 0.3.1 (2026-11-11)

- Fixed: a password in a web address could reach a label when the address was written in an unusual way. An address that can be read two ways now shows only its scheme. (#6)
- A hook's refusal shows the name of the tool it stopped; its first line shows only with the new option `hookReasons`.
- The word after a memory command shows only if it is listed in the new option `memorySubcommands`.
- A name in `memoryCommands` counts when it is the command itself or begins with it and `-`, `_` or `.`.
- More commands light Network: `rsync`, `nc`, `sftp`, `npm install`, `docker pull` and the like, also inside `$(…)`.
- Control characters are taken out of every label.

## 0.3.0 (2026-11-10)

- New option `layout`: `you-bottom` turns the ring so that you are at the bottom and the network at the top.

## 0.2.0 (2026-11-10)

- The route: a thin line joins the last stations in order.
- Spokes wear in with use, and two clock hands grow around a station while a call runs.
- Memory has a colour of its own; what a hook brought unasked is drawn and counted apart.
- A ring around the centre shows how full the context window is.
- A change of model rings at the centre and gets a row of its own.
- Subagents circle the Agents station.
- Calls that start together fly side by side; a fault leaves a dot until the next message; finished calls at one station fold into one row.
- A light palette and the option `theme`; with `auto` the map follows a light or a dark surface by itself.

## 0.1.0 (2026-11-09)

- The first version: a pane beside the chat with ten stations that light up as memory, files, shell, the network, the model, agents, skills and hooks are used.
- Labels in English, Russian, Spanish, French and German.
