import type { WatchedPr } from '../types'

/** What a `gh pr merge` names: its PR argument (number, URL or branch) and `-R`, when it gives them. */
export type MergeTarget = { arg?: string; repo?: string }

/** Flags of `gh pr merge` that take a value: that value is not the PR argument. */
const VALUE_FLAGS = new Set(['-R', '--repo', '-b', '--body', '-F', '--body-file', '-t', '--subject', '-A', '--author-email', '--match-head-commit'])
/** Words, quoted strings (one token), and the separators that end a command. */
const TOKEN = /"[^"]*"|'[^']*'|&&|\|\||[;|\n]|[^\s;|&"']+/g
const SEPARATOR = /^(&&|\|\||[;|\n])$/
const unquote = (s: string) => s.replace(/^(["'])(.*)\1$/, '$2')

/**
 * The `gh pr merge` calls in a command that gh-ci should check: none when the command carries
 * `MERGE_GATE=off` (the human's override), and not those with `--auto` (GitHub waits for the checks).
 * shortcut: a quoted value glued to a flag (`--body="a b"`) is read as the next word; a shell
 * variable or substitution as the PR argument is taken literally and so finds no PR (allowed).
 */
export function gatedMerges(command: string): MergeTarget[] {
  if (/(^|[\s;&|])MERGE_GATE=off(?=$|[\s;&|])/.test(command)) return []
  const tokens = command.match(TOKEN) ?? []
  const found: MergeTarget[] = []
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] !== 'gh' || tokens[i + 1] !== 'pr' || tokens[i + 2] !== 'merge') continue
    const target: MergeTarget = {}
    let isAuto = false
    for (i += 3; i < tokens.length && !SEPARATOR.test(tokens[i]!); i++) {
      const word = unquote(tokens[i]!)
      if (word === '--auto') isAuto = true
      else if (word.startsWith('--repo=') || word.startsWith('-R=')) target.repo = word.slice(word.indexOf('=') + 1)
      else if (VALUE_FLAGS.has(word)) {
        const value = unquote(tokens[i + 1] ?? '')
        if (word === '-R' || word === '--repo') target.repo = value
        i++
      } else if (word.endsWith('=')) i++
      else if (!word.startsWith('-') && target.arg === undefined) target.arg = word
    }
    if (!isAuto) found.push(target)
  }
  return found
}

/** The watched PR a merge means: by number, URL or branch, else the current branch's; undefined when unknown or ambiguous. */
export function findMerged(list: WatchedPr[], target: MergeTarget, currentBranch: string): WatchedPr | undefined {
  const inRepo = list.filter(pr => !target.repo || pr.repo.toLowerCase() === target.repo.toLowerCase())
  const { arg } = target
  let hits: WatchedPr[]
  if (arg === undefined) hits = currentBranch ? inRepo.filter(pr => pr.branch === currentBranch) : []
  else if (/^\d+$/.test(arg)) {
    hits = inRepo.filter(pr => pr.number === Number(arg))
    // The same number in two repos: without -R there is no telling which.
    if (hits.length > 1) return undefined
  } else {
    const url = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(arg)
    // `owner:branch` is how gh names a fork's branch.
    hits = url ? inRepo.filter(pr => pr.repo === url[1] && pr.number === Number(url[2])) : inRepo.filter(pr => pr.branch === arg.replace(/^[^:]*:/, ''))
  }
  return hits[0]
}

/** Why a merge waits: the checks not passed, or null when gh-ci knows nothing against it (or has no checks yet). */
export function mergeBlock(pr: WatchedPr): string | null {
  if (pr.phase !== 'running' && pr.phase !== 'failed') return null
  const bad = pr.checks.filter(c => c.bucket === 'fail' || c.bucket === 'cancel' || c.bucket === 'pending')
  if (bad.length === 0) return null
  const glyph = { fail: '✗ failed', cancel: '⊘ cancelled', pending: '● running', pass: '', skipping: '' }
  const list = bad.map(c => `${c.workflow && c.workflow !== c.name ? `${c.workflow} / ` : ''}${c.name} (${glyph[c.bucket]})`).join(', ')
  return `gh-ci: #${pr.number} is not green, ${bad.length} of ${pr.checks.length} checks have not passed: ${list}. Wait for them, merge with --auto so GitHub waits, or ask the person to prefix the command with MERGE_GATE=off.`
}
