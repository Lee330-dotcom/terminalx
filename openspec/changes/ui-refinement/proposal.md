## Why

`docs/feature-requirements.md` 的 A11（P1）要求整体 UI 升级到 Termius 级现代观感。里程碑 M0 已完成第 1、2 项（设计令牌 + 暗色/亮色主题），M3 要求补齐第 3~6 项：

- **布局与导航**：连接树缺少主机在线状态圆点与协议徽标（`online` 数据已存在但闲置）；标签关闭按钮常显，未做 hover 显隐。
- **连接管理观感**：连接中心只有密集表格，无卡片视图；连接表单仍是平铺 `el-form-item`，侧导航只有一个空占位项。
- **微交互与细节**：动效令牌已定义却几乎未消费；Toast 无统一样式；右侧工具面板直接挂载无进出场；空状态样式各组件各自为政。
- **终端体验**：xterm 字号/字体/行高/光标全部硬编码，设置面板没有任何终端外观配置项。

## What Changes

- **连接树徽标**：收藏/最近/常用列表项显示在线状态圆点（`ConnectionWithStatus.online`）、`SSH` 协议徽章与收藏星；分组计数与悬停态沿用现有令牌。
- **标签栏细节**：标签关闭按钮改为 hover / 激活态才显示（透明度过渡），避免常显噪声。
- **连接中心卡片视图**：默认卡片网格（OS 图标、名称、地址、分组、延迟徽章、收藏、连接/编辑/更多操作），工具栏提供「卡片 / 表格」切换并按 localStorage 记忆；表格视图完整保留（批量勾选、排序、展开详情）。卡片视图内保留勾选批删与双击连接。
- **连接表单分组卡片**：移除单空项侧导航，表单拆为「基础信息 / 认证 / 高级」三张分组卡片，纯版式重排，字段与提交逻辑不变。
- **全局微交互**：`main.css` 统一按钮/输入/卡片 hover 过渡（消费 `--tx-duration-*` / `--tx-ease-*`）、ElMessage 面板化样式、统一空状态排版；Ai/Tunnel/Metrics 三个右侧面板加 140ms 滑入/淡出过渡（不影响终端区域）。
- **终端外观可配**：`Settings` 新增 `terminalFontFamily` / `terminalFontSize` / `terminalLineHeight` / `terminalCursorStyle` / `terminalCursorBlink`，设置面板新增「终端」区块（字体推荐集 + 自定义、字号 10–24、行高 1.0–2.0、光标样式三态、闪烁开关）；`TerminalView` 监听设置即时套用 `term.options`，无需重开会话。
- **范围界定**：不新增连接 tags 字段（A11 约束纯视觉层，卡片用现有分组名作徽标）；不改任何 IPC 业务接口（设置字段属于既有 Appearance 偏好的自然扩展）；不引入动画库。

## Capabilities

### New Capabilities
- `ui-refinement`: A11 剩余四项——连接导航徽标、连接中心卡片视图与表单分组、全局微交互、终端外观可配。

### Modified Capabilities
（无：现有终端 / SFTP / AI / MCP 行为不变。）

## Impact

- **主进程**
  - `src/main/store/settingsStore.ts`：新增 5 个终端外观默认值 + 归一化（字号/行高钳制、光标样式枚举）
- **共享类型**
  - `src/shared/types.ts`：`Settings` 新增终端外观字段、`TerminalCursorStyle` 类型
- **渲染层**
  - `ConnectionTree.vue`：列表项徽标（在线点 / SSH 徽章 / 收藏星）
  - `ConnectionTable.vue`：卡片视图 + 视图切换与偏好记忆
  - `ConnectionFormDialog.vue`：三张分组卡片版式
  - `TerminalView.vue`：终端外观设置即时应用
  - `SettingsPanel.vue`：新增「终端」区块
  - `App.vue`：标签关闭 hover 显隐、面板过渡、Toast/全局样式微调
  - `assets/main.css`：统一微交互与 Toast 样式
  - `i18n.ts`：中英文案
- **测试**
  - `src/main/store/__tests__/settingsStore.test.ts`：终端外观默认值与归一化用例
