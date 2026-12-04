export type CheckBucket = 'pass' | 'fail' | 'pending' | 'skipping' | 'cancel'

export type Check = {
  name: string
  workflow: string
  bucket: CheckBucket
  link: string
  startedAt: number | null
  completedAt: number | null
}

export type Phase = 'waiting' | 'running' | 'passed' | 'failed' | 'no-ci' | 'error'

export type WatchedPr = {
  url: string
  repo: string
  number: number
  title: string
  isDraft: boolean
  branch: string
  phase: Phase
  checks: Check[]
  addedAt: number
  polledAt: number | null
  finishedAt: number | null
  error: string | null
  /** The check set of the last all-settled poll: CI settles when the next poll repeats it. */
  settleKey: string | null
  /** When failed runs were re-run: no settling until a check is seen pending, or a minute passes. */
  rerunAt: number | null
  /** The last lines of each failed job's log, by check name, read once CI settles failed. */
  logs?: Record<string, string[]>
  /** The PR conflicts with its base branch. */
  conflict?: boolean
  /** Review threads nobody has resolved yet. */
  openThreads?: number
  /** Watched on its own at session start: no notice if its CI was done before anyone saw it run. */
  isQuiet?: boolean
}

/** A GitHub Actions run in progress, whether or not a watched PR started it. */
export type WorkflowRun = {
  url: string
  name: string
  title: string
  branch: string
  event: string
  startedAt: number | null
}

declare module 'claude-code' {
  interface PluginState {
    /** `pinned`: the PR url the pane holds in view; null follows the newest running PR. `scroll`: the cards' top row. */
    'gh-ci': { prs: WatchedPr[]; now: number; paneShown: boolean; pinned: string | null; scroll: number; runs: WorkflowRun[] }
  }
}
