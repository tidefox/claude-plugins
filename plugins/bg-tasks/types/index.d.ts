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
    'bg-tasks': {
      /** Crons, wakeups, background shells and monitors still standing, newest first. */
      tasks: BackgroundTask[]
      /** What the session is doing, as `session.state` last said. */
      session: { status: 'busy' | 'waiting' | 'idle'; waitingFor?: string }
      /** Why the person was last told the session waits on them; null once it stopped waiting. */
      waiting: string | null
    }
  }
}
