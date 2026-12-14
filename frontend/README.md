# 升级前哨本机工作台

在 Windows 上使用 Node.js 24 和 PowerShell 7。进入 frontend 目录后执行 npm ci、npm run build、npm start，打开 http://127.0.0.1:17846/。

在 frontend/.env 设置 SENTINEL_RUNTIME_URL 和 SENTINEL_OBS_BUCKET。前者是部署在 AgentArts 的 MCP 运行时调用地址，后者是西南-贵阳一用于复核的 OBS 桶名。复核使用现有 inbox / outbox 自动化链路。工作台可通过界面填写 MCP API Key 和 OBS 凭据。长期凭据可通过 Windows DPAPI 保存到当前用户的本机目录。

点击「开始检测」会调用云端检测与审计。审计通过后，将脱敏样例提交到 OBS inbox。页面等待对应的 outbox 回执，验证请求编号和输入摘要，再展示模型判断和仲裁。连接 OBS 后每 30 秒同步历史回执。新安装的历史页初始为空，现有回执和本机密钥均保存在仓库外。

## 公网部署

使用 Node.js 24 启动服务，并通过同机 HTTPS 反向代理转发到 127.0.0.1:17846。代理须保留原始 Host 请求头，超时应覆盖 MCP 和 OBS 的整条检测链路。将下列变量配置在主机的服务环境中。

- SENTINEL_PUBLIC_ORIGIN 为公网 HTTPS 地址，末尾不带斜杠。
- SENTINEL_ACCESS_CODE 为至少 16 字符的检测访问码。
- SENTINEL_RUNTIME_URL 和 SENTINEL_RUNTIME_KEY 分别为 AgentArts 运行时地址和 API Key。
- SENTINEL_OBS_BUCKET、SENTINEL_OBS_AK 和 SENTINEL_OBS_SK 为项目桶和专用 OBS 凭据。临时凭据还需 SENTINEL_OBS_TOKEN，过期前须更新。

公开页面可直接浏览。实时检测和真实证据使用访问码。公网模式关闭网页端凭据配置，并从服务环境载入凭据。当前部署配置使用环境变量，没有接入 ECS 委托自动刷新。
