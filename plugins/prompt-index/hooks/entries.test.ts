import { expect, test } from 'claude-code/testing'

import { add, answerLines, describeCall, firstLine, MAX_ENTRIES, rowsOf } from './entries'

test('trims a prompt to its first line, folded and cut', async () => {
  expect(firstLine('\n\n  fix   the\ttests\nthen push')).toBe('fix the tests')
  expect(firstLine('abcdefgh', 5)).toBe('abcd…')
  expect(firstLine('abcde', 5)).toBe('abcde')
  expect(firstLine('  \n ')).toBe('')
})

test('numbers entries after the last and drops the oldest past the cap', async () => {
  let list = add([], 'prompt', 1, 'a')
  list = add(list, 'answer', 2, 'b')
  expect(list.map(e => e.id)).toEqual([1, 2])
  for (let i = 0; i < MAX_ENTRIES; i++) list = add(list, 'prompt', 3, 'x')
  expect(list).toHaveLength(MAX_ENTRIES)
  expect(list.at(-1)?.id).toBe(MAX_ENTRIES + 2)
})

test('names what a permission prompt or a question was about', async () => {
  expect(describeCall('Bash', { command: 'rm -rf dist\nls' })).toBe('Bash: rm -rf dist')
  expect(describeCall('Edit', { file_path: '/a/b.ts', old_string: 'x' })).toBe('Edit: /a/b.ts')
  expect(describeCall('Mystery', 5)).toBe('Mystery')
  expect(answerLines({ answers: { 'Which library?': 'dayjs', 'Skipped?': '' } })).toBe('Which library? → dayjs')
  expect(answerLines(undefined)).toBe('')
  expect(answerLines({ answers: 'no' })).toBe('')
})

test('matches prompts to their transcript rows by text, each row once', async () => {
  let list = add([], 'prompt', 1, 'run it')
  list = add(list, 'answer', 2, 'q → a')
  list = add(list, 'prompt', 3, 'run it')
  list = add(list, 'prompt', 4, 'never drawn')
  const rows = [
    { id: 'u1', text: 'run it' },
    { id: 'u2', text: 'run it' },
  ]
  expect([...rowsOf(list, rows)]).toEqual([
    [1, 'u1'],
    [3, 'u2'],
  ])
})
