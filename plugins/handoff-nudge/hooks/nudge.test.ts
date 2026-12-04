import { expect, test } from 'claude-code/testing'

import { FRESH, onMeasure, onSubmit } from './nudge'

test('toasts once per crossing of the threshold, and again after the fill drops back', async () => {
  let s = FRESH
  const feed = (pct: number | undefined, warm = true) => {
    const step = onMeasure(s, pct, warm, 60)
    s = step.next
    return step.toast
  }
  expect(feed(40)).toBeUndefined()
  expect(feed(61)).toBe('Context 61%: a good moment to write a handoff (/handoff) and /clear')
  expect(feed(75)).toBeUndefined()
  expect(feed(10)).toBeUndefined() // compacted or cleared
  expect(feed(60)).toContain('Context 60%')
  s = FRESH
  expect(feed(70, false)).toBeUndefined() // cold cache: left for the next prompt, not marked
  expect(s.isNudged).toBe(false)
  expect(feed(undefined)).toBeUndefined()
  expect(s.pct).toBeNull()
})

test('toasts on a prompt into a cold cache only when the context is worth saving', async () => {
  const at = (pct: number | null) => ({ ...FRESH, pct })
  expect(onSubmit(at(45), false, 90).toast).toBeUndefined() // still warm, or nothing cached
  expect(onSubmit(at(25), true, 90).toast).toBeUndefined() // small context
  expect(onSubmit(at(null), true).toast).toBeUndefined()
  expect(onSubmit(at(45), true, 61).toast).toBe('Prompt cache expired after 61 min idle, context at 45%: a handoff + /clear is cheaper than continuing')
  expect(onSubmit(at(30), true).toast).toBe('Prompt cache expired, context at 30%: a handoff + /clear is cheaper than continuing')
})
