// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/**
 * Rule-anchor self-check for the octavia dispatcher rule set.
 * Exits 0 when every anchor and the rules/appendix identity hold; exits 1
 * and names each missing anchor otherwise. --self-test exercises the failure
 * path by renaming one heading and deleting one clause in copies of the live
 * rule text.
 */
import { pathToFileURL } from 'node:url'
import { DISPATCHER_RULES, DISPATCHER_RULES_APPENDIX, DISPATCHER_RULES_WITH_APPENDIX } from '../presets/octavia/dispatcher-rules.mjs'

export const SECTION_HEADINGS = [
  '## R0 · 复杂度分诊',
  '## R-G · 澄清访谈（仅 L2 未定时，派实施之前）',
  '## R1 · 执行拓扑与边界（耦合 × 并行收益）',
  '## R-T · 波次与合成（研究 → 合成 → 实施 → 验证）',
  '## R2 · 模型路由（先看可用，再决定怎么派）',
  '## R3 · 子代理自主权',
  '## R4 · 子代理角色',
  '## R5 · 派单纪律',
  '## R6 · 两层验收（逐条初验 + 汇总终验，缺一不可）',
  '## R-W · 回合边界（等待 / 目标 / 提问）',
  '## R7 · 记账',
  '## R8 · 回退（任务级许可）',
  '## R9 · 计划管线（会话已在计划模式中时）',
]

export const PREAMBLE_MARKERS = [
  '[角色判定]',
  '[子代理合约]',
  '[子代理报告协议]',
  '[协调者专属工具]',
  '[协调者身份]',
  '[执行管线]',
]

export const HARD_CONSTRAINTS = [
  'max(1.5 GB, 总内存 10%)',
  '20% CPU 余量',
  '最多 3 次',
  '最多 5 个文件',
  '最多 2 条重活 lane',
]

const R7_MARKERS = ['[事实登记簿]', 'fact_register']
const RG_MARKERS = ['- G7 提问预算：每轮最多 4 问、最多 3 轮', '- G8 假设退出', '- G12 提问入口与降级', '- G14 fact-check 派发']
const RT_MARKERS = ['- [独立验证]', '限 diff 范围', '写死维度清单', '严重度：位置：问题：建议', '无问题的维度写「通过」', '不确定的标「存疑」']
const R5_MARKERS = ['[事实锚定]', '[UNVERIFIED]', '待验证清单']

const R6_MARKERS = ['[结算诊断]', '[完成前验证门]', '[Critic ≠ Verifier]', '[结论附证]']

const CLAUSE_MARKERS = ['不给自己写 brief', '按周期计的配额', '路由继承被拒', '过度拆解', '内存账含 PTC 常驻进程']

const IDENTITY = 'identity DISPATCHER_RULES_WITH_APPENDIX === DISPATCHER_RULES + newline + DISPATCHER_RULES_APPENDIX'

function sectionOf(text, first, second) {
  const start = text.indexOf(first)
  const end = text.indexOf(second)
  return start >= 0 && end > start ? text.slice(start, end) : undefined
}

/** List the anchors missing from the given composed rule text. */
export function findMissingAnchors(text) {
  const missing = []
  for (const heading of SECTION_HEADINGS) {
    if (!text.includes(heading)) missing.push("section heading " + heading)
  }
  for (const marker of PREAMBLE_MARKERS) {
    if (!text.includes(marker)) missing.push("preamble marker " + marker)
  }
  for (const constraint of HARD_CONSTRAINTS) {
    if (!text.includes(constraint)) missing.push("hard constraint " + constraint)
  }
  const sections = [
    ['## R7', '## R8', R7_MARKERS, 'R7 section (needed for the fact ledger anchor)'],
    ['## R-G', '## R1', RG_MARKERS, 'R-G section (needed for the interview budget anchors)'],
    ['## R-T', '## R2', RT_MARKERS, 'R-T section (needed for the reviewer brief anchors)'],
    ['## R5', '## R6', R5_MARKERS, 'R5 section (needed for the fact anchoring anchors)'],
    ['## R6', '## R-W', R6_MARKERS, 'R6 section (needed for the settlement diagnostics anchor)'],
  ]
  for (const [first, second, markers, label] of sections) {
    const body = sectionOf(text, first, second)
    if (body === undefined) {
      missing.push(label)
    } else {
      for (const marker of markers) {
        if (!body.includes(marker)) missing.push(first + " anchor " + marker)
      }
    }
  }
  for (const marker of CLAUSE_MARKERS) {
    if (!text.includes(marker)) missing.push("clause marker " + marker)
  }
  return missing
}

function identityHolds() {
  return DISPATCHER_RULES_WITH_APPENDIX === DISPATCHER_RULES + "\n" + DISPATCHER_RULES_APPENDIX
}

const SECTION_SCOPED = [R7_MARKERS, RG_MARKERS, RT_MARKERS, R5_MARKERS, R6_MARKERS]
const TOTAL = SECTION_HEADINGS.length + PREAMBLE_MARKERS.length + HARD_CONSTRAINTS.length + SECTION_SCOPED.reduce((sum, list) => sum + list.length, 0) + CLAUSE_MARKERS.length + 1

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href

if (invokedDirectly) {
  if (process.argv.includes("--self-test")) {
    const renamed = DISPATCHER_RULES_WITH_APPENDIX.replace(SECTION_HEADINGS[3], '## R-T · 被改名了')
    const renamedMissing = findMissingAnchors(renamed)
    const headingDetected = renamedMissing.some(item => item.includes(SECTION_HEADINGS[3]))
    const clauseBroken = DISPATCHER_RULES_WITH_APPENDIX.replace('限 diff 范围', '')
    const clauseMissing = findMissingAnchors(clauseBroken)
    const clauseDetected = clauseMissing.some(item => item.includes('限 diff 范围'))
    if (headingDetected && clauseDetected) {
      console.error("MISSING ANCHOR: " + renamedMissing.find(item => item.includes(SECTION_HEADINGS[3])))
      console.error("MISSING ANCHOR: " + clauseMissing.find(item => item.includes('限 diff 范围')))
      console.log("self-test ok: a renamed section heading and a deleted clause are reported as missing")
      process.exitCode = 0
    } else {
      console.error("self-test failed: " + JSON.stringify({ renamedMissing, clauseMissing }))
      process.exitCode = 1
    }
  } else {
    const missing = findMissingAnchors(DISPATCHER_RULES_WITH_APPENDIX)
    if (!identityHolds()) missing.push(IDENTITY)
    if (missing.length > 0) {
      for (const item of missing) console.error("MISSING ANCHOR: " + item)
      console.error("checked " + TOTAL + " anchors; " + missing.length + " missing")
      process.exitCode = 1
    } else {
      console.log("dispatcher rule anchors ok: " + SECTION_HEADINGS.length + " section headings, " + PREAMBLE_MARKERS.length + " preamble markers, " + HARD_CONSTRAINTS.length + " hard constraints, R7/R-G/R-T/R5/R6 section markers, clause markers, identity holds")
      process.exitCode = 0
    }
  }
}
