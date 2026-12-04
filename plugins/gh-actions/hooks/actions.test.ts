import { expect, mock, test } from 'claude-code/testing'

import { UNFOCUSED_SLOWDOWN, parseHttp, parseRuns } from './register'

type Run = { exitCode: number; stdout: string; stderr: string }

const RUN = { html_url: 'https://github.com/acme/app/actions/runs/7', name: 'ci', display_title: 'Add retries', head_branch: 'feat', event: 'push', run_started_at: '2026-10-09T10:00:00Z' }

/** A fake gh: the repo, and the runs in progress with an ETag (a 304 when the ETag sent still matches, as GitHub does). */
function fakeGh(repo: Run = { exitCode: 0, stdout: 'acme/app\n', stderr: '' }) {
  const served = { full: 0, notModified: 0 }
  const answer = (argv: readonly string[]): Run => {
    if (argv[1] === 'repo') return repo
    const sent = argv[3] === '-H' ? argv[4]?.replace(/^If-None-Match: /, '') : undefined
    if (sent === 'W/"1"') {
      served.notModified++
      return { exitCode: 1, stdout: 'HTTP/2.0 304 Not Modified\r\nEtag: W/"1"\r\n\r\n', stderr: 'gh: HTTP 304' }
    }
    served.full++
    return { exitCode: 0, stdout: `HTTP/2.0 200 OK\r\nEtag: W/"1"\r\n\r\n${JSON.stringify({ workflow_runs: [RUN] })}`, stderr: '' }
  }
  const handler = (_: unknown, e: { argv: readonly string[] }) => ({ value: { ...answer(e.argv), isStdoutTruncated: false, isStderrTruncated: false } }) as never
  return { handler, served }
}

const PANE = {
  plugin: 'gh-actions',
  component: 'Pane',
  requestId: 'gh-actions',
  props: { title: 'gh-actions', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} } as never,
} as const

test('reads in-progress runs, and an answer of gh api -i', () => {
  const [run] = parseRuns({ workflow_runs: [RUN] })
  expect(run).toMatchObject({ url: RUN.html_url, name: 'ci', branch: 'feat' })
  expect(run?.startedAt).toBe(Date.parse('2026-10-09T10:00:00Z'))
  expect(parseHttp('HTTP/2.0 304 Not Modified\r\nETag: W/"abc"\r\nX-Other: 1\r\n\r\n')).toEqual({ status: 304, etag: 'W/"abc"', body: '' })
  expect(parseHttp('HTTP/2.0 200 OK\nEtag: "e"\n\n{"a":1}')).toEqual({ status: 200, etag: '"e"', body: '{"a":1}' })
  expect(parseHttp('').status).toBe(0)
})

test('lists the runs in progress while the pane is open, with ETags, and rests while the window is away', { options: { pollSeconds: 15 } }, async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-10-09T10:05:00Z') })
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.message', () => ({}) as never)
  on('config.list', () => ({ value: [{ key: 'theme', value: 'dark' }] }) as never)
  const gh = fakeGh()
  on('process.run', gh.handler)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  // Closed, nothing is asked.
  await clock.advance(60_000)
  expect(gh.served.full + gh.served.notModified).toBe(0)

  await $.command.run({ command: 'gh-actions' } as never)
  await clock.advance(1000)
  expect(gh.served.full).toBe(1)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /acme\/app · every 15s/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /ci › Add retries ⎇ feat/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: / 6m01s/ })).toBeDefined()
  expect((await ui.find({ type: 'Client' }))?.props).toMatchObject({ key: 'actions-chip', props: { text: '● 1 RUNNING' } })

  // Nothing changed: every later poll is a 304. Focused, four a minute; with the window away, one.
  const polls = async () => {
    const before = gh.served.notModified
    await clock.advance(60_000)
    return gh.served.notModified - before
  }
  const focused = await polls()
  expect(gh.served.full).toBe(1)
  expect(focused).toBeGreaterThanOrEqual(4)
  await ui.setWindowFocused(false)
  expect(await polls()).toBeLessThanOrEqual(Math.ceil(focused / UNFOCUSED_SLOWDOWN))
  await ui.unmount()
})

test('says so outside a GitHub repo', async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-10-09T10:00:00Z') })
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('process.run', fakeGh({ exitCode: 1, stdout: '', stderr: 'not a git repository' }).handler)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'gh-actions' } as never)
  await clock.advance(1000)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /not a GitHub repo/ })).toBeDefined()
  await ui.unmount()
})
