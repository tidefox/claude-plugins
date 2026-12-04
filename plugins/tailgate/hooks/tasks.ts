import { atom, update } from 'claude-code'
import type { EngineInterface, ToolCallResult } from 'claude-code'

import type { BackgroundTask } from '../types'
import { oneLine } from './text'

const tasks = atom({ plugin: 'tailgate', key: 'tasks' } as const, [])

/** How long past its fire time a one-shot cron or a wakeup stays listed: the turn it starts may be queued. */
const FIRE_GRACE_MS = 60_000
const ENDED = /^(completed|failed|killed|stopped|cancell?ed|timed?_?out|error)$/i

/** Whether the task still stands at `t`: no task tells the engine's list, so each kind's own end is reckoned here. */
export function isAlive(task: BackgroundTask, t: number): boolean {
  if (task.endsAt !== undefined && t >= task.endsAt) return false
  if (task.kind === 'wakeup' || (task.kind === 'cron' && !task.recurring)) return task.dueAt === null || t < task.dueAt + FIRE_GRACE_MS
  if (task.kind === 'monitor') return task.dueAt === null || t < task.dueAt
  return true
}

/** The task a finished tool call started, or the id it stopped: undefined when it did neither. */
export function taskOf(tool: string, input: Record<string, unknown>, result: unknown, t: number): { start?: BackgroundTask; stop?: string } | undefined {
  const r = (result ?? {}) as Record<string, unknown>
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  if (tool === 'CronCreate' && str(r.id)) {
    const maxAge = num(r.maxAgeMs)
    return {
      start: {
        id: str(r.id),
        kind: 'cron',
        label: oneLine(str(input.prompt)),
        schedule: str(r.humanSchedule) || str(input.cron),
        recurring: r.recurring !== false,
        dueAt: num(r.nextFireAt),
        startedAt: t,
        ...(maxAge ? { endsAt: t + maxAge } : {}),
      },
    }
  }
  if (tool === 'CronDelete') return { stop: str(input.id) || str(r.id) }
  // The /loop holds one pending wakeup: a new one replaces it, `stop` ends it.
  if (tool === 'ScheduleWakeup') {
    if (input.stop === true || r.stopped === true) return { stop: 'wakeup' }
    const due = num(r.scheduledFor)
    return due === null ? undefined : { start: { id: 'wakeup', kind: 'wakeup', label: oneLine(str(input.reason) || str(input.prompt)), dueAt: due, startedAt: t } }
  }
  // A command run in the background, or one the person backgrounded by hand.
  if (tool === 'Bash' && str(r.backgroundTaskId)) {
    return { start: { id: str(r.backgroundTaskId), kind: 'shell', label: oneLine(str(input.description) || str(input.command)), dueAt: null, startedAt: t } }
  }
  if (tool === 'Monitor' && str(r.taskId)) {
    const timeout = num(r.timeoutMs) ?? 0
    return { start: { id: str(r.taskId), kind: 'monitor', label: oneLine(str(input.description) || str(input.command)), dueAt: timeout > 0 ? t + timeout : null, startedAt: t } }
  }
  if (tool === 'TaskStop') return { stop: str(r.task_id) || str(input.task_id) || str(input.shell_id) }
  return undefined
}

/** The ids a task notification says have ended: its `<task-id>`s whose `<status>` is final. A monitor's event carries none. */
export function endedIn(text: string): string[] {
  const ids: string[] = []
  for (const [block = ''] of text.matchAll(/<task-notification>[\s\S]*?<\/task-notification>/g)) {
    const id = /<task-id>([^<]+)<\/task-id>/.exec(block)?.[1]?.trim()
    const status = /<status>([^<]+)<\/status>/.exec(block)?.[1]?.trim() ?? ''
    if (id && ENDED.test(status)) ids.push(id)
  }
  return ids
}

/** Starts or stops a listed task from a tool call that finished, and drops what has run out. */
export async function noteTask($: EngineInterface, tool: string, input: Record<string, unknown>, ran: ToolCallResult) {
  if (ran.isError === true || ran.deny !== undefined) return
  const found = taskOf(tool, input, ran.result, await $.clock.now())
  if (found) await apply($, found.start, found.stop ? [found.stop] : [])
}

export async function apply($: EngineInterface, start: BackgroundTask | undefined, stopped: string[]) {
  const t = await $.clock.now()
  await update($, tasks, list => [...(start ? [start] : []), ...list.filter(x => x.id !== start?.id && !stopped.includes(x.id) && isAlive(x, t))])
}
