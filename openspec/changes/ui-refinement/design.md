# 设计：A11 剩余项（布局导航 / 连接管理 / 微交互 / 终端外观）

## 1. 关键决策

### 1.1 卡片/表格双视图，默认卡片

- 视图偏好存 `localStorage['terminalx.connectionView']`（`card` | `table`），属于渲染层纯展示偏好，不进 `Settings`、不走 IPC。
- 卡片网格：`repeat(auto-fill, minmax(240px, 1fr))`，内容为 OS 图标、收藏星、色条 + 名称、`host:port` + 复制、分组徽标、延迟徽章（复用 `store.probes`）、连接/编辑/更多操作；悬停显示勾选框，双击连接。
- 表格视图保留现有全部能力（批量、排序、展开详情、拖拽占位），工具栏排序下拉在卡片视图生效（表格视图用表头排序）。
- 用户选择：卡片默认 + 可切表格（替代密集表格观感，同时保留高密度场景）。

### 1.2 连接树徽标只用现有数据

A11 约束「纯视觉层改造，不改业务逻辑与 IPC」。连接无 `tags` 字段，因此徽标取现有数据：在线圆点（`online`）、静态 `SSH` 协议徽章、收藏星。不新增 tags 数据模型。

### 1.3 连接表单分组卡片

删除仅有一个空占位项的左侧导航（`conn-side`），`el-form` 拆为三组卡片：

| 分组 | 字段 |
| --- | --- |
| 基础信息 | 名称、分组、地址、备注、颜色 |
| 认证 | 认证方式、用户名、密码 / 密钥（生成 / 扫描 / 粘贴，含 passphrase） |
| 高级 | 超时、跳板链 |

字段绑定、校验、保存逻辑零改动，仅模板重排与样式。

### 1.4 终端外观：设置字段 + 运行时套用

`Settings` 新增：

```ts
type TerminalCursorStyle = 'block' | 'bar' | 'underline'
terminalFontFamily: string   // '' = 内置默认 Menlo, Monaco, "Courier New", monospace
terminalFontSize: number     // 10–24，默认 13
terminalLineHeight: number   // 1.0–2.0，默认 1.2（xterm 默认）
terminalCursorStyle: TerminalCursorStyle // 默认 'block'
terminalCursorBlink: boolean // 默认 true
```

- `SettingsStore.get()/update()` 归一化：字号 `Math.round` 钳 10–24；行高钳 1.0–2.0 并保留两位；光标样式枚举回落 `block`；字体族字符串去首尾空白。
- `TerminalView` 通过 `useSettingsStore` 读取并 `watch` 五个字段，变更时写 `term.options.*` 后 `safeFit()`；设置面板保存经既有 `settingsStore.update`，无需重启或重连。
- 字体选项：系统默认 + JetBrains Mono / Fira Code / Source Code Pro / SF Mono / Menlo + 可输入自定义字体族（`el-select filterable allow-create`）。

### 1.5 微交互边界

- 过渡统一消费既有令牌：`--tx-duration-base`（180ms）+ `--tx-ease-standard`；按钮/输入/卡片 hover 用 fast；右侧面板进出场 140ms `translateX(16px) + opacity`。
- 过渡只包裹 AiPanel / TunnelPanel / MetricsPanel 三个工具面板；**不包裹**终端窗格、SftpPanel 内容与 xterm 容器，避免 xterm 尺寸抖动。
- Toast（`.el-message`）：背景 `var(--tx-panel)`、1px `var(--tx-border)`、`--tx-shadow-md`、圆角 `--tx-radius-lg`，与玻璃质感统一。
- 空状态统一 `.tx-empty` 工具类（面板内别名样式），连接中心空态复用。

## 2. 测试策略

- `settingsStore.test.ts`：默认值包含终端外观字段；旧配置（缺字段）自动补默认；update 归一化（字号 5→10、99→24；行高 0.5→1.0、3→2.0；非法光标样式→block）。
- 其余为纯模板/样式改动，由 typecheck + dev 预览走查覆盖（暗色/亮色两套主题）。
