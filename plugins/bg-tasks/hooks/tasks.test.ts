import { expect, test } from 'claude-code/testing'

import { endedIn, isAlive, taskOf } from './tasks'
import { ago, clip, oneLine } from './text'

test('reads which task a call starts or stops, and when each kind runs out', async () => {
  expect(taskOf('ScheduleWakeup', { stop: true }, { stopped: true }, 0)).toEqual({ stop: 'wakeup' })
  expect(taskOf('TaskStop', { task_id: 'b9' }, { message: '', task_id: 'b9', task_type: 'shell' }, 0)).toEqual({ stop: 'b9' })
  expect(taskOf('Bash', { command: 'ls' }, { stdout: '', stderr: '', interrupted: false }, 0)).toBeUndefined()
  const once = taskOf('CronCreate', { cron: '30 14 * * *', prompt: 'remind me', recurring: false }, { id: 'c2', humanSchedule: 'at 14:30', recurring: false, nextFireAt: 1000 }, 0)?.start
  expect(once && isAlive(once, 1000 + 59_000)).toBe(true)
  expect(once && isAlive(once, 1000 + 61_000)).toBe(false)
  const persistent = taskOf('Monitor', { description: 'd', timeout_ms: 0 }, { taskId: 'm2', timeoutMs: 0, persistent: true }, 0)?.start
  expect(persistent && isAlive(persistent, 1e12)).toBe(true)
  expect(endedIn('<task-notification><task-id>x</task-id><status>killed</status></task-notification>')).toEqual(['x'])
  expect(endedIn('<task-notification><task-id>x</task-id></task-notification>')).toEqual([])
})

test('folds, clips and ages labels in terminal cells', async () => {
  expect(oneLine('cd /work && npm run\n  dev')).toBe('npm run dev')
  expect(clip('abcdef', 4)).toBe('abc…')
  expect(clip('日本語', 4)).toBe('日…')
  expect([ago(5_000), ago(180_000), ago(7_200_000)]).toEqual(['5s', '3m', '2h'])
})
