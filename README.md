# Lot Map Logs for Claude Code

`lot-map-logs` is a fork of [lot-map](https://github.com/alexeyw/lot-map) by Aleksei Volodin: a live map of Claude Code's work, in a pane beside the chat. Every tool call, model step, hook and skill sends a pulse from the centre to its station, so you see memory, files, shell, web and agents at work instead of reading a list of commands. This fork adds progress for every call, a log of the whole session that scrolls, a card for each row with what its call carried, and a pane that says how long the answer to your message will take and what it costs, learned from the answers before it.

It runs on your machine. The one thing it sends anywhere is each message you type, to Haiku through your own session, to read what kind of work it asks for; set `answerKinds` to `words` and it sends nothing. Local does not mean blind: like any mod that follows tool calls it is handed each call whole. Out of the box it also holds what each call carried (`rowDetails`, on by default), in memory, for the session; with it off it takes names and nothing else. [What it reads and keeps](PRIVACY.md), and [the checks that hold it to that](PRINCIPLES.md).

It follows upstream: this is lot-map 0.14.2 with the fork's changes on top. Everything about the map itself below is upstream's and still holds.

## What this fork adds

### Progress for every call

Each kind of call learns its usual time, the median of its last five runs that finished: a shell command by its program and the words that pick what runs (`npm run build`, `git push`), a tool by its name, a subagent by its type, a model step by its model, a whole answer from your message to it. Failed and stopped runs are not counted.

A row with a usual time ends in a slim ribbon, and the station lights a ring that fills the same way:

| Ribbon | Means |
| --- | --- |
| gold, filling | running, against its usual time |
| gold, gliding | running, and never run before: no usual time yet |
| amber stripes past a tick | still running, past its usual time |
| green | done, on time |
| green, then muted amber stripes past a tick | done, but it took longer than usual; the row says by how much (`+2.1 s`) |
| red, cut off | failed where it stopped; a shell command's row adds its exit code (` ✕ 2`) |
| grey | stopped by an interrupted turn |

### A footer

At the foot of the map pane, for what runs now, the answer progress's head: the time left in large type (`About 5 s left`, `Any moment now · up to 30 s`, `5 s past usual`), the time it has run at the right, the answer's bar against its usual time with its usual range bracketed under it, and under that the call (`Shell: Build it`) and its usual time. A first run glides; past its usual time the bar is striped past where it ran out, a sheen still moving over it. When a shell command ends, the foot says how it went for five seconds (`Done in 6.2 s` · `within the usual time ✓`, `Done in 15.0 s` · `5.0 s over usual`); a failure (`Failed after 4.0 s` · `exit 1`, in red) stays until the next shell command starts. In a terminal the foot keeps its bar of full and empty glyphs.

### The whole session, in a log that scrolls

With `logRows` on `fill`, the default, the map pane lists every row of the session, one per call, and pages it with `▲ newer`, `▼ older` and `↑ N newer`. The map pane itself never scrolls: Claude Code scrolls a whole pane or nothing, so a list that scrolls under a map that stays cannot be had in one pane.

That is what the second pane is for. **Work log** holds every row and nothing else, so its own scroll bar and the wheel scroll the log. Open it with `/lot-map-log` or the `Work Log` button above the map pane's list, there whatever `logRows` is set to (the terminal has no button; use the command).

### Row details

With `rowDetails` on, the default, pressing a row opens a card. On top, what the row is (`Shell · Bash · in the background`), its name, and how it went in words, as the answer progress says it: `Done in 1.9 s` beside `exit 0 · within the usual time ✓`, `Failed after 4.1 s` in red beside `exit 1 · 1.1 s over usual`, `Any moment now · up to 30 s` while it runs. Under that, the same bar as the answer's: running, amber, with its usual range bracketed under it; ended, the time it took in green, red when it failed, grey when stopped, its usual range bracketed in grey and any time past it striped; and `Usual 1.2–3 s in solo · 8 runs`. Then its facts, label and value, only those it has: when it started and ended on your machine's clock, its exit code, its cost marked as an estimate, what it added to the context, a shell call's command line. Then its last runs as bars, this one last in its own colour over a faint band of its usual range, with the fastest and slowest. Then what the call carried, each part under a heading that says what it is and how long (`JSON · 5 lines`): a tool's input and output in a framed block, your prompt and the response it got, a model step's words. Prompts and responses render as markdown. JSON in a call's input or output is laid out and coloured as `jq` does, with JSON inside its strings opened too.

- A row pressed, under the map or in the Work log, opens its card in a pane of its own, drawn whole, which Escape closes. Escape reaches it once it has the keyboard: at once when the prompt had it, else after a click in the card.

This is content, which upstream lot-map never holds. It stays in the mod's memory for the session alone: never written to disk, the newest 400 calls, each part cut at 20,000 characters. See [PRIVACY.md](PRIVACY.md).

### Answer progress

A second pane, **Answer progress**, opens beside the map at a session's start, or with `/lot-map-progress`, or with the `Answer Progress` button beside `Work Log` in the map pane, to open it again after closing it. It says how long the answer to your message will take, subagents and all, and what it is costing, above the newest rows of the log.

- **The estimate**: a range of time left, `About 3–5 min left`, over a bar of time. The fill is what has run, and the bar's far end is the high end of what is left; the bracket under the track, its ends turned up, is when the answer should end, low to high: a short one is a sure estimate. It is drawn by its shape, not a tint, so it reads in either appearance and to the color blind, and the track shows progress and nothing else; with Increase Contrast on, the track gets an edge. The fill is paced: when the estimate grows it slows rather than stopping, when it shrinks it catches up, and a right estimate fills it at an even pace. Where it can only creep, near its end or past the first estimate, a sheen keeps moving over it, stilled by Reduce Motion. Once the answer is past the first estimate's low end and short of its high end, the bracket starts where the fill passed that low end, so the fill is seen inside it, and the head says `within the estimate`; with only seconds to the least it may take, `Any moment now · up to 20 s`. An estimate that grew past the first one, a long task started, is not within it: the bracket stays ahead and the head says how long is left. No color changes for it: color is kept for running over, done, failed and waiting. The range is meant to hold 80 % of answers, and is measured to: see **The forecast** below. It eases toward a new range over a few seconds instead of jumping with each step, and the fill never goes back. Past the usual time the bar turns amber and says `longer than usual`; while the answer waits on you, a permission prompt or a question, it says `waiting for you` and that time does not count.
- **When it should be done**: beside the elapsed time, the time of day it should be done by, from the middle of what is left, as Maps says when you arrive: `1:30 elapsed · done around 2:45 PM`, in your machine's own clock format.
- **Above the prompt**: while an answer runs, one line above the prompt says what it is, the time left, when it should be done, a small bar and what it has cost, as a Live Activity does: only while the answer progress pane is not on screen, closed, or not drawn for a few seconds (a hidden tab, a collapsed layout), so the same progress is never shown twice. Nothing at rest, and it gives way to a survey. `answerBand` turns it off.
- **Notifications**: when an answer that worked a minute or more is ready (`Done in 6:12 · solo · $0.84`), and when Claude has waited on you for 20 seconds, a permission prompt or a question (`solo · waiting 0:21`), the pane tells you through your own notification settings, Focus included. Only once you have left the session: one that sees you back before it goes out is dropped, and a wait that ends takes its notification back. `answerNotify` turns them off.
- **Past estimates**: with nothing running, below Today, the newest five answers that had an estimate, each with the time it took filled in green over its estimate bracketed in grey, time past the estimate striped, and the verdict in words: `12:49 PM · Small fix + question` · `1:16 · within ✓`, `30 s early`, `6 min over`. A line over them says how many of the last twenty were within their estimate, early or over; `Show All` opens the newest fifty in a pane of their own, as the Work Log is, which scrolls them. Each bar is on its own scale, so where an answer ended against its range reads at a glance.
- **Today**: with nothing running, a chart of today's work by the hour, the hour now outlined, from every session on this machine, with `18 answers · 2 h 30 min of work · $6.20` and the last seven days against the seven before.
- **Where the time went**: once an answer is done, a thin bar and a line split its time: `Model 2:10 · Tools 1:05 · Subagents 0:40 · Waiting 0:15 · Other 0:20`. Each moment counts once, to the first that held it of waiting on you, a subagent, a tool and a model step; the rest is Claude Code's own time between them. Kept with the answer's record as numbers.
- **The forecast**: from 20 answers on, the estimate is a forecast checked against what happened. Four opinions of how long the answer will take, each in log time, since durations multiply: a regression on what the message was read as asking for, in which project, by which pipeline, on which model and effort, how long the message is and how big Haiku read it to be, how long the answer before it in the same session took, how full the context was, whether it reads as a follow-up (`yes`, `continue`), and how many code blocks, file paths and `@` mentions it holds, robust to an answer you walked away from and leaning a group seen a few times toward the larger ones; the past answers most like it; the records' own percentiles; and Haiku's guess of minutes, recalibrated to how its guesses turned out. Each is scored on answers it had not seen, and they are weighted by how right they have been lately. The range around them is as wide as their errors on unseen answers say it must be to hold 80 %, starting wide while there are few, and its level moves when recent answers fall outside it. The time left is what answers like it still had to go at this point, so one past its usual time has more to go, not none; and once 20 answers carry their timelines, a model of moments, trained on points inside past answers, reads how far this one is by its steps, their pace and its todos. An interrupted answer teaches that it took at least as long as it ran. `/lot-map-stats` reports how the ranges held, the opinions' weights, and a replay on this machine's own answers against the percentiles before it.
- **Every session at once**: the answers of every session on this machine, in every folder, are one history. Saving an answer merges it with what other sessions saved meanwhile, and a new message reads in theirs. `/lot-map-export` writes the history to `lot-map-history.json` in the session's folder, for another machine's `/lot-map-import` to merge.
- **What it rests on**: Claude's todo list first (`4 of 7 todos`, from `TodoWrite` or `TaskCreate` and `TaskUpdate`, counts alone), then a pipeline's stages (`stage 3 of 5`), then how long messages of the same kind took in the same project before, then any project, then every answer. The calls running now set the least it can be: subagents side by side count as the longest one, not their sum. The newest four have a bar on the head, and `+N more running` counts the rest.
- **How it learns**: each answer that ends leaves a record in Claude Code's store for the plugin, on your machine: the kinds of work it was read as asking for, the pipeline it ran, a hash of the project folder, its time, its time spent waiting on you, its steps, todos and subagents, its first estimate and its cost; the model and effort, the message's length as a number, Haiku's reading of its size, the session's cues as numbers (the answer before's time, the context's percentage, whether it is a follow-up, its counts of code blocks, paths and mentions), and its timeline, the working time at each step and each change of its todos. Never the message, a path or a command. The last 2,000 are kept, so the estimates survive a restart and get better with use. An interrupted answer is kept marked as such, as at least as long as it ran; one that died on an API error, a rate limit's retries spent among them, leaves none.
- **Kinds of work**: Haiku reads each message, through your own session and account, beside what answers here took before (by kind, the last few, the long commands, numbers and labels alone), and answers with its parts from a fixed list: question, small fix, build/refactor, review, research, run/test, pipeline, other; and its size: how much of the code it reaches, how many files, whether it runs tests or needs research, how many deliverables, and a guess of minutes. A message that asks for several things is several parts, and one never seen together is estimated as the sum of what each part costs. A slash command is its own pipeline and needs no call. With `answerKinds` on `words`, word lists read the message on your machine instead and nothing is sent. Haiku is also left alone, and the word lists used, while a rate-limit window is 90 % full, and for ten minutes after Haiku answers that it is rate limited or overloaded.
- **Background tasks**: below the calls, each background task has a place of its own that newer calls never push out, up to three and `+N more in background`. One that runs a minute or more, or usually does, gets a bar like the answer's: `npm test · about 22 min left`, its elapsed time, and `usual 28–34 min in solo`, learned per project. Past its usual time a line marks where that fell and the rest turns amber, and the bar stops short of full until the task reports back; `done in 31:00` or `failed after 12:00`, in red, shows for a few seconds after. A first run says `first run, learning its time`. A server or a watcher, known by its words (`dev`, `serve`, `watch`, `up`…) until its tasks have ended, then by whether they ended or were stopped, says `running now` and `keeps running, no end expected`, with no time left. A subagent in the background has one bar, with the step it is at. One stopped by hand leaves at once and keeps no time. A Terminal panel command has its bar too.
- **Background tasks and the estimate**: the answer waits on its own background tasks of a kind that ends, a test suite, a build, a subagent, since Claude takes up their result: a thirty-minute suite makes it `at least 29 min more`, and starting one fixes the first estimate again. Not on a server, another answer's task, or a Terminal panel command, which reports back to no one; and while a task it waits on runs, a call that only waits for it counts for nothing. When Claude replies before its tasks are done, the answer is not done: the head says `Replied in 0:42 · Waiting for “Run the tests” · about 22 min left`, and the bar goes on toward when the longest of them should end, with a small mark above it where Claude replied, so it never stands full while work goes on. A task never run before has no end to give, so the bar glides; one past its usual time is striped past it and keeps moving. A background task's card, and a subagent's once it has run a minute, is drawn the same way: its bracket is its usual range, fixed under the bar, so past the low end of its usual time the fill is inside it and the card says `within the usual time`, `any moment now · up to 30 s` past its middle; it is `past usual` only past its longest usual run. Nothing is judged yet, the line above the prompt stays, and `Answer ready` waits for the answer to really end. When one reports back and Claude takes up its result, that answer reopens, with a follow-up's wrap-up left, and is kept once, to the end. A task the pane waits on that never reports back is waited on for three times its usual time, at least half an hour past it, or two hours with none; past that it is only still running. After `Done`, what the answer started that runs on without being waited on, a server, a watcher, a Terminal panel command, is said: `Done in 1:30 · “Start the dev server” still running`.
- **Pipelines**: a skill, a workflow, or a command you list in `pipelines` (`make release`). Its skills, subagents, workflows and listed commands are its stages, and the next run is estimated from where the earlier ones were at each.
- **Cost**: `$0.120 so far · $0.240–$0.360 at the end`, what the answer has cost and, at its pace, what it will likely cost when the estimate says it ends. Each row's card says what its call cost: a model step, a subagent's whole run, and on a message's rows the whole answer. A figure marked `≈` shared its time with other calls, whose part the total cannot tell apart. These are Claude Code's own estimates at list prices, `/cost`'s, on a subscription, an Enterprise plan or Bedrock alike: never the bill.
- **Rate limits**: a window 80 % full or more is said at the right of the cost line, `five hour limit 86% used`. On Bedrock and other API keys there is no window to read.
- **Accuracy**: `Right 8 times in 10 · 41 answers`, how often the answer ended inside the first range the forecast showed, or before ten have, inside the range it would have shown on answers it was replayed on; before the forecast speaks, `Close 7 times in 10 · 24 answers`, how often the first estimate came within 30 % of the time taken, or `Learning from N answers`.
- **Todos first**: with `todoFirst` on, off by default, the mod adds one line to Claude's system prompt asking it to write the todo list before work of several steps, the estimate's best signal. With `todoEstimate` on, off by default, a todo list's titles go to Haiku once, when it first appears, for the minutes it says are left: one more opinion, a quarter of the say.
- **Past the estimate**: once an answer runs past the high end of its first estimate, a line on the bar marks where that estimate ended and the time past it is striped amber, muted once it is done; the elapsed time says by how much, `5:35 elapsed · 2 min past the estimate`. Past the usual time with no end in sight it says `Taking longer than usual`, and a lighter segment keeps gliding over the bar, so it never reads as done or stuck.
- **Motion**: a bar whose end is not known glides; every motion of the pane follows the system's Reduce Motion setting, and the `motion` option set to `reduced` stills it too. A call of under three seconds gets no bar of its own on the head, so the bars do not flicker.
- **At rest**: with no answer running there is no bar, as a progress bar is there only while something runs, and the head keeps its figures: the last answer, `Last: build/refactor · 13:32 · $1.51`, the session's cost and today's, `Session $5.62 · today 3 answers · $1.86`, the fullest rate-limit window and the accuracy. Every figure of cost is Claude Code's own estimate, as `/cost` gives it.

### Recommended options

```json
"pluginConfigs": {
  "lot-map-logs@lot-map-logs": { "options": { "logRows": "fill", "rowDetails": true } }
}
```

In `~/.claude/settings.json`, or with `claude plugin configure lot-map-logs@lot-map-logs`. What changed in each version is in the [changelog](CHANGELOG.md), under `0.13.1-progress.*` and `0.14.2-logs.*`.

![The map during a work session](docs/demo.gif)

*Upstream's demo, without this fork's additions: a made-up session replayed through the mod's own drawing code. [Video (MP4)](docs/demo.mp4). Or [play it in your browser](https://alexeyw.github.io/lot-map/), where the page runs the same code and shows what each call hands the mod and what the mod keeps.*

## Install

At the prompt of a terminal session:

```
/plugin install lot-map-logs --marketplace dgda/lot-map-logs
```

Answer `y` to add the marketplace, then choose a scope. From a shell:

```bash
claude plugin marketplace add dgda/lot-map-logs
claude plugin install lot-map-logs@lot-map-logs
```

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `dgda/lot-map-logs`, then **Add plugin**.

If upstream `lot-map` is installed, turn it off first: the two draw the same pane and answer the same `/lot-map` command.

```bash
claude plugin disable lot-map@lot-map
```

The pane opens by itself when a session starts; with `openAtStart` off it waits for `/lot-map`. In a terminal it needs at least 144 columns, otherwise type `/lot-map`, and it draws text only unless you ask for the map, as a picture or in braille dots: see [In a terminal](#in-a-terminal). Built and tested on Claude Code 2.1.321 on macOS; users report it working on Windows and Linux as well.

On a Team or Enterprise login the transcript may get notices like `lot-map-logs: its classic.PreToolUse hook was skipped`. Turn `guardedHooks` off and they stop; [Options](#what-it-shows) says what the map loses for it.

## Updating

From a shell:

```bash
claude plugin marketplace update lot-map-logs
claude plugin update lot-map-logs@lot-map-logs
```

Then start a new session. The first command is needed: without it the second one reports the installed version as the latest.

What each version changed is in [CHANGELOG.md](CHANGELOG.md).

### Following upstream

The fork's branch is `logs`; upstream's releases are merged into it. To bring in a newer one in a clone of this repository:

```bash
git remote add upstream https://github.com/alexeyw/lot-map.git
git fetch upstream
git merge upstream/main
claude plugin test .
```

## What lights up

| Station | When |
| --- | --- |
| You | your messages, questions and files sent to you, the task list, the plan, and what you are asked to approve |
| Model | each model request, context compaction |
| Memory | Claude Code's memory folder, plus whatever you name in the options |
| Files | Read, Write, Edit, Grep, Glob, a language server's code intelligence, and shell commands that work on files and nothing else: they read, search, move, delete or edit in place (`cat`, `grep`, `mv`, `rm`, `sed`, `tee`, `find … -delete`) |
| Shell | every other shell command |
| Network | web fetch and search, MCP servers, work kept on claude.ai (artifacts, projects, designs), and shell commands known to reach the network: `curl`, `gh`, `ssh`, `rsync`, `git push`, `npm install`, `docker pull` and the like, also inside `$(…)` |
| Browser | browser tools |
| Agents | subagents, workflows, schedules, and waiting on background work; their own calls start from this station |
| Skills | skills, tool search, and the skill, plugin and connector catalogue |
| Hooks | settings hooks that refuse a call, ask for permission, add context or take a moment |

On Windows the PowerShell tool is read the same way as Bash, with PowerShell's own names: `Get-Content` and `Select-String` light Files, `Invoke-WebRequest` lights Network. A program run by its full path is read by its name, also from a quoted path with a space, and `CURL.EXE` is `curl`.

The shell stations go by the command's name, not by what it does: a script that opens a connection itself, such as `python -c "…"`, shows as Shell. A command behind `sudo`, `env`, `timeout`, `nohup`, `xargs` and the like is read as the command it runs, and `find … -exec` as the command it is told to run. So is a command inside a loop or a condition (`for … do`, `if … then`, `while`, `!`, `{ … }`), in the body of a function defined on the line, in a PowerShell script block (`ForEach-Object { … }`), and a line handed over as a text to a shell, to `eval`, to `env -S`, to PowerShell or to cmd (`bash -c "…"`, `iex '…'`, `pwsh -Command "…"`, `cmd /c …`); one kept in a variable is not known and stays Shell. The text of a here-document is not read, so a file written through one shows as Files whatever the text says; but with a mark written bare, `<<EOF` and not `<<'EOF'`, the shell runs what the text holds in `$( )` and in backticks, and those commands are read. A line is read up to its first 8,000 characters; a longer one is never shown as Files, since what stands past them is not known. A command that runs a package by its name (`npx`, `bunx`, `npm exec`, `bun x`, `uvx`, `go run` with a version, `deno run` with an address) counts as Network, since it fetches the package when it is not there and the line does not say whether it is; `npx --no-install` stays Shell.

A pulse flies out when something starts and returns when it ends. Refusals and errors turn red.

## Reading the map

- **The route.** A thin line joins the last few stations the main loop went through, in order, and its newest leg draws itself. A leg stays for 40 seconds and then fades over 20, so a minute after the work stops only the spokes are left; their thickness keeps where the work went. Model steps are left out, or every leg would pass through Model.
- **Worn spokes.** A spoke grows thicker and brighter the more its station is used, so at the end of a session the map shows where the work went.
- **How long.** Two clock hands grow around a station while a call runs: the inner one goes round in a minute, the outer one in ten.
- **Background work.** A command sent to the background, a monitor, a background subagent or a workflow stays lit on its station after the turn that started it is over, with the clock hands growing, until the task reports that it ended, or Claude stops it. A task that failed leaves the red dot. The report itself is not shown as a message of yours.
- **Several at once.** Calls that start together fly side by side, and the station carries their number, such as `×3`.
- **What went wrong.** A red dot with a count stays on a station from an error or a refusal until your next message.
- **Memory.** It has a colour of its own. A solid pulse is a memory Claude asked for; a hollow one on a dashed line is what a hook brought unasked. Under the station, the plain number counts the first and `↓` the second.
- **The context window.** The ring around the centre fills as the session goes, with the percentage above the name. It turns amber at 70% and red at 90%.
- **A change of model.** The centre and the Model station ring for a few seconds, and the feed gets a row such as `opus 5.5 → fable 5.2`. This also happens when a session starts on a different model from the last session in the same folder.
- **Subagents.** Each one still at work circles the Agents station as a small dot, and its calls start from there.
- **The answer.** One wide ring leaves the centre when the answer is ready.

Below the map are a line that says what runs now, and, in the desktop app's docked pane, every row of the session (with `logRows` set to `16`, and everywhere else, the last 16 rows): `●` running, `·` done, `✕` failed or blocked, `◆` a change of model. Finished calls that follow one another at one station fold into one row, marked `+2` for the two it stands for besides the one named. A call still running is never pushed out of the list by what came after it: it stays as the last row until it ends, so the list and the map say the same. Such rows take half the list at most; with more still running than that, the last one is marked `+22` for the rest.

Each row is one line. Its words are cut at the pane's edge; its time stands in a column at the right, with a dash for what took none, such as a message arriving, and on the answer's row the length of the whole turn. A row with a long label has a `▸` before its time: press it to read the row whole, and again to close it. One row is open at a time. In a terminal the line of now also holds the context percentage and the model at its right, since no drawing is there to show them.

### What each call adds to the context

The ring says how full the context window is, not what filled it. With `contextCost` on, a call's row says about how many tokens the context grew by with its answer, after its time: `85 ms +42k`. On the map each station's count line adds the sum for the session: `9 · 180k`. The figure takes the colour of what stands beside it, the time on the row and the count on the map, so it reads wherever they do, on a light theme and on a dark one.

It is an estimate. Claude Code tells a mod how many tokens the last response was answered over, so the mod sees how much the context grew from one model step to the next, and puts that on the calls whose answers went with the step. The growth also holds the model's own words, what hooks added and, at the start of a turn, your message.

- **One step late.** A call's figure shows when the next step has been answered, not when the call ends. A call made in the last step of a turn, before an interrupted turn or before a compaction never gets one, and a compaction, which makes the context smaller, puts nothing anywhere.
- **Shared.** Two or three calls in one step share its growth evenly, and their figures are marked `~`: `~+14k`. With more calls in one step their rows get none, since an even share would give a large read and a short command the same figure; when all of them were at one station, that station's sum still gets the whole of it. A folded row adds up its calls' figures, marked `~` when some of them have none.
- **The main loop only.** A subagent fills a context of its own, which Claude Code does not report: its calls get no figure. The growth its answer brought shows on the main loop's call that started it.

The sums are on every drawing of the map: the desktop app's, VS Code's and the terminal picture, which are one drawing, and the braille map, which writes a station's sum after its count, in the colour of its name and with the plus the rows' figures carry: `Files 9 +180k`. A terminal that shows the rows alone has them in its line of counts, written the same way.

The braille map draws the sums for every station or for none. Where its grid has no room for the widest sum beside every name, in a narrow pane or with long names and large counts, it leaves them all off, keeps every name whole, and the rows still have their figures. English names with counts under ten fit from 50 columns; with larger counts at every station they need up to 68.

| At work | Subagents | A hook refuses |
| --- | --- | --- |
| ![At work](docs/map-working.png) | ![Subagents](docs/map-agents.png) | ![A hook refuses](docs/map-blocked.png) |

| A change of model | After the answer | Light colours |
| --- | --- | --- |
| ![A change of model](docs/map-switch.png) | ![After the answer](docs/map-after.png) | ![Light colours](docs/map-light.png) |

## In a terminal

A terminal shows the rows alone. With `terminalView` set to `picture`, a terminal that shows pictures, such as kitty or Ghostty, gets the map as a picture above the rows, moving as it does in the desktop app. Claude Code must draw in fullscreen. If the pane stands under the conversation and not beside it, Claude Code is drawing on the main screen, and the rows stay alone: type `/tui fullscreen`, or start it as `CLAUDE_CODE_NO_FLICKER=1 claude`. Inside tmux, set `allow-passthrough on` and `focus-events on`. Any other terminal shows the rows alone, as before, and so does a pane narrower than 24 columns.

In iTerm2 the picture needs iTerm2 3.7.8 or later. An earlier one keeps every picture it is sent until its tab is closed: in iTerm2 3.7.7 a moving map took about 2 MB a frame, 17 GB in five minutes (#81). There the picture is off, and a line above the rows says so; update iTerm2, or set `terminalView` to `braille`. The mod knows iTerm2 by `TERM_PROGRAM`, and by `LC_TERMINAL` over ssh or inside tmux, and its version by `TERM_PROGRAM_VERSION` or `LC_TERMINAL_VERSION`; where the version is not given, the picture stays off.

The mod paints the picture itself, from the same drawing as the desktop app's, with letters from the X.Org misc-fixed bitmap fonts, which are in the public domain; [FONTS.md](FONTS.md) says where they come from. It paints up to five frames a second while anything on the map moves, and sends no more than 450 KB of them in a second, the frames that come with each drawing of the pane counted too: above some 530 to 630 KB a second kitty stops showing the picture until the map stands still, so a frame larger than usual waits longer for the next. The core breathes in the picture only while something runs, smoothly for ten minutes after the map last changed and then a frame every five seconds; at rest the picture stands still once the trails have faded.

With `theme` on `auto` the picture is light or dark by the terminal's `COLORFGBG`, which iTerm2, rxvt and Konsole set; where nothing says, it is dark, and on a light terminal that does not say, set `theme` to `light`. The picture has no background of its own, so the terminal's shows through it; where that is a shade off the pane's grey, it leaves a faint box around the map. `paneBackground` set to `transparent` takes the grey away, so the terminal shows behind the map and the rows alike, also where the terminal is see-through; set to the terminal's colour as `#rrggbb`, it paints the pane in it. `colors` with `background=#rrggbb` gives the picture a background of its own instead.

Nor does a terminal say how tall its cells are. `cellShape` does: how many times taller a cell is than it is wide, 2.4 by default, as iTerm2 draws Monaco 12, and about 2 for Menlo in kitty. If the picture leaves an empty band below it, raise it; if the band is at its right, lower it.

### The map in braille dots

With `terminalView` set to `braille`, the map stands above the rows as cells of text: braille dots for the spokes, the stations and the centre, letters for the names. It needs no pictures, only a font that has braille, so it shows in Windows Terminal and in most Linux terminals, where `picture` shows nothing. It is never a fallback: a terminal that cannot show the picture keeps the rows alone until you choose `braille` yourself.

![The braille map in Windows Terminal](docs/map-braille.png)

It is the same board, read the same way, with what a cell can carry:

- **Stations.** An empty ring has not been used yet, a ring with a dot has, and a full one is at work now and beats. A station that just finished stays bright for a few seconds. Red is an error or a refusal, and `!1` after the name counts them until your next message; `x3` is how many calls run there at once. With `contextCost` on, the station's sum stands after its count, where the grid has room for every station's: `Files 9 +180k`.
- **Spokes.** A spoke takes its station's colour with the first call and a second line with much use. It lights when a call starts; a pulse flies out along it, and back when the call ends. What a hook brought unasked flies in from its station.
- **The centre.** Its outline is the context window, filling clockwise from the top, amber at 70% and red at 90%, with the percentage over the name and the model under it. The model's name is bright for a few seconds after a change. One ring leaves the centre when the answer is ready.
- **Subagents.** Each one still at work circles the Agents station as a dot.

What it does not draw, since a cell holds one colour and a dot is all the detail there is:

- the route between the stations, and its fading trail;
- the clock hands around a station at work;
- the icons in the stations, the dashed contours and the breathing of the centre;
- the rings where a pulse lands and where the model changes;
- pulses side by side: calls that start together fly as one, and `x3` says how many;
- memory's second count, `↓`, of what a hook brought unasked: one number counts both;
- a subagent's call leaving from the Agents station: every call flies from the centre;
- the fading of a glow: a station is bright, and then it is not.

Its colours are the map's own, as in the desktop app. `theme` and `colors` hold; under `auto` it is light or dark by `COLORFGBG`, as the picture is, and dark where nothing says, so on a light terminal that does not say, set `theme` to `light`. `background` means here what it means there:

- `solid`, the default: the cells stand on the palette's background and the words take its text colour, so the map reads in any pane. The pane's own ground comes from Claude Code's theme, which the map cannot ask for; where that and the terminal differ, such as a light terminal under the dark theme, it is a light map in a dark pane, as the picture is.
- `transparent`: the cells have no ground and the words take the terminal's own colour. Choose it where the terminal and Claude Code's theme agree: the map then sits in the pane with no box around it. Where they differ the words can hardly be read. With `paneBackground` on `transparent` as well, the map and the pane both show the terminal behind them.

`layout` turns the ring. With `motion` on `reduced` nothing flies, beats or circles: a call lights its station and its spoke, and the subagents stand beside theirs.

Like the picture, the map shows only where the pane stands beside the conversation. Under Claude Code's default renderer the pane stands under the conversation and is too short for the map, so the rows stay alone: type `/tui fullscreen`, or start it as `CLAUDE_CODE_NO_FLICKER=1 claude`. The map needs a pane body of at least 50 columns and 25 rows, and takes up to 76 by 21; in a smaller pane the rows stay alone. It is painted again only when it will look different: about eight times a second while a pulse flies or a subagent circles, at each beat of a station at work, and not at all at rest. Ten minutes after the map last changed, what still runs gets a frame every five seconds.

## In VS Code

In the VS Code extension the pane is short, and the map drawn as wide as the pane does not fit it. There, and only there, three buttons stand at the end of the line of now. **Zoom out** and **Zoom in** draw the map at one of six widths, from 160 to 400 pixels, or as wide as the pane. **Hide map** folds the pane to that one line, and **Show map** brings the map back. What you chose is kept for the next session.

## Options

The install offers them on a screen. Later, use `/config` in a terminal or `claude plugin configure`, then restart the session. They come in four groups below. Every one has a default, and the map works with none of them set.

### How it looks

Each of these with a picture of its values: [How the options look](docs/options.md).

| Option | Default | Meaning |
| --- | --- | --- |
| `language` | `en` | `en`, `ru`, `es`, `fr`, `de`, `it`, `pt` or `vi` |
| `coreName` | `CLAUDE` | what the circle in the middle says, up to ten characters |
| `theme` | `auto` | the map's colours: `dark`, `light`, or `auto`, which is dark on a dark surface and light on a light one |
| `background` | `solid` | the map's own background, or `transparent`, which lets the pane behind it show through. The rim around the labels keeps the background's colour, so on a surface of another shade it shows as a faint halo |
| `paneBackground` | `theme` | what the pane itself is painted with: `theme`, Claude Code's own; `transparent`, which lets the terminal behind it show through, wallpaper and blur included; or a colour as `#rrggbb`, to match an opaque terminal. A surface that cannot do it keeps its own. See [In a terminal](#in-a-terminal) |
| `colors` | none | colours of your own, each as `name=#rrggbb`; see [Colours of your own](#colours-of-your-own) |
| `layout` | `you-top` | where you are on the map: `you-top`, or `you-bottom`, which turns the ring half a turn so that you are at the bottom and the network and the browser at the top |
| `motion` | `full` | `full`, or `reduced`: nothing flies, spreads or spins. A call still lights its station and flashes its spoke, the route still gets its leg, and those only fade; the clock hands around a running station stay, as slow as a clock's |
| `textSize` | `footnote` | the size of the rows under the map: `caption`, `footnote` or `body`. A terminal has one size and ignores it |
| `openAtStart` | `true` | whether the pane opens by itself when a session starts. With `false` it stays closed until you type `/lot-map`; the map is kept from the session's first call all the same, so it is whole when you open it |
| `logRows` | `fill` | how many rows the list under the map shows: `16`, or `fill`, every row of the session, one per call, paged with `▲ newer` and `▼ older` (the map pane never scrolls; the Work log pane does). Only in the desktop app's docked pane; a terminal, the editor and the mobile app keep 16 |

### What it shows

| Option | Default | Meaning |
| --- | --- | --- |
| `hookReasons` | `false` | show the first line of a hook's refusal, up to 72 characters; off, the map says only which tool was stopped |
| `guardedHooks` | `true` | turn off on a Team or Enterprise login where the transcript gets notices like `lot-map: its classic.PreToolUse hook was skipped`. An organisation's guard keeps mods away from five events there, and with this off the mod adds no hook on them. The map then loses the Hooks station, the records a hook adds, the row of a typed slash command and the mark of a compaction; a call a hook refused still gets its `✕`, as a failed call and not as a blocked one |
| `subagentNames` | `false` | a subagent's model step says which subagent it is, by the few words it was started with, up to 40 characters; off, it says only that it is a subagent |
| `contextCost` | `false` | each row says about how many tokens the context grew by with its call's answer, and the map adds each station's sum to its count. An estimate, shown one step late; see [What each call adds to the context](#what-each-call-adds-to-the-context) |
| `rowDetails` | `true` | pressing a row opens a card with what its call carried: a tool's input and output, your prompt and its response, a model step's words. Held in memory for the session alone, the newest 400 calls; see [Row details](#row-details). Off, the mod keeps names alone, as upstream does; upstream has no such option |
| `answerPane` | `true` | the answer progress pane: how long the answer running now will take and what it costs, learned from the answers before it; see [Answer progress](#answer-progress). Off, nothing is learned or kept for it and the pane does not open |
| `answerKinds` | `haiku` | how a message's kinds of work are read: `haiku`, a short call to Haiku through your own session for each message you type, some 150 tokens, which sends Haiku the message and keeps only the kinds it answers; or `words`, word lists read on your machine, with no call |
| `pipelines` | none | commands you run as pipelines, by their name as a row's progress keys them (`make release`, `npm run deploy`), so an answer that runs one is estimated from its past runs, stage by stage. Skills and workflows count without being listed |
| `answerBand` | `true` | while an answer runs, one line above the prompt with the time left, when it should be done, a bar and the cost; nothing at rest |
| `answerNotify` | `true` | a notification through your own settings when an answer that worked a minute or more is ready, or Claude has waited on you 20 seconds; only once you have left the session |
| `todoFirst` | `false` | adds one line at the end of Claude's system prompt: for work of several steps, write the todo list first and keep it up to date. The answer progress estimates best from it. It changes how Claude works a little and adds some tokens to each request |
| `todoEstimate` | `false` | sends an answer's todo titles to Haiku once, through your session, when the list first appears, for the minutes it says are left. The titles are not kept |
| `contextWindow` | `model` | what the ring and its percentage measure the context against: `model`, the model's whole window, as the status line does; or `compaction`, the auto-compact window, such as one set with `autoCompactWindow`, where it is smaller than the model's. Without one, or with auto-compaction off, `compaction` shows the same as `model`. The window is read at a session's first model step, after a compaction and on a change of model; with `guardedHooks` off, not after a compaction |

### Memory and servers

| Option | Default | Meaning |
| --- | --- | --- |
| `memoryServers` | `memory` | MCP servers whose tools light Memory |
| `memoryCommands` | none | shell commands or scripts that light Memory; a name counts when it is the command itself or begins with it and `-`, `_` or `.`, so `recall` also names `recall-sync.py`. A line that also runs another command that reaches the network goes to Network |
| `memorySubcommands` | none | words after a memory command that the map may show, such as `add` or `search`; without them the command goes by its own name |
| `memoryPaths` | none | parts of a path that make a file a memory |
| `memoryLabels` | none | short names for memory tools, each as `tool=name` |
| `serverStations` | none | put an MCP server's tools on a station of your choice, each as `server=station`, with `files`, `shell`, `web`, `browser`, `agents`, `skills` or `you`; the row still reads `server: tool`. What you set wins over the mod's own routes for the servers it knows. Memory keeps `memoryServers`, which wins if a server is in both; an unknown station is ignored |
| `commandStations` | none | put a shell command on a station of your choice, each as `command=station`, with the stations `serverStations` takes; the row keeps its label. A name counts as it does in `memoryCommands`, and it is found wherever a command is: behind `sudo` or `env`, in a line handed to `bash -c`, in a container. What you set wins over what the command's own name says, so `gh=agents` keeps `gh` off Network; a line that also runs another command that reaches the network goes to Network. Memory keeps `memoryCommands`, which wins if a command is in both; an unknown station is ignored |
| `hookRecords` | `false` | turn on if a hook of yours adds memory records numbered like `[#123]`; they appear on Memory by number only. Such a number in the text of any hook counts, not only a memory hook's |

### In a terminal only

| Option | Default | Meaning |
| --- | --- | --- |
| `terminalView` | `text` | how the map looks in a terminal: `text`, the rows alone; `picture`, the map's picture above them in a terminal that shows pictures, in iTerm2 from 3.7.8; or `braille`, the map above them in braille dots, in any terminal whose font has braille. See [In a terminal](#in-a-terminal) |
| `cellShape` | `2.4` | for the terminal picture: how many times taller a terminal cell is than it is wide, from 1.2 to 4, so that the picture fills its box; see [In a terminal](#in-a-terminal) |

For example, Russian labels and your own memory server:

```bash
echo '{"language":"ru","memoryServers":"my-memory"}' | claude plugin configure lot-map-logs@lot-map-logs --values-stdin
```

The map itself in a terminal that shows no pictures:

```bash
echo '{"terminalView":"braille"}' | claude plugin configure lot-map-logs@lot-map-logs --values-stdin
```

No notices about skipped hooks on a Team or Enterprise login:

```bash
echo '{"guardedHooks":"false"}' | claude plugin configure lot-map-logs@lot-map-logs --values-stdin
```

Every value is written as a string, `"false"` and `"2.4"` too, and lists are written with commas.

| Russian labels | `layout` set to `you-bottom` |
| --- | --- |
| <img src="docs/map-russian.png" width="320" alt="The map with Russian labels"> | <img src="docs/map-turned.png" width="320" alt="The map turned, with the person at the bottom"> |

## Colours of your own

`colors` replaces the map's colours one by one. Set one, a few, or all thirteen; what you leave out stays as it is.

```bash
echo '{"theme":"dark","colors":"accent=#7fb4ff,active=#b8d6ff,text=#e6edf7"}' | claude plugin configure lot-map-logs@lot-map-logs --values-stdin
```

| Name | What it colours |
| --- | --- |
| `background` | the map's ground, and the rim around the labels |
| `node` | the inside of a station and of the centre |
| `line`, `spoke` | the dashed contours and the idle spokes |
| `text`, `label`, `faint` | the name in the centre and lit labels, the other labels, the counts |
| `accent`, `active` | the main colour, and a station at work |
| `error` | errors and refusals |
| `memory`, `memoryActive` | the Memory station and its spoke |
| `route` | the route between stations |

<img src="docs/map-colors.png" width="640" alt="The map in two palettes of one's own: a cool blue one and a green one">

- Only `#rgb` and `#rrggbb` are taken. Anything else, and any other name, counts as not set.
- With `theme` left on `auto`, a colour of your own holds on a light surface as well, and the rest is repainted as before. With a whole palette of your own, set `theme` to `dark` or `light`.
- With `background` set to `transparent`, still give `background` here the colour of your pane: the rim around the labels takes it, and the halo is gone.

## What it shows and what it keeps

The mod makes no network requests of its own, runs no processes and adds nothing to the conversation. It reads and writes one file, `lot-map-history.json` in the session's folder, and only when you run `/lot-map-export` or `/lot-map-import`. It calls one model: Haiku, through your session's own client, once per message you type, with `answerKinds` on `haiku`, the default, and once more per answer with `todoEstimate` on; see [Answer progress](#answer-progress). With `todoFirst` on it adds one line to Claude's system prompt. Its rows live only for the session, and so does what `rowDetails` holds. The same on one page: [Privacy](PRIVACY.md).

Like any mod that follows tool calls, it is handed every call's whole input, including command lines and the text written to files. It takes names from that and nothing else; the code that does so is `classify` in `hooks/classify.ts`. With `rowDetails` on, the default, it also holds, in its own memory for the session, what each call carried; that is the one exception, and turning it off restores names alone. A marketplace added from this repository follows its `logs` branch, so an update brings whatever is there: read the diff before updating if that matters to you.

By default it asks Claude Code for one thing: how full the context window is, after each model step. With `contextCost` on it also keeps, from the same answer, how many tokens that is, and puts a number on each row and station; it reads nothing more for it. With `contextWindow` set to `compaction` it also asks how the context divides up, at a session's first model step and again after a compaction or a change of model, and takes from the answer only the size of the auto-compact window. It also reads the session's estimated cost and its rate-limit windows, as the status line has them, for the answer progress pane and the rows' cards. Between sessions it keeps three things, in Claude Code's own store for the plugin: the answers' records of the answer progress pane, labels and numbers, never words of a message; the name of the model last used in each folder, stored under the folder's full path, so that it can show a change; and how long calls took, the last five times per key, for their progress, each key also kept with the project folder's hash after it, and how background tasks under a key ended, `done` or `stop`. A key is a command's program and subcommand, a tool's name, a subagent's type, a model; never a command line, a path or an address.

What its hooks do. The mod listens to the session's start, prompts, turns, model steps, tool calls, skills, compaction, with `subagentNames` on a subagent's start, and to three events of settings hooks: `PreToolUse`, where it sees whether a hook refused the call, asked for permission or took a moment, and `UserPromptSubmit` and `SessionStart`, where it sees the context a hook added. Each of its hooks passes the event on as it came and returns what came back as it was: it changes no input, no result, no context and no permission decision, and makes none of its own. Its commands: `/lot-map` the map, `/lot-map-log` the Work log, `/lot-map-progress` the answer progress; `/lot-map-stats` how accurate the estimates are; `/lot-map-export` and `/lot-map-import` the history to and from another machine.

A label holds a name, never content:

- a file: the last two parts of its path;
- a web address: the host alone, without a login, password, path or query; an address that can be read two ways shows only its scheme;
- a shell command or a monitor: the short description Claude wrote for it. With no description, the command's name if it is a command the mod knows by name (`git`, `make`, `curl` and the like) or one you named in `memoryCommands` or `commandStations`, and the word `shell` for any other: a program of your own, a script. The line is read by hand, and a word of it may be taken for a command by mistake; a word in no list is never shown. Never the command line. The description is the model's own words, and the mod shows them as written;
- a search: the tool's name for `Grep` and `Glob`, the words `web search` for a web search and `loading tools` for a tool search, in the map's language, never the pattern or the query;
- a memory call: the tool's name and a record number or short identifier, never the text or the query;
- a memory command: its name, and the word after it only if you listed that word in `memorySubcommands`;
- a subagent: the short description it was started with; with `subagentNames` on, its first 40 characters on that subagent's model steps as well;
- a background task's report: that the task ended and whether it failed, never its summary or its output; from the answer to a stop of one, the task's id, never the command it quotes;
- a hook's refusal: the name of the tool it stopped. Its first line shows only with `hookReasons` on, because a refusal may quote what the hook found.

Control characters are taken out of every label before it is drawn.

A fault on the map never reaches a tool call or a model turn.

## Developing

```bash
claude plugin test .
claude plugin validate .
```

Words live in `hooks/text.ts`; a new language is one more table there and one more value of `language` in `.claude-plugin/plugin.json`.

The terminal picture is made by three files: `hooks/scene.ts` reads the drawing `drawMap` makes, `hooks/raster.ts` paints it, and `hooks/png.ts` packs the pixels for the terminal. A test paints every kind of drawing and fails on anything the painter does not know, so a change to the drawing that needs more of SVG shows there first. Another, `the terminal picture's font has every letter the map writes, in every language`, names the letters a new language needs added to `hooks/font.ts`; [FONTS.md](FONTS.md) says how to make that file again.

The braille map is drawn by `hooks/braille.ts`: a second drawing of the same board, which takes its stations from `STATIONS` and its timings from `hooks/draw.ts`. Tests in `hooks/braille.test.tsx` hold it to every station under both layouts, and one in `hooks/lot-map.test.tsx` to the names of every language. Something new on the map is either drawn there too or added to the list of what braille leaves out, in [In a terminal](#the-map-in-braille-dots): the `INVENTORY` in `hooks/braille.test.tsx` has a line for each thing the first drawing shows, a test holds both drawings to it, and `scripts/check-surface.mjs` holds that list to the same lines.

Before you send a change, read [CONTRIBUTING.md](CONTRIBUTING.md). What the mod holds to, and the check behind each point, is in [PRINCIPLES.md](PRINCIPLES.md).

## License

[MIT](LICENSE). lot-map is by Aleksei Volodin; this fork keeps its licence and its copyright notice.
