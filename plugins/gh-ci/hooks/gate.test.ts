import { expect, test } from 'claude-code/testing'

import { findMerged, gatedMerges, mergeBlock } from './gate'
import type { WatchedPr } from '../types'

const pr = (number: number, branch: string, phase: WatchedPr['phase'], buckets: string[] = [], repo = 'acme/app') =>
  ({ url: `https://github.com/${repo}/pull/${number}`, repo, number, branch, phase, checks: buckets.map((bucket, i) => ({ name: `job-${i}`, workflow: 'ci', bucket })) }) as unknown as WatchedPr

test('reads which PR each gh pr merge in a command names', () => {
  expect(gatedMerges('gh pr merge 42 --squash --delete-branch')).toEqual([{ arg: '42' }])
  expect(gatedMerges('gh pr merge')).toEqual([{}])
  expect(gatedMerges('gh pr merge --squash -R acme/app feat/x')).toEqual([{ repo: 'acme/app', arg: 'feat/x' }])
  expect(gatedMerges('gh pr merge https://github.com/acme/app/pull/7 --repo=acme/app')).toEqual([{ arg: 'https://github.com/acme/app/pull/7', repo: 'acme/app' }])
  // A body with spaces is a value, not the PR argument.
  expect(gatedMerges('gh pr merge -b "done; ship it" 9')).toEqual([{ arg: '9' }])
  expect(gatedMerges('git push && gh pr merge 3 && gh pr merge 4 --auto; gh pr merge 5')).toEqual([{ arg: '3' }, { arg: '5' }])
  expect(gatedMerges('gh pr view 3 | cat')).toEqual([])
})

test('lets --auto and MERGE_GATE=off through', () => {
  expect(gatedMerges('gh pr merge 42 --auto --squash')).toEqual([])
  expect(gatedMerges('MERGE_GATE=off gh pr merge 42')).toEqual([])
  expect(gatedMerges('gh pr merge 42 && echo MERGE_GATE=off')).toEqual([])
  expect(gatedMerges('echo NOT_MERGE_GATE=off; gh pr merge 42')).toEqual([{ arg: '42' }])
})

test('finds the watched PR by number, URL, branch or the current branch', () => {
  const list = [pr(42, 'feat', 'failed'), pr(7, 'fix', 'passed'), pr(7, 'other', 'passed', [], 'acme/lib')]
  expect(findMerged(list, { arg: '42' }, '')?.number).toBe(42)
  expect(findMerged(list, { arg: '7' }, '')).toBeUndefined()
  expect(findMerged(list, { arg: '7', repo: 'acme/lib' }, '')?.branch).toBe('other')
  expect(findMerged(list, { arg: 'https://github.com/acme/app/pull/7' }, '')?.branch).toBe('fix')
  expect(findMerged(list, { arg: 'me:fix' }, '')?.number).toBe(7)
  expect(findMerged(list, {}, 'feat')?.number).toBe(42)
  expect(findMerged(list, {}, '')).toBeUndefined()
  expect(findMerged(list, { arg: '99' }, 'feat')).toBeUndefined()
})

test('blocks a merge only on checks that are running or not passing', () => {
  expect(mergeBlock(pr(1, 'a', 'passed', ['pass', 'skipping']))).toBe(null)
  expect(mergeBlock(pr(1, 'a', 'waiting'))).toBe(null)
  expect(mergeBlock(pr(1, 'a', 'no-ci'))).toBe(null)
  const reason = mergeBlock(pr(1, 'a', 'running', ['pass', 'pending', 'fail']))
  expect(reason).toContain('2 of 3 checks')
  expect(reason).toContain('ci / job-1 (● running)')
  expect(reason).toContain('ci / job-2 (✗ failed)')
  expect(reason).not.toContain('job-0')
})
