/** A GitHub Actions run in progress. */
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
    /** `repo`: the session's repo once known. `error`: why nothing can be asked, else null. */
    'gh-actions': { runs: WorkflowRun[]; now: number; paneShown: boolean; repo: string | null; error: string | null }
  }
}
