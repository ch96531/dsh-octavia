// SPDX-License-Identifier: LicenseRef-MITNC-1.0
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_IDLE_RECLAIM_STEPS,
  DEFAULT_MAX_ACTIVE_NAMESPACES,
  DEFAULT_PAGED_TOOL_PATTERNS,
  erroredCallId,
  failedCallIdsOf,
  integerAtLeast,
  mcpOnDemandServerOf,
  namespaceOf,
  partitionWireTools,
  patternNamespace,
  projectActivation,
  replayActivations,
  resultIsError,
  validatePagedToolPatterns,
  withheldToolNames,
} from '../presets/octavia/paging.mjs'

const PATTERNS = ['mcp__*', 'browser_*', 'team_*']

const activateEvent = (namespace, callId) => ({ type: 'tool/call', data: { name: 'tool_activate', arguments: { namespace }, callId } })
const ptcActivateEvent = (namespace, isError = false) => ({ type: 'tool/ptc-dispatch', data: { name: 'tool_activate', arguments: { namespace }, isError } })
const failureEvent = (callId) => ({ type: 'tool/result', data: { message: { isError: true, source: { callId } } } })

test('validatePagedToolPatterns accepts prefix patterns and rejects every malformed shape', () => {
  assert.deepEqual(validatePagedToolPatterns('x', undefined), DEFAULT_PAGED_TOOL_PATTERNS)
  assert.deepEqual(validatePagedToolPatterns('x', ['mcp__*', 'squad*']), ['mcp__*', 'squad*'])
  for (const bad of ['mcp__*', ['abc'], ['*'], ['a*b*'], ['*abc'], [''], [1], [null]]) {
    assert.throws(() => validatePagedToolPatterns('x', bad), TypeError, JSON.stringify(bad))
  }
})

test('integerAtLeast honors the fallback and rejects non-integers below the minimum', () => {
  assert.equal(integerAtLeast('x', undefined, 'field', 0, 3), 3)
  assert.equal(integerAtLeast('x', 0, 'field', 0, 3), 0)
  assert.equal(integerAtLeast('x', 5, 'field', 1, 3), 5)
  for (const bad of [1.5, -1, '2', null, Number.NaN]) {
    assert.throws(() => integerAtLeast('x', bad, 'field', 0, 3), TypeError, String(bad))
  }
})

test('namespaceOf derives MCP server names, family names and skips on-demand loaders', () => {
  assert.equal(namespaceOf('mcp__codegraph__query', PATTERNS), 'codegraph')
  assert.equal(namespaceOf('browser_open', PATTERNS), 'browser')
  assert.equal(namespaceOf('team_task', PATTERNS), 'team')
  assert.equal(namespaceOf('read', PATTERNS), undefined)
  assert.equal(namespaceOf('mcp__demo__load_tools', PATTERNS), undefined)
  assert.equal(mcpOnDemandServerOf('mcp__demo__load_tools'), 'demo')
  assert.equal(mcpOnDemandServerOf('mcp__demo__list'), undefined)
  assert.equal(patternNamespace('squadA_x', 'squad*'), 'squad')
})

test('partitionWireTools keeps active and on-demand families resident and sorts inactive namespaces', () => {
  const tools = ['team_task', 'mcp__demo__list', 'mcp__demo__load_tools', 'browser_open', 'read', 'browser_tabs'].map(name => ({ name }))
  const partitioned = partitionWireTools(tools, PATTERNS, ['team'])
  assert.deepEqual(partitioned.resident.map(tool => tool.name), ['team_task', 'mcp__demo__list', 'mcp__demo__load_tools', 'read'])
  assert.deepEqual([...partitioned.inactive.keys()], ['browser'])
  assert.deepEqual(partitioned.inactive.get('browser').map(tool => tool.name), ['browser_open', 'browser_tabs'])
  // Without the on-demand loader the MCP list tool is paged by its server namespace.
  const plain = partitionWireTools([{ name: 'mcp__demo__list' }, { name: 'read' }], PATTERNS, [])
  assert.deepEqual(plain.resident.map(tool => tool.name), ['read'])
  assert.deepEqual([...plain.inactive.keys()], ['demo'])
})

test('withheldToolNames sorts withheld names and never withholds run_code', () => {
  const tools = [{ name: 'read' }, { name: 'browser_tabs' }, { name: 'browser_open' }, { name: 'run_code' }]
  assert.deepEqual(withheldToolNames(tools, ['browser_*'], []), ['browser_open', 'browser_tabs'])
  assert.deepEqual(withheldToolNames(tools, ['browser_*'], ['browser']), [])
})

test('replayActivations evicts the least recently used namespace at capacity', () => {
  const events = [
    activateEvent('a', 'c1'),
    activateEvent('b', 'c2'),
    activateEvent('c', 'c3'),
    activateEvent('d', 'c4'),
  ]
  const { active, evicted } = replayActivations(events, DEFAULT_MAX_ACTIVE_NAMESPACES, PATTERNS)
  assert.deepEqual(active, ['b', 'c', 'd'])
  assert.deepEqual(evicted, ['a'])
})

test('recency refreshes on successful use before an eviction', () => {
  const events = [
    activateEvent('browser', 'c1'),
    activateEvent('team', 'c2'),
    { type: 'tool/call', data: { name: 'browser_open', arguments: {}, callId: 'c3' } },
    activateEvent('ui', 'c4'),
    activateEvent('ssh', 'c5'),
  ]
  const { active, evicted } = replayActivations(events, 3, PATTERNS)
  assert.deepEqual(active, ['browser', 'ui', 'ssh'])
  assert.deepEqual(evicted, ['team'])
})

test('failed native calls and failed PTC dispatches never count as activations', () => {
  const failedNative = [activateEvent('browser', 'c1'), failureEvent('c1')]
  assert.deepEqual(failedCallIdsOf(failedNative), new Set(['c1']))
  assert.deepEqual(replayActivations(failedNative, 3, PATTERNS).active, [])
  assert.deepEqual(replayActivations([ptcActivateEvent('browser', true)], 3, PATTERNS).active, [])
  assert.deepEqual(replayActivations([ptcActivateEvent('browser')], 3, PATTERNS).active, ['browser'])
})

test('idleReclaimSteps reclaims only at activation touches or compaction/end', () => {
  const events = [
    activateEvent('browser', 'c1'),
    { type: 'step/start' },
    { type: 'step/start' },
    { type: 'step/start' },
    activateEvent('team', 'c2'),
  ]
  assert.deepEqual(replayActivations(events, 3, PATTERNS, undefined, 3).active, ['team'])
  assert.deepEqual(replayActivations(events, 3, PATTERNS, undefined, 0).active, ['browser', 'team'])
  assert.deepEqual(replayActivations(events, 3, PATTERNS, undefined, DEFAULT_IDLE_RECLAIM_STEPS).active, ['browser', 'team'])
  const compacted = [
    activateEvent('browser', 'c1'),
    { type: 'step/start' },
    { type: 'step/start' },
    { type: 'step/start' },
    { type: 'compaction/end' },
  ]
  assert.deepEqual(replayActivations(compacted, 3, PATTERNS, undefined, 3).active, [])
})

test('projectActivation reports wasActive, evicted and reclaimed without mutating the log', () => {
  const events = [activateEvent('browser', 'c1'), activateEvent('team', 'c2'), activateEvent('ui', 'c3')]
  const before = events.length
  const fresh = projectActivation(events, 3, PATTERNS, 'ssh')
  assert.equal(fresh.wasActive, false)
  assert.deepEqual(fresh.active, ['team', 'ui', 'ssh'])
  assert.deepEqual(fresh.evicted, ['browser'])
  const duplicate = projectActivation(events, 3, PATTERNS, 'ui')
  assert.equal(duplicate.wasActive, true)
  assert.deepEqual(duplicate.evicted, [])
  assert.equal(events.length, before)
})

test('erroredCallId and resultIsError share one failure predicate across wire shapes', () => {
  assert.equal(resultIsError({ message: { isError: true } }), true)
  assert.equal(resultIsError({ message: { content: [{ isError: true }] } }), true)
  assert.equal(resultIsError({ error: { message: 'boom' } }), true)
  assert.equal(resultIsError({ message: { content: [{ type: 'text', text: 'ok' }] } }), false)
  assert.equal(erroredCallId({ type: 'tool/result', data: { message: { isError: true, source: { callId: 'c1' } } } }), 'c1')
  assert.equal(erroredCallId({ type: 'tool/result', data: { callId: 'c2', message: { isError: true } } }), 'c2')
  assert.equal(erroredCallId({ type: 'tool/result', data: { message: { isError: false, source: { callId: 'c3' } } } }), undefined)
})
