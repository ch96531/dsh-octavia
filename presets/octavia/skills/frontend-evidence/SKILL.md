---
name: frontend-evidence
description: 前端任务四层证据协议（运行时证据 → 状态与视觉覆盖 → 框架与标准 → 范围锁），含调试、视觉验证、状态矩阵、CWV 诊断、测试审计与提交前检查六个 playbook。
whenToUse: 调试前端 bug、验证 UI 视觉或状态覆盖、诊断 Core Web Vitals、审计前端测试有效性、做前端交付前检查时加载。
---
# 前端四层证据协议

四层证据按序依赖：运行时证据是地基，状态与视觉覆盖建其上，框架自动优化定哪些不该手做，提示词只定触发哪个 skill 与验收证据。三条红线不可软化；按场景选 playbook，不整篇照贴。

1. **视觉未验证**：B 类视觉断言没跑就写「视觉未验证」，不得写「已完成」。
2. **环境红不算复现**：import/配置/工具链断裂的红不是有效复现。
3. **field 优先于 lab**：性能结论以真实用户 field 数据为准；只有 lab 数据时 INP 结论标「暂定」。

## A · 运行时证据优先的调试
禁止直接改代码，先收运行时证据。
- Phase 1 证据：Console 完整 stack trace（不只最后一行）；Network 时序、重复请求、失败 XHR、乐观更新与实际响应一致；触发前操作序列。缺证据先列缺口，不许猜。
- Phase 2 假设：列 2–3 个根因假设，各附为何解释现有证据与最小验证（log/debugger/mock）；优先查 stale closure、竞态、状态更新顺序、useCallback/useMemo 依赖、缺错误处理。
- Phase 3 修复与回归：确认根因才改；改后重收同一证据，console 无新增报错、network 符合预期，并补复现测试。
- 输出：证据摘要、根因、改动、回归证据。

## B · 视觉验证（DOM 断言 ≠ 视觉断言）
- A 类（DOM/无障碍树，如 Playwright MCP）：只验可达、文本一致、可见性属性；通过 ≠ 运行时正确。
- B 类（A 类覆盖不到的渲染结果）必须执行：精确视口与像素比截图，交视觉模型或 pixel diff 对照设计稿/预期状态。
- DOM 盲区：数值与视觉不符（小计 ≠ 促销价）；进度条/图表宽度与标签百分比不符；屏外元素 isVisible() 仍 true；移动端断布局。
- 输出：A 类结果；B 类截图 + diff；哪些问题只有 B 类能发现；B 未执行写「视觉未验证」。

## C · 状态矩阵（Storybook stories）
- 每个可到达状态一个 story：variants/loading/empty/error/disabled；交互组件必须带 play function；补 hover/focus/active、RTL、长文本溢出、tab 顺序、焦点陷阱；至少一个 story 断言零无障碍违规。
- 渲染时发请求的组件：MSW/network mock 就绪前不写 loading story；设施不支持时先报告，不许用静态假数据糊弄。
- 输出：新增/修改 story、各覆盖状态、play function 断言内容、未覆盖状态及原因。

## D · Core Web Vitals 诊断
- Step 0 先定哪些优化不该手做：启用 React Compiler 就禁手写 useMemo/useCallback「优化」，除非证明编译器未覆盖并给出证据；框架级图片/脚本优化优先用。
- Step 1 lab vs field：优先处理 field 失败指标；仅 lab 数据时标注。
- Step 2 按指标拆：LCP 定位元素并拆 TTFB/资源加载延迟/加载时长/元素渲染延迟，先查可发现性（初始 HTML、非 lazy、fetchpriority="high"、preload）再谈压图；INP 查长任务、hydration、重渲染、第三方脚本、输入布局抖动；CLS 查图片/视频尺寸、广告位预留、字体 fallback。
- Step 3 修复必须对应可验证的浏览器行为（fetchpriority、content-visibility、aspect-ratio、非阻塞脚本），不给「注意优化」空话。
- 输出：指标表（指标|值|lab/field|阈值|通过/失败）；根因带报告证据；修复按改善/工作量排序并附代码；「不值得现在做」清单；复测方法与 field 指标。

## E · 测试有效性审计
- 红的质量：逐个判断失败测试是行为红还是环境红；环境红不算复现，不得宣布「bug 已复现」；警惕「立即通过」的测试（import 错误、空断言、配置）。
- 断言强度：验边界条件与错误路径，不只正常路径；标出弱断言（只查 truthy 不查具体值）；查副作用（状态更新、请求次数、清理逻辑）。
- 可选 mutation 审计（StrykerJS 或等效）：植入微小变异（> 改 >=、返回 null），按弱断言/缺失边界/未查副作用分类存活 mutant。
- 输出：有效红/无效红清单、弱断言位置（file:line）、补断言建议、mutation 存活清单（如有）。

## F · 提交前四层证据检查
任一层未执行写「未验证」，不得省略：
- Layer 1 运行时证据：console 无新增 warning/error；network 符合预期（重复/失败请求）；测试红是行为红而非环境红。
- Layer 2 状态与视觉：loading/empty/error/normal 全覆盖；只跑 DOM 断言就写「视觉未验证」；截图/pixel diff 已跑且差异只剩文字抗锯齿。
- Layer 3 框架与标准：不手写本应由 React Compiler/框架处理的优化；性能敏感路径对照 field 数据验证；不引入未指定依赖或抽象。
- Layer 4 范围锁：改动最小必要；不重构无关代码/不加未要求功能；新增文件、配置、接口列表及理由。
- 输出：每层「已验证|未验证|证据（命令/截图/数据）」+ 剩余风险与下一步。
