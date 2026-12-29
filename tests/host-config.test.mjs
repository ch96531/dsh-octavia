// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/**
 * H3: the host settings contract. Runs with zero dependencies — lib/index.js
 * pulls @deepseek-ai/schemastery, which the test job does not install — so the
 * schema wiring is checked through a recording fake `z` and the value guard
 * through resolveConfig itself.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_CONFIG, createConfigSchema, resolveConfig, validateResolvedConfig } from '../lib/host-config.js'

function recordingZ() {
  const calls = []
  const chain = (name, args) => {
    const record = { name, args, methods: [] }
    const api = {
      default(value) { record.methods.push(['default', value]); return api },
      volatile() { record.methods.push(['volatile']); return api },
      deprecated() { record.methods.push(['deprecated']); return api },
      hidden() { record.methods.push(['hidden']); return api },
    }
    record.api = api
    api.name = name
    api.methods = record.methods
    calls.push(record)
    return api
  }
  const z = {
    boolean: (...args) => chain('boolean', args),
    string: (...args) => chain('string', args),
    number: (...args) => chain('number', args),
    natural: (...args) => chain('natural', args),
    union: (...args) => chain('union', args),
    transform: (...args) => chain('transform', args),
    object(shape) { calls.push({ name: 'object', shape }); return { shape } },
  }
  return { z, calls }
}

test('H3: idleReclaimSteps uses the integer-only schema constructor (z.natural), not z.number', () => {
  const { z } = recordingZ()
  const schema = createConfigSchema(z)
  const field = schema.shape.idleReclaimSteps
  assert.equal(field.name, 'natural')
  assert.deepEqual(field.methods.map(([method]) => method), ['default', 'volatile'])
  assert.deepEqual(field.methods[0][1], 0)
})

test('H3: resolveConfig rejects fractional or negative idleReclaimSteps before the rows see it', () => {
  assert.throws(() => resolveConfig({ idleReclaimSteps: 1.5 }), /idleReclaimSteps must be an integer/)
  assert.throws(() => resolveConfig({ idleReclaimSteps: -1 }), /idleReclaimSteps must be an integer/)
  assert.throws(() => resolveConfig({ idleReclaimSteps: '2' }), /idleReclaimSteps must be an integer/)
  assert.throws(() => validateResolvedConfig({ ...DEFAULT_CONFIG, idleReclaimSteps: 0.5 }), /idleReclaimSteps/)
})

test('H3: resolveConfig accepts integers, reads volatile refs and keeps the legacy "both" mapping', () => {
  assert.equal(resolveConfig({ idleReclaimSteps: 2 }).idleReclaimSteps, 2)
  assert.equal(resolveConfig({}).idleReclaimSteps, DEFAULT_CONFIG.idleReclaimSteps)
  assert.equal(resolveConfig({ idleReclaimSteps: { get: () => 3 } }).idleReclaimSteps, 3)
  assert.equal(resolveConfig({ presentation: 'both' }).presentation, 'ptc')
  assert.equal(resolveConfig({ presentation: 'native' }).presentation, 'native')
})

