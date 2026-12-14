# 实施任务（tasks.md）

## 1. 录制服务（主进程）

- [x] 1.1 新增 `src/main/recording/recordingCipher.ts`：TXREC1 流式加密写入器（magic/iv/NDJSON/tag）与整文件解密读取；`recordings.key` 的加载/生成（KeyProtector 托管）
- [x] 1.2 新增 `src/main/recording/sessionRecorder.ts`：start/output/stop 状态机、开关热切换、纯文本日志（去 ANSI）、列表/读取/删除/asciinema v2 生成；单测（加密回读一致、开关切换、日志去色、导出格式、损坏文件跳过）
- [x] 1.3 `sessionManager.ts` 挂钩：输出合并点写录制、打开/关闭/断开时 start/stop
- [x] 1.4 `shared/types.ts`：`Settings.sessionRecordingEnabled` / `sessionLogEnabled`；录制摘要/读取/导出类型；IPC 通道与 `RendererApi`；`settingsStore` 默认值
- [x] 1.5 `appContext.ts` 装配；`ipc.ts` 列表/读取/删除/导出（保存对话框）；preload 暴露；`evRecordingState` 事件

## 2. 回放器与入口（渲染层）

- [x] 2.1 新增 `RecordingsDialog.vue`：录制列表（连接名/时间/时长/大小）、回放入口、导出、删除确认、空态
- [x] 2.2 回放器：xterm 重放、播放/暂停、时间轴拖动快速定位、时间显示
- [x] 2.3 `App.vue`：标签栏「录制」入口、录制红点（订阅 `evRecordingState`）
- [x] 2.4 `SettingsPanel.vue`：新增「录制与日志」分组（加密录制 / 纯文本日志开关与说明）
- [x] 2.5 i18n 中英键对齐；`SettingsPanel.test.ts` fixture 同步新增字段

## 3. 验证

- [x] 3.1 `npm run typecheck` + `npx vitest run` 全绿；prettier 触碰文件
- [x] 3.2 `npx openspec validate session-recording --strict`
- [x] 3.3 `npm run dev` 用户预览（开启录制 → 会话操作 → 列表/回放/拖动/导出 asciinema）
- [x] 3.4 提交并更新 `execution-log.md`
