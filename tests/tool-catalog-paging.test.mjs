// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Regression for review finding H1: under a PTC root the paging restriction
// used to flip every step because the pinned full surface was rebuilt from the
// (restricted) tools:sdk section. These tests emulate the host with fake
// ctx/tools objects — no host asar, node:test only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../presets/octavia/tool-catalog.mjs'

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

/** Run one assemble step against fake handlers and return the catalog decision messages. */
async function runStep(h, handlers = h.handlers) {
  const { state, agent } = h
  let catalogText = ''
  await handlers['system-prompt/assemble'][0]({}, { agent, toolStep: { declarations: [{ name: 'run_code' }] } }, async () => {
    return { sections: [{ name: 'tools:sdk', text: sdkText(visibleSdkNames(state)) }] }
  })
  const decision = await handlers['agent/pre-step'][0]({ agent }, async () => ({ kind: 'enter', messages: [] }))
  catalogText = (decision.messages ?? []).map(m => (m.content ?? []).map(b => b.text ?? '').join('')).join('\n')
  return {
    visibleSdk: visibleSdkNames(state),
    withheld: [...(state.denied ?? [])].sort(),
    hasInactive: catalogText.includes('<inactive_namespaces>'),
    catalogText,
  }
}

function withheldOf(step) {
  return step.withheld
}

test('PTC paging restriction is stable across steps and lifted persistently by tool_activate', async () => {
  const h = install()

  // Step 1: no restriction yet — full SDK surface, catalog hides nothing.
  const step1 = await runStep(h)
  assert.deepEqual(step1.visibleSdk, TOOLS)
  assert.deepEqual(step1.withheld, [])
  assert.equal(step1.hasInactive, false)

  // Steps 2-4: the restriction installs and stays identical — no flip.
  const withheld = ['browser_open', 'mcp__demo__list']
  for (const step of [2, 3, 4]) {
    const s = await runStep(h)
    assert.deepEqual(s.visibleSdk, ['read'], `step ${step} visible SDK`)
    assert.deepEqual(withheldOf(s), withheld, `step ${step} withheld set`)
    assert.equal(s.hasInactive, true, `step ${step} inactive block`)
    assert.ok(s.catalogText.includes('browser') || s.catalogText.includes('mcp__demo'), `step ${step} catalog lists paged families`)
  }

  // A post-execute re-sync for run_code must keep the same withheld set.
  await h.handlers['tools/post-execute'][0]({ agent: h.agent, name: 'run_code' }, undefined, async () => ({}))
  const afterPost = await runStep(h)
  assert.deepEqual(afterPost.visibleSdk, ['read'], 'post-execute keeps the restriction')
  assert.deepEqual(withheldOf(afterPost), withheld, 'post-execute keeps the same withheld set')

  // Appending a successful tool/ptc-dispatch tool_activate event for browser
  // removes browser from the withheld set persistently; demo stays withheld.
  h.agent.session.events.push({
    type: 'tool/ptc-dispatch',
    data: { name: 'tool_activate', arguments: { namespace: 'browser' }, isError: false },
  })
  for (const step of [6, 7]) {
    const s = await runStep(h)
    assert.deepEqual(s.visibleSdk, ['read', 'browser_open'], `step ${step} browser activated`)
    assert.deepEqual(withheldOf(s), ['mcp__demo__list'], `step ${step} demo still withheld`)
    assert.equal(s.hasInactive, true, `step ${step} demo still paged`)
  }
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

test('agent/disposed clears the pinned paging surface', async () => {
  const h = install()
  await runStep(h)
  for (const handler of h.handlers['agent/disposed'] ?? []) handler({ agent: h.agent })
  // After disposal a re-created agent with the same identity key must start
  // from a clean full surface (the old restriction was lifted).
  const step = await runStep(h)
  assert.deepEqual(step.withheld, [])
})