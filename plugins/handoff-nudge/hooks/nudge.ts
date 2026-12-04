/** What the nudges remember between events. */
export type Nudge = { pct: number | null; isNudged: boolean }

export const FRESH: Nudge = { pct: null, isNudged: false }
/** Under this share of the window a cold cache costs too little to bother. */
export const IDLE_FLOOR_PERCENT = 30

export const HANDOFF_PROMPT = `Write a handoff note so a fresh session can pick this work up cold. Cover: the goal; what is done; the next step; the files touched; open questions and anything you were unsure of.
Put it where this project keeps handoffs: if AGENTS.md or CLAUDE.md names a place (an issue comment, a PR body, a file), write it there. Otherwise print it here in chat.
Then tell me to run /clear, and do nothing else.`

export type Step = { next: Nudge; toast?: string }

/** A turn ended and the cache is as warm as it will be: toast once when the fill crosses the threshold. */
export function onMeasure(s: Nudge, pct: number | undefined, isWarm: boolean, threshold: number): Step {
  const next = { ...s, pct: pct ?? null }
  if (pct === undefined || pct < threshold) return { next: { ...next, isNudged: false } }
  if (s.isNudged || !isWarm) return { next }
  return { next: { ...next, isNudged: true }, toast: `Context ${pct}%: a good moment to write a handoff (/handoff) and /clear` }
}

/** The person submits a prompt: toast when the engine says the cache is cold and the context is big enough to cost. `idleMin` is how long since the cache was last written, when known. */
export function onSubmit(s: Nudge, isCold: boolean, idleMin?: number): Step {
  if (!isCold || (s.pct ?? 0) < IDLE_FLOOR_PERCENT) return { next: s }
  const after = idleMin === undefined ? '' : ` after ${idleMin} min idle`
  return { next: s, toast: `Prompt cache expired${after}, context at ${s.pct}%: a handoff + /clear is cheaper than continuing` }
}
