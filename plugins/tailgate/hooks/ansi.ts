import { expandTabs } from './layout'

/** A run of a line drawn in one style, by char index into the plain text. */
export type Span = { from: number; to: number; color?: string; bg?: string; bold?: true; dim?: true; inverse?: true }
type Style = Omit<Span, 'from' | 'to'>

// xterm's default 16 colours.
const BASIC = ['#000000', '#cd0000', '#00cd00', '#cdcd00', '#0000ee', '#cd00cd', '#00cdcd', '#e5e5e5', '#7f7f7f', '#ff0000', '#00ff00', '#ffff00', '#5c5cff', '#ff00ff', '#00ffff', '#ffffff']
const hex = (r: number, g: number, b: number) => `#${[r, g, b].map(n => Math.max(0, Math.min(255, n | 0)).toString(16).padStart(2, '0')).join('')}`

function color256(n: number): string | undefined {
  if (n < 16) return BASIC[n]
  if (n < 232) {
    const c = n - 16
    const v = (k: number) => (k === 0 ? 0 : 55 + k * 40)
    return hex(v(Math.floor(c / 36)), v(Math.floor(c / 6) % 6), v(c % 6))
  }
  if (n < 256) return hex(8 + (n - 232) * 10, 8 + (n - 232) * 10, 8 + (n - 232) * 10)
  return undefined
}

/** SGR parameters applied to a style: the colours, bold, dim, inverse and their resets; anything else ignored. */
function sgr(style: Style, params: string): Style {
  const p = params === '' ? [0] : params.split(/[;:]/).map(Number)
  let s = { ...style }
  for (let i = 0; i < p.length; i++) {
    const n = p[i]!
    if (n === 0) s = {}
    else if (n === 1) s.bold = true
    else if (n === 2) s.dim = true
    else if (n === 7) s.inverse = true
    else if (n === 22) (delete s.bold, delete s.dim)
    else if (n === 27) delete s.inverse
    else if (n >= 30 && n <= 37) s.color = BASIC[n - 30]
    else if (n >= 90 && n <= 97) s.color = BASIC[n - 90 + 8]
    else if (n === 39) delete s.color
    else if (n >= 40 && n <= 47) s.bg = BASIC[n - 40]
    else if (n >= 100 && n <= 107) s.bg = BASIC[n - 100 + 8]
    else if (n === 49) delete s.bg
    else if (n === 38 || n === 48) {
      const key = n === 38 ? 'color' : 'bg'
      const c = p[i + 1] === 5 ? color256(p[i + 2] ?? -1) : p[i + 1] === 2 ? hex(p[i + 2] ?? 0, p[i + 3] ?? 0, p[i + 4] ?? 0) : undefined
      i += p[i + 1] === 5 ? 2 : p[i + 1] === 2 ? 4 : 0
      if (c) s[key] = c
    }
  }
  return s
}

// CSI (colours, cursor moves) or OSC (titles, hyperlinks): the whole sequence, not only its ESC.
const ESCAPE = /\x1b\[([0-?]*)[ -/]*([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[@-_]?/g
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/g

/**
 * A line a command printed, as the text to draw and the styles its SGR codes set on it.
 * Tabs are expanded here, so later wrapping keeps char positions; `spans` is null for a line with no colour.
 */
export function parseAnsi(line: string): { text: string; spans: Span[] | null } {
  if (!line.includes('\x1b')) return { text: expandTabs(line.replace(CONTROL, '')), spans: null }
  let text = ''
  const spans: Span[] = []
  let style: Style = {}
  const add = (raw: string) => {
    // A tab's stop depends on the text before it, so expand on the whole line so far.
    const piece = expandTabs(text + raw.replace(CONTROL, '')).slice(text.length)
    if (piece === '') return
    if (Object.keys(style).length > 0) spans.push({ from: text.length, to: text.length + piece.length, ...style })
    text += piece
  }
  let at = 0
  for (const m of line.matchAll(ESCAPE)) {
    add(line.slice(at, m.index))
    if (m[2] === 'm') style = sgr(style, m[1] ?? '')
    at = m.index! + m[0].length
  }
  add(line.slice(at))
  return { text, spans: spans.length > 0 ? spans : null }
}

/** The char index where a wrapped piece starts, from its start in cells. */
export function charAt(whole: string, cells: number, width: (ch: string) => number): number {
  let i = 0
  let n = 0
  for (const ch of whole) {
    if (n >= cells) break
    n += width(ch)
    i += ch.length
  }
  return i
}
