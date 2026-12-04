# claude-plugins

Claude Code plugins by tidefox. This repository is a plugin marketplace.

| Plugin | What it does |
| --- | --- |
| [gh-ci](plugins/gh-ci) | Watches CI on PRs Claude drafts or opens, and on the branch's PR: a live TUI pane with per-check status, failed jobs' log tails, merge conflicts and unresolved review threads, and a notification when CI settles |
| [gh-actions](plugins/gh-actions) | Lists every GitHub Actions run in progress in the session's repo, whoever started it, in a live pane |
| [tailgate](plugins/tailgate) | Follows the agent like Zed's follow mode: a live sidebar showing the file and lines it is reading, editing or writing, with diffs and a trail |
| [bg-tasks](plugins/bg-tasks) | What is still running in the background: the crons, /loop wakeups, background shells, monitors and subagents the agent left running, in a pane and a footer count |
| [path-highlight](plugins/path-highlight) | Underlines the paths the agent touched as you type them in your prompt, in the color of what it did |
| [nvim-mirror](plugins/nvim-mirror) | Opens each file the agent reads, edits or writes in your Neovim at its line |

## Install

In a Claude Code terminal session:

```
/plugin install gh-ci --marketplace tidefox/claude-plugins
/plugin install tailgate --marketplace tidefox/claude-plugins
/plugin install gh-actions --marketplace tidefox/claude-plugins
/plugin install bg-tasks --marketplace tidefox/claude-plugins
/plugin install path-highlight --marketplace tidefox/claude-plugins
/plugin install nvim-mirror --marketplace tidefox/claude-plugins
```

Answer `y` to add the marketplace, then pick a scope.

On tailgate 0.9 or gh-ci 0.8 and missing Tasks, the path underline, the Neovim mirror or Running actions? They moved into their own plugins: see [MIGRATION.md](MIGRATION.md#the-2026-12-04-split).

Had `ci-watch` or `follow` installed? They were renamed to `gh-ci` and `tailgate`: paste the prompt in [MIGRATION.md](MIGRATION.md) into Claude Code and it moves your installs and `/config` options over.
