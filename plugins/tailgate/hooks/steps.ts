import type { Activity } from '../types'
import { HUNK_CONTEXT } from './state'

/** Where each change starts in the code window's rows: the first row of every run of added or removed lines. */
export function changeStarts(rows: { t: ' ' | '-' | '+'; part: number; isGap?: true }[]): number[] {
  const starts: number[] = []
  rows.forEach((r, i) => {
    if (r.t !== ' ' && r.part === 0 && !r.isGap && (i === 0 || rows[i - 1]!.t === ' ')) starts.push(i)
  })
  return starts
}

/** The window top that shows a change with its context above it. */
const frame = (start: number, maxTop: number) => Math.min(maxTop, Math.max(0, start - HUNK_CONTEXT))

/** The window top after jumping to the next (`dir` 1) or previous (-1) change from `top`; null when there is none. */
export function jumpTarget(starts: number[], top: number, maxTop: number, dir: 1 | -1): number | null {
  const tops = starts.map(s => frame(s, maxTop))
  const found = dir === 1 ? tops.find(t => t > top) : [...tops].reverse().find(t => t < top)
  return found ?? null
}

/** The edits of the last turn that has any, oldest first: what a replay steps through. `list` is newest first. */
export function replaySteps(list: Activity[]): string[] {
  const edits = list.filter(a => (a.kind === 'edit' || a.kind === 'write') && a.path !== null && a.view !== null && !a.isHeld && a.phase === 'done')
  if (edits.length === 0) return []
  const last = Math.max(...edits.map(a => a.turn ?? 0))
  return edits.filter(a => (a.turn ?? 0) === last).map(a => a.id).reverse()
}

/** The replay step after `dir` from `at` of `count`; null steps past the last edit, back to live. */
export function stepReplay(at: number, count: number, dir: 1 | -1): number | null {
  const next = at + dir
  return next >= count ? null : Math.max(0, next)
}
