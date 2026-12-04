# guard

A Claude Code mod that stops the agent before it destroys work GitHub cannot see or leaks a secret. One question: is this command about to lose something for good?

A hook on `Bash` calls, and on `Read` for the file rules, refuses with a reason the agent reads, and puts a toast on your screen. It applies in every repo.

## What it blocks

- **Git commands that throw local work away:** `git reset --hard`, `git clean` with `-f` or `--force` (`-fd`, `-fdx` too; `-n` dry runs pass), `git stash drop` and `git stash clear`, and `git checkout -- .`, `git checkout .` or `git restore .` on the whole tree (`git restore --staged .` passes).
- **A force push to the default branch or main/master:** `--force`, `-f`, `--force-with-lease`, `--force-if-includes` and a `+refspec`. The default branch is what `origin/HEAD` names. With no refspec it is the checked-out branch that counts. A force push to a feature branch passes.
- **`rm -r` that leaves the project:** a target that resolves outside the session's project directory, or is `~`, `/` or `$HOME`. A target built from another variable cannot be shown to stay inside, so it is blocked too.
- **Printing the environment:** `env` alone and `printenv`. `env FOO=1 make` runs a command and passes.
- **Reading secret files** with a shell command that reads (`cat`, `grep`, `head`, `source`, `cp`, `curl` and the like) or with the `Read` tool: `.env` and `.env.*` except `.env.example`, `*.pem`, `*.key`, `*.p12`, `~/.ssh/**`, `~/.aws/credentials`, `~/.config/gh/hosts.yml`, and `/proc/*/environ`.

When it blocks a reset, clean, checkout/restore, stash drop or `rm`, the reason says what would be lost where that is quick to count: files with uncommitted changes, untracked files, stashes, files under the `rm` target.

## Override

Only a human may authorize a blocked command. The reason tells the agent to ask you, and to run the command again with `GUARD=off` in it (`GUARD=off git reset --hard`) only after you agree. A command containing `GUARD=off` is never checked. The `Read` tool has no command to carry it, so the agent reads through `Bash` then.

## A heuristic, not a sandbox

It reads the command text, not what the shell will do. It looks through quotes, `&&`, `;`, pipes, `$(...)`, `sudo`/`time`/`xargs`, `bash -c` and `eval`, and follows a `cd` earlier in the same line, so `git commit -m "explain reset --hard"` passes. It does not see through here-docs, aliases, functions, scripts the agent writes and then runs, `python -c "open('.env')"`, a symlink into a protected place, or the `Grep` tool aimed at a secret file. A command that is quoted inside a here-doc can be a false positive. Treat it as a seatbelt against an agent's honest mistake, not as protection from one trying to get around it.

## Install

In a Claude Code terminal session:

```
/plugin install guard --marketplace tidefox/claude-plugins
```

Answer `y` to add the marketplace, then pick a scope.
