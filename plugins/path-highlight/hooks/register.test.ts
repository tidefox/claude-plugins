import { expect, test } from 'claude-code/testing'

type Box = { text: string; decorations?: unknown[] }

test('underlines a touched path as the person types it, in the color of its newest touch', async ($, on) => {
  on('session.cwd', () => ({ value: '/work/app' }) as never)
  on('session.root', () => ({ value: '/work/app' }) as never)
  on('tool.call', () => ({ result: {} as never, text: 'ok' }))
  // The editor's own answer: the splice applied.
  on('prompt.edit', (_, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }) as never)
  // The engine alone raises prompt.edit, so a test's typed `$` leaves it out; the kit raises it all the same.
  const edit = ($.prompt as unknown as { edit: (e: unknown) => Promise<Box> }).edit
  const type = (text: string, inputText: string) =>
    edit({ origin: { kind: 'composer' }, text, cursor: text.length, start: text.length, end: text.length, inputText })

  // Nothing touched yet: nothing painted.
  expect((await type('look at ', 'src/main.ts')).decorations).toBeUndefined()

  await $.tool.call({ tool: 'Read', file_path: 'src/main.ts' })
  const box = await type('look at ', 'src/main.ts')
  expect(box.text).toBe('look at src/main.ts')
  expect(box.decorations).toEqual([{ start: 8, end: 19, underline: true, color: 'suggestion' }])

  await $.tool.call({ tool: 'Edit', file_path: '/work/app/src/main.ts', old_string: 'a', new_string: 'b' })
  expect((await type('look at ', 'main.ts')).decorations).toEqual([{ start: 8, end: 15, underline: true, color: 'warning' }])

  await $.tool.call({ tool: 'Write', file_path: '/work/app/notes.md', content: 'x' })
  expect((await type('see ', 'notes.md')).decorations).toEqual([{ start: 4, end: 12, underline: true, color: 'success' }])
})
