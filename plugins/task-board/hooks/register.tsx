import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { BoardRow } from '../types'
import { basesFor, claudeCwds, collisions, isStale, matchPr, parsePrs, parseWorktrees, takesPartInCollisions, worktreeOf } from './board'
import type { Pr, Worktree } from './board'
import { ago, clip } from './text'

const PANE = 'task-board'
const SIDEBAR_COLUMNS = 64
/** The board refreshes this often, and only while the pane is open. */
const POLL_MS = 60_000
/** Files stat'd per worktree for the newest change: a worktree with more changed files than this is busy anyway. */
const MAX_STAT = 200

const rows = atom({ plugin: 'task-board', key: 'rows' } as const, [])
const error = atom({ plugin: 'task-board', key: 'error' } as const, null)
const paneShown = atom({ plugin: 'task-board', key: 'paneShown' } as const, false)

/** Every process whose cmdline mentions claude, as `cwd<TAB>cmdline`: Linux's /proc, and nothing where there is none. */
const PROC_SCRIPT =
  '[ -d /proc/self ] || exit 0; for p in /proc/[0-9]*; do a=$(tr "\\0" " " < "$p/cmdline" 2>/dev/null); case "$a" in *claude*) c=$(readlink "$p/cwd" 2>/dev/null) && printf "%s\\t%s\\n" "$c" "$a";; esac; done'

const splitZ = (s: string) => s.split('\0').filter(Boolean)

let pollAt = 0
let busy = false
/** Issue titles, kept: `gh issue list` is asked only for a number not yet seen. */
const issueTitles = new Map<number, string>()
const issuesAsked = new Set<number>()

async function baseBranch($: EngineInterface): Promise<string | null> {
  const run = (argv: string[]) => $.process.run(argv).then(r => (r.exitCode === 0 ? r.stdout.trim() : ''), () => '')
  const head = await run(['git', 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])
  if (head) return head
  for (const b of ['origin/main', 'origin/master', 'main', 'master']) if (await run(['git', 'rev-parse', '--verify', '-q', b])) return b
  return null
}

/** What a worktree changed against the first of `bases` it shares history with (commits and uncommitted), and when it last moved. */
async function inspect($: EngineInterface, t: Worktree, bases: string[]) {
  const git = (...a: string[]) => $.process.run(['git', '-C', t.path, ...a]).then(r => (r.exitCode === 0 ? r.stdout : ''), () => '')
  const commit = Number((await git('log', '-1', '--format=%ct')).trim()) * 1000 || 0
  let from = 'HEAD'
  for (const b of bases) {
    const mb = (await git('merge-base', 'HEAD', b)).trim()
    if (mb) {
      from = mb
      break
    }
  }
  const hasUncommitted = (await git('status', '--porcelain')).trim() !== ''
  const files = [...new Set([...splitZ(await git('diff', '-z', '--name-only', from)), ...splitZ(await git('ls-files', '-z', '-o', '--exclude-standard'))])]
  const mtimes = await Promise.all(files.slice(0, MAX_STAT).map(f => $.fs.stat(`${t.path}/${f}`).then(s => s.mtimeMs, () => 0)))
  return { files, hasUncommitted, lastActivity: Math.max(commit, ...mtimes) }
}

/** The open PRs, one gh call; the titles of the issues they close, one more, and only when a number is new. */
async function ask($: EngineInterface, wanted: (prs: Pr[]) => number[]) {
  const run = await $.process.run(['gh', 'pr', 'list', '--state', 'open', '--limit', '100', '--json', 'number,title,headRefName,baseRefName,closingIssuesReferences'])
  if (run.exitCode !== 0) throw new Error((run.stderr.trim() || 'gh pr list failed').split('\n')[0])
  const prs = parsePrs(run.stdout)
  const need = wanted(prs).filter(n => !issueTitles.has(n) && !issuesAsked.has(n))
  if (need.length > 0) {
    need.forEach(n => issuesAsked.add(n))
    const res = await $.process.run(['gh', 'issue', 'list', '--state', 'all', '--limit', '200', '--json', 'number,title'])
    if (res.exitCode === 0) for (const i of JSON.parse(res.stdout || '[]') as { number: number; title: string }[]) issueTitles.set(i.number, i.title)
  }
  return prs
}

async function poll($: EngineInterface) {
  if (busy) return
  busy = true
  try {
    const listed = await $.process.run(['git', 'worktree', 'list', '--porcelain'])
    if (listed.exitCode !== 0) throw new Error('not a git repository')
    const trees = parseWorktrees(listed.stdout)
    const now = await $.clock.now()
    const base = await baseBranch($)
    let problem: string | null = null
    // The PRs first: each worktree's changes are measured against its PR's base branch.
    // A gh that is missing or signed out leaves the worktrees, live and stale flags standing.
    const prs = await ask($, ps => trees.flatMap(t => matchPr(t.branch, ps).issue ?? [])).catch((err: Error) => {
      problem = `gh: ${err.message}`
      return [] as Pr[]
    })
    const [procs, seen] = await Promise.all([
      $.process.run(['sh', '-c', PROC_SCRIPT]).then(r => claudeCwds(r.stdout), () => []),
      Promise.all(trees.map(t => inspect($, t, basesFor(matchPr(t.branch, prs).pr, base)))),
    ])
    const live = new Set(procs.map(c => worktreeOf(c, trees)?.path))
    const label = (t: Worktree) => t.branch ?? t.path
    const clash = collisions(
      trees.flatMap((t, i) =>
        takesPartInCollisions(matchPr(t.branch, prs).pr !== undefined, seen[i]?.hasUncommitted ?? false, live.has(t.path)) ? [{ path: t.path, label: label(t), files: seen[i]?.files ?? [] }] : [],
      ),
    )
    const board: BoardRow[] = trees.map((t, i) => {
      const { pr, issue } = matchPr(t.branch, prs)
      const lastActivity = seen[i]?.lastActivity ?? 0
      const isLive = live.has(t.path)
      return {
        path: t.path,
        branch: t.branch,
        isMain: t.isMain,
        isLive,
        isStale: isStale(isLive, lastActivity, now),
        lastActivity,
        pr: pr ? { number: pr.number, title: pr.title } : null,
        issue: issue === null ? null : { number: issue, title: issueTitles.get(issue) ?? '' },
        clashes: clash.get(t.path) ?? [],
      }
    })
    await update($, rows, () => board)
    await update($, error, () => problem)
  } catch (err) {
    await update($, error, () => (err instanceof Error ? err.message : String(err)))
  } finally {
    busy = false
  }
}

async function tick($: EngineInterface) {
  if (!(await read($, paneShown))) return
  const t = await $.clock.now()
  if (t - pollAt >= POLL_MS) {
    pollAt = t
    void poll($)
  }
}

let theme: string | null = null

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'task-board', description: 'task-board: toggle the pane of worktrees, their PRs and issues, and which are live, stale or colliding', immediate: true })
    $.clock.every(5000, () => void tick($))
    return next(e)
  })

  on('command.run', { command: 'task-board' }, async $ => {
    if (await read($, paneShown)) {
      await $.ui.close({ id: PANE })
      return { text: 'task-board is closed.' }
    }
    const opened = await $.ui.open({ id: PANE, title: 'task-board', columns: SIDEBAR_COLUMNS, rows: 30 })
    await update($, paneShown, () => opened.isPlaced)
    pollAt = await $.clock.now()
    void poll($)
    return { text: 'task-board is open.' }
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    await update($, paneShown, () => false)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const board = await read($, rows)
    const problem = await read($, error)
    const t = await $.clock.now()
    const width = Math.max(24, e.props.bodyColumns)
    // A fixed layout as tall as the body: the header, a gap, then the block takes the rest.
    const height = Math.max(8, e.props.scroll.bodyRows)
    const blockRows = height - 2
    const inner = width - 5
    theme ??= String((await $.config.list().catch(() => [])).find(row => row.key === 'theme')?.value ?? '')
    const panel = /light/.test(theme) ? '#eeeeee' : /ansi/.test(theme) ? undefined : '#1c1c1c'

    const stale = board.filter(r => r.isStale).length
    const clashing = board.filter(r => r.clashes.length > 0).length
    const chip = stale + clashing > 0 ? { text: `⚠ ${stale} STALE ${clashing} CLASH`, color: 'warning' } : { text: board.length ? '● OK' : '○ EMPTY', color: board.length ? 'success' : 'inactive' }

    // Each worktree: its state and age on one line, its issue and PR on the next, then what it shares.
    const lines: unknown[] = []
    for (const r of board) {
      const state = r.isLive ? { mark: '●', word: 'live', color: 'success' } : r.isStale ? { mark: '✖', word: 'STALE', color: 'error' } : { mark: '○', word: 'idle', color: 'inactive' }
      const age = r.lastActivity ? ago(t - r.lastActivity) : '?'
      const name = clip(r.branch ?? '(detached)', inner - 2 - 6 - 1 - 4)
      lines.push(
        <Box key={`a:${r.path}`} flexDirection="row" height={1}>
          <Box flexGrow={1} flexShrink={1}>
            <Text wrap="truncate-end">
              <Text color={state.color}>{state.mark} </Text>
              <Text bold>{name}</Text>
              {r.isMain ? <Text dimColor> main</Text> : ''}
            </Text>
          </Box>
          <Box flexShrink={0}>
            <Text bold={r.isStale} color={r.isStale ? 'error' : undefined} dimColor={!r.isStale}>{` ${state.word} ${age}`}</Text>
          </Box>
        </Box>,
        <Text key={`b:${r.path}`} dimColor wrap="truncate-end">
          {'  '}
          {clip(`${r.issue ? `#${r.issue.number} ${r.issue.title}` : 'no issue'} · ${r.pr ? `PR #${r.pr.number}` : 'no PR'}`, inner - 2)}
        </Text>,
        ...r.clashes.map(c => (
          <Text key={`c:${r.path}:${c.with}`} color="warning" wrap="truncate-end">
            {'  '}⚠ {clip(`${c.with}: ${c.files.join(', ')}`, inner - 4)}
          </Text>
        )),
      )
    }
    const room = blockRows - 1 - (problem ? 1 : 0)

    return (
      <Box flexDirection="column" paddingX={1} height={height} overflow="hidden">
        <Box flexDirection="row" height={1}>
          <Box flexGrow={1} flexShrink={1}>
            <Text wrap="truncate-end">
              <Text bold color="claude">task-board</Text>
              <Text dimColor>  {board.length} worktrees · every {POLL_MS / 1000}s</Text>
            </Text>
          </Box>
          <Box flexShrink={0}>
            <Text bold color={chip.color}>{chip.text}</Text>
          </Box>
        </Box>
        <Box key="board" flexDirection="row" marginTop={1} height={blockRows}>
          <Box flexDirection="column" flexShrink={0}>
            {Array.from({ length: blockRows }, () => (
              <Text color="claude">┃</Text>
            ))}
          </Box>
          <Box flexDirection="column" flexGrow={1} flexShrink={1} backgroundColor={panel} paddingX={1} overflow="hidden">
            <Text bold wrap="truncate-end">Worktrees</Text>
            {problem ? <Text color="error" wrap="truncate-end">⚠ {problem}</Text> : ''}
            {board.length === 0 && !problem ? <Text dimColor>○ reading the worktrees…</Text> : ''}
            {/* shortcut: rows past the pane's height are cut, not scrolled; open the pane taller. */}
            {lines.slice(0, room) as never}
          </Box>
        </Box>
      </Box>
    )
  })
}
