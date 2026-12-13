# 升级前哨远程 MCP v8 验收

2026-12-13，CodeArts 项目任务 sentinel-v5-image 构建 20261213.3 成功。镜像标签 mcp-f3b4d5f0b79d，Latest 指向 v8。验收使用授权的 eslint-demo 隔离样例。没有自动改写真正的仓库。

## 验证范围

本地 47 项测试通过。云端通过 tools/list 核实 12 个工具名称，并调用 verify_migration、audit_runs 和 rollback_candidate 验证下列行为。工具发现不代表所有第三方接口均实际调用。

|样例|差异|预期及实测结果|
|---|---|---|
|normal|none|保持不变|
|injected-rule-off|rule-disabled|修复、复验、回滚及回滚后复算通过|
|injected-scope-loss|rule-missing|修复、复验、回滚及回滚后复算通过|
|injected-severity-drop|rule-severity-changed|修复、复验、回滚及回滚后复算通过|
|injected-file-ignored|file-ignored|停止自动修复，转人工|

独立复核运行时收到一次冲突测试，自动路由到 DeepSeek、GLM、千问。三条运行时日志具有相同追踪编号，模型响应摘要各异，HTTP 状态均为 200，判定均为 uncertain。复核日志在验收后关闭。此测试与上述 MCP 验收分开执行。

## 复现

- 安装锁定依赖后，在仓库根目录运行 `node --test --test-concurrency=1 tests/*.test.mjs` 和 `node scripts/verify-loop.mjs`。
- 远程验收使用 `node scripts/accept-v8.mjs`，由本机安全输入工具通过标准输入管道提供项目运行时密钥并关闭管道。不要将密钥写进命令行、日志或仓库。脚本直接指向本项目 Latest，运行前先确认版本。
- 运行 `node scripts/build-skill.mjs` 准备 sentinel-cloud-loop 的运行时。将该目录和 sentinel-visual、sentinel-screen-check 分别打包，每包保留一个与技能同名的顶层目录。
- 截图能力只覆盖英文数字单行 OCR 与简单色块几何特征。缺字、置信度低或输入触边时需要人工复核，不用于证明规则已生效。
