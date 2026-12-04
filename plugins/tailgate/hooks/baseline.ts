import { MAX_BASELINES, MAX_BASELINE_CHARS, MAX_BASELINE_TOTAL } from './state'

/**
 * Each file's content as the agent first changed it this session ('' for a new file).
 * `null` marks a file kept out (too big, or the cap reached), so a later edit does not
 * start a baseline from a mid-session state. Held in memory only: a reload starts over.
 */
const store = new Map<string, string | null>()

const total = () => [...store.values()].reduce((n, t) => n + (t?.length ?? 0), 0)

/** Keeps `before` as the file's baseline unless it already has one (or a skip mark). */
export function remember(path: string, before: string): void {
  if (store.has(path)) return
  const isRoom = before.length <= MAX_BASELINE_CHARS && store.size < MAX_BASELINES && total() + before.length <= MAX_BASELINE_TOTAL
  store.set(path, isRoom ? before : null)
}

/** The baseline: undefined when the agent has not changed the file, null when it was too big to keep. */
export const baselineOf = (path: string) => store.get(path)

export const forgetBaseline = (path: string) => store.delete(path)
export const forgetBaselines = () => store.clear()
