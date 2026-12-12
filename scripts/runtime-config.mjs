import { pathToFileURL } from 'node:url';

// Opt-in configuration for the original acceptance client. No network or file writes.
export const runtimeUrl = 'https://defaultgw-mjtdmylbga.cn-southwest-2.huaweicloud-agentarts.com/runtimes/sentinel-v4-mcp/invocations?endpoint=Latest';

export function configureRuntime(env) {
  const key = env.SENTINEL_RUNTIME_KEY;
  if (!key || /\s/.test(key) || /^\*+$/.test(key)) throw Error('需要未掩码的运行时密钥');
  if (key === env.SENTINEL_REVIEW_TOKEN) throw Error('不能使用模型代理密钥');
  if ((env.SENTINEL_RUNTIME_URL && env.SENTINEL_RUNTIME_URL !== runtimeUrl) ||
      (env.SENTINEL_GATEWAY_URL && env.SENTINEL_GATEWAY_URL !== runtimeUrl) ||
      (env.SENTINEL_GATEWAY_TOKEN && env.SENTINEL_GATEWAY_TOKEN !== key) ||
      env.SENTINEL_TOOL_PREFIX) throw Error('检测到冲突的地址、凭据或工具前缀，已停止');
  // The legacy client uses GATEWAY names even for direct runtime connections.
  env.SENTINEL_GATEWAY_URL = runtimeUrl;
  env.SENTINEL_GATEWAY_TOKEN = key;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  configureRuntime({ ...process.env });
  console.log('运行时直连配置检查通过，未发出请求。');
}
