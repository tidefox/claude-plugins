import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { FRESH, HANDOFF_PROMPT, onMeasure, onSubmit } from './nudge'
import type { Step } from './nudge'

// The engine reads a file's state by scanning it, so this file declares it itself.
const nudge = atom({ plugin: 'handoff-nudge', key: 'nudge' } as const, FRESH)

async function commit($: EngineInterface, step: Step) {
  await update($, nudge, () => step.next)
  if (step.toast) $.ui.toast(step.toast)
}

export const register: Register = (on, options) => {
  const threshold = Math.min(100, Math.max(1, Number(options.thresholdPercent ?? 60)))

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'handoff', description: 'handoff-nudge: have the agent write a handoff note, then /clear' })
    return next(e)
  })

  on('command.run', { command: 'handoff' }, async ($, e) => {
    void $.prompt.submit({ text: HANDOFF_PROMPT }).catch(() => {})
    return { text: 'Asking the agent for a handoff note. Run /clear once it is written.' }
  })

  // After each main-thread turn, with the cache as warm as it will be.
  on('session.measure', async ($, e, next) => {
    const s = await read($, nudge)
    const step = onMeasure(s, e.context.percent, e.promptCache?.isWarm ?? false, threshold)
    await commit($, step)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    // Another plugin's, a task's or a schedule's prompt is not the person coming back.
    if (e.origin.kind === 'composer' || e.origin.kind === 'bridge') {
      const s = await read($, nudge)
      // The engine's own cache clock: no promptCache means nothing was cached, so nothing to lose.
      const cache = (await $.session.usage()).promptCache
      const since = cache?.expiresAt ? cache.expiresAt - (cache.ttl === '1h' ? 3_600_000 : 300_000) : undefined
      const idleMin = since === undefined ? undefined : Math.floor(((await $.clock.now()) - since) / 60_000)
      await commit($, onSubmit(s, cache !== undefined && !cache.isWarm, idleMin))
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // A /clear starts a new conversation with no session.start.
  on('session.end', { reason: 'clear' }, async ($, e, next) => {
    await update($, nudge, () => FRESH)
    return next(e)
  }).catch(($, e, next) => next(e))

  // The footer's mode labels gain `ctx 63%` from the threshold up.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const { pct } = await read($, nudge)
    if (pct === null || pct < threshold) return next(e)
    return next({ ...e, props: { ...e.props, modes: [...e.props.modes, `ctx ${pct}%`] } })
  }).catch(($, e, next) => next(e))
}
