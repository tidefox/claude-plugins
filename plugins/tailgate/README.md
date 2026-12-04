# tailgate

A Claude Code mod that follows the agent, like Zed's "follow" mode: a live sidebar showing the file and lines the agent is reading, editing or writing right now.

- **Captures** every tool call: `Read` (the line range it read), `Edit` (the exact lines: found before the edit runs, then the diff once it lands), `Write` (diff against the old file, or the head of a new one), and shell reads and writes (`cat`, `head`, `tail`, `sed -n A,Bp`, `>`, `tee`; a leading `cd <dir> &&` is followed). Any other command (a `python3 - <<EOF` script, `sed -i`, a formatter) is checked against the files it names: each one it changed shows as an edit with its diff. Edit and Write diffs are against the file as the tool found it, and a change held for review says so. A command that changed no file shows what it printed (stdout, then stderr) in the code window, scrolled to the end. It also logs searches, plan updates, web requests and subagents.
- **Footer chips:** at the right of the footer, beside the statusline, what the main agent is doing now (`edit main.js:88`, `shell git status 12s`, gone a few seconds after it finishes) on a second row, over a row with the subagents at work, how many and of what type (`2 agents Explore`), and gh-ci's `CI #N` state. They replace the pinned status line.
- **Scratchpad** files are tagged `scratch` (and `✎` in Files) so you can tell them apart from project files.
- **Pane:** an OpenCode-style fixed layout in Claude's orange: a header with a `● LIVE` / `◎ SCROLLED` / `◎ PINNED` chip, the focused file as a block with an orange accent bar and a raised fill (kind, `path:line`, `+N −M`, then the code), Files and Trail as blocks with the same fill, right-aligned `+N −M` chips and ages (long paths shortened from the middle, the file name kept; a whole row lights under the pointer), changes bold and reads dim, and buttons along the bottom. Before anything happens the same layout draws blank, with an `○ IDLE` chip and a legend of what each block will show.
- **Scrollable code view:** the code window shows the whole file for a read (the lines it read marked `│`, a change's `▌`) or the whole diff for a change, old and new line numbers beside it. The gutter is as wide as the file's largest line number, so the code never shifts as you scroll, and long lines wrap at the pane's edge instead of being cut. Files and Trail scroll with the wheel over them too. Scroll the code with the mouse wheel over it, `j` / `k`, or `t` / `e` for top and end; the header shows `◎ SCROLLED` with a `[ ⟲ follow live ]` button. It follows the agent again on its next move, or press `f`.
- **Fixed scale:** nothing in the pane moves as it updates: the scrollbar's column, the scroll percent, the header chip and button, the ages and the bottom buttons keep their cells whether or not they have anything to show, and the footer chips always draw both rows.
- **Follow:** tracks every agent's activity, the main agent's and each subagent's, newest first; the header names the agent whose move is on show (`main agent`, `Explore: find the parser · haiku-5-5 · $0.04`, its model and, where it is billed, its cost so far), and a subagent's rows in Trail are marked `↳`. Press `p` (or click a file or trail row) to pin a view, and `f` to follow live again.
- **Tasks:** a block under Trail lists the work that outlives the call that started it: cron jobs (`CronCreate`, with their schedule and when they fire next), the `/loop`'s next wakeup (`ScheduleWakeup`), background shells (`run_in_background`, or backgrounded by hand), `Monitor`s, and subagents at work. Each one leaves when it ends: on its task notification, a `TaskStop` or `CronDelete`, a one-shot's fire time, or a monitor's deadline. A `/clear` leaves them listed, since they keep running. The footer counts them (`2 tasks`).
- **Subagent reports:** when a subagent hands back its report, Trail gets a `report` row (`Explore: Found the parser.`); pin it to read the whole report in the code window. A report that did not finish says so. The report reaches the agent unchanged.
- **Git diff:** press `g` to see the focused file against the last commit (every uncommitted change in it, not only the agent's last edit), and `g` again for the file itself. Outside a Git working copy, or with nothing changed, the code window says why.
- **Paths in your prompt:** as you type, any path the agent has touched is underlined in the draft, in the color of what it did (read blue, edit amber, write green): the absolute path, the project-relative one, or a bare file name with an extension (`pane.tsx`). Only the look of the draft changes, never its text.
- **Code view background:** a shade dimmer than the terminal (by theme) so the code window stands apart. Set `codeBackground` in `/config` to `none`, or to any color such as `#1e1e2e`.
- **Neovim mirror (optional):** set `nvimServer` in `/config` to a `nvim --listen` address, and each focus change opens the file at that line in your Neovim too.

## Sidebar

The pane docks as a sidebar beside the transcript only in Claude Code's fullscreen layout, in a terminal at least 110 columns wide. It asks for a 64-column dock; drag the edge to resize it. On the main screen (the default inside tmux) it opens above the prompt instead. To get the sidebar:

```sh
CLAUDE_CODE_NO_FLICKER=1 claude
```

## Commands

| Command | Does |
| --- | --- |
| `/tailgate` | open the pane |
| `/tailgate live` | unpin and follow live |
| `/tailgate clear` | clear the trail (a `/clear` does too) |

## Install

In a Claude Code terminal session:

```
/plugin install tailgate --marketplace tidefox/claude-plugins
```

Answer `y` to add the marketplace, then pick a scope.
