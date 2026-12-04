import { expect, test } from 'claude-code/testing'

import type { Touch } from '../types'
import { env, pathRuns } from './paths'

test('underlines the paths the agent touched, whole, at word edges', async () => {
  env.root = '/work/app'
  const act = (path: string, kind: Touch['kind']): Touch => ({ path, kind })
  // Newest first: the edit of main.ts wins over its older read.
  const list = [act('/work/app/src/main.ts', 'edit'), act('/work/app/src/main.ts', 'read'), act('/work/app/Makefile', 'read')]
  const text = 'fix src/main.ts:12 then main.ts, not domain.tsx or /work/app/src/main.ts. Makefile too'
  const runs = pathRuns(text, list)
  const at = (s: string, from = 0) => text.indexOf(s, from)
  expect(runs).toEqual([
    { start: at('src/main.ts'), end: at('src/main.ts') + 11, underline: true, color: 'warning' },
    { start: at(' main.ts') + 1, end: at(' main.ts') + 8, underline: true, color: 'warning' },
    { start: at('/work/app/src/main.ts'), end: at('/work/app/src/main.ts') + 21, underline: true, color: 'warning' },
    // At the project's top, its relative path is its bare name.
    { start: at('Makefile'), end: at('Makefile') + 8, underline: true, color: 'suggestion' },
  ])
  // A name with no extension is matched only as a path; nothing touched, nothing painted.
  expect(pathRuns('Makefile', [act('/elsewhere/Makefile', 'read')])).toEqual([])
  expect(pathRuns('anything', [])).toEqual([])
  env.root = ''
})
