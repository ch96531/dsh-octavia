// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Regression for review finding H1 (a PTC paging restriction must not flip
// every step) and F-01 (a restriction must never be installed inside the
// assemble waterfall after the host rendered tools:sdk and pinned the step's
// bindings). Host order: ToolStep.capture -> render tools:sdk -> assemble
// waterfall. These tests emulate the host with fake ctx/tools objects — no host
// asar, node:test only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, pagedNamespacesFor } from '../presets/octavia/tool-catalog.mjs'

const PATTERNS = ['mcp__*', 'browser_*']
const TOOLS = ['read', 'browser_open', 'mcp__demo__list']

/** A fake scoped tools view: getAll(agent) shows only run_code; restrict({deny}) filters names. */
function fakeScopedTools(state) {
  const schema = name => ({ name, description: `${name} tool`, parameters: { type: 'object', properties: {} } })
  return {
    getAll(agent) {
      if (agent !== undefined) return [schema('run_code')]
      // Unscoped reads throw, like the host's PTC registry root view.
      throw new Error('unscoped getAll is unavailable under a PTC root')
    },
    restrict({ deny }) {
      const list = Array.isArray(deny) ? deny : []
      state.denied = list
      state.restrictCalls += 1
      return () => {
        state.denied = undefined
      }
    },
  }
}

/** Fake agent whose ctx.tools exposes the scoped view; session events live on session.events. */
function fakeAgent(state) {
  const session = { events: [], header: { id: 'agent-1' } }
  const agent = { id: 'agent-1', session, ctx: { get(name) { return name === 'tools' ? state.tools : undefined } } }
  return agent
}

/** Install the plugin with fake ctx and fire agent/created. */
function install() {
  const state = { denied: undefined, restrictCalls: 0 }
  state.tools = fakeScopedTools(state)
  const agent = fakeAgent(state)
  const handlers = {}
  const warnings = []
  const ctx = {
    get(name) { return name === 'ptcRuntime' ? { language: 'typescript' } : undefined },
    logger: { warn: (...a) => warnings.push(a.join(' ')) },
    on(event, handler) { (handlers[event] ??= []).push(handler); return () => {} },
  }
  apply(ctx, { presentation: 'ptc', pagedToolPatterns: PATTERNS })
  for (const handler of handlers['agent/created'] ?? []) handler({ agent })
  return { state, agent, handlers, warnings }
}

/** Render a legacy ToolArgsMap SDK section from the given visible names. */
function sdkText(names) {
  const ls = ['interface ToolArgsMap {']
  for (const name of names) {
    ls.push(`  /** ${name} tool */`)
    ls.push(`  ${name.includes('__') ? JSON.stringify(name) : name}: {}`)
  }
  ls.push('}')
  return ls.join('\n')
}

/** SDK names visible in a step, given whether the restriction is installed. */
function visibleSdkNames(state) {
  const denied = new Set(state.denied ?? [])
  return TOOLS.filter(name => !denied.has(name))
}

/**
 * Run one assemble step in real host order: tools:sdk is rendered (and its
 * bindings pinned) BEFORE the assemble waterfall listeners run.
 */
async function runStep(h, handlers = h.handlers) {
  const { state, agent } = h
  const rendered = visibleSdkNames(state)
  await handlers['system-prompt/assemble'][0]({}, { agent, toolStep: { declarations: [{ name: 'run_code' }] } }, async () => {
    return { sections: [{ name: 'tools:sdk', text: sdkText(rendered) }] }
  })
  const decision = await handlers['agent/pre-step'][0]({ agent }, async () => ({ kind: 'enter', messages: [] }))
  const catalogText = (decision.messages ?? []).map(m => (m.content ?? []).map(b => b.text ?? '').join('')).join('\n')
  return {
    visibleSdk: rendered,
    withheld: [...(state.denied ?? [])].sort(),
    hasInactive: catalogText.includes('<inactive_namespaces>'),
    catalogText,
  }
}

/** Fire tools/post-execute like the host does after a top-level tool call settles. */
async function postExecute(h, name, result = { isError: false }) {
  await h.handlers['tools/post-execute'][0]({ agent: h.agent, name }, result, async () => ({}))
}

function withheldOf(step) {
  return step.withheld
}

test('an assemble step never installs a paging restriction after its SDK was rendered', async () => {
  const h = install()
  // Two text-only turns: no tool call has run, so the host renders the
  // unrestricted surface both times. The catalog must agree with the SDK
  // instead of installing a restriction it cannot reflect in this step.
  for (const turn of [1, 2]) {
    const step = await runStep(h)
    assert.deepEqual(step.visibleSdk, TOOLS, `turn ${turn} SDK`)
    assert.deepEqual(withheldOf(step), [], `turn ${turn} withheld`)
    assert.equal(step.hasInactive, false, `turn ${turn} catalog inactive block`)
    assert.equal(h.state.restrictCalls, 0, `turn ${turn} installed no restriction`)
    assert.notEqual(pagedNamespacesFor(h.agent), undefined, `turn ${turn} publishes the paged partition for tool_activate`)
  }
  // The first tool call's post-execute installs the restriction for the next step.
  await postExecute(h, 'run_code')
  assert.equal(h.state.restrictCalls, 1, 'post-execute installs the restriction')
  const withheld = ['browser_open', 'mcp__demo__list']
  for (const step of [2, 3, 4]) {
    const s = await runStep(h)
    assert.deepEqual(s.visibleSdk, ['read'], `step ${step} visible SDK`)
    assert.deepEqual(withheldOf(s), withheld, `step ${step} withheld set`)
    assert.equal(s.hasInactive, true, `step ${step} inactive block`)
    assert.ok(s.catalogText.includes('browser') || s.catalogText.includes('mcp__demo'), `step ${step} catalog lists paged families`)
  }
  // A post-execute re-sync for run_code with the same deny set reuses the
  // installed restriction instead of disposing and restricting again.
  await postExecute(h, 'run_code')
  assert.equal(h.state.restrictCalls, 1, 'unchanged deny set does not reinstall')
  const afterPost = await runStep(h)
  assert.deepEqual(afterPost.visibleSdk, ['read'], 'post-execute keeps the restriction')
  assert.deepEqual(withheldOf(afterPost), withheld, 'post-execute keeps the same withheld set')
  // Appending a successful tool/ptc-dispatch tool_activate event for browser
  // removes browser from the withheld set persistently; demo stays withheld.
  h.agent.session.events.push({
    type: 'tool/ptc-dispatch',
    data: { name: 'tool_activate', arguments: { namespace: 'browser' }, isError: false },
  })
  await postExecute(h, 'run_code')
  assert.equal(h.state.restrictCalls, 2, 'changed deny set reinstalls the restriction')
  for (const step of [6, 7]) {
    const s = await runStep(h)
    assert.deepEqual(s.visibleSdk, ['read', 'browser_open'], `step ${step} browser activated`)
    assert.deepEqual(withheldOf(s), ['mcp__demo__list'], `step ${step} demo still withheld`)
    assert.equal(s.hasInactive, true, `step ${step} demo still paged`)
    assert.equal(s.catalogText.includes('namespace `browser` (activated)'), true, `step ${step} browser listed as activated`)
  }
})

test('a failed top-level tool_activate is not replayed as an activation by the post-execute resync', async () => {
  const h = install()
  await runStep(h)
  await postExecute(h, 'run_code')
  const before = h.state.restrictCalls
  // The host logs tool/call before execution and tool/result after post-execute.
  h.agent.session.events.push({
    type: 'tool/call',
    data: { name: 'tool_activate', arguments: { namespace: 'browser' }, callId: 'ta-failed' },
  })
  await h.handlers['tools/post-execute'][0]({ agent: h.agent, name: 'tool_activate', callId: 'ta-failed' }, { isError: true }, async () => ({}))
  assert.equal(h.state.restrictCalls, before, 'failed activation keeps the same withheld set')
  assert.deepEqual([...(h.state.denied ?? [])].sort(), ['browser_open', 'mcp__demo__list'])
  const step = await runStep(h)
  assert.deepEqual(step.visibleSdk, ['read'])
})

test('without a restriction the parsed SDK surface refreshes authoritatively', async () => {
  const state = { denied: undefined, restrictCalls: 0 }
  const schema = name => ({ name, description: `${name} tool`, parameters: { type: 'object', properties: {} } })
  state.tools = {
    getAll(agent) {
      if (agent !== undefined) return [schema('run_code')]
      throw new Error('unscoped getAll is unavailable')
    },
    restrict() { state.restrictCalls += 1; return () => {} },
  }
  const agent = fakeAgent(state)
  const handlers = {}
  const ctx = {
    get(name) { return name === 'ptcRuntime' ? { language: 'typescript' } : undefined },
    logger: { warn() {} },
    on(event, handler) { (handlers[event] ??= []).push(handler); return () => {} },
  }
  // No paged pattern, so no restriction is ever installed; each parsed SDK
  // section is the authoritative surface.
  apply(ctx, { presentation: 'ptc', pagedToolPatterns: [] })
  for (const handler of handlers['agent/created'] ?? []) handler({ agent })
  const step = async (names) => {
    await handlers['system-prompt/assemble'][0]({}, { agent, toolStep: { declarations: [{ name: 'run_code' }] } }, async () => ({
      sections: [{ name: 'tools:sdk', text: sdkText(['run_code', ...names]) }],
    }))
    const decision = await handlers['agent/pre-step'][0]({ agent }, async () => ({ kind: 'enter', messages: [] }))
    return (decision.messages ?? []).map(m => (m.content ?? []).map(b => b.text ?? '').join('')).join('\n')
  }
  const first = await step(['read'])
  assert.ok(first.includes('`read('))
  const second = await step(['pwsh'])
  assert.ok(second.includes('`pwsh('), 'refreshed surface lists pwsh')
  assert.equal(second.includes('`read('), false, 'refreshed surface dropped the removed read')
  assert.equal(state.restrictCalls, 0, 'no paged pattern means no restriction')
})

test('agent/disposed lifts the restriction and clears the pinned paging surface', async () => {
  const h = install()
  await runStep(h)
  await postExecute(h, 'run_code')
  assert.deepEqual([...(h.state.denied ?? [])].sort(), ['browser_open', 'mcp__demo__list'])
  assert.notEqual(pagedNamespacesFor(h.agent), undefined)
  for (const handler of h.handlers['agent/disposed'] ?? []) handler({ agent: h.agent })
  assert.equal(h.state.denied, undefined, 'the paging restriction is lifted on disposal')
  assert.equal(pagedNamespacesFor(h.agent), undefined, 'the pre-restriction surface is released on disposal')
  // After disposal the same agent object starts from a clean full surface.
  const step = await runStep(h)
  assert.deepEqual(step.withheld, [])
  assert.deepEqual(step.visibleSdk, TOOLS)
})

test('a native root lifts and reinstalls the restriction on each post-execute resync', async () => {
  const state = { denied: undefined, restrictCalls: 0 }
  const schema = name => ({ name, description: `${name} tool`, parameters: { type: 'object', properties: {} } })
  state.tools = {
    getAll(agent) {
      if (agent !== undefined) {
        // A native scoped read hides the tools the installed restriction denies.
        const denied = new Set(state.denied ?? [])
        return TOOLS.filter(name => !denied.has(name)).map(schema)
      }
      throw new Error('unscoped getAll is unavailable')
    },
    restrict({ deny }) {
      state.denied = Array.isArray(deny) ? deny : []
      state.restrictCalls += 1
      return () => { state.denied = undefined }
    },
  }
  const agent = fakeAgent(state)
  const handlers = {}
  const ctx = {
    get() { return undefined },
    logger: { warn() {} },
    on(event, handler) { (handlers[event] ??= []).push(handler); return () => {} },
  }
  apply(ctx, { presentation: 'native', pagedToolPatterns: PATTERNS })
  for (const handler of handlers['agent/created'] ?? []) handler({ agent })
  assert.equal(state.restrictCalls, 1, 'agent/created installs the restriction on a readable native surface')
  assert.deepEqual([...(state.denied ?? [])].sort(), ['browser_open', 'mcp__demo__list'])
  // The native scoped read hides withheld tools, so each resync lifts the
  // restriction to re-read the full surface and reinstalls the same deny set.
  for (const expected of [2, 3]) {
    await handlers['tools/post-execute'][0]({ agent, name: 'run_code' }, { isError: false }, async () => ({}))
    assert.equal(state.restrictCalls, expected, 'native resync reinstalls the unchanged deny set')
    assert.deepEqual([...(state.denied ?? [])].sort(), ['browser_open', 'mcp__demo__list'])
  }
})
