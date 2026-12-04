import { expect, mock, test } from 'claude-code/testing'

const NOW = Date.parse('2026-10-09T12:00:00Z')
const PORCELAIN = 'worktree /r/app\nHEAD a\nbranch refs/heads/main\n\nworktree /r/w1\nHEAD b\nbranch refs/heads/issue-1-a\n\nworktree /r/w2\nHEAD c\nbranch refs/heads/issue-2-b\n\nworktree /r/w3\nHEAD d\nbranch refs/heads/issue-3-merged\n'

const PANE = {
  plugin: 'task-board',
  component: 'Pane',
  requestId: 'task-board',
  props: { title: 'task-board', isFocused: false, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 24 }, view: {} } as never,
} as const

test('lists worktrees with PR, issue, live, stale and shared files, only while open', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.close', () => ({ value: undefined }) as never)
  on('config.list', () => ({ value: [{ key: 'theme', value: 'dark' }] }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  let calls = 0
  const mergeBases: string[] = []
  const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }) as never
  on('process.run', (_, e) => {
    const [cmd, ...a] = e.argv
    calls++
    if (cmd === 'sh') return ok('/r/w1/src\tclaude\n')
    if (cmd === 'gh' && a[0] === 'pr') return ok(JSON.stringify([{ number: 7, title: 'A', headRefName: 'issue-1-a', baseRefName: 'dev', closingIssuesReferences: [{ number: 1 }] }]))
    if (cmd === 'gh') return ok(JSON.stringify([{ number: 1, title: 'First task' }, { number: 2, title: 'Second task' }]))
    if (a[0] === 'worktree') return ok(PORCELAIN)
    if (a[0] === 'symbolic-ref') return ok('origin/main\n')
    const sub = a[2]
    if (sub === 'log') return ok(`${NOW / 1000 - 3 * 3600}\n`)
    if (sub === 'merge-base') {
      mergeBases.push(`${a[1]} ${a[4]}`)
      return ok('mb\n')
    }
    if (sub === 'status') return ok(a[1] === '/r/w2' ? ' M own.ts\n' : '')
    if (sub === 'diff') return ok(a[1] === '/r/app' ? '' : 'shared.ts\0own.ts\0')
    return ok('')
  })
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: NOW - 3 * 3600_000, isSymlink: false } }) as never)
  await $.session.start({ cwd: '/r/app', surface: 'terminal', isInteractive: true })

  await clock.advance(120_000)
  expect(calls).toBe(0)

  await $.command.run({ command: 'task-board' } as never)
  await clock.advance(1000)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /4 worktrees/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /#1 First task · PR #7/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /#2 Second task · no PR/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /live/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /STALE 3h/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /issue-2-b: own\.ts, shared\.ts/ })).toBeDefined()
  // The PR's base is `dev`; a worktree with no PR is measured against the default branch.
  expect(mergeBases).toContain('/r/w1 origin/dev')
  expect(mergeBases).toContain('/r/w2 origin/main')
  // w3 is a squash-merged leftover (no PR, clean, no session): it shows as a row but takes no part in collisions.
  expect(await ui.find({ type: 'Text', text: /issue-3-merged/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /issue-3-merged: / })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /2 CLASH/ })).toBeDefined()
  await ui.unmount()

  // Refreshed each minute while open; the toggle closes it and the asking stops.
  const open = calls
  await clock.advance(61_000)
  expect(calls).toBeGreaterThan(open)
  await $.command.run({ command: 'task-board' } as never)
  const closed = calls
  await clock.advance(180_000)
  expect(calls).toBe(closed)
})
