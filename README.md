# dsh-octavia · octavia

DeepSeek Harness 的 agent 预设插件：**octavia**——并行协调程序员。先分诊、再定拓扑，把正交的活并行派给子代理，逐条初验、汇总终验，最后交裁决。

## 预设里的硬规矩（摘要）

- **R0 分诊**：L0 自己干；L1 至多派 1 个执行者；L2 才编排。按爆炸半径停，不按投入停。
- **R1 拓扑**：Lead-Core（紧耦合自己干）/ Hybrid（冻结接缝再派）/ Fan-out（≥3 个正交子任务全并行）。
- **R-T 波次**（octavia 增补）：调研波 → 自己消化成 spec → 实施波 → 独立验证波；**N 派 N 结账**，上一波没结完不开下一波；同一检查一个 owner；blocked 停下问人，不许猜。
- **R5 派单六要素**：Goal / Boundary（绝对路径）/ Constraints / Limits（写数字）/ Acceptance Criteria（可机械判定）/ Required Evidence。brief 自包含，按文件分片。
- **R6 两层验收**（octavia 增补）：每条完成通知**当场逐条初验**；全齐后**汇总终验**（跨条一致性 + 整批门禁 + Boundary 总检 + 汇总交付）。干净的 hand_back 不算失败。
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
npm run pack:build                            # 打包到 publish/（同时清理旧的同名 tarball）
npm run pack:dry-run                          # 只报告将要做什么，不改文件
node scripts/build-package.mjs --version 0.3.0        # 先改版本号再打包
node scripts/build-package.mjs --publish --tag next  # 打包后直接 npm publish
```

构建脚本自身零依赖（Node >= 18），但调用 `npm pack`，需要本机有可用的 npm CLI。构建前先校验版本号格式与必含源文件是否存在，打包后会校验 tarball 里必须有 `package.json`、`lib/index.js`、`lib/client.js`、`cordis.patch.yml`、预设文件与许可/声明文件等（完整清单见 `scripts/build-package.mjs` 的 `REQUIRED_ENTRIES`），并拒绝把 `node_modules/`、`publish/`、`scripts/` 打进包内；校验失败会还原 `package.json`。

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

## 测试

零依赖：只用 Node（>=18）内置的 `node:test`，不引入任何测试框架。

```bash
npm test                                    # = node --test tests/（tests/index.js 是聚合入口）
npm run check:rules                         # 规则锚点自检（见 scripts/check-dispatcher-rules.mjs）
node scripts/check-dispatcher-rules.mjs --self-test   # 验证缺锚点时确实报错
```

`tests/` 覆盖：dispatch-guard（计划模式只读门、委托门、睡眠门、三源 planMode、fail-open）、dispatcher-rules 锚点与 `withDispatcherRules` 幂等、fact-ledger 两种 wire 形状与去重/截断/撤销、subagent-routes 纯函数、tool-catalog 的 `parseToolsSdkSurface`（legacy `interface ToolArgsMap` 与新版 per-tool 围栏两种格式）、preset 组合回归（已退役的 workflow/Ralph 行、ralph 工具摘要与无效 subagent 配置键不得回归，宿主声明不再带退役包垫片，client inject 用 `remote:agentPresets` 冒号键）。

测试不进发布包：`package.json` 的 `files` 只含 `lib/**/*.js`、`presets`、`locale` 等，`npm pack` 不会带上 `tests/` 与 `scripts/`。

## 结构

- `lib/index.js` —— 宿主半边：激活时向 `agentPresets` 注册表声明预设，设置变更时重新声明。
- `lib/client.js` —— 浏览器半边：在 `conversation.input.left` 槽位注册 octavia 快捷切换按钮。
- `presets/octavia/`
  - `preset.yml` + `agent.cordis.yml` —— 预设组成（persona、minimal-prompt、工具目录、分页、事实台账、派单守卫、子代理路由、委派组等）。
  - `dispatcher-rules.mjs` —— octavia 的中文调度规则全文（R0/R-G/R1/R-T/R2/R5/R6/R-W/R7/R8/R9 + Windows 附则）。
  - 其余 `.mjs` 为 minimal-prompt / tool-catalog / paging / dispatch-guard 等机制实现。
- `tests/` —— node:test 测试与聚合入口（不随 npm 包发布）。
- `scripts/check-dispatcher-rules.mjs` —— 规则锚点自检：缺任一锚点即 exit 1 并指名。

## 致谢与许可

本包自身原创部分（octavia 预设元数据与规则、客户端切换按钮、打包脚本）以 **MIT + NO CLAUDE License (MITNC-1.0)** 发布，SPDX-License-Identifier: `LicenseRef-MITNC-1.0`，全文见 `LICENSE`。MITNC-1.0 是源码可得协议，不是 OSI 认可的开源协议：它对 LICENSE 第 2 节定义的被排除方（Anthropic, PBC 及其关联方）保留全部权利。

组成文件的机制实现改编自 [dsh-liangshen](https://github.com/zhu1090093659/dsh-web)（@linxin666，Apache-2.0）；dispatcher 规则是对其所带梁神 Dispatcher Rules 块的中文改编（规则概念源自 MIT 的 [dsh-chatgpt-subscription](https://github.com/Aa728848/dsh-chatgpt-subscription)，经梁神传入），按 octavia 的验收与波次机制重写，该文件同样按 Apache-2.0 处理。这些第三方组件各自保留原许可，不随本包重新授权，详见 `NOTICE` 与随包的 `LICENSES/Apache-2.0.txt`。
