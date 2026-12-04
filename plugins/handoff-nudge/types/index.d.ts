declare module 'claude-code' {
  interface PluginState {
    'handoff-nudge': {
      /** What the nudges decide on; see nudge.ts. A /clear starts it over. */
      nudge: {
        /** The context window's fill, a whole percentage; null before the first response. */
        pct: number | null
        /** Whether this fill already got its toast: set on the crossing, cleared when the fill drops back under. */
        isNudged: boolean
      }
    }
  }
}
