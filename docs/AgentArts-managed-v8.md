# 升级前哨托管智能体 v8

2026-12-13，西南-贵阳一。托管智能体 upgrade-sentinel 于北京时间 10:11:47 保存为 v8。历史版本 v7、v6 可见。主 MCP 运行时维持 v7，独立复核运行时维持 v1。此处 v8 专指托管智能体。

## 云端验收

v7 首次执行遇到 zod 缺失、npm 缓存权限和 Node.js 18.20.4 兼容问题。v8 把清单和包版本查询改成零依赖入口。保留原八个技能，第九项换为 sentinel-inspection-v8。模型代理和出站 VPC 的配置提示仍需关注。

在 Playground 中明确指定技能脚本路径，调用 bash 执行以下命令。工作目录为该技能的 assets/runtime。

```sh
node src/assess-cli.mjs manifest '{"platform":"github","owner":"workyy-SVG","repo":"Huawei-ICT-2026-Track2","revision":"c8cc1f25376ff4b1004efd8dcb66c0852b8e4be6"}'
```

云端与本机均返回 ESLint 8.57.1、9.39.1，requiresMigrationReview=true，根清单 SHA-256 为 dca0d094e4d6807e4e948ed45105b99c355d76a847c876d3bfb09667a63a55d9。验收范围为指定脚本读取公开清单。自动选技能、其他平台云端调用、多模型和回滚均需另行验收。

## 本机验证范围

使用 node scripts/build-skill.mjs 组装运行目录，node --test tests/*.test.mjs 执行回归。Gitee、GitLab 和 GitHub 各实测一个公开仓库，npm 与 PyPI 各查询一个公开包。自动复核和图像接口采用模拟响应。模型别名需由部署者配置真实代理映射。
