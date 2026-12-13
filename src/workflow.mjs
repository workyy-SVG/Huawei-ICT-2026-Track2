import { Executor, contract } from './executor.mjs';
import { searchMigrationGuides } from './guides.mjs';
import { bindEvidence } from './binding.mjs';
import { compareModels } from './compare-models.mjs';

const passed = r => r.status === 'verified' && r.contract_passed === true && r.difference === 'none';
const supported = new Set(['rule-disabled', 'rule-missing', 'rule-severity-changed']);
function repair(config, difference) {
  const copy = structuredClone(config);
  const target = copy.find(entry => entry.files?.includes('src/**/*.js') && entry.rules);
  if (!target) throw Error('Ambiguous rule scope');
  if (difference === 'rule-missing' && !target.files.includes('scripts/**/*.js')) {
    target.files.push('scripts/**/*.js');
  } else {
    target.rules[contract.rule] = 'error';
  }
  return copy;
}

function diagnosticInput(record, failed = false) {
  const summary = record.summary;
  const level = summary.effective_rule?.[0] ?? null;
  const severity = ({error: 2, warn: 1, off: 0})[level] ?? level;
  const conflict = summary.difference === 'diagnosis-inconsistent' ||
    (severity === 2 && !summary.script_ignored && record.results.probe.exit_code === 0);
  return { effectiveSeverity: severity, ignored: summary.script_ignored,
    probeExit: record.results.probe.exit_code, evidenceConflict: conflict, firstRecheckFailed: failed };
}

export async function runWorkflow({ scenario, selection }, {
  executor = new Executor(process.env.SENTINEL_DATA_DIR), compare = compareModels
} = {}) {
  const { task_id, candidate_config } = await executor.inspectRepo({ repo_id: 'eslint-demo', scenario });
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
  let pending;
  async function rollback() {
    if (!pending || !executor.rollbackPatch) return;
    report.rollback = await executor.rollbackPatch({task_id, patch_id: pending});
    pending = null;
  }
  let stage = 'baseline';
  try {
    const baseline = await check(stage);
    if (!passed(baseline)) return await finish('baseline-failed');
    stage = 'candidate';
    const before = await check(stage);
    if (passed(before)) return await finish('unchanged');
    if (before.status !== 'verified' || !before.ci_passed || !before.dist_ignored ||
        before.contract_passed !== false) return await finish('needs-review');
    stage = 'evidence';
    const record = await executor.getRunEvidence({ task_id, run_id: before.run_id });
    if (record.task_id !== task_id || record.run_id !== before.run_id || record.snapshot !== 'candidate' ||
        record.config_sha256 !== before.config_sha256 || record.summary.difference !== before.difference) {
      return await finish('evidence-mismatch');
    }
    const input = diagnosticInput(record);
    if (selection && (supported.has(before.difference) || input.evidenceConflict)) {
      stage = 'diagnosis';
      report.comparison = await compare(selection, input, before.difference);
      report.comparison.binding = bindEvidence(record);
    }
    if (input.evidenceConflict || !supported.has(before.difference)) return await finish('needs-review');
    report.guide = searchMigrationGuides({ from_major: 8, to_major: 9, topic: before.difference });
    stage = 'patch';
    const patch = await executor.applyCandidatePatch({ task_id, expected_config_sha256: before.config_sha256, config: repair(candidate_config, before.difference) });
    if (!patch.changed || !patch.patch_id) return await finish('no-change');
    pending = patch.patch_id;
    patches.push(patch.patch_id);
    stage = 'recheck';
    const after = await check('candidate');
    const evidence = await executor.getRunEvidence({ task_id, run_id: after.run_id });
    const bound = after.run_id !== before.run_id && after.config_sha256 === patch.config_sha256 &&
      evidence.task_id === task_id && evidence.run_id === after.run_id && evidence.patch_id === patch.patch_id &&
      evidence.config_sha256 === patch.config_sha256 && evidence.snapshot === 'candidate';
    const verified = bound && passed(after) && passed(evidence.summary);
    if (verified) pending = null;
    else {
      await rollback();
      if (bound && selection?.mode === 'auto' && evidence.summary.status === 'verified') {
        stage = 'review';
        report.recheckReview = await compare(selection, diagnosticInput(evidence, true), after.difference);
        report.recheckReview.binding = bindEvidence(evidence);
      }
    }
    if (report.comparison) report.comparison.contractRestored = verified;
    return await finish(!bound ? 'evidence-mismatch' : verified ? 'repaired' : 'recheck-failed');
  } catch (error) {
    try { await rollback(); } catch { report.rollback = {status:'manual-review-required'}; }
    return { ...report, status: 'stopped', stage, reason: error.name, run_ids: runs, patch_ids: patches };
  }
}
