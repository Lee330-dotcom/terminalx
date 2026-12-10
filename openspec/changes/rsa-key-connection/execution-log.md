# 执行日志（execution-log.md）

## 2026-12-10

- 实现第二部分（MCP 写命令确认）：
  - 新增 `src/main/ssh/commandApprovalGate.ts`、`src/renderer/src/stores/mcpConfirm.ts`、`src/renderer/src/components/McpConfirmDialog.vue`
  - `mcpService.ts` `confirm` 分支接入确认闸门；拒绝返回结构化错误，`reject` / `auto` 语义不变
  - `appContext.ts` 挂载闸门并广播 `ev:mcp:confirm`；`ipc.ts` / `preload` 增加应答通道
  - `SettingsPanel.vue` 增加确认超时设置（默认 120s，范围 5s–600s）
- 补齐克隆连接凭据继承（FR-8）与「测试连接」登记公钥提示（FR-7）
- 新增/扩展测试：
  - `src/main/ssh/__tests__/keyManager.test.ts`
  - `src/main/ssh/__tests__/commandApprovalGate.test.ts`
  - `src/main/store/__tests__/connectionStore.test.ts`（cloneConnection 5 场景）
  - `src/main/mcp/__tests__/mcpService.test.ts`（批准执行 / 拒绝不执行 / reject 直达 / auto 不触发闸门）

## 验证记录

- `npm run typecheck`：通过（node + web）
- `npm run test`：45 个测试文件 / 433 用例全部通过
- `npm run dev` + CDP 第二实例（临时 userData，复用 5173 dev server）UI 走查：
  - 新建连接默认「验证方式=私钥」「生成新密钥（RSA 4096）」选中
  - 生成密钥返回 `ssh-rsa ...` 公钥、不含私钥明文，回填私钥路径；复制/打开堡垒机/三步引导均渲染
  - 扫描 `~/.ssh/`：RSA 密钥可选，ed25519 显示「类型不匹配（需 RSA）」且按钮禁用
  - 注入 `mcpConfirm` 队列后确认弹窗正常渲染（连接名、风险等级、判定原因、命令、拒绝/允许执行）

## 备注

- dev 实例启动时 8080 被已安装的 terminalX 占用，MCP 服务未启动（不影响上述 UI 走查）。
- 预览生成的测试私钥已删除。
