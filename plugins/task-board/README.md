# task-board

A Claude Code mod that answers one question: which task is each of my sessions working on, and which work is stuck? It is for the workflow where each GitHub issue gets its own git worktree, branch and PR, and several Claude sessions work in parallel, one per worktree.

A pane lists each worktree of the session's repo (`git worktree list`), with:

- **Branch, PR and issue:** the open PR whose head is the branch, and the issue it closes (`closingIssuesReferences`). A branch with no PR yet and a name like `issue-12-login` or `12-login` shows that issue as a guess.
- **live:** a running `claude` process has its cwd inside the worktree (Linux `/proc`; where there is none nothing reads as live, so idle trees can show STALE).
- **STALE:** not live, and no commit or changed file in the worktree for over two hours: likely a crashed session.
- **COLLISION:** two worktrees changed the same file, by each branch's diff against its merge-base with the default branch plus uncommitted and untracked files. The shared file names are listed.

The pane refreshes every 60 seconds while it is open and does nothing while it is closed. Each refresh is one `gh pr list`, plus one `gh issue list` only when a linked issue's title is not yet known.

## Commands

| Command | Does |
| --- | --- |
| `/task-board` | open the pane, or close it if open |

## Install

In a Claude Code terminal session:

```
/plugin install task-board --marketplace tidefox/claude-plugins
```

Answer `y` to add the marketplace, then pick a scope.
