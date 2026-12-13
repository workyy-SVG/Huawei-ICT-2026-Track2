import { bindEvidence } from './binding.mjs';
import { availableModels } from './model-router.mjs';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { contract, summarize } from './executor.mjs';
import { compareModels } from './compare-models.mjs';
const sha = text => createHash('sha256').update(text).digest('hex');
export function audit(bundle) {
  try { return checkBundle(bundle); }
  catch { return { consistent:false, issues:['malformed-evidence'] }; }
}
function checkBundle({task, runs, patches}) {
  const [base, before, after] = runs;
  const [patch] = patches;
  const issues = [];
  if (!task.task_id || !isDeepStrictEqual(task.contract, contract) || task.repo_id !== 'eslint-demo' ||
      ![2,3].includes(runs.length) || patches.length !== runs.length - 2 ||
      new Set(runs.map(r => r.run_id)).size !== runs.length) issues.push('structure');
  for (const [i,r] of runs.entries()) {
    if (!isDeepStrictEqual(summarize(r.results), r.summary)) issues.push('summary-'+i);
    if (!r.run_id || r.task_id !== task.task_id || r.contract_id !== contract.id ||
        r.scenario !== task.scenario || r.snapshot !== (i ? 'candidate' : 'baseline') ||
        r.summary.status !== 'verified' || !/^[a-f0-9]{64}$/.test(r.config_sha256)) issues.push('run-'+i);
  }
  if (after && (!patch?.patch_id || after.patch_id !== patch.patch_id ||
      sha(patch.before) !== before.config_sha256 || sha(patch.after) !== after.config_sha256 ||
      before.config_sha256 === after.config_sha256)) issues.push('patch-link');
  return { consistent: !issues.length, issues };
}
function verified(r) {
  const {ci,probe,ignored,config} = r.results;
  const messages = x => JSON.parse(x.stdout)[0].messages;
  if (r.summary.script_ignored) return false;
  const severity = JSON.parse(config.stdout).rules?.[contract.rule]?.[0];
  return r.summary.contract_passed === true && r.summary.difference === 'none' &&
    ci.exit_code === 0 && messages(ci).length === 0 && probe.exit_code === 1 &&
    messages(probe).some(m => m.ruleId === contract.rule && m.severity === 2) &&
    config.exit_code === 0 && [2,'error'].includes(severity) &&
    ignored.exit_code === 0 && messages(ignored).some(m => m.ruleId === null && /ignored/i.test(m.message));
}
export function confidence(bundle) {
  if (!audit(bundle).consistent) return 'untrusted';
  const [base,before,after] = bundle.runs;
  if (!verified(base)) return 'invalid-baseline';
  if (after && bundle.task.rollback?.rollback_of === after.patch_id) return 'rolled-back';
  if (after && bundle.task.last_patch && bundle.task.last_patch.patch_id !== after.patch_id) return 'superseded';
  if (!after) return verified(before) ? 'unchanged' : 'unresolved';
  return before.summary.contract_passed === false && !verified(before) && verified(after)
    ? 'verified-repair' : 'unresolved';
}
export function arbitrate(bundle, comparison) {
  if (!audit(bundle).consistent) return { decision: 'stop' };
  const observed = bundle.runs[1].summary.difference;
  if (!comparison || comparison.observed !== observed) return { decision: 'insufficient' };
  if (!Array.isArray(comparison.judgments)) return {decision:'insufficient'};
  const binding = bindEvidence(bundle.runs[1]);
  if (comparison.binding !== undefined && comparison.binding !== binding) return {decision:'stop'};
  const names = comparison.judgments.map(v => v?.model);
  if (new Set(names).size !== names.length || names.some(name => !availableModels.includes(name))) {
    return {decision:'stop'};
  }
  const votes = comparison.judgments.filter(j => j.status === 'ok' && ['rule-disabled', 'rule-missing','rule-severity-changed','file-ignored','none'].includes(j.verdict));
  return { decision: votes.length < 2 ? 'insufficient' :
    new Set(votes.map(j => j.verdict)).size > 1 ? 'evidence-resolves-dispute' :
    votes[0].verdict === observed ? 'corroborated' : 'reject-consensus',
    bindingStatus: comparison.binding ? 'matched' : 'legacy-unbound',
    observed, contradicted: votes.filter(j => j.verdict !== observed).map(j => j.model) };
}
export async function crossCheck(bundle, models) {
  if (!audit(bundle).consistent) throw Error('Inconsistent evidence');
  const r = bundle.runs[1];
  const result = await compareModels({mode:'collaborate',models}, {
    effectiveSeverity:({off:0,warn:1,error:2})[r.summary.effective_rule?.[0]] ?? r.summary.effective_rule?.[0] ?? null, ignored:r.summary.script_ignored,
    probeExit:r.results.probe.exit_code, evidenceConflict:r.summary.difference === 'diagnosis-inconsistent', firstRecheckFailed:false
  }, r.summary.difference);
  return {...result, binding:bindEvidence(r)};
}
