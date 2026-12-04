import { expect, mock, test } from 'claude-code/testing'

const FILE = '/work/app/src/main.ts'
const SCRATCH = '/tmp/claude-501/proj/session/scratchpad/notes.md'

type Mounted = { findAll: (q: { type: string }) => Promise<{ key?: string; props: Record<string, unknown>; children: unknown[] }[]> }

/** The code window as unified-diff lines: each run of rows under its sign, read off the run's background. */
async function diffLines(ui: Mounted): Promise<string> {
  const sign: Record<string, string> = { diffAdded: '+', diffRemoved: '-' }
  const runs = (await ui.findAll({ type: 'Box' })).filter(b => /^run:/.test(b.key ?? ''))
  return runs
    .flatMap(run => {
      const code = run.children.find((c): c is { props: { source: string } } => typeof c === 'object' && c !== null && 'props' in c)
      const mark = sign[String(run.props.backgroundColor)] ?? ' '
      return String(code?.props.source ?? '').split('\n').map(line => `${mark}${line}`)
    })
    .join('\n')
}

const props = (bodyRows = 45) => ({
  title: 'tailgate',
  isFocused: false,
  bodyColumns: 60,
  placement: 'dock' as const,
  scroll: { offset: 0, bodyRows },
  view: {},
})

test('follows a read, an edit and a scratchpad write into the pane', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-10-20T10:00:00Z') })
  const files = new Map<string, string>([
    [FILE, Array.from({ length: 30 }, (_, i) => `const line${i + 1} = ${i + 1}`).join('\n') + '\n'],
  ])

  on('fs.read', (_, e) => {
    const text = files.get((e as { path: string }).path)
    if (text === undefined) throw new Error('ENOENT')
    return { value: text } as never
  })
  on('session.cwd', () => ({ value: '/work/app' }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  on('tool.call', (_, e) => {
    if (e.tool === 'Edit') {
      const text = files.get(e.file_path) ?? ''
      files.set(e.file_path, text.replace(e.old_string, e.new_string))
    }
    if (e.tool === 'Write') files.set(e.file_path, e.content)
    return { result: {} as never, text: 'ok' }
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'tailgate', surface, component: 'Pane', requestId: 'tailgate', props: props() })
    expect(await ui.find({ type: 'Text', text: /Nothing yet/ })).toBeDefined()
    // The whole layout draws before anything happens, blank.
    expect(await ui.find({ type: 'Text', text: /○ IDLE/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Files$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /waiting for the first tool call/ })).toBeDefined()
    await ui.unmount()
  }

  await $.tool.call({ tool: 'Read', file_path: FILE, offset: 10, limit: 5 })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'tailgate', surface, component: 'Pane', requestId: 'tailgate', props: props() })
    await ui.drawn()
    expect(await ui.find({ type: 'Text', text: /^Read$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /main\.ts:10-14/ })).toBeDefined()
    const code = await ui.find({ type: 'Code' })
    // The whole file, the read's first line a third of the way down the window, numbered by the pane's own gutter.
    expect(code?.props.startLine).toBeUndefined()
    expect(String(code?.props.source).split('\n')[0]).toBe('const line3 = 3')
    expect(await ui.find({ type: 'Text', text: ' 4 ' })).toBeDefined()
    // The lines read are marked, every number padded to the file's widest.
    expect(await ui.find({ type: 'Text', text: '│10 ' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '│14 ' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: ' 15 ' })).toBeDefined()
    await ui.unmount()
  }

  await $.tool.call({ tool: 'Edit', file_path: FILE, old_string: 'const line20 = 20', new_string: 'const line20 = 2000\nconst extra = 1' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'tailgate', surface, component: 'Pane', requestId: 'tailgate', props: props() })
    await ui.drawn()
    expect(await ui.find({ type: 'Text', text: /^Edit$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /main\.ts:20/ })).toBeDefined()
    const diff = await diffLines(ui)
    // The code column carries the lines alone: the +/- marks are the gutter's.
    expect(diff).toContain(' const line20 = 20\n const line20 = 2000\n const extra = 1')
    // Both sides' numbers in a gutter as wide as the largest: old 20 removed, new 21 added.
    expect(await ui.find({ type: 'Text', text: '20    - ' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '   21 + ' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '+2' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '−1' })).toBeDefined()
    await ui.unmount()
  }

  await $.tool.call({ tool: 'Write', file_path: SCRATCH, content: '# plan\n- one\n' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'tailgate', surface, component: 'Pane', requestId: 'tailgate', props: props() })
    await ui.drawn()
    expect(await ui.find({ type: 'Text', text: /^Write$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /scratch/ })).toBeDefined()
    expect(await ui.findAll({ type: 'Button', text: /main\.ts/ })).not.toHaveLength(0)

    // Pinning an older trail row holds the view there.
    const rows = await ui.findAll({ type: 'Button' })
    const readRow = rows.find(r => /^trail:/.test(r.key ?? '') && /10-14/.test(r.text))
    expect(readRow).toBeDefined()
    await ui.press({ key: readRow?.key ?? '' })
    expect(await ui.find({ type: 'Text', text: /PINNED/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^Read$/ })).toBeDefined()
    // The code window scrolls inside the fixed layout over the whole file.
    expect(await ui.find({ type: 'Text', text: 'lines 3–25 of 31' })).toBeDefined()
    await ui.press({ key: 'down' })
    expect(await ui.find({ type: 'Text', text: 'lines 6–28 of 31' })).toBeDefined()
    await ui.press({ key: 'up' })
    await ui.press({ key: 'up' })
    expect(await ui.find({ type: 'Text', text: 'lines 1–23 of 31' })).toBeDefined()
    await ui.press({ key: 'end' })
    expect(await ui.find({ type: 'Text', text: 'lines 9–31 of 31' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /PINNED/ })).toBeDefined()
    // The snap-back button sits beside the chip.
    expect(await ui.find({ type: 'Button', key: 'live' })).toBeDefined()
    expect(await ui.find({ type: 'Box', key: 'code' })).toMatchObject({ props: { height: 23 } })
    await ui.press({ key: 'live' })
    expect(await ui.find({ type: 'Text', text: /LIVE/ })).toBeDefined()
    await ui.unmount()
  }
})

test('follows a cd, trusts the tool over its snapshot, and starts over on /clear', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-10-20T10:00:00Z') })
  const DEEP = '/work/app/src/deep/util.ts'
  const files = new Map<string, string>([
    [FILE, 'a\nb\nc\n'],
    [DEEP, Array.from({ length: 10 }, (_, i) => `export const u${i + 1} = ${i + 1}`).join('\n') + '\n'],
  ])

  on('fs.read', (_, e) => {
    const text = files.get((e as { path: string }).path)
    if (text === undefined) throw new Error('ENOENT')
    return { value: text } as never
  })
  on('session.cwd', () => ({ value: '/work/app' }) as never)
  on('session.root', () => ({ value: '/work/app' }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  on('turn.complete', () => ({ text: 'done' }) as never)
  on('session.end', () => ({ sessionId: 's1' }) as never)
  on('tool.call', (_, e) => {
    if (e.tool === 'Edit' && e.new_string === 'HELD') return { result: { staged: true } as never, text: 'held' }
    if (e.tool === 'Edit') {
      // Someone else changed the file while the permission prompt was up: the tool saw `B`.
      const seen = files.get(e.file_path)!.replace('b', 'B')
      files.set(e.file_path, seen.replace(e.old_string, e.new_string))
      return { result: { originalFile: seen } as never, text: 'ok' }
    }
    if (e.tool === 'Bash' && e.command === 'sleep 99') throw new Error('interrupted')
    return { result: {} as never, text: 'ok' }
  })

  const mount = (surface: 'terminal' | 'desktop') =>
    $.ui.mount({ plugin: 'tailgate', surface, component: 'Pane', requestId: 'tailgate', props: props() })

  await $.tool.call({ tool: 'Bash', command: 'cd src/deep && sed -n 4,6p util.ts' })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await mount(surface)
    await ui.drawn()
    expect(await ui.find({ type: 'Text', text: /deep\/util\.ts:4-6/ })).toBeDefined()
    expect(String((await ui.find({ type: 'Code' }))?.props.source)).toContain('export const u4 = 4')
    await ui.unmount()
  }

  await $.tool.call({ tool: 'Edit', file_path: FILE, old_string: 'c', new_string: 'C' })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await mount(surface)
    await ui.drawn()
    const source = await diffLines(ui)
    expect(source).toContain(' c\n C')
    // The diff is against what the tool saw, so the other change is no part of it.
    expect(source).not.toContain(' b')
    await ui.unmount()
  }

  await $.tool.call({ tool: 'Edit', file_path: FILE, old_string: 'a', new_string: 'HELD' })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await mount(surface)
    await ui.drawn()
    expect(await ui.find({ type: 'Text', text: /held for review/ })).toBeDefined()
    await ui.unmount()
  }

  await $.tool.call({ tool: 'Bash', command: 'sleep 99' }).catch(() => {})
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await mount(surface)
    await ui.drawn()
    expect(await ui.find({ type: 'Text', text: /✗/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^ …$/ })).toBeUndefined()
    await ui.unmount()
  }

  await $.turn.complete({ reason: 'answer', answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', category: null, explanation: null } as never)

  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } } as never)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await mount(surface)
    expect(await ui.find({ type: 'Text', text: /Nothing yet/ })).toBeDefined()
    await ui.unmount()
  }
})

test('shows what a script changed as edits, one per file', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-10-20T10:00:00Z') })
  const NOTES = '/work/app/notes.md'
  const files = new Map<string, string>([
    [FILE, Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n') + '\n'],
    [NOTES, 'one\n'],
  ])
  on('fs.read', (_, e) => {
    const text = files.get((e as { path: string }).path)
    if (text === undefined) throw new Error('ENOENT')
    return { value: text } as never
  })
  on('session.cwd', () => ({ value: '/work/app' }) as never)
  on('session.root', () => ({ value: '/work/app' }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash' && e.command.includes('python3')) {
      files.set(FILE, files.get(FILE)!.replace('line 7', 'line seven'))
      files.set(NOTES, 'one\ntwo\n')
    }
    return { result: {} as never, text: 'ok' }
  })

  await $.tool.call({
    tool: 'Bash',
    command: "cd src && python3 - <<'EOF'\np = 'main.ts'\ns = open(p).read().replace('line 7', 'line seven')\nopen('../notes.md', 'a').write('two')\nEOF",
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'tailgate', surface, component: 'Pane', requestId: 'tailgate', props: props() })
    await ui.drawn()
    expect(await ui.find({ type: 'Text', text: /^Edit$/ })).toBeDefined()
    const source = await diffLines(ui)
    expect(source).toContain(' line 7\n line seven')
    // Both files the script changed are in Files.
    expect(await ui.find({ type: 'Text', text: 'src/main.ts' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'notes.md' })).toBeDefined()
    await ui.unmount()
  }
})

test('keeps a narrow pane inside its cells: whole kind, short path, wrapped code', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-10-20T10:00:00Z') })
  const DEEP = '/work/app/packages/server/src/handlers/very/deep/requestHandler.ts'
  const long = `export const message = "${'x'.repeat(70)}"`
  const files = new Map<string, string>([[DEEP, ['const a = 1', long, 'const b = 2'].join('\n') + '\n']])
  on('fs.read', (_, e) => {
    const text = files.get((e as { path: string }).path)
    if (text === undefined) throw new Error('ENOENT')
    return { value: text } as never
  })
  on('session.cwd', () => ({ value: '/work/app' }) as never)
  on('session.root', () => ({ value: '/work/app' }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  on('tool.call', () => ({ result: {} as never, text: 'ok' }))

  await $.tool.call({ tool: 'Read', file_path: DEEP })

  const ui = await $.ui.mount({ plugin: 'tailgate', surface: 'terminal', component: 'Pane', requestId: 'tailgate', props: { ...props(), bodyColumns: 40 } })
  await ui.drawn()
  // The kind keeps its cells; the path gives way from the middle, its file name kept.
  expect(await ui.find({ type: 'Text', text: 'Read' })).toBeDefined()
  const path = await ui.find({ type: 'Text', text: /requestHandler\.ts/ })
  expect(path?.text).toBe(" …/requestHandler.ts:1-3")
  // 40 columns: 35 inside a block, the kind and age (`Read`, ` 0s`) and a space leave 27.
  expect(path!.text.length - 1).toBeLessThanOrEqual(27)

  // 35 inside, a scrollbar's column and a 3-cell gutter leave 31 for the code: the long line wraps there.
  // Each row of a wrapped line is the whole line, highlighted, shifted left to its piece.
  const pieces = (await ui.findAll({ type: 'Box' })).filter(b => typeof b.props.marginLeft === 'number')
  const offsets = pieces.map(b => Math.abs(b.props.marginLeft as number))
  expect(offsets).toEqual([0, 31, 62, 93])
  for (const b of pieces) expect(b.props.width).toBe(long.length)
  expect(offsets.map(o => long.slice(o, o + 31)).join('')).toBe(long)
  // The unwrapped lines are drawn as they are.
  const codes = (await ui.findAll({ type: 'Code' })).map(c => c.props.source)
  expect(codes).toEqual(['const a = 1', long, long, long, long, 'const b = 2'])
  // A wrapped line's further rows carry a dot in place of a number.
  expect(await ui.find({ type: 'Text', text: '│2 ' })).toBeDefined()
  expect((await ui.findAll({ type: 'Text', text: '│· ' })).length).toBe(pieces.length - 1)

  // Files and Trail rows light whole under the pointer: the drawn tree carries each row Box's hover.
  type Node = { props?: { key?: unknown }; hover?: unknown; children?: unknown[] }
  const lit: unknown[] = []
  const walk = (node: unknown) => {
    if (typeof node !== 'object' || node === null) return
    const n = node as Node
    if (/^[ft]:/.test(String(n.props?.key ?? ''))) lit.push(n.hover)
    n.children?.forEach(walk)
  }
  walk(await ui.drawn())
  expect(lit).toEqual([{ backgroundColor: '#303030' }, { backgroundColor: '#303030' }])
  await ui.unmount()
})

test('shows what a command printed in the code window', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-10-20T10:00:00Z') })
  on('fs.read', () => {
    throw new Error('ENOENT')
  })
  on('session.cwd', () => ({ value: '/work/app' }) as never)
  on('session.root', () => ({ value: '/work/app' }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  on('tool.call', () => ({ result: { stdout: 'On branch main\nnothing to commit\n', stderr: 'warning: x\n', interrupted: false } as never, text: 'ok' }))

  await $.tool.call({ tool: 'Bash', command: 'git status' })

  const ui = await $.ui.mount({ plugin: 'tailgate', surface: 'terminal', component: 'Pane', requestId: 'tailgate', props: props() })
  await ui.drawn()
  expect(await ui.find({ type: 'Text', text: /On branch main/ })).toBeDefined()
  // The command is highlighted as shell; the output stays plain text.
  expect((await ui.find({ type: 'Code', text: 'git status' }))?.props.path).toBe('command.sh')
  expect(await ui.find({ type: 'Code', text: /On branch/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /output lines 1–3 of 3/ })).toBeDefined()
  await ui.unmount()
})

test("draws a command's own colours, and highlights colourless diff output", async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-10-20T10:00:00Z') })
  on('fs.read', () => {
    throw new Error('ENOENT')
  })
  on('session.cwd', () => ({ value: '/work/app' }) as never)
  on('session.root', () => ({ value: '/work/app' }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  let out = '\x1b[31mFAIL\x1b[0m one test\n'
  on('tool.call', () => ({ result: { stdout: out, stderr: '', interrupted: false } as never, text: 'ok' }))

  await $.tool.call({ tool: 'Bash', command: 'bun test' })
  let ui = await $.ui.mount({ plugin: 'tailgate', surface: 'terminal', component: 'Pane', requestId: 'tailgate', props: props() })
  await ui.drawn()
  expect((await ui.find({ type: 'Text', text: /^FAIL$/ }))?.props.color).toBe('#cd0000')
  expect(await ui.find({ type: 'Text', text: /\[31m/ })).toBeUndefined()
  await ui.unmount()

  out = '-old\n+new\n'
  await $.tool.call({ tool: 'Bash', command: 'git diff' })
  ui = await $.ui.mount({ plugin: 'tailgate', surface: 'terminal', component: 'Pane', requestId: 'tailgate', props: props() })
  await ui.drawn()
  expect((await ui.find({ type: 'Code', text: /^\+new$/ }))?.props.language).toBe('diff')
  await ui.unmount()
})

test("follows a subagent's move too, and names the agent it shows", async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-10-20T10:00:00Z') })
  on('fs.read', () => ({ value: 'one\ntwo\n' }) as never)
  on('session.cwd', () => ({ value: '/work/app' }) as never)
  on('agent.list', () => ({ value: [{ id: 'a1', type: 'Explore', description: 'find the parser', status: 'running', model: 'claude-haiku-5-5', cost: { usd: 0.042 } }] }) as never)
  const read = (id: string, agentId: string | null, path: string, at: number) => ({
    id, agentId, tool: 'Read', kind: 'read', isScratch: false, path, line: 1, endLine: 1,
    label: path, added: null, removed: null, phase: 'done', at, view: null,
  })
  // The subagent's read is the newest: the pane shows it, though the main agent's transcript is in view.
  on('state.get', (_, e, next) =>
    (e as { key: string }).key === 'activities'
      ? ({ value: { value: [read('t2', 'a1', '/work/app/src/parse.ts', 2), read('t1', null, FILE, 1)], version: 1 } }) as never
      : next(e),
  )
  const ui = await $.ui.mount({ plugin: 'tailgate', surface: 'terminal', component: 'Pane', requestId: 'tailgate', props: props() })
  expect(await ui.find({ type: 'Text', text: /Explore: find the parser · haiku-5-5 · \$0\.04/ })).toBeDefined()
  // Pinned to the main agent's read: the header says so, and the subagent's row is marked.
  await ui.press({ key: 'trail:t1' })
  expect(await ui.find({ type: 'Text', text: /main agent/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '↳' })).toBeDefined()
  await ui.unmount()
})

test("shows a subagent's report in the trail, and hands the report on unchanged", async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-10-20T10:00:00Z') })
  on('session.cwd', () => ({ value: '/work/app' }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  // The agent has finished: the list no longer names it, so the row's own type does.
  on('agent.list', () => ({ value: [] }) as never)
  on('agent.report', (_, e) => ({ text: e.text }))

  const text = 'Found the parser.\n\nIt lives in src/parse.ts:12.'
  const result = await $.agent.report({ agentId: 'a1', subagentType: 'Explore', provider: { kind: 'core' }, status: 'completed', text } as never)
  expect(result).toEqual({ text })
  await $.agent.report({ agentId: 'a2', subagentType: 'Plan', provider: { kind: 'core' }, status: 'stopped', text: '' } as never)

  const ui = await $.ui.mount({ plugin: 'tailgate', surface: 'terminal', component: 'Pane', requestId: 'tailgate', props: props() })
  await ui.drawn()
  expect(await ui.find({ type: 'Button', key: 'trail:report:a1' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Plan: stopped/ })).toBeDefined()
  await ui.press({ key: 'trail:report:a1' })
  expect(await ui.find({ type: 'Text', text: /Explore report/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Found the parser.' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'It lives in src/parse.ts:12.' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'report lines 1–3 of 3' })).toBeDefined()
  // No shell prompt around a report.
  expect(await ui.find({ type: 'Text', text: /^\$/ })).toBeUndefined()
  await ui.unmount()
})

test('shows the whole file against the last commit on g, or says why it cannot', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-10-20T10:00:00Z') })
  const OTHER = '/elsewhere/notes.ts'
  on('fs.read', () => ({ value: 'a\nb\nc\n' }) as never)
  on('fs.stat', () => ({ value: { size: 6, mtimeMs: 1 } }) as never)
  on('session.cwd', () => ({ value: '/work/app' }) as never)
  on('session.root', () => ({ value: '/work/app' }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  on('tool.call', () => ({ result: {} as never, text: 'ok' }))
  const asked: unknown[] = []
  on('vcs.detect', (_, e) => (e.path.startsWith('/work/app') ? { vcs: 'git', root: '/work/app', mainRoot: null, revision: 'abc', branch: 'main', defaultBranch: 'main', remote: null } : null))
  on('vcs.diff', (_, e) => {
    asked.push(e)
    return { base: 'abc', files: [{ path: 'src/main.ts', renamedFrom: null, added: 1, removed: 1, isBinary: false, isUntracked: false, patch: '@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n@@ -40,2 +40,2 @@\n x\n-y\n+Y' }] }
  })

  await $.tool.call({ tool: 'Read', file_path: FILE })
  const ui = await $.ui.mount({ plugin: 'tailgate', surface: 'terminal', component: 'Pane', requestId: 'tailgate', props: props() })
  await ui.drawn()
  expect(asked).toHaveLength(0)
  await ui.press({ key: 'git' })
  expect(asked).toEqual([{ path: '/work/app', vcs: 'git', base: 'head', paths: ['src/main.ts'] }])
  expect(await ui.find({ type: 'Text', text: /^git diff vs HEAD, lines/ })).toBeDefined()
  // Both hunks, a gap between them, the signs in the gutter.
  expect(await diffLines(ui)).toBe(' a\n b\n B\n c\n \n x\n y\n Y')
  expect((await ui.findAll({ type: 'Text', text: /- $/ })).length).toBe(2)
  expect((await ui.findAll({ type: 'Text', text: /\+ $/ })).length).toBe(2)
  expect(await ui.find({ type: 'Button', key: 'git', text: 'file' })).toBeDefined()

  // A file outside any working copy says so in place of the code.
  await $.tool.call({ tool: 'Read', file_path: OTHER })
  expect(await ui.find({ type: 'Text', text: 'git: not in a Git working copy' })).toBeDefined()

  // g again: back to the file itself.
  await ui.press({ key: 'git' })
  expect(await ui.find({ type: 'Text', text: /^lines 1–3 of 3/ })).toBeDefined()
  await ui.unmount()
})

test("adds what the agent is doing to the footer's labels and passes them on", async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-10-20T10:00:00Z') })
  on('fs.read', () => ({ value: 'a\nb\nc\n' }) as never)
  on('session.cwd', () => ({ value: '/work/app' }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  on('tool.call', () => ({ result: {} as never, text: 'ok' }))
  let modes: readonly string[] = []
  on('ui.render', { component: 'SessionMode' }, (_, e, next) => {
    modes = e.props.modes
    return next(e)
  })
  const footer = async () => {
    const ui = await $.ui.mount({ plugin: 'tailgate', surface: 'terminal', component: 'SessionMode', props: { modes: ['3 tasks'] } })
    await ui.drawn()
    await ui.unmount()
    return modes
  }
  expect(await footer()).toEqual(['3 tasks'])
  await $.tool.call({ tool: 'Read', file_path: FILE })
  expect(await footer()).toEqual(['3 tasks', 'read src/main.ts:1-3'])
})

test('diffs a file against the session baseline, jumps between changes, and replays the last turn', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-10-20T10:00:00Z') })
  const SESSION = '/work/app/src/session.ts'
  const body = (n: number) => Array.from({ length: 60 }, (_, i) => `line ${i + 1}`)
  const files = new Map<string, string>([[SESSION, body(0).join('\n') + '\n']])
  on('fs.read', (_, e) => {
    const text = files.get((e as { path: string }).path)
    if (text === undefined) throw new Error('ENOENT')
    return { value: text } as never
  })
  on('session.cwd', () => ({ value: '/work/app' }) as never)
  on('session.root', () => ({ value: '/work/app' }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  on('ui.toast', () => ({ value: undefined }) as never)
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  on('tool.call', (_, e) => {
    if (e.tool === 'Edit') files.set(e.file_path, files.get(e.file_path)!.replace(e.old_string, e.new_string))
    return { result: {} as never, text: 'ok' }
  })
  const mount = () => $.ui.mount({ plugin: 'tailgate', surface: 'terminal', component: 'Pane', requestId: 'tailgate', props: props() })
  const edit = (from: string, to: string) => $.tool.call({ tool: 'Edit', file_path: SESSION, old_string: from, new_string: to })

  await $.prompt.submit({ text: 'first', origin: { kind: 'composer' }, wait: false } as never)
  await edit('line 5\n', 'five\n')
  await $.prompt.submit({ text: 'second', origin: { kind: 'composer' }, wait: false } as never)
  await edit('line 30\n', 'thirty\n')
  await edit('line 50\n', 'fifty\n')

  const ui = await mount()
  await ui.drawn()
  // The latest edit alone shows its own change only.
  expect(await diffLines(ui)).not.toContain('line 5\n')
  // s: both turns' changes together, against the file as first changed.
  await ui.press({ key: 'session' })
  expect(await ui.find({ type: 'Text', text: /^diff vs session start, lines/ })).toBeDefined()
  const all = await diffLines(ui)
  expect(all).toContain(' line 5\n five\n')
  expect(all).toContain(' fifty')

  // b / n: the previous and next change.
  await ui.press({ key: 'prev' })
  await ui.press({ key: 'next' })
  await ui.press({ key: 'next' })
  expect(await diffLines(ui)).toContain(' fifty')

  // x: the file's baseline starts over from now.
  await ui.press({ key: 'reset' })
  expect(await ui.find({ type: 'Text', text: 'session: not changed by Claude yet' })).toBeDefined()
  await edit('line 7\n', 'seven\n')
  expect(await diffLines(ui)).toContain(' seven')
  expect(await diffLines(ui)).not.toContain(' fifty')
  await ui.press({ key: 'session' })

  // r: the edits of the last turn, oldest first; n steps on, past the last is live again.
  await ui.press({ key: 'replay' })
  expect(await ui.find({ type: 'Text', text: /REPLAY/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^edit 1\/3 · / })).toBeDefined()
  expect(await diffLines(ui)).toContain(' thirty')
  await ui.press({ key: 'next' })
  expect(await ui.find({ type: 'Text', text: /^edit 2\/3 · / })).toBeDefined()
  expect(await diffLines(ui)).toContain(' fifty')
  await ui.press({ key: 'next' })
  await ui.press({ key: 'next' })
  expect(await ui.find({ type: 'Text', text: /LIVE/ })).toBeDefined()
  await ui.press({ key: 'resetAll' })
  await ui.unmount()
})
