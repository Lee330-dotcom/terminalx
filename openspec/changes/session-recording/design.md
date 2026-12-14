# 设计（design.md）

## D1. 挂钩点：SessionManager 的输出合并点

`SessionManager.flush()` 每 16ms 把远端输出合并为一块后 `emitData` 给渲染层；录制在同一位置取同一块字节（`recorder.output`），保证回放内容与终端所见一致，且天然带块级时间戳。会话打开时 `start(sessionId, connectionId, size)` 记录元数据；用户关闭、远端断开时 `stop` 收尾。重连不拆分录制（同一 sessionId 持续追加），与用户对「一次会话」的直觉一致。

## D2. 文件格式：流式 AES-256-GCM + NDJSON

```
偏移 0        magic "TXREC1\0\0"（8B）
偏移 8        IV（12B）
偏移 20       密文：NDJSON（UTF-8）
末尾 16B      GCM auth tag
```

- 第一行 `{"kind":"meta",...}`：版本、sessionId、connectionId、startedAt、cols、rows；
- 后续行 `{"t":<相对毫秒>,"d":"<base64 输出块>"}`；
- 写入用 `createCipheriv` 流式 update，关闭时 final + tag；读取用最后 16B 作 tag 校验后解密。

选 GCM 流式而非逐块独立加密：块数多（终端输出），逐块 IV/tag 开销大；整文件 tag 满足验收「AES-256-GCM 加密落盘」。崩溃产生的半截文件读取时按损坏跳过，列表标记为不可读（不阻塞其他录制）。

## D3. 密钥：独立录制密钥，复用 vault 的托管模式

`recordings.key` 存 `{version:1, wrappedKey}`，`wrappedKey` 为 32B 随机主密钥经 `KeyProtector`（生产环境 `SafeStorageProtector`，即系统钥匙串）加密后的 base64——与 `CredentialVault` 相同的保护级别与加密原语，但不与凭据库共用主密钥（职责隔离，凭据与录制生命周期不同）。

## D4. 开关语义

- 设置项默认关闭（隐私与磁盘占用考虑）；分组内明示加密/明文差异。
- 每次输出时比对当前开关与录制文件打开时的开关：不一致则结束当前文件；若新状态仍需记录则开新文件。这样中途开启/关闭立即生效，不需要重启会话。
- 只有「录制或日志任一开启」才创建文件；只开日志时写入 `<id>.log`；同时开启时两者并行写。

## D5. 回放：事件流 + 快速重放定位

- 录制读取返回 `{meta, events:[{t,d}]}`；渲染层一次性 base64 解码为字节数组。
- 播放：按相邻事件时间差 setTimeout 逐块 `term.write`，保留原始节奏；暂停清除定时器。
- 拖动时间轴：暂停 → `term.reset()` → 将目标时间前的事件合并为单次写入（不做延迟）→ 从该点继续播放。事件量在终端场景通常可接受，避免引入关键帧快照的复杂度。
- 回放终端尺寸取录制元数据 cols/rows，不随窗口自适应缩放。

## D6. asciinema v2 导出

主进程按事件流生成：

```
{"version":2,"width":cols,"height":rows,"timestamp":<startedAt 秒>,"title":<连接名或会话 id>}
[<相对秒>,"o","<UTF-8 文本>"]
```

输出块用 `StringDecoder` 跨事件解码，避免多字节字符被块边界截断。由保存对话框选择路径，默认 `<录制 id>.cast`。

## D7. 录制状态事件

主进程在文件打开/关闭时发送 `evRecordingState {sessionId, active}`；渲染层在对应标签标题旁显示红点，用户无需打开列表即可知道该会话正在录制。仅加密录制计入（纯文本日志不显示红点，避免误导为「加密录制中」）。

## D8. 限制

- 仅 SSH 会话录制（`SessionManager` 数据流）；本地终端接入同一体系留待后续。
- 不做自动清理/保留策略（后续可加，不阻塞 A8 验收）。
- 拖动定位的快速重放会将目标时间前所有事件一次性写入，超长录制（数十 MB）可能有一次明显停顿，属已知取舍。
