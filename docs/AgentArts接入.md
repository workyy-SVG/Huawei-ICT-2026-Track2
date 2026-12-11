# AgentArts 接入状态与方式

## 扩展版验收入口

`sentinel-v4-mcp` 分支提供六个 MCP 工具。原有四项外，新增 `search_migration_guides`（人工整理的 ESLint 官方文档索引，并非实时全文搜索）和 `export_evidence_bundle`（同任务原始证据导出）。四个独立 Skill 为 baseline-audit、migration-diagnosis、repair-review、evidence-report。

部署镜像已上传至私有 SWR：`swr.cn-southwest-2.myhuaweicloud.com/workyy-sentinel-ict/upgrade-sentinel-mcp:2a4e878f4431`。运行时应匹配 x86、MCP 协议、容器端口 8080 及容器 `/mcp` 路径。镜像要求至少 32 字符的 `SENTINEL_TOKEN`；不得在 Git、日志或报告保存令牌。平台入站认证与容器自身 Bearer 校验是两个层次，需实际确认转发的标头匹配，不能只验证平台认证。

通过受保护环境变量提供 `SENTINEL_GATEWAY_URL` 与 `SENTINEL_GATEWAY_TOKEN` 后，运行 `node scripts/accept-mcp.mjs`。如网关重命名了工具，按实际工具列表设置 `SENTINEL_TOOL_PREFIX`。脚本保持同一个 `X-Hw-Agentarts-Session-Id`，执行三场景、修复、证据导出及跨任务拒绝检查，生成 `reports/mcp-acceptance.json`。调用网关时也须验证后端的会话标头传递与文件存活，避免不同请求落入不同隔离副本。报告只证明所配置端点的结果：本地端点通过不等于云端网关通过。

当前按需第二模型仍待接入：控制台已有 `glm-5.3` 服务，但没有模型代理。触发条件继续限定为证据冲突或首轮修复复验失败；不得声称已自动调用，亦不得用第二模型回复替代执行器复验。

## 当前状态

已实现四项执行器操作、CLI、MCP stdio 和 Streamable HTTP 入口，以及可导入 Skill 的源码与打包脚本。本地测试覆盖旧版基线、人工故障、受限补丁、复验、独立正常对照、跨任务证据拒绝及 MCP 工具发现和调用。平台挂载与完整运行仍需实测，不把本地通过当作平台接通。

## 优先路径：Managed Agents 沙箱 Skill

运行 `node scripts/build-skill.mjs`，将 skills/upgrade-sentinel 文件夹压缩为 ZIP（唯一顶层目录），或从 Actions 的 agentarts-skill 制品下载。导入“我的资产 → Skill”，再编辑 upgrade-sentinel 选择该 Skill。内置工具明确选择 bash、read_file、list_files；不选择通配符。首次启用执行权限需要由账号使用者确认。

在新会话中先检查沙箱 Node.js/npm 和出网可用性，再按 Skill 流程初始化依赖、建立基线、诊断人工故障、提出受限 JSON 补丁并复验。实际模型需要能调用工具，不可仅返回文字模拟步骤。若欠费、OBS 权限、Skill 下载网络或运行时缺失，记录具体错误并停止，不报告成功。

官方资料：
- https://support.huaweicloud.com/managedagents-agentarts/agentarts_13_0007.html
- https://support.huaweicloud.com/managedagents-agentarts/agentarts_13_0011.html

## 备选路径：独立 MCP

依赖安装：`npm ci --ignore-scripts --no-audit --no-fund`。
本机开发启动：`npm start`，默认仅 127.0.0.1:8080，MCP 路径 /mcp，健康检查 /health。
stdio：`node src/server.mjs --stdio`。

Docker 镜像已提供；云端绑定要求 SENTINEL_TOKEN 至少 32 字符，不把值写入 Git。仅在 HTTPS 入口后部署，出站身份以标头 Authorization 和 Bearer 前缀传入此工具服务自己的令牌；这不是 MaaS 模型密钥。需为 /data 配持久卷及保留清理策略，首版是单账号演示服务，不支持多租户，不能将其公开给不同用户共享。

AgentArts 网关创建 MCP Target 指向 HTTPS /mcp，验证工具列表和调用，再按控制台实际支持方式关联智能体。当前未购买云资源、未创建公网服务、未证明该网关联动成功。Managed Agents 能否直接绑定此网关需以账号实际页面为准。

## 工具

- inspect_repo：仅接受 repo_id=eslint-demo；scenario 为 injected-scope-loss 或 normal，创建任务。
- run_checks：task_id 和 snapshot（baseline/candidate），输出 run_id、摘要与配置摘要。
- get_run_evidence：同任务 task_id/run_id，获取原始诊断。
- apply_candidate_patch：task_id、expected_config_sha256 和 config 数组。仅恢复 scripts 规则范围；旧版验证先通过，拒绝过期摘要和越界补丁；再检查才能报告成功。

config 的允许内容：`[{"ignores":["dist/**"]},{"files":["src/**/*.js","scripts/**/*.js"],"rules":{"no-debugger":"error"}}]`。

限制：仅自建演示数据；未完成真实仓库迁移、规则降级样例、官方迁移工具对照或商业效果验证。服务未设置租户认证隔离、任务总配额、自动清理，不适合直接向公众开放。云端运行可能产生计算、存储与模型调用费用。
