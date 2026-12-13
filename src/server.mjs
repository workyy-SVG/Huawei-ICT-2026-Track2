import {addOperations} from './operations.mjs';
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { Executor, scenarios } from './executor.mjs';
import { guideTopics } from './guides.mjs';
import { routeDiagnosis, requestSchema } from './model-router.mjs';

function mcp(executor) {
  const server = new McpServer({ name: 'upgrade-sentinel', version: '0.1.0' });
  const task_id = z.string().uuid();
  const definitions = [
    ['inspect_repo', 'inspectRepo', '创建授权 ESLint 样例的隔离任务。故障为人工注入；不接入任意仓库。', { repo_id: z.literal('eslint-demo'), scenario: z.enum(scenarios) }],
    ['run_checks', 'runChecks', '运行旧版基线或新版候选检查。返回运行编号和结论；非零退出不一定代表工具故障。', { task_id, snapshot: z.enum(['baseline', 'candidate']) }],
    ['get_run_evidence', 'getRunEvidence', '读取同任务原始证据；仅证据冲突或首次复验失败时可选请求一次 GLM-5.3 复核。正常读取不调用模型。', { task_id, run_id: z.string().uuid(), review_reason: z.enum(['evidence-conflict', 'first-recheck-failed']).optional(), review_claims: z.array(z.enum(['rule-disabled', 'rule-missing', 'rule-severity-changed', 'file-ignored', 'none'])).length(2).optional() }],
    ['apply_candidate_patch', 'applyCandidatePatch', '已取得旧版证据后应用模型提出的受限 JSON 配置；禁止修改测试和契约。必须再运行候选检查。', { task_id, expected_config_sha256: z.string().regex(/^[a-f0-9]{64}$/), config: z.array(z.record(z.unknown())) }],
    ['search_migration_guides', 'searchMigrationGuides', '按诊断主题查询人工整理的 ESLint 8 到 9 官方文档索引。', { from_major: z.literal(8), to_major: z.literal(9), topic: z.enum(guideTopics) }],
    ['export_evidence_bundle', 'exportEvidenceBundle', '导出同一任务的契约、指定运行原始证据，以及可选配置补丁。', { task_id, run_ids: z.array(z.string().uuid()).min(1).max(5), patch_ids: z.array(z.string().uuid()).max(2).optional() }],
  ];
  for (const [name, method, description, inputSchema] of definitions) server.registerTool(name, { description, inputSchema }, async args => {
    try {
      const value = await executor[method](args);
      return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value };
    } catch (e) { return { isError: true, content: [{ type: 'text', text: JSON.stringify({ status: 'error', message: e.message }) }] }; }
  });
  server.registerTool('diagnose_models', {
    description: '基于 ESLint 证据请求单模型、协作或自动诊断。只提供建议，不执行修复。',
    inputSchema: { request: requestSchema }
  }, async ({ request }) => {
    try {
      const result = await routeDiagnosis(request);
      return { isError: result.results.some(item => item.status !== 'ok'),
        content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch {
      return { isError: true, content: [{ type: 'text', text: 'Model diagnosis unavailable or invalid selection' }] };
    }
  });
  addOperations(server,executor);
  return server;
}

const executor = new Executor(process.env.SENTINEL_DATA_DIR);
if (process.argv.includes('--stdio')) {
  await mcp(executor).connect(new StdioServerTransport());
} else {
  const host = process.env.HOST ?? '127.0.0.1';
  const token = process.env.SENTINEL_TOKEN;
  if (host !== '127.0.0.1' && (!token || token.length < 32)) throw new Error('Cloud binding requires SENTINEL_TOKEN with at least 32 characters');
  const validToken = value => !token || (typeof value === 'string' && Buffer.byteLength(value) === Buffer.byteLength('Bearer ' + token) && timingSafeEqual(Buffer.from(value), Buffer.from('Bearer ' + token)));
  createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (['/health', '/ping'].includes(path) && req.method === 'GET') { res.writeHead(200).end('ok'); return; }
    if (path === '/invocations/model-diagnosis' ||
        (path === '/invocations' && req.headers['x-sentinel-operation'] === 'model-diagnosis')) {
      if (!validToken(req.headers.authorization)) { res.writeHead(401).end(); return; }
      if (req.headers.origin) { res.writeHead(403).end(); return; }
      if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }).end(); return; }
      const chunks = [];
      let size = 0;
      try {
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          size += chunk.length;
          if (size > 4096) { res.writeHead(413, { Connection: 'close' }).end(); return; }
          chunks.push(chunk);
        }
        const result = await routeDiagnosis(JSON.parse(Buffer.concat(chunks)));
        const status = result.results.some(item => item.status === 'ok') ? 200 : 502;
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
      } catch (error) {
        const status = error instanceof SyntaxError || error instanceof z.ZodError || error.message === 'Select distinct models' ? 400 : 503;
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({
          error: status === 400 ? 'Invalid model diagnosis request' : 'Model diagnosis unavailable'
        }));
      }
      return;
    }
    // AgentArts strict routes forward /invocations; standalone MCP uses /mcp.
    if (!['/mcp', '/invocations', '/invocations/mcp'].includes(path)) { res.writeHead(404).end(); return; }
    if (!validToken(req.headers.authorization)) { res.writeHead(401).end(); return; }
    if (req.headers.origin) { res.writeHead(403).end('Browser-origin requests are not accepted'); return; }
    const hostname = (req.headers.host ?? '').split(':')[0];
    if (host === '127.0.0.1' && !['127.0.0.1', 'localhost'].includes(hostname)) { res.writeHead(403).end(); return; }
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }).end(); return; }
    const server = mcp(executor);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { void transport.close(); void server.close(); });
    try { await server.connect(transport); await transport.handleRequest(req, res); }
    catch { if (!res.headersSent) res.writeHead(500).end('MCP request failed'); }
  }).listen(Number(process.env.PORT ?? 8080), host, () => console.error('Upgrade Sentinel MCP listening on ' + host + ':' + (process.env.PORT ?? 8080)));
}
