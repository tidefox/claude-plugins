# nvim-mirror

A Claude Code mod that mirrors the agent in your Neovim: each file the agent reads, edits or writes opens there at the line it is on.

- **Follows** the main agent's and each subagent's `Read` (at the line it read from), `Edit` (at the first line of the text it replaces) and `Write` (at the top), as each call starts.
- **Setup:** start Neovim with `nvim --listen /tmp/nvim-follow.sock` and set `nvimServer` in `/config` to that address. With it unset, the mod does nothing. If Neovim does not answer, or `nvim` is not on `PATH`, the status line says so.
- **Agent moves only:** it mirrors what the agent does, not what you do in tailgate's pane; pinning a file there does not open it in Neovim.

## Install

In a Claude Code terminal session:

```
/plugin install nvim-mirror --marketplace tidefox/claude-plugins
```

Answer `y` to add the marketplace, then pick a scope.
