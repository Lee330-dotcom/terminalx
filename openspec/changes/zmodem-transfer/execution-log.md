# 执行日志（execution-log.md）

## 2026-12-14

- 创建 change `zmodem-transfer`（proposal / design / tasks / specs），`openspec validate --strict` 通过。
- 实现：
  - 主进程写盘：新增 `src/main/zmodem/saveService.ts`——`sanitizeFileName`（basename、剔控制字符、空名回退）、目录内防穿越校验、同名 `stem (i)ext` 避让不覆盖、分块顺序写；单测 6 例。
  - 通道：`shared/types.ts` 增 `zmodemChooseDir` / `zmodemSaveFile` 与 `RendererApi` 两方法；`ipc.ts` 目录选择（openDirectory + 默认下载目录）与保存处理；preload 暴露。
  - 客户端：新增 `src/renderer/src/utils/zmodem.ts`——Sentry 按窗格嗅探；普通输出透传；检测 → pending（确认先于本地对话框，靠发送端 keepalive 保活远端）；发送走 `send_offer` + 64KiB 切片 + 进度；接收 `offer.accept` 内存 spool 与目录选择并行，落盘后展示路径；取消/abort/结束状态机。
  - 终端集成：`TerminalView.vue` 数据流改经 `zmodem.feed`；busy 期间 `onData` 挂起键盘输入；隐藏 `<input type=file>` 选择发送文件；保存目录记忆（`terminalx.zmodemSaveDir`）；挂载浮层；卸载 dispose。
  - 浮层：新增 `ZmodemOverlay.vue`——待确认/传输中（文件名、序号、字节、百分比、不确定进度动画）/完成（保存路径）/失败/取消；done 1.8s、error 5s 自动收起；全部 `--tx-*` 令牌。
  - i18n 中英键对齐（`zmodem.*`）。
- 互通缺陷修复（关键）：
  - lrzsz 须运行在 PTY 且 slave 端 raw 模式（canonical 行缓冲吞掉无换行的 ZACK 帧）；互通测试用 `python3` `pty.fork` + `tty.setraw` 建立双向转发代理，`script -q /dev/null` 在 vitest 内不可用。
  - zmodem.js 0.1.10 接收端缺陷：sz 以 ZCRCW（帧结束且要求 ACK）结束每个窗口，库只在「要求 ACK 且非帧结束」时发 ZACK，且帧结束子包后只接受 ZEOF 头；实际对端收到 ZACK 后继续发 ZDATA 头，首窗口后死锁。`zmodem.ts` 内 `patchFrameEndZack` 补发 ZACK 并恢复 ZDATA 头处理链，ZEOF 仍走库收尾。
- 验证：
  - `npm run typecheck` 通过（node + web）。
  - `npx vitest run`：54 文件 / 532 用例全部通过（新增 saveService 6、状态机 10、真 lrzsz 双向互通 2）。
  - 真实 sz/rz（PTY）双向 260KB 传输内容逐字节一致。
  - `npx openspec validate zmodem-transfer --strict` 通过。
  - i18n 双语键对齐。
- 用户预览确认通过（2026-12-14）。
