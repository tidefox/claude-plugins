/** One git worktree of the session's repo, as the board shows it. */
export type BoardRow = {
  path: string
  /** null for a detached HEAD. */
  branch: string | null
  isMain: boolean
  /** A running `claude` has its cwd inside it. */
  isLive: boolean
  /** Not live, and nothing committed or changed in it for over two hours. */
  isStale: boolean
  /** The newest commit or changed file, ms since the epoch; 0 when unknown. */
  lastActivity: number
  pr: { number: number; title: string } | null
  issue: { number: number; title: string } | null
  /** The other worktrees that touch the same files, by branch (or path). */
  clashes: { with: string; files: string[] }[]
}

declare module 'claude-code' {
  interface PluginState {
    /** `rows`: the last poll. `error`: why something could not be asked (the worktrees still show), else null. */
    'task-board': { rows: BoardRow[]; error: string | null; paneShown: boolean }
  }
}
