import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Executor } from '../src/executor.mjs';
test('detect, constrain patch, recheck and preserve normal control', async () => {
  const executor = new Executor(await mkdtemp(join(tmpdir(), 'sentinel-test-')));
  const task = await executor.inspectRepo({ scenario: 'injected-scope-loss' });
  const config = [{ ignores: ['dist/**'] }, { files: ['src/**/*.js', 'scripts/**/*.js'], rules: { 'no-debugger': 'error' } }];
  await assert.rejects(executor.inspectRepo({ repo_id: '../secret' }));
  await assert.rejects(executor.applyCandidatePatch({ task_id: task.task_id, expected_config_sha256: task.expected_config_sha256, config }));
  const baseline = await executor.runChecks({ task_id: task.task_id, snapshot: 'baseline' });
  assert.equal(baseline.contract_passed, true);
  assert.equal(baseline.difference, 'none');
  const fault = await executor.runChecks({ task_id: task.task_id, snapshot: 'candidate' });
  assert.equal(fault.ci_passed, true); assert.equal(fault.script_ignored, false);
  assert.equal(fault.difference, 'rule-missing'); assert.equal(fault.contract_passed, false);
  const evidence = await executor.getRunEvidence({ task_id: task.task_id, run_id: fault.run_id });
  assert.equal(evidence.results.probe.exit_code, 0);
  await assert.rejects(executor.applyCandidatePatch({ task_id: task.task_id, expected_config_sha256: 'bad', config }));
  await assert.rejects(executor.applyCandidatePatch({ task_id: task.task_id, expected_config_sha256: fault.config_sha256, config: [] }));
  const patched = await executor.applyCandidatePatch({ task_id: task.task_id, expected_config_sha256: fault.config_sha256, config });
  assert.equal(patched.status, 'pending-recheck');
  const recheck = await executor.runChecks({ task_id: task.task_id, snapshot: 'candidate' });
  assert.equal(recheck.contract_passed, true);
  const normal = await executor.inspectRepo({ scenario: 'normal' });
  await executor.runChecks({ task_id: normal.task_id, snapshot: 'baseline' });
  const normalCheck = await executor.runChecks({ task_id: normal.task_id, snapshot: 'candidate' });
  assert.equal(normalCheck.contract_passed, true);
  assert.equal((await executor.applyCandidatePatch({ task_id: normal.task_id, expected_config_sha256: normalCheck.config_sha256, config })).changed, false);
  await assert.rejects(executor.getRunEvidence({ task_id: normal.task_id, run_id: fault.run_id }));
  const bundle = await executor.exportEvidenceBundle({ task_id: task.task_id, run_ids: [fault.run_id, recheck.run_id], patch_ids: [patched.patch_id] });
  assert.equal(bundle.runs[0].results.probe.exit_code, 0);
  assert.equal(bundle.runs[1].summary.contract_passed, true);
  assert.equal(bundle.patches[0].patch_id, patched.patch_id);
  await assert.rejects(executor.exportEvidenceBundle({ task_id: normal.task_id, run_ids: [fault.run_id] }));
  await assert.rejects(executor.exportEvidenceBundle({ task_id: normal.task_id, run_ids: [normalCheck.run_id], patch_ids: [patched.patch_id] }));
  await assert.rejects(executor.getRunEvidence({ task_id: '../escape', run_id: fault.run_id }));
});

test('review is bound to the first post-patch recheck and its exported evidence', async () => {
  const executor = new Executor(await mkdtemp(join(tmpdir(), 'sentinel-test-')), async () => ({ advice: 'Inspect the probe' }));
  const task = await executor.inspectRepo();
  const baseline = await executor.runChecks({ task_id: task.task_id, snapshot: 'baseline' });
  const candidate = await executor.runChecks({ task_id: task.task_id, snapshot: 'candidate' });
  const config = structuredClone(task.candidate_config);
  config[1].files.push('scripts/**/*.js');
  await executor.applyCandidatePatch({ task_id: task.task_id, expected_config_sha256: candidate.config_sha256, config });
  await writeFile(join(executor.dir(task.task_id), 'candidate', 'scripts', 'probe.js'), 'const value = 1;\n');
  const recheck = await executor.runChecks({ task_id: task.task_id, snapshot: 'candidate' });
  const later = await executor.runChecks({ task_id: task.task_id, snapshot: 'candidate' });
  const review = run_id => executor.getRunEvidence({ task_id: task.task_id, run_id, review_reason: 'first-recheck-failed' });
  await assert.rejects(review(candidate.run_id), /not eligible/);
  await assert.rejects(review(later.run_id), /not eligible/);
  assert.equal((await review(recheck.run_id)).review.run_id, recheck.run_id);
  const bundle = await executor.exportEvidenceBundle({ task_id: task.task_id, run_ids: [baseline.run_id] });
  assert.equal(bundle.review, undefined);
  await assert.rejects(executor.getRunEvidence({
    task_id: task.task_id, run_id: candidate.run_id, review_reason: 'evidence-conflict',
    review_claims: ['rule-missing', 'rule-severity-changed']
  }), /different evidence/);
});

test('restart recovers a partially applied patch and retry preserves its ID', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sentinel-test-'));
  const executor = new Executor(root);
  const { task_id, candidate_config } = await executor.inspectRepo();
  await executor.runChecks({ task_id, snapshot: 'baseline' });
  const candidate = await executor.runChecks({ task_id, snapshot: 'candidate' });
  const dir = executor.dir(task_id);
  const recover = executor.recoverPatch.bind(executor);
  let entered = false;
  executor.recoverPatch = async taskId => {
    if (!entered) {
      entered = true;
      return recover(taskId);
    }
    const pending = JSON.parse(await readFile(join(dir, 'pending-patch.json'), 'utf8'));
    await writeFile(join(dir, 'candidate', 'eslint.config.mjs'), pending.patch.after);
    throw new Error('Simulated interruption after updating configuration');
  };
  candidate_config[1].files.push('scripts/**/*.js');
  const request = { task_id, config: candidate_config, expected_config_sha256: candidate.config_sha256 };
  await assert.rejects(executor.applyCandidatePatch(request), /Simulated interruption/);
  assert.equal((await executor.manifest(task_id)).patch_attempts, 0);
  const resumed = new Executor(root);
  const retry = await resumed.applyCandidatePatch(request);
  assert.ok(retry.patch_id);
  assert.equal(retry.changed, false);
  const recheck = await resumed.runChecks({ task_id, snapshot: 'candidate' });
  assert.equal(recheck.contract_passed, true);
  const bundle = await resumed.exportEvidenceBundle({ task_id, run_ids: [recheck.run_id], patch_ids: [retry.patch_id] });
  assert.equal(bundle.task.patch_attempts, 1);
  assert.equal(bundle.runs[0].patch_id, retry.patch_id);
  assert.equal(bundle.patches[0].patch_id, retry.patch_id);
  await assert.rejects(readFile(join(dir, 'pending-patch.json')), { code: 'ENOENT' });
});

test('distinguish a warning from a missing rule and restore error severity', async () => {
  let reviewCalls = 0;
  const executor = new Executor(await mkdtemp(join(tmpdir(), 'sentinel-test-')), async () => {
    reviewCalls++;
    return { model: 'glm-5.3', advice: 'Restore error severity and rerun', advisory_only: true };
  });
  const task = await executor.inspectRepo({ scenario: 'injected-severity-drop' });
  const baseline = await executor.runChecks({ task_id: task.task_id, snapshot: 'baseline' });
  assert.equal(baseline.contract_passed, true);

  const candidate = await executor.runChecks({ task_id: task.task_id, snapshot: 'candidate' });
  assert.equal(candidate.difference, 'rule-severity-changed');
  assert.deepEqual(candidate.effective_rule, [1]);
  assert.equal(candidate.ci_passed, true);
  assert.equal(candidate.contract_passed, false);
  const evidence = await executor.getRunEvidence({ task_id: task.task_id, run_id: candidate.run_id });
  assert.equal(evidence.results.probe.exit_code, 0);
  assert.ok(JSON.parse(evidence.results.probe.stdout)[0].messages.some(
    message => message.ruleId === 'no-debugger' && message.severity === 1
  ));
  assert.equal(reviewCalls, 0);
  await assert.rejects(executor.getRunEvidence({ task_id: task.task_id, run_id: candidate.run_id, review_reason: 'first-recheck-failed' }));
  const request = { task_id: task.task_id, run_id: candidate.run_id, review_reason: 'evidence-conflict', review_claims: ['rule-missing', 'rule-severity-changed'] };
  assert.equal((await executor.getRunEvidence(request)).review.status, 'completed');
  assert.equal((await executor.getRunEvidence(request)).review.reused, true);
  assert.equal(reviewCalls, 1);
  assert.equal((await executor.exportEvidenceBundle({ task_id: task.task_id, run_ids: [candidate.run_id] })).review.status, 'completed');

  const config = [
    task.candidate_config[0],
    { rules: { 'no-debugger': 'error' }, files: task.candidate_config[1].files }
  ];
  await assert.rejects(executor.applyCandidatePatch({
    task_id: task.task_id, expected_config_sha256: candidate.config_sha256,
    config: [config[0], { ...config[1], rules: { 'no-debugger': 'error', 'no-alert': 'error' } }]
  }), /exceeds demo allowlist/);
  const patch = await executor.applyCandidatePatch({ task_id: task.task_id, expected_config_sha256: candidate.config_sha256, config });
  assert.equal(patch.status, 'pending-recheck');
  const recheck = await executor.runChecks({ task_id: task.task_id, snapshot: 'candidate' });
  assert.equal(recheck.contract_passed, true);
  assert.deepEqual(recheck.effective_rule, [2]);
  await assert.rejects(executor.getRunEvidence({ ...request, run_id: recheck.run_id }));
});
