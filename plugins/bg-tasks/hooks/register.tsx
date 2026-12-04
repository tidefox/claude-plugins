import { atom, read } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { PANE, renderPane } from './pane'
import { apply, endedIn, isAlive, noteTask } from './tasks'

// The engine reads a file's state by scanning it, so each file that reads or writes it declares it itself.
/** Background work: a /clear leaves it be (no session.end hook), since it goes on running. */
const tasks = atom({ plugin: 'bg-tasks', key: 'tasks' } as const, [])
/** How often the countdowns and subagent rows redraw, and run-out tasks drop: no event redraws a subagent's start or end. */
const TASK_TICK_MS = 15_000

const openPane = ($: EngineInterface) => $.ui.open({ id: PANE, title: 'bg-tasks', columns: 64, rows: 12 })

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'bg-tasks',
      description: 'bg-tasks: open the pane of crons, loops, background shells, monitors and subagents still running',
      immediate: true,
    })
    $.clock.every(TASK_TICK_MS, async () => {
      const list = await read($, tasks)
      const t = await $.clock.now()
      if (list.some(x => !isAlive(x, t))) await apply($, undefined, [])
      else $.ui.invalidate('ui.render')
    })
    return next(e)
  })

  on('command.run', { command: 'bg-tasks' }, async ($, e) => {
    await openPane($)
    return { text: 'bg-tasks is open.' }
  })

  // Its own catch, no fallback: one that ran `next` again would run the tool twice.
  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    await noteTask($, String(e.tool), e as unknown as Record<string, unknown>, ran).catch(() => {})
    return ran
  })

  // A task's notification says it ended: off the list.
  on('prompt.submit', async ($, e, next) => {
    if (e.origin.kind === 'task-notification') {
      const ids = endedIn(e.text)
      if (ids.length > 0) await apply($, undefined, ids).catch(() => {})
    }
    return next(e)
  })

  // The footer's mode labels gain `2 tasks`; whoever draws the footer draws it.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const t = await $.clock.now()
    const n = (await read($, tasks)).filter(x => isAlive(x, t)).length
    if (n === 0) return next(e)
    return next({ ...e, props: { ...e.props, modes: [...e.props.modes, `${n} ${n === 1 ? 'task' : 'tasks'}`] } })
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, renderPane)
}
