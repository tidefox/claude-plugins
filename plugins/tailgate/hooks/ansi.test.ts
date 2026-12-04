import { expect, test } from 'claude-code/testing'

import { charAt, parseAnsi } from './ansi'
import { outputLanguage } from './capture'
import { cellWidth } from './layout'

test('reads colours, bold, 256 and truecolor, and leaves no escape debris', () => {
  expect(parseAnsi('plain\tx')).toEqual({ text: 'plain   x', spans: null })
  const { text, spans } = parseAnsi('\x1b[1;31mERR\x1b[0m ok \x1b[38;5;208mo\x1b[38;2;1;2;3mt\x1b[39m.\x1b]8;;http://x\x07L\x1b]8;;\x07\x1b[K')
  expect(text).toBe('ERR ok ot.L')
  expect(spans).toEqual([
    { from: 0, to: 3, bold: true, color: '#cd0000' },
    { from: 7, to: 8, color: '#ff8700' },
    { from: 8, to: 9, color: '#010203' },
  ])
  expect(parseAnsi('\x1b[2mx\x1b[22my')).toEqual({ text: 'xy', spans: [{ from: 0, to: 1, dim: true }] })
})

test('a tab after colour expands from the line start, and a wrapped piece finds its char', () => {
  expect(parseAnsi('\x1b[32mab\x1b[0m\tc').text).toBe('ab  c')
  expect(charAt('漢字ab', 4, cellWidth)).toBe(2)
  expect(charAt('abcdef', 3, cellWidth)).toBe(3)
})

test('guesses a grammar for colourless output from the command', () => {
  expect(outputLanguage('git diff --stat')).toBe('diff')
  expect(outputLanguage('git log -3 -p')).toBe('diff')
  expect(outputLanguage('diff -u a b')).toBe('diff')
  expect(outputLanguage('gh pr view 3 --json title')).toBe('json')
  expect(outputLanguage('git status')).toBeUndefined()
  expect(outputLanguage('git diffstat')).toBeUndefined()
})
