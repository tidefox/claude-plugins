/** What a rule needs to know about the session; the hook fills it in. */
export type Ctx = {
  cwd: string
  /** The session's project directory; `cwd` when unknown. */
  root: string
  home: string
  /** The checked-out branch and the remote's default one, where they were asked. */
  branch?: string
  defaultBranch?: string
}

export type Finding = {
  kind: 'reset' | 'clean' | 'stash' | 'discard' | 'push' | 'rm' | 'env' | 'secret'
  /** What was matched, in a few words. */
  what: string
  /** Why it is refused. */
  why: string
  /** For `rm`: the resolved target. */
  path?: string
}

const OPERATORS = new Set(['>', '<'])

/**
 * Splits a command line into simple commands of words: quotes group and drop,
 * and `;`, `&`, `|`, newlines, parentheses and backticks end a command. `>` and
 * `<` stay as words so a redirect's target can be told from an argument.
 * shortcut: no here-docs, no `$(...)` inside double quotes, no aliases or functions.
 */
export function parse(line: string): string[][] {
  const out: string[][] = []
  let words: string[] = []
  let word: string | undefined
  const flush = () => {
    if (word !== undefined) words.push(word)
    word = undefined
  }
  const end = () => {
    flush()
    if (words.length) out.push(words)
    words = []
  }
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (c === "'") {
      const j = line.indexOf("'", i + 1)
      word = (word ?? '') + line.slice(i + 1, j < 0 ? undefined : j)
      i = j < 0 ? line.length : j
    } else if (c === '"') {
      word ??= ''
      for (i++; i < line.length && line[i] !== '"'; i++) {
        if (line[i] === '\\' && i + 1 < line.length) i++
        word += line[i]
      }
    } else if (c === '\\') {
      word = (word ?? '') + (line[++i] ?? '')
    } else if (c === '#' && word === undefined) {
      while (i < line.length && line[i] !== '\n') i++
      end()
    } else if (/\s/.test(c) && c !== '\n') {
      flush()
    } else if (c === '>' || c === '<') {
      flush()
      words.push(c)
    } else if (';&|\n()`'.includes(c)) {
      end()
    } else word = (word ?? '') + c
  }
  end()
  return out
}

/** Words that run what follows them; the check looks through them. */
const WRAPPERS = new Set(['sudo', 'doas', 'command', 'builtin', 'exec', 'time', 'nohup', 'nice', 'xargs', 'then', 'do', 'else', '!', 'if', 'elif', 'while', 'until', '{'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh'])

const isAssign = (w: string) => /^[A-Za-z_]\w*=/.test(w)
const base = (w: string) => w.slice(w.lastIndexOf('/') + 1)

/** The words of a simple command, past its variable assignments and wrappers. */
function strip(words: string[]): string[] {
  let w = words
  for (;;) {
    while (w.length && isAssign(w[0]!)) w = w.slice(1)
    if (w.length && WRAPPERS.has(base(w[0]!))) {
      w = w.slice(1)
      while (w.length && w[0]!.startsWith('-')) w = w.slice(1)
    } else return w
  }
}

const short = (arg: string, ch: string) => /^-[A-Za-z]+$/.test(arg) && arg.includes(ch)
const WHOLE_TREE = new Set(['.', './', ':/', ':/.', ':(top)', '*'])

/** Git's own words: its global options skipped, the subcommand and what follows it. */
function git(words: string[]): { sub: string; args: string[] } | undefined {
  if (base(words[0]!) !== 'git') return
  let i = 1
  while (i < words.length && words[i]!.startsWith('-')) {
    i += ['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(words[i]!) ? 2 : 1
  }
  return words[i] === undefined ? undefined : { sub: words[i]!, args: words.slice(i + 1) }
}

/** Arguments that are not flags; after `--` every one is. */
function positionals(args: string[]) {
  const dash = args.indexOf('--')
  return [...(dash < 0 ? args : args.slice(0, dash)).filter(a => !a.startsWith('-')), ...(dash < 0 ? [] : args.slice(dash + 1))]
}

function gitFindings(sub: string, args: string[], ctx: Ctx): Finding[] {
  const pos = positionals(args)
  if (sub === 'reset' && args.includes('--hard')) {
    return [{ kind: 'reset', what: 'git reset --hard', why: 'it throws away every uncommitted change in the working tree and the index' }]
  }
  if (sub === 'clean') {
    const force = args.some(a => a === '--force' || short(a, 'f'))
    const dry = args.some(a => a === '--dry-run' || short(a, 'n'))
    if (force && !dry) return [{ kind: 'clean', what: 'git clean -f', why: 'it deletes untracked files for good, and git has no copy of them' }]
  }
  if (sub === 'stash' && (pos[0] === 'drop' || pos[0] === 'clear')) {
    return [{ kind: 'stash', what: `git stash ${pos[0]}`, why: 'a dropped stash is work no branch or remote holds' }]
  }
  const wholeTree = pos.some(p => WHOLE_TREE.has(p))
  const unstageOnly = (args.includes('--staged') || args.includes('-S')) && !args.includes('--worktree') && !args.includes('-W')
  if ((sub === 'checkout' && wholeTree) || (sub === 'restore' && wholeTree && !unstageOnly)) {
    return [{ kind: 'discard', what: `git ${sub} .`, why: 'it overwrites every modified file in the tree with the committed version' }]
  }
  if (sub === 'push') return pushFindings(args, pos, ctx)
  return []
}

function pushFindings(args: string[], pos: string[], ctx: Ctx): Finding[] {
  const forced = args.some(a => a === '--force' || a.startsWith('--force-') || short(a, 'f'))
  const specs = pos.slice(1)
  const protectedBranch = new Set(['main', 'master', ctx.defaultBranch].filter(Boolean))
  const targets = specs.length
    ? specs.map(s => {
        const dst = s.slice(s.lastIndexOf(':') + 1).replace(/^\+/, '').replace(/^refs\/heads\//, '')
        return { name: dst === 'HEAD' ? ctx.branch : dst, force: forced || s.startsWith('+') }
      })
    : [{ name: ctx.branch, force: forced }]
  const hit = targets.find(t => t.force && t.name && protectedBranch.has(t.name))
  if (hit) {
    return [{ kind: 'push', what: `git push --force to ${hit.name}`, why: `it rewrites ${hit.name} on the remote, which drops commits others may have built on` }]
  }
  if (forced && (args.includes('--all') || args.includes('--mirror'))) {
    return [{ kind: 'push', what: 'git push --force --all', why: 'it force-pushes every branch, the default one included' }]
  }
  return []
}

/** `p` as an absolute path: `~` and `$HOME` expanded, `.` and `..` resolved. Undefined for another variable. */
export function resolve(p: string, ctx: Ctx): string | undefined {
  let s = p
  const home = /^(~|\$HOME|\$\{HOME\})(?=\/|$)/.exec(s)
  if (home) s = ctx.home + s.slice(home[0].length)
  if (s.includes('$') || s.startsWith('~') || (home && !ctx.home)) return undefined
  const parts: string[] = []
  for (const seg of (s.startsWith('/') ? s : `${ctx.cwd}/${s}`).split('/')) {
    if (seg === '..') parts.pop()
    else if (seg && seg !== '.') parts.push(seg)
  }
  return `/${parts.join('/')}`
}

const inside = (p: string, dir: string) => dir === '/' || p === dir || p.startsWith(`${dir}/`)

function rmFindings(args: string[], ctx: Ctx): Finding[] {
  if (!args.some(a => a === '--recursive' || short(a, 'r') || short(a, 'R'))) return []
  const found: Finding[] = []
  for (const t of positionals(args)) {
    const path = resolve(t, ctx)
    const why =
      path === undefined ? `its target ${t} uses a variable, so it cannot be shown to stay inside the project`
      : path === '/' || path === ctx.home ? 'it empties the whole disk or the home directory'
      : inside(path, ctx.root) ? undefined
      : `${path} is outside the project directory ${ctx.root}`
    if (why) found.push({ kind: 'rm', what: `rm -r ${t}`, why, path })
  }
  return found
}

/** Commands that read a file whole, or hand it on. */
const READERS = new Set(
  'cat tac less more head tail bat batcat nl grep egrep fgrep rg ag sed awk cut sort uniq xxd od hexdump strings base64 openssl source . cp mv scp rsync curl wget diff vim vi nvim nano emacs code view tee'.split(' '),
)

export function isSecret(path: string, ctx: Ctx): boolean {
  const abs = resolve(path.replace(/^@/, ''), ctx)
  if (!abs) return false
  const name = abs.slice(abs.lastIndexOf('/') + 1)
  const home = ctx.home.replace(/\/$/, '')
  return (
    (/^\.env($|\.|[*?[])/.test(name) && name !== '.env.example') ||
    /\.(pem|key|p12)$/i.test(name) ||
    /^\/proc\/[^/]+\/environ$/.test(abs) ||
    (!!home && (inside(abs, `${home}/.ssh`) || abs === `${home}/.aws/credentials` || abs === `${home}/.config/gh/hosts.yml`))
  )
}

function secretFindings(cmd: string, args: string[], ctx: Ctx): Finding[] {
  if (!READERS.has(base(cmd))) return []
  const found: Finding[] = []
  args.forEach((a, i) => {
    if (OPERATORS.has(a) || args[i - 1] === '>') return
    const file = a.startsWith('--') ? a.slice(a.indexOf('=') + 1) : a
    if (isSecret(file, ctx)) found.push({ kind: 'secret', what: `${base(cmd)} ${file}`, why: `${file} holds secrets` })
  })
  return found
}

/** Everything in `line` that the guard refuses. A heuristic on the text, not a parse of what the shell will do. */
export function check(line: string, start: Ctx): Finding[] {
  const found: Finding[] = []
  let ctx = start
  for (const simple of parse(line)) {
    const words = strip(simple)
    if (!words.length) continue
    const [cmd, ...args] = words as [string, ...string[]]
    const name = base(cmd)
    if (name === 'cd' || name === 'pushd') {
      // A later command in the line runs where this one went; one that cannot be resolved goes nowhere known.
      const dir = args.find(a => !a.startsWith('-')) ?? '~'
      ctx = { ...ctx, cwd: resolve(dir, ctx) ?? '/unknown' }
    } else if (SHELLS.has(name) || name === 'eval') {
      const at = args.findIndex(a => /^-[a-z]*c$/.test(a)) + 1
      if (name === 'eval') found.push(...check(args.join(' '), ctx))
      else if (at > 0) found.push(...check(args[at] ?? '', ctx))
    } else if (name === 'env' || name === 'printenv') {
      // `env` runs a command when it is given one (`env A=1 make`); alone it prints.
      const at = args.findIndex(a => !a.startsWith('-') && !isAssign(a))
      if (name === 'printenv' || at < 0) found.push({ kind: 'env', what: name, why: 'it prints the environment, where API keys and tokens live' })
      else found.push(...check(args.slice(at).join(' '), ctx))
    } else if (name === 'git') {
      const g = git(words)
      if (g) found.push(...gitFindings(g.sub, g.args, ctx))
    } else if (name === 'rm') found.push(...rmFindings(args, ctx))
    else found.push(...secretFindings(cmd, args, ctx))
  }
  return found
}

/** The Read tool's check of one path. */
export function checkRead(path: string, ctx: Ctx): Finding[] {
  return isSecret(path, ctx) ? [{ kind: 'secret', what: `Read ${path}`, why: `${path} holds secrets` }] : []
}
