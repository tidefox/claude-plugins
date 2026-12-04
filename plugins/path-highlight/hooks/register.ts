import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Touch } from '../types'
import { absolute, env, pathRuns } from './paths'

const touched = atom({ plugin: 'path-highlight', key: 'touched' } as const, [])
/** Paths remembered; older ones stop being underlined. */
const MAX_TOUCHED = 200

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    env.root = await $.session.root().catch(() => $.session.cwd())
    return next(e)
  })

  // A /clear starts a new conversation with no session.start: what it touched goes too.
  on('session.end', { reason: 'clear' }, async ($, e, next) => {
    await update($, touched, () => [])
    return next(e)
  }).catch(($, e, next) => next(e))

  // Only the file tools: a shell command's reads and writes are not tracked.
  on('tool.call', async ($, e, next) => {
    const named =
      e.tool === 'Read' ? { file: e.file_path, kind: 'read' as const }
      : e.tool === 'Edit' ? { file: e.file_path, kind: 'edit' as const }
      : e.tool === 'Write' ? { file: e.file_path, kind: 'write' as const }
      : e.tool === 'NotebookEdit' ? { file: e.notebook_path, kind: 'edit' as const }
      : null
    // Its own catch: a fallback that ran `next` again would run the tool twice.
    if (named) {
      try {
        // The calling loop's directory: a subagent's own, a worktree's after a move.
        const here = await $.session.cwd()
        // /cd and a worktree move take the root along.
        if (e.agentId === undefined) env.root = await $.session.root().catch(() => env.root || here)
        const touch: Touch = { path: absolute(named.file, here), kind: named.kind }
        await update($, touched, list => [touch, ...list.filter(t => t.path !== touch.path)].slice(0, MAX_TOUCHED))
      } catch {}
    }
    return next(e)
  })

  // Paths the agent touched are underlined in the draft, in the color of what it did to them.
  on('prompt.edit', async ($, e, next) => {
    const box = await next(e)
    try {
      const runs = pathRuns(box.text, await read($, touched))
      return runs.length === 0 ? box : { ...box, decorations: [...(box.decorations ?? []), ...runs] }
    } catch {
      return box
    }
  })
  // A recalled history entry, a clear or a fill changes the draft with no edit: paint it too.
  on('prompt.change', async ($, e, next) => {
    try {
      const runs = pathRuns(e.text, await read($, touched))
      if (runs.length > 0) void $.prompt.paint({ text: e.text, decorations: runs }).catch(() => {})
    } catch {}
    return next(e)
  })
}
