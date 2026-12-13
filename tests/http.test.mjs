const expectedTools = ['apply_candidate_patch', 'diagnose_models', 'export_evidence_bundle', 'get_run_evidence', 'inspect_repo', 'run_checks', 'search_migration_guides','audit_runs','inspect_manifest','lookup_package_version','rollback_candidate','verify_migration'].sort();
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
test('HTTP MCP authenticates, discovers tools and calls sample', { timeout: 30000 }, async () => {
  const port = await new Promise(resolve => { const socket = createServer().listen(0, '127.0.0.1', () => { const port = socket.address().port; socket.close(() => resolve(port)); }); });
  const token = randomBytes(32).toString('hex');
  const child = spawn(process.execPath, ['src/server.mjs'], { env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), SENTINEL_TOKEN: token }, stdio: ['ignore', 'ignore', 'pipe'] });
  const client = new Client({ name: 'http-test', version: '1.0.0' });
  try {
    await new Promise((resolve, reject) => { child.stderr.once('data', resolve); child.once('error', reject); child.once('exit', code => reject(new Error('Server exited: ' + code))); });
    const url = new URL('http://127.0.0.1:' + port + '/mcp');
    assert.equal((await fetch(url, { method: 'POST' })).status, 401);
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: 'Bearer ' + token } } }));
    assert.deepEqual((await client.listTools()).tools.map(t => t.name).sort(), expectedTools);
    const cloudPath = await fetch(new URL('/invocations?endpoint=Latest', url), {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list' })
    });
    assert.equal(cloudPath.status, 200);
    assert.deepEqual((await cloudPath.json()).result.tools.map(t => t.name).sort(), expectedTools);
    assert.equal((await fetch(new URL('/ping', url))).status, 200);
    const result = await client.callTool({ name: 'inspect_repo', arguments: { repo_id: 'eslint-demo', scenario: 'normal' } });
    assert.equal(result.isError, undefined);
    assert.equal(JSON.parse(result.content[0].text).repo_id, 'eslint-demo');
  } finally { await client.close(); child.kill(); }
});
