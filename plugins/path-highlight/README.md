# path-highlight

A Claude Code mod that underlines, as you type your prompt, any path the agent has touched, in the color of what it did to it.

- **Colors:** read blue, edit amber, write green. When the agent did more than one thing to a file, its latest move wins.
- **Forms:** the absolute path, the project-relative one, or a bare file name with an extension (`pane.tsx`). A path followed by `:12` or a full stop still counts; one inside a longer word does not.
- **What counts as touched:** the `Read`, `Edit`, `Write` and `NotebookEdit` tools, the main agent's and each subagent's. Shell commands (`cat`, `sed -i`, `>`) are not tracked. A `/clear` forgets them all.
- **Only the look:** the draft's text never changes, and a draft that changes without typing (a recalled history entry) is painted too.

## Install

In a Claude Code terminal session:

```
/plugin install path-highlight --marketplace tidefox/claude-plugins
```

Answer `y` to add the marketplace, then pick a scope.
