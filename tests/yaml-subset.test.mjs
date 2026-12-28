// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/**
 * Behaviour tests for the zero-dependency YAML-subset parser split out of
 * lib/index.js (lib/yaml-subset.js): the !!js single-line rule rejects a
 * block scalar indicator instead of passing it through as a JS expression.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CompositionError, readCompositionRows, readPresetDefinition, readYaml } from '../lib/yaml-subset.js'

test('a single-line !!js expression parses to a JS expression value', () => {
  const rows = readCompositionRows("- id: guard\n  name: './guard.mjs'\n  disabled: !!js process.platform === 'win32'\n", '.')
  assert.deepEqual(rows[0].disabled, { __jsExpr: "process.platform === 'win32'" })
})

test('a !!js block scalar indicator is rejected as not single-line', () => {
  for (const indicator of ['|', '|-', '>', '>-']) {
    const text = "- id: guard\n  name: './guard.mjs'\n  config:\n    disabled: !!js " + indicator + '\n'
    assert.throws(() => readCompositionRows(text, '.'), (error) => {
      assert.ok(error instanceof CompositionError)
      assert.match(error.message, /!!js accepts only a single-line expression, not a block scalar indicator: !!js /)
      return true
    })
  }
})

test('an empty !!js expression still fails closed', () => {
  assert.throws(() => readCompositionRows("- id: guard\n  name: './guard.mjs'\n  disabled: !!js\n", '.'), /!!js requires an expression/)
})

test('readPresetDefinition reads a preset directory without host dependencies', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'octavia-yaml-subset-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'preset.yml'), 'name: Test Preset\ndescription: A test preset.\norder: 6\n', 'utf8')
  writeFileSync(join(dir, 'agent.cordis.yml'), "- id: guard\n  name: './guard.mjs'\n", 'utf8')
  const definition = readPresetDefinition('test', dir)
  assert.equal(definition.id, 'test')
  assert.equal(definition.name, 'Test Preset')
  assert.equal(definition.order, 6)
  assert.ok(definition.plugins[0].name.startsWith('file://'))
  assert.ok(definition.plugins[0].name.endsWith('/guard.mjs'))
  assert.deepEqual(readYaml('- a\n- b\n'), ['a', 'b'])
})
