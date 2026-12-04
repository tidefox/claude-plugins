import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const props = {
  title: 'prompt-index',
  isFocused: true,
  bodyColumns: 60,
  placement: 'dock' as const,
  scroll: { offset: 0, bodyRows: 20 },
  view: {},
}

/** The engine's answers the plugin leans on. */
function engine(on: Parameters<TestBody>[1], fills: string[] = []) {
  mock.clock(on, { now: Date.parse('2026-10-20T10:00:00Z') })
  on('command.register', () => ({ value: undefined }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  on('prompt.fill', (_, e) => (fills.push(e.text), { isFilled: true }))
  on('tool.run', (_, e) => ({ result: e.tool === 'AskUserQuestion' ? { answers: { 'Which library?': 'dayjs' } } : {} }) as never)
  on('ui.scroll', () => ({}) as never)
}

const mount = ($: Parameters<TestBody>[0]) =>
  $.ui.mount({ plugin: 'prompt-index', surface: 'terminal', component: 'Pane', requestId: 'prompt-index', props })

const texts = async (ui: Awaited<ReturnType<typeof mount>>) =>
  (await ui.findAll({ type: 'Text' })).map(t => (t as unknown as { text: string }).text).join('\n')

test('lists the prompts and answers, newest last, and skips slash commands', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  let ui = await mount($)
  expect(await texts(ui)).toContain('listed here')
  await ui.unmount()

  await $.prompt.submit({ text: 'fix the tests\nand the lint', origin: { kind: 'composer' }, wait: false } as never)
  await $.prompt.submit({ text: '/model', command: { name: 'model' }, origin: { kind: 'composer' }, wait: false } as never)
  await $.prompt.submit({ text: 'a task finished', origin: { kind: 'task-notification' }, wait: false } as never)
  await $.tool.call({ tool: 'AskUserQuestion', questions: [] })
  await $.prompt.submit({ text: 'then push it', origin: { kind: 'composer' }, wait: false } as never)

  ui = await mount($)
  const shown = await texts(ui)
  expect(shown).not.toContain('/model')
  expect(shown).not.toContain('a task finished')
  expect(shown).toContain('3 ·')
  expect(shown.indexOf('fix the tests')).toBeLessThan(shown.indexOf('Which library? → dayjs'))
  expect(shown.indexOf('Which library? → dayjs')).toBeLessThan(shown.indexOf('then push it'))
  await ui.unmount()
})

test('Enter expands a prompt, which can then be put back in the prompt box', async ($, on) => {
  const fills: string[] = []
  engine(on, fills)
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'fix the tests\nand the lint', origin: { kind: 'composer' }, wait: false } as never)

  const ui = await mount($)
  expect(await texts(ui)).not.toContain('and the lint')
  await ui.press({ key: 'e:1' })
  expect(await texts(ui)).toContain('and the lint')
  await ui.press({ key: 'put' })
  expect(fills).toEqual(['fix the tests\nand the lint'])
  await ui.unmount()
})

test('records a permission dialog as allowed when the call ran and denied when it did not', async ($, on) => {
  // A refused call never reaches tool.run.
  let isRefused = false
  engine(on)
  on('tool.check', () => ({ decision: isRefused ? 'deny' : 'allow' }))
  on('classic.PermissionRequest', () => ({}))
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })

  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'npm test' } } as never)
  await $.tool.call({ tool: 'Bash', command: 'npm test', tool_use_id: 't1' })
  isRefused = true
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'rm -rf dist' } } as never)
  await $.tool.call({ tool: 'Bash', command: 'rm -rf dist', tool_use_id: 't2' })
  // No dialog showed for this one: nothing is recorded.
  await $.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 't3' })

  const ui = await mount($)
  const shown = await texts(ui)
  expect(shown).toMatch(/✓ \nBash: npm test/)
  expect(shown).toMatch(/✗ \nBash: rm -rf dist/)
  expect(shown).not.toContain('Bash: ls')
  await ui.unmount()
})
