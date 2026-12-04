# claude-plugins

Claude Code plugins by tidefox. This repository is a plugin marketplace.

| Plugin | What it does |
| --- | --- |
| [gh-ci](plugins/gh-ci) | Watches CI on PRs Claude drafts or opens, and on the branch's PR: a live TUI pane with per-check status, failed jobs' log tails, merge conflicts and unresolved review threads, and a notification when CI settles |
| [tailgate](plugins/tailgate) | Follows the agent like Zed's follow mode: a live sidebar showing the file and lines it is reading, editing or writing, with diffs, a trail, the crons, loops, background shells and monitors it left running, and an optional Neovim mirror |

## Install

In a Claude Code terminal session:

```
/plugin install gh-ci --marketplace tidefox/claude-plugins
/plugin install tailgate --marketplace tidefox/claude-plugins
```

Answer `y` to add the marketplace, then pick a scope.

Had `ci-watch` or `follow` installed? They were renamed to `gh-ci` and `tailgate`: paste the prompt in [MIGRATION.md](MIGRATION.md) into Claude Code and it moves your installs and `/config` options over.
