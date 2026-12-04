import { expect, test } from 'claude-code/testing'

const FILE = '/work/app/src/main ts.ts'

test('opens what the agent reads, edits and writes in Neovim at its line', { options: { nvimServer: '/tmp/nvim.sock' } }, async ($, on) => {
  const sent: string[][] = []
  on('process.run', (_, e) => {
    sent.push([...e.argv])
    return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
  })
  on('session.cwd', () => ({ value: '/work/app' }) as never)
  on('fs.read', () => ({ value: 'a\nb\nneedle\nd\n' }) as never)
  on('tool.call', () => ({ result: {} }) as never)

  await $.tool.call({ tool: 'Read', file_path: 'src/main ts.ts', offset: 40, limit: 10 })
  await $.tool.call({ tool: 'Edit', file_path: FILE, old_string: 'needle', new_string: 'pin' })
  await $.tool.call({ tool: 'Write', file_path: FILE, content: 'x\n' })
  await $.tool.call({ tool: 'Bash', command: 'ls' })

  const keys = (line: number) => `<C-\\><C-N>:e +${line} /work/app/src/main\\ ts.ts<CR>zz`
  expect(sent).toEqual([40, 3, 1].map(line => ['nvim', '--server', '/tmp/nvim.sock', '--remote-send', keys(line)]))
})

test('does nothing with no server set', async ($, on) => {
  let runs = 0
  on('process.run', () => {
    runs++
    return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
  })
  on('tool.call', () => ({ result: {} }) as never)
  await $.tool.call({ tool: 'Write', file_path: FILE, content: 'x\n' })
  expect(runs).toBe(0)
})
