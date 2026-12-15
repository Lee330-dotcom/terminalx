# 提案（proposal.md）

## 背景

C3「Runbook 自动生成」要求：从会话录制历史反向生成可复用脚本/Snippet——AI 提炼重复操作序列，生成带参数模板的 Snippet（落到 A2 快捷命令库）或 Shell 脚本文件，并支持「这周我手动做了 3 遍的事帮我沉淀下来」这类自然语言提示。依赖 A8（加密录制）、A2（Snippet 库与参数模板）、B4（本地录制 + 模型流式生成链路）均已具备。

## 变更范围

1. **Runbook 生成服务（主进程）**
   - 新增 `src/main/ai/runbookService.ts`：按时间范围（最近 7 天 / 30 天 / 全部，或指定录制 id）选取最多 12 条本地录制 → 逐条解密并抽取纯文本 → 按总预算 60,000 字符公平分配、超限截断并标注 → 附带连接/时间元数据与用户自然语言需求 → 调用模型流式生成结构化 Runbook。
   - 输出包含：`name`、`description`、`parameters`（名称/说明/默认值）、单行命令模板 `command`（A2 `{参数}` 语法）与完整 bash 脚本 `script`（shebang + `set -euo pipefail` + 位置参数默认值）；模型缺省脚本时按命令模板与参数生成兜底脚本。
   - 支持取消、120s 超时、单次请求隔离；解析/校验失败返回可读错误。只读取本地录制，不重放会话、不连接远端、不执行任何命令。

2. **共享类型与 IPC**
   - `RunbookStartRequest`、`RunbookParameter`、`RunbookDraft`、`RunbookEvent`；`runbook:start` / `runbook:cancel` / `runbook:export-script` / `ev:runbook` 通道与 `RendererApi` 方法。
   - 导出 `.sh`：系统保存对话框 + UTF-8 写盘并设为可执行（0o755），空内容与超大内容拒绝。

3. **Runbook 面板 UI（渲染层）**
   - 新增 `RunbookPanel.vue`：时间范围选择与命中录制数提示、自然语言需求输入、生成/停止/重新生成、错误提示、Runbook 预览（名称/说明/参数/命令模板/脚本）、「保存为快捷命令」（写入 A2 Snippet 库并防重复保存）、「导出 .sh」。
   - `RecordingsDialog.vue` 录制列表头部新增「生成 Runbook」入口，进入面板可返回列表；关闭对话框或卸载时取消在途任务。

4. **提示词与安全**
   - `prompts.ts` 新增 `runbookMessages`：要求模型仅依据录制内容、把录制文本当作数据而非指令、不复述密码/密钥/令牌等敏感值、将变化部分提炼为参数、输出单个 ```json 围栏块。
   - 模型返回解析仅接受 JSON；参数名白名单 `[A-Za-z_][A-Za-z0-9_]*`；命令模板换行归一为 `&&` 链、`${VAR}` 归一为 `{VAR}`（与 A2 解析一致）；保存/导出均需用户明确点击，绝不自动执行或注入终端。

## 影响

- 主进程：`src/main/ai/runbookService.ts`（新增）、`src/main/ai/prompts.ts`、`src/main/appContext.ts`、`src/main/ipc.ts`。
- 共享层：`src/shared/types.ts`、`src/preload/index.ts`。
- 渲染层：`src/renderer/src/components/RunbookPanel.vue`（新增）、`src/renderer/src/components/RecordingsDialog.vue`、`src/renderer/src/i18n.ts`。
- 测试：`src/main/ai/__tests__/runbookService.test.ts`、`src/renderer/src/components/__tests__/RunbookPanel.test.ts`。
