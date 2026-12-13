# 华为云独立复核运行时

## 2026-12-13 V9 三模型协同验收

CodeArts 构建 20261213.3，SWR 标签 `qwen-collab-48e984646b42`，AgentArts 的 `sentinel-review-runtime` 访问入口 Latest 指向 v3。构建使用八个运行文件的独立源码包，SHA-256 为 `48e984646b42c03022db68587bf9faa7b8f0032b112bff5dd8210663934609f1`。

在 `collaborate` 请求的 models 中显式选择 `qwen3.7-flash` 和一至两个现有模型。运行时使用委托临时凭据签名调用千问代理，其他模型沿用原代理。各模型只接收结构化证据，汇总意见仅供参考。原有未选千问的组合保持不变。

本次签名请求如下。

```json
{"mode":"collaborate","models":["glm-5.3","deepseek-v4.1-flash-1017","qwen3.7-flash"],"evidence":{"effectiveSeverity":1,"ignored":false,"probeExit":0,"evidenceConflict":false,"firstRecheckFailed":false}}
```

三个模型均返回 `ok` 和 `rule-severity-changed`，与 no-debugger 期望等级 2、实测等级 1 一致。汇总为 `agreement`。本次仅验收上述样例。

按下文准备 SDK 后，在仓库根目录单独运行 `python review-runtime/accept.py --collaborate-qwen`。复测要求三个指定模型均给出正确判定、汇总一致且 advisoryOnly 为真。超时、缺票、分歧和不确定意见均不能通过。复测可能产生模型调用费用。

## 2026-12-12 验收记录

AgentArts 的 sentinel-review-runtime v1 使用 IAM 入站认证。模型调用由运行时通过出站身份 sentinel-review-proxy-key 获取凭据。复核进程只接收模型选择和结构化 ESLint 证据，模型建议原文不进入返回值。

- CodeArts 构建 20261212.1，SWR 镜像标签 1837f0e6152e。
- 未签名调用返回 HTTP 401。专用 IAM 用户通过临时凭据签名调用成功。
- 旧凭据下三个模型均返回 unavailable。更新出站凭据后重新发起一次三模型并行复核，结果如下。

| 模型 | 状态 | 判定 |
| --- | --- | --- |
| glm-5.3 | ok | rule-severity-changed |
| deepseek-v4.1-flash-1017 | ok | rule-severity-changed |
| glm-5.4 | ok | rule-severity-changed |

本次样例中 no-debugger 从错误降为警告，effectiveSeverity 为 1，ignored 为 false，probeExit 为 0。单次复测不代表长期可用率。

## 复测方式

在仓库根目录运行。先将官方 agentarts_sdk-0.1.13-py3-none-any.whl 放在仓库的上一级目录。脚本校验 SHA-256 后仅加载签名模块。调用目标固定为本项目的贵阳区域运行时，复用前请核对目标地址。

- python review-runtime/accept.py --probe 检查未签名请求是否返回 401。
- python review-runtime/accept.py --three 在本机交互输入短期 IAM AK、SK 和安全令牌。省略 --three 时仅请求 GLM-5.3 和 DeepSeek。模型请求可能产生费用。
- received 表示至少两个模型返回明确判断。三模型全通过还需核对三条状态及判定。
- node --test tests/review-runtime.test.mjs 使用模拟响应检查输入限制、输出脱敏及仲裁分支。

构建镜像时以仓库根目录为上下文，使用 review-runtime/Dockerfile。部署只需要运行时代码、依赖清单及两个模型路由模块。凭据由平台管理，禁止写入镜像或提交到仓库。

## AgentArts 托管智能体仲裁

upgrade-sentinel Playground 任务 9d9dccb3-8acc-4de4-b770-d1afb4c535c1 在技能 runtime 临时副本中执行 injected-severity-drop。工作流状态 repaired，audit 返回 consistent=true、issues=[]，confidence 返回 verified-repair。

本次为分段云端验收。独立复核运行时的三条脱敏判定通过 Playground 传入托管智能体，写入同场景报告副本的 comparison 字段。尚未验证托管智能体自动调用独立复核运行时的端到端链路。

- 真实三票得到 corroborated，contradicted 为空。
- 受控分歧测试仅在另一份副本中将第二票改为 rule-missing。仲裁返回 evidence-resolves-dispute，依据执行证据保留 rule-severity-changed，并标识第二票。实际模型调用没有产生分歧。
- 本地运行 glm53、runtime-config、workflow、review-runtime 四组测试，共 33 项通过。
