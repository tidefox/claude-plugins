import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import { clock, firstLine, rows, rowsOf } from './entries'

export const PANE = 'prompt-index'

// The engine reads a file's state by scanning it, so each file that reads or writes it declares it itself.
const entries = atom({ plugin: 'prompt-index', key: 'entries' } as const, [])
const open = atom({ plugin: 'prompt-index', key: 'open' } as const, null)

const KIND = {
  prompt: { glyph: '›', color: 'claude' },
  answer: { glyph: '?', color: 'suggestion' },
  allowed: { glyph: '✓', color: 'success' },
  denied: { glyph: '✗', color: 'error' },
} as const

type PaneRender = Extract<RenderInput, { component: 'Pane' }>

export async function renderPane($: EngineInterface, e: PaneRender) {
  const { Box, Text, Button } = $.ui.resolve(e)
  const list = await read($, entries)
  const openId = await read($, open)
  const found = rowsOf(list, rows)
  // Time, glyph and the padding between them take 8 columns.
  const room = Math.max(10, e.props.bodyColumns - 10)

  if (list.length === 0) {
    return (
      <Box flexDirection="column" paddingX={1}>
        <Text bold color="claude">prompt-index</Text>
        <Text dimColor wrap="wrap">Your prompts, your answers to questions and your permission decisions are listed here as you make them.</Text>
      </Box>
    )
  }

  const putBack = async (text: string) => {
    const r = await $.prompt.fill({ text })
    $.ui.toast(r.isFilled ? 'Put in the prompt (Esc to type)' : 'The prompt is not free to take it')
  }
  const jump = async (id: number) => {
    const row = found.get(id)
    const r = row ? await $.ui.scroll({ to: { requestId: row } }).catch(() => ({ deny: 'failed' })) : { deny: 'no row' }
    if (r.deny) $.ui.toast('That prompt is not in the transcript now')
  }

  return (
    <Box flexDirection="column" paddingX={1}>
      <Text wrap="truncate-end">
        <Text bold color="claude">prompt-index</Text>
        <Text dimColor>  {list.length} · Tab/arrows pick, Enter expands</Text>
      </Text>
      {list.map(x => {
        const k = KIND[x.kind]
        const isOpen = x.id === openId
        return (
          <Box key={`r:${x.id}`} flexDirection="column">
            <Button key={`e:${x.id}`} onPress={() => update($, open, o => (o === x.id ? null : x.id))}>
              <Text dimColor>{clock(x.at)} </Text>
              <Text bold color={k.color}>{k.glyph} </Text>
              <Text bold={isOpen}>{firstLine(x.text, room)}</Text>
            </Button>
            {isOpen && (
              <Box flexDirection="column" paddingLeft={2} marginBottom={1}>
                <Text wrap="wrap">{x.text}</Text>
                {x.kind === 'prompt' && (
                  <Box flexDirection="row">
                    <Button key="put" hotkey="p" label="put back (p)" onPress={() => putBack(x.text)} />
                    {found.has(x.id) && <Button key="jump" hotkey="j" label="jump (j)" onPress={() => jump(x.id)} />}
                  </Box>
                )}
              </Box>
            )}
          </Box>
        )
      })}
    </Box>
  )
}
