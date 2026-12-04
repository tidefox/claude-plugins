import type { EngineInterface, Register } from 'claude-code'

import { check, checkRead, type Ctx, type Finding } from './rules'

const OFF = /\bGUARD=off\b/

/** The session's directories, and the branch names a push rule needs, asked only when the command pushes. */
async function context($: EngineInterface, line: string): Promise<Ctx> {
  const cwd = await $.session.cwd()
  const root = await $.session.root().catch(() => cwd)
  const home = ((await $.env.get('HOME')) ?? '').replace(/\/$/, '')
  const ctx: Ctx = { cwd, root: root || cwd, home }
  if (/\bpush\b/.test(line)) {
    ctx.branch = (await git($, cwd, 'rev-parse', '--abbrev-ref', 'HEAD'))?.trim() || undefined
    ctx.defaultBranch = (await git($, cwd, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'))?.trim().replace(/^origin\//, '') || undefined
  }
  return ctx
}

async function git($: EngineInterface, cwd: string, ...args: string[]) {
  try {
    const ran = await $.process.run(['git', ...args], { cwd, timeoutMs: 3000 })
    return ran.exitCode === 0 ? ran.stdout : undefined
  } catch {}
}

const plural = (n: number, noun: string, many = `${noun}s`) => `${n} ${n === 1 ? noun : many}`

/** What the refused command would have cost, where a quick look can tell. Never throws. */
async function lost($: EngineInterface, f: Finding, ctx: Ctx): Promise<string | undefined> {
  try {
    if (f.kind === 'reset' || f.kind === 'discard' || f.kind === 'clean') {
      const status = await git($, ctx.cwd, 'status', '--porcelain')
      if (status === undefined) return
      const lines = status.split('\n').filter(Boolean)
      const untracked = lines.filter(l => l.startsWith('??')).length
      if (f.kind === 'clean') return `${plural(untracked, 'untracked file or folder')} would be deleted`
      return `${plural(lines.length - untracked, 'file')} with uncommitted changes would be overwritten`
    }
    if (f.kind === 'stash') {
      const list = await git($, ctx.cwd, 'stash', 'list')
      return list === undefined ? undefined : `${plural(list.split('\n').filter(Boolean).length, 'stash', 'stashes')} saved now`
    }
    if (f.kind === 'rm' && f.path) {
      if (f.path === '/' || f.path === ctx.home) return 'everything under it would be deleted'
      const ran = await $.process.run(['find', f.path, '-type', 'f'], { cwd: ctx.cwd, timeoutMs: 2000 })
      return `${plural(ran.stdout.split('\n').filter(Boolean).length, 'file')} under ${f.path} would be deleted`
    }
  } catch {
    // A tree too big to count in two seconds is itself the answer.
    if (f.kind === 'rm') return `a tree too large to count quickly under ${f.path}`
  }
}

async function refuse($: EngineInterface, findings: Finding[], ctx: Ctx, how: string) {
  const first = findings[0]!
  const cost = await lost($, first, ctx)
  $.ui.toast(`guard blocked: ${first.what}`)
  return {
    deny:
      `guard blocked \`${first.what}\`: ${first.why}.${cost ? ` ${cost[0]!.toUpperCase()}${cost.slice(1)}.` : ''} ` +
      `Do not work around it. Only the user may authorize this: tell them what you wanted to do and why, and ${how}`,
  }
}

const BASH_HOW = 'if they agree in this conversation, run the command again with GUARD=off in front of it.'
const READ_HOW = 'if they agree in this conversation, read it through a Bash command that carries GUARD=off.'

export const register: Register = on => {
  // Fail closed: a guard that throws refuses, but GUARD=off still gets through.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    if (OFF.test(e.command)) return next(e)
    const ctx = await context($, e.command)
    const findings = check(e.command, ctx)
    return findings.length ? refuse($, findings, ctx, BASH_HOW) : next(e)
  }).catch(($, e, next) => (next.called || OFF.test(String((e as { command?: string }).command)) ? next(e) : { deny: 'guard: its check of this command failed, so it is refused. Ask the user.' }))

  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    const ctx = await context($, '')
    const findings = checkRead(e.file_path, ctx)
    return findings.length ? refuse($, findings, ctx, READ_HOW) : next(e)
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'guard: its check of this file failed, so the read is refused. Ask the user.' }))
}
