import type { BackgroundTask } from '../types'
import { isAlive } from './tasks'

/** What the session is doing, as `session.state` reports it. */
export type SessionNow = { status: 'busy' | 'waiting' | 'idle'; waitingFor?: string }

export const WAITING = 'waiting on you'

/**
 * Why the session is blocked on the person, or undefined when it is not.
 * `waiting` is the engine's own word for an open dialog; `idle` with a shell or monitor still running means the agent
 * ended its turn and only the person can start the next, unless a cron or a wakeup will start it by itself.
 * shortcut: a prompt typed ahead and queued is not visible to a mod, so it counts as nothing queued; upgrade if the API shows the queue.
 */
export function waitingOn(now: SessionNow, tasks: BackgroundTask[], t: number): string | undefined {
  if (now.status === 'waiting') {
    if (now.waitingFor === 'permission prompt') return 'a permission prompt is open'
    if (now.waitingFor === 'input needed' || now.waitingFor === 'dialog open') return 'a question is open'
    return `${now.waitingFor ?? 'a request'} is open`
  }
  if (now.status !== 'idle') return undefined
  const alive = tasks.filter(x => isAlive(x, t))
  if (alive.some(x => x.kind === 'cron' || x.kind === 'wakeup')) return undefined
  const n = alive.length
  return n > 0 ? `the turn ended with ${n} ${n === 1 ? 'task' : 'tasks'} still running` : undefined
}
