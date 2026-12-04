# gh-ci

A Claude Code mod that watches CI on pull requests the agent drafts or opens.

- **The branch's PR:** when a session starts, it watches the current branch's open PR too. If that PR's CI was already done, it shows without a toast or a pushed-open pane.
- **Detects** `gh pr create` (draft or not) and `gh pr ready` in any Bash call, plus GitHub MCP
  `create_pull_request` / ready-for-review tools, and reads the PR URL from the output.
- **Polls** GitHub's REST API (the PR, its head commit's check runs and statuses, and their workflow runs) every 30s (configurable) until every check settles, four times
  slower while the terminal window is in the background (known in the fullscreen layout, from
  the chip beside the prompt).
- **Pane:** the same OpenCode-style fixed layout as [tailgate](../tailgate), in Claude's orange: a
  header with a `● LIVE` / `◎ PINNED` / `○ SETTLED` chip, then a card for every watched PR,
  the focused one first, stacked and scrolling inside the pane (mouse wheel, `j` / `k`, a
  scrollbar on the right). Each card has an accent
  bar in its status color and a raised fill (`#N` and the title, wrapped rather than cut, a status badge, a draft tag;
  repo, branch, `done/total` and elapsed CI time; the PR's URL on its own row; a segmented pass/fail/running bar with `✓N ✗M ●K`
  chips, then per-check rows: failures first, names linked on desktop, live durations; passed and
  skipped checks collapse to a count when one PR's checks would fill the window). Below it, a
  Pull requests block of six fixed rows lists the watched PRs (a whole row lights under the pointer); click one to pin it, `f` to follow the
  newest running PR again. Buttons along the bottom: **re-run failed**, **refresh** (`u`),
  **unwatch**, **clear settled**. Between the list and the buttons, a **Running actions** block lists every
  GitHub Actions run in progress in the session's repo and the watched PRs' repos (`gh run list`), whoever started it. Before any PR is watched the same layout draws blank, with
  an `○ IDLE` chip and a legend.
- **Block background:** a shade dimmer than the terminal (by theme). Set `blockBackground` in
  `/config` to `none`, or to any color such as `#1e1e2e`.
- **Sidebar:** like tailgate, it asks for a 64-column dock beside the transcript in Claude Code's
  fullscreen layout (`CLAUDE_CODE_NO_FLICKER=1 claude`, 110+ columns); otherwise it opens above
  the prompt.
- **Band:** a one-line summary above the prompt when the pane can't be placed (narrow terminal).
- **Beside the prompt** (fullscreen layout): the same summary as a small chip right of the input,
  colored by state. It drops out when typing leaves no room.
- **Edge strip** (fullscreen layout): a one-column bar down the left edge behind the transcript.
  Amber fills it from the bottom as checks finish, red once one fails, and green for 30 seconds
  after CI passes. It shows only in blank cells, never under text.
- **Easy on the rate limit:** every REST call sends the last answer's ETag, so while nothing changed GitHub answers `304 Not Modified`, which does not count against the hourly limit. The Running actions block is asked the same way.
- **Why it failed:** once CI settles failed, the last lines of each failed job's log (`gh run view --log-failed`) show under that check in the card.
- **What else blocks it:** a card says when the PR has a merge conflict and how many review threads are unresolved (review threads are GraphQL alone, asked in a lane four times slower). A settled PR is still checked, four times less often, while the pane is open.
- **On finish**: a toast and a desktop notification. Optionally (`onFinish` in `/config`) it
  leaves Claude a note with the result, the failed jobs' log tails, any conflict and the unresolved threads (`tell-claude`), or starts a turn asking Claude to fix
  the failing checks (`fix-failures`).

## Commands

| Command | Does |
| --- | --- |
| `/gh-ci` | open the pane |
| `/gh-ci watch <url \| owner/repo#N>` | watch any PR by hand |
| `/gh-ci clear` | drop finished PRs |
| `/gh-ci stop` | stop watching everything |

## Install

Requires an authenticated [`gh`](https://cli.github.com) CLI. In a Claude Code terminal session:

```
/plugin install gh-ci --marketplace tidefox/claude-plugins
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

## Develop

```
claude --plugin-dir plugins/gh-ci      # run it from a checkout
claude plugin validate plugins/gh-ci
claude plugin test plugins/gh-ci
```
