import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
test('MCP initialize, discover four tools and call authorized sample', async () => {
  const client = new Client({ name: 'sentinel-test', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: ['src/server.mjs', '--stdio'] });
  try {
    await client.connect(transport);
    const list = await client.listTools(); assert.equal(list.tools.length, 4);
    const result = await client.callTool({ name: 'inspect_repo', arguments: { repo_id: 'eslint-demo', scenario: 'normal' } });
    assert.equal(result.isError, undefined);
    assert.equal(JSON.parse(result.content[0].text).scenario, 'normal');
  } finally { await client.close(); }
});
