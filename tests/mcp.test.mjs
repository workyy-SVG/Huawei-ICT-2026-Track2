import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
test('MCP discovers six tools and exposes the curated migration index', async () => {
  const client = new Client({ name: 'sentinel-test', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: ['src/server.mjs', '--stdio'] });
  try {
    await client.connect(transport);
    const list = await client.listTools(); assert.equal(list.tools.length, 6);
    const guide = await client.callTool({ name: 'search_migration_guides', arguments: { from_major: 8, to_major: 9, topic: 'rule-missing' } });
    assert.equal(guide.structuredContent.results.length, 1);
    assert.match(guide.structuredContent.results[0].url, /^https:\/\/eslint\.org\/docs\/v9\.x\//);
    const result = await client.callTool({ name: 'inspect_repo', arguments: { repo_id: 'eslint-demo', scenario: 'injected-severity-drop' } });
    assert.equal(result.isError, undefined);
    const task = JSON.parse(result.content[0].text);
    assert.equal(task.scenario, 'injected-severity-drop');
    assert.equal(task.candidate_config[1].rules['no-debugger'], 'warn');
  } finally { await client.close(); }
});
