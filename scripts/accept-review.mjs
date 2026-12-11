import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const client = new Client({ name: 'sentinel-review-acceptance', version: '1' });
const report = { started_at: new Date().toISOString(), artificial_conflict: true, transport: process.env.SENTINEL_ACCEPTANCE_TRANSPORT ?? 'runtime' };
async function call(name, args) {
  const r = await client.callTool({ name: (process.env.SENTINEL_TOOL_PREFIX ?? '') + name, arguments: args }, undefined, { timeout: 120000 });
  assert.ok(!r.isError, name + ' tool error');
  return r.structuredContent ?? JSON.parse(r.content.find(c => c.type === 'text').text);
}
try {
  await client.connect(new StreamableHTTPClientTransport(new URL(process.env.SENTINEL_GATEWAY_URL), { requestInit: { headers: { Authorization: 'Bearer ' + process.env.SENTINEL_GATEWAY_TOKEN, 'X-Hw-Agentarts-Session-Id': randomUUID() } } }));
  const task = await call('inspect_repo', { repo_id: 'eslint-demo', scenario: 'injected-severity-drop' });
  report.task_id = task.task_id;
  const baseline = await call('run_checks', { task_id: task.task_id, snapshot: 'baseline' });
  const candidate = await call('run_checks', { task_id: task.task_id, snapshot: 'candidate' });
  report.baseline = baseline; report.candidate = candidate;
  assert.equal(baseline.contract_passed, true);
  assert.equal(candidate.difference, 'rule-severity-changed');
  const args = { task_id: task.task_id, run_id: candidate.run_id, review_reason: 'evidence-conflict', review_claims: ['rule-missing', 'rule-severity-changed'] };
  report.review = (await call('get_run_evidence', args)).review;
  assert.equal(report.review.status, 'completed');
  report.reused = (await call('get_run_evidence', args)).review.reused;
  assert.equal(report.reused, true);
  const config = structuredClone(task.candidate_config);
  config[1].rules['no-debugger'] = 'error';
  const patch = await call('apply_candidate_patch', { task_id: task.task_id, expected_config_sha256: candidate.config_sha256, config });
  report.patch = patch;
  report.recheck = await call('run_checks', { task_id: task.task_id, snapshot: 'candidate' });
  assert.equal(report.recheck.contract_passed, true);
  report.bundle = await call('export_evidence_bundle', { task_id: task.task_id, run_ids: [baseline.run_id, candidate.run_id, report.recheck.run_id], patch_ids: [patch.patch_id] });
  assert.equal(report.bundle.review.status, 'completed');
  report.status = 'passed';
} catch (error) { report.status = 'failed'; report.error = error.message; process.exitCode = 1; }
finally { report.finished_at = new Date().toISOString(); await writeFile('reports/glm-review-acceptance.json', JSON.stringify(report, null, 2)); await client.close().catch(() => {}); }
console.log(JSON.stringify({ status: report.status, transport: report.transport, review: report.review?.status, reused: report.reused, recheck: report.recheck?.contract_passed }));
