// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/**
 * Rule-text anchors: the dispatcher rule headings, persona prefixes, hard
 * limits and identity that the prompt assembly relies on, plus the
 * withDispatcherRules composition in minimal-prompt. The anchor lists come
 * from the checker itself so the two can never drift apart.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { DISPATCHER_RULES, DISPATCHER_RULES_APPENDIX, DISPATCHER_RULES_WITH_APPENDIX } from '../presets/octavia/dispatcher-rules.mjs'
import { DISPATCHER_RULES_HEADING, FILE_TOUCH_TOOL_NAMES, PERSONA_SECTION_NAMES, isMcpOnDemandToolsSection, resolveDshHome, withDispatcherRules } from '../presets/octavia/minimal-prompt.mjs'
import { HARD_CONSTRAINTS, PREAMBLE_MARKERS, SECTION_HEADINGS, findMissingAnchors } from '../scripts/check-dispatcher-rules.mjs'

test('dispatcher rules keep every named section heading in order', () => {
  const headings = DISPATCHER_RULES.split('\n').filter(line => line.startsWith('## '))
  assert.deepEqual(headings, SECTION_HEADINGS)
})

test('dispatcher rules with appendix keep the same heading set', () => {
  const headings = DISPATCHER_RULES_WITH_APPENDIX.split('\n').filter(line => line.startsWith('## '))
  assert.deepEqual(headings, SECTION_HEADINGS)
})

test('dispatcher rules carry the persona preamble markers', () => {
  for (const marker of PREAMBLE_MARKERS) {
    assert.ok(DISPATCHER_RULES.includes(marker), "missing preamble marker " + marker)
  }
})

test('R7 carries the fact register anchor line', () => {
  const start = DISPATCHER_RULES.indexOf('## R7')
  const end = DISPATCHER_RULES.indexOf('## R8')
  assert.ok(start >= 0 && end > start, "R7 section not found")
  const r7 = DISPATCHER_RULES.slice(start, end)
  assert.ok(r7.includes('[事实登记簿]'), 'missing [事实登记簿] line in R7')
  assert.ok(r7.includes('fact_register'), 'missing fact_register in R7')
})

test('dispatcher rules keep the hard numeric constraints', () => {
  for (const text of HARD_CONSTRAINTS) {
    assert.ok(DISPATCHER_RULES.includes(text), "missing hard constraint " + text)
  }
})

test('rules with appendix equal rules plus newline plus appendix', () => {
  assert.equal(DISPATCHER_RULES_WITH_APPENDIX, DISPATCHER_RULES + '\n' + DISPATCHER_RULES_APPENDIX)
})

const BASE = 'BASE PROMPT'

test('withDispatcherRules appends the heading and the full rules to a plain persona', () => {
  const result = withDispatcherRules(BASE)
  assert.ok(result.startsWith(BASE))
  assert.ok(result.includes('## Dispatcher rules (a mode-level append)'))
  assert.equal(result, BASE + DISPATCHER_RULES_HEADING + DISPATCHER_RULES_WITH_APPENDIX)
})

test('withDispatcherRules appends only the appendix when the rules are already present', () => {
  const base = BASE + "\n" + DISPATCHER_RULES
  const result = withDispatcherRules(base)
  assert.equal(result, base + "\n" + DISPATCHER_RULES_APPENDIX)
  assert.equal(result.includes(DISPATCHER_RULES_HEADING), false)
  assert.equal(result.split(DISPATCHER_RULES_APPENDIX).length - 1, 1)
})

test('withDispatcherRules returns the text unchanged when the composed rules are present', () => {
  const base = BASE + "\n" + DISPATCHER_RULES_WITH_APPENDIX
  assert.equal(withDispatcherRules(base), base)
})

test('withDispatcherRules is idempotent', () => {
  const once = withDispatcherRules(BASE)
  assert.equal(withDispatcherRules(once), once)
})

test('isMcpOnDemandToolsSection matches only mcp scoped tool catalogs', () => {
  assert.equal(isMcpOnDemandToolsSection('mcp:server-1:tools'), true)
  assert.equal(isMcpOnDemandToolsSection('mcp:server:tools:extra'), false)
  assert.equal(isMcpOnDemandToolsSection('tools:mcp:tools'), false)
  assert.equal(isMcpOnDemandToolsSection('mcp:tools'), false)
  assert.equal(isMcpOnDemandToolsSection(undefined), false)
})

test('persona section names list the newest spelling first', () => {
  assert.equal(PERSONA_SECTION_NAMES[0], 'deployment:persona-prefix')
  assert.equal(PERSONA_SECTION_NAMES.includes("persona"), true)
})

test('file touch tool names cover the editing tools only', () => {
  for (const name of ['read', 'write', 'edit', 'apply_patch', 'str_replace_editor']) {
    assert.equal(FILE_TOUCH_TOOL_NAMES.has(name), true, name)
  }
  assert.equal(FILE_TOUCH_TOOL_NAMES.has('subagent'), false)
})

test('resolveDshHome honors the DSH_HOME value of the given env', () => {
  assert.equal(resolveDshHome({ DSH_HOME: 'D:\\custom-dsh-home' }), resolve('D:\\custom-dsh-home'))
})

test('the anchor checker reports no missing anchors for the live rules', () => {
  assert.deepEqual(findMissingAnchors(DISPATCHER_RULES_WITH_APPENDIX), [])
})

test('the anchor checker names a deleted reviewer-brief clause', () => {
  const broken = DISPATCHER_RULES_WITH_APPENDIX.replace('限 diff 范围（不假设未改动部分的问题）、写死维度清单（正确性/边界/规格，不评风格）与', '')
  assert.notEqual(broken, DISPATCHER_RULES_WITH_APPENDIX)
  const missing = findMissingAnchors(broken)
  assert.ok(missing.some(item => item.includes('限 diff 范围')), JSON.stringify(missing))
  assert.ok(missing.some(item => item.includes('写死维度清单')), JSON.stringify(missing))
})
