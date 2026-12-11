import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

// Supply gateway credentials through the environment; never put them in reports.
const endpoint = new URL(process.env.SENTINEL_GATEWAY_URL);
if (endpoint.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(endpoint.hostname)) {
  throw new Error('Remote acceptance requires HTTPS');
}
if (endpoint.username || endpoint.password) throw new Error('Use an authorization header');
const prefix = process.env.SENTINEL_TOOL_PREFIX ?? '';
const token = process.env.SENTINEL_GATEWAY_TOKEN;
const client = new Client({ name: 'sentinel-acceptance', version: '1.0.0' });
const report = { started_at: new Date().toISOString(), scenarios: [], cross_task_rejected: false };
async function raw(name, args) {
  return client.callTool({ name: prefix + name, arguments: args }, undefined, { timeout: 120000 });
}
async function call(name, args) {
  const result = await raw(name, args);
  assert.ok(!result.isError, name + ' returned a tool error');
  return result.structuredContent ?? JSON.parse(result.content.find(c => c.type === 'text').text);
}
try {
  await client.connect(new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: {
      'X-Hw-Agentarts-Session-Id': process.env.SENTINEL_SESSION_ID ?? randomUUID(),
      ...(token ? { Authorization: 'Bearer ' + token } : {})
    } }
  }));
  const names = (await client.listTools()).tools.map(t => t.name);
  for (const name of ['inspect_repo', 'run_checks', 'get_run_evidence', 'apply_candidate_patch', 'search_migration_guides', 'export_evidence_bundle']) {
    assert.ok(names.includes(prefix + name), 'Missing tool: ' + name);
  }
  report.tools = names;
  for (const [scenario, difference] of [['injected-scope-loss', 'rule-missing'], ['injected-severity-drop', 'rule-severity-changed'], ['normal', 'none']]) {
    const task = await call('inspect_repo', { repo_id: 'eslint-demo', scenario });
    const task_id = task.task_id;
    const baseline = await call('run_checks', { task_id, snapshot: 'baseline' });
    assert.equal(baseline.status, 'verified');
    assert.equal(baseline.contract_passed, true);
    const candidate = await call('run_checks', { task_id, snapshot: 'candidate' });
    assert.equal(candidate.status, 'verified');
    assert.equal(candidate.difference, difference);
    await call('get_run_evidence', { task_id, run_id: candidate.run_id });
    const run_ids = [baseline.run_id, candidate.run_id];
    const patch_ids = [];
    if (scenario !== 'normal') {
      const guides = await call('search_migration_guides', { from_major: 8, to_major: 9, topic: difference });
      assert.ok(guides.results.length);
      const config = [{ ignores: ['dist/**'] }, { files: ['src/**/*.js', 'scripts/**/*.js'], rules: { 'no-debugger': 'error' } }];
      const patch = await call('apply_candidate_patch', { task_id, expected_config_sha256: candidate.config_sha256, config });
      patch_ids.push(patch.patch_id);
      const recheck = await call('run_checks', { task_id, snapshot: 'candidate' });
      assert.equal(recheck.status, 'verified');
      assert.equal(recheck.contract_passed, true);
      run_ids.push(recheck.run_id);
    } else assert.equal(candidate.contract_passed, true);
    const bundle = await call('export_evidence_bundle', { task_id, run_ids, patch_ids });
    report.scenarios.push({ scenario, task_id, difference, run_ids, patch_ids, bundle });
  }
  const denied = await raw('export_evidence_bundle', {
    task_id: report.scenarios[2].task_id, run_ids: [report.scenarios[0].run_ids[0]]
  });
  assert.equal(denied.isError, true);
  report.cross_task_rejected = true;
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  // Provider messages may contain credentials or URLs, so retain only the error type.
  report.error_type = error.name;
  process.exitCode = 1;
} finally {
  await client.close();
  report.finished_at = new Date().toISOString();
  await mkdir('reports', { recursive: true });
  await writeFile('reports/mcp-acceptance.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ status: report.status, scenarios: report.scenarios.length, cross_task_rejected: report.cross_task_rejected, report: 'reports/mcp-acceptance.json' }));
}
