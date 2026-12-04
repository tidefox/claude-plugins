import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { PANE, renderPane } from './pane'
import { apply, endedIn, isAlive, noteTask } from './tasks'
import { WAITING, waitingOn } from './waiting'

// The engine reads a file's state by scanning it, so each file that reads or writes it declares it itself.
/** Background work: a /clear leaves it be (no session.end hook), since it goes on running. */
const tasks = atom({ plugin: 'bg-tasks', key: 'tasks' } as const, [])
/** What the session is doing, and the reason the person was last notified of: the one notice per wait. */
const session = atom({ plugin: 'bg-tasks', key: 'session' } as const, { status: 'idle' as const })
const waiting = atom({ plugin: 'bg-tasks', key: 'waiting' } as const, null)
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

  // The session blocks on the person (a dialog opens, or its turn ends with work still running): one notice when the window is not in front.
  on('session.state', async ($, e, next) => {
    const now = { status: e.status, ...(e.waitingFor ? { waitingFor: e.waitingFor } : {}) }
    await update($, session, () => now).catch(() => {})
    const why = waitingOn(now, await read($, tasks), await $.clock.now()) ?? null
    const told = await read($, waiting)
    await update($, waiting, () => why).catch(() => {})
    if (why && !told) {
      // `unknown` where the terminal does not say: told then, since the person may be away.
      const focus = await $.state.get({ plugin: 'engine', key: 'focus' }).catch(() => undefined)
      if (focus?.value !== 'focused') await $.ui.notify(`${WAITING}: ${why}`, { title: 'bg-tasks' }).catch(() => {})
    }
    return next(e)
  })

  // The footer's mode labels gain `waiting on you` and `2 tasks`; whoever draws the footer draws them.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const t = await $.clock.now()
    const list = await read($, tasks)
    const n = list.filter(x => isAlive(x, t)).length
    const labels = [...(waitingOn(await read($, session), list, t) ? [WAITING] : []), ...(n > 0 ? [`${n} ${n === 1 ? 'task' : 'tasks'}`] : [])]
    if (labels.length === 0) return next(e)
    return next({ ...e, props: { ...e.props, modes: [...e.props.modes, ...labels] } })
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, renderPane)
}
