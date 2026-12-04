import { atom, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { add, answerLines, describeCall, noteRow } from './entries'
import { PANE, renderPane } from './pane'

// The engine reads a file's state by scanning it, so each file that reads or writes it declares it itself.
/** Kept across /clear and a reload: it is the session's memory, and a row that left the transcript just cannot be jumped to. */
const entries = atom({ plugin: 'prompt-index', key: 'entries' } as const, [])

async function note($: EngineInterface, kind: 'prompt' | 'answer' | 'allowed' | 'denied', text: string) {
  const at = await $.clock.now()
  await update($, entries, list => add(list, kind, at, text))
}

export const register: Register = on => {
  // A permission dialog that showed (tool and subject), until its call ends; and the calls that went on to run.
  const asked: string[] = []
  const ran = new Set<string>()

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'prompt-index',
      description: 'prompt-index: toggle the pane of what you asked and answered this session',
      immediate: true,
    })
    return next(e)
  })

  on('command.run', { command: 'prompt-index' }, async $ => {
    if ((await $.ui.panes()).some(p => p.id === PANE)) {
      await $.ui.close({ id: PANE })
      return { text: 'prompt-index is closed.' }
    }
    await $.ui.open({ id: PANE, title: 'prompt-index', columns: 64, focus: true, closeOnEscape: true })
    // Newest at the bottom.
    await $.ui.scroll({ in: PANE, to: 'end' }).catch(() => {})
    return { text: 'prompt-index is open.' }
  })

  // The person's own typed prompts; a slash command, a notification or a plugin's prompt is not one.
  on('prompt.submit', async ($, e, next) => {
    if (e.origin.kind === 'composer' && !e.command && !e.isMeta && e.text.trim() !== '') await note($, 'prompt', e.text).catch(() => {})
    return next(e)
  })

  // The person's rows in the transcript, so a prompt can be jumped to.
  on('ui.render', { component: 'UserMessage' }, ($, e, next) => {
    if (e.props.origin.kind === 'composer') noteRow(e.requestId, e.props.text)
    return next(e)
  }).catch(($, e, next) => next(e))

  // A permission dialog showed; its answer is whether the call then ran. Observed, never answered.
  on('classic.PermissionRequest', ($, e, next) => {
    if (e.tool_name !== 'AskUserQuestion') asked.push(describeCall(e.tool_name, e.tool_input))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.run', ($, e, next) => {
    if (e.tool_use_id) ran.add(e.tool_use_id)
    return next(e)
  }).catch(($, e, next) => next(e))

  // Its own catch, no fallback: one that ran `next` again would run the tool twice.
  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    try {
      if (e.tool === 'AskUserQuestion') {
        const lines = answerLines((result as { result?: unknown }).result)
        if (lines) await note($, 'answer', lines)
      } else {
        const subject = describeCall(e.tool, e)
        const at = asked.indexOf(subject)
        if (at >= 0) {
          asked.splice(at, 1)
          await note($, e.tool_use_id && ran.has(e.tool_use_id) ? 'allowed' : 'denied', subject)
        }
      }
      if (e.tool_use_id) ran.delete(e.tool_use_id)
    } catch {}
    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, renderPane)
}
