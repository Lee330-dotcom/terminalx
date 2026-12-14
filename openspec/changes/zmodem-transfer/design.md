# Design: A7 rz/sz（ZMODEM）

## 决策

1. **协议实现用 `zmodem.js`，不用 SFTP 通道**：需求原文的「走 SFTP 通道」需要知道远端 shell 当前目录，而本项目硬性禁止向远端 shell 注入命令（含 `pwd` 探测）。协议级实现无此依赖：`rz`/`sz` 的帧流本身完成握手与数据搬运，且库对 lrzsz 有双向互操作说明。不使用其 `Zmodem.Browser.*` 助手（依赖 `<a download>`、FileReader 回调），收发流程自管以便精确进度。
2. **挂载点在渲染层 TerminalView**：每个终端窗格已独享 `onSessionData` 与 `sendInput`，逐窗格建 `Zmodem.Sentry`。Sentry 把非 ZMODEM 数据经 `to_terminal` 原样回写 xterm；确认会话后数据只进 session，不再落屏。
3. **检测与确认分离**：Sentry 检测到起始帧只置 `pending-send`（远端 `rz`，角色 send = 我方发送）或 `pending-receive`（远端 `sz`，角色 receive = 我方接收），不自动确认。浮层给一个主按钮触发本地对话框：发送弹隐藏 `<input type=file multiple>`；接收先选目录（主进程 dialog，默认「下载」），用户取消则 `detection.deny()`（发送 CAN 中止序列，远端 lrzsz 退出）。
4. **发送**：`session.send_offer({name,size,mtime,files_remaining,bytes_remaining})` → 64KiB 切片读 `File.slice().arrayBuffer()` → `xfer.send(chunk)`，最后一片 `xfer.end()`；全部完成后 `session.close()`。接收：`offer.accept()`（默认 spool Uint8Array 载荷）→ `zmodemSaveFile(dir,name,chunks)` 主进程顺序写盘。
5. **写盘安全**：`sanitizeFileName` 取 basename、剔控制字符；目标路径 resolve 后必须仍在所选目录内；同名自动 `name (1).ext` 递增，绝不覆盖。
6. **输入挂起**：`TerminalView` 的 `term.onData` 在 `client.busy` 时直接 return；进入忙态时清空命令提示缓冲。Sentry 确认会话期间 xterm 不接收协议数据。
7. **取消/清理**：进行中取消 → `session.abort()`（远端收到 CAN 终止）；组件卸载/会话关闭 → 若忙则 abort。`session_end` 或 `close()` 完成 → `done`（1.8s 后浮层收起）。
8. **限制**：发送无背压控制（zmodem.js 不暴露 ACK 流控），超大文件建议走 SFTP；接收整文件驻留内存（与 zmodem.js spool 模型一致）。

## 类型

```ts
type ZmodemPhase = 'pending-send' | 'pending-receive' | 'sending' | 'receiving' | 'done' | 'error' | 'canceled'
interface ZmodemProgress { fileName: string; index: number; count: number; bytes: number; total: number }
interface ZmodemState { phase: ZmodemPhase; progress?: ZmodemProgress; message?: string; savedTo?: string }
```

## IPC

- `zmodem:choose-dir` `(defaultDir?: string) => string | null`（`showOpenDialog` openDirectory + createDirectory）
- `zmodem:save-file` `(dir: string, name: string, chunks: Uint8Array[]) => { path: string }`

## 测试

- 主进程落盘：清洗穿越路径、同名避让、分块顺序写入。
- 渲染层客户端（注入假 Sentry）：普通输出透传、检测后进入 pending、取消 → deny、确认发送/接收的进度与结束状态、busy 期间不落屏。
- 检测冒烟（真 zmodem.js + 经典 lrzsz 帧）：`**\x18B00...` 判为 receive、`**\x18B0100000023be50` 判为 send。
- 真实互通：预览阶段对实际 Linux 主机执行 `sz` / `rz` 验证（本机无 lrzsz）。
