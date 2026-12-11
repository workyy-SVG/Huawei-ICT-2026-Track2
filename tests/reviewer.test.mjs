import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewEvidence } from '../src/reviewer.mjs';

test('review sends only bounded diagnostic facts and treats model output as advice', async () => {
  let sent;
  const record = { task_id: 'private-task', results: { ci: { exit_code: 0, stdout: 'private-log' }, probe: { exit_code: 0 } }, summary: { effective_rule: [1], difference: 'rule-severity-changed', contract_passed: false }, artificial_fault: true, scenario: 'injected-severity-drop' };
  const output = await reviewEvidence({ record, reason: 'evidence-conflict', claims: ['rule-missing', 'rule-severity-changed'] }, {
    url: 'https://review.example/inference/v1/chat/completions', token: 'private-token',
    fetchImpl: async (_url, request) => {
      sent = JSON.parse(request.body);
      assert.equal(request.headers.Authorization, 'Bearer private-token');
      return { ok: true, json: async () => ({ model: 'glm-5.3', choices: [{ message: { content: '{"diagnosis":"rule-severity-changed"}' } }], usage: { total_tokens: 123, unknown: 'drop-me' } }) };
    }
  });
  assert.equal(sent.model, 'glm-5.3');
  assert.equal(sent.max_tokens, 4096);
  assert.equal(sent.reasoning_effort, 'high');
  assert.ok(!JSON.stringify(sent).includes('private-'));
  assert.equal(output.advisory_only, true);
  assert.deepEqual(output.usage, { total_tokens: 123 });
});
