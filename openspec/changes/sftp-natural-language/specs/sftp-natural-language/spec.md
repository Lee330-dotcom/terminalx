# SFTP 自然语言助理

## ADDED Requirements

### Requirement: 计划先行

SFTP 面板 SHALL 提供自然语言输入；AI 在用户确认执行计划前 MUST NOT 执行任何文件或命令操作。

#### Scenario: 生成并确认计划

- **WHEN** 用户在 SFTP 面板输入任务指令并发送
- **THEN** 系统返回结构化执行计划（目标摘要 + 2~6 个步骤），此时未调用任何工具
- **AND** 用户点击「执行计划」后才开始逐步执行；点击「取消」则不执行并结束任务

#### Scenario: 计划无法解析

- **WHEN** 模型输出不含合法的计划 JSON
- **THEN** 系统返回可操作的错误提示且不执行任何操作

### Requirement: 工具编排

助理 SHALL 仅能使用 `sftp_list`、`sftp_upload`、`sftp_download`、`exec_command` 四个工具，单次任务工具执行不超过 6 步。

#### Scenario: 多步任务

- **WHEN** 用户要求「把 7 天前的 .log 打包下载到本地」
- **THEN** 助理编排列表/打包/下载等 2~4 步完成任务，步骤状态（执行中/成功/失败）实时可见

#### Scenario: 步数上限

- **WHEN** 单次任务工具执行达到 6 步
- **THEN** 助理停止调用工具并基于已有结果生成总结

### Requirement: 删除与覆盖的独立确认

删除类命令与覆盖类传输 SHALL 在执行前获得独立于全局审批档的人工批准。

#### Scenario: 删除命令强制确认

- **WHEN** 执行计划中的 `exec_command` 命中删除模式（rm/unlink/rmdir/shred、find -delete）
- **THEN** 即使全局审批档为自动或完全模式，该步骤仍挂起等待用户批准或拒绝
- **AND** 用户拒绝时该步骤不执行，助理继续给出总结

#### Scenario: 覆盖传输强制确认

- **WHEN** `sftp_upload` 的远程目标或 `sftp_download` 的本地目标已存在
- **THEN** 该步骤显示覆盖确认，批准后才执行

### Requirement: 命令策略约束

`exec_command` MUST 经过命令策略判定；被拒绝的命令不执行，高危模式永不静默放行。

#### Scenario: 高危命令被拒绝

- **WHEN** 计划或执行中出现被命令策略拒绝的命令
- **THEN** 该步骤标记失败并说明原因，不产生任何执行副作用

### Requirement: 可取消与隔离

任务 SHALL 可随时取消；切换连接或关闭面板时在途任务必须终止。

#### Scenario: 用户取消

- **WHEN** 用户在计划确认或执行过程中点击取消
- **THEN** 未决的批准被置为拒绝，任务立即结束且不再发起新的工具调用

#### Scenario: 切换连接

- **WHEN** SFTP 面板的连接发生变化或组件卸载
- **THEN** 在途任务被取消，界面状态清空
