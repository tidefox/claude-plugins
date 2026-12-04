# prompt-index

A Claude Code mod that answers one question: what did I ask and answer in this session? In a long transcript your own prompts get lost, and an answered question or permission prompt is gone once it scrolls off. A pane keeps them in one list.

- **Entries, newest at the bottom:** each prompt you typed (time and first line), the answers you gave to questions (`AskUserQuestion`, as `question → answer`), and the permission dialogs you answered, `✓` when the call then ran and `✗` when it did not. Slash commands, task notifications and plugins' prompts are not listed. The last 200 are kept.
- **Keys:** Tab or the arrows pick a row, Enter expands its full text, Enter again folds it. On an expanded prompt, `p` puts it back in the prompt box (over the draft) and `j` scrolls the transcript to it. Esc hands the keys back and closes the pane.
- **Limits:** a permission decision is inferred (a dialog showed, then the call ran or did not), since the API does not report which button was pressed. `j` finds a prompt's transcript row by its text among the rows drawn this session, so a prompt whose row was never drawn (or was cleared) has no jump key. The list is the session's memory: a `/clear` leaves it, a restart empties it.

## Commands

| Command | Does |
| --- | --- |
| `/prompt-index` | open the pane, or close it when open |

## Install

In a Claude Code terminal session:

```
/plugin install prompt-index --marketplace tidefox/claude-plugins
```

Answer `y` to add the marketplace, then pick a scope.
