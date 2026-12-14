# 实施任务（tasks.md）

## 1. 主进程写盘与通道

- [x] 1.1 新增 `src/main/zmodem/saveService.ts`：`sanitizeFileName`（basename、剔控制字符）+ `saveZmodemFile(dir,name,chunks)`（目录内防穿越、同名 `name (1).ext` 避让、分块顺序写）；单测
- [x] 1.2 `shared/types.ts`：`IpcChannels.zmodemChooseDir` / `zmodemSaveFile` + `RendererApi` 两方法
- [x] 1.3 `ipc.ts`：目录选择（默认下载目录、openDirectory）与保存处理；`preload` 暴露

## 2. ZMODEM 客户端（渲染层）

- [x] 2.1 安装 `zmodem.js` + 模块类型声明
- [x] 2.2 新增 `src/renderer/src/utils/zmodem.ts`：Sentry 封装——普通输出透传、on_detect → pending、deny 中止；发送（send_offer + 64KiB 切片 + 进度 + close）；接收（offer.accept spool + 落盘 + 进度）；abort/结束状态机
- [x] 2.3 单测：普通透传、pending 状态、取消 deny、确认流程状态推进；真 zmodem.js 检测冒烟（lrzsz 经典帧）

## 3. 终端集成与浮层

- [x] 3.1 新增 `ZmodemOverlay.vue`：阶段文案、文件名/序号/百分比、进度条、取消按钮、完成/失败短暂展示
- [x] 3.2 `TerminalView.vue`：数据流经 `ZmodemClient.feed`；输入在 busy 时挂起；挂载浮层；隐藏文件选择器；组件卸载 abort
- [x] 3.3 i18n 中英键对齐（zmodem.*）

## 4. 验证

- [x] 4.1 `npm run typecheck` + `npx vitest run` 全绿；prettier 触碰文件
- [x] 4.2 `npx openspec validate zmodem-transfer --strict`
- [x] 4.3 `npm run dev` 用户预览（真实主机 lrzsz sz/rz 双向、输入挂起与恢复）
- [x] 4.4 提交并更新 `execution-log.md`
