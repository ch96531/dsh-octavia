// SPDX-License-Identifier: LicenseRef-MITNC-1.0
import test from 'node:test'
import assert from 'node:assert/strict'
import * as routes from '../presets/octavia/subagent-routes.mjs'
import {
  DEFAULT_EXPLICIT_TOOLS,
  DEFAULT_INHERIT_TOOLS,
  authorizedRoutesText,
  delegationDenialReason,
  delegationModeOf,
  inheritedReason,
  inheritedRouteOf,
  installSubagentRoutes,
  namedRouteOf,
  routesInclude,
  unauthorizedReason,
} from '../presets/octavia/subagent-routes.mjs'

const ALLOWED = [{ provider: 'unigate', model: 'uniPro' }]
const plainAgent = { session: { header: { origin: 'user' } } }
/** Fake live model-selection service with the given allowlist and default child route. */
function service(allowed, defaultRoute) {
  return { allowedRoutes: () => allowed, defaultRoute: () => defaultRoute }
}

test('retired event-fallback exports are gone', () => {
  for (const name of ['POLICY_EVENT', 'MAX_POLICY_SCAN', 'MAX_ANCESTOR_DEPTH', 'parseAllowedRoutes', 'policyRoutesOf', 'authorizedRoutesFor']) {
    assert.equal(Object.hasOwn(routes, name), false, name)
  }
})

test('routesInclude matches only complete authorized pairs', () => {
  assert.equal(routesInclude(ALLOWED, 'unigate', 'uniPro'), true)
  assert.equal(routesInclude(ALLOWED, 'unigate', 'other'), false)
  assert.equal(routesInclude(ALLOWED, 'other', 'uniPro'), false)
  assert.equal(routesInclude(undefined, 'unigate', 'uniPro'), false)
  assert.equal(routesInclude([], 'unigate', 'uniPro'), false)
})

test('delegationModeOf classifies explicit, inherit-only and unknown tools', () => {
  assert.equal(delegationModeOf('subagent'), 'explicit')
  assert.equal(delegationModeOf('subagent', DEFAULT_EXPLICIT_TOOLS, DEFAULT_INHERIT_TOOLS), 'explicit')
  assert.equal(delegationModeOf('subagent_fork', DEFAULT_EXPLICIT_TOOLS, DEFAULT_INHERIT_TOOLS), 'inherit')
  assert.equal(delegationModeOf('write', DEFAULT_EXPLICIT_TOOLS, DEFAULT_INHERIT_TOOLS), undefined)
  assert.equal(delegationModeOf('custom', ['custom'], undefined), 'explicit')
  // The inherit list is checked first, so a tool in both lists is inherit-only.
  assert.equal(delegationModeOf('subagent', ['subagent'], ['subagent']), 'inherit')
})

test('namedRouteOf extracts the pair a call named', () => {
  assert.deepEqual(namedRouteOf({ provider: 'a', model: 'b' }), { provider: 'a', model: 'b' })
  assert.deepEqual(namedRouteOf({ provider: 'a' }), { provider: 'a', model: undefined })
  assert.deepEqual(namedRouteOf({}), { provider: undefined, model: undefined })
  assert.deepEqual(namedRouteOf(undefined), { provider: undefined, model: undefined })
})

test('authorizedRoutesText names the host model-selection allowlist and its absence', () => {
  assert.equal(authorizedRoutesText(ALLOWED), '"unigate/uniPro"')
  assert.equal(authorizedRoutesText([{ provider: 'a', model: 'b' }, { provider: 'c', model: 'd' }]), '"a/b", "c/d"')
  assert.equal(authorizedRoutesText([]), 'no route is authorized (the Host model-selection allowlist is empty)')
})

test('denial wording names the host model-selection allowlist, not a session allowlist', () => {
  const unauthorized = unauthorizedReason('subagent', 'unigate', 'other', ALLOWED)
  assert.ok(unauthorized.startsWith('subagent model selection:'))
  assert.ok(unauthorized.includes('"unigate/other"'))
  assert.ok(unauthorized.includes('not on the Host model-selection allowlist'))
  assert.ok(unauthorized.includes('"unigate/uniPro"'))
  assert.ok(unauthorized.includes('Host model-selection allowlist'))
  const inherited = inheritedReason('subagent_fork', { provider: 'x', model: 'y' }, ALLOWED)
  assert.ok(inherited.includes('Host model-selection allowlist'))
  assert.equal(inherited.includes('Session'), false)
})

test('delegationDenialReason allows a live-service authorized route and default route', () => {
  const base = { agent: plainAgent, toolName: 'subagent', getModelSelection: () => service(ALLOWED) }
  assert.equal(delegationDenialReason({ ...base, args: { provider: 'unigate', model: 'uniPro' } }), undefined)
  const withDefault = { ...base, getModelSelection: () => service(ALLOWED, { provider: 'unigate', model: 'uniPro' }) }
  assert.equal(delegationDenialReason({ ...withDefault, args: {} }), undefined)
  // A default route outside the allowlist is not accepted.
  const badDefault = { ...base, getModelSelection: () => service(ALLOWED, { provider: 'x', model: 'y' }) }
  const noDefault = delegationDenialReason({ ...badDefault, args: {} })
  assert.ok(typeof noDefault === 'string' && noDefault.includes('names no provider or model'))
})

test('delegationDenialReason denies an unauthorized route', () => {
  const reason = delegationDenialReason({
    agent: plainAgent, toolName: 'subagent', args: { provider: 'unigate', model: 'other' },
    modelSelection: service(ALLOWED),
  })
  assert.ok(typeof reason === 'string' && reason.startsWith('subagent model selection:'))
  assert.ok(reason.includes('not on the Host model-selection allowlist'))
})

test('delegationDenialReason refuses half a route pair and re-routing through the fork tool', () => {
  const base = { agent: plainAgent, modelSelection: service(ALLOWED) }
  const halfProvider = delegationDenialReason({ ...base, toolName: 'subagent', args: { provider: 'unigate' } })
  assert.ok(typeof halfProvider === 'string' && halfProvider.includes('names only provider'))
  const halfModel = delegationDenialReason({ ...base, toolName: 'subagent', args: { model: 'uniPro' } })
  assert.ok(typeof halfModel === 'string' && halfModel.includes('names only model'))
  const fork = delegationDenialReason({ ...base, toolName: 'subagent_fork', args: { provider: 'unigate', model: 'uniPro' } })
  assert.ok(typeof fork === 'string' && fork.includes('has no provider/model fields'))
})

test('inherit-only delegations require an authorized inherited route', () => {
  const inheritedAgent = {
    session: {
      header: { origin: 'user' },
      requestHeader: () => ({ config: { provider: 'unigate', model: 'uniPro' } }),
    },
  }
  assert.deepEqual(inheritedRouteOf(inheritedAgent), { provider: 'unigate', model: 'uniPro', reasoningEffort: undefined })
  assert.equal(delegationDenialReason({ agent: inheritedAgent, toolName: 'subagent_fork', args: {}, modelSelection: service(ALLOWED) }), undefined)
  const denied = delegationDenialReason({ agent: plainAgent, toolName: 'subagent_fork', args: {}, modelSelection: service(ALLOWED) })
  assert.ok(typeof denied === 'string' && denied.startsWith('subagent model selection:'))
})

test('delegationDenialReason fails open without a live service or allowlist', () => {
  // No live service at all.
  assert.equal(delegationDenialReason({ agent: plainAgent, toolName: 'subagent', args: { provider: 'a', model: 'b' } }), undefined)
  assert.equal(delegationDenialReason({ agent: plainAgent, toolName: 'subagent', args: { provider: 'a' }, getModelSelection: () => undefined }), undefined)
  // A live service whose allowlist is undefined or throws fails open.
  assert.equal(delegationDenialReason({ agent: plainAgent, toolName: 'subagent', args: { provider: 'a', model: 'b' }, modelSelection: service(undefined) }), undefined)
  const throwing = { allowedRoutes: () => { throw new Error('unreadable') }, defaultRoute: () => { throw new Error('unreadable') } }
  assert.equal(delegationDenialReason({ agent: plainAgent, toolName: 'subagent', args: { provider: 'a', model: 'b' }, modelSelection: throwing }), undefined)
  // A service without the allowedRoutes seam also fails open.
  assert.equal(delegationDenialReason({ agent: plainAgent, toolName: 'subagent', args: { provider: 'a', model: 'b' }, modelSelection: {} }), undefined)
  // Unknown (non-delegation) tools are untouched even with a live allowlist.
  assert.equal(delegationDenialReason({ agent: plainAgent, toolName: 'write', args: {}, modelSelection: service(ALLOWED) }), undefined)
  // A complete pair still faces the allowlist even when the probe sees no route fields.
  assert.equal(delegationDenialReason({ agent: plainAgent, toolName: 'subagent', args: { provider: 'unigate', model: 'uniPro' }, modelSelection: service(ALLOWED), probe: () => false }), undefined)
  const invisible = delegationDenialReason({ agent: plainAgent, toolName: 'subagent', args: { provider: 'a', model: 'b' }, modelSelection: service(ALLOWED), probe: () => false })
  assert.ok(typeof invisible === 'string' && invisible.includes('not on the Host model-selection allowlist'))
})

/** Build a ctx around installSubagentRoutes that exposes the installed guard. */
function installGuard(serviceValue, warn) {
  let guardFn
  const ctx = {
    tools: { guard(fn) { guardFn = fn; return () => {} }, get() { return undefined } },
    get(name) { return name === 'subagentModelSelection' ? serviceValue : undefined },
    logger: { warn },
  }
  const dispose = installSubagentRoutes(ctx, {})
  return { dispose, run: execution => guardFn(execution) }
}

test('installSubagentRoutes warns once when delegations run without the live service', () => {
  const warnings = []
  const { run } = installGuard(undefined, message => warnings.push(message))
  assert.equal(run({ name: 'subagent', agent: plainAgent, arguments: { provider: 'a', model: 'b' } }), undefined)
  assert.equal(run({ name: 'subagent', agent: plainAgent, arguments: {} }), undefined)
  assert.equal(run({ name: 'write', agent: plainAgent, arguments: {} }), undefined)
  assert.equal(warnings.length, 1)
  assert.ok(warnings[0].includes('subagentModelSelection'))
  // The warning is guarded: a throwing logger never breaks the guard.
  const throwing = installGuard(undefined, () => { throw new Error('logger down') })
  assert.equal(throwing.run({ name: 'subagent_fork', agent: plainAgent, arguments: {} }), undefined)
})

test('installSubagentRoutes stays quiet and enforces when the live service is present', () => {
  const warnings = []
  const { run } = installGuard(service(ALLOWED), message => warnings.push(message))
  assert.equal(run({ name: 'subagent', agent: plainAgent, arguments: { provider: 'unigate', model: 'uniPro' } }), undefined)
  const denied = run({ name: 'subagent', agent: plainAgent, arguments: { provider: 'unigate', model: 'other' } })
  assert.ok(typeof denied === 'string' && denied.includes('not on the Host model-selection allowlist'))
  assert.equal(warnings.length, 0)
})
