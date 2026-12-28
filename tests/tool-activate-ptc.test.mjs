// SPDX-License-Identifier: LicenseRef-MITNC-1.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../presets/octavia/tool-activate.mjs'
import { CURATED_TOOL_SUMMARIES, renderCatalogText } from '../presets/octavia/tool-catalog.mjs'
import { publishWirePresentation } from '../presets/octavia/wire-presentation.mjs'

const schema = name => ({ name, description: name + ' tool', parameters: { type: 'object', properties: {} } })

/** Fake root view: a PTC root scopes getAll(agent) to run_code; the unscoped view keeps the paged tools. */
function setup(ptc) {
  const defs = {}
  const tools = {
    register(def) { defs[def.name] = def; return () => {} },
    getAll(agent) {
      if (agent !== undefined) return ptc ? [schema('run_code')] : [schema('browser_open'), schema('read')]
      return [schema('browser_open'), schema('read'), schema('run_code')]
    },
  }
  const ctx = {
    tools,
    get(name) { return name === 'tools' ? tools : undefined },
    effect(fn) { fn() },
  }
  const agent = { id: 'agent-1', session: { events: [], header: { id: 'agent-1' } }, ctx: { get: n => (n === 'tools' ? tools : undefined) } }
  if (ptc !== undefined) publishWirePresentation(agent, ptc ? 'ptc' : 'native')
  apply(ctx, { pagedToolPatterns: ['browser_*'] })
  return { defs, agent }
}

/** Append the durable activation a prior successful tool_activate would have logged. */
function markBrowserActive(agent, ptc) {
  if (ptc) {
    agent.session.events.push({
      type: 'tool/ptc-dispatch',
      data: { name: 'tool_activate', arguments: { namespace: 'browser' }, isError: false },
    })
  } else {
    agent.session.events.push({
      type: 'tool/call',
      data: { name: 'tool_activate', arguments: { namespace: 'browser' }, callId: 'prior-call' },
    })
  }
}

test('PTC activation result tells the model to call tools from a program', async () => {
  const { defs, agent } = setup(true)
  const result = await defs.tool_activate.execute({ namespace: 'browser' }, { agent, callId: 'c1' })
  assert.ok(result.text.includes('await tools.'), result.text)
  assert.equal(result.text.includes('directly by name'), false, result.text)
})

test('native activation result keeps the direct-call wording', async () => {
  const { defs, agent } = setup(false)
  const result = await defs.tool_activate.execute({ namespace: 'browser' }, { agent, callId: 'c1' })
  assert.ok(result.text.includes('directly by name'), result.text)
})

test('activation description names both presentation callers without promising direct wire calls', () => {
  const { defs } = setup(true)
  const description = defs.tool_activate.description
  assert.equal(description.includes('onto the wire'), false, description)
  assert.ok(description.includes('await tools.<name>({ ... })'), description)
  assert.ok(description.includes('in native mode, call them directly'), description)
})

test('the already-active error follows the wire presentation', async () => {
  const ptc = setup(true)
  markBrowserActive(ptc.agent, true)
  await assert.rejects(
    ptc.defs.tool_activate.execute({ namespace: 'browser' }, { agent: ptc.agent, callId: 'c2' }),
    error => {
      assert.ok(error.message.includes('already declared in the generated SDK'), error.message)
      assert.equal(error.message.includes('on the wire'), false, error.message)
      return true
    },
  )
  const native = setup(false)
  markBrowserActive(native.agent, false)
  await assert.rejects(
    native.defs.tool_activate.execute({ namespace: 'browser' }, { agent: native.agent, callId: 'c2' }),
    error => {
      assert.ok(error.message.includes('already active'), error.message)
      assert.ok(error.message.includes('on the wire'), error.message)
      assert.equal(error.message.includes('generated SDK'), false, error.message)
      return true
    },
  )
})

test('the curated tool_activate summary is mode-neutral', () => {
  const summary = CURATED_TOOL_SUMMARIES.get('tool_activate')
  assert.ok(typeof summary === 'string' && summary.includes('paged tool namespace'), summary)
  assert.equal(summary.includes('onto the wire'), false, summary)
  assert.equal(summary.includes('directly by name'), false, summary)
  assert.equal(summary.includes('await tools.'), false, summary)
})

test('renderCatalogText uses program calls under PTC and direct calls under native, without wire wording', () => {
  const entries = [{
    name: 'tool_activate',
    signature: '(namespace: string)',
    description: CURATED_TOOL_SUMMARIES.get('tool_activate'),
  }]
  const inactive = [{ namespace: 'browser', count: 1, sample: 'browser_open', description: 'Open a browser page.' }]
  const ptc = renderCatalogText(entries, 'ptc', inactive)
  assert.ok(ptc.includes('Call `await tools.tool_activate({ namespace: "browser" })`'), ptc)
  assert.ok(ptc.includes('`run_code` is the only tool that can be called directly'), ptc)
  assert.ok(ptc.includes('This is the current tool list'), ptc)
  assert.equal(ptc.includes('on-wire'), false, ptc)
  assert.equal(ptc.includes('paged out of the wire'), false, ptc)
  const native = renderCatalogText(entries, 'native', inactive)
  assert.ok(native.includes('Call `tool_activate({ namespace: "browser" })`'), native)
  assert.ok(native.includes('Call the listed tools directly'), native)
  assert.equal(native.includes('await tools.tool_activate'), false, native)
  assert.equal(native.includes('on-wire'), false, native)
  assert.equal(native.includes('paged out of the wire'), false, native)
})

test('without a published wire presentation tool_activate keeps the native fallback wording', async () => {
  const { defs, agent } = setup(undefined)
  const result = await defs.tool_activate.execute({ namespace: 'browser' }, { agent, callId: 'c1' })
  assert.ok(result.text.includes('directly by name'), result.text)
})
