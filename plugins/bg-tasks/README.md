# bg-tasks

A Claude Code mod that answers one question: what is still running in the background? A live pane lists the work that outlives the call that started it, and the footer counts it.

- **Tasks:** cron jobs (`CronCreate`, with their schedule and when they fire next), the `/loop`'s next wakeup (`ScheduleWakeup`), background shells (`run_in_background`, or backgrounded by hand), `Monitor`s, and subagents at work. Each one leaves when it ends: on its task notification, a `TaskStop` or `CronDelete`, a one-shot's fire time, or a monitor's deadline. A `/clear` leaves them listed, since they keep running.
- **Pane:** an OpenCode-style fixed layout in Claude's orange: a header with a `● LIVE` chip and how many are running, then the tasks as a block with an orange accent bar and a raised fill (kind, what it does, and when it fires next or how long it has run). With nothing running the same layout draws blank, with an `○ IDLE` chip and a legend of each kind.
- **Footer count:** `2 tasks` joins the footer's mode labels, at its right beside the statusline, so it shows with the pane closed. tailgate draws the mode labels on its own footer row, so with both installed the count shows there.

## Commands

| Command | Does |
| --- | --- |
| `/bg-tasks` | open the pane |

## Install

In a Claude Code terminal session:

```
/plugin install bg-tasks --marketplace tidefox/claude-plugins
```

Answer `y` to add the marketplace, then pick a scope.
