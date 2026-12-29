// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/**
 * DSH 0.4.0-rc.1 cleanup guards (J10: behaviour-level assertions). The preset
 * composition is parsed with the repo's own YAML-subset parser and asserted
 * as data, not matched as source text; the client module is loaded through
 * the same __ModuleLoader__ shim the browser uses so `inject` is read from
 * the real export. The only source-text check left is the host half, which
 * cannot be imported in the zero-dependency test job (it needs schemastery).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readYaml } from '../lib/yaml-subset.js'
import { CURATED_TOOL_SUMMARIES } from '../presets/octavia/tool-catalog.mjs'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const rows = readYaml(readFileSync(resolve(root, 'presets/octavia/agent.cordis.yml'), 'utf8'))
assert.ok(Array.isArray(rows), 'agent.cordis.yml parses to a list of rows')

/** Flatten top-level rows and group children into one list. */
function flatten(list, out = []) {
  for (const row of list) {
    out.push(row)
    if (row?.group === true && Array.isArray(row.config)) flatten(row.config, out)
  }
  return out
}
const allRows = flatten(rows)
const rowById = (id) => allRows.find((row) => row?.id === id)
const configOf = (id) => {
  const row = rowById(id)
  assert.ok(row !== undefined, 'row ' + id + ' exists')
  return row.config
}

test('preset composition carries no rows from the retired workflow/Ralph engine', () => {
  const retiredNames = /dsh-workflow|dsh-tool-workflow|dsh-tool-ralph|workflowEngine|\bralph\b/i
  for (const row of allRows) {
    assert.equal(retiredNames.test(String(row.id ?? '')), false, 'retired id: ' + row.id)
    assert.equal(retiredNames.test(String(row.name ?? '')), false, 'retired name: ' + row.name)
  }
  for (const row of rows) {
    const config = row.config
    if (config !== null && typeof config === 'object' && !Array.isArray(config)) {
      assert.equal('workflowEngine' in config, false, 'workflowEngine config on ' + row.id)
    }
  }
})

test('preset composition carries no subagent config keys absent from the DSH 0.4.0 schema', () => {
  for (const id of ['tool-subagent', 'tool-subagent-fork']) {
    const config = configOf(id)
    for (const key of ['backgroundMode', 'enableRunInBackground']) {
      assert.equal(key in config, false, id + ' must not carry ' + key)
    }
  }
})

test('preset composition keeps the rows the octavia preset relies on', () => {
  const expected = {
    'tool-subagent': '@deepseek-ai/dsh-tool-subagent',
    'tool-registry-ptc': '@deepseek-ai/dsh-tool-registry-ptc',
    'plan-mode': '@deepseek-ai/dsh-plan-mode',
    'compaction-basic': '@deepseek-ai/dsh-compaction-basic',
    'dispatch-guard': './dispatch-guard.mjs',
  }
  for (const [id, name] of Object.entries(expected)) {
    assert.equal(rowById(id)?.name, name, id + ' row name')
  }
})

test('the PTC registry row pins the program budget to explicit fixed numbers', () => {
  const config = configOf('tool-registry-ptc')
  assert.equal(config.maxSubCallsPerMinute, 1024)
  assert.equal(config.maxParallelSubCalls, 10)
})

test('preset composition mounts the generic progress and time rows and the DSH-standard pruner thresholds', () => {
  for (const [id, name] of [
    ['progress-updates', '@deepseek-ai/dsh-progress-updates'],
    ['time-context', '@deepseek-ai/dsh-time-context'],
  ]) {
    const row = rowById(id)
    assert.equal(row?.name, name, id + ' name')
    assert.notEqual(row.disabled, true, id + ' is not disabled')
  }
  const pruner = configOf('tool-result-pruner')
  assert.equal(pruner.thresholdChars, 8192)
  assert.equal(pruner.headChars, 4096)
  assert.equal(pruner.tailChars, 1024)
})

test('the paged tool rows agree on pagedToolPatterns and idleReclaimSteps', () => {
  const ids = ['tool-catalog', 'working-context', 'tool-activate']
  const patterns = ids.map((id) => configOf(id).pagedToolPatterns)
  assert.deepEqual(patterns[1], patterns[0], 'working-context patterns match tool-catalog')
  assert.deepEqual(patterns[2], patterns[0], 'tool-activate patterns match tool-catalog')
  assert.deepEqual(patterns[0], ['mcp__*', 'browser_*', 'task_board_*', 'team_*', 'squad*', 'ui_*', 'ssh_*'])
  assert.deepEqual(ids.map((id) => configOf(id).idleReclaimSteps), [0, 0, 0])
})

test('parsed YAML ignores inline-comment decoys and later rows', () => {
  const decoy = [
    '- id: tool-result-pruner',
    '  config:',
    '    thresholdChars: 4096 # was thresholdChars: 8192',
    '    headChars: 2048 # was headChars: 4096',
    '- id: later-row',
    '  config:',
    '    thresholdChars: 8192',
  ].join('\n')
  const parsed = readYaml(decoy)
  assert.equal(parsed[0].config.thresholdChars, 4096)
  assert.equal(parsed[0].config.headChars, 2048)
  assert.equal(parsed[1].config.thresholdChars, 8192, 'the later row is a separate row')
})

test('preset composition bundles the frontend-evidence skill row with its skill file', () => {
  assert.equal(rowById('frontend-evidence-skill')?.name, './frontend-evidence-skill.mjs')
  const skill = readFileSync(resolve(root, 'presets/octavia/skills/frontend-evidence/SKILL.md'), 'utf8')
  assert.ok(skill.startsWith('---\nname: frontend-evidence\n'), 'skill frontmatter names the skill')
})

test('client inject uses the colon form of the associated remote service key', () => {
  let definition
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window')
  const previousWindow = globalThis.window
  globalThis.window = { __ModuleLoader__: { load(def) { definition = def } } }
  try {
    new Function(readFileSync(resolve(root, 'lib/client.js'), 'utf8'))()
  } finally {
    if (hadWindow) globalThis.window = previousWindow
    else delete globalThis.window
  }
  assert.ok(definition !== undefined, 'lib/client.js registers with __ModuleLoader__')
  const mod = definition.factory(() => ({}))
  assert.ok(Array.isArray(mod.inject), 'client exports an inject list')
  assert.ok(mod.inject.includes('remote:agentPresets'), 'inject carries remote:agentPresets')
  assert.equal(mod.inject.includes('remote.agentPresets'), false, 'inject uses the colon key only')
})

test('the tool catalog drops the retired ralph summary', () => {
  assert.equal(CURATED_TOOL_SUMMARIES.has('ralph'), false)
})

test('the preset declaration no longer shims retired orchestration packages (host half, source-level: needs schemastery to import)', () => {
  const host = readFileSync(resolve(root, 'lib/index.js'), 'utf8')
  for (const symbol of ['omitUnavailablePresetRows', 'OPTIONAL_ORCHESTRATION_PACKAGES', 'hostPackageAvailable', 'createRequire']) {
    assert.equal(host.includes(symbol), false, symbol)
  }
})
