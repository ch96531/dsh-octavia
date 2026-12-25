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

本仓库用 `scripts/build-package.mjs` 打包，产物统一放在 `publish/`（当前：`publish\dsh-octavia-0.2.0.tgz`，23 个文件，含 lib / presets / locale / cordis.patch.yml）。

在 DeepSeek Harness 里装（两种方式任选）：

```bash
# 1) 官方 CLI（会 pnpm 安装并把包加进该 profile 的 bundles）
dsh plugin --profile desktop add D:/CodeProjectDir/dsh-octavia/publish/dsh-octavia-0.2.0.tgz
# 或者用本地目录做 link（开发时改完即时生效）
dsh plugin --profile desktop add D:/CodeProjectDir/dsh-octavia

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

脚本零依赖（Node >= 18），打包后会校验 tarball 里必须有 `package.json`、`lib/index.js`、`cordis.patch.yml`，并拒绝把 `node_modules/`、`publish/`、`scripts/` 打进包内。

## 快捷按钮

插件自带 Web 客户端（`lib/client.js`，通过 `dsh.client` 声明）。新开会话时，对话输入框左侧工具行会多出一个「octavia」按钮：

- 未选 octavia 时，点一下切到 octavia 预设（需要当前会话尚未开始，即空白新会话）。
- 已选 octavia 时，再点一下切回切换前的预设（通常是官方默认预设）。
- 会话一旦开始就无法再切预设，按钮自动隐藏；`agentPresets` 不可用或 octavia 预设未注册时按钮也不显示。

该按钮复用 `ctx.remote.agentPresets.list()/select()` 与宿主的预设切换逻辑，不依赖梁神插件，也不需要修改 DSH 本体。

> 注意：插件要求 `@deepseek-ai/schemastery`（已在 dependencies，pnpm 会带）；**不要**用 `npm install` 装进这个仓库后把 `node_modules` 一起发布——`npm pack` 不会带 node_modules，装端由 profile 的 pnpm 解析。

## 结构

- `lib/index.js` —— 宿主半边：激活时向 `agentPresets` 注册表声明预设，设置变更时重新声明。
- `lib/client.js` —— 浏览器半边：在 `conversation.input.left` 槽位注册 octavia 快捷切换按钮。
- `presets/octavia/`
  - `preset.yml` + `agent.cordis.yml` —— 预设组成（persona、minimal-prompt、工具目录、分页、事实台账、派单守卫、子代理路由、委派组等）。
  - `dispatcher-rules.mjs` —— octavia 的中文调度规则全文（R0/R-G/R1/R-T/R2/R5/R6/R-W/R7/R8/R9 + 反模式 + Windows 附则）。
  - 其余 `.mjs` 为 minimal-prompt / tool-catalog / paging / dispatch-guard 等机制实现。

## 致谢与许可

本包自身原创部分（octavia 预设元数据与规则、客户端切换按钮、打包脚本）以 **MIT + NO CLAUDE License (MITNC-1.0)** 发布，SPDX-License-Identifier: `LicenseRef-MITNC-1.0`，全文见 `LICENSE`。MITNC-1.0 是源码可得协议，不是 OSI 认可的开源协议：它对 LICENSE 第 2 节定义的被排除方（Anthropic, PBC 及其关联方）保留全部权利。

组成文件的机制实现改编自 [dsh-liangshen](https://github.com/zhu1090093659/dsh-web)（@linxin666，Apache-2.0）；dispatcher 规则源自其继承的梁神 Dispatcher Rules 骨架，按 octavia 的验收与波次机制中文重写。这些第三方组件各自保留原许可，不随本包重新授权，详见 `NOTICE`。