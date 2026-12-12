import { Executor, contract } from './executor.mjs';
import { searchMigrationGuides } from './guides.mjs';
import { compareModels } from './compare-models.mjs';

const passed = r => r.status === 'verified' && r.contract_passed === true && r.difference === 'none';
const supported = new Set(['rule-missing', 'rule-severity-changed']);
const repair = () => [
  { ignores: ['dist/**'] },
  { files: ['src/**/*.js', 'scripts/**/*.js'], rules: { [contract.rule]: 'error' } }
];

export async function runWorkflow({ scenario, selection }, {
  executor = new Executor(process.env.SENTINEL_DATA_DIR), compare = compareModels
} = {}) {
  const { task_id } = await executor.inspectRepo({ repo_id: 'eslint-demo', scenario });
  const runs = [], patches = [], trace = [];
  const report = { task_id, scenario, trace };
  async function check(snapshot) {
    const r = await executor.runChecks({ task_id, snapshot });
    if (r.task_id !== task_id || r.snapshot !== snapshot || r.contract_id !== contract.id) throw Error('Evidence mismatch');
    runs.push(r.run_id);
    trace.push({ snapshot, run_id: r.run_id, difference: r.difference, passed: passed(r) });
    return r;
  }
  async function finish(status) {
    const bundle = await executor.exportEvidenceBundle({ task_id, run_ids: runs, patch_ids: patches });
    return { ...report, status, bundle };
  }
  let stage = 'baseline';
  try {
    const baseline = await check(stage);
    if (!passed(baseline)) return await finish('baseline-failed');
    stage = 'candidate';
    const before = await check(stage);
    if (passed(before)) return await finish('unchanged');
    if (before.status !== 'verified' || !before.ci_passed || !before.dist_ignored ||
        !supported.has(before.difference) || before.contract_passed !== false) return await finish('needs-review');
    stage = 'evidence';
    const record = await executor.getRunEvidence({ task_id, run_id: before.run_id });
    if (record.task_id !== task_id || record.run_id !== before.run_id || record.snapshot !== 'candidate' ||
        record.config_sha256 !== before.config_sha256 || record.summary.difference !== before.difference) {
      return await finish('evidence-mismatch');
    }
    report.guide = searchMigrationGuides({ from_major: 8, to_major: 9, topic: before.difference });
    if (selection) {
      stage = 'diagnosis';
      const severity = before.effective_rule?.[0] ?? null;
      report.comparison = await compare(selection, {
        effectiveSeverity: severity, ignored: before.script_ignored,
        probeExit: record.results.probe.exit_code, evidenceConflict: false, firstRecheckFailed: false
      }, before.difference);
    }
    // Only the fixed demo contract can produce an executable change.
    stage = 'patch';
    const patch = await executor.applyCandidatePatch({ task_id, expected_config_sha256: before.config_sha256, config: repair() });
    if (!patch.changed || !patch.patch_id) return await finish('no-change');
    patches.push(patch.patch_id);
    stage = 'recheck';
    const after = await check('candidate');
    const evidence = await executor.getRunEvidence({ task_id, run_id: after.run_id });
    const bound = after.run_id !== before.run_id && after.config_sha256 === patch.config_sha256 &&
      evidence.task_id === task_id && evidence.run_id === after.run_id && evidence.patch_id === patch.patch_id &&
      evidence.config_sha256 === patch.config_sha256 && evidence.snapshot === 'candidate';
    const verified = bound && passed(after) && passed(evidence.summary);
    if (report.comparison) report.comparison.contractRestored = verified;
    return await finish(!bound ? 'evidence-mismatch' : verified ? 'repaired' : 'recheck-failed');
  } catch (error) {
    return { ...report, status: 'stopped', stage, reason: error.name, run_ids: runs, patch_ids: patches };
  }
}
