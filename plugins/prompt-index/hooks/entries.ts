import type { Entry } from '../types'

/** What the pane keeps: older entries fall off the top. */
export const MAX_ENTRIES = 200

/** The first non-blank line of `text`, folded and cut to `max` characters with `…`. */
export function firstLine(text: string, max = 160): string {
  const line = (text.split('\n').find(l => l.trim() !== '') ?? '').replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/** `HH:MM` in the local zone. */
export function clock(at: number): string {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** `list` with one more entry, numbered after the last and capped at MAX_ENTRIES. */
export function add(list: readonly Entry[], kind: Entry['kind'], at: number, text: string): Entry[] {
  const id = (list.at(-1)?.id ?? 0) + 1
  return [...list, { id, kind, at, text }].slice(-MAX_ENTRIES)
}

/** A permission prompt's subject: the tool and its command, path or pattern, on one line. */
export function describeCall(tool: string, input: unknown): string {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const what = [o.command, o.file_path, o.path, o.pattern, o.url, o.description].find(v => typeof v === 'string' && v !== '')
  return typeof what === 'string' ? `${tool}: ${firstLine(what, 300)}` : tool
}

/** An AskUserQuestion's answers (`{ question: answer }`) as `question → answer` lines; '' when none. */
export function answerLines(result: unknown): string {
  const answers = (result as { answers?: unknown } | null | undefined)?.answers
  if (!answers || typeof answers !== 'object') return ''
  return Object.entries(answers)
    .filter(([, a]) => typeof a === 'string' && a !== '')
    .map(([q, a]) => `${q} → ${a}`)
    .join('\n')
}

/**
 * The transcript row of each prompt entry, matched by text in order: the first row not yet taken
 * that shows the same words. A prompt whose row was never drawn has none.
 */
export function rowsOf(entries: readonly Entry[], rows: readonly { id: string; text: string }[]): Map<number, string> {
  const taken = new Set<string>()
  const found = new Map<number, string>()
  for (const e of entries) {
    if (e.kind !== 'prompt') continue
    const row = rows.find(r => r.text === e.text && !taken.has(r.id))
    if (!row) continue
    taken.add(row.id)
    found.set(e.id, row.id)
  }
  return found
}

/** The transcript's rows of the person's own prompts, as the UserMessage drawing met them (the module's, so a reload forgets them until they redraw). */
export const rows: { id: string; text: string }[] = []

export function noteRow(id: string, text: string) {
  if (rows.some(r => r.id === id)) return
  rows.push({ id, text })
  if (rows.length > 4 * MAX_ENTRIES) rows.shift()
}
