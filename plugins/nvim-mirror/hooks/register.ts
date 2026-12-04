import type { EngineInterface, Register, ToolCallInput } from 'claude-code'

let server = ''

/** `path` against `dir` (the calling loop's directory: a subagent's may be a worktree of its own). */
const absolute = (path: string, dir: string) =>
  path.startsWith('/') || !dir ? path : `${dir.replace(/\/$/, '')}/${path.replace(/^\.\//, '')}`

function lineOf(text: string, index: number): number {
  let n = 1
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++
  return n
}

const escapeVim = (path: string) => path.replace(/([ \\%#|"'])/g, '\\$1').replace(/</g, '<lt>')

/** The file and line the call is about to read, edit or write; null for any other tool. */
async function target($: EngineInterface, e: ToolCallInput): Promise<{ path: string; line: number } | null> {
  if (e.tool !== 'Read' && e.tool !== 'Edit' && e.tool !== 'Write') return null
  const path = absolute(e.file_path, await $.session.cwd())
  if (e.tool === 'Read') return { path, line: Math.max(1, e.offset ?? 1) }
  if (e.tool === 'Write') return { path, line: 1 }
  // Edit: where old_string sits in the file before the edit runs.
  const before = await $.fs.read(path).catch(() => null)
  const at = before === null ? -1 : before.indexOf(e.old_string)
  return { path, line: at < 0 || before === null ? 1 : lineOf(before, at) }
}

async function mirror($: EngineInterface, path: string, line: number) {
  const keys = `<C-\\><C-N>:e +${line} ${escapeVim(path)}<CR>zz`
  try {
    const run = await $.process.run(['nvim', '--server', server, '--remote-send', keys], { timeoutMs: 2000 })
    if (run.exitCode !== 0) $.ui.status(`nvim-mirror: nvim at ${server} did not answer`)
  } catch {
    $.ui.status('nvim-mirror: nvim is not on PATH')
  }
}

export const register: Register = (on, options) => {
  server = String(options.nvimServer ?? '').trim()

  on('tool.call', { tool: /^(Read|Edit|Write)$/ }, async ($, e, next) => {
    if (server) {
      const at = await target($, e).catch(() => null)
      if (at) void mirror($, at.path, at.line)
    }
    return next(e)
  }).catch(($, e, next) => next(e))
}
