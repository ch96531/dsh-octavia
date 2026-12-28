// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/**
 * DSH 0.4.0-rc.1 cleanup guards: the preset must not carry rows or config
 * keys the host removed, the tool catalog must not keep retired tool
 * summaries, the host half must not keep the retired-orchestration shim,
 * and the client inject key must use the colon form for the associated
 * remote service.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CURATED_TOOL_SUMMARIES } from '../presets/octavia/tool-catalog.mjs'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const yml = readFileSync(resolve(root, 'presets/octavia/agent.cordis.yml'), 'utf8')
// Comment lines describe past regressions; only composed keys and rows are checked.
const ymlCode = yml.split('\n').filter(line => !/^\s*#/.test(line)).join('\n')
const client = readFileSync(resolve(root, 'lib/client.js'), 'utf8')
const host = readFileSync(resolve(root, 'lib/index.js'), 'utf8')

test('preset composition carries no rows from the retired workflow/Ralph engine', () => {
  for (const retired of ['dsh-workflow-ptc', 'dsh-tool-workflow', 'dsh-tool-ralph']) {
    assert.equal(ymlCode.includes(retired), false, retired)
  }
  assert.equal(/^\s*workflowEngine\s*:/m.test(ymlCode), false)
})

test('preset composition carries no config keys absent from the DSH 0.4.0 subagent schema', () => {
  for (const key of ['backgroundMode', 'enableRunInBackground']) {
    assert.equal(new RegExp('^\\s*' + key + '\\s*:', 'm').test(ymlCode), false, key)
  }
})

const rowNames = new Set(ymlCode.split('\n')
  .map(line => /^\s*name:\s*['"]?(.+?)['"]?\s*$/.exec(line))
  .filter(match => match !== null)
  .map(match => match[1]))

test('preset composition keeps the rows the octavia preset relies on', () => {
  for (const row of ['@deepseek-ai/dsh-tool-subagent', '@deepseek-ai/dsh-tool-registry-ptc', '@deepseek-ai/dsh-plan-mode', '@deepseek-ai/dsh-compaction-basic', './dispatch-guard.mjs']) {
    assert.ok(rowNames.has(row), row)
  }
})

test('preset composition bundles the frontend-evidence skill row with its skill file', () => {
  assert.ok(rowNames.has('./frontend-evidence-skill.mjs'), './frontend-evidence-skill.mjs')
  const skill = readFileSync(resolve(root, 'presets/octavia/skills/frontend-evidence/SKILL.md'), 'utf8')
  assert.ok(skill.startsWith('---\nname: frontend-evidence\n'), 'skill frontmatter names the skill')
})

test('client inject uses the colon form of the associated remote service key', () => {
  assert.ok(/[\'"]remote:agentPresets[\'"]/.test(client))
  assert.equal(/[\'"]remote\.agentPresets[\'"]/.test(client), false)
})

test('the tool catalog drops the retired ralph summary', () => {
  assert.equal(CURATED_TOOL_SUMMARIES.has('ralph'), false)
})

test('the preset declaration no longer shims retired orchestration packages', () => {
  for (const symbol of ['omitUnavailablePresetRows', 'OPTIONAL_ORCHESTRATION_PACKAGES', 'hostPackageAvailable', 'createRequire']) {
    assert.equal(host.includes(symbol), false, symbol)
  }
})
