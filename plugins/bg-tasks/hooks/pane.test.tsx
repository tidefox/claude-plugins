import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const NOW = Date.parse('2026-10-20T10:00:00Z')

const props = (bodyRows = 20) => ({
  title: 'bg-tasks',
  isFocused: false,
  bodyColumns: 80,
  placement: 'dock' as const,
  scroll: { offset: 0, bodyRows },
  view: {},
})

/** The engine's answers the plugin leans on: tools that start background work, and a session. */
function engine(on: Parameters<TestBody>[1]) {
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('tool.call', (_, e) => {
    const result: Record<string, unknown> =
      e.tool === 'CronCreate'
        ? { id: 'c1', humanSchedule: 'every 5 minutes', recurring: true, nextFireAt: NOW + 4 * 60_000 }
        : e.tool === 'ScheduleWakeup'
          ? { scheduledFor: NOW + 20 * 60_000, clampedDelaySeconds: 1200, wasClamped: false }
          : e.tool === 'Bash'
            ? { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1' }
            : e.tool === 'Monitor'
              ? { taskId: 'm1', timeoutMs: 120_000 }
              : e.tool === 'TaskStop'
                ? { message: 'stopped', task_id: 'b2', task_type: 'shell' }
                : { id: 'c1' }
    return { result: result as never, text: 'ok' }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  on('session.state', (_, e) => ({ status: e.status }))
}

test('draws the pane blank and idle, with a legend, before anything runs', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  await $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'bg-tasks', surface, component: 'Pane', requestId: 'bg-tasks', props: props() })
    expect(await ui.find({ type: 'Text', text: /○ IDLE/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Nothing running in the background/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^watch/ })).toBeDefined()
    await ui.unmount()
  }
})

test('lists crons, a loop wakeup, background shells and monitors until each ends', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on)
  await $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true })

  await $.tool.call({ tool: 'CronCreate', cron: '*/5 * * * *', prompt: 'check the deploy' })
  await $.tool.call({ tool: 'ScheduleWakeup', delaySeconds: 1200, reason: 'watching CI run', prompt: '/loop babysit' })
  await $.tool.call({ tool: 'Bash', command: 'npm run dev', description: 'Start the dev server', run_in_background: true })
  await $.tool.call({ tool: 'Monitor', description: 'errors in the dev log', timeout_ms: 120_000, command: 'tail -f dev.log' })

  const texts = async () => {
    const ui = await $.ui.mount({ plugin: 'bg-tasks', surface: 'terminal', component: 'Pane', requestId: 'bg-tasks', props: props() })
    const all = (await ui.findAll({ type: 'Text' })).map(t => (t as unknown as { text: string }).text).join('\n')
    await ui.unmount()
    return all
  }
  let shown = await texts()
  expect(shown).toContain('● LIVE')
  expect(shown).toMatch(/watch .*errors in the dev log/)
  expect(shown).toMatch(/shell .*Start the dev server/)
  expect(shown).toMatch(/loop .*watching CI run/)
  expect(shown).toMatch(/cron .*every 5 minutes · check the deploy/)
  expect(shown).toContain('in 20m')

  // The shell's notification ends it; a monitor's event (no final status) does not end the monitor.
  await $.prompt.submit({
    text: '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n<summary>done</summary>\n</task-notification>\n<task-notification>\n<task-id>m1</task-id>\n<event>ERROR boom</event>\n</task-notification>',
    origin: { kind: 'task-notification' },
  } as never).catch(() => {})
  shown = await texts()
  expect(shown).not.toContain('Start the dev server')
  expect(shown).toContain('errors in the dev log')

  // Past its first fire a recurring cron's time column goes blank, never a lasting `due`.
  await clock.advance(300_000)
  shown = await texts()
  expect(shown).not.toMatch(/\bdue\b/)

  // The monitor runs out at its deadline; the cron goes when deleted.
  await clock.advance(121_000)
  await $.tool.call({ tool: 'CronDelete', id: 'c1' })
  shown = await texts()
  expect(shown).not.toContain('errors in the dev log')
  expect(shown).not.toContain('check the deploy')
  expect(shown).toMatch(/loop .*watching CI run/)
})

test('adds the task count to the footer mode labels, and nothing when none run', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  let modes: readonly string[] = []
  on('ui.render', { component: 'SessionMode' }, (_, e, next) => {
    modes = e.props.modes
    return next(e)
  })
  await $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true })
  const footer = async () => {
    const ui = await $.ui.mount({ plugin: 'bg-tasks', surface: 'terminal', component: 'SessionMode', props: { modes: ['focus'] } })
    await ui.drawn()
    await ui.unmount()
    return modes
  }
  expect(await footer()).toEqual(['focus'])
  await $.tool.call({ tool: 'CronCreate', cron: '*/5 * * * *', prompt: 'check the deploy' })
  expect(await footer()).toEqual(['focus', '1 task'])
  await $.tool.call({ tool: 'Bash', command: 'npm run dev', run_in_background: true })
  expect(await footer()).toEqual(['focus', '2 tasks'])
})

test('tells the person once when the session waits on them, and clears it when they answer', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  let focus: string | undefined = 'blurred'
  on('state.get', { plugin: 'engine', key: 'focus' }, () => ({ value: { value: focus, version: 1 } }) as never)
  const sent: string[] = []
  on('ui.notify', (_, e) => {
    sent.push(String((e as unknown as { text: string }).text))
    return { value: { isSent: true, channel: 'terminal_bell' } } as never
  })
  let modes: readonly string[] = []
  on('ui.render', { component: 'SessionMode' }, (_, e, next) => {
    modes = e.props.modes
    return next(e)
  })
  await $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true })
  const view = async () => {
    const ui = await $.ui.mount({ plugin: 'bg-tasks', surface: 'terminal', component: 'SessionMode', props: { modes: [] } })
    await ui.drawn()
    await ui.unmount()
    const pane = await $.ui.mount({ plugin: 'bg-tasks', surface: 'terminal', component: 'Pane', requestId: 'bg-tasks', props: props() })
    const first = (await pane.findAll({ type: 'Text' })).map(t => (t as unknown as { text: string }).text).join('\n')
    await pane.unmount()
    return { modes, first }
  }

  await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' })
  expect(sent).toEqual(['waiting on you: a permission prompt is open'])
  let seen = await view()
  expect(seen.modes).toEqual(['waiting on you'])
  expect(seen.first).toContain('waiting on you: a permission prompt is open')

  await $.session.state({ status: 'busy' })
  expect((await view()).modes).toEqual([])

  // The turn ends with a shell still running: told again; the window in front is told nothing.
  await $.tool.call({ tool: 'Bash', command: 'npm run dev', run_in_background: true })
  await $.session.state({ status: 'idle' })
  expect(sent).toHaveLength(2)
  expect((await view()).modes).toEqual(['waiting on you', '1 task'])
  focus = 'focused'
  await $.session.state({ status: 'busy' })
  await $.session.state({ status: 'waiting', waitingFor: 'dialog open' })
  expect(sent).toHaveLength(2)
})
