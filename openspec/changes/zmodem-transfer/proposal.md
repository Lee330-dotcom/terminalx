# Proposal: A7 rz/sz（ZMODEM）

## Why

运维在远端主机上习惯用 `sz` / `rz` 快速取一个日志、塞一个补丁，现版本终端无法识别 ZMODEM 起始帧，`sz` 执行后远端干等、用户只能退回 SFTP。这是 FinalShell / SecureCRT 的招牌体验，P1 缺口。

## What Changes

1. **ZMODEM 检测**：终端输出流中识别 lrzsz 起始帧（`sz` 的 ZRQINIT、`rz` 的 ZRINIT），非传输数据零影响透传。
2. **双向传输**：远端 `sz` → 弹出目录选择后接收并存盘（多文件自动命名避冲突）；远端 `rz` → 弹出本地文件选择后发送（支持多选）。
3. **终端内进度**：终端右下角浮层展示阶段、文件名、`序号/总数`、字节进度与百分比、取消按钮，完成/失败短暂展示后自动收起。
4. **输入挂起**：检测到传输或传输进行中，键盘输入不写入远端；结束/取消后自动恢复。

## Capabilities

### New Capabilities

- `zmodem-transfer`：终端内 rz/sz 检测、双向文件传输、进度浮层与输入挂起。

## Impact

- **渲染层**：新增 `utils/zmodem.ts`（Sentry 封装、双向上传/接收流程）与 `ZmodemOverlay.vue`；`TerminalView.vue` 数据流改经 ZMODEM 嗅探、输入挂起与浮层挂载；i18n 中英对齐。
- **主进程**：新增目录选择（默认「下载」）与分块落盘 `zmodemSaveFile`（basename 清洗、目标目录内防穿越、同名自动加序号）；单测覆盖。
- **共享类型 / preload**：新增 2 个 IPC 通道与 `RendererApi` 方法。
- **依赖**：新增 `zmodem.js`（成熟实现，README 声明对 lrzsz 双向互操作；本项目不使用其 Browser 助手，收发流程自管以便进度与落盘）。
- **安全边界**：传输只发送 ZMODEM 协议帧，不向远端 shell 注入任何命令；接收写盘仅限用户所选目录。

## Acceptance

- 与常见 lrzsz 互通：远端 `sz /path/file` 可接收保存；远端 `rz` 可选择文件发送，远端落盘完整。
- 传输中终端键盘输入挂起，结束后恢复；取消后远端命令退出、shell 可用。
