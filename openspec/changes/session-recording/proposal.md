# 提案（proposal.md）

## 背景

A8「会话日志与录制回放」要求为会话输出建立可审计的地基：输出级录制（时间戳 + 输出块）本地加密存储、可选纯文本日志、按时间轴回放，并支持导出 asciinema v2。它同时是 C 类「会话 AI 摘要」与审计功能的数据来源。

## 变更范围

1. **录制服务（主进程）**
   - 新增 `SessionRecorder`：在 `SessionManager` 的输出合并点挂钩每个会话的输出块，按 16ms 合并窗口写入带相对时间戳的事件流。
   - 加密落盘：AES-256-GCM（复用 `credentialVault` 的加密原语与 `KeyProtector` 主密钥托管模式），文件格式 `TXREC1` 魔数 + 12B IV + 密文 NDJSON + 16B GCM tag。
   - 可选纯文本日志：同一开关组下按会话 append `<id>.log`，去除 ANSI 控制序列。
   - 录制开关：设置项 `sessionRecordingEnabled`（加密录制）与 `sessionLogEnabled`（纯文本日志），默认关闭；中途切换会结束当前文件并按新状态重新开始。
2. **录制管理 IPC**：列表（元数据/时长/大小）、读取（回放事件流）、删除、导出 asciinema v2（保存对话框）。
3. **回放器（渲染层）**
   - 录制列表对话框：连接名、开始时间、时长、大小；操作：回放 / 导出 / 删除。
   - 回放视图：xterm 重放输出事件；播放/暂停、时间轴拖动（拖动时快速重放到目标点）、时间显示。
4. **入口与状态**：标签栏「录制」按钮打开录制列表；录制中的会话标签显示红点（主进程事件 `evRecordingState`）；设置面板新增「录制与日志」分组。

## 安全边界

- 只记录会话输出（远端数据），不记录用户键盘输入；录制文件不落明文，主密钥由 safeStorage 托管（与凭据库同一保护级别）。
- 纯文本日志为显式可选开关，默认关闭，开启时在设置项旁明示「明文」。
- 录制写入失败不影响终端主流程（仅记录日志并停用该会话录制）。
- 不向远端 shell 注入任何命令。

## 影响

- 主进程：`sessionManager.ts`（挂钩）、`appContext.ts`（装配）、`ipc.ts`（通道）、新增 `src/main/recording/`。
- 共享层：`Settings` 两个开关、录制类型与 IPC 通道。
- 渲染层：`RecordingsDialog.vue`（列表 + 回放）、`App.vue`（入口/录制红点）、`SettingsPanel.vue`（分组）、`i18n.ts`。
- 存储：`userData/recordings/`（.txrec 与 .log）与 `userData/recordings.key`。
