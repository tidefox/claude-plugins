import type { PromptDecoration } from 'claude-code'

import type { Touch, TouchKind } from '../types'

/** The project root paths are shown against; the session start and each main-agent call set it. */
export const env = { root: '' }

/** The trail colors tailgate uses for the same moves. */
export const COLOR: Record<TouchKind, string> = { read: 'suggestion', edit: 'warning', write: 'success' }

/** `path` against `dir` (the calling loop's directory: a subagent's may be a worktree of its own). */
export const absolute = (path: string, dir: string) =>
  path.startsWith('/') || !dir ? path : `${dir.replace(/\/$/, '')}/${path.replace(/^\.\//, '')}`

export function relative(path: string) {
  if (env.root && path.startsWith(`${env.root}/`)) return path.slice(env.root.length + 1)
  const scratch = /\/scratchpad\/(.*)$/.exec(path)
  if (scratch) return `scratchpad/${scratch[1]}`
  return path.replace(/^\/(?:home|Users)\/[^/]+(?=\/)/, '~')
}

/** A path ends at whitespace, a quote or a bracket; `:12` or a full stop after it still counts. */
const BEFORE = /[\w./~-]/
const AFTER = /[\w/-]/

/**
 * Runs over the draft for each path the agent touched: the absolute path, the
 * project-relative one, and the bare file name where it has an extension.
 * The newest touch wins.
 */
export function pathRuns(text: string, list: readonly Touch[]): PromptDecoration[] {
  const kinds = new Map<string, TouchKind>()
  for (const a of list) {
    const name = a.path.slice(a.path.lastIndexOf('/') + 1)
    for (const form of [a.path, relative(a.path), /\.\w+$/.test(name) ? name : '']) {
      if (form.length >= 3 && !kinds.has(form)) kinds.set(form, a.kind)
    }
  }
  const runs: PromptDecoration[] = []
  const taken: [number, number][] = []
  // Longest first, so `src/main.ts` is painted whole and `main.ts` inside it is not painted again.
  for (const [form, kind] of [...kinds].sort((x, y) => y[0].length - x[0].length)) {
    for (let at = text.indexOf(form); at !== -1; at = text.indexOf(form, at + 1)) {
      const end = at + form.length
      if (BEFORE.test(text[at - 1] ?? '') || AFTER.test(text[end] ?? '')) continue
      if (taken.some(([s, e]) => at < e && end > s)) continue
      taken.push([at, end])
      runs.push({ start: at, end, underline: true, color: COLOR[kind] })
    }
  }
  return runs.sort((x, y) => x.start - y.start)
}
