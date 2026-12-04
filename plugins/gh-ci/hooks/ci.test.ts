import { expect, mock, test } from 'claude-code/testing'

import { LOG_LINES, STRIP_FADE_MS, parseCheckRuns, parseFailedLog, parseHttp, parseStatuses, parseThreads, UNFOCUSED_SLOWDOWN, checkLines, ciState, findPr, focusOf, paneLayout, phaseOf, stripOf, wrapCells } from './register'
import type { WatchedPr } from '../types'

const URL = 'https://github.com/acme/app/pull/42'

type Pull = { title: string; isDraft: boolean; headRefName: string; mergeable?: string; threads?: boolean[] }
type Run = { exitCode: number; stdout: string; stderr: string }

/** The REST check runs of a commit for these buckets: job-0, job-1, … in workflow run 90, 91, … */
const checks = (buckets: string[]) =>
  JSON.stringify({
    check_runs: buckets.map((bucket, i) => ({
      name: `job-${i}`,
      status: bucket === 'pending' ? 'in_progress' : 'completed',
      conclusion: { pass: 'success', fail: 'failure', skipping: 'skipped', cancel: 'cancelled' }[bucket] ?? null,
      html_url: `https://github.com/acme/app/actions/runs/9${i}/job/1`,
      started_at: '2026-10-09T10:00:00Z',
      completed_at: bucket === 'pending' ? null : '2026-10-09T10:01:05Z',
    })),
  })

/** A check run list as `parseCheckRuns` reads it, every run in workflow `ci`. */
const parsed = (buckets: string[]) => parseCheckRuns(JSON.parse(checks(buckets)), new Map(buckets.map((_, i) => [`9${i}`, 'ci'])))

/**
 * A fake gh: REST paths answered with an ETag per body (a 304 when the ETag sent still matches, as
 * GitHub does), GraphQL with the PR's review threads, the rest by `other`. `served` counts each
 * REST answer by its kind, 304s apart.
 */
function fakeGh(opts: { pull: () => Pull; checkRuns: () => string; workflow?: string; other?: (argv: readonly string[]) => Run | undefined }) {
  const served = { full: 0, notModified: 0, checkPolls: 0 }
  const http = (status: string, etag: string, body: string): Run => ({ exitCode: status.startsWith('304') ? 1 : 0, stdout: `HTTP/2.0 ${status}\r\nEtag: ${etag}\r\n\r\n${body}`, stderr: status.startsWith('304') ? 'gh: HTTP 304' : '' })
  const answer = (argv: readonly string[]): Run => {
    const custom = opts.other?.(argv)
    if (custom) return custom
    if (argv[1] === 'api' && argv[2] === 'graphql') {
      const pr = opts.pull()
      return { exitCode: 0, stdout: JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { nodes: (pr.threads ?? []).map(isResolved => ({ isResolved })) } } } } }), stderr: '' }
    }
    if (argv[1] === 'api' && argv[2] === '-i') {
      const path = argv[argv.length - 1] ?? ''
      const sent = argv[3] === '-H' ? argv[4]?.replace(/^If-None-Match: /, '') : undefined
      const pr = opts.pull()
      const body = /\/pulls\/\d+$/.test(path)
        ? JSON.stringify({ title: pr.title, draft: pr.isDraft, head: { ref: pr.headRefName, sha: 'abc' }, mergeable_state: pr.mergeable === 'CONFLICTING' ? 'dirty' : 'clean' })
        : path.includes('/check-runs')
          ? opts.checkRuns()
          : path.includes('/status')
            ? JSON.stringify({ statuses: [] })
            : path.includes('head_sha=')
              ? JSON.stringify({ workflow_runs: [90, 91, 92, 93].map(id => ({ id, name: opts.workflow ?? 'ci' })) })
              : JSON.stringify({ workflow_runs: [] })
      if (path.includes('/check-runs')) served.checkPolls++
      const etag = `W/"${body.length}:${[...body].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)}"`
      if (sent === etag) {
        served.notModified++
        return http('304 Not Modified', etag, '')
      }
      served.full++
      return http('200 OK', etag, body)
    }
    // The branch's PR at session start: none.
    if (argv[2] === 'view' && argv[3] === '--json') return { exitCode: 1, stdout: '', stderr: 'no pull requests found' }
    return { exitCode: 1, stdout: '', stderr: `unexpected ${argv.join(' ')}` }
  }
  const handler = (_: unknown, e: { argv: readonly string[] }) => ({ value: { ...answer(e.argv), isStdoutTruncated: false, isStderrTruncated: false } }) as never
  return { handler, served }
}

test('finds the PR in gh output', async () => {
  expect(findPr(`Creating draft pull request\n${URL}\n`)?.number).toBe(42)
  expect(findPr('✓ Pull request acme/app#7 is marked as "ready for review"')?.url).toBe(
    'https://github.com/acme/app/pull/7',
  )
  expect(findPr('nothing here')).toBe(null)
})

test('wraps a title at spaces, cutting only a word wider than a row', async () => {
  expect(wrapCells('feat(engine-bin): one binary for every engine', 20)).toEqual(['feat(engine-bin):', 'one binary for every', 'engine'])
  expect(wrapCells('short', 20)).toEqual(['short'])
  expect(wrapCells('a reallyreallylongword', 8)).toEqual(['a', 'reallyr…'])
  expect(wrapCells('', 8)).toEqual([])
})

test('reads check buckets into a phase', async () => {
  expect(phaseOf(parsed(['pass', 'pending']))).toBe('running')
  expect(phaseOf(parsed(['pass', 'fail']))).toBe('failed')
  expect(phaseOf(parsed(['pass', 'skipping']))).toBe('passed')
  expect(parsed(['pending'])[0]?.completedAt).toBe(null)
  expect(parsed(['cancel'])[0]).toMatchObject({ bucket: 'cancel', workflow: 'ci', name: 'job-0' })
  // Another service's commit status is a check too.
  expect(parseStatuses({ statuses: [{ context: 'vercel', state: 'pending', target_url: 'v', created_at: '2026-10-09T10:00:00Z' }] })[0]).toMatchObject({ name: 'vercel', bucket: 'pending', completedAt: null })
})

test('fits the checks list to its rows: failures first, passed and skipped collapsed', async () => {
  const list = parsed(['pass', 'pass', 'fail', 'pending', 'skipping', 'pass'])
  const text = (room: number) => checkLines(list, room).map(l => ('check' in l ? `${l.check.bucket}:${l.check.name}` : l.text))
  expect(text(10)).toEqual(['fail:job-2', 'pending:job-3', 'pass:job-0', 'pass:job-1', 'pass:job-5', '1 skipped'])
  expect(text(4)).toEqual(['fail:job-2', 'pending:job-3', '3 passed', '1 skipped'])
  // The counts give way before a failure's name does.
  expect(text(3)).toEqual(['fail:job-2', 'pending:job-3', '3 passed'])
  expect(text(2)).toEqual(['fail:job-2', 'pending:job-3'])
  expect(text(1)).toEqual(['2 more'])
  // The layout keeps the header, the PR list and the buttons: the checks get the rest.
  expect(paneLayout(30)).toEqual({ listRows: 6, cardRows: 19 })
  expect(paneLayout(40)).toEqual({ listRows: 6, cardRows: 29 })
})

test('focuses the pinned PR, else the newest running one', async () => {
  const pr = (number: number, phase: 'running' | 'passed') =>
    ({ url: `u${number}`, number, phase }) as Parameters<typeof focusOf>[0][number]
  const list = [pr(3, 'passed'), pr(2, 'running'), pr(1, 'running')]
  expect(focusOf(list, null)?.number).toBe(2)
  expect(focusOf(list, 'u1')?.number).toBe(1)
  expect(focusOf(list, 'gone')?.number).toBe(2)
  expect(focusOf([pr(3, 'passed')], null)?.number).toBe(3)
})

test('draws the whole layout blank before any PR is watched', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-10-09T10:00:00Z') })
  on('config.list', () => ({ value: [{ key: 'theme', value: 'dark' }] }) as never)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({
      plugin: 'gh-ci',
      surface,
      component: 'Pane',
      requestId: 'gh-ci',
      props: { title: 'gh-ci', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } as never,
    })
    expect(await ui.find({ type: 'Text', text: /○ IDLE/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /No pull requests watched yet/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Pull requests$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /none yet/ })).toBeDefined()
    await ui.unmount()
  }
})

test('keeps a narrow pane inside its cells: whole badge, tally and times, long names cut', async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-10-09T10:00:00Z') })
  const ok = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }) as never
  for (const event of ['command.register', 'ui.status', 'ui.toast'] as const) on(event, () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.notify', () => ({ value: { isSent: true, channel: 'terminal_bell' } }) as never)
  const long = 'x'.repeat(100)
  const gh = fakeGh({
    pull: () => ({ title: `Retry ${long}`, isDraft: true, headRefName: `feat/${long}` }),
    workflow: `workflow-${long}`,
    checkRuns: () => JSON.stringify({ check_runs: ['pass', 'fail'].map((bucket, i) => ({ name: `${bucket}-job-${long}`, status: 'completed', conclusion: bucket === 'pass' ? 'success' : 'failure', html_url: `https://github.com/acme/app/actions/runs/9${i}/job/1`, started_at: '2026-10-09T10:00:00Z', completed_at: '2026-10-09T10:01:05Z' })) }),
    other: argv => (argv[1] === 'run' ? { exitCode: 0, stdout: '', stderr: '' } : undefined),
  })
  on('process.run', gh.handler)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: URL, stderr: '' }, text: URL }) as never)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'gh pr create --fill' })
  await clock.advance(1000)
  await clock.advance(10000)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({
      plugin: 'gh-ci',
      surface,
      component: 'Pane',
      requestId: 'gh-ci',
      props: { title: 'gh-ci', isFocused: false, bodyColumns: 30, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } as never,
    })
    await ui.drawn()
    expect(await ui.find({ type: 'Text', text: ' FAILED ' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: ' ✓1 ' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: ' ✗1 ' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: ' 1m05s' })).toBeDefined()
    // The title wraps onto its own rows; a word wider than the row and a check's name are cut.
    expect(await ui.find({ type: 'Text', text: 'Retry' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '    xxxxxxx…' })).toBeDefined()
    // The PR's URL has a row of its own: an anchor on desktop, plain text a terminal links itself.
    expect(await ui.find({ type: surface === 'desktop' ? 'Link' : 'Text', text: URL })).toBeDefined()
    expect(await ui.find({ type: surface === 'desktop' ? 'Link' : 'Text', text: 'fail-jo…' })).toBeDefined()
    await ui.unmount()
  }
})

test('watches a PR the agent opens until CI settles', { options: { pollSeconds: 15 } }, async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-10-09T10:00:00Z') })
  const toasts: string[] = []
  const status: (string | undefined)[] = []
  let opened = 0
  const replies = ['{"check_runs":[]}', checks(['pass', 'pending', 'pending']), checks(['pass', 'fail', 'pass']), checks(['pass', 'fail', 'pass'])]
  const gh = fakeGh({
    pull: () => ({ title: 'Add retries', isDraft: true, headRefName: 'feat' }),
    checkRuns: () => replies.shift() ?? replies[replies.length - 1]!,
    other: argv => (argv[1] === 'run' ? { exitCode: 0, stdout: '', stderr: '' } : undefined),
  })

  on('command.register', () => ({ value: undefined }) as never)
  on('ui.open', () => {
    opened += 1
    return { value: { isPlaced: true } } as never
  })
  on('ui.status', (_, e) => {
    status.push((e as { text?: string }).text)
    return { value: undefined } as never
  })
  on('ui.toast', (_, e) => {
    toasts.push((e as { text: string }).text)
    return { value: undefined } as never
  })
  on('ui.notify', () => ({ value: { isSent: true, channel: 'terminal_bell' } }) as never)
  on('process.run', gh.handler)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: `${URL}\n`, stderr: '' }, text: `${URL}\n` }) as never)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ran = await $.tool.call({ tool: 'Bash', command: 'git push -u origin feat && gh pr create --draft --fill' })
  expect(ran.text).toContain(URL)
  await clock.settle()
  expect(opened).toBeGreaterThan(0)

  const pane = (surface: 'terminal' | 'desktop' = 'terminal') =>
    $.ui.mount({
      plugin: 'gh-ci',
      surface,
      component: 'Pane',
      requestId: 'gh-ci',
      props: {
        title: 'CI',
        isFocused: false,
        bodyColumns: 60,
        placement: 'dock',
        scroll: { top: 0, bodyRows: 30 },
        view: {},
      } as never,
    })
  const shows = async (text: RegExp) => {
    const ui = await pane()
    const found = await ui.find({ type: 'Text', text })
    await ui.unmount()
    return found !== undefined
  }

  // First poll: the title arrives, no checks yet.
  await clock.advance(1000)
  expect(await shows(/WAITING/)).toBe(true)
  expect(await shows(/Waiting for checks/)).toBe(true)

  // Second poll: running.
  await clock.advance(15000)
  expect(await shows(/RUNNING/)).toBe(true)

  // Third poll: all checks done, one failed; not settled until a poll confirms it.
  await clock.advance(15000)
  expect(await shows(/RUNNING/)).toBe(true)
  expect(toasts).toHaveLength(0)

  // Fourth poll, ten seconds on: the same set again, so it settles and says so.
  await clock.advance(10000)
  expect(await shows(/FAILED/)).toBe(true)
  expect(toasts.some(t => t.includes('CI failed on #42') && t.includes('job-1'))).toBe(true)

  // Settled PRs are no longer polled.
  expect(gh.served.checkPolls).toBe(4)
  await clock.advance(60000)
  expect(gh.served.checkPolls).toBe(4)
  // The repeated answers came back 304: free against the rate limit.
  expect(gh.served.notModified).toBeGreaterThan(0)

  // The pane draws on every surface that places panes; unwatch empties it.
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await pane(surface)
    await ui.drawn()
    expect(await ui.find({ key: `rerun:${URL}` })).toBeDefined()
    await ui.unmount()
  }
  // The PR's row pins it; follow live lets it go.
  const listed = await pane()
  expect(await listed.find({ type: 'Text', text: /^Pull requests$/ })).toBeDefined()
  expect(await listed.find({ type: 'Text', text: / FAILED / })).toBeDefined()
  await listed.press({ key: `pr:${URL}` })
  expect(await listed.find({ type: 'Text', text: /◎ PINNED/ })).toBeDefined()
  await listed.press({ key: 'live' })
  expect(await listed.find({ type: 'Text', text: /○ SETTLED/ })).toBeDefined()
  await listed.unmount()

  const ui = await pane()
  await ui.press({ key: `unwatch:${URL}` })
  expect(await ui.find({ type: 'Text', text: /No pull requests watched yet/ })).toBeDefined()
  await ui.unmount()
})

test('leaves other Bash commands alone', async ($, on) => {
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: URL, stderr: '' }, text: URL }) as never)
  on('ui.open', () => {
    throw new Error('opened a pane for a non-PR command')
  })
  const ran = await $.tool.call({ tool: 'Bash', command: 'echo ' + URL })
  expect(ran.text).toBe(URL)
})

test('tells Claude the result when onFinish is tell-claude', { options: { onFinish: 'tell-claude' } }, async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-10-09T10:00:00Z') })
  const session = mock.session(on)
  const ok = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }) as never
  for (const event of ['command.register', 'ui.status', 'ui.toast'] as const) on(event, () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.notify', () => ({ value: { isSent: true, channel: 'terminal_bell' } }) as never)
  const gh = fakeGh({
    pull: () => ({ title: 'Add retries', isDraft: false, headRefName: 'feat', mergeable: 'CONFLICTING', threads: [false, true] }),
    checkRuns: () => checks(['pass', 'fail']),
    other: argv =>
      argv[2] === 'view' && argv[3] === '91'
        ? { exitCode: 0, stdout: 'job-1\tRun tests\t2026-10-09T10:01:00.1234567Z \x1b[31mError: expected 2, got 3\x1b[0m\njob-1\tRun tests\t2026-10-09T10:01:01.0Z ##[error]Process completed with exit code 1.\n', stderr: '' }
        : undefined,
  })
  on('process.run', gh.handler)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: URL, stderr: '' }, text: URL }) as never)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'gh pr ready 42' })
  await clock.advance(1000)
  await clock.advance(10000)

  const notes = session.appended().filter(row => row.origin.kind === 'plugin')
  expect(notes).toHaveLength(1)
  const text = JSON.stringify(notes[0]?.message.content)
  expect(text).toContain('CI failed on #42')
  expect(text).toContain('actions/runs/91')
  // The failed job's log tail, the conflict and the open thread go along.
  expect(text).toContain('Error: expected 2, got 3')
  expect(text).not.toContain('\\u001b')
  expect(text).toContain('conflicts with its base branch')
  expect(text).toContain('1 review thread is unresolved')
  const ui = await $.ui.mount({
    plugin: 'gh-ci',
    surface: 'terminal',
    component: 'Pane',
    requestId: 'gh-ci',
    props: { title: 'gh-ci', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } as never,
  })
  expect(await ui.find({ type: 'Text', text: /^  Error: expected 2, got 3$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '⚠ merge conflict' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '◆ 1 unresolved thread' })).toBeDefined()
  await ui.unmount()

  // Settled and told once: later ticks do not tell it again.
  await clock.advance(60000)
  expect(session.appended().filter(row => row.origin.kind === 'plugin')).toHaveLength(1)
})

test('stacks a card per PR and scrolls them inside their rows', async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-10-09T10:00:00Z') })
  const other = 'https://github.com/acme/app/pull/43'
  for (const event of ['command.register', 'ui.status', 'ui.toast'] as const) on(event, () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('process.run', fakeGh({ pull: () => ({ title: '', isDraft: false, headRefName: 'feat' }), checkRuns: () => '{"check_runs":[]}' }).handler)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const urls = [URL, other]
  on('tool.call', { tool: 'Bash' }, () => {
    const url = urls.shift() ?? other
    return { result: { stdout: url, stderr: '' }, text: url } as never
  })

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'gh pr create --fill' })
  await $.tool.call({ tool: 'Bash', command: 'gh pr create --fill' })
  await clock.advance(1000)

  const ui = await $.ui.mount({
    plugin: 'gh-ci',
    surface: 'terminal',
    component: 'Pane',
    requestId: 'gh-ci',
    props: { title: 'gh-ci', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 16 }, view: {} } as never,
  })
  // The newest PR's card fills the five rows; the older one waits below.
  expect(await ui.find({ key: `${other}:0` })).toBeDefined()
  expect(await ui.find({ key: `${URL}:0` })).toBeUndefined()
  await ui.press({ key: 'down' })
  await ui.press({ key: 'down' })
  expect(await ui.find({ key: `${URL}:0` })).toBeDefined()
  expect(await ui.find({ key: `${other}:0` })).toBeUndefined()
  await ui.unmount()
})

test('reads an answer of gh api -i', () => {
  expect(parseHttp('HTTP/2.0 304 Not Modified\r\nETag: W/"abc"\r\nX-Other: 1\r\n\r\n')).toEqual({ status: 304, etag: 'W/"abc"', rate: null, body: '' })
  expect(parseHttp('HTTP/2.0 200 OK\nEtag: "e"\n\n{"a":1}')).toEqual({ status: 200, etag: '"e"', rate: null, body: '{"a":1}' })
  expect(parseHttp('HTTP/2.0 200 OK\nX-Ratelimit-Limit: 5000\nX-Ratelimit-Remaining: 412\n\n{}').rate).toEqual({ remaining: 412, limit: 5000 })
  expect(parseHttp('').status).toBe(0)
})

test('says the CI state in a few cells, and lights the edge strip by it', async () => {
  const check = (bucket: string) => ({ name: bucket, workflow: 'ci', bucket, link: '', startedAt: null, completedAt: null }) as WatchedPr['checks'][number]
  const pr = (phase: WatchedPr['phase'], buckets: string[], finishedAt: number | null = null) =>
    ({ number: 42, phase, checks: buckets.map(check), finishedAt }) as WatchedPr
  expect(ciState(pr('running', ['pass', 'pending', 'fail', 'pending']))).toBe('CI #42 2/4 ✗1')
  expect(ciState(pr('passed', ['pass']))).toBe('CI #42 ✓')
  expect(ciState(pr('no-ci', []))).toBeNull()

  // Running: lit bottom-up by the share done, red once anything failed.
  expect(stripOf(pr('running', ['pass', 'pending', 'pending', 'pending']), 0)).toEqual({ lit: 0.25, color: '#8a6410' })
  expect(stripOf(pr('running', ['fail', 'pending']), 0)).toEqual({ lit: 0.5, color: '#8a1c1c' })
  expect(stripOf(pr('failed', ['fail']), 0)).toEqual({ lit: 1, color: '#8a1c1c' })
  // A pass shows green a while, then goes out.
  expect(stripOf(pr('passed', ['pass'], 1000), 1000 + STRIP_FADE_MS - 1)).toEqual({ lit: 1, color: '#1f6e2a' })
  expect(stripOf(pr('passed', ['pass'], 1000), 1000 + STRIP_FADE_MS)).toBeNull()
  expect(stripOf(pr('no-ci', []), 0)).toBeNull()
})

test('a chip beside the prompt and a strip behind the transcript follow a running PR; polling rests while the window is away', { options: { pollSeconds: 15 } }, async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-10-09T10:00:00Z') })
  const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }) as never
  for (const event of ['command.register', 'ui.status', 'ui.toast'] as const) on(event, () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.message', () => ({}) as never)
  const gh = fakeGh({ pull: () => ({ title: 'Add drift', isDraft: false, headRefName: 'feat/drift' }), checkRuns: () => checks(['pass', 'pending', 'pending', 'pending']) })
  on('process.run', gh.handler)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: URL, stderr: '' }, text: URL }) as never)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'gh pr create --fill' })
  await clock.advance(1000)

  const chip = await $.ui.mount({ plugin: 'gh-ci', surface: 'terminal', component: 'BesidePrompt', props: { maxColumns: 30, floatRows: 0, floatColumns: 0 } as never })
  expect((await chip.find({ type: 'Client' }))?.props).toMatchObject({ key: 'ci-chip', props: { text: 'CI #42 1/4', color: 'warning' } })

  const strip = await $.ui.mount({ plugin: 'gh-ci', surface: 'terminal', component: 'Underlay', props: { columns: 80, rows: 20, isWorking: false, view: { kind: 'main' }, plugins: ['gh-ci'] } as never })
  // A quarter done: 5 of 20 rows lit at the bottom, the rest dim.
  expect(await strip.find({ type: 'Box', key: 'lit' })).toMatchObject({ props: { height: 5, backgroundColor: '#8a6410' } })
  expect(await strip.find({ type: 'Box', key: 'rest' })).toMatchObject({ props: { height: 15 } })

  // Focused, a 15 s poll interval: four polls in a minute. With the window away, one.
  const polls = async () => {
    const before = gh.served.checkPolls
    await clock.advance(60_000)
    return gh.served.checkPolls - before
  }
  const focused = await polls()
  await chip.setWindowFocused(false)
  const away = await polls()
  expect(focused).toBeGreaterThanOrEqual(4)
  expect(away).toBeLessThanOrEqual(Math.ceil(focused / UNFOCUSED_SLOWDOWN))
  await chip.setWindowFocused(true)
  expect(await polls()).toBeGreaterThanOrEqual(4)

  // No room beside the prompt: no chip.
  const narrow = await $.ui.mount({ plugin: 'gh-ci', surface: 'terminal', component: 'BesidePrompt', props: { maxColumns: 4, floatRows: 0, floatColumns: 0 } as never })
  expect(await narrow.find({ type: 'Client' })).toBeUndefined()
  for (const ui of [chip, strip, narrow]) await ui.unmount()
})

test('reads a failed log into each job\'s tail, and the PR\'s conflicts and threads', async () => {
  const log = ['build\tsetup\t2026-10-09T10:00:00.0Z ##[group]Run setup', ...Array.from({ length: 20 }, (_, i) => `test (ubuntu)\tRun\t2026-10-09T10:00:00.0Z line ${i}\twith a tab`)].join('\n')
  const jobs = parseFailedLog(log)
  expect(jobs.build).toBeUndefined()
  expect(jobs['test (ubuntu)']).toHaveLength(LOG_LINES)
  expect(jobs['test (ubuntu)']?.at(-1)).toBe('line 19\twith a tab')
  expect(parseThreads(JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { nodes: [{ isResolved: false }, { isResolved: false }, { isResolved: true }] } } } } }))).toBe(2)
  expect(parseThreads('{"data":{"repository":{"pullRequest":null}}}')).toBe(null)
})

test("watches the branch's open PR at session start, quietly when its CI was already done", async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-10-09T10:00:00Z') })
  const ok = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }) as never
  const toasts: string[] = []
  let opened = 0
  for (const event of ['command.register', 'ui.status'] as const) on(event, () => ({ value: undefined }) as never)
  on('ui.toast', (_, e) => {
    toasts.push((e as { text: string }).text)
    return { value: undefined } as never
  })
  on('ui.open', () => {
    opened += 1
    return { value: { isPlaced: true } } as never
  })
  on('ui.notify', () => ({ value: { isSent: true, channel: 'terminal_bell' } }) as never)
  on(
    'process.run',
    fakeGh({
      pull: () => ({ title: 'Branch PR', isDraft: false, headRefName: 'feat' }),
      checkRuns: () => checks(['pass', 'fail']),
      other: argv => (argv[2] === 'view' && argv[3] === '--json' ? { exitCode: 0, stdout: JSON.stringify({ url: URL, state: 'OPEN' }), stderr: '' } : argv[1] === 'run' ? { exitCode: 1, stdout: '', stderr: '' } : undefined),
    }).handler,
  )
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  await clock.advance(10000)
  const ui = await $.ui.mount({
    plugin: 'gh-ci',
    surface: 'terminal',
    component: 'Pane',
    requestId: 'gh-ci',
    props: { title: 'gh-ci', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } as never,
  })
  expect(await ui.find({ type: 'Text', text: ' FAILED ' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Branch PR/ })).toBeDefined()
  await ui.unmount()
  // Done before the session began: watched, but no pane pushed open and no notice.
  expect(opened).toBe(0)
  expect(toasts).toHaveLength(0)
})

test('refuses gh pr merge while the branch PR is not green, unless --auto, MERGE_GATE=off or no data', async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-10-09T10:00:00Z') })
  const toasts: string[] = []
  const ok = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }) as never
  for (const event of ['command.register', 'ui.status'] as const) on(event, () => ({ value: undefined }) as never)
  on('ui.toast', (_, e) => {
    toasts.push((e as { text: string }).text)
    return { value: undefined } as never
  })
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.notify', () => ({ value: { isSent: true, channel: 'terminal_bell' } }) as never)
  const gh = fakeGh({
    pull: () => ({ title: 'Branch PR', isDraft: false, headRefName: 'feat' }),
    checkRuns: () => checks(['pass', 'pending']),
    other: argv => (argv[0] === 'git' ? { exitCode: 0, stdout: 'feat\n', stderr: '' } : argv[2] === 'view' && argv[3] === '--json' ? { exitCode: 0, stdout: JSON.stringify({ url: URL, state: 'OPEN' }), stderr: '' } : undefined),
  })
  on('process.run', (_, e) => (e.argv[0] === 'git' ? ok('feat\n') : gh.handler(_, e)))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: 'merged', stderr: '' }, text: 'merged' }) as never)

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  await clock.advance(1000)

  const blocked = await $.tool.call({ tool: 'Bash', command: 'gh pr merge --squash' })
  expect(blocked.deny).toContain('job-1 (● running)')
  expect((await $.tool.call({ tool: 'Bash', command: 'gh pr merge 42' })).deny).toContain('#42 is not green')
  for (const command of ['gh pr merge 42 --auto', 'MERGE_GATE=off gh pr merge 42', 'echo hi']) {
    expect((await $.tool.call({ tool: 'Bash', command })).deny).toBeUndefined()
  }
  expect(toasts).toHaveLength(0)
  // A PR gh-ci does not watch: allowed, and said so.
  expect((await $.tool.call({ tool: 'Bash', command: 'gh pr merge 99' })).deny).toBeUndefined()
  expect(toasts.some(t => t.includes('no CI data'))).toBe(true)
})
