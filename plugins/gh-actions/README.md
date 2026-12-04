# gh-actions

A Claude Code mod that lists every GitHub Actions run in progress in the session's repo, whoever started it: a push, a PR, a schedule, a teammate.

- **Pane:** the same OpenCode-style fixed layout as [gh-ci](../gh-ci): a header with the repo, the poll interval and a `● N RUNNING` / `○ IDLE` chip, then a **Running actions** block (an accent bar and a raised fill) with one row per run: a spinner, the workflow, the run's title and branch (linked on desktop), and how long it has run. It says so when the session is not in a GitHub repo or `gh` is not signed in.
- **Polls** `repos/<owner>/<repo>/actions/runs?status=in_progress` only while the pane is open, every 30s (configurable), four times slower while the terminal window is in the background (known from the header chip).
- **Easy on the rate limit:** every call sends the last answer's ETag, so while nothing changed GitHub answers `304 Not Modified`, which does not count against the hourly limit.
- **Block background:** a shade dimmer than the terminal (by theme). Set `blockBackground` in `/config` to `none`, or to any color such as `#1e1e2e`.
- **Sidebar:** it asks for a 64-column dock beside the transcript in Claude Code's fullscreen layout (`CLAUDE_CODE_NO_FLICKER=1 claude`, 110+ columns); otherwise it opens above the prompt.

## Commands

| Command | Does |
| --- | --- |
| `/gh-actions` | open the pane |

## Install

Requires an authenticated [`gh`](https://cli.github.com) CLI. In a Claude Code terminal session:

```
/plugin install gh-actions --marketplace tidefox/claude-plugins
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

## Develop

```
claude --plugin-dir plugins/gh-actions      # run it from a checkout
claude plugin validate plugins/gh-actions
claude plugin test plugins/gh-actions
```
