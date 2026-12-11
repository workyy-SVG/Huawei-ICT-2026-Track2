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

MCP 已配置复核模型时，在 `get_run_evidence` 中沿用真实 task_id/run_id，增加 `review_reason`。两个判断冲突用 `evidence-conflict`，并在 `review_claims` 传两个不同诊断标签（rule-missing、rule-severity-changed、file-ignored、none）；首轮补丁后复验失败用 `first-recheck-failed`。服务每任务只尝试一次并缓存结果，正常读取不触发模型。`review.status=failed/pending` 时说明复核不可用，不宣称成功或自动重试；继续保留原始证据。已通过的候选不请求复核。沙箱 CLI 仅在同样配置了受保护复核环境变量时支持这些参数。
