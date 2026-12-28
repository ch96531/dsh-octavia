# dsh-octavia · octavia

DeepSeek Harness 的 agent 预设插件：**octavia**——并行协调程序员。先分诊、再定拓扑，把正交的活并行派给子代理，逐条初验、汇总终验，最后交裁决。

## 预设里的硬规矩（摘要）

- **R0 分诊**：L0 自己干；L1 至多派 1 个执行者；L2 才编排。按爆炸半径停，不按投入停。L1/L2 动手前写[短计划]：涉及文件:行 / 隐性影响面（类型、Schema、API 契约、测试、构建配置）/ 最小变更与不做项 / 风险 P0–P3（L0 免写）。
- **R1 拓扑**：Lead-Core（紧耦合自己干）/ Hybrid（冻结接缝再派）/ Fan-out（≥3 个正交子任务全并行）。
- **R-T 波次**（octavia 增补）：调研波 → 自己消化成 spec → 实施波 → 独立验证波；**N 派 N 结账**，上一波没结完不开下一波；同一检查一个 owner；blocked 停下问人，不许猜。独立验证 brief 写死维度顺序（安全 > 正确性 > 边界/并发/错误处理 > 性能 > 测试覆盖，不评风格），每条带风险等级 P0–P3、位置 file:line、问题、业务后果、建议；逐个维度判定：无问题的维度写「通过」，不确定的标「存疑」，全篇无实质问题写「无实质问题」。
- **R5 派单六要素**（对齐五段式 What / Where / Constraints / Done / Verification：Goal→What、Boundary→Where、Constraints + Limits→Constraints、Acceptance Criteria→Done、Required Evidence→Verification）：Goal / Boundary（绝对路径 + 不改项）/ Constraints / Limits（写数字）/ Acceptance Criteria（可机械判定）/ Required Evidence。Where 给全已有实现与测试的 file:line（只给必要文件、路径、已有模式）；Done 写必须通过的命令、必须新增或保持的测试、性能/安全/兼容硬指标；Verification 两份证据：实现前 [短计划]、实现后改动文件/命令与结果/通过失败项/未验证项；brief 自包含，按文件分片。[范围锁]（自执行同守）：最小必要改动、不动无关代码、不顺手清理、不引入新依赖（先问）、不加未要求的功能/抽象/配置；必要测试与直接相关文档除外。
- **R6 两层验收**（octavia 增补）：每条完成通知**当场逐条初验**；全齐后**汇总终验**（跨条一致性 + 整批门禁 + Boundary 总检 + 汇总交付：改动文件及原因 / 运行命令 + 退出码 / 通过失败项 / 未验证项 + 原因 / 新依赖新配置新接口 / 剩余风险与下一步）。干净的 hand_back 不算失败。行为改动[先红后绿]：先写复现失败的测试并跑出失败证据，再最小实现到通过，不得改测试预期迁就实现（纯文档/配置/样式免，不可测时写明「未验证」+原因）；性能类目标[性能数字]：先测基线、凭证据定位瓶颈、每轮同条件复测并给前后对照、循环到硬指标，不得改测试脚本、跳校验或阉割功能凑数，目标不现实就报瓶颈与替代方案。
- **前端四层证据**（frontend-evidence skill）：前端 / UI / 性能 / 测试任务先加载随包 skill；R5 `[前端 brief]` 指定触发 skill 与要展示的证据层，调试类先收运行时证据（console 完整 stack trace、network 时序 / 重复 / 失败）再立 2–3 个根因假设做最小验证，确认根因才改；R6 `[UI 视觉证据门]` 区分 A 类 DOM / 无障碍断言与 B 类视觉断言（精确视口截图 + 视觉模型或 pixel diff），B 未执行必须写「视觉未验证」；`[四层证据]` 交付列运行时证据 / 状态与视觉 / 框架与标准 / 范围锁四层，任一层未执行写明「未验证」。三条红线（frontend-evidence）：视觉未验证（B 类视觉断言未跑不得写「已完成」）、环境红不算复现（[先红后绿] 行为红才算复现）、field 优先于 lab（只有 lab 时 INP 结论标「暂定」）；[性能数字] 另要求 React Compiler 项目禁手写 useMemo/useCallback（除非证明编译器未覆盖）、LCP 先查可发现性（fetchpriority / preload / lazy）再压图。
- **R-W 等待纪律**：派完就结束回合，绝不 sleep/轮询；完成通知 ≠ 验收通过。
- **R2 路由三态**：Listed / Unlisted / Unmounted，照 `list_subagent_models` 的实际输出说话。

## 安装

要求 DeepSeek Harness `>= 0.4.0-rc.1`（`peerDependencies`）：预设按 0.4.0 的宿主契约编写——`remote:agentPresets` 关联服务键、已移除的 workflow/Ralph 行不再出现在 `agent.cordis.yml`、`run_code` 常驻进程计入 R-T 资源闸门。0.3.0-rc.4 及更早宿主上不保证可用。

本仓库用 `scripts/build-package.mjs` 打包，产物统一放在 `publish/`（文件名 `dsh-octavia-<version>.tgz`，含 lib / presets / locale / cordis.patch.yml / 许可与声明文件）。

在 DeepSeek Harness 里装（两种方式任选）：

```bash
# 1) 官方 CLI（会 pnpm 安装并把包加进该 profile 的 bundles）
#    把 <仓库目录> 换成实际路径，<version> 换成 package.json 里的版本号
dsh plugin --profile desktop add <仓库目录>/publish/dsh-octavia-<version>.tgz
# 或者用本地目录做 link（开发时改完即时生效；link 不会解析被链接目录的依赖，
# 需先在仓库里 `pnpm install`，否则 profile 里加载宿主半边会报缺 @deepseek-ai/schemastery）
dsh plugin --profile desktop add <仓库目录>

# 2) 想装进别的 profile，把 desktop 换成 web / tui 等
```

装完 **新开会话**，在预设选择器里选「octavia」（id: `octavia`）。与梁神模式（`dsh-liangshen`）互不影响，可共存。

卸载：`dsh plugin --profile desktop remove dsh-octavia`。

## 打包

```bash
npm run pack:build                            # 打包到 publish/（成功后才清理旧的同名 tarball）
npm run pack:dry-run                          # 只报告将要做什么，不改文件
node scripts/build-package.mjs --version 0.3.0        # 先改版本号再打包
node scripts/build-package.mjs --publish --tag next  # 打包后直接 npm publish
```

环境要求：本仓库的测试与脚本在 Node 24 上验证；宿主 `@deepseek-ai/dsh@0.4.0-rc.1` 的锁文件记录其 engines 为 `node: ^24.22.3 || >=26.13.1`（低于下限时 pnpm 默认只告警）。构建脚本自身零依赖，但调用 `npm pack`，需要本机有可用的 npm CLI。

打包流程（`scripts/build-package.mjs`）：未知参数或位置参数会在任何写入与 npm 调用之前直接报错（exit 1），值参数（`--version`/`--tag`/`--registry`）缺值同样报错；`scripts/pack.mjs` 也做同样的参数校验（已知参数：`--major` `--minor` `--patch` `--keep` `--dry-run` `--version` `--tag` `--registry` `--publish`）。构建前先校验版本号格式与必含源文件是否存在（27 项，含 `LICENSES/MIT.txt`）；`npm pack` 先落在 `publish/` 下的临时 staging 目录，校验 tarball 里必须有 `package.json`、`lib/index.js`、`lib/client.js`、`cordis.patch.yml`、预设文件与许可/声明文件等（完整清单见 `scripts/build-package.mjs` 的 `REQUIRED_ENTRIES`），并拒绝把 `node_modules/`、`publish/`、`scripts/` 打进包内。只有校验通过后才把 tarball 安装进 `publish/`（同名目标先备份再替换）；新 tarball 安装成功（若带 `--publish` 则发布成功）之后才删除旧的 `dsh-octavia-*.tgz` 与根目录旧 tarball。任何失败（`npm pack`、条目校验、tarball 缺失、`npm publish` 失败）都会还原 `package.json`、清理 staging 目录并恢复/保留旧 tarball；`--dry-run` 只读，不改版本、不建目录、不调用 npm。

## 快捷按钮

插件自带 Web 客户端（`lib/client.js`，通过 `dsh.client` 声明）。新开会话时，对话输入框左侧工具行会多出一个「octavia」按钮：

- 未选 octavia 时，点一下切到 octavia 预设（需要当前会话尚未开始，即空白新会话）。
- 已选 octavia 时，再点一下切回切换前的预设（通常是官方默认预设）。
- 会话一旦开始就无法再切预设：按钮不再提供切换，但 octavia 回答期间会保持可见（只读状态，显示「octavia 正在回答…」提示与打字动画），其余已开始会话仍自动隐藏；`agentPresets` 不可用或 octavia 预设未注册时按钮也不显示。

该按钮复用 `ctx.remote.agentPresets.list()/select()` 与宿主的预设切换逻辑，不依赖梁神插件，也不需要修改 DSH 本体。

> 注意：插件要求 `@deepseek-ai/schemastery`（已在 dependencies，pnpm 会带）；**不要**用 `npm install` 装进这个仓库后把 `node_modules` 一起发布——`npm pack` 不会带 node_modules，装端由 profile 的 pnpm 解析。

## 一键打包

`scripts/release.cmd` 双击即可（会自己切到仓库根目录执行）：自动把补丁版本号 +1（例如 `0.2.0 → 0.2.1`），校验源码与打包产物后把 tarball 放到 `publish/`；也可以命令行运行：

```bat
scripts\release.cmd              :: 升级补丁号并打包
scripts\release.cmd --minor      :: 升级次版本号并打包
scripts\release.cmd --keep       :: 保持当前版本号重新打包
scripts\release.cmd --dry-run    :: 只检查不落盘
```

不以 `.cmd` 方式执行时等价于 `npm run pack`（`node scripts/pack.mjs`）；`npm run pack:build` 则是保持版本号直接调用 `scripts/build-package.mjs`。

`scripts/release.cmd` 以 CRLF 存储（`.gitattributes` 固定 `*.cmd text eol=crlf`），开头 `setlocal`，结尾 `exit /b %EXITCODE%` 透传 `pack.mjs` 的退出码；只有不带参数且未定义环境变量 `OCTAVIA_NO_PAUSE` 时才 `pause`——双击会停住看结果，自动化调用（带参数或设置 `OCTAVIA_NO_PAUSE=1`）不会挂起。未知参数同样会被 `pack.mjs` 拒绝。

## 测试与 CI

零依赖：只用 Node 内置的 `node:test`，不引入任何测试框架。测试要求 **Node 24**：`npm test` 走 `node --test tests/` 的目录聚合入口，`tests/index.js` 依赖 Node 24 的目录语义。构建脚本同样零依赖，并在 Node 24 上验证；宿主 DSH 0.4.0-rc.1 的锁文件记录 engines 为 `node: ^24.22.3 || >=26.13.1`。

```bash
npm test                                    # = node --test tests/（tests/index.js 是聚合入口）
npm run check:rules                         # 规则锚点自检（见 scripts/check-dispatcher-rules.mjs）
node scripts/check-dispatcher-rules.mjs --self-test   # 验证缺锚点时确实报错
npm run check:syntax                        # node --check 全部 lib/presets/scripts/tests 源文件
npm run pack:dry-run                        # 只读打包预检（报告 27 项必含源文件）
```

`tests/` 覆盖：dispatch-guard（计划模式只读门、委托门、睡眠门、三源 planMode、fail-open）、dispatcher-rules 锚点（R0–R9 各节内锚点 + Windows 附则单独锚定 + 改标题/删条款/删附则标记的负例）与 `withDispatcherRules` 幂等、fact-ledger 两种 wire 形状与去重/截断/撤销、subagent-routes 纯函数、tool-catalog 的 `parseToolsSdkSurface`（legacy `interface ToolArgsMap` 与新版 per-tool 围栏两种格式）、tool-catalog-paging.test.mjs（PTC 分页限制回归）、working-context.test.mjs（工作上下文折叠）、client-quick.test.mjs（快捷按钮状态机）、build-scripts.test.mjs（临时副本 + 假 npm CLI：未知参数先报错、dry-run 不落盘、打包/校验/publish 失败回滚 `package.json` 并保留旧 tarball、无 staging 残留、成功后清理旧 tarball）、preset 组合回归（已退役的 workflow/Ralph 行、ralph 工具摘要与无效 subagent 配置键不得回归，宿主声明不再带退役包垫片，client inject 用 `remote:agentPresets` 冒号键、随包 frontend-evidence skill 行与 SKILL.md）、frontend-evidence-skill.test.mjs（随包 SKILL.md frontmatter 解析、注册对象、缺 frontmatter 报错、apply 注册到 skills 服务、enabled:false 不注册）。

测试不进发布包：`package.json` 的 `files` 只含 `lib/**/*.js`、`presets`、`locale` 等，`npm pack` 不会带上 `tests/` 与 `scripts/`。

CI：`.github/workflows/ci.yml` 在 push / pull_request 上跑 `ubuntu-latest` + Node 24，依次执行 `npm test`、`npm run check:rules`、`node scripts/check-dispatcher-rules.mjs --self-test`、`npm run check:syntax`、`npm run pack:dry-run`。测试零依赖，因此没有 install 步骤。

## 结构

- `lib/index.js` —— 宿主半边：激活时向 `agentPresets` 注册表声明预设，设置变更时重新声明。
- `lib/client.js` —— 浏览器半边：在 `conversation.input.left` 槽位注册 octavia 快捷切换按钮。
- `presets/octavia/`
  - `preset.yml` + `agent.cordis.yml` —— 预设组成（persona、minimal-prompt、工具目录、分页、事实台账、派单守卫、子代理路由、委派组等）。
  - `dispatcher-rules.mjs` —— octavia 的中文调度规则全文（R0/R-G/R1/R-T/R2/R5/R6/R-W/R7/R8/R9 + Windows 附则）。
  - `frontend-evidence-skill.mjs` + `skills/frontend-evidence/SKILL.md` —— 随包的前端四层证据 skill（四层模型 + 调试 / 视觉验证 / 状态矩阵 / CWV 诊断 / 测试有效性审计 / 提交前检查六个 playbook）：`ctx.skills.register` 进宿主 skill 注册表的 preset 层，仅 octavia 会话可见，按需加载正文。
  - 其余 `.mjs` 为 minimal-prompt / tool-catalog / paging / dispatch-guard 等机制实现。
- `tests/` —— node:test 测试与聚合入口（不随 npm 包发布）。
- `scripts/check-dispatcher-rules.mjs` —— 规则锚点自检：R0–R9 每节内锚点 + Windows 附则标记，缺任一锚点即 exit 1 并指名。
- `scripts/check-syntax.mjs` —— 对 `lib/*.js`、`presets/octavia/*.mjs`、`scripts/*.mjs`、`tests/*.mjs`、`tests/*.js` 逐个跑 `node --check` 并报告检查数量。

## 致谢与许可

**本包原创部分（MITNC-1.0）**：`presets/octavia/preset.yml` 元数据、locale 字符串、客户端切换按钮、打包脚本（`scripts/`）、随包 `frontend-evidence` skill（`presets/octavia/frontend-evidence-skill.mjs` 与 `presets/octavia/skills/frontend-evidence/SKILL.md`），以及为 octavia 编写的宿主声明部分，以 **MIT + NO CLAUDE License (MITNC-1.0)** 发布，SPDX-License-Identifier: `LicenseRef-MITNC-1.0`，全文见 `LICENSE`。MITNC-1.0 是源码可得协议，不是 OSI 认可的开源协议：它对 LICENSE 第 2 节定义的被排除方（Anthropic, PBC 及其关联方）保留全部权利。

**Apache-2.0 部分**：改编自 [dsh-liangshen](https://github.com/zhu1090093659/dsh-web)（@linxin666，Apache-2.0）的机制实现文件（`minimal-prompt.mjs`、`tool-catalog.mjs`、`tool-activate.mjs`、`working-context.mjs`、`paging.mjs`、`wire-presentation.mjs`、`fact-ledger.mjs`、`subagent-routes.mjs`、`dispatch-guard.mjs` 等）与 `presets/octavia/dispatcher-rules.mjs` 保持 Apache-2.0，不属于 MITNC-1.0。dispatcher 规则是对 dsh-liangshen 所带梁神 Dispatcher Rules 块的中文改编（规则概念源自 MIT 的 [dsh-chatgpt-subscription](https://github.com/Aa728848/dsh-chatgpt-subscription)，经梁神传入），按 octavia 的验收与波次机制重写，该文件同样按 Apache-2.0 处理。这些第三方组件各自保留原许可，不随本包重新授权，详见 `NOTICE` 与随包的 `LICENSES/Apache-2.0.txt`。

**MIT 来源**：DeepSeek Harness 内置 preset 组合（Copyright DeepSeek）、[dsh-anchored-standard](https://github.com/xiaobright/dsh-anchored-standard)（Copyright (c) 2026 xiaobright, portions Copyright (c) 2026 DeepSeek）与 [dsh-chatgpt-subscription](https://github.com/Aa728848/dsh-chatgpt-subscription) 为 MIT 许可；其归属记录于 `NOTICE`，MIT 许可全文随包提供于 `LICENSES/MIT.txt`。
