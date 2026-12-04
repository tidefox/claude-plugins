/** One line of the index: something the person said or decided this session. */
export type Entry = {
  /** Counts up through the session, so a row keeps its address when older ones are dropped. */
  id: number
  kind: 'prompt' | 'answer' | 'allowed' | 'denied'
  /** When it happened (ms since the epoch). */
  at: number
  /** The prompt as typed; `question → answer` lines; `Tool: what it was asked to do`. */
  text: string
}

declare module 'claude-code' {
  interface PluginState {
    'prompt-index': {
      /** The session's entries, oldest first. */
      entries: Entry[]
      /** The id of the entry expanded in the pane, or null. */
      open: number | null
    }
  }
}
