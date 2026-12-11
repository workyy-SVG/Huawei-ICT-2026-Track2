---
name: baseline-audit
description: 为授权 ESLint 8 到 9 样例初始化任务并验证旧版冻结契约。
---

# 基线审计

仅处理 `eslint-demo`，允许 `injected-scope-loss`、`injected-severity-drop` 和 `normal`。标记前两种为人工注入。

1. 网关工具可用时调用 `inspect_repo` 和 `run_checks`。没有 MCP 时，将本 Skill 的 `assets/runtime` 复制到全新隔离会话目录。其余 Skill 使用同一工作副本和 `SENTINEL_DATA_DIR`。
2. CLI 备用路径要求 Node.js 22。若获准且环境缺失，可从官方 Node.js 发布站点下载 v22.24.0 对应 Linux 架构的归档，按官方 SHA-256 清单校验，解压到会话目录并仅对调用进程配置 PATH。禁止全局安装。
3. 使用 `npm ci --ignore-scripts --no-audit --no-fund --cache <会话目录内绝对路径>`。安装成功后可运行 `node src/cli.mjs 操作名 'JSON 参数'`。
4. 用 `inspect_repo` 获取任务编号、契约和候选配置，用 `run_checks` 验证 baseline。只有 `status=verified` 且 `contract_passed=true` 才交接给 migration-diagnosis。失败时保留工具原始结果。

交付任务编号、契约版本、基线运行编号、工作目录及执行方式。后续阶段沿用同一任务。
