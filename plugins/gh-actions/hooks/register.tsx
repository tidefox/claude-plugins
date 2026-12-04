import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { WorkflowRun } from '../types'

const PANE = 'gh-actions'
/** The dock width asked for beside a fullscreen transcript, as gh-ci asks; the person's own drag wins. */
const SIDEBAR_COLUMNS = 64
const TICK_MS = 1000

const runs = atom({ plugin: 'gh-actions', key: 'runs' } as const, [])
const now = atom({ plugin: 'gh-actions', key: 'now' } as const, 0)
const paneShown = atom({ plugin: 'gh-actions', key: 'paneShown' } as const, false)
const repo = atom({ plugin: 'gh-actions', key: 'repo' } as const, null)
const error = atom({ plugin: 'gh-actions', key: 'error' } as const, null)

const SPINNER = ['◐', '◓', '◑', '◒']

function toTime(iso: unknown): number | null {
  if (typeof iso !== 'string') return null
  const t = Date.parse(iso)
  return Number.isFinite(t) && t > 946684800000 ? t : null
}

type Row = Record<string, unknown>
const rowsOf = (body: unknown, key: string) => (((body ?? {}) as Row)[key] ?? []) as Row[]

/** GitHub Actions runs in progress, from `actions/runs`. */
export function parseRuns(body: unknown): WorkflowRun[] {
  return rowsOf(body, 'workflow_runs').map(row => ({
    url: String(row.html_url ?? ''),
    name: String(row.name ?? ''),
    title: String(row.display_title ?? ''),
    branch: String(row.head_branch ?? ''),
    event: String(row.event ?? ''),
    startedAt: toTime(row.run_started_at),
  }))
}

/** An answer of `gh api -i`: its HTTP status, ETag and body. */
export function parseHttp(out: string): { status: number; etag: string | null; body: string } {
  const at = out.search(/\r?\n\r?\n/)
  const head = at < 0 ? out : out.slice(0, at)
  return {
    status: Number(/^HTTP\/\S+\s+(\d{3})/.exec(head)?.[1] ?? 0),
    etag: /^etag:[ \t]*(.+?)[ \t]*$/im.exec(head)?.[1] ?? null,
    body: at < 0 ? '' : out.slice(at).trim(),
  }
}

/** The last answer of each REST path, by its ETag. */
const answers = new Map<string, { etag: string; body: string }>()

/**
 * GET a REST path through `gh api`, sending the last answer's ETag: GitHub answers 304 when
 * nothing changed, which does not count against the hourly rate limit, and the kept body stands.
 * gh exits 1 on a 304, so the status line decides, not the exit code.
 */
async function getJson($: EngineInterface, path: string): Promise<unknown> {
  const kept = answers.get(path)
  const res = await $.process.run(['gh', 'api', '-i', ...(kept ? ['-H', `If-None-Match: ${kept.etag}`] : []), path])
  const { status, etag, body } = parseHttp(res.stdout)
  if (status === 304 && kept) return JSON.parse(kept.body)
  if (status < 200 || status >= 300) throw new Error((res.stderr.trim() || `gh api ${path}: HTTP ${status || res.exitCode}`).split('\n')[0])
  if (etag) answers.set(path, { etag, body })
  return JSON.parse(body)
}

function duration(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
}

// ── cells (as gh-ci measures them) ───────────────────────────────────────

/** East Asian Wide and Fullwidth: CJK, and the emoji a terminal draws two cells wide. */
const WIDE =
  /[ᄀ-ᅟ⌚-⌛〈-〉⏩-⏬⏰⏳◽-◾☔-☕♈-♓♿⚓⚡⚪-⚫⚽-⚾⛄-⛅⛎⛔⛪⛲-⛳⛵⛺⛽✅✊-✋✨❌❎❓-❕❗➕-➗➰➿⬛-⬜⭐⭕⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏ꥠ-꥿가-힣豈-﫿︐-︙︰-﹯＀-｠￠-￦\u{16fe0}-\u{18cff}\u{1b000}-\u{1b2ff}\u{1f004}\u{1f0cf}\u{1f18e}\u{1f191}-\u{1f19a}\u{1f1e6}-\u{1f1ff}\u{1f200}-\u{1f2ff}\u{1f300}-\u{1f64f}\u{1f680}-\u{1f6ff}\u{1f7e0}-\u{1f7eb}\u{1f90c}-\u{1f9ff}\u{1fa70}-\u{1faff}\u{20000}-\u{3fffd}]/u
const ZERO = /[̀-ͯ​-‏⃐-⃿︀-️]/u

/** Terminal cells one character takes: two for wide (CJK, emoji), none for a combining mark. */
const charCells = (ch: string) => (ZERO.test(ch) ? 0 : WIDE.test(ch) ? 2 : 1)
/** Printable ASCII, a cell a character: most names, measured and cut without a look at each character. */
const ASCII = /^[ -~]*$/

export function cellWidth(text: string): number {
  if (ASCII.test(text)) return text.length
  let n = 0
  for (const ch of text) n += charCells(ch)
  return n
}

/** `text` in at most `room` cells: cut at the end with `…`. */
export function clip(text: string, room: number): string {
  if (cellWidth(text) <= room) return text
  if (room <= 1) return room === 1 ? '…' : ''
  let out = ''
  let col = 0
  for (const ch of text) {
    const w = charCells(ch)
    if (col + w > room - 1) break
    out += ch
    col += w
  }
  return `${out}…`
}

let blockBackgroundOption = 'auto'
let themeName: string | null = null

/** The block's fill: a shade dimmer than the terminal's, by theme, unless set in /config. */
async function blockBackground($: EngineInterface): Promise<string | undefined> {
  if (blockBackgroundOption === 'none') return undefined
  if (blockBackgroundOption !== 'auto') return blockBackgroundOption
  themeName ??= String((await $.config.list().catch(() => [])).find(row => row.key === 'theme')?.value ?? '')
  return /light/.test(themeName) ? '#eeeeee' : /ansi/.test(themeName) ? undefined : '#1c1c1c'
}

let pollMs = 30000
/** Whether the window has the focus, as the header chip reports it; true until it says otherwise. */
let isWindowFocused = true
/** Polling rests while nobody is looking: this many times slower with the window in the background. */
export const UNFOCUSED_SLOWDOWN = 4

let runsAt = 0
let runsBusy = false

/** The session's own repo (`owner/name`), asked once; null outside a GitHub checkout. */
let homeRepo: Promise<string | null> | null = null

/** Every GitHub Actions run in progress in the session's repo, whatever started it. */
async function pollRuns($: EngineInterface) {
  if (runsBusy) return
  runsBusy = true
  try {
    homeRepo ??= $.process
      .run(['gh', 'repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner'])
      .then(res => (res.exitCode === 0 && res.stdout.trim() ? res.stdout.trim() : null))
      .catch(() => null)
    const home = await homeRepo
    if ((await read($, repo)) !== home) await update($, repo, () => home)
    if (!home) throw new Error('not a GitHub repo, or gh is not installed or signed in')
    // shortcut: only the 20 newest runs in progress are read; page through if a repo ever runs more.
    const found = parseRuns(await getJson($, `repos/${home}/actions/runs?status=in_progress&per_page=20`))
    await update($, runs, () => found.sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0)))
    if ((await read($, error)) !== null) await update($, error, () => null)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await update($, error, () => message)
  } finally {
    runsBusy = false
  }
}

async function tick($: EngineInterface) {
  if (!(await read($, paneShown))) return
  const t = await $.clock.now()
  if (t - runsAt >= (isWindowFocused ? pollMs : pollMs * UNFOCUSED_SLOWDOWN)) {
    runsAt = t
    void pollRuns($)
  }
  // The spinner and the ages move while something runs.
  if ((await read($, runs)).length > 0) await update($, now, () => t)
}

async function openPane($: EngineInterface) {
  const opened = await $.ui.open({ id: PANE, title: 'gh-actions', columns: SIDEBAR_COLUMNS, rows: 30 })
  await update($, paneShown, () => opened.isPlaced)
}

export const register: Register = (on, options) => {
  pollMs = Math.max(5, Number(options.pollSeconds ?? 30)) * 1000
  blockBackgroundOption = String(options.blockBackground ?? 'auto').trim() || 'auto'
  themeName = null

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'gh-actions', description: 'gh-actions: open the pane of GitHub Actions runs in progress in this repo', immediate: true })
    $.clock.every(TICK_MS, () => void tick($))
    return next(e)
  })

  on('command.run', { command: 'gh-actions' }, async ($) => {
    await openPane($)
    return { text: 'Actions pane opened.' }
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    await update($, paneShown, () => false)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.message', async ($, e, next) => {
    const data = e.data as { isFocused?: unknown } | null
    if (e.element === 'actions-chip' && typeof data?.isFocused === 'boolean') isWindowFocused = data.isFocused
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Link } = $.ui.resolve(e)
    // A terminal without OSC 8 draws a Link's text then its whole URL: links on desktop alone.
    const isDesktop = e.surface === 'desktop'
    const running = await read($, runs)
    const home = await read($, repo)
    const problem = await read($, error)
    const t = Math.max(await read($, now), await $.clock.now())
    const width = Math.max(24, e.props.bodyColumns)
    const spin = SPINNER[Math.floor(t / TICK_MS) % SPINNER.length] ?? '●'
    // A fixed layout as tall as the body: the header, a gap, then the block takes the rest.
    const rows = Math.max(8, e.props.scroll.bodyRows)
    const blockRows = rows - 2
    const listRows = blockRows - 1
    // A row's text runs between the pane's padding, the accent bar and the block's own padding.
    const inner = width - 5
    const panel = await blockBackground($)

    const chip = running.length > 0 ? { text: `● ${running.length} RUNNING`, color: 'warning' } : { text: '○ IDLE', color: 'inactive' }
    const who = `${home ?? 'this repo'} · every ${pollMs / 1000}s`
    // A Client draws the chip where there is one: it alone hears the window's focus.
    let chipView = <Text bold color={chip.color}>{chip.text}</Text>
    if (e.surface === 'terminal' || e.surface === 'desktop') {
      const { Client } = $.ui.resolve(e)
      chipView = <Client key="actions-chip" module="./chip.ts" width={cellWidth(chip.text)} props={chip} />
    }

    const runRow = (run: WorkflowRun) => {
      const age = run.startedAt === null ? '' : duration(t - run.startedAt)
      const flow = clip(run.name, Math.floor(inner / 3))
      const room = inner - 2 - cellWidth(flow) - 3 - (age ? age.length + 1 : 0)
      const label = `${flow} › ${clip(`${run.title}${run.branch ? ` ⎇ ${run.branch}` : ''}`, room)}`
      return (
        <Box key={`r:${run.url}`} flexDirection="row" height={1}>
          <Box flexShrink={0}>
            <Text color="warning">{spin} </Text>
          </Box>
          <Box flexGrow={1} flexShrink={1}>
            <Text wrap="truncate-end">{isDesktop ? <Link href={run.url}>{label}</Link> : label}</Text>
          </Box>
          <Box flexShrink={0}>
            <Text dimColor>{age ? ` ${age}` : ''}</Text>
          </Box>
        </Box>
      )
    }

    return (
      <Box flexDirection="column" paddingX={1} height={rows} overflow="hidden">
        <Box flexDirection="row" height={1}>
          <Box flexGrow={1} flexShrink={1}>
            <Text wrap="truncate-end">
              <Text bold color="claude">gh-actions</Text>
              <Text dimColor>  {who}</Text>
            </Text>
          </Box>
          <Box flexShrink={0}>
            {chipView}
          </Box>
        </Box>

        {/* A block as OpenCode draws one: an accent bar down its left, a raised fill. */}
        <Box key="runs" flexDirection="row" marginTop={1} height={blockRows}>
          <Box flexDirection="column" flexShrink={0}>
            {Array.from({ length: blockRows }, () => (
              <Text color="warning">┃</Text>
            ))}
          </Box>
          <Box flexDirection="column" flexGrow={1} flexShrink={1} backgroundColor={panel} paddingX={1} overflow="hidden">
            <Box flexDirection="row" height={1}>
              <Box flexGrow={1} flexShrink={1}>
                <Text bold wrap="truncate-end">Running actions</Text>
              </Box>
              <Box flexShrink={0}>
                <Text dimColor>{running.length > listRows ? `${listRows} of ${running.length}` : String(running.length)}</Text>
              </Box>
            </Box>
            {problem ? <Text color="error" wrap="truncate-end">⚠ {problem}</Text> : ''}
            {running.length === 0 && !problem ? <Text dimColor>○ nothing running</Text> : ''}
            {running.slice(0, problem ? listRows - 1 : listRows).map(runRow)}
          </Box>
        </Box>
      </Box>
    )
  })
}
