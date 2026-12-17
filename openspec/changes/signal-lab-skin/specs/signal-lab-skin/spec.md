# signal-lab-skin Specification

## Purpose

新增「信号实验室·技术杂志」界面风格：纸白 / 墨黑底、石墨墨 / 暖白文字、信号橙强调色，扁平极简、无渐变、发丝分隔线与技术杂志编辑式排版；作为第四套皮肤与经典 / 纸墨 / 深空并列，可在设置中切换并持久化。

## ADDED Requirements

### Requirement: 信号实验室风格可选并持久化

系统 SHALL 在设置 → 主题界面 → 界面风格中提供「信号实验室·技术杂志」选项；选择后 MUST 持久化 `uiSkin = 'signal'`，重启后保持；未知的 `uiSkin` 值 MUST 回落为经典风格。

#### Scenario: 设置面板切换信号风格

- **WHEN** 用户在界面风格中选择「信号实验室·技术杂志」
- **THEN** 设置保存 `uiSkin: 'signal'`，根元素 `data-skin` 为 `signal`，界面立即切换为信号实验室样式

#### Scenario: 按当前明暗自动套用预设

- **WHEN** 当前为深色底时选择信号风格
- **THEN** 同时写入 `signal-night` 预设（`themeColor #ff6b3d`、`backgroundColor #0f1115`、`navColor #14171d`、`themeMode dark`）
- **WHEN** 当前为浅色底时选择信号风格
- **THEN** 同时写入 `signal-paper` 预设（`themeColor #c8441d`、`backgroundColor #f4f2ec`、`navColor #faf8f2`、`themeMode light`）

#### Scenario: 持久化与非法值回落

- **WHEN** 设置中保存 `uiSkin: 'signal'` 后重新加载设置
- **THEN** 读取结果仍为 `signal`
- **WHEN** 配置中的 `uiSkin` 为未知字符串
- **THEN** 归一化为 `default`，不产生运行时错误

### Requirement: 信号实验室视觉系统

信号风格下应用 MUST 呈现扁平极简的技术杂志编辑设计：纸白（浅色 `#f4f2ec`）/ 墨黑（深色 `#0f1115`）底色、信号橙强调色、2–4px 小圆角、发丝分隔线、系统无衬线标题（字号与字重沿用基础规格）与等宽眉标 / 表头 / 数据 / 状态；MUST NOT 使用渐变或毛玻璃模糊作为主背景；中文标题 MUST 使用系统无衬线字体而非宋体。

#### Scenario: 浅色纸白与深色墨黑

- **WHEN** 信号风格启用且为浅色模式
- **THEN** 主背景为纸白、导航栏为 `#faf8f2`、强调色为压暗后的信号橙 `#c8441d`
- **WHEN** 信号风格启用且为深色模式
- **THEN** 主背景为 `#0f1115`、导航栏为 `#14171d`、强调色为信号橙 `#ff6b3d`，强调色上的前景为墨色以保证可读对比

#### Scenario: 无渐变与编辑式装饰

- **WHEN** 信号风格渲染主界面
- **THEN** 应用外壳、标题栏、侧栏与连接表使用纯色面板与发丝边，不出现径向渐变背景或毛玻璃模糊
- **THEN** 标题栏 / 侧栏 / 工作区与设置侧栏呈现目录编号、斜切索引标或短橙色栏目线等杂志式细节

#### Scenario: 既有皮肤不受影响

- **WHEN** 用户选择经典 / 纸墨 Winc / 深空 Termius 皮肤
- **THEN** 原有视觉与交互保持不变，信号风格样式不生效
