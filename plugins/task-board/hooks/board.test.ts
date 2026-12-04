import { expect, test } from 'claude-code/testing'

import { STALE_MS, basesFor, claudeCwds, collisions, isStale, issueFromBranch, matchPr, parsePrs, parseWorktrees, takesPartInCollisions, worktreeOf } from './board'

const PORCELAIN = `worktree /r/app
HEAD aaa
branch refs/heads/main

worktree /r/app/.claude/worktrees/issue-12-login
HEAD bbb
branch refs/heads/issue-12-login

worktree /r/gone
HEAD ccc
branch refs/heads/old
prunable gitdir file points to non-existent location

worktree /r/detached
HEAD ddd
detached
`

test('reads git worktree list --porcelain, leaving out prunable and bare ones', () => {
  expect(parseWorktrees(PORCELAIN)).toEqual([
    { path: '/r/app', branch: 'main', isMain: true },
    { path: '/r/app/.claude/worktrees/issue-12-login', branch: 'issue-12-login', isMain: false },
    { path: '/r/detached', branch: null, isMain: false },
  ])
  expect(parseWorktrees('worktree /r/bare.git\nbare\n')).toEqual([])
})

test('finds the worktree a claude process is in, the deepest one', () => {
  const trees = parseWorktrees(PORCELAIN)
  const procs = ['/r/app/.claude/worktrees/issue-12-login/src\tclaude --resume', '/r/app\tvim claude.md', '/r/detached\tnode /usr/lib/claude --x', '/x\tclaude'].join('\n')
  expect(claudeCwds(procs)).toEqual(['/r/app/.claude/worktrees/issue-12-login/src', '/r/detached', '/x'])
  expect(worktreeOf('/r/app/.claude/worktrees/issue-12-login/src', trees)?.branch).toBe('issue-12-login')
  expect(worktreeOf('/r/app/lib', trees)?.branch).toBe('main')
  expect(worktreeOf('/r/application', trees)).toBeUndefined()
})

test('matches PRs on the head branch, and the issue they close, else the one the branch is named for', () => {
  const prs = parsePrs(JSON.stringify([{ number: 34, title: 'Login', headRefName: 'issue-12-login', baseRefName: 'dev', closingIssuesReferences: [{ number: 12 }] }, { number: 5, title: 'x', headRefName: 'fix', closingIssuesReferences: [] }]))
  expect(matchPr('issue-12-login', prs)).toMatchObject({ pr: { number: 34 }, issue: 12 })
  expect(matchPr('fix', prs)).toMatchObject({ pr: { number: 5 }, issue: null })
  expect(matchPr('feat/9-search', prs)).toEqual({ pr: undefined, issue: 9 })
  expect(matchPr(null, prs)).toEqual({ pr: undefined, issue: null })
  expect([issueFromBranch('issue12'), issueFromBranch('v2-fix'), issueFromBranch('main')]).toEqual([12, null, null])
})

test('names the files two worktrees both touch', () => {
  const found = collisions([
    { path: '/a', label: 'a', files: ['x.ts', 'y.ts'] },
    { path: '/b', label: 'b', files: ['y.ts', 'z.ts'] },
    { path: '/c', label: 'c', files: ['q.ts'] },
  ])
  expect(found.get('/a')).toEqual([{ with: 'b', files: ['y.ts'] }])
  expect(found.get('/b')).toEqual([{ with: 'a', files: ['y.ts'] }])
  expect(found.has('/c')).toBe(false)
})

test('is stale only when no session is live and nothing moved for over two hours', () => {
  const now = 10 * STALE_MS
  expect(isStale(false, now - STALE_MS - 1, now)).toBe(true)
  expect(isStale(false, now - STALE_MS, now)).toBe(false)
  expect(isStale(true, 0, now)).toBe(false)
})

test('measures a worktree against its PR base, else the default branch', () => {
  const [pr] = parsePrs(JSON.stringify([{ number: 1, title: 't', headRefName: 'a', baseRefName: 'dev', closingIssuesReferences: [] }]))
  expect(pr?.baseRefName).toBe('dev')
  expect(basesFor(pr, 'origin/main')).toEqual(['origin/dev', 'origin/main'])
  expect(basesFor(undefined, 'origin/main')).toEqual(['origin/main'])
  expect(basesFor(undefined, null)).toEqual([])
})

test('leaves a squash-merged leftover out of collisions: no PR, nothing uncommitted, no session', () => {
  expect(takesPartInCollisions(false, false, false)).toBe(false)
  expect([takesPartInCollisions(true, false, false), takesPartInCollisions(false, true, false), takesPartInCollisions(false, false, true)]).toEqual([true, true, true])
})
