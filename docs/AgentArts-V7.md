# AgentArts V7 云上验收记录

2026-12-12，西南-贵阳一。运行时 sentinel-v4-mcp 的 Latest 指向 v7，镜像标签 df0a0d2b2a5b，提交 df0a0d2b2a5bc7f7fc3e79d8b6310f52e9b31b37。

V6 的自定义请求头未能在原严格路径上进入诊断处理程序。V7 增加标准 MCP 工具 diagnose_models，保留原六个工具。网关和前端未变更。

本地回归 7/7，模拟路由 12/12。CodeArts 的第 10、11 次构建在检出阶段失败。首次发布复用了 V6 依赖层，覆盖 /app/src 和 /app/tests。随后第 12 次构建成功，从同一提交重新构建并推送相同标签。两个镜像的构建方式不同，不能用同一标签证明二进制摘要相同。

## 真实调用

通过 Latest 的 /invocations 发送 MCP initialize 和 tools/list，均返回 HTTP 200。用 tools/call 调用 diagnose_models，参数放在 arguments.request 中。每个用例均核对 advisoryOnly、模式、模型顺序、每个结果的状态和非空建议。未评估建议正确率。

| 模式 | 请求 | 结果 |
|---|---|---|
| single | DeepSeek V4.1 Flash、GLM-5.4、GLM-5.2、盘古 2.1 Pro、盘古 2.0 Pro、盘古 2.0 Flash 逐一调用 | 6/6 |
| single | GLM-5.3 | 前三次 invalid-response，随后相同输入连续两次通过，累计 2/5 |
| collaborate | DeepSeek + GLM-5.4 | 通过 |
| collaborate | DeepSeek + GLM-5.3 + 盘古 2.0 Flash | 通过 |
| auto | 无冲突且复验未失败 | 仅 DeepSeek，通过 |
| auto | 证据冲突 | DeepSeek + GLM-5.4，通过 |
| auto | 首次复验失败 | DeepSeek + GLM-5.4，通过 |

首轮 11/12，复测后 12/12 个用例均有成功记录。GLM-5.3 单独调用存在间歇性失败，不能据此声称稳定。模型代理对照中，2048 和 4096 两种上限各测试一次，均正常结束，无法确认失败原因。以下是可复测的单模型参数。不得把运行时凭据写入仓库。

~~~json
{"mode":"single","model":"glm-5.3","evidence":{"effectiveSeverity":1,"ignored":false,"probeExit":0,"evidenceConflict":false,"firstRecheckFailed":false}}
~~~

