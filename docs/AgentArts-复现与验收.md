# 升级前哨复现与验收

记录日期：2026-12-12。对应代码版本：`4bca8af`。

## 代码和构建

- `src/executor.mjs` 执行固定样例的行为契约检查、受限补丁和复验。
- `src/server.mjs` 提供 MCP 服务，`src/cli.mjs` 提供命令行入口。
- `skills/` 保存四项能力的源码，涵盖基线审计、迁移诊断、修复复核、证据报告。
- `Dockerfile`、`package-lock.json` 和 `.github/workflows/` 保存可复现构建、测试和证据实验的配置。

## 在自己的账号重建

1. 运行 `npm ci --ignore-scripts --no-audit --no-fund` 和 `npm test`。
2. 运行 `node scripts/build-skill.mjs`。按目录分别打包四项 Skill，导入 AgentArts 后添加到新建的 Managed Agent。提示词可依据各 Skill 的公开说明编写。任务范围限定为预审样例，结论引用实际运行记录，正常对照跳过补丁。
3. 从仓库的 Dockerfile 构建镜像，部署为 MCP 运行时。端口使用 8080，数据目录使用 `/data`。通过本账号的凭据配置启用入站认证和容器 Bearer 校验。
4. 通过控制台公开给本账号使用的运行时完整 HTTPS 端点直连。先初始化并执行 `tools/list`，再调用 `search_migration_guides`。可用 `from_major=8`、`to_major=9`、`topic=rule-missing` 查询一条迁移资料。
5. 需要复跑完整验收时，参阅 `scripts/accept-mcp.mjs` 的环境变量约定。脚本只在预审样例上创建任务、应用受限补丁并导出报告。一次实验的请求使用同一个运行时会话标识。

## 进度与实测

| 步骤 | 结果 |
| --- | --- |
| 样例与执行器 | 固定 ESLint 8.57.1 和 9.39.1，分别验证合法源码、违规探针和生成目录忽略行为。 |
| 本地测试 | 5/5 通过。 |
| AgentArts 智能体 | 已完成主模型、内置工具与四项 Skill 的配置。完整 Playground 流程仍待验收。 |
| 云端运行时直连 | 三个场景验收通过。清理临时测试资源后，直连再次列出全部六个工具，并成功查询一条迁移指南。 |
| 人工注入规则范围丢失 | 样例常规检查通过，契约检查识别漏检，一次受限补丁后复验通过。 |
| 人工注入规则严重级别降级 | 样例常规检查通过，契约检查识别降级，一次受限补丁后复验通过。 |
| 正常对照与任务隔离 | 正常对照通过，零补丁。跨任务证据读取被拒绝。 |
| 按需模型复核 | 一次人工冲突样例在云端完成复核，执行器复验通过，重复请求复用结果。 |
| 初赛材料 | 待补一条从输入到报告的可复跑演示，并将视频与实际验收记录对齐。 |

直连工具清单：`inspect_repo`、`run_checks`、`get_run_evidence`、`apply_candidate_patch`、`search_migration_guides`、`export_evidence_bundle`。

迁移指南建议核对 `files` 匹配范围和配置覆盖顺序，再用 `--print-config` 核对生效规则。两类故障均为人工注入，实测范围为仓库内的预审样例。 [ESLint 9 配置文件指南](https://eslint.org/docs/v9.x/use/configure/configuration-files)
