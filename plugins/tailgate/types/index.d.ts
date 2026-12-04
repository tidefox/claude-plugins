export type ActivityKind = 'read' | 'edit' | 'write' | 'search' | 'shell' | 'plan' | 'web' | 'agent' | 'report' | 'other'

/** A window of a file's lines, `focusFrom..focusTo` (1-based, inclusive) marked in the gutter. */
export type SourceView = {
  mode: 'source'
  path: string
  startLine: number
  lines: string[]
  focusFrom: number
  focusTo: number
}

/** One unified-diff hunk (header included) of what an edit or write changed. */
export type DiffView = { mode: 'diff'; path: string; hunk: string; line: number; isCut: boolean; added: number; removed: number }

/** What a shell command printed: stdout, then stderr, `isCut` when only the first lines are kept. A subagent's report, `isReport`, is the same with no prompt. */
export type OutputView = { mode: 'output'; command: string; lines: string[]; isCut: boolean; isFailed: boolean; isReport?: boolean }

export type FileView = SourceView | DiffView | OutputView

export type Activity = {
  /** The tool_use_id. */
  id: string
  /** The loop it ran in: null for the main conversation. */
  agentId: string | null
  tool: string
  kind: ActivityKind
  /** Under a Claude scratchpad (or /tmp/claude-*) rather than the project. */
  isScratch: boolean
  path: string | null
  line: number | null
  endLine: number | null
  /** One line saying what it does: a command, a pattern, a URL. */
  label: string
  /** Lines an edit or write added and removed, whole (not cut to what the hunk shows). */
  added: number | null
  removed: number | null
  phase: 'running' | 'done' | 'error'
  /** A report row's agent type, kept since the agent list may drop a finished agent. */
  agentType?: string
  /** The edit or write was held for the machine owner to review: the file is unchanged. */
  isHeld?: boolean
  at: number
  view: FileView | null
}

/** Work that runs past the call that started it: a cron job, the /loop's next wakeup, a background shell, a Monitor. */
export type BackgroundTask = {
  /** The engine's id (a cron job's, a background task's); `wakeup` for the /loop's one pending wakeup. */
  id: string
  kind: 'cron' | 'wakeup' | 'shell' | 'monitor'
  /** What it does: a cron's prompt, a shell's description or command, a monitor's description. */
  label: string
  /** A cron's schedule in words (`every 5 minutes`). */
  schedule?: string
  recurring?: boolean
  /** When it fires next (a cron, a wakeup) or a monitor's deadline; null when none is known. */
  dueAt: number | null
  startedAt: number
  /** When a recurring cron expires on its own. */
  endsAt?: number
}

declare module 'claude-code' {
  interface PluginState {
    tailgate: {
      activities: Activity[]
      /** The activity the person pinned the pane to; null follows live. */
      pinned: string | null
      /** Where the person scrolled the code window, for the activity it showed; another activity follows again. */
      scroll: { id: string; top: number } | null
      /** How far the person scrolled the Files and Trail lists, in rows from the newest. */
      lists: { files: number; trail: number }
      /** Whether the code window shows the focused file's diff against Git's last commit. */
      git: boolean
      /** Crons, wakeups, background shells and monitors still standing, newest first. */
      tasks: BackgroundTask[]
    }
  }
}
