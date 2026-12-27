// SPDX-License-Identifier: LicenseRef-MITNC-1.0
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_EXPLICIT_TOOLS,
  DEFAULT_INHERIT_TOOLS,
  authorizedRoutesText,
  delegationDenialReason,
  delegationModeOf,
  inheritedRouteOf,
  namedRouteOf,
  parseAllowedRoutes,
  routesInclude,
  unauthorizedReason,
} from '../presets/octavia/subagent-routes.mjs'

const ALLOWED = [{ provider: 'unigate', model: 'uniPro' }]
const plainAgent = { session: { header: { origin: 'user' } } }
/** Fake model-selection service with the given allowlist and default child route. */
function service(routes, defaultRoute) {
  return { allowedRoutes: () => routes, defaultRoute: () => defaultRoute }
}

test('parseAllowedRoutes reads provider and model pairs', () => {
  assert.deepEqual(parseAllowedRoutes({ allowedModels: ALLOWED }), ALLOWED)
  assert.deepEqual(parseAllowedRoutes({ allowedModels: [{ provider: 'a', model: 'b' }, { provider: 'c', model: 'd' }] }),
    [{ provider: 'a', model: 'b' }, { provider: 'c', model: 'd' }])
  assert.deepEqual(parseAllowedRoutes({ allowedModels: [] }), [])
})

test('parseAllowedRoutes rejects incomplete or unusable payloads', () => {
  assert.equal(parseAllowedRoutes({ allowedModels: [{ provider: 'unigate' }] }), undefined)
  assert.equal(parseAllowedRoutes({ allowedModels: [{ model: 'uniPro' }] }), undefined)
  assert.equal(parseAllowedRoutes({ allowedModels: [{ provider: '', model: 'uniPro' }] }), undefined)
  assert.equal(parseAllowedRoutes({ allowedModels: [null] }), undefined)
  assert.equal(parseAllowedRoutes({ allowedModels: 'unigate/uniPro' }), undefined)
  assert.equal(parseAllowedRoutes(undefined), undefined)
  assert.equal(parseAllowedRoutes(null), undefined)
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

test('authorizedRoutesText describes the allowlist and its absence', () => {
  assert.equal(authorizedRoutesText(ALLOWED), '"unigate/uniPro"')
  assert.equal(authorizedRoutesText([{ provider: 'a', model: 'b' }, { provider: 'c', model: 'd' }]), '"a/b", "c/d"')
  assert.equal(authorizedRoutesText([]), 'no route is authorized (the Session allowlist is empty)')
})

test('unauthorizedReason names the selected route and the authorized ones', () => {
  const reason = unauthorizedReason('subagent', 'unigate', 'other', ALLOWED)
  assert.ok(reason.startsWith('subagent model selection:'))
  assert.ok(reason.includes('"unigate/other"'))
  assert.ok(reason.includes('not on the Session allowlist'))
  assert.ok(reason.includes('"unigate/uniPro"'))
})

test('delegationDenialReason allows an authorized route and denies an unauthorized one', () => {
  const base = { agent: plainAgent, toolName: 'subagent', modelSelection: service(ALLOWED), sessions: {} }
  assert.equal(delegationDenialReason({ ...base, args: { provider: 'unigate', model: 'uniPro' } }), undefined)
  const reason = delegationDenialReason({ ...base, args: { provider: 'unigate', model: 'other' } })
  assert.ok(typeof reason === 'string' && reason.startsWith('subagent model selection:'))
})

test('delegationDenialReason refuses half a route pair and re-routing through the fork tool', () => {
  const base = { agent: plainAgent, modelSelection: service(ALLOWED), sessions: {} }
  const half = delegationDenialReason({ ...base, toolName: 'subagent', args: { provider: 'unigate' } })
  assert.ok(typeof half === 'string' && half.includes('names only provider'))
  const fork = delegationDenialReason({ ...base, toolName: 'subagent_fork', args: { provider: 'unigate', model: 'uniPro' } })
  assert.ok(typeof fork === 'string' && fork.includes('has no provider/model fields'))
})

test('delegationDenialReason honors an authorized inherited route and an authorized default route', () => {
  const inheritedAgent = {
    session: {
      header: { origin: 'user' },
      requestHeader: () => ({ config: { provider: 'unigate', model: 'uniPro' } }),
    },
  }
  assert.deepEqual(inheritedRouteOf(inheritedAgent), { provider: 'unigate', model: 'uniPro', reasoningEffort: undefined })
  assert.equal(delegationDenialReason({ agent: inheritedAgent, toolName: 'subagent_fork', args: {}, modelSelection: service(ALLOWED), sessions: {} }), undefined)
  assert.equal(delegationDenialReason({ agent: plainAgent, toolName: 'subagent', args: {}, modelSelection: service(ALLOWED, { provider: 'unigate', model: 'uniPro' }), sessions: {} }), undefined)
  const noDefault = delegationDenialReason({ agent: plainAgent, toolName: 'subagent', args: {}, modelSelection: service(ALLOWED, { provider: 'x', model: 'y' }), sessions: {} })
  assert.ok(typeof noDefault === 'string' && noDefault.includes('names no provider or model'))
})

test('delegationDenialReason fails open without an allowlist and for unknown delegation tools', () => {
  assert.equal(delegationDenialReason({ agent: plainAgent, toolName: 'subagent', args: { provider: 'a', model: 'b' }, modelSelection: service(undefined), sessions: {} }), undefined)
  // A complete pair still faces the allowlist even when the probe sees no route fields.
  assert.equal(delegationDenialReason({ agent: plainAgent, toolName: 'subagent', args: { provider: 'unigate', model: 'uniPro' }, modelSelection: service(ALLOWED), sessions: {}, probe: () => false }), undefined)
  const invisible = delegationDenialReason({ agent: plainAgent, toolName: 'subagent', args: { provider: 'a', model: 'b' }, modelSelection: service(ALLOWED), sessions: {}, probe: () => false })
  assert.ok(typeof invisible === 'string' && invisible.includes('not on the Session allowlist'))
  assert.equal(delegationDenialReason({ agent: plainAgent, toolName: 'write', args: {}, modelSelection: service(ALLOWED), sessions: {} }), undefined)
})
