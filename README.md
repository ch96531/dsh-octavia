# dsh-octavia · octavia

DeepSeek Harness 的 agent 预设插件：**octavia**——并行协调程序员。先分诊、再定拓扑，把正交的活并行派给子代理，逐条初验、汇总终验，最后交裁决。

## 预设里的硬规矩（摘要）

- **R0 分诊**：L0 自己干；L1 至多派 1 个执行者；L2 才编排。按爆炸半径停，不按投入停。L1/L2 动手前写[短计划]：涉及文件:行 / 隐性影响面（类型、Schema、API 契约、测试、构建配置）/ 最小变更与不做项 / 风险 P0–P3（L0 免写）。
- **R1 拓扑**：Lead-Core（紧耦合自己干）/ Hybrid（冻结接缝再派）/ Fan-out（≥3 个正交子任务全并行）。
- **R-T 波次**（octavia 增补）：调研波 → 自己消化成 spec → 实施波 → 独立验证波；**N 派 N 结账**，上一波没结完不开下一波；同一检查一个 owner；blocked 停下问人，不许猜。独立验证 brief 写死维度顺序（安全 > 正确性 > 边界/并发/错误处理 > 性能 > 测试覆盖，不评风格），每条带风险等级 P0–P3、位置 file:line、问题、业务后果、建议；逐个维度判定：无问题的维度写「通过」，不确定的标「存疑」，全篇无实质问题写「无实质问题」；每条发现写明触发条件是否真实可达、证据是实测还是静态推断，静态推断未实测的降级为「存疑」，不为交差把假设性问题定成缺陷结论。
- **R5 派单六要素**（对齐五段式 What / Where / Constraints / Done / Verification：Goal→What、Boundary→Where、Constraints + Limits→Constraints、Acceptance Criteria→Done、Required Evidence→Verification）：Goal / Boundary（绝对路径 + 不改项）/ Constraints / Limits（写数字）/ Acceptance Criteria（可机械判定）/ Required Evidence。Where 给全已有实现与测试的 file:line（只给必要文件、路径、已有模式）；Done 写必须通过的命令、必须新增或保持的测试、性能/安全/兼容硬指标；Verification 两份证据：实现前 [短计划]、实现后改动文件/命令与结果/通过失败项/未验证项；brief 自包含，按文件分片。[范围锁]（自执行同守）：最小必要改动、不动无关代码、不顺手清理、不引入新依赖（先问）、不加未要求的功能/抽象/配置；必要测试与直接相关文档除外。
- **R6 两层验收**（octavia 增补）：每条完成通知**当场逐条初验**；全齐后**汇总终验**（跨条一致性 + 整批门禁 + Boundary 总检 + 汇总交付：改动文件及原因 / 运行命令 + 退出码 / 通过失败项 / 未验证项 + 原因 / 新依赖新配置新接口 / 剩余风险与下一步）。干净的 hand_back 不算失败。行为改动[先红后绿]：先写复现失败的测试并跑出失败证据，再最小实现到通过，不得改测试预期迁就实现（纯文档/配置/样式免，不可测时写明「未验证」+原因）；性能类目标[性能数字]：先测基线、凭证据定位瓶颈、每轮同条件复测并给前后对照、循环到硬指标，不得改测试脚本、跳校验或阉割功能凑数，目标不现实就报瓶颈与替代方案。
- **前端四层证据**（frontend-evidence skill）：前端 / UI / 性能 / 测试任务先加载随包 skill；R5 `[前端 brief]` 指定触发 skill 与要展示的证据层，调试类先收运行时证据（console 完整 stack trace、network 时序 / 重复 / 失败）再立 2–3 个根因假设做最小验证，确认根因才改；R6 `[UI 视觉证据门]` 区分 A 类 DOM / 无障碍断言与 B 类视觉断言（精确视口截图 + 视觉模型或 pixel diff），B 未执行必须写「视觉未验证」；`[四层证据]` 交付列运行时证据 / 状态与视觉 / 框架与标准 / 范围锁四层，任一层未执行写明「未验证」。三条红线（frontend-evidence）：视觉未验证（B 类视觉断言未跑不得写「已完成」）、环境红不算复现（[先红后绿] 行为红才算复现）、field 优先于 lab（只有 lab 时 INP 结论标「暂定」）；[性能数字] 另要求 React Compiler 项目禁手写 useMemo/useCallback（除非证明编译器未覆盖）、LCP 先查可发现性（fetchpriority / preload / lazy）再压图；[审查三态] reviewer 与审查子代理的发现逐条裁决（确认 / 存疑 / 排除）后才进汇总与修复清单，不照抄子代理的 P 级，证伪的不修也不转述成事实。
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

打包流程（`scripts/build-package.mjs`）：未知参数或位置参数会在任何写入与 npm 调用之前直接报错（exit 1），值参数（`--version`/`--tag`/`--registry`）缺值同样报错；`scripts/pack.mjs` 也做同样的参数校验（已知参数：`--major` `--minor` `--patch` `--keep` `--dry-run` `--version` `--tag` `--registry` `--publish`）。构建前先校验版本号格式与必含源文件是否存在（29 项，含 `LICENSES/MIT.txt`）；`npm pack` 先落在 `publish/` 下的临时 staging 目录，校验 tarball 里必须有 `package.json`、`lib/index.js`、`lib/client.js`、`lib/yaml-subset.js`、`cordis.patch.yml`、预设文件与许可/声明文件等（完整清单见 `scripts/build-package.mjs` 的 `REQUIRED_ENTRIES`），并拒绝把 `node_modules/`、`publish/`、`scripts/` 打进包内。只有校验通过后才把 tarball 安装进 `publish/`（同名目标先备份再替换）；新 tarball 安装成功（若带 `--publish` 则发布成功）之后才删除旧的 `dsh-octavia-*.tgz` 与根目录旧 tarball。发布前的任何失败（`npm pack`、条目校验、tarball 缺失、`npm publish` 失败、未带 `--publish` 时旧 tarball 清理失败）都会还原 `package.json`、清理 staging 目录并恢复/保留旧 tarball；`--publish` 成功之后才发生的旧 tarball / 同名备份清理失败不回滚已发布的版本：保留新版本号与新 tarball，把删不掉的路径留在原地并打印 `[build-package] WARNING: cleanup failed after publish: ...`，仍以 exit 0 结束（清理遇到同名目录时先以 `BuildError` 指名该路径、拒绝删除目录）；`--dry-run` 只读，不改版本、不建目录、不调用 npm。

## 快捷按钮

插件自带 Web 客户端（`lib/client.js`，通过 `dsh.client` 声明）。新开会话时，对话输入框左侧工具行会多出一个「octavia」按钮：

- 未选 octavia 时，点一下切到 octavia 预设（需要当前会话尚未开始，即空白新会话）。
- 已选 octavia 时，再点一下切回切换前的预设（通常是官方默认预设）。
- 会话一旦开始就无法再切预设：按钮不再提供切换，但 octavia 回答期间会保持可见（只读状态，显示「octavia 正在回答…」提示与打字动画），其余已开始会话仍自动隐藏；`agentPresets` 不可用或 octavia 预设未注册时按钮也不显示。

该按钮复用 `ctx.remote.agentPresets.list()/select()` 与宿主的预设切换逻辑（会话投影缺失时经 `remote.agentPresets.composed(sessionId)` 回退读取并缓存），不依赖梁神插件，也不需要修改 DSH 本体。回退读取带 10 s 超时（`composedTimeoutMs`）：字符串结果缓存为正结果，`null` 缓存为“宿主未组合预设”的负结果，超时/失败不写缓存、留待下一次事件刷新；按钮通过 `aria-describedby` 关联一段视觉隐藏、随状态更新的提示文本；错误文案与已激活指示灯/边框在浅色/深色主题下分别使用满足 WCAG 对比度的颜色（视觉未验证，见「0.4.1 变更摘要」）。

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
npm run pack:dry-run                        # 只读打包预检（报告 29 项必含源文件）
```

`tests/` 覆盖：dispatch-guard（计划模式只读门、委托门、睡眠门、三源 planMode、fail-open）、dispatcher-rules 锚点（R0–R9 各节内锚点 + Windows 附则单独锚定 + 改标题/删条款/删附则标记的负例）与 `withDispatcherRules` 幂等、fact-ledger 两种 wire 形状与去重/截断/撤销、空白归一/标签上限/失败调用过滤、subagent-routes 纯函数（默认/继承路由、半对参数与未授权路由的拒绝文案）、tool-catalog 的 `parseToolsSdkSurface`（legacy `interface ToolArgsMap` 与新版 per-tool 围栏两种格式）、tool-catalog-paging.test.mjs（分页限制回归：assemble 不在 SDK 渲染后安装限制、post-execute 安装与 PTC root 下不变 deny 集不重装、失败激活不计入、native root 每次重同步重装限制）、working-context.test.mjs（工作上下文折叠与失败调用过滤）、client-quick.test.mjs（快捷按钮状态机、composed 超时/负缓存、aria-describedby、状态订阅与设置订阅告警）、build-scripts.test.mjs（临时副本 + 假 npm CLI：未知参数先报错、dry-run 不落盘、打包/校验/publish 失败回滚 `package.json` 并保留旧 tarball、无 staging 残留、成功后清理旧 tarball、`--publish` 成功后清理失败仅警告保留、未发布时清理遇同名目录回滚并指名该目录）、preset 组合回归（已退役的 workflow/Ralph 行、ralph 工具摘要与无效 subagent 配置键不得回归，宿主声明不再带退役包垫片，client inject 用 `remote:agentPresets` 冒号键、随包 frontend-evidence skill 行与 SKILL.md；0.4.1 新增：PTC 预算 1024/10、progress-updates/time-context 行、pruner 8192/4096/1024、三行分页配置一致、行内注释反诱饵）、tool-activate-ptc.test.mjs（PTC/native 激活文案、already-active、tool_activate 摘要与目录渲染）、paging.test.mjs（分页/失败判定纯函数：校验、分区、LRU 淘汰、idleReclaim、失败调用不计入）、frontend-evidence-skill.test.mjs（随包 SKILL.md frontmatter 解析、注册对象、缺 frontmatter 报错、apply 注册到 skills 服务、enabled:false 不注册）、yaml-subset.test.mjs（YAML 子集解析：`!!js` 仅接受单行表达式、`|`/`>` 块标量指示符被拒、空表达式报错、`readPresetDefinition` 无宿主依赖读取预设目录）、host-config.test.mjs（宿主设置契约：`idleReclaimSteps` 走 `z.natural` 且 `resolveConfig` 拒绝小数、负数和非数字）、check-syntax.test.mjs（语法门递归覆盖嵌套源文件）、dispatcher-anchors.snapshot.json + dispatcher-rules 的独立快照用例（规则正文含快照内全部锚点、checker 列表覆盖快照）、client-quick.test.mjs 的 J4/J5/J6/J7 用例（busy 保持可聚焦、running 不再重复播报、sessionStorage 陈旧条目清理、load 尾部拒绝处理）、build-scripts.test.mjs 的 H5/H9/H10 用例（stale 清理预检、发布后 staging 清理降级为警告、`--keep` 与 bump 冲突拒绝）。

测试不进发布包：`package.json` 的 `files` 只含 `lib/**/*.js`、`presets`、`locale` 等，`npm pack` 不会带上 `tests/` 与 `scripts/`。

CI：`.github/workflows/ci.yml` 在 push / pull_request 上跑 `ubuntu-latest` + Node 24，依次执行 `npm test`、`npm run check:rules`、`node scripts/check-dispatcher-rules.mjs --self-test`、`npm run check:syntax`、`npm run pack:dry-run`。测试零依赖，因此没有 install 步骤。

## 结构

- `lib/index.js` —— 宿主半边：激活时向 `agentPresets` 注册表声明预设，设置变更时重新声明；设置契约（schema 工厂、默认值、`resolveConfig` 校验）拆在 `lib/host-config.js`（零依赖，可单独测试），YAML 子集组合解析拆在 `lib/yaml-subset.js`（零依赖，可单独测试），`!!js` 只接受单行表达式、拒绝 `|`/`>` 块标量指示符。
- `lib/client.js` —— 浏览器半边：在 `conversation.input.left` 槽位注册 octavia 快捷切换按钮。
- `presets/octavia/`
  - `preset.yml` + `agent.cordis.yml` —— 预设组成（persona、minimal-prompt、工具目录、分页、事实台账、派单守卫、子代理路由、委派组等）。
  - `dispatcher-rules.mjs` —— octavia 的中文调度规则全文（R0/R-G/R1/R-T/R2/R5/R6/R-W/R7/R8/R9 + Windows 附则）。
  - `frontend-evidence-skill.mjs` + `skills/frontend-evidence/SKILL.md` —— 随包的前端四层证据 skill（四层模型 + 调试 / 视觉验证 / 状态矩阵 / CWV 诊断 / 测试有效性审计 / 提交前检查六个 playbook）：`ctx.skills.register` 进宿主 skill 注册表的 preset 层，仅 octavia 会话可见，按需加载正文。
  - 其余 `.mjs` 为 minimal-prompt / tool-catalog / paging / dispatch-guard 等机制实现。
- `prompt/` —— 前端 / 后端审计与优化提示词（本地文档，不随 npm 包发布）。
- `tests/` —— node:test 测试与聚合入口（不随 npm 包发布）。
- `scripts/check-dispatcher-rules.mjs` —— 规则锚点自检：R0–R9 每节内锚点 + Windows 附则标记，缺任一锚点即 exit 1 并指名。
- `scripts/check-syntax.mjs` —— 递归遍历 `lib/`、`presets/octavia/`、`scripts/`、`tests/` 下的 `.js`/`.mjs` 源文件逐个跑 `node --check` 并报告检查数量。

## 0.4.3 变更摘要（相对 0.4.2）

- 模型路由：R2 [Unlisted] 与守卫语义对齐（`(no LLM providers)` 表示 allowlist 已生效但清单内 provider 未注册；省略 provider/model 仅当当前路由或宿主 defaultRoute 本身在清单内才通过）；[Listed] 说明清单行按第一个 `/` 切分，model 保留斜杠后原文（可含 `/`）。`subagent-routes.mjs` 的继承路由改读 `agent.model.current()`（宿主同源），只传 `reasoning_effort` 给出与宿主一致的诊断。
- 规则与锚点：新增「审查三态」（确认/存疑/排除）与误报护栏条款；`check-dispatcher-rules.mjs` 同步锚点（75 → 84 markers）；新增独立快照 `tests/dispatcher-anchors.snapshot.json`，规则与锚点协同删改不再全绿。
- `dispatch-guard.mjs`：删除对宿主不存在的 `SubagentRuntime.list()` 的死探测，`agents.list` 是运行子代理的唯一来源。
- 客户端（`lib/client.js`）：`select()` 提交值在投影追上前不被陈旧投影覆盖；busy 改用 `aria-disabled` 保持键盘焦点；回答中提示改用互补文案 `quick.hint.running`，不再与 accessible name 重复播报；`sessionStorage` 记住的 previous preset 随会话离场或名单变化清理；`load()` 尾部异常转 warn。
- 宿主设置：契约拆到零依赖 `lib/host-config.js`（`createConfigSchema(z)` / `resolveConfig` / `validateResolvedConfig`）；`idleReclaimSteps` schema 改 `z.natural()` 且 `resolveConfig` 再拒小数/负数/非数字；必含源文件 28 → 29 项（`lib/host-config.js`）。
- 打包：stale tarball 清理先 lstat 预检（失败不丢旧发布物）；`--publish` 成功后 staging 清理失败仅 warn 并 exit 0（`scripts/staging-cleanup.mjs`）；`pack.mjs` 拒绝 `--keep` 与 `--major/--minor/--patch` 同传；`check-syntax.mjs` 递归扫描（33 → 37 文件）；`--registry`/`--tag` 在 Windows `npm.cmd` 回退路径拒绝 shell 元字符。
- 许可归属统一：`lib/index.js`、`lib/yaml-subset.js` 整文件按 Apache-2.0；README / NOTICE / `presets/octavia/NOTICE` 三处表述一致（MITNC 清单不含宿主声明部分，Apache 清单含 `agent.cordis.yml`、`lib/index.js`、`lib/yaml-subset.js`、`icon.svg`、`cordis.patch.yml`）。
- 测试：`npm test` 161 → 178（新增 R2/H2/H3/H5/H8/H9/H10/J2/J4/J5/J6/J7/J9/J10 用例与独立锚点快照）；CI 模拟（无 node_modules 副本）`node --test tests/` exit 0；`check:rules`、`--self-test`、`check:syntax`（37 files）、`pack:dry-run`（29 sources）全绿。

## 0.4.2 变更摘要（相对 0.4.1）

- 注入提示词精简（行为规则不缺失；锚点、硬数字与测试断言全部保持）：`dispatcher-rules.mjs` 规则全文 9,833 → 9,406 字符（含附则；`DISPATCHER_RULES` 9,565 → 9,138）。R-G 编号收拢为连续的 G1–G9（提问预算 G6、假设退出 G7、提问入口与降级 G8、fact-check 派发 G9），R-W 的引用同步为 G2、G9 引用 G3，`scripts/check-dispatcher-rules.mjs` 的 `RG_MARKERS` 同步；「Tier」改「档位」，措辞收紧。
- `agent.cordis.yml`：persona 前缀 366 → 353 字符；plan-mode `section` 2,215 → 1,646 字符，规则全部保留。
- 随包 `frontend-evidence` skill：`SKILL.md` 正文 2,810 → 2,391 字符（-14.9%；总 3,016 → 2,597），三条红线、A–F 六个 playbook 与输出清单保留。
- 工具描述与目录文案（`fact_register`、`tool_activate`、`CURATED_TOOL_SUMMARIES`、`renderCatalogText` 散文）：模型可见文本 9,570 → 8,058 字符（-15.8%），参数名、限值、调用契约与测试断言字符串不变。
- 模型可见提示词资产合计约 24,794 → 21,854 字符（-11.9%）；`npm test` 161/161、`check:rules`、`--self-test`、`check:syntax`（33 files）、`pack:dry-run`（28 sources）全绿。

## 0.4.1 变更摘要（相对 0.4.0）

- 预设组成：`agent.cordis.yml` 挂载 `progress-updates` 与 `time-context` 两行；`tool-result-pruner` 阈值改为 8192/4096/1024；`tool-registry-ptc` 预算 pin 为 `maxSubCallsPerMinute: 1024`、`maxParallelSubCalls: 10`（与当前宿主默认一致）；`minimal-prompt.mjs` 保留 `behavior:progress-updates` 节。
- PTC 分页（F-01）：`system-prompt/assemble` 不再安装工具限制（宿主先渲染 `tools:sdk` 并固定本步 bindings，assemble 里改限制会与模型看到的 SDK 不一致）；限制改由 `agent/created`（可读到全量面的 native root）与 `tools/post-execute`（顶层调用结束后）同步，下一个模型步生效；同一 deny 集在 PTC root 下复用已装限制不重装，native root 每次重同步会先解除旧限制以重读隐藏工具再重装；`tools/post-execute` 用 `result.isError` + `exec.callId` 避免把失败的 native `tool_activate` 重放为激活；`agent/disposed` 解除限制并清两处缓存。
- PTC 文案：`tool_activate` 的描述、already-active 错误、激活结果、精选摘要与目录措辞按 `wirePresentationFor(agent)` 区分 PTC（`await tools.<name>({ ... })`）与 native（on the wire / 直接调用），不再在 PTC 下承诺“on the wire”。
- 工具事实与规则：`fact_register` 把 `fact`/`tag`/`revoke` 的空白折叠为单行（tag ≤ 40 字符、去方括号、空标签视为无）；native `tool/call`/`tool/result` 中失败的调用既不记入事实也不撤销事实；`working-context` 的 active namespace 同样排除失败调用；`subagent-routes` 改为无默认子路由时继承父路由并按 allowlist 校验（此前误报 missing pair），有默认路由但未授权时直接点名该默认路由，半对参数不指责父/默认路由；dispatcher R2 按 `list_subagent_models` 实际输出改写；`web_search` 摘要更正为默认最多 10 个 query（宿主 `WEB_SEARCH_MAX_QUERIES = 10`）。
- 客户端：`composed()` 加 10 s 超时；`null` 结果作负缓存（不再泄漏进 lever 状态）；`api-session/status` 订阅失败写一条 warn 且不阻断加载；按钮增加 `aria-describedby` 指向视觉隐藏的当前提示；错误文案与已激活指示灯/边框在浅/深主题下改用满足 WCAG 对比度的字面量（复算值：浅色 error 5.15:1、浅色 lamp 5.02:1、暗色 error 6.14:1；旧宿主 token 浅色 error 4.50:1、暗色 4.24:1、浅色 lamp 1.90:1）。**视觉未验证**：未在 DSH Web GUI 实拍同视口/同主题 Before/After 截图；上述为 WCAG 公式复算，真实宿主 token 与浏览器渲染未实测（视觉模型/像素 diff 未跑）。
- 构建/宿主：`build-package.mjs` 拒绝删除同名目录（`lstatSync` + `BuildError` 指名路径）；`--publish` 成功后的旧 tarball/备份清理失败只警告并保留新版本/新 tarball、exit 0，未发布时的清理失败仍回滚；`release.cmd` 加 SPDX 头（保持 CRLF）；`lib/index.js` 的 `!!js` 只接受单行表达式，拒绝 `|`/`>` 块标量指示符；YAML 子集解析器拆到零依赖的 `lib/yaml-subset.js` 以便测试。

---

## 致谢与许可

**本包原创部分（MITNC-1.0）**：`presets/octavia/preset.yml` 元数据、locale 字符串、客户端切换按钮、打包脚本（`scripts/`）、随包 `frontend-evidence` skill（`presets/octavia/frontend-evidence-skill.mjs` 与 `presets/octavia/skills/frontend-evidence/SKILL.md`），以 **MIT + NO CLAUDE License (MITNC-1.0)** 发布，SPDX-License-Identifier: `LicenseRef-MITNC-1.0`，全文见 `LICENSE`。MITNC-1.0 是源码可得协议，不是 OSI 认可的开源协议：它对 LICENSE 第 2 节定义的被排除方（Anthropic, PBC 及其关联方）保留全部权利。

**Apache-2.0 部分**：改编自 [dsh-liangshen](https://github.com/zhu1090093659/dsh-web)（@linxin666，Apache-2.0）的机制实现文件（`agent.cordis.yml`、`minimal-prompt.mjs`、`tool-catalog.mjs`、`tool-activate.mjs`、`working-context.mjs`、`paging.mjs`、`wire-presentation.mjs`、`fact-ledger.mjs`、`subagent-routes.mjs`、`dispatch-guard.mjs`、`lib/index.js`、`lib/yaml-subset.js`、`icon.svg`、`cordis.patch.yml`）与 `presets/octavia/dispatcher-rules.mjs` 保持 Apache-2.0（`lib/index.js` 整文件含 octavia 改写部分，不属于 MITNC-1.0）。dispatcher 规则是对 dsh-liangshen 所带梁神 Dispatcher Rules 块的中文改编（规则概念源自 MIT 的 [dsh-chatgpt-subscription](https://github.com/Aa728848/dsh-chatgpt-subscription)，经梁神传入），按 octavia 的验收与波次机制重写，该文件同样按 Apache-2.0 处理。这些第三方组件各自保留原许可，不随本包重新授权，详见 `NOTICE` 与随包的 `LICENSES/Apache-2.0.txt`。

**MIT 来源**：DeepSeek Harness 内置 preset 组合（Copyright DeepSeek）、[dsh-anchored-standard](https://github.com/xiaobright/dsh-anchored-standard)（Copyright (c) 2026 xiaobright, portions Copyright (c) 2026 DeepSeek）与 [dsh-chatgpt-subscription](https://github.com/Aa728848/dsh-chatgpt-subscription) 为 MIT 许可；其归属记录于 `NOTICE`，MIT 许可全文随包提供于 `LICENSES/MIT.txt`。
