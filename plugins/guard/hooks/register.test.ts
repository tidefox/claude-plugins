import { expect, test } from 'claude-code/testing'

type Run = { exitCode: number; stdout: string; stderr: string; isStdoutTruncated: boolean; isStderrTruncated: boolean }

/** A session in /work/app, home /home/me, and a `process.run` that answers git and find from `answers`. */
function setup($: any, on: any, answers: Record<string, string> = {}) {
  const toasts: string[] = []
  const ran: string[] = []
  on('env.get', () => ({ value: '/home/me' }) as never)
  on('session.cwd', () => ({ value: '/work/app' }) as never)
  on('session.root', () => ({ value: '/work/app' }) as never)
  on('ui.toast', (_: unknown, e: { text: string }) => (toasts.push(e.text), { value: undefined }) as never)
  on('tool.call', () => ({ result: {} as never, text: 'ran' }))
  on('process.run', (_: unknown, e: { argv: string[] }) => {
    const key = e.argv.slice(0, 3).join(' ')
    ran.push(key)
    const stdout = Object.entries(answers).find(([k]) => key.startsWith(k))?.[1]
    return { value: { exitCode: stdout === undefined ? 1 : 0, stdout: stdout ?? '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } satisfies Run } as never
  })
  return { toasts, ran }
}

test('refuses a command that throws work away, says what is lost, toasts, and runs nothing', async ($, on) => {
  const { toasts } = setup($, on, { 'git status': ' M a.ts\n M b.ts\n?? new.ts\n' })
  const out = await $.tool.call({ tool: 'Bash', command: 'git reset --hard' })
  expect(out.deny).toContain('guard blocked `git reset --hard`')
  expect(out.deny).toContain('2 files with uncommitted changes would be overwritten')
  expect(out.deny).toContain('Only the user may authorize')
  expect(out.deny).toContain('GUARD=off')
  expect(toasts).toEqual(['guard blocked: git reset --hard'])

  const clean = await $.tool.call({ tool: 'Bash', command: 'git clean -fdx' })
  expect(clean.deny).toContain('1 untracked file or folder would be deleted')
})

test('says what a stash drop and an rm would lose', async ($, on) => {
  setup($, on, { 'git stash list': 'stash@{0}: WIP\nstash@{1}: WIP\n', 'find /tmp/x -type': '/tmp/x/a\n/tmp/x/b\n/tmp/x/c\n' })
  expect((await $.tool.call({ tool: 'Bash', command: 'git stash clear' })).deny).toContain('2 stashes saved now')
  expect((await $.tool.call({ tool: 'Bash', command: 'rm -rf /tmp/x' })).deny).toContain('3 files under /tmp/x would be deleted')
  expect((await $.tool.call({ tool: 'Bash', command: 'rm -rf ~' })).deny).toContain('Everything under it')
})

test('still refuses when the loss cannot be counted', async ($, on) => {
  setup($, on)
  const out = await $.tool.call({ tool: 'Bash', command: 'git reset --hard' })
  expect(out.deny).toContain('guard blocked')
  expect(out.deny).not.toContain('would be overwritten')
})

test('GUARD=off lets the human-approved command through', async ($, on) => {
  const { toasts } = setup($, on)
  expect((await $.tool.call({ tool: 'Bash', command: 'GUARD=off git reset --hard' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'git reset --hard # GUARD=off' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'GUARD=offline git reset --hard' })).deny).toBeDefined()
  expect(toasts).toEqual(['guard blocked: git reset --hard'])
})

test('judges a force push by the branch it would update', async ($, on) => {
  setup($, on, { 'git rev-parse --abbrev-ref': 'main\n', 'git symbolic-ref --short': 'origin/trunk\n' })
  expect((await $.tool.call({ tool: 'Bash', command: 'git push --force' })).deny).toContain('main on the remote')
  expect((await $.tool.call({ tool: 'Bash', command: 'git push -f origin HEAD:trunk' })).deny).toContain('trunk')
  expect((await $.tool.call({ tool: 'Bash', command: 'git push origin main' })).deny).toBeUndefined()
})

test('lets ordinary commands and in-project deletes through, and refuses secret reads', async ($, on) => {
  const { ran, toasts } = setup($, on)
  for (const command of ['ls', 'git status', 'git commit -m "explain reset --hard"', 'rm -rf node_modules', 'cat .env.example']) {
    expect((await $.tool.call({ tool: 'Bash', command })).deny, command).toBeUndefined()
  }
  expect(ran).toEqual([])
  expect((await $.tool.call({ tool: 'Bash', command: 'cat .env' })).deny).toContain('guard blocked `cat .env`')
  expect((await $.tool.call({ tool: 'Bash', command: 'printenv' })).deny).toContain('environment')
  expect(toasts).toEqual(['guard blocked: cat .env', 'guard blocked: printenv'])
})

test('guards the Read tool on secret files', async ($, on) => {
  const { toasts } = setup($, on)
  expect((await $.tool.call({ tool: 'Read', file_path: '/work/app/.env' })).deny).toContain('holds secrets')
  expect((await $.tool.call({ tool: 'Read', file_path: '/home/me/.ssh/id_rsa' })).deny).toContain('GUARD=off')
  expect((await $.tool.call({ tool: 'Read', file_path: '/work/app/.env.example' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Read', file_path: '/work/app/src/main.ts' })).deny).toBeUndefined()
  expect(toasts.length).toBe(2)
})
