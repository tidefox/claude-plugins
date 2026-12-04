import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, UiScrollInput, UiScrollResult } from 'claude-code'

import type { Check, CheckBucket, Phase, WatchedPr, WorkflowRun } from '../types'

const PANE = 'gh-ci'
/** The dock width asked for beside a fullscreen transcript, as follow asks; the person's own drag wins. */
const SIDEBAR_COLUMNS = 64
const TICK_MS = 1000
const NO_CI_GRACE_MS = 5 * 60 * 1000
const CONFIRM_MS = 10 * 1000
const RERUN_HOLD_MS = 60 * 1000

const prs = atom({ plugin: 'gh-ci', key: 'prs' } as const, [])
const now = atom({ plugin: 'gh-ci', key: 'now' } as const, 0)
const paneShown = atom({ plugin: 'gh-ci', key: 'paneShown' } as const, false)
const pinned = atom({ plugin: 'gh-ci', key: 'pinned' } as const, null)
const scroll = atom({ plugin: 'gh-ci', key: 'scroll' } as const, 0)
const runs = atom({ plugin: 'gh-ci', key: 'runs' } as const, [])

const PR_URL = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g
const PR_REF = /([\w.-]+\/[\w.-]+)#(\d+)/
const PR_COMMAND = /\bgh\s+pr\s+(create|ready)\b/
const SPINNER = ['◐', '◓', '◑', '◒']

const GLYPH: Record<CheckBucket, string> = {
  pass: '✓',
  fail: '✗',
  pending: '●',
  skipping: '○',
  cancel: '⊘',
}
const COLOR: Record<CheckBucket, string> = {
  pass: 'success',
  fail: 'error',
  pending: 'warning',
  skipping: 'inactive',
  cancel: 'inactive',
}
const ORDER: Record<CheckBucket, number> = { fail: 0, cancel: 1, pending: 2, pass: 3, skipping: 4 }
const BADGE: Record<Phase, { label: string; color: string }> = {
  waiting: { label: 'WAITING', color: 'inactive' },
  running: { label: 'RUNNING', color: 'warning' },
  passed: { label: 'PASSED', color: 'success' },
  failed: { label: 'FAILED', color: 'error' },
  'no-ci': { label: 'NO CI', color: 'inactive' },
  error: { label: 'ERROR', color: 'error' },
}

export const isActive = (pr: WatchedPr) => pr.phase === 'waiting' || pr.phase === 'running' || pr.phase === 'error'

/** The PR a command's output names: the last github.com PR URL, else `owner/repo#N`. */
export function findPr(text: string): { url: string; repo: string; number: number } | null {
  const urls = [...text.matchAll(PR_URL)]
  const last = urls[urls.length - 1]
  if (last?.[1] && last[2]) {
    return { url: last[0], repo: last[1], number: Number(last[2]) }
  }
  const ref = PR_REF.exec(text)
  if (ref?.[1] && ref[2]) {
    return { url: `https://github.com/${ref[1]}/pull/${ref[2]}`, repo: ref[1], number: Number(ref[2]) }
  }

  return null
}

function toTime(iso: unknown): number | null {
  if (typeof iso !== 'string') return null
  const t = Date.parse(iso)
  // gh reports a check that has not started as 0001-01-01.
  return Number.isFinite(t) && t > 946684800000 ? t : null
}

type Row = Record<string, unknown>
const rowsOf = (body: unknown, key: string) => (((body ?? {}) as Row)[key] ?? []) as Row[]

/** A finished check run's conclusion as a bucket, as `gh pr checks` sorts them: anything else failed. */
const CONCLUSION: Record<string, CheckBucket> = { success: 'pass', skipped: 'skipping', neutral: 'skipping', cancelled: 'cancel' }

/** The REST check runs of a commit, each named by its workflow (`workflows`: run id to name) where it has one. */
export function parseCheckRuns(body: unknown, workflows: Map<string, string>): Check[] {
  return rowsOf(body, 'check_runs').map(row => {
    const link = String(row.html_url ?? row.details_url ?? '')
    const isDone = row.status === 'completed'
    return {
      name: String(row.name ?? ''),
      workflow: workflows.get(/\/actions\/runs\/(\d+)/.exec(link)?.[1] ?? '') ?? '',
      bucket: isDone ? (CONCLUSION[String(row.conclusion)] ?? 'fail') : 'pending',
      link,
      startedAt: toTime(row.started_at),
      completedAt: isDone ? toTime(row.completed_at) : null,
    }
  })
}

/** The commit statuses other services post (a deploy preview, a coverage bot), from the combined status. */
export function parseStatuses(body: unknown): Check[] {
  return rowsOf(body, 'statuses').map(row => {
    const state = String(row.state ?? '')
    return {
      name: String(row.context ?? ''),
      workflow: '',
      bucket: state === 'pending' ? 'pending' : state === 'success' ? 'pass' : 'fail',
      link: String(row.target_url ?? ''),
      startedAt: toTime(row.created_at),
      completedAt: state === 'pending' ? null : toTime(row.updated_at),
    }
  })
}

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
const ANSWERS_MAX = 64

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
  answers.delete(path)
  if (etag) answers.set(path, { etag, body })
  // The oldest path goes first: a sha CI has moved past is never asked again.
  if (answers.size > ANSWERS_MAX) answers.delete(answers.keys().next().value ?? '')
  return JSON.parse(body)
}

/** Lines of a failed job's log kept: its tail, where the error usually is. */
export const LOG_LINES = 12
const ANSI = /\x1b\[[0-9;]*m/g
const STAMP = /^﻿?\d{4}-\d\d-\d\dT[\d:.]+Z ?/

/** `gh run view --log-failed` (`job⇥step⇥stamp text` a line) as each job's last lines, by job name. */
export function parseFailedLog(stdout: string): Record<string, string[]> {
  const jobs: Record<string, string[]> = {}
  for (const row of stdout.split('\n')) {
    const [job, , ...rest] = row.split('\t')
    if (!job || rest.length === 0) continue
    const text = rest.join('\t').replace(STAMP, '').replace(ANSI, '').trimEnd()
    if (text && !/^##\[(end)?group\]/.test(text)) (jobs[job] ??= []).push(text)
  }
  for (const job of Object.keys(jobs)) jobs[job] = jobs[job]!.slice(-LOG_LINES)
  return jobs
}

/** Review threads are GraphQL alone, and GraphQL has no conditional requests: asked in the slow lane. */
const THREADS_QUERY =
  'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100){nodes{isResolved}}}}}'

/** How many of the PR's review threads are unresolved, from `THREADS_QUERY`; null when the PR is not there. */
export function parseThreads(stdout: string): number | null {
  const pr = (JSON.parse(stdout) as { data?: { repository?: { pullRequest?: Record<string, unknown> | null } } }).data?.repository?.pullRequest
  if (!pr) return null
  // shortcut: only the first 100 threads are counted; page through reviewThreads if a PR ever has more.
  return ((pr.reviewThreads as { nodes?: { isResolved?: boolean }[] } | undefined)?.nodes ?? []).filter(n => n?.isResolved === false).length
}

export function phaseOf(checks: Check[]): Phase {
  if (checks.length === 0) return 'waiting'
  if (checks.some(c => c.bucket === 'pending')) return 'running'
  if (checks.some(c => c.bucket === 'fail' || c.bucket === 'cancel')) return 'failed'
  return 'passed'
}

function count(checks: Check[], bucket: CheckBucket) {
  return checks.filter(c => c.bucket === bucket).length
}

function duration(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
}

function checkTime(c: Check, t: number) {
  if (c.startedAt === null) return ''
  return duration((c.completedAt ?? t) - c.startedAt)
}

/** How long CI has run: first check start to last finish, else since the watch began. */
function ciElapsed(pr: WatchedPr, t: number) {
  const starts = pr.checks.map(c => c.startedAt).filter((v): v is number => v !== null)
  if (starts.length === 0) return duration((pr.finishedAt ?? t) - pr.addedAt)
  const ends = pr.checks.map(c => (c.bucket === 'pending' ? t : c.completedAt ?? t))
  return duration(Math.max(...ends) - Math.min(...starts))
}

/** A row of the checks list: one check, or a count standing in for those that did not fit. */
export type CheckLine = { check: Check } | { bucket: CheckBucket; text: string }

/**
 * The checks list in at most `room` rows: failing, then running, then passed, each by name.
 * Passed and skipped checks become one count each when the list runs out of room, and the
 * counts give way before any failing or running name does: those that still do not fit end
 * in an `N more` row.
 */
export function checkLines(checks: Check[], room: number): CheckLine[] {
  const sorted = [...checks].sort((a, b) => ORDER[a.bucket] - ORDER[b.bucket] || a.name.localeCompare(b.name))
  const of = (...buckets: CheckBucket[]) => sorted.filter(c => buckets.includes(c.bucket))
  const head = of('fail', 'cancel', 'pending')
  const passed = of('pass')
  const skipped = of('skipping').length
  const tail: CheckLine[] = skipped > 0 ? [{ bucket: 'skipping', text: `${skipped} skipped` }] : []
  if (head.length + passed.length + tail.length <= room) return [...[...head, ...passed].map(check => ({ check })), ...tail]
  if (passed.length > 0) tail.unshift({ bucket: 'pass', text: `${passed.length} passed` })
  const kept = tail.slice(0, Math.max(0, room - head.length))
  if (head.length <= room) return [...head.map(check => ({ check })), ...kept]
  if (room <= 0) return []
  const shown = head.slice(0, room - 1)
  return [...shown.map(check => ({ check })), { bucket: head[shown.length]!.bucket, text: `${head.length - shown.length} more` }]
}

/** The PR the pane shows: the pinned one while it is watched, else the newest running, else the newest. */
export function focusOf(list: WatchedPr[], pin: string | null): WatchedPr | undefined {
  return list.find(pr => pr.url === pin) ?? list.find(isActive) ?? list[0]
}

/** Rows the PR list always shows. */
const LIST_ROWS = 6
/** Rows the running-actions block always shows. */
const RUN_ROWS = 4
/** Rows a wheel tick or j/k moves the cards. */
const SCROLL_STEP = 3
/** The cards' first row from the pane's top: the header, then a gap. */
const CARDS_TOP = 2

/**
 * The fixed layout's rows, top to bottom: header, gap, the cards (one per PR, scrolling
 * inside their rows), gap + heading + six rows for the PR list, the same with four rows for
 * the running actions, and the buttons.
 */
export function paneLayout(bodyRows: number) {
  return { listRows: LIST_ROWS, cardRows: Math.max(4, bodyRows - CARDS_TOP - (2 + LIST_ROWS) - (2 + RUN_ROWS) - 1) }
}

/** A scrollbar's thumb over `rows` cells for a window at `top` of `total`: where it starts and how long. */
export function thumb(top: number, total: number, rows: number): { from: number; size: number } {
  if (total <= rows) return { from: 0, size: rows }
  const size = Math.max(1, Math.round((rows * rows) / total))
  const from = Math.round((top / (total - rows)) * (rows - size))
  return { from: Math.min(rows - size, Math.max(0, from)), size }
}

/** Where the cards last drew: the wheel and j/k move them from there. */
let drawn = { rows: 0, top: 0, maxTop: 0 }

async function scrollCards($: EngineInterface, by: number) {
  const top = Math.min(drawn.maxTop, Math.max(0, drawn.top + by))
  if (top === drawn.top) return
  drawn = { ...drawn, top }
  await update($, scroll, () => top)
}

// ── cells (as follow measures them) ──────────────────────────────────────

/** East Asian Wide and Fullwidth: CJK, and the emoji a terminal draws two cells wide. */
const WIDE =
  /[\u1100-\u115f\u231a-\u231b\u2329-\u232a\u23e9-\u23ec\u23f0\u23f3\u25fd-\u25fe\u2614-\u2615\u2648-\u2653\u267f\u2693\u26a1\u26aa-\u26ab\u26bd-\u26be\u26c4-\u26c5\u26ce\u26d4\u26ea\u26f2-\u26f3\u26f5\u26fa\u26fd\u2705\u270a-\u270b\u2728\u274c\u274e\u2753-\u2755\u2757\u2795-\u2797\u27b0\u27bf\u2b1b-\u2b1c\u2b50\u2b55\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{16fe0}-\u{18cff}\u{1b000}-\u{1b2ff}\u{1f004}\u{1f0cf}\u{1f18e}\u{1f191}-\u{1f19a}\u{1f1e6}-\u{1f1ff}\u{1f200}-\u{1f2ff}\u{1f300}-\u{1f64f}\u{1f680}-\u{1f6ff}\u{1f7e0}-\u{1f7eb}\u{1f90c}-\u{1f9ff}\u{1fa70}-\u{1faff}\u{20000}-\u{3fffd}]/u
const ZERO = /[\u0300-\u036f\u200b-\u200f\u20d0-\u20ff\ufe00-\ufe0f]/u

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

/** `text` broken at spaces into lines of at most `room` cells; a word wider than a line is cut. */
export function wrapCells(text: string, room: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word
    if (cellWidth(next) <= room) line = next
    else {
      if (line) lines.push(line)
      line = clip(word, room)
    }
  }
  return line ? [...lines, line] : lines
}

let blockBackgroundOption = 'auto'
let themeName: string | null = null

async function theme($: EngineInterface): Promise<string> {
  themeName ??= String((await $.config.list().catch(() => [])).find(row => row.key === 'theme')?.value ?? '')
  return themeName
}

/** The blocks' fill: a shade dimmer than the terminal's, by theme, unless set in /config. */
async function blockBackground($: EngineInterface): Promise<string | undefined> {
  if (blockBackgroundOption === 'none') return undefined
  if (blockBackgroundOption !== 'auto') return blockBackgroundOption
  const name = await theme($)
  return /light/.test(name) ? '#eeeeee' : /ansi/.test(name) ? undefined : '#1c1c1c'
}

/** A PR row under the pointer: a step off the fill, by theme. */
async function rowHover($: EngineInterface): Promise<string> {
  const name = await theme($)
  return /light/.test(name) ? '#dcdcdc' : /ansi/.test(name) ? 'subtle' : '#303030'
}

let pollMs = 30000
let onFinish = 'notify'
/** Whether the window has the focus, as the chip beside the prompt reports it; true until it says otherwise. */
let isWindowFocused = true
/** Polling rests while nobody is looking: this many times slower with the window in the background. */
export const UNFOCUSED_SLOWDOWN = 4
/** How long the edge strip stays green after CI passes. */
export const STRIP_FADE_MS = 30_000
const STRIP = { running: '#8a6410', fail: '#8a1c1c', pass: '#1f6e2a', rest: '#2b2108' }

/** The newest PR's CI in a few cells: `CI #101 ✓`, `CI #101 3/5 ✗1`, or null with nothing to say. */
export function ciState(pr: WatchedPr): string | null {
  if (pr.phase === 'no-ci') return null
  const done = pr.checks.filter(c => c.bucket !== 'pending').length
  const fails = pr.checks.filter(c => c.bucket === 'fail' || c.bucket === 'cancel').length
  const state =
    pr.phase === 'running' ? `${done}/${pr.checks.length}${fails > 0 ? ` ✗${fails}` : ''}` : pr.phase === 'passed' ? '✓' : pr.phase === 'failed' ? `✗${fails}` : pr.phase === 'waiting' ? '◌' : '⚠'
  return `CI #${pr.number} ${state}`
}

/** The edge strip: how much of it is lit, bottom up, and in what color; null draws none. */
export function stripOf(pr: WatchedPr, t: number): { lit: number; color: string } | null {
  const fails = pr.checks.some(c => c.bucket === 'fail' || c.bucket === 'cancel')
  if (pr.phase === 'running' || pr.phase === 'waiting') {
    const done = pr.checks.filter(c => c.bucket !== 'pending').length
    return { lit: pr.checks.length === 0 ? 0 : done / pr.checks.length, color: fails ? STRIP.fail : STRIP.running }
  }
  if (pr.phase === 'failed') return { lit: 1, color: STRIP.fail }
  if (pr.phase === 'passed' && pr.finishedAt !== null && t - pr.finishedAt < STRIP_FADE_MS) return { lit: 1, color: STRIP.pass }
  return null
}
const inFlight = new Set<string>()

function patch($: EngineInterface, url: string, fields: Partial<WatchedPr>) {
  return update($, prs, list => list.map(pr => (pr.url === url ? { ...pr, ...fields } : pr)))
}

async function openPane($: EngineInterface) {
  const opened = await $.ui.open({ id: PANE, title: 'gh-ci', columns: SIDEBAR_COLUMNS, rows: 30 })
  await update($, paneShown, () => opened.isPlaced)
}

async function watch($: EngineInterface, found: { url: string; repo: string; number: number }, isReady = false, isQuiet = false) {
  const t = await $.clock.now()
  const list = await read($, prs)
  const known = list.find(pr => pr.url === found.url)
  if (known) {
    // Marked ready for review: workflows that skip drafts start now, so watch again.
    if (isReady) {
      await patch($, found.url, { isDraft: false, phase: 'waiting', addedAt: t, polledAt: null, finishedAt: null, error: null, settleKey: null })
    }
  } else {
    const pr: WatchedPr = {
      ...found,
      title: '',
      isDraft: false,
      branch: '',
      phase: 'waiting',
      checks: [],
      addedAt: t,
      polledAt: null,
      finishedAt: null,
      error: null,
      settleKey: null,
      rerunAt: null,
      isQuiet,
    }
    await update($, prs, all => [pr, ...all.filter(p => p.url !== found.url)].slice(0, 8))
  }
  if (!isQuiet) void openPane($)
}

/** The current branch's open PR, watched quietly when a session starts. */
async function watchBranchPr($: EngineInterface) {
  const res = await $.process.run(['gh', 'pr', 'view', '--json', 'url,state'])
  if (res.exitCode !== 0) return
  const { url, state } = JSON.parse(res.stdout) as { url?: unknown; state?: unknown }
  const found = state === 'OPEN' && typeof url === 'string' ? findPr(url) : null
  if (found && !(await read($, prs)).some(pr => pr.url === found.url)) await watch($, found, false, true)
}

async function announce($: EngineInterface, pr: WatchedPr) {
  const failed = pr.checks.filter(c => c.bucket === 'fail' || c.bucket === 'cancel')
  const text =
    pr.phase === 'passed'
      ? `✓ CI passed on #${pr.number} (${pr.checks.length} checks)`
      : pr.phase === 'failed'
        ? `✗ CI failed on #${pr.number}: ${failed.map(c => c.name).join(', ')}`
        : `No CI checks reported on #${pr.number}`
  $.ui.toast(text)
  void $.ui.notify(text, { title: pr.title ? `gh-ci · ${pr.title}` : 'gh-ci' })

  if (onFinish === 'notify' || pr.phase === 'no-ci') return
  const detail = failed
    .map(c => [`- ${c.workflow ? `${c.workflow} / ` : ''}${c.name}: ${c.link}`, ...(pr.logs?.[c.name] ?? []).map(line => `    ${line}`)].join('\n'))
    .join('\n')
  const blockers = [pr.conflict ? 'It conflicts with its base branch.' : '', pr.openThreads ? `${pr.openThreads} review thread${pr.openThreads > 1 ? 's are' : ' is'} unresolved.` : '']
    .filter(Boolean)
    .join(' ')
  const note = `[gh-ci] ${text}\nPR: ${pr.url}${detail ? `\nFailing checks:\n${detail}` : ''}${blockers ? `\n${blockers}` : ''}`
  if (onFinish === 'fix-failures' && pr.phase === 'failed') {
    await $.prompt.submit({
      text: `${note}\n\nInvestigate the failing CI checks on this PR (gh run view --log-failed), fix them, and push.`,
    })
  } else {
    await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: note }] } })
  }
}

async function poll($: EngineInterface, pr: WatchedPr) {
  if (inFlight.has(pr.url)) return
  inFlight.add(pr.url)
  try {
    const t = await $.clock.now()
    await patch($, pr.url, { polledAt: t })

    // Every call conditional: while nothing changed, a poll costs no rate limit at all.
    const sha = await readPull($, pr)
    const at = `repos/${pr.repo}/commits/${sha}`
    // shortcut: only the first 100 check runs and workflow runs are read; page through if a PR ever has more.
    const [checkRuns, statuses, flows] = await Promise.all([
      getJson($, `${at}/check-runs?per_page=100`),
      getJson($, `${at}/status`),
      getJson($, `repos/${pr.repo}/actions/runs?head_sha=${sha}&per_page=100`).catch(() => ({})),
    ])
    const names = new Map(rowsOf(flows, 'workflow_runs').map(row => [String(row.id), String(row.name ?? '')]))
    const checks = [...parseCheckRuns(checkRuns, names), ...parseStatuses(statuses)]
    let next: Partial<WatchedPr> =
      checks.length > 0 ? { checks, phase: phaseOf(checks), error: null } : { checks: [], phase: t - pr.addedAt > NO_CI_GRACE_MS ? 'no-ci' : 'waiting', error: null }

    // Every check reported so far may be done while later jobs have yet to register, or a
    // re-run has yet to show: settle only when a second poll sees the same settled set.
    if (next.phase === 'passed' || next.phase === 'failed') {
      const key = (next.checks ?? []).map(c => `${c.name}:${c.bucket}`).sort().join('|')
      const isHeld = pr.rerunAt !== null && t - pr.rerunAt < RERUN_HOLD_MS
      if (isHeld || pr.settleKey !== key) {
        next = { ...next, phase: 'running', settleKey: isHeld ? null : key, polledAt: t - pollMs + CONFIRM_MS }
      }
    } else if (next.phase === 'running') {
      // Seen running: a quietly watched PR announces when it settles, like any other.
      next = { ...next, settleKey: null, rerunAt: null, isQuiet: false }
    }

    const isDone = next.phase === 'passed' || next.phase === 'failed' || next.phase === 'no-ci'
    if (isDone) next.finishedAt = t
    if (next.phase === 'failed') next.logs = await readFailedLogs($, { ...pr, ...next }).catch(() => ({}))
    await patch($, pr.url, next)
    if (isDone) {
      const settled = (await read($, prs)).find(p => p.url === pr.url)
      // A failed notice must never reopen a settled PR, or it would announce on every poll.
      if (settled && !settled.isQuiet) await announce($, settled).catch(() => undefined)
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await patch($, pr.url, { phase: 'error', error: /ENOENT|not found|cannot start/i.test(message) ? 'gh is not installed or not on PATH' : message })
  } finally {
    inFlight.delete(pr.url)
  }
}

/** The PR's title, draft state, branch and whether it conflicts, from its conditional REST answer; resolves its head commit. */
async function readPull($: EngineInterface, pr: WatchedPr): Promise<string> {
  const p = (await getJson($, `repos/${pr.repo}/pulls/${pr.number}`)) as { title?: string; draft?: boolean; head?: { ref?: string; sha?: string }; mergeable_state?: string }
  const fields = { title: p.title ?? '', isDraft: p.draft === true, branch: p.head?.ref ?? '', conflict: p.mergeable_state === 'dirty' }
  // A write redraws the pane: only when something changed.
  if (Object.entries(fields).some(([k, v]) => pr[k as keyof WatchedPr] !== v)) await patch($, pr.url, fields)
  if (!p.head?.sha) throw new Error(`no head commit for ${pr.repo}#${pr.number}`)
  return p.head.sha
}

/** When each PR's slow lane last ran: its review threads, and a settled PR's title and conflicts. */
const slowAt = new Map<string, number>()

async function readThreads($: EngineInterface, pr: WatchedPr) {
  const [owner = '', name = ''] = pr.repo.split('/')
  // -f keeps owner and name strings: -F would read a repo named 123 as a number.
  const res = await $.process.run(['gh', 'api', 'graphql', '-f', `query=${THREADS_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${pr.number}`])
  const open = res.exitCode === 0 ? parseThreads(res.stdout) : null
  if (open !== null && open !== pr.openThreads) await patch($, pr.url, { openThreads: open })
}

/** The run ids behind a PR's failed GitHub Actions checks. */
function failedRunIds(pr: WatchedPr): string[] {
  const ids = new Set<string>()
  for (const c of pr.checks) {
    const id = /\/actions\/runs\/(\d+)/.exec(c.link)?.[1]
    if (id && (c.bucket === 'fail' || c.bucket === 'cancel')) ids.add(id)
  }
  return [...ids]
}

/** Each failed check's log tail: `gh run view --log-failed` for every failed run, matched to checks by job name. */
async function readFailedLogs($: EngineInterface, pr: WatchedPr): Promise<Record<string, string[]>> {
  const logs: Record<string, string[]> = {}
  for (const id of failedRunIds(pr)) {
    const res = await $.process.run(['gh', 'run', 'view', id, '--log-failed', '-R', pr.repo])
    if (res.exitCode === 0) Object.assign(logs, parseFailedLog(res.stdout))
  }
  return logs
}

let runsAt = 0
let runsBusy = false

/** The session's own repo (`owner/name`), asked once; null outside a GitHub checkout. */
let homeRepo: Promise<string | null> | null = null

/** Every GitHub Actions run in progress, whatever started it: the session's repo and each watched PR's. */
async function pollRuns($: EngineInterface, list: WatchedPr[]) {
  if (runsBusy) return
  runsBusy = true
  try {
    homeRepo ??= $.process
      .run(['gh', 'repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner'])
      .then(res => (res.exitCode === 0 && res.stdout.trim() ? res.stdout.trim() : null))
      .catch(() => null)
    const home = await homeRepo
    const repos = [...new Set([...(home ? [home] : []), ...list.map(pr => pr.repo)])]
    const found = await Promise.all(
      repos.map(r => getJson($, `repos/${r}/actions/runs?status=in_progress&per_page=20`).then(parseRuns, () => [])),
    )
    const all = [...new Map(found.flat().map(r => [r.url, r])).values()]
    await update($, runs, () => all.sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0)))
  } catch {
    // gh missing or signed out: the PR polls already say so.
  } finally {
    runsBusy = false
  }
}

async function tick($: EngineInterface) {
  const t = await $.clock.now()
  const list = await read($, prs)
  const every = isWindowFocused ? pollMs : pollMs * UNFOCUSED_SLOWDOWN
  if ((await read($, paneShown)) && t - runsAt >= every) {
    runsAt = t
    void pollRuns($, list)
  }
  if ((await read($, runs)).length > 0) await update($, now, () => t)
  // A pass keeps the edge strip lit a while: keep redrawing until it goes out.
  const isFading = list.some(pr => pr.phase === 'passed' && pr.finishedAt !== null && t - pr.finishedAt < STRIP_FADE_MS + TICK_MS)
  if (list.some(isActive) || isFading) await update($, now, () => t)
  const isShown = await read($, paneShown)
  for (const pr of list) {
    if (isActive(pr) && (pr.polledAt === null || t - pr.polledAt >= every)) void poll($, pr)
    // The slow lane: review threads (GraphQL, never free) for a running PR, and for a settled one
    // its conflicts too, which it can still gain, while the pane shows it.
    if ((isActive(pr) || isShown) && t - (slowAt.get(pr.url) ?? 0) >= every * UNFOCUSED_SLOWDOWN) {
      slowAt.set(pr.url, t)
      void readThreads($, pr).catch(() => undefined)
      if (!isActive(pr)) void readPull($, pr).catch(() => undefined)
    }
  }
}

async function rerunFailed($: EngineInterface, pr: WatchedPr) {
  const runs = failedRunIds(pr)
  if (runs.length === 0) {
    $.ui.toast('No failed GitHub Actions runs to re-run')
    return
  }
  for (const id of runs) {
    const res = await $.process.run(['gh', 'run', 'rerun', id, '--failed', '-R', pr.repo])
    if (res.exitCode !== 0) {
      $.ui.toast(`Re-run of ${id} failed: ${res.stderr.trim().split('\n')[0] ?? ''}`)
      return
    }
  }
  $.ui.toast(`Re-running ${runs.length} failed workflow run${runs.length > 1 ? 's' : ''} on #${pr.number}`)
  const t = await $.clock.now()
  await patch($, pr.url, { phase: 'running', finishedAt: null, settleKey: null, rerunAt: t, polledAt: t - pollMs + 5000, logs: {} })
}

export const register: Register = (on, options) => {
  pollMs = Math.max(5, Number(options.pollSeconds ?? 30)) * 1000
  onFinish = String(options.onFinish ?? 'notify')
  blockBackgroundOption = String(options.blockBackground ?? 'auto').trim() || 'auto'
  themeName = null

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'gh-ci',
      description: 'gh-ci: watch CI on pull requests. Open the pane, or watch <PR url|owner/repo#N>, clear, stop',
      argumentHint: '[watch <pr> | clear | stop]',
      immediate: true,
    })
    $.clock.every(TICK_MS, () => void tick($))
    if ((await read($, prs)).length > 0) void openPane($)
    void watchBranchPr($).catch(() => undefined)

    return next(e)
  })

  on('command.run', { command: 'gh-ci' }, async ($, e) => {
    const [verb = '', ...rest] = e.args.trim().split(/\s+/)
    if (verb === 'watch') {
      const arg = rest.join(' ')
      const found = findPr(arg)
      if (!found) return { text: 'Usage: /gh-ci watch <https://github.com/owner/repo/pull/N | owner/repo#N>' }
      await watch($, found)
      return { text: `Watching CI on ${found.repo}#${found.number}` }
    }
    if (verb === 'clear') {
      await update($, prs, list => list.filter(isActive))
      return { text: 'Cleared finished PRs.' }
    }
    if (verb === 'stop') {
      await update($, prs, () => [])
      await update($, pinned, () => null)
      await $.ui.close({ id: PANE })
      return { text: 'Stopped watching all PRs.' }
    }
    await openPane($)
    return { text: 'CI pane opened.' }
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const match = PR_COMMAND.exec(e.command)
    if (!match) return next(e)
    const ran = await next(e)
    const found = findPr(ran.text ?? '')
    if (found) void watch($, found, match[1] === 'ready')

    return ran
  }).catch(($, e, next) => next(e))

  // GitHub MCP servers' create / ready tools.
  on('tool.call', async ($, e, next) => {
    const name = String(e.tool)
    if (!name.startsWith('mcp__') || !/(create_pull_request|ready_for_review)/i.test(name)) return next(e)
    const ran = await next(e)
    const found = ran.isError ? null : findPr(ran.text ?? '')
    if (found) void watch($, found, /ready/i.test(name))

    return ran
  }).catch(($, e, next) => next(e))

  // The wheel over the cards scrolls them, not the pane: the layout is fixed.
  on('ui.scroll', { component: 'Pane', requestId: PANE }, async ($, e: UiScrollInput, next: (e: UiScrollInput) => Promise<UiScrollResult>) => {
    if (e.origin.kind !== 'person' || e.by === 0) return next(e)
    const row = e.pointer?.row
    if (row !== undefined && (row < CARDS_TOP || row >= CARDS_TOP + drawn.rows)) return next(e)
    // A page key asks for the body's height: page the cards instead.
    await scrollCards($, row === undefined && Math.abs(e.by) >= e.bodyRows ? Math.sign(e.by) * drawn.rows : e.by)
    return next({ ...e, offset: Math.max(0, e.offset - e.by) })
  }).catch(($, e, next) => next(e))

  on('ui.close', { id: PANE }, async ($, e, next) => {
    await update($, paneShown, () => false)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Link } = $.ui.resolve(e)
    // A terminal without OSC 8 draws a Link's text then its whole URL: the terminal gets the URL as its own row instead.
    const isDesktop = e.surface === 'desktop'
    const list = await read($, prs)
    const running = await read($, runs)
    const pin = await read($, pinned)
    const t = Math.max(await read($, now), await $.clock.now())
    const width = Math.max(24, e.props.bodyColumns)
    const focus = focusOf(list, pin)
    const isPinned = focus !== undefined && focus.url === pin
    const isIdle = list.length === 0
    const active = list.filter(isActive).length
    const spin = SPINNER[Math.floor(t / TICK_MS) % SPINNER.length] ?? '●'

    // A fixed layout as tall as the body: the cards take what the header and the PR list leave, and scroll inside it.
    const rows = Math.max(16, e.props.scroll.bodyRows)
    const layout = paneLayout(rows)
    // A card's text runs between the pane's padding, its accent bar, its own padding and the scrollbar.
    const inner = width - 6
    const panel = await blockBackground($)
    const hover = await rowHover($)

    const chip = isIdle
      ? { text: '○ IDLE', color: 'inactive' }
      : isPinned
        ? { text: '◎ PINNED', color: 'warning' }
        : active > 0
          ? { text: '● LIVE', color: 'claude' }
          : { text: '○ SETTLED', color: 'inactive' }
    const who = isIdle ? 'waiting for a pull request' : active > 0 ? `${active} running · every ${pollMs / 1000}s` : 'all settled'

    const badge = (phase: Phase) => (
      <Text bold color="inverseText" backgroundColor={BADGE[phase].color}>
        {` ${phase === 'running' ? `${spin} ` : ''}${BADGE[phase].label} `}
      </Text>
    )
    const fails = (pr: WatchedPr) => count(pr.checks, 'fail') + count(pr.checks, 'cancel')
    const tally = (pr: WatchedPr) => (
      <Text>
        <Text bold backgroundColor="#1d460f">{` ✓${count(pr.checks, 'pass')} `}</Text>
        <Text bold backgroundColor="#540d06">{` ✗${fails(pr)} `}</Text>
        <Text bold color="warning">{` ●${count(pr.checks, 'pending')} `}</Text>
      </Text>
    )
    const tallyWidth = (pr: WatchedPr) => `${count(pr.checks, 'pass')}${fails(pr)}${count(pr.checks, 'pending')}`.length + 9

    // A block as OpenCode draws one: an accent bar down its left, a raised fill.
    const block = (key: string, accent: string, height: number, body: unknown) => (
      <Box key={key} flexDirection="row" marginTop={1} height={height}>
        <Box flexDirection="column" flexShrink={0}>
          {Array.from({ length: height }, () => (
            <Text color={accent}>┃</Text>
          ))}
        </Box>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} backgroundColor={panel} paddingX={1} overflow="hidden">
          {body as never}
        </Box>
      </Box>
    )
    const heading = (title: string, note: string) => (
      <Box flexDirection="row" height={1}>
        <Box flexGrow={1} flexShrink={1}>
          <Text bold wrap="truncate-end">{title}</Text>
        </Box>
        <Box flexShrink={0}>
          <Text dimColor>{note}</Text>
        </Box>
      </Box>
    )

    const bar = (pr: WatchedPr, room: number) => {
      const total = pr.checks.length
      if (total === 0) return <Text color="subtle">{'─'.repeat(room)}</Text>
      const segments = (['pass', 'fail', 'cancel', 'pending', 'skipping'] as const).map(b => [b, count(pr.checks, b)] as const)
      let used = 0
      const cells = segments.map(([b, n], i) => {
        const cellsFor = i === segments.length - 1 ? room - used : Math.round((n / total) * room)
        used += cellsFor
        return [b, cellsFor] as const
      })
      return (
        <Text>
          {cells.filter(([, n]) => n > 0).map(([b, n]) => (
            <Text color={COLOR[b]} dimColor={b === 'skipping' || b === 'cancel'}>
              {(b === 'pending' ? '╍' : '━').repeat(n)}
            </Text>
          ))}
        </Text>
      )
    }

    const checkRow = (line: CheckLine, i: number) => {
      if (!('check' in line)) {
        return (
          <Text key={`more:${i}`} wrap="truncate-end">
            <Text color={COLOR[line.bucket]}>{line.bucket === 'pending' ? spin : GLYPH[line.bucket]}</Text>
            <Text dimColor> {line.text}</Text>
          </Text>
        )
      }
      const c = line.check
      const time = checkTime(c, t)
      // The glyph and a space; the duration and a space on the right.
      const room = Math.max(4, inner - 2 - (time ? time.length + 1 : 0))
      const flow = c.workflow && c.workflow !== c.name ? clip(c.workflow, Math.floor(room / 3)) : ''
      const name = clip(c.name, room - (flow ? cellWidth(flow) + 3 : 0))
      const isQuiet = c.bucket === 'pass' || c.bucket === 'skipping'
      return (
        <Box key={`check:${i}`} flexDirection="row" height={1}>
          <Box flexShrink={0}>
            <Text color={COLOR[c.bucket]}>{c.bucket === 'pending' ? spin : GLYPH[c.bucket]} </Text>
          </Box>
          <Box flexGrow={1} flexShrink={1}>
            <Text wrap="truncate-end" dimColor={isQuiet} bold={c.bucket === 'fail'}>
              {flow ? <Text dimColor>{flow} › </Text> : ''}
              {c.link && isDesktop ? <Link href={c.link}>{name}</Link> : name}
            </Text>
          </Box>
          <Box flexShrink={0}>
            <Text dimColor>{time ? ` ${time}` : ''}</Text>
          </Box>
        </Box>
      )
    }

    /** A PR's card as rows of one line each, so the cards scroll a row at a time. */
    const card = (pr: WatchedPr) => {
      const elapsed = ciElapsed(pr, t)
      const done = pr.checks.filter(c => c.bucket !== 'pending').length
      const notes = [
        pr.phase === 'waiting' ? <Text dimColor>{spin} Waiting for checks to be reported…</Text> : null,
        pr.phase === 'no-ci' ? <Text dimColor>○ No checks were reported for this PR.</Text> : null,
        pr.error ? <Text color="error" wrap="truncate-end">⚠ {pr.error}</Text> : null,
      ].filter(n => n !== null)
      // The number, the draft tag and the badge keep their cells; the title wraps onto rows of its own.
      const badgeWidth = BADGE[pr.phase].label.length + 2 + (pr.phase === 'running' ? 2 : 0)
      const indent = String(pr.number).length + 2
      const titleRoom = Math.max(8, inner - indent - (pr.isDraft ? 6 : 0) - 1 - badgeWidth)
      const [first = '', ...rest] = wrapCells(pr.title || pr.repo, titleRoom)
      // One PR's checks never take more than the window: passed and skipped collapse first.
      const lines = checkLines(pr.checks, Math.max(3, layout.cardRows - 4 - rest.length - notes.length))
      const timing = ` ${pr.checks.length > 0 ? `${done}/${pr.checks.length} · ` : ''}⏱ ${elapsed}`
      const branchRoom = inner - cellWidth(timing) - cellWidth(pr.repo)
      const accent = pr.url === pin ? 'warning' : BADGE[pr.phase].color
      return [
          <Box flexDirection="row" height={1}>
            <Box flexShrink={0}>
              <Text bold color="claude">{`#${pr.number} `}</Text>
            </Box>
            <Box flexGrow={1} flexShrink={1}>
              <Text bold wrap="truncate-end">{first}</Text>
            </Box>
            <Box flexShrink={0}>
              {pr.isDraft ? <Text color="inactive">{' DRAFT'}</Text> : ''}
              <Text> </Text>
              {badge(pr.phase)}
            </Box>
          </Box>,
          ...rest.map(line => <Text bold wrap="truncate-end">{`${' '.repeat(indent)}${line}`}</Text>),
          <Box flexDirection="row" height={1}>
            <Box flexGrow={1} flexShrink={1}>
              <Text dimColor wrap="truncate-end">
                {pr.repo}
                {pr.branch ? clip(` ⎇ ${pr.branch}`, branchRoom) : ''}
              </Text>
            </Box>
            <Box flexShrink={0}>
              <Text dimColor>{timing}</Text>
            </Box>
          </Box>,
          <Text color="subtle" wrap="truncate-end">{isDesktop ? <Link href={pr.url}>{pr.url}</Link> : pr.url}</Text>,
          ...(pr.conflict || pr.openThreads
            ? [
                <Text wrap="truncate-end">
                  {pr.conflict ? <Text bold color="error">⚠ merge conflict</Text> : ''}
                  {pr.conflict && pr.openThreads ? <Text dimColor> · </Text> : ''}
                  {pr.openThreads ? <Text color="warning">{`◆ ${pr.openThreads} unresolved thread${pr.openThreads > 1 ? 's' : ''}`}</Text> : ''}
                </Text>,
              ]
            : []),
          <Box flexDirection="row" height={1}>
            <Box flexGrow={1} flexShrink={1} overflow="hidden">
              {bar(pr, Math.max(4, inner - tallyWidth(pr) - 1))}
            </Box>
            <Box flexShrink={0}>
              <Text> </Text>
              {tally(pr)}
            </Box>
          </Box>,
        ...notes,
        // A failed check's log tail under it, cut to the row (a minified line can run to megabytes).
        ...lines.flatMap((line, i) => [
          checkRow(line, i),
          ...('check' in line ? (pr.logs?.[line.check.name] ?? []) : []).map(log => <Text color="subtle">{`  ${clip(log.slice(0, 500), inner - 2)}`}</Text>),
        ]),
      ].map((node, i) => ({ key: `${pr.url}:${i}`, accent, node }))
    }

    const idleBlock = () =>
      block(
        'idle',
        'claude',
        layout.cardRows,
        <Box flexDirection="column">
          <Text bold color="claude">◉ No pull requests watched yet.</Text>
          <Text dimColor wrap="wrap">They show up here when Claude runs gh pr create or gh pr ready, or with /gh-ci watch owner/repo#123.</Text>
          <Box marginTop={1} flexDirection="row" gap={1}>
            {(['running', 'passed', 'failed'] as const).map(phase => (
              <Text key={`k:${phase}`} bold color="inverseText" backgroundColor={BADGE[phase].color}>{` ${BADGE[phase].label} `}</Text>
            ))}
            <Text dimColor>where CI stands</Text>
          </Box>
          <Box flexDirection="row" gap={1}>
            {(['pass', 'fail', 'pending', 'skipping'] as const).map(b => (
              <Text key={`g:${b}`} color={COLOR[b]}>{GLYPH[b]}</Text>
            ))}
            <Text dimColor>each check</Text>
          </Box>
          <Box marginTop={1} flexDirection="column">
            <Text>
              <Text color="success">━━</Text>
              <Text color="error">━</Text>
              <Text color="warning">╍╍</Text>
              <Text dimColor> the checks so far   </Text>
              <Text bold backgroundColor="#1d460f">{' ✓N '}</Text>
              <Text bold backgroundColor="#540d06">{' ✗M '}</Text>
            </Text>
            <Text dimColor wrap="wrap">click a PR to pin it · j/k scroll · f follow live · u refresh</Text>
          </Box>
        </Box>,
      )

    const prRow = (pr: WatchedPr) => {
      const isFocus = pr.url === focus?.url
      const age = ciElapsed(pr, t)
      const tallyText = pr.checks.length > 0 ? ` ✓${count(pr.checks, 'pass')}${fails(pr) > 0 ? ` ✗${fails(pr)}` : ''}` : ''
      // ▸, the phase glyph and a space, `#N` and a space; the tally, a space and the age on the right.
      const room = inner - 3 - String(pr.number).length - 2 - tallyText.length - 1 - age.length
      return (
        // The whole row lights under the pointer, not only its text.
        <Box key={`p:${pr.url}`} flexDirection="row" height={1} hover={{ backgroundColor: hover }}>
          <Box flexGrow={1} flexShrink={1}>
            <Button key={`pr:${pr.url}`} plain onPress={() => Promise.all([update($, pinned, () => pr.url), update($, scroll, () => 0)])}>
              <Text color={isFocus ? 'claude' : 'subtle'}>{isFocus ? '▸' : ' '}</Text>
              <Text color={BADGE[pr.phase].color}>{pr.phase === 'running' ? spin : pr.phase === 'passed' ? '✓' : pr.phase === 'failed' ? '✗' : pr.phase === 'error' ? '⚠' : '○'}</Text>{' '}
              <Text bold color={isFocus ? 'claude' : undefined}>#{pr.number}</Text>{' '}
              <Text dimColor={!isFocus && !isActive(pr)} bold={isFocus}>{clip(pr.title || pr.repo, room)}</Text>
            </Button>
          </Box>
          <Box flexShrink={0}>
            {pr.checks.length > 0 ? (
              <Text>
                {' '}
                <Text color="success">✓{count(pr.checks, 'pass')}</Text>
                {fails(pr) > 0 ? <Text color="error"> ✗{fails(pr)}</Text> : ''}
              </Text>
            ) : (
              ''
            )}
            <Text dimColor>{` ${age}`}</Text>
          </Box>
        </Box>
      )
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

    // Every PR's card, the focused one first, a blank row between: the window shows the rows from the scrolled top.
    const cardList = focus ? [focus, ...list.filter(pr => pr !== focus)] : []
    const cardLines = cardList.flatMap((pr, i) => [...(i > 0 ? [null] : []), ...card(pr)])
    const maxTop = Math.max(0, cardLines.length - layout.cardRows)
    const top = Math.min(maxTop, Math.max(0, await read($, scroll)))
    drawn = { rows: layout.cardRows, top, maxTop }
    const grip = thumb(top, cardLines.length, layout.cardRows)
    const cardsBlock = () => (
      <Box key="cards" flexDirection="row" marginTop={1} height={layout.cardRows}>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} overflow="hidden">
          {cardLines.slice(top, top + layout.cardRows).map((line, i) =>
            line === null ? (
              <Text key={`gap:${top + i}`}> </Text>
            ) : (
              <Box key={line.key} flexDirection="row" height={1}>
                <Box flexShrink={0}>
                  <Text color={line.accent}>┃</Text>
                </Box>
                <Box flexGrow={1} flexShrink={1} backgroundColor={panel} paddingX={1} overflow="hidden">
                  {line.node as never}
                </Box>
              </Box>
            ),
          )}
        </Box>
        {/* The scrollbar's column stays, blank when nothing scrolls: the cards never change width. */}
        <Box flexDirection="column" flexShrink={0} width={1}>
          {Array.from({ length: layout.cardRows }, (_, i) => {
            const isThumb = i >= grip.from && i < grip.from + grip.size
            return (
              <Text key={`bar:${i}`} color={isThumb ? 'claude' : 'subtle'}>
                {maxTop === 0 ? ' ' : isThumb ? '┃' : '│'}
              </Text>
            )
          })}
        </Box>
      </Box>
    )

    const canRerun = focus !== undefined && fails(focus) > 0 && focus.phase !== 'running'

    return (
      <Box flexDirection="column" paddingX={1} height={rows} overflow="hidden">
        <Box flexDirection="row" height={1}>
          <Box flexGrow={1} flexShrink={1}>
            <Text wrap="truncate-end">
              <Text bold color="claude">gh-ci</Text>
              <Text dimColor>  {who}</Text>
            </Text>
          </Box>
          <Box flexDirection="row" gap={1} flexShrink={0}>
            <Text bold color={chip.color}>{chip.text}</Text>
            {isPinned ? <Button key="live" label="⟲ follow live" variant="primary" hotkey="f" onPress={() => Promise.all([update($, pinned, () => null), update($, scroll, () => 0)])} /> : ''}
          </Box>
        </Box>

        {focus ? cardsBlock() : idleBlock()}

        {block(
          'prs',
          'subtle',
          layout.listRows + 1,
          <Box flexDirection="column">
            {heading('Pull requests', list.length > layout.listRows ? `${layout.listRows} of ${list.length}` : String(list.length))}
            {isIdle ? <Text dimColor>○ none yet</Text> : ''}
            {list.slice(0, layout.listRows).map(prRow)}
          </Box>,
        )}

        {block(
          'runs',
          'warning',
          RUN_ROWS + 1,
          <Box flexDirection="column">
            {heading('Running actions', running.length > RUN_ROWS ? `${RUN_ROWS} of ${running.length}` : String(running.length))}
            {running.length === 0 ? <Text dimColor>○ nothing running</Text> : ''}
            {running.slice(0, RUN_ROWS).map(runRow)}
          </Box>,
        )}

        <Box flexDirection="row" height={1} gap={1}>
          <Button key="up" label="↑" hotkey="k" onPress={() => scrollCards($, -SCROLL_STEP)} />
          <Button key="down" label="↓" hotkey="j" onPress={() => scrollCards($, SCROLL_STEP)} />
          {focus && canRerun ? (
            <Button key={`rerun:${focus.url}`} label="re-run failed" variant="primary" onPress={() => rerunFailed($, focus)} />
          ) : (
            ''
          )}
          {focus ? (
            <Button
              key={`refresh:${focus.url}`}
              label="refresh"
              hotkey="u"
              onPress={() => patch($, focus.url, { phase: isActive(focus) ? focus.phase : 'running', finishedAt: null, settleKey: null, polledAt: null })}
            />
          ) : (
            ''
          )}
          {focus ? (
            <Button
              key={`unwatch:${focus.url}`}
              label="unwatch"
              dimColor
              onPress={() => update($, prs, all => all.filter(p => p.url !== focus.url))}
            />
          ) : (
            ''
          )}
          {list.some(pr => !isActive(pr)) ? (
            <Button key="clear" label="clear settled" dimColor onPress={() => update($, prs, all => all.filter(isActive))} />
          ) : (
            ''
          )}
        </Box>
      </Box>
    )
  })

  // Beside the prompt, in the fullscreen layout: the same few cells, drawn by a Client that also reports the window's focus.
  on('ui.render', { component: 'BesidePrompt' }, async ($, e, next) => {
    if (e.plugin !== 'gh-ci' || (e.surface !== 'terminal' && e.surface !== 'desktop')) return next(e)
    const list = await read($, prs)
    await read($, now)
    const pr = list.find(isActive) ?? list[0]
    const text = pr ? ciState(pr) : null
    if (!pr || !text || e.props.maxColumns < cellWidth(text)) return next(e)
    const { Client } = $.ui.resolve(e)
    return <Client key="ci-chip" module="./chip.ts" width={cellWidth(text)} props={{ text, color: BADGE[pr.phase].color }} />
  }).catch(($, e, next) => next(e))

  on('ui.message', async ($, e, next) => {
    const data = e.data as { isFocused?: unknown } | null
    if (e.element === 'ci-chip' && typeof data?.isFocused === 'boolean') isWindowFocused = data.isFocused
    return next(e)
  })

  // Down the left edge behind the fullscreen transcript (the right is where panes dock): amber filling
  // bottom-up as checks finish, red on a failure, green for a while after a pass.
  on('ui.render', { component: 'Underlay' }, async ($, e, next) => {
    if (e.plugin !== 'gh-ci' || e.surface !== 'terminal') return next(e)
    const list = await read($, prs)
    const t = Math.max(await read($, now), await $.clock.now())
    const pr = list.find(isActive) ?? list[0]
    const strip = pr ? stripOf(pr, t) : null
    if (!strip) return next(e)
    const { Box } = $.ui.resolve(e)
    const rows = e.props.rows
    const lit = Math.round(rows * strip.lit)
    return (
      <Box position="absolute" left={0} top={0} width={1} height={rows} flexDirection="column">
        {lit < rows ? <Box key="rest" height={rows - lit} backgroundColor={STRIP.rest} /> : ''}
        {lit > 0 ? <Box key="lit" height={lit} backgroundColor={strip.color} /> : ''}
      </Box>
    )
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const list = await read($, prs)
    const pr = list.find(isActive)
    if (!pr || e.props.hasSurvey || (await read($, paneShown))) return next(e)

    const { Box, Text, Button } = $.ui.resolve(e)
    const t = Math.max(await read($, now), await $.clock.now())
    const fails = count(pr.checks, 'fail')
    const spin = SPINNER[Math.floor(t / TICK_MS) % SPINNER.length] ?? '●'
    const done = pr.checks.filter(c => c.bucket !== 'pending').length

    return (
      <Box flexDirection="row" gap={1}>
        <Text bold color="inverseText" backgroundColor={BADGE[pr.phase].color}>
          {` ${pr.phase === 'running' ? `${spin} ` : ''}${BADGE[pr.phase].label} `}
        </Text>
        <Text bold color="claude">CI #{pr.number}</Text>
        {pr.checks.length > 0 && <Text dimColor>{done}/{pr.checks.length}</Text>}
        <Text dimColor wrap="truncate-end">{pr.title}</Text>
        {fails > 0 && <Text bold backgroundColor="#540d06">{` ✗${fails} `}</Text>}
        <Button key="ci-open" label="details" plain hotkey="c" onPress={() => openPane($)} />
      </Box>
    )
  })
}
