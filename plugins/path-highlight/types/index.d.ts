export type TouchKind = 'read' | 'edit' | 'write'

/** A file the agent read, edited or wrote, by absolute path. */
export type Touch = { path: string; kind: TouchKind }

declare module 'claude-code' {
  interface PluginState {
    'path-highlight': {
      /** Each path once, the newest touch first. */
      touched: Touch[]
    }
  }
}
