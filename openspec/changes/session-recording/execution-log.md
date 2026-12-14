# 执行日志（execution-log.md）

## 2026-12-14

- 创建 change `session-recording`（proposal / design / tasks / specs），`openspec validate --strict` 通过。
- 实现：
  - 加密原语：新增 `src/main/recording/recordingCipher.ts`——TXREC1 格式（magic 8B + IV 12B + AES-256-GCM 流式密文 + 末尾 16B tag），整文件单 tag 的 NDJSON 加密写入器与解密读取；`recordings.key` 随机 32B 主密钥经 KeyProtector（safeStorage）托管落盘，与凭据库同保护级别。
  - 录制服务：新增 `src/main/recording/sessionRecorder.ts`——start/output/stop 状态机，写盘串行化；事件为 `{t: 相对 ms, d: base64 输出块}`，首行 meta（sessionId/connectionId/startedAt/cols/rows）；开关每次写入时读取，中途切换自动收尾并按新开关重开；纯文本日志 `.log` 以 StringDecoder 跨块解码 + stripAnsi 去 CSI/OSC/控制符；列表/读取/删除（SAFE_ID 防穿越）；asciinema v2 导出（StringDecoder 跨事件防多字节截断）。
  - 数据流挂钩：`sessionManager.ts` 在输出合并点（16ms flush）旁路写录制，open/close/远端断开时 start/stop，resize 上报尺寸；构造器注入可选录制 sink，录制失败不影响终端主流程。
  - 装配与 IPC：`appContext.ts` 构造 SessionRecorder（flags 读 settings 缓存，onStateChange 广播 `evRecordingState`）；`ipc.ts` 列表/读取/删除/导出（保存对话框，默认 `${id}.cast`）；preload 暴露；before-quit 时 `closeAll()` 收尾。
  - 设置：`Settings.sessionRecordingEnabled` / `sessionLogEnabled`（默认关闭），settingsStore 增 `current()` 同步缓存供录制层读取；SettingsPanel 新增「录制与日志」分组。
  - 回放器：新增 `RecordingsDialog.vue`——列表（连接名/时间/时长/大小/列行）、xterm 重放（录制 cols/rows、主题跟随）、播放/暂停、时间轴拖动快速定位、导出 asciinema、删除确认、空态；App.vue 标签栏常驻「录制」入口 + 录制中标签红点（订阅 evRecordingState）。
  - i18n 中英键对齐（`recording.*`）；`SettingsPanel.test.ts` fixture 同步新增字段。
- 缺陷修复（用户预览反馈「点播放不动」）：
  - 根因：旧播放器进度只在事件写入瞬间跳变；实际录制中 0.3s→9.7s 无输出（堡垒机界面停留），等待期间画面/时间/滑块完全静止，观感为卡死。
  - 修复：进度改为真实时钟连续驱动（50ms tick 更新 positionMs，事件按时间戳到达写入），静默段如实保留；拖动/点击时间轴快速重放到目标时刻，播放中拖动从新位置续播；CDP 实测播放 1s→00:01、3s→00:03，点击 75%→00:13 画面同步快进，播放中拖至 60% 后正常续播。
- 验证：
  - `npm run typecheck` 通过（node + web）。
  - `npx vitest run`：55 文件 / 539 用例全部通过（新增 sessionRecorder 7 例：加密回读一致与密文无明文、开关热切换、日志去色、asciinema v2 跨事件多字节、损坏文件跳过、尺寸元数据、双开关关闭不落盘）。
  - `npx openspec validate session-recording --strict` 通过。
  - CDP 冒烟：标签栏「录制」入口、对话框空态、设置「录制与日志」分组渲染正常。
- 用户预览确认通过（2026-12-14）。
