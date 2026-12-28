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

/** Strip YAML comments (full-line and trailing) while skipping quoted text. */
function stripComment(line) {
  let quote = ''
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (quote !== '') {
      if (char === quote) quote = ''
      continue
    }
    if (char === "'" || char === '"') { quote = char; continue }
    if (char === '#') return line.slice(0, index)
  }
  return line
}
const ymlLines = yml.split('\n').map(stripComment)
// Comment lines describe past regressions; only composed keys and rows are checked.
const ymlCode = ymlLines.join('\n')

/** The lines of one `- id: <id>` row, ending at the next row at the same or a shallower indent. */
function rowOf(lines, id) {
  const pattern = new RegExp('^\\s*- id:\\s*' + id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$')
  const start = lines.findIndex(line => pattern.test(line))
  if (start < 0) return ''
  const indent = lines[start].match(/^\s*/)[0].length
  let end = lines.length
  for (let index = start + 1; index < lines.length; index += 1) {
    const match = /^(\s*)- id:/.exec(lines[index])
    if (match !== null && match[1].length <= indent) { end = index; break }
  }
  return lines.slice(start, end).join('\n')
}
const row = id => rowOf(ymlLines, id)

function pagedPatternsOf(id) {
  const match = /^\s*pagedToolPatterns:\s*\[([^\]]*)\]\s*$/m.exec(row(id))
  assert.notEqual(match, null, id + ' pagedToolPatterns')
  return match[1].split(',').map(entry => entry.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)
}

function idleStepsOf(id) {
  const match = /^\s*idleReclaimSteps:\s*(\d+)\s*$/m.exec(row(id))
  assert.notEqual(match, null, id + ' idleReclaimSteps')
  return Number(match[1])
}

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

test('the PTC registry row pins the program budget to explicit fixed numbers', () => {
  const registry = row('tool-registry-ptc')
  assert.match(registry, /^\s*maxSubCallsPerMinute:\s*1024\s*$/m)
  assert.match(registry, /^\s*maxParallelSubCalls:\s*10\s*$/m)
})

test('preset composition mounts the generic progress and time rows and the DSH-standard pruner thresholds', () => {
  for (const [id, name] of [
    ['progress-updates', '@deepseek-ai/dsh-progress-updates'],
    ['time-context', '@deepseek-ai/dsh-time-context'],
  ]) {
    const block = row(id)
    assert.match(block, new RegExp("^\\s*name:\\s*'" + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "'\\s*$", 'm'), id)
    assert.equal(/^\s*disabled:\s*true\s*$/m.test(block), false, id + ' is not disabled')
  }
  const pruner = row('tool-result-pruner')
  assert.match(pruner, /^\s*thresholdChars:\s*8192\s*$/m)
  assert.match(pruner, /^\s*headChars:\s*4096\s*$/m)
  assert.match(pruner, /^\s*tailChars:\s*1024\s*$/m)
})

test('the paged tool rows agree on pagedToolPatterns and idleReclaimSteps', () => {
  const ids = ['tool-catalog', 'working-context', 'tool-activate']
  const patterns = ids.map(pagedPatternsOf)
  assert.deepEqual(patterns[1], patterns[0], 'working-context patterns match tool-catalog')
  assert.deepEqual(patterns[2], patterns[0], 'tool-activate patterns match tool-catalog')
  assert.deepEqual(patterns[0], ['mcp__*', 'browser_*', 'task_board_*', 'team_*', 'squad*', 'ui_*', 'ssh_*'])
  assert.deepEqual(ids.map(idleStepsOf), [0, 0, 0])
})

test('row-scoped value assertions reject inline-comment decoys and later rows', () => {
  const decoy = [
    '- id: tool-result-pruner',
    '  config:',
    '    thresholdChars: 4096 # was thresholdChars: 8192',
    '    headChars: 2048 # was headChars: 4096',
    '- id: later-row',
    '    thresholdChars: 8192',
  ].map(stripComment)
  const pruner = rowOf(decoy, 'tool-result-pruner')
  assert.equal(/^\s*thresholdChars:\s*8192\s*$/m.test(pruner), false)
  assert.equal(/^\s*headChars:\s*4096\s*$/m.test(pruner), false)
  assert.equal(/^\s*thresholdChars:\s*4096\s*$/m.test(pruner), true)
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
