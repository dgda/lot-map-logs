# Privacy

lot-map is a mod for Claude Code that draws a map of the work in a pane beside the chat. It runs inside Claude Code on your computer. There is no lot-map service, no account and no server: nothing the mod sees leaves your machine through it.

This page describes lot-map-logs 0.14.2-logs.1, a fork of lot-map 0.14.2 by Aleksei Volodin. It changes only together with the code, and the [changelog](CHANGELOG.md) says when it did.

## What the mod is handed

Claude Code passes a mod that follows tool calls the whole input of every call: command lines, file paths, web addresses, the text written to files, the prompts of subagents. It also passes the text that your settings hooks add to a session or a message. Any of that can hold personal data, such as a name in a path or an address in a file.

The mod does not look for personal data and has no use for it. It takes a name for the row it draws and drops the rest:

- a file: the last two parts of its path;
- a web address: the host alone, without a login, password, path or query;
- a shell command or a monitor: the short description Claude wrote for it. With no description, the command's name if it is a command the mod knows by name (`git`, `make`, `curl` and the like) or one you named in `memoryCommands` or `commandStations`, and the word `shell` for any other. Never the command line;
- a search: the tool's name for `Grep` and `Glob`, the words `web search` for a web search and `loading tools` for a tool search, in the map's language, never the pattern or the query;
- a memory call: the tool's name and a record number or short identifier, never the text or the query;
- a subagent: the short description it was started with; with `subagentNames` on, its first 40 characters on that subagent's model steps as well;
- those descriptions are written by the model, and the mod shows them as written, up to 120 characters: it does not check what they say;
- a background task's report: that it ended and whether it failed; from the answer to a stop of one, the task's id alone;
- a hook's refusal: the name of the tool it stopped, and its first line only if you turn `hookReasons` on;
- context a hook added: that it was added, and record numbers only if you turn `hookRecords` on.

With `answerPane` on, the default, it also reads each message you type, once, for what kinds of work it asks for. With `answerKinds` on `haiku`, the default, it sends the message's first 4,000 characters to Haiku, through your own Claude Code session and account, with no history and no tools, and keeps only Haiku's answer, if it is a list of kinds from the fixed set with its size as numbers and a word from a fixed set; anything else is dropped. Beside the message it sends lines of what answers on this machine took before: the usual time per kind of work, here and anywhere, the last few answers here by kind and time, and the long commands here by their key and time. Labels and numbers, never an earlier message, a path or a command line. That call counts in your session's cost like any other, about 400 tokens. With `todoEstimate` on, off by default, when an answer's todo list first appears its titles, up to 160 characters each, go to Haiku once the same way, for the minutes left; the titles are held for that call and never kept. With `answerKinds` on `words` the message is read on your machine and sent nowhere. A message that is a slash command is read for the command's name alone. It also asks Claude Code, after each model step and while an answer runs, for the session's estimated cost and its rate-limit windows, the figures the status line shows.

The mod asks for five things by itself, all environment variables, and only for the map in a terminal. `COLORFGBG`, with `terminalView` set to `picture` or `braille` and `theme` on `auto`: it holds the terminal's colour numbers, by which the map above the rows is painted light or dark. `TERM_PROGRAM` and `LC_TERMINAL`, with `terminalView` set to `picture`: they name the terminal program. In iTerm2, also one of `TERM_PROGRAM_VERSION` and `LC_TERMINAL_VERSION`: iTerm2's version, since before 3.7.8 the picture stays off. The mod keeps the two answers for the session, light or dark and whether the picture is off, and nothing else from them, and reads no other variable.

With `contextWindow` set to `compaction`, it also asks Claude Code how the context divides up, at a session's first model step and again after a compaction or a change of model. The answer names the memory files, MCP tools and skills in the context; the mod takes from it only the size of the auto-compact window, a number, and holds it in its own memory for the session, not in Claude Code's state.

## What it keeps

- **During a session:** the rows of the map, which of them you opened to read whole, the counters under the stations and the last model step, in Claude Code's state for the session. With `contextCost` on, also a number of tokens on a row and a sum per station: how much the context grew, taken from the same figure as the ring's percentage. They are gone when the session ends.
- **Between sessions:** one value per folder, the name of the model last used there, so that the map can show a change of model. It is stored under the folder's full path in Claude Code's own store for the plugin, on your computer. A folder's path usually contains your account name.
- **Between sessions, from the VS Code pane:** how far you zoomed the map out and whether you hid it, a number and a yes or no, the same for every folder. They are in the same store and say nothing of what the map showed.
- **Between sessions, for progress:** how long calls took, the last five times per key, for at most 800 keys, in the same store. Each key is kept twice: on its own, and with the project folder's 8-character hash after it (`npm test@1a2b3c4d`), so that one project's thirty-minute suite is not another's twenty seconds. A key is a shell command's program and the words that pick what runs (`npm run build`, `git push`), never its text; a tool's name (`tool:Read`); a subagent's type (`agent:code-reviewer`); a model step's model; `turn` for a whole answer; `compact`. No path, address or argument. Beside them, for at most 200 of the same keys, how the last five background tasks under each ended: `done` or `stop`, the one word, so that a dev server is told from a test suite.
- **With `rowDetails` on (the default since 0.14.2-logs.6), during a session:** what each call carried, so that a pressed row can show it: a tool's input and its answer, your message, a model step's words and the tools it called, the answer. This is content, unlike everything above. It is held in the mod's own memory alone, never in the session's state or the store, for the newest 400 calls, each part cut at 20,000 characters, and it is gone when the session ends or the mod reloads.
- **Between sessions, for the answer progress pane** (with `answerPane` on, the default): one record per answer that ran to its end or was interrupted, the last 2,000, in the same store, shared by every session on this machine. A record holds the kinds of work the message was read as asking for, from a fixed list; the pipeline it ran, by a skill's or workflow's name or a command's key as above; the project folder as an 8-character hash of its path, never the path; when the answer ended, how long it took and how much of that it waited on you; how many model steps, todos and subagents it had; when its pipeline's stages were reached, by the same names and keys; the first estimate the pane showed; its estimated cost in dollars; the model's short name and the effort; the message's length as log2 of its characters; Haiku's reading of its size (a scope from a fixed list, a count of files, whether it runs tests or needs research, a count of deliverables, its guess of minutes); the working time of the answer before it in the same session, how full the context was in percent, whether the message read as a follow-up such as `yes` or `continue`, and how many code blocks, file paths and `@` mentions it held, as counts; its timeline, the working time at each model step and at each change of the todos' counts; where its time went, as five numbers (model steps, tools, subagents, waiting on you, the rest); whether it was interrupted; and with `todoEstimate`, the minutes Haiku said were left. Never the message, the answer, a todo's words, a path or a command line.
- **Notifications** (with `answerNotify` on, the default): when an answer that worked a minute or more is ready, and when Claude has waited on you 20 seconds, the mod hands Claude Code a notification for your own notification channel: how long the answer took, the project folder's last name or the slash command it ran, and its estimated cost; or the folder's name and how long Claude has waited. Nothing of the message or the answer. Claude Code raises it as your settings say, and drops it if you are back in the session first.
- **During a session, on the rows:** what a model step, a subagent's run and a whole answer cost in dollars, as Claude Code estimates it. Numbers, gone when the session ends.
- **Your options** (language, colours, memory servers and the rest) are kept by Claude Code in your settings, as for any plugin.

To remove what it keeps, uninstall the plugin.

## What it does not do

- It makes no network requests of its own and has no telemetry, analytics or crash reports.
- It runs no processes. It reads and writes one file, `lot-map-history.json` in the session's folder, and only when you run `/lot-map-export` (writes the records above and the command times) or `/lot-map-import` (reads it and merges it in). It reads no other file.
- It adds nothing to the conversation. With `todoFirst` on, off by default, it adds one line at the end of Claude's system prompt, asking it to write the todo list before work of several steps; off, it adds nothing to the prompt.
- It calls one model: Haiku, through your session, for each message you type, with `answerKinds` on `haiku`, and once more per answer with `todoEstimate` on. It leaves Haiku alone while a rate-limit window is 90 % full, and for ten minutes after Haiku answers that it is rate limited or overloaded. With `answerKinds` on `words`, or `answerPane` off, it calls none.
- With `terminalView` set to `picture`, in a terminal that shows pictures it paints the map's picture itself, from the same rows, and hands it to Claude Code to draw in the pane. The picture holds nothing the map does not show.
- With `terminalView` set to `braille`, it draws the map as cells of text, from the same rows. The cells hold the stations' names and counts, the name in the centre, the model's name and the context percentage, and no label of any row.
- It calls one tool of another server, and only while a command Claude typed into the Terminal panel runs: the panel's `list_terminal_tabs`, every three seconds, to see when that tab is done. It reads a tab's id and whether it is busy, never its output.
- With `answerPane` on, it opens a fourth pane, the answer progress, at a session's start.
- With `answerPane` on, `Show All` under Past estimates opens a fifth pane, the past estimates, drawn from the same answer records; it shows nothing those records do not hold.
- With `rowDetails` on, a row pressed opens its card in a third pane of the mod's, which Escape closes; the mod hears when that pane closes, and nothing else of it. It hears no key.
- It changes no tool call, result or context, and no prompt but for the one line `todoFirst` adds. It sees what your settings hooks decide about a call, hands that decision on as it was, and decides nothing about permissions itself.

The code that takes names from a call is `classify` in [`hooks/classify.ts`](hooks/classify.ts); the hooks are in [`hooks/register.tsx`](hooks/register.tsx).

## Where the code comes from

Installed from this repository, the mod follows its `logs` branch, so an update brings whatever is there. Read the diff before updating if that matters to you. Claude Code, the model and any catalogue you installed the mod from have their own terms, and this page does not speak for them.

## Questions

Open an issue: <https://github.com/alexeyw/lot-map/issues>.
