import { expect, test } from 'claude-code/testing'

import type { BackgroundTask } from '../types'
import { waitingOn } from './waiting'

const task = (kind: BackgroundTask['kind'], dueAt: number | null = null): BackgroundTask => ({ id: kind, kind, label: 'x', dueAt, startedAt: 0 })

test('names what the session waits on, and nothing while it works', async () => {
  expect(waitingOn({ status: 'waiting', waitingFor: 'permission prompt' }, [], 0)).toBe('a permission prompt is open')
  expect(waitingOn({ status: 'waiting', waitingFor: 'dialog open' }, [], 0)).toBe('a question is open')
  expect(waitingOn({ status: 'waiting', waitingFor: 'sandbox request' }, [], 0)).toBe('sandbox request is open')
  expect(waitingOn({ status: 'busy' }, [task('shell')], 0)).toBeUndefined()
})

test('an ended turn waits on the person only while tasks run and nothing will wake it', async () => {
  expect(waitingOn({ status: 'idle' }, [], 0)).toBeUndefined()
  expect(waitingOn({ status: 'idle' }, [task('shell')], 0)).toBe('the turn ended with 1 task still running')
  expect(waitingOn({ status: 'idle' }, [task('shell'), task('monitor')], 0)).toBe('the turn ended with 2 tasks still running')
  expect(waitingOn({ status: 'idle' }, [task('shell'), task('wakeup', 1000)], 0)).toBeUndefined()
  // A one-shot wakeup long past its fire time no longer queues anything.
  expect(waitingOn({ status: 'idle' }, [task('shell'), task('wakeup', 1000)], 1000 + 61_000)).toBe('the turn ended with 1 task still running')
  expect(waitingOn({ status: 'idle' }, [task('monitor', 500)], 600)).toBeUndefined()
})
