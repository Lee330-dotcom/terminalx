# 设计（design.md）

## D1 风格标识与预设

- `UiSkin` 新增 `'phosphor' | 'linear' | 'moss' | 'noir'`；主进程 `UI_SKINS` 白名单与渲染层 `SKIN_VALUES` 同步接受，非法值回落 `default`。
- `render()` 将 `root.dataset.skin` 写为对应风格标识；全部皮肤样式限定在 `html[data-skin='<skin>']` 下。
- `THEME_PRESETS` 新增 8 个预设（浅 / 深各一）：

| 风格     | 浅色预设                                    | 深色预设                                      |
| -------- | ------------------------------------------- | --------------------------------------------- |
| phosphor | `phosphor-day`: #127a3a / #eef5ee / #f6faf6 | `phosphor-night`: #39ff88 / #070b08 / #0d140f |
| linear   | `linear-day`: #2f6fed / #f5f7fb / #ffffff   | `linear-night`: #5aa9ff / #0b0f17 / #131a26   |
| moss     | `moss-day`: #5e7a52 / #f0f1e9 / #f7f8f1     | `moss-night`: #9db68c / #141815 / #1a1f1b     |
| noir     | `noir-day`: #8a651a / #f7f3ea / #fbf8f1     | `noir-night`: #e8c37a / #0d0d0f / #141416     |

- 对比度校准：`noir-day` 强调色由候选 `#9a7424`（白字 4.29）压暗为 `#8a651a`（白字 5.31）；`phosphor-day` #127a3a 白字 5.43；`linear-day` #2f6fed 白字 4.55；`moss-day` #5e7a52 白字 4.79。深色强调色亮度 > 0.35，全局派生 `onAccent` 为深色，再由各皮肤 CSS 覆盖为更贴合色相的深字色（`#04180c` / `#061020` / `#162013` / `#1a1408`）。
- `SettingsPanel.applySkin` 改为 `SKIN_PRESET_IDS` 映射表：根据当前 `backgroundColor` 明暗选取 `*-night` / `*-day` 预设，一次保存 `uiSkin`、三色与 `themeMode`；8 个分段选项置于 `.skin-row`，`.skin-segmented` 限宽 560px 并自动换行。
- i18n：中英新增 `theme.skinPhosphor/Linear/Moss/Noir` 与 8 个 `preset.*` 文案，键位对齐。

## D2 视觉系统（四个新皮肤 CSS）

统一原则：均不改变 `--tx-bg / --tx-panel / --tx-card / --tx-fill / --tx-hover` 等表面令牌（保证 xterm 与自定义预设一致），只覆盖文字、边框、圆角、`--tx-on-accent` 与组件造型；去渐变、去毛玻璃；标题使用系统无衬线（中文不回退宋体）。

- **skin-phosphor.css（磷光绿·复古终端）**：全直角（0–2px）；body 使用等宽字体栈（`--tx-font-mono` + 中文黑体回退）；标题栏 54px、顶部 2px 强调线、底部粗线；品牌方形标记 + `TTY://01` 等宽眉标；视图切换直角分段；工作区眉标 `> ` 前缀、标题等宽粗体带方块光标 `▌`；连接表方框、行悬停左侧内嵌强调线、行头等宽大写；选中卡片右上角直角角标；标签与窗格直角、激活标签顶部强调线；设置侧栏 CSS counter `[01]` 编号与 `TTY.INDEX` 眉标。
- **skin-linear.css（静蓝工业·Linear）**：冷板岩文字 + 冰蓝强调；小圆角 3–10px；标题栏 50px 扁平；品牌 24px 圆角方块；视图切换为淡蓝底 + 强调色文字；搜索框聚焦 2px 淡蓝环；侧栏 1px 边、树项圆角 5px、激活淡蓝底 + 左侧 2px 线；工具栏加高留白、h1 24px/700 -0.02em；连接表 8px 圆角、表头底色、行高 48px、悬停左侧内嵌线；卡片 8px 圆角、选中内嵌 1px 边 + 右上 6px 方点；标签栏 40px、激活标签底部 2px 蓝线；窗格聚焦淡蓝描边；设置窗口 10px 圆角、分段控件选中实心蓝底；滚动条全圆。
- **skin-moss.css（苔纸·素简）**：低饱和苔绿 + 暖灰纸底；圆角 3–10px；标题栏 56px 无顶部强调线；视图切换为填充底 + 面板色激活块；眉标前 5px 圆点；树计数描边小方框；连接表 10px 圆角无阴影、发丝分行、悬停极淡内嵌线；卡片 10px 圆角选中 1px 描边无角标；标签栏 42px 圆角上沿标签、激活底部 2px 绿线；窗格聚焦淡绿描边；设置窗口 12px 圆角、分组标题前绿点、预设块圆角 5px；消息左侧 3px 绿条。
- **skin-noir.css（黑金·夜航）**：墨黑 + 古金 / 象牙纸 + 青铜金；直角 0–4px；标题栏 56px 无顶部线、底边金线混合；空心金框品牌标记 + `ATELIER · NOIR` 等宽眉标；视图切换加入式边框、选中实心金底；侧栏头底部 32px 金线；工作区工具栏底边金线 + 36px 金色栏目线、h1 26px/800；连接表 2px 圆角、表头等宽大写宽字距、行悬停左侧 2px 金线；卡片选中顶部 2px 金线；标签栏 40px 分隔式标签、激活顶部 2px 金线；窗格聚焦双层金线；侧栏状态点方形；右侧面板金线分隔、聊天气泡左侧 2px 金条；设置窗口顶部 2px 金线、侧栏标题 `NOIR EDITION` 眉标、导航无序号左金线、分组标题前 12px 金线；弹窗 / 命令面板顶部 2px 金线；滚动条直角。

## D3 兼容性与测试

- 皮肤纯 CSS 覆盖，不改组件结构与业务逻辑；不选对应风格时零影响。
- 单测：
  - `settingsStore.test.ts`：参数化验证 7 个非经典风格（winc / termius / signal / phosphor / linear / moss / noir）持久化与重载恢复；非法值回落 `default`。
  - `SettingsPanel.test.ts`：参数化验证四个新风格在深色底写入对应 `*-night` 预设、浅色底写入 `*-day` 预设，并设置 `data-skin`。
- 验证门槛：prettier → `npm run typecheck` → `npx vitest run` 全绿 → `npx openspec validate lab-skin-collection --strict` → dev 预览确认。
