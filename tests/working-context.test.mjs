// SPDX-License-Identifier: LicenseRef-MITNC-1.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, renderWorkingContext } from '../presets/octavia/working-context.mjs'

const planOn = { type: 'plan/mode', data: { active: true } }
const planOff = { type: 'plan/mode', data: { active: false } }

test('durable-only plan-mode fold renders on and off without a live override', () => {
  assert.equal(renderWorkingContext([planOn]), '[Working Context: plan mode: on]')
  assert.equal(renderWorkingContext([planOn, planOff]), '[Working Context: plan mode: off]')
  assert.equal(renderWorkingContext([planOff, planOn]), '[Working Context: plan mode: on]')
  assert.equal(renderWorkingContext([]), undefined)
  assert.equal(renderWorkingContext([planOff]), '[Working Context: plan mode: off]')
  // An undefined override falls back to the durable fold.
  assert.equal(renderWorkingContext([planOn], { planModeActive: undefined }), '[Working Context: plan mode: on]')
  assert.equal(renderWorkingContext([], { planModeActive: undefined }), undefined)
})

test('a live boolean override wins over stale durable plan-mode events', () => {
  // Durable says on, live says off.
  assert.equal(renderWorkingContext([planOn], { planModeActive: false }), '[Working Context: plan mode: off]')
  // Durable says off, live says on.
  assert.equal(renderWorkingContext([planOff], { planModeActive: true }), '[Working Context: plan mode: on]')
  // Without any durable event the live boolean still renders the line.
  assert.equal(renderWorkingContext([], { planModeActive: true }), '[Working Context: plan mode: on]')
  assert.equal(renderWorkingContext([], { planModeActive: false }), '[Working Context: plan mode: off]')
  // Non-boolean overrides are ignored in favor of the durable fold.
  assert.equal(renderWorkingContext([planOn], { planModeActive: undefined }), '[Working Context: plan mode: on]')
  assert.equal(renderWorkingContext([], { planModeActive: null }), undefined)
  assert.equal(renderWorkingContext([], { planModeActive: 'yes' }), undefined)
})

test('todos and facts render unchanged alongside the plan-mode line', () => {
  const events = [
    planOn,
    { type: 'todo/write', data: { todos: [
      { content: 'Step A', status: 'in_progress' },
      { content: 'Done B', status: 'completed' },
      { content: 'Step C', status: 'in_progress' },
    ] } },
    { type: 'tool/call', data: { name: 'fact_register', arguments: { fact: 'keep it', tag: 't1' } } },
  ]
  const durable = renderWorkingContext(events)
  assert.equal(durable, '[Working Context: plan mode: on | in progress: Step A; Step C | key facts: keep it [t1]]')
  const live = renderWorkingContext(events, { planModeActive: false })
  assert.equal(live, '[Working Context: plan mode: off | in progress: Step A; Step C | key facts: keep it [t1]]')
  // Todos reset on turn/start and facts revoke like before.
  const reset = renderWorkingContext([
    ...events,
    { type: 'turn/start', data: {} },
    { type: 'tool/call', data: { name: 'fact_register', arguments: { revoke: 't1' } } },
  ], { planModeActive: true })
  assert.equal(reset, '[Working Context: plan mode: on]')
})

test('failed native fact_register calls stay out of the rendered working context', () => {
  const result = (callId, isError = false) => ({ type: 'tool/result', data: { message: { isError, source: { callId } } } })
  // An aborted native pin logs tool/call + tool/result(isError:true) without running execute.
  const abortedPin = renderWorkingContext([
    { type: 'tool/call', data: { callId: 'c1', name: 'fact_register', arguments: { fact: 'aborted pin', tag: 'aborted' } } },
    result('c1', true),
  ])
  assert.equal(abortedPin, undefined)
  // A failed native revoke must not drop an existing fact.
  const kept = renderWorkingContext([
    { type: 'tool/call', data: { callId: 'c1', name: 'fact_register', arguments: { fact: 'kept fact', tag: 'keep' } } },
    result('c1'),
    { type: 'tool/call', data: { callId: 'c2', name: 'fact_register', arguments: { revoke: 'keep' } } },
    result('c2', true),
  ])
  assert.equal(kept, '[Working Context: key facts: kept fact [keep]]')
})

/** Build a fake ctx whose planMode service returns the given state. */
function pluginCtx(planModeState) {
  const handlers = {}
  const ctx = {
    get(name) { return name === 'planMode' && planModeState !== undefined ? { get() { return planModeState } } : undefined },
    on(event, handler) { (handlers[event] ??= []).push(handler); return () => {} },
  }
  apply(ctx, {})
  return { handlers, ctx }
}

test('apply passes the live plan-mode state into the pre-step rendering', async () => {
  const { handlers } = pluginCtx({ active: true })
  const agent = { session: { events: [planOff] }, ctx: undefined }
  const decision = await handlers['agent/pre-step'][0]({ agent }, async () => ({ kind: 'enter', messages: [] }))
  const text = decision.messages[0].content[0].text
  // Live planMode says on while the durable event still says off.
  assert.equal(text, '[Working Context: plan mode: on]')
})

test('apply reports live plan-mode off over a stale durable on, and folds durable when live is unreadable', async () => {
  const off = pluginCtx({ pending: false, active: true })
  const agentOff = { session: { events: [] }, ctx: undefined }
  const offDecision = await off.handlers['agent/pre-step'][0]({ agent: agentOff }, async () => ({ kind: 'enter', messages: [] }))
  // pending=false beats active=true, so the live state renders plan mode off.
  assert.equal(offDecision.messages[0].content[0].text, '[Working Context: plan mode: off]')

  const unreadable = pluginCtx(undefined)
  const agentStale = { session: { events: [planOn] }, ctx: undefined }
  const staleDecision = await unreadable.handlers['agent/pre-step'][0]({ agent: agentStale }, async () => ({ kind: 'enter', messages: [] }))
  // Unreadable live state falls back to the durable fold (on).
  assert.equal(staleDecision.messages[0].content[0].text, '[Working Context: plan mode: on]')
})

test('apply does not publish anything when neither live nor durable plan state exists', async () => {
  const { handlers } = pluginCtx(undefined)
  const agent = { session: { events: [] }, ctx: undefined }
  const decision = await handlers['agent/pre-step'][0]({ agent }, async () => ({ kind: 'enter', messages: [] }))
  assert.deepEqual(decision, { kind: 'enter', messages: [] })
})
