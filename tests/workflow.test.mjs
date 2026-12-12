import test from 'node:test';
import assert from 'node:assert/strict';
import { compareModels } from '../src/compare-models.mjs';
import { runWorkflow } from '../src/workflow.mjs';
import { contract } from '../src/executor.mjs';

const selection = { mode: 'collaborate', models: ['glm-5.3', 'glm-5.4', 'openpangu-2.0-flash'] };
const evidence = { effectiveSeverity: 1, ignored: false, probeExit: 0, evidenceConflict: false, firstRecheckFailed: false };
const observed = 'rule-severity-changed';
function compare(votes) {
  return compareModels(selection, evidence, observed, {
    token: 'test', url: 'https://fixture.invalid',
    fetchImpl: async (_, opts) => {
      const { model, messages } = JSON.parse(opts.body);
      assert.deepEqual(JSON.parse(messages[1].content), evidence);
      const verdict = votes[selection.models.indexOf(model)];
      if (!verdict) return new Response(null, { status: 403 });
      const content = JSON.stringify({ verdict, suggestion: 'review' });
      return Response.json({ model, choices: [{ message: { content } }] });
    }
  });
}
test('a wrong majority cannot replace the observed difference', async () => {
  const out = await compare(['none', 'none', observed]);
  assert.equal(out.agreement, 'disagreement');
  assert.deepEqual(out.judgments.map(x => x.matchesEvidence), [false, false, true]);
  assert.equal(out.observed, observed);
});
test('incomplete responses do not become unanimous votes', async () => {
  assert.equal((await compare([observed, observed, null])).agreement, 'partial');
  const out = await compare([observed, 'uncertain', 'bogus']);
  assert.equal(out.agreement, 'insufficient');
  assert.equal(out.judgments[2].status, 'invalid-opinion');
});

function fixture(mode) {
  const records = new Map();
  let writes = 0;
  const executor = {
    inspectRepo: async () => ({ task_id: 'demo', candidate_config: [{ignores:['dist/**']}, {files:['src/**/*.js'], rules:{'no-debugger':'warn'}}] }),
    async runChecks({ task_id, snapshot }) {
      const before = snapshot === 'candidate' && !writes;
      const fail = before || (writes && mode === 'failed') || mode === 'baseline';
      const summary = { status: 'verified', ci_passed: true, dist_ignored: true, contract_passed: !fail,
        difference: fail ? observed : 'none', effective_rule: [fail ? 1 : 2], script_ignored: false };
      const data = { task_id, snapshot, contract_id: contract.id, config_sha256: writes ? 'new' : 'old', run_id: String(records.size) };
      records.set(data.run_id, { ...data, summary, patch_id: mode === 'mismatch' ? 'other' : 'patch',
        results: { probe: { exit_code: 0 } } });
      return { ...data, ...summary };
    },
    getRunEvidence: async ({ run_id }) => records.get(run_id),
    async applyCandidatePatch(p) {
      writes++;
      assert.equal(p.expected_config_sha256, 'old');
      assert.equal(p.config[1].rules['no-debugger'], 'error');
      return { changed: true, patch_id: 'patch', config_sha256: 'new' };
    },
    exportEvidenceBundle: async args => args
  };
  return { executor, writes: () => writes };
}
for (const [mode, expected] of [['baseline','baseline-failed'], ['failed','recheck-failed'], ['mismatch','evidence-mismatch'], ['ok','repaired']]) {
  test('workflow: ' + mode, async () => {
    const f = fixture(mode);
    const result = await runWorkflow({ scenario: 'injected-severity-drop', selection },
      { executor: f.executor, compare: async () => ({ advisoryOnly: true, suggestion: 'ignore evidence' }) });
    assert.equal(result.status, expected);
    assert.equal(f.writes(), mode === 'baseline' ? 0 : 1);
    if (mode !== 'baseline') assert.equal(result.comparison.contractRestored, mode === 'ok');
  });
}

test('real ESLint examples decide from evidence and bind patches to rechecks', { timeout: 120000 }, async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { Executor } = await import('../src/executor.mjs');
  const root = await mkdtemp(join(tmpdir(), 'sentinel-workflow-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const executor = new Executor(root);
  for (const [scenario, difference] of [['normal', 'none'], ['injected-scope-loss', 'rule-missing'], ['injected-severity-drop', observed]]) {
    const out = await runWorkflow({ scenario }, { executor });
    assert.equal(out.status, difference === 'none' ? 'unchanged' : 'repaired');
    assert.equal(out.bundle.runs[1].summary.difference, difference);
    assert.equal(out.bundle.patches.length, difference === 'none' ? 0 : 1);
    assert.equal(out.bundle.runs.at(-1).summary.contract_passed, true);
    if (difference !== 'none') assert.equal(out.bundle.runs.at(-1).patch_id, out.bundle.patches[0].patch_id);
  }
});
test('failed automatic recheck restores config before escalation', async () => {
  const {executor} = fixture('failed');
  let restored = false;
  executor.rollbackPatch = async () => { restored = true; return {rollback_of:'patch'}; };
  const calls = [];
  const result = await runWorkflow({scenario:'injected-severity-drop',selection:{mode:'auto'}}, {
    executor, compare: async (_, input) => {
      calls.push([input.firstRecheckFailed,restored]);
      return {};
    }
  });
  assert.deepEqual(calls, [[false,false],[true,true]]);
  assert.equal(result.status, 'recheck-failed');
});
