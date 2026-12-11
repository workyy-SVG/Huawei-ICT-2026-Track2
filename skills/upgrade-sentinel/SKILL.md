---
name: upgrade-sentinel
description: 对授权 ESLint 8 到 9 样例执行旧版契约检查、静默回归诊断、候选配置修复与复验；仅用于升级前哨项目的演示样例。
---

# 升级前哨

用真实工具结果完成诊断，不把原 CI 通过等同于契约通过。故障场景为人工注入，不声称官方迁移工具造成缺陷。

## 准备

本包 assets/runtime 含固定依赖清单、锁文件和执行器。先确认沙箱有 Node.js 22 和 npm。缺少运行时或依赖下载失败时停止并报告阻断，不编造结果，不自行安装系统软件。

将 assets/runtime 复制到会话允许写入的工作目录，在副本中运行 npm ci --ignore-scripts --no-audit --no-fund。只访问 npm 官方注册表下载锁定依赖；不传递模型密钥、不修改原 Skill 包。记录工作目录，所有步骤使用同一个副本。初始化依赖可能耗时，安装成功后才能继续。

## 分步调用

如果配置了四个 MCP 工具，优先调用同名工具；否则用沙箱 bash 调用工作副本中的 CLI。CLI 格式：node src/cli.mjs 操作名 'JSON参数'。持久化路径由 SENTINEL_DATA_DIR 指定，默认副本内 .sentinel-data；任务全程保持同一路径。

1. inspect_repo，参数 {"repo_id":"eslint-demo","scenario":"injected-scope-loss"}。验证规则由错误降为警告时使用 scenario=injected-severity-drop，正常对照使用 scenario=normal。保存返回的 task_id；不猜测编号。
2. run_checks，参数 {"task_id":"实际编号","snapshot":"baseline"}。必须确认 status=verified 且 contract_passed=true，才能进入修复流程。
3. run_checks，snapshot=candidate。原 CI 通过但 script_rejected=false 时先读取 get_run_evidence（task_id 和真实 run_id）。区分 file-ignored、rule-missing、rule-severity-changed、证据不足；证据不足时停止。
4. 正常对照 contract_passed=true 时不调用写入工具，直接报告无需修复。
5. 故障定位后读取有效配置并提出最小 JSON 配置。apply_candidate_patch 参数包含 task_id、上次候选检查的 config_sha256 作为 expected_config_sha256、config 数组。规则缺失时恢复 scripts/**/*.js 的适用范围；规则降级时只将 no-debugger 从 warn 恢复为 error。保留 dist/** 忽略项及合法源码的检查范围。不接受任意 JS 代码，不修改测试或契约。
6. 应用补丁返回 pending-recheck 后，再调用 run_checks(candidate)。只有本次实测 contract_passed=true 才报告本样例修复通过。工具拒绝、超时或新增失败时停止；最多两轮修复。
7. 用独立 normal 任务运行对照，报告无需补丁；不要把故障修复后的副本称作独立对照。

## 交付

输出样例性质、task_id、baseline/candidate/recheck 的 run_id、CI 与探针差异、根因证据、配置改动、复验与正常对照、未完成事项。引用 get_run_evidence 中的规则、严重级别、stdout 和退出码。离开会话前导出任务目录中的 JSON 证据；未配置持久化时文件可能随会话销毁。

本首版只处理自建授权样例，不支持任意 GitHub URL；不自动合并、不写入真实业务仓库。MCP 服务路径与 AgentArts 资产挂载需单独验证，不能把 Skill 导入成功当作执行通过。
