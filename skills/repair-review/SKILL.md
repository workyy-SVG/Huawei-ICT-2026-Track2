---
name: repair-review
description: 基于实际证据在隔离样例副本提出最小配置补丁并复验。
---

# 修复复验

先核对同一任务的 baseline 通过、candidate 证据已获取，且状态可验证。正常样例直接交付，无需修复。

1. 规则缺失时，恢复脚本目录的适用范围。规则降级时，仅将 `no-debugger` 恢复到错误级别。保持合法源码的检查范围和 `dist/**` 的忽略约定。
2. 用 `apply_candidate_patch` 提交任务 ID、该次候选检查的配置 SHA-256 和最小 JSON 配置。禁止修改冻结契约、探针、依赖锁文件及真实仓库。
3. 使用 `run_checks(candidate)` 在同一任务上复验。仅在 `contract_passed=true` 且结果可验证时报告修复成功。
4. 连续相同差异、越界修改、新增失败或证据缺失时停止。最多两次补丁。有可用复核模型时，第一轮复验失败可按 migration-diagnosis 的条件申请一次复核。

向 evidence-report 交接补丁号、复验运行号和决定依据。
