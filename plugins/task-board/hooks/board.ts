// Pure rules of the board: no engine, so each is tested alone.

export type Worktree = { path: string; branch: string | null; isMain: boolean }
export type Pr = { number: number; title: string; headRefName: string; baseRefName: string; closing: number[] }

/** Two hours with no commit and no file change, in a worktree no session is in, reads as a crashed session. */
export const STALE_MS = 2 * 60 * 60 * 1000

/** `git worktree list --porcelain`: the first block is the main worktree; bare and prunable (directory gone) ones are left out. */
export function parseWorktrees(out: string): Worktree[] {
  const trees: Worktree[] = []
  out.split(/\r?\n\r?\n/).forEach((block, i) => {
    const lines = block.split(/\r?\n/)
    const path = lines.find(l => l.startsWith('worktree '))?.slice(9)
    if (!path || lines.includes('bare') || lines.some(l => l.startsWith('prunable'))) return
    const branch = lines.find(l => l.startsWith('branch '))?.slice(7).replace(/^refs\/heads\//, '') ?? null
    trees.push({ path, branch, isMain: i === 0 })
  })
  return trees
}

/** The script's lines `cwd<TAB>cmdline` of the processes that are `claude` (`claude ...`, or `node|bun .../claude ...`). */
export function claudeCwds(out: string): string[] {
  const base = (s: string | undefined) => (s ?? '').split('/').pop()
  return out.split('\n').flatMap(line => {
    const [cwd, cmd] = line.split('\t')
    const [a, b] = (cmd ?? '').trim().split(/\s+/)
    return cwd && (base(a) === 'claude' || (/^(node|bun)$/.test(base(a) ?? '') && base(b) === 'claude')) ? [cwd] : []
  })
}

/** The worktree a cwd is inside: the deepest, since worktrees nest (`.claude/worktrees/x` inside the main one). */
export function worktreeOf(cwd: string, trees: Worktree[]): Worktree | undefined {
  return trees
    .filter(t => cwd === t.path || cwd.startsWith(`${t.path.replace(/\/$/, '')}/`))
    .sort((a, b) => b.path.length - a.path.length)[0]
}

/** `gh pr list --json number,title,headRefName,baseRefName,closingIssuesReferences`. */
export function parsePrs(json: string): Pr[] {
  const rows = JSON.parse(json || '[]') as Record<string, unknown>[]
  return rows.map(r => ({
    number: Number(r.number),
    title: String(r.title ?? ''),
    headRefName: String(r.headRefName ?? ''),
    baseRefName: String(r.baseRefName ?? ''),
    closing: ((r.closingIssuesReferences ?? []) as { number?: unknown }[]).map(c => Number(c.number)).filter(Number.isFinite),
  }))
}

/** A branch named for its issue (`issue-12-x`, `12-x`, `fix/12-x`): a guess, for work that has no PR yet. */
export function issueFromBranch(branch: string | null): number | null {
  const m = /^(?:[a-z]+\/)?(?:issue-?)?(\d+)(?:[-_/]|$)/i.exec(branch ?? '')
  return m ? Number(m[1]) : null
}

/** The PR whose head is the branch, and the issue it closes (else the one the branch is named for). */
export function matchPr(branch: string | null, prs: Pr[]): { pr: Pr | undefined; issue: number | null } {
  const pr = branch === null ? undefined : prs.find(p => p.headRefName === branch)
  return { pr, issue: pr?.closing[0] ?? issueFromBranch(branch) }
}

/** For each worktree path, the other worktrees that changed a file it changed too, with the shared files. */
export function collisions(changes: { path: string; label: string; files: string[] }[]): Map<string, { with: string; files: string[] }[]> {
  const out = new Map<string, { with: string; files: string[] }[]>()
  for (const a of changes) {
    const mine = new Set(a.files)
    const clashes = changes
      .filter(b => b !== a)
      .map(b => ({ with: b.label, files: b.files.filter(f => mine.has(f)).sort() }))
      .filter(c => c.files.length > 0)
    if (clashes.length > 0) out.set(a.path, clashes)
  }
  return out
}

export function isStale(isLive: boolean, lastActivity: number, now: number): boolean {
  return !isLive && now - lastActivity > STALE_MS
}

/** What a worktree's changes are measured against: its PR's base branch (PRs may target `dev`, not the default), else the default branch. */
export function basesFor(pr: Pr | undefined, defaultBase: string | null): string[] {
  return [...(pr?.baseRefName ? [`origin/${pr.baseRefName}`] : []), ...(defaultBase ? [defaultBase] : [])]
}

/** Whether a worktree's changes count for collisions: a squash-merged leftover (no open PR, nothing uncommitted, no session) does not. */
export function takesPartInCollisions(hasPr: boolean, hasUncommitted: boolean, isLive: boolean): boolean {
  return hasPr || hasUncommitted || isLive
}
