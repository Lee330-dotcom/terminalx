# 实施任务（tasks.md）

## 1. 共享类型

- [ ] 1.1 `src/shared/types.ts`：`ConnectionMeta.jumpChain`、`ConnectionInput.jumpChain`
- [ ] 1.2 `src/shared/types.ts`：`TunnelType` / `TunnelConfig` / `TunnelState` / `TunnelInput`
- [ ] 1.3 `src/shared/types.ts`：`IpcChannels` 新增 `tunnelList/Create/Update/Delete/Start/Stop` 与 `evTunnelState`
- [ ] 1.4 `src/shared/types.ts`：`RendererApi` 新增对应方法

## 2. 主进程：跳板链

- [ ] 2.1 新增 `src/main/ssh/jumpChain.ts`：`resolveJumpChain`（递归展开 + 环检测 + 缺失连接报错）
- [ ] 2.2 新增 `src/main/ssh/jumpChain.ts`：`connectThroughChain`（forwardOut 逐级建链、每跳指纹校验、错误带跳位、清理钩子）
- [ ] 2.3 `src/main/ssh/config.ts`：`SshConnectConfig` 增加 `cleanup` 钩子字段
- [ ] 2.4 `src/main/ssh/connectionManager.ts`：连接关闭时调用 `cleanup`
- [ ] 2.5 `src/main/appContext.ts`：`buildConfig` 接入跳板链解析与建链
- [ ] 2.6 `src/main/store/connectionStore.ts`：读写 `jumpChain` 字段

## 3. 主进程：隧道

- [ ] 3.1 新增 `src/main/store/tunnelStore.ts`：隧道定义持久化（原子写）
- [ ] 3.2 新增 `src/main/ssh/tunnelService.ts`：状态机（stopped/starting/running/error）+ 启停 + 流量计数
- [ ] 3.3 `src/main/ssh/tunnelService.ts`：本地转发（net.Server + forwardOut）
- [ ] 3.4 `src/main/ssh/tunnelService.ts`：远程转发（forwardIn + forwarded-tcpip）
- [ ] 3.5 `src/main/ssh/tunnelService.ts`：动态转发（SOCKS5 + forwardOut）
- [ ] 3.6 `src/main/ssh/tunnelService.ts`：断线自动重连（退避）与失败原因保留
- [ ] 3.7 `src/main/appContext.ts`：装配 `TunnelService`，状态事件推送到渲染层
- [ ] 3.8 `src/main/ipc.ts`：注册隧道 IPC 处理器
- [ ] 3.9 `src/preload/index.ts`：暴露隧道 API 与状态订阅
- [ ] 3.10 `src/main/index.ts`：应用退出时停止全部隧道

## 4. 渲染层

- [ ] 4.1 新增 `src/renderer/src/stores/tunnels.ts`：列表、增删改、启停、状态订阅
- [ ] 4.2 新增 `src/renderer/src/components/TunnelPanel.vue`：列表 + 表单 + 状态与流量展示
- [ ] 4.3 `src/renderer/src/App.vue`：标题栏入口与右侧面板接线
- [ ] 4.4 `src/renderer/src/components/ConnectionFormDialog.vue`：跳板链多选
- [ ] 4.5 `src/renderer/src/i18n.ts`：新增文案（中英）

## 5. 测试

- [ ] 5.1 新增 `src/main/ssh/__tests__/jumpChain.test.ts`
- [ ] 5.2 新增 `src/main/ssh/__tests__/tunnelService.test.ts`
- [ ] 5.3 新增 `src/main/store/__tests__/tunnelStore.test.ts`

## 6. 验证与收尾

- [ ] 6.1 `npm run typecheck` 通过
- [ ] 6.2 `npm run test` 通过（含新增单测）
- [ ] 6.3 `npm run dev` 供用户预览：隧道面板可用、跳板链可配置
- [ ] 6.4 `openspec validate port-forwarding --strict` 通过
