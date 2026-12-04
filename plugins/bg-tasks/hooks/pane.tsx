import { atom, read } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { BackgroundTask } from '../types'
import { isAlive } from './tasks'
import { ago, clip, oneLine } from './text'
import { WAITING, waitingOn } from './waiting'

export const PANE = 'bg-tasks'

// The engine reads a file's state by scanning it, so each file that reads or writes it declares it itself.
const tasks = atom({ plugin: 'bg-tasks', key: 'tasks' } as const, [])
const session = atom({ plugin: 'bg-tasks', key: 'session' } as const, { status: 'idle' as const })

/** A row's kind, as tailgate's Trail names an activity's. */
const TASK_KIND: Record<BackgroundTask['kind'] | 'agent', { label: string; color: string }> = {
  cron: { label: 'cron', color: 'suggestion' },
  wakeup: { label: 'loop', color: 'suggestion' },
  shell: { label: 'shell', color: 'bashBorder' },
  monitor: { label: 'watch', color: 'ide' },
  agent: { label: 'agent', color: 'claude' },
}
/** The header's chip slot, as wide as its widest content, so the header never shifts. */
const CHIP = 10

type PaneRender = Extract<RenderInput, { component: 'Pane' }>

let theme: string | null = null

/** The blocks' fill: a shade dimmer than the terminal's, by theme. */
async function fill($: EngineInterface): Promise<string | undefined> {
  theme ??= String((await $.config.list().catch(() => [])).find(row => row.key === 'theme')?.value ?? '')
  return /light/.test(theme) ? '#eeeeee' : /ansi/.test(theme) ? undefined : '#1c1c1c'
}

export async function renderPane($: EngineInterface, e: PaneRender) {
  const { Box, Text } = $.ui.resolve(e)
  const t = await $.clock.now()
  const width = Math.max(24, e.props.bodyColumns)
  // Background work still standing, then the subagents at work: newest first.
  const agents = await $.agent.list().catch(() => [])
  const all = await read($, tasks)
  const why = waitingOn(await read($, session), all, t)
  const taskRows = [
    ...all.filter(x => isAlive(x, t)),
    ...agents
      .filter(g => g.status === 'running')
      .map(g => ({ id: g.id, kind: 'agent' as const, label: `${g.type}: ${g.description}`, dueAt: null, startedAt: g.startTime })),
  ]
  const isIdle = taskRows.length === 0

  // A fixed layout as tall as the body: the header, a gap, then one block; a wait takes a row under the header.
  const rows = Math.max(8, e.props.scroll.bodyRows)
  const blockRows = rows - (why ? 3 : 2)
  const fits = blockRows - 1
  // A block's text runs between the pane's padding, its accent bar and its own padding.
  const inner = width - 5
  const panel = await fill($)
  const chip = isIdle ? { text: '○ IDLE', color: 'inactive' } : { text: '● LIVE', color: 'claude' }

  // A block as OpenCode draws one: an accent bar down its left, a raised fill.
  const block = (key: string, height: number, body: unknown) => (
    <Box key={key} flexDirection="row" marginTop={1} height={height}>
      <Box flexDirection="column" flexShrink={0}>
        {Array.from({ length: height }, () => (
          <Text color="claude">┃</Text>
        ))}
      </Box>
      <Box flexDirection="column" flexGrow={1} flexShrink={1} backgroundColor={panel} paddingX={1} overflow="hidden">
        {body as never}
      </Box>
    </Box>
  )

  return (
    <Box flexDirection="column" paddingX={1} height={rows} overflow="hidden">
      <Box flexDirection="row" height={1}>
        <Box flexGrow={1} flexShrink={1}>
          <Text wrap="truncate-end">
            <Text bold color="claude">bg-tasks</Text>
            <Text dimColor>  {isIdle ? 'nothing in the background' : `${taskRows.length} running`}</Text>
          </Text>
        </Box>
        <Box width={CHIP} flexShrink={0} justifyContent="flex-end">
          <Text bold color={chip.color}>{chip.text}</Text>
        </Box>
      </Box>

      {why ? (
        <Box height={1}>
          <Text wrap="truncate-end" bold color="warning">{`⏸ ${WAITING}: ${why}`}</Text>
        </Box>
      ) : null}

      {isIdle
        ? block(
            'idle',
            blockRows,
            <Box flexDirection="column">
              <Text bold color="claude">◉ Nothing running in the background.</Text>
              <Text dimColor wrap="wrap">Work that outlives the call that started it is listed here until it ends.</Text>
              <Box marginTop={1} flexDirection="column">
                {([
                  ['cron', 'a CronCreate job, its schedule and next fire'],
                  ['wakeup', "the /loop's next wakeup"],
                  ['shell', 'a command run in the background'],
                  ['monitor', 'a Monitor, until its deadline'],
                  ['agent', 'a subagent at work'],
                ] as const).map(([k, what]) => (
                  <Text key={`k:${k}`} wrap="truncate-end">
                    <Text bold color={TASK_KIND[k].color}>{TASK_KIND[k].label.padEnd(6)}</Text>
                    <Text dimColor> {what}</Text>
                  </Text>
                ))}
              </Box>
            </Box>,
          )
        : block(
            'tasks',
            blockRows,
            <Box flexDirection="column">
              <Box flexDirection="row" height={1}>
                <Box flexGrow={1} flexShrink={1}>
                  <Text bold dimColor>Tasks</Text>
                </Box>
                <Box flexShrink={0}>
                  <Text dimColor>{taskRows.length > fits ? `${fits} of ${taskRows.length}` : String(taskRows.length)}</Text>
                </Box>
              </Box>
              {taskRows.slice(0, fits).map(x => {
                // A cron or wakeup counts down to its next fire; the rest count up from their start.
                // A recurring cron's next fire is known only at its creation: past it, its schedule says when.
                const isRecurring = x.kind === 'cron' && 'recurring' in x && x.recurring === true
                const when =
                  x.dueAt !== null && x.dueAt > t ? `in ${ago(x.dueAt - t)}` : isRecurring ? '' : x.kind === 'cron' || x.kind === 'wakeup' ? 'due' : ago(t - x.startedAt)
                const what = 'schedule' in x && x.schedule ? `${x.schedule} · ${x.label}` : x.label
                // A space, the kind padded to six and a space; a space and the time, padded, on the right.
                const room = inner - 8 - 1 - 7
                return (
                  <Box key={`k:${x.kind}:${x.id}`} flexDirection="row" height={1}>
                    <Box flexGrow={1} flexShrink={1}>
                      <Text wrap="truncate-end">
                        {' '}
                        <Text bold color={TASK_KIND[x.kind].color}>{TASK_KIND[x.kind].label.padEnd(6)}</Text>{' '}
                        {clip(oneLine(what), room)}
                      </Text>
                    </Box>
                    <Box flexShrink={0}>
                      <Text dimColor>{` ${when.padStart(6)}`}</Text>
                    </Box>
                  </Box>
                )
              })}
            </Box>,
          )}
    </Box>
  )
}
