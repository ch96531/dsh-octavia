// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/**
 * Rule-text anchors: the dispatcher rule headings, persona prefixes, hard
 * limits, section-scoped anchors and Windows appendix markers that the prompt
 * assembly relies on, plus the withDispatcherRules composition in
 * minimal-prompt. The anchor lists come from the checker itself so the two
 * can never drift apart.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { DISPATCHER_RULES, DISPATCHER_RULES_APPENDIX, DISPATCHER_RULES_WITH_APPENDIX } from '../presets/octavia/dispatcher-rules.mjs'
import { DISPATCHER_RULES_HEADING, FILE_TOUCH_TOOL_NAMES, PERSONA_SECTION_NAMES, PROGRESS_UPDATES_SECTION_NAME, apply as applyMinimalPrompt, isMcpOnDemandToolsSection, resolveDshHome, withDispatcherRules } from '../presets/octavia/minimal-prompt.mjs'
import { readFileSync } from 'node:fs'
import { APPENDIX_MARKERS, HARD_CONSTRAINTS, PREAMBLE_MARKERS, SECTION_ANCHORS, SECTION_HEADINGS, findMissingAnchors } from '../scripts/check-dispatcher-rules.mjs'

// J9: an independent snapshot of the required anchors. The checker's own lists
// are mutable, so a rule clause deleted together with its marker there would
// otherwise keep every check green; this fixture is edited only on purpose.
const SNAPSHOT = JSON.parse(readFileSync(new URL('./dispatcher-anchors.snapshot.json', import.meta.url), 'utf8'))
function sectionText(first, second) {
  const start = DISPATCHER_RULES_WITH_APPENDIX.indexOf(first)
  if (start < 0) return undefined
  const end = DISPATCHER_RULES_WITH_APPENDIX.indexOf(second, start + first.length)
  if (end > start) return DISPATCHER_RULES_WITH_APPENDIX.slice(start, end)
  return second === '[Windows 本机附则]' ? DISPATCHER_RULES_WITH_APPENDIX.slice(start) : undefined
}

test('J9: the live rules carry every anchor in the independent snapshot', () => {
  const headings = DISPATCHER_RULES.split('\n').filter(line => line.startsWith('## '))
  assert.deepEqual(headings, SNAPSHOT.headings)
  for (const marker of SNAPSHOT.preamble) assert.ok(DISPATCHER_RULES.includes(marker), 'preamble marker missing: ' + marker)
  for (const marker of SNAPSHOT.hardConstraints) assert.ok(DISPATCHER_RULES.includes(marker), 'hard constraint missing: ' + marker)
  const boundaries = [...SNAPSHOT.headings.map(h => h.split(' ').slice(0, 2).join(' ')), '[Windows 本机附则]']
  for (const section of SNAPSHOT.sectionAnchors) {
    const index = boundaries.indexOf(section.first)
    assert.ok(index >= 0, 'unknown section in snapshot: ' + section.first)
    const body = sectionText(section.first, boundaries[index + 1])
    assert.ok(body !== undefined, 'section not found in the rules: ' + section.first)
    for (const marker of section.markers) {
      assert.ok(body.includes(marker), section.first + ' is missing snapshot anchor: ' + marker)
    }
  }
  const appendixStart = DISPATCHER_RULES_WITH_APPENDIX.indexOf(SNAPSHOT.appendix[0])
  assert.ok(appendixStart >= 0, 'appendix heading missing')
  const appendix = DISPATCHER_RULES_WITH_APPENDIX.slice(appendixStart)
  for (const marker of SNAPSHOT.appendix) assert.ok(appendix.includes(marker), 'appendix marker missing: ' + marker)
})

test('J9: the checker lists still cover the independent snapshot', () => {
  assert.deepEqual(SECTION_HEADINGS, SNAPSHOT.headings)
  for (const marker of SNAPSHOT.preamble) assert.ok(PREAMBLE_MARKERS.includes(marker), 'checker dropped preamble marker: ' + marker)
  for (const marker of SNAPSHOT.hardConstraints) assert.ok(HARD_CONSTRAINTS.includes(marker), 'checker dropped hard constraint: ' + marker)
  for (const section of SNAPSHOT.sectionAnchors) {
    const live = SECTION_ANCHORS.find(candidate => candidate.first === section.first)
    assert.ok(live !== undefined, 'checker dropped section group: ' + section.first)
    for (const marker of section.markers) assert.ok(live.markers.includes(marker), 'checker dropped ' + section.first + ' anchor: ' + marker)
  }
  for (const marker of SNAPSHOT.appendix) assert.ok(APPENDIX_MARKERS.includes(marker), 'checker dropped appendix marker: ' + marker)
})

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
  const broken = DISPATCHER_RULES_WITH_APPENDIX.replace('限 diff 范围（不假设未改动部分的问题）、写死维度清单与顺序（安全 > 正确性 > 边界/并发/错误处理 > 性能 > 测试覆盖，不评风格）与', '')
  assert.notEqual(broken, DISPATCHER_RULES_WITH_APPENDIX)
  const missing = findMissingAnchors(broken)
  assert.ok(missing.some(item => item.includes('限 diff 范围')), JSON.stringify(missing))
  assert.ok(missing.some(item => item.includes('写死维度清单')), JSON.stringify(missing))
})

test('the anchor checker names deleted P1 clauses in their own sections', () => {
  const cases = [
    ['## R0', '[短计划]'],
    ['## R-T', '安全 > 正确性'],
    ['## R-T', '风险等级 P0–P3：位置 file:line：问题：业务后果：建议'],
    ['## R-T', '无实质问题写「无实质问题」'],
    ['## R5', '[Where/Done/Verification]'],
    ['## R5', '[范围锁]'],
    ['## R5', '五段式：What / Where / Constraints / Done / Verification'],
    ['## R6', '[先红后绿]'],
    ['## R6', '[性能数字]'],
    ['## R6', '改动文件及原因'],
    ['## R6', '运行命令 + 退出码'],
    ['## R6', '通过失败项'],
    ['## R6', '未验证项 + 原因'],
    ['## R6', '新依赖新配置新接口'],
    ['## R6', '剩余风险与下一步'],
    ['## R5', '[前端 brief]'],
    ['## R6', '[UI 视觉证据门]'],
    ['## R6', '视觉未验证'],
    ['## R6', '环境红'],
    ['## R6', 'field 优先于 lab'],
    ['## R6', '[四层证据]'],
  ]
  for (const [section, marker] of cases) {
    const broken = DISPATCHER_RULES_WITH_APPENDIX.replace(marker, '')
    assert.notEqual(broken, DISPATCHER_RULES_WITH_APPENDIX, marker)
    const missing = findMissingAnchors(broken)
    assert.ok(missing.includes(section + ' anchor ' + marker), section + ' / ' + marker + ' -> ' + JSON.stringify(missing))
  }
})

test('every dispatcher section from R0 to R9 has its own anchor group', () => {
  assert.deepEqual(SECTION_ANCHORS.map(section => section.first), ['## R0', '## R-G', '## R1', '## R-T', '## R2', '## R3', '## R4', '## R5', '## R6', '## R-W', '## R7', '## R8', '## R9'])
  for (const section of SECTION_ANCHORS) {
    assert.ok(section.markers.length >= 2, 'too few anchors for ' + section.first)
  }
})

test('review findings carry the false-positive guard in R-T and R6', () => {
  const rT = DISPATCHER_RULES.slice(DISPATCHER_RULES.indexOf('## R-T'), DISPATCHER_RULES.indexOf('## R2'))
  for (const marker of ['触发条件是否真实可达', '证据是实测还是静态推断', '静态推断未实测的降级为「存疑」']) {
    assert.ok(rT.includes(marker), 'missing R-T false-positive guard ' + marker)
  }
  const r6 = DISPATCHER_RULES.slice(DISPATCHER_RULES.indexOf('## R6'), DISPATCHER_RULES.indexOf('## R-W'))
  for (const marker of ['[审查三态]', '确认', '存疑', '排除', '不照抄子代理的 P 级', '不转述成事实']) {
    assert.ok(r6.includes(marker), 'missing R6 triage marker ' + marker)
  }
  const cases = [
    ['## R-T', '触发条件是否真实可达'],
    ['## R-T', '静态推断未实测的降级为「存疑」'],
    ['## R6', '[审查三态]'],
    ['## R6', '不照抄子代理的 P 级'],
  ]
  for (const [section, marker] of cases) {
    const broken = DISPATCHER_RULES_WITH_APPENDIX.replace(marker, '')
    assert.notEqual(broken, DISPATCHER_RULES_WITH_APPENDIX, marker)
    const missing = findMissingAnchors(broken)
    assert.ok(missing.includes(section + ' anchor ' + marker), section + ' / ' + marker + ' -> ' + JSON.stringify(missing))
  }
})
test('appendix markers live inside the Windows appendix', () => {
  for (const marker of APPENDIX_MARKERS) {
    assert.ok(DISPATCHER_RULES_APPENDIX.includes(marker), 'missing appendix marker ' + marker)
  }
  assert.ok(APPENDIX_MARKERS.includes('[Windows 本机附则]'))
  assert.ok(APPENDIX_MARKERS.includes('cmd.exe /c winscript\\build.cmd'))
})

test('R0 anchors are scoped to the R0 section', () => {
  const broken = DISPATCHER_RULES_WITH_APPENDIX.replace('[执行经济]', '')
  assert.deepEqual(findMissingAnchors(broken), ['## R0 anchor [执行经济]'])
  const moved = broken + '\n[执行经济]'
  assert.ok(findMissingAnchors(moved).includes('## R0 anchor [执行经济]'))
})

test('the anchor checker names deleted anchors across R1 to R9 and R-W', () => {
  const cases = [
    ['## R1', '- Fan-out：'],
    ['## R2', '- [Unlisted]'],
    ['## R3', '给完整 brief，然后等证据'],
    ['## R4', '不注入自定义人格'],
    ['## R5', '[紧凑增量 brief]'],
    ['## R6', '[干净的 hand_back 不算失败]'],
    ['## R-W', '[提问] 缺决策就发一次 ask_user_question'],
    ['## R7', '[删句测试]'],
    ['## R8', '绝不做结转'],
    ['## R9', '子代理不进不出计划模式'],
  ]
  for (const [section, marker] of cases) {
    const broken = DISPATCHER_RULES_WITH_APPENDIX.replace(marker, '')
    assert.notEqual(broken, DISPATCHER_RULES_WITH_APPENDIX, marker)
    const missing = findMissingAnchors(broken)
    assert.ok(missing.includes(section + ' anchor ' + marker), section + ' / ' + marker + ' -> ' + JSON.stringify(missing))
  }
})

test('appendix markers are not satisfied by the rules body', () => {
  const marker = 'cmd.exe /c winscript\\build.cmd'
  const moved = DISPATCHER_RULES_WITH_APPENDIX.replace(marker, '').replace('## R0 · 复杂度分诊', '## R0 · 复杂度分诊\n' + marker)
  assert.notEqual(moved, DISPATCHER_RULES_WITH_APPENDIX)
  assert.deepEqual(findMissingAnchors(moved), ['appendix anchor ' + marker])
})

test('a missing appendix reports every appendix marker and leaves R9 anchors alone', () => {
  const broken = DISPATCHER_RULES_WITH_APPENDIX.replace(DISPATCHER_RULES_APPENDIX, '')
  assert.notEqual(broken, DISPATCHER_RULES_WITH_APPENDIX)
  assert.deepEqual(findMissingAnchors(broken), APPENDIX_MARKERS.map(marker => 'appendix anchor ' + marker))
})

test('the rule text does not name retired orchestration tools', () => {
  for (const retired of ['dsh-workflow-ptc', 'dsh-tool-workflow', 'dsh-tool-ralph', 'workflowEngine', 'ralph']) {
    assert.equal(DISPATCHER_RULES_WITH_APPENDIX.includes(retired), false, retired)
  }
})

test('minimal-prompt keeps the host progress-updates section while dropping unrelated sections', async () => {
  const handlers = {}
  const warnings = []
  applyMinimalPrompt({
    on(event, handler) { (handlers[event] ??= []).push(handler); return () => {} },
    logger: { warn: (...args) => warnings.push(args.join(' ')) },
  }, {})
  const sections = [
    { name: 'deployment:persona', text: 'persona text' },
    { name: PROGRESS_UPDATES_SECTION_NAME, text: 'Send the user a 1–2 sentence update before starting and at natural checkpoints.' },
    { name: 'plan:policy', text: 'plan policy' },
    { name: 'team:policy', text: 'team policy' },
    { name: 'tools:sdk', text: 'interface ToolArgsMap {}' },
    { name: 'unrelated:host-section', text: 'dropped' },
  ]
  const agent = { session: { header: { cwd: 'D:\\CodeProjectDir\\dsh-octavia' } } }
  const out = await handlers['system-prompt/assemble'][0]({}, { agent }, async () => ({ sections }))
  const names = out.sections.map(section => section.name)
  for (const expected of ['deployment:persona', 'plan:policy', 'team:policy', 'tools:sdk', PROGRESS_UPDATES_SECTION_NAME]) {
    assert.ok(names.includes(expected), 'kept ' + expected)
  }
  assert.equal(names.includes('unrelated:host-section'), false, 'unrelated section is still dropped')
  assert.deepEqual(warnings, [])
  assert.equal(PROGRESS_UPDATES_SECTION_NAME, 'behavior:progress-updates')
})

test('R2 Unlisted reads (no LLM providers) as an active allowlist and keeps inherited routes checked', () => {
  const r2 = DISPATCHER_RULES.slice(DISPATCHER_RULES.indexOf('## R2'), DISPATCHER_RULES.indexOf('## R3'))
  assert.equal(r2.includes('allowlist 未生效'), false, 'must not read (no LLM providers) as a disabled allowlist')
  assert.equal(r2.includes('走继承/默认（合法'), false, 'omitted routes are not unconditionally legal')
  assert.ok(r2.includes('(no LLM providers) 恰好表示'), 'explains (no LLM providers)')
  assert.ok(r2.includes('仅当你的当前路由（或宿主 defaultRoute）本身在清单内才通过'), 'states the inherited/default allowlist rule')
  assert.ok(r2.includes('第一个 `/` 切分'), 'explains the provider/model split for slash-bearing model ids')
  assert.ok(r2.includes('斜杠后的原文是 model'), 'tells the model to keep the slash-bearing model id')
})
