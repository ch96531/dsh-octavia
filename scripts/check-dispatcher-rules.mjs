// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/**
 * Rule-anchor self-check for the octavia dispatcher rule set.
 * Exits 0 when every anchor and the rules/appendix identity hold; exits 1
 * and names each missing anchor otherwise. Section-scoped anchors must appear
 * inside their own section (R0 through R9, including R-T and R-W), and the
 * appendix markers inside the Windows appendix. --self-test exercises the
 * failure path by renaming one heading, deleting one clause and removing one
 * appendix marker in copies of the live rule text.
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

const R7_MARKERS = ['[事实登记簿]', 'fact_register', '[每回合开始前]', '[删句测试]']
const RG_MARKERS = ['- G6 提问预算：每轮最多 4 问、最多 3 轮', '- G7 假设退出', '- G8 提问入口与降级', '- G9 fact-check 派发']
const RT_MARKERS = ['- [独立验证]', '限 diff 范围', '写死维度清单', '安全 > 正确性', '风险等级 P0–P3：位置 file:line：问题：业务后果：建议', '无问题的维度写「通过」', '不确定的标「存疑」', '无实质问题写「无实质问题」', '触发条件是否真实可达', '证据是实测还是静态推断', '静态推断未实测的降级为「存疑」']
const R5_MARKERS = ['[紧凑增量 brief]', '[Where/Done/Verification]', '[范围锁]', '五段式：What / Where / Constraints / Done / Verification', '[前端 brief]', '[事实锚定]', '[UNVERIFIED]', '待验证清单']
const R6_MARKERS = ['[逐条初验]', '[汇总终验]', '[完成前验证门]', '[先红后绿]', '[性能数字]', '改动文件及原因', '运行命令 + 退出码', '通过失败项', '未验证项 + 原因', '新依赖新配置新接口', '剩余风险与下一步', '[Critic ≠ Verifier]', '[审查三态]', '确认（复核证据成立）', '存疑（写明缺什么证据）', '排除（一句话说明为何误报', '不照抄子代理的 P 级', '不转述成事实', '[结论附证]', '[结算诊断]', '[干净的 hand_back 不算失败]', '[UI 视觉证据门]', '视觉未验证', '环境红', 'field 优先于 lab', '[四层证据]']

const APPENDIX_HEADING = '[Windows 本机附则]'

/** Every section (by heading prefix and next boundary) with anchors scoped to it. */
export const SECTION_ANCHORS = [
  { first: '## R0', second: '## R-G', markers: ['按影响面与不确定性定档', 'L2-Governed', '[短计划]', '[按爆炸半径停，不按投入停]', '[执行经济]'] },
  { first: '## R-G', second: '## R1', markers: RG_MARKERS },
  { first: '## R1', second: '## R-T', markers: ['- Lead-Core：', '- Hybrid：', '- Fan-out：', '绝不改在岗孩子的 Boundary'] },
  { first: '## R-T', second: '## R2', markers: RT_MARKERS },
  { first: '## R2', second: '## R3', markers: ['- [Listed]', '- [Unlisted]', '- [Unmounted]', 'subagent_fork 用本会话播种', '同批同类一致'] },
  { first: '## R3', second: '## R4', markers: ['完整的计划、执行、自验权限', '给完整 brief，然后等证据'] },
  { first: '## R4', second: '## R5', markers: ['不注入自定义人格', '模型选择只属于你'] },
  { first: '## R5', second: '## R6', markers: R5_MARKERS },
  { first: '## R6', second: '## R-W', markers: R6_MARKERS },
  { first: '## R-W', second: '## R7', markers: ['[等待子代理]', '绝不制造等待', '[目标] 绝不主动建 goal', '[提问] 缺决策就发一次 ask_user_question'] },
  { first: '## R7', second: '## R8', markers: R7_MARKERS },
  { first: '## R8', second: '## R9', markers: ['超出 R1 计划内直接执行的情况才叫回退', 'subagent 工具完全没挂载', '硬拒绝先修触发点再回退', '绝不做结转'] },
  { first: '## R9', second: APPENDIX_HEADING, markers: ['已在计划模式：留在里面', 'exit_plan_mode 是本回合唯一且最后一次调用', '不在计划模式：不要求老大切进去', '绝不声称挂载了本部署没有的模式工具', '子代理不进不出计划模式'] },
]

/** Markers that must appear inside the Windows appendix only. */
export const APPENDIX_MARKERS = [
  APPENDIX_HEADING,
  'AGENTS.md',
  '五级通道优先级与 psh 包装规则',
  'cmd.exe /c winscript\\build.cmd',
  '多行脚本先落盘',
  'UTF-8 带 BOM 或全 ASCII',
  '先 git diff 加 mtime 确认再动手',
]

const CLAUSE_MARKERS = ['不给自己写 brief', '按周期计的配额', '路由继承被拒', '过度拆解', '内存账含 PTC 常驻进程']

const IDENTITY = 'identity DISPATCHER_RULES_WITH_APPENDIX === DISPATCHER_RULES + newline + DISPATCHER_RULES_APPENDIX'

function sectionOf(text, first, second) {
  const start = text.indexOf(first)
  if (start < 0) return undefined
  const end = text.indexOf(second, start + first.length)
  if (end > start) return text.slice(start, end)
  // The last section may run to the end of the text (for example when the appendix is absent).
  return second === APPENDIX_HEADING ? text.slice(start) : undefined
}

/** List the anchors missing from the given composed rule text. */
export function findMissingAnchors(text) {
  const missing = []
  for (const heading of SECTION_HEADINGS) {
    if (!text.includes(heading)) missing.push('section heading ' + heading)
  }
  for (const marker of PREAMBLE_MARKERS) {
    if (!text.includes(marker)) missing.push('preamble marker ' + marker)
  }
  for (const constraint of HARD_CONSTRAINTS) {
    if (!text.includes(constraint)) missing.push('hard constraint ' + constraint)
  }
  for (const section of SECTION_ANCHORS) {
    const body = sectionOf(text, section.first, section.second)
    if (body === undefined) {
      missing.push(section.first + ' section (missing or out of order)')
      continue
    }
    for (const marker of section.markers) {
      if (!body.includes(marker)) missing.push(section.first + ' anchor ' + marker)
    }
  }
  const appendixStart = text.indexOf(APPENDIX_HEADING)
  const appendix = appendixStart >= 0 ? text.slice(appendixStart) : undefined
  for (const marker of APPENDIX_MARKERS) {
    if (appendix === undefined || !appendix.includes(marker)) missing.push('appendix anchor ' + marker)
  }
  for (const marker of CLAUSE_MARKERS) {
    if (!text.includes(marker)) missing.push('clause marker ' + marker)
  }
  return missing
}

function identityHolds() {
  return DISPATCHER_RULES_WITH_APPENDIX === DISPATCHER_RULES + '\n' + DISPATCHER_RULES_APPENDIX
}

const SECTION_SCOPED_COUNT = SECTION_ANCHORS.reduce((sum, section) => sum + section.markers.length, 0)
const TOTAL = SECTION_HEADINGS.length + PREAMBLE_MARKERS.length + HARD_CONSTRAINTS.length + SECTION_SCOPED_COUNT + APPENDIX_MARKERS.length + CLAUSE_MARKERS.length + 1

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href

if (invokedDirectly) {
  if (process.argv.includes('--self-test')) {
    const renamed = DISPATCHER_RULES_WITH_APPENDIX.replace(SECTION_HEADINGS[3], '## R-T · 被改名了')
    const renamedMissing = findMissingAnchors(renamed)
    const headingDetected = renamedMissing.some(item => item.includes(SECTION_HEADINGS[3]))
    const clauseBroken = DISPATCHER_RULES_WITH_APPENDIX.replace('限 diff 范围', '')
    const clauseMissing = findMissingAnchors(clauseBroken)
    const clauseDetected = clauseMissing.some(item => item.includes('限 diff 范围'))
    const appendixBroken = DISPATCHER_RULES_WITH_APPENDIX.replace('cmd.exe /c winscript\\build.cmd', '')
    const appendixMissing = findMissingAnchors(appendixBroken)
    const appendixDetected = appendixMissing.some(item => item.includes('cmd.exe /c winscript'))
    if (headingDetected && clauseDetected && appendixDetected) {
      console.error('MISSING ANCHOR: ' + renamedMissing.find(item => item.includes(SECTION_HEADINGS[3])))
      console.error('MISSING ANCHOR: ' + clauseMissing.find(item => item.includes('限 diff 范围')))
      console.error('MISSING ANCHOR: ' + appendixMissing.find(item => item.includes('cmd.exe /c winscript')))
      console.log('self-test ok: a renamed section heading, a deleted clause and a missing appendix marker are reported as missing')
      process.exitCode = 0
    } else {
      console.error('self-test failed: ' + JSON.stringify({ renamedMissing, clauseMissing, appendixMissing }))
      process.exitCode = 1
    }
  } else {
    const missing = findMissingAnchors(DISPATCHER_RULES_WITH_APPENDIX)
    if (!identityHolds()) missing.push(IDENTITY)
    if (missing.length > 0) {
      for (const item of missing) console.error('MISSING ANCHOR: ' + item)
      console.error('checked ' + TOTAL + ' anchors; ' + missing.length + ' missing')
      process.exitCode = 1
    } else {
      console.log('dispatcher rule anchors ok: ' + SECTION_HEADINGS.length + ' section headings, ' + PREAMBLE_MARKERS.length + ' preamble markers, ' + HARD_CONSTRAINTS.length + ' hard constraints, ' + SECTION_ANCHORS.length + ' section-scoped anchor groups (' + SECTION_SCOPED_COUNT + ' markers), ' + APPENDIX_MARKERS.length + ' appendix markers, ' + CLAUSE_MARKERS.length + ' clause markers, identity holds')
      process.exitCode = 0
    }
  }
}
