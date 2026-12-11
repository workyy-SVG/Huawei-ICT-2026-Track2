---
name: migration-diagnosis
description: 对比冻结契约与 ESLint 9 实际运行，查阅对应主题的官方迁移依据。
---

# 迁移诊断

沿用 baseline-audit 给出的真实任务编号和执行环境。调用 `run_checks(candidate)` 和 `get_run_evidence`。依据原 CI、有效配置、探针结果和忽略记录进行判断。

- `rule-missing` 表示目标规则未生效，核对路径匹配范围。
- `rule-severity-changed` 表示规则仍生效但级别改变，核对实际级别和冻结契约。
- `file-ignored` 单独记录，禁止直接扩大扫描范围。
- 正常对照通过时交给 evidence-report，无需写入。证据不全时保留错误并停止。

调用 `search_migration_guides`，传入 `from_major=8`、`to_major=9` 及诊断主题。引用返回的适用版本和官方链接，以本次原始运行证据决定结论。

只有证据冲突或首次修复复验失败，且已有明确配置的复核调用路径时，才发起一次第二模型复核。仅传递脱敏的规则、配置差异与检查结果。记录模型与回复，最终结论仍由执行器复验决定。
