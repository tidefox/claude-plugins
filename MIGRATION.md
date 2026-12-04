# Migrating from ci-watch and follow

On 2026-12-04 two plugins were renamed, with no alias left behind:

| Old | New | Command |
| --- | --- | --- |
| `ci-watch` | `gh-ci` | `/ci` → `/gh-ci` |
| `follow` | `tailgate` | `/follow` → `/tailgate` |

Old installs stop getting updates, and `/config` options saved under the old names don't carry over on their own. Paste the prompt below into Claude Code (any directory) and it migrates everything for you.

## Prompt

```text
Migrate my Claude Code plugins from tidefox's marketplace: `ci-watch` was renamed to `gh-ci`, and `follow` was renamed to `tailgate`. Do the whole migration yourself and only stop to ask me if something below is ambiguous.

1. Find the marketplace. Run `claude plugin marketplace list` and find the one whose source is the GitHub repo `tidefox/claude-plugins` (usually named `tidefox-plugins`). Call its name MKT. If there is none, tell me that nothing needs migrating and stop. Run `claude plugin marketplace update MKT`.

2. Find every old install. Run `claude plugin list --json` and note each install of `ci-watch@MKT` and `follow@MKT` with its scope (user, project or local) and whether it is enabled. Also read the settings file for each scope: `~/.claude/settings.json` (user), `.claude/settings.json` (project) and `.claude/settings.local.json` (local) in the current directory. Note the following under the old ids:
   - `enabledPlugins`
   - `pluginConfigs["<old>@MKT"].options`
   If no old install and no old settings exist, tell me and stop.

3. Record the old options before changing anything. Print them back to me as a table.

4. For each old install, in its own scope:
   - `claude plugin uninstall <old>@MKT --scope <scope>`
   - `claude plugin install <new>@MKT --scope <scope>`
   - If the old one was disabled, run `claude plugin disable <new>@MKT --scope <scope>` so it stays off.

5. Carry the options over. The option names are unchanged:
   - ci-watch → gh-ci: `pollSeconds`, `onFinish`, `blockBackground`
   - follow → tailgate: `codeBackground`. If follow had `nvimServer`, also install `nvim-mirror@MKT` in that scope and put `nvimServer` under it.

   For each scope that had options, write them under `pluginConfigs["<new>@MKT"].options` in that same settings file. For user scope, you may instead use `claude plugin configure <new>@MKT --values-stdin`, which takes a JSON object of strings. If you edit a file, edit the JSON precisely: keep every other key, never write invalid JSON, and keep the file's indentation. Then delete the now-dead `pluginConfigs["<old>@MKT"]` and `enabledPlugins["<old>@MKT"]` entries if they are still there.

6. Verify:
   - `claude plugin list --json` shows `gh-ci@MKT` and/or `tailgate@MKT` installed in the same scopes the old ones were, with the same enabled state.
   - Neither old id is left in that list or in any of the three settings files.
   - `claude plugin configure <new>@MKT --json` shows the carried options.
   If any check fails, fix it and check again.

7. Report briefly what you migrated, per scope, and the options carried. Tell me to restart Claude Code and use `/gh-ci` and `/tailgate` from now on.

Don't touch any other plugin or marketplace, and don't delete the plugin cache folders by hand.
```

## The 2026-12-04 split

gh-ci 0.9.0 and tailgate 0.10.0 each do one thing now. Their other features moved into plugins of their own:

| Feature | Was in | Now in | Command |
| --- | --- | --- | --- |
| Running actions block | gh-ci | `gh-actions` | `/gh-actions` |
| Tasks block and the footer's `N tasks` | tailgate | `bg-tasks` | `/bg-tasks` |
| Paths underlined in the prompt | tailgate | `path-highlight` | none |
| Neovim mirror (`nvimServer`) | tailgate | `nvim-mirror` | none |

Install the ones you used, in the same scope as tailgate or gh-ci:

```
/plugin install bg-tasks --marketplace tidefox/claude-plugins
```

Changes in behaviour:
- `nvimServer` does not carry over: set it again under nvim-mirror in `/config`. The mirror now follows the agent's moves only, not what you pin in tailgate's pane, and tailgate's `n` button is gone.
- gh-actions lists runs in the session's repo only, not in the repos of PRs gh-ci watches. It polls while its pane is open, with its own `pollSeconds` and `blockBackground`.
- path-highlight learns paths from Read, Edit, Write and NotebookEdit, not from shell commands or search hits.
- bg-tasks sees only the tasks started while it is loaded.
- tailgate's footer chips are now plain footer labels on one row, beside other mods' labels, instead of its own two-row block.
