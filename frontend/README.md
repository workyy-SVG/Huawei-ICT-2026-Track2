# 升级前哨本机工作台

在 Windows 上使用 Node.js 24 和 PowerShell 7。进入 frontend 目录后执行 npm ci、npm run build、npm start，打开 http://127.0.0.1:17846/。

在 frontend/.env 设置 SENTINEL_RUNTIME_URL 和 SENTINEL_OBS_BUCKET。前者是部署在 AgentArts 的 MCP 运行时调用地址，后者是西南-贵阳一用于复核的 OBS 桶名。复核使用现有 inbox / outbox 自动化链路。工作台可通过界面填写 MCP API Key 和 OBS 凭据。长期凭据可通过 Windows DPAPI 保存到当前用户的本机目录。

点击「开始检测」会调用云端检测与审计。审计通过后，将脱敏样例提交到 OBS inbox。页面等待对应的 outbox 回执，验证请求编号和输入摘要，再展示模型判断和仲裁。连接 OBS 后每 30 秒同步历史回执。新安装的历史页初始为空，现有回执和本机密钥均保存在仓库外。
