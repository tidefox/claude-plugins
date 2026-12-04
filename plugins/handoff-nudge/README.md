# handoff-nudge

A Claude Code mod that answers one question: is now the cheap moment to hand off and start fresh?

While the prompt cache is warm, re-reading the context is cheap and a handoff note costs little. Once the cache expires, the next turn re-writes the whole context at full price, and autocompact is lossy. So the mod nudges you at the two moments a handoff pays off, and never nags: one toast per crossing.

- **Context threshold:** when a turn ends with the context window past the threshold (default 60%) and the cache warm, a toast says `Context 63%: a good moment to write a handoff (/handoff) and /clear`. It fires once; it re-arms when the fill drops back under (after a `/clear` or a compaction). From the threshold up, `ctx 63%` joins the footer's mode labels.
- **Cache expired:** when you submit a prompt and the engine says the prompt cache has expired (its real lifetime, 5 minutes or 1 hour) with the context above 30%, a toast says the cache expired and a handoff plus `/clear` is cheaper than continuing. Prompts from tasks, schedules and other plugins do not count as you coming back.
- **`/handoff`:** asks the agent to write a handoff note (goal, done, next step, files touched, open questions) where the project keeps them: where `AGENTS.md` or `CLAUDE.md` names a place (an issue comment, a PR body, a file) it goes there, else it is printed in chat. Then it tells you to `/clear`.

The context fill is `$.session.usage()`'s `context.percent` (the last response's input tokens over the model's window), read on `session.measure`. The cache state is its `promptCache` (`isWarm`, `expiresAt`, `ttl`): the engine's own, not a guess. Nothing is estimated.

## Options

| Option | Default | Does |
| --- | --- | --- |
| `thresholdPercent` | 60 | context fill that triggers the first toast |

## Commands

| Command | Does |
| --- | --- |
| `/handoff` | have the agent write the handoff note, then `/clear` |

## Install

In a Claude Code terminal session:

```
/plugin install handoff-nudge --marketplace tidefox/claude-plugins
```

Answer `y` to add the marketplace, then pick a scope.
