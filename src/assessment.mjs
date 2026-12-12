import { createHash } from 'node:crypto';
import { contract } from './executor.mjs';
import { compareModels } from './compare-models.mjs';
const sha = text => createHash('sha256').update(text).digest('hex');
export function audit({task, runs, patches}) {
  const [base, before, after] = runs;
  const [patch] = patches;
  const issues = [];
  if (!task.task_id || task.contract?.id !== contract.id || task.repo_id !== 'eslint-demo' ||
      ![2,3].includes(runs.length) || patches.length !== runs.length - 2 ||
      new Set(runs.map(r => r.run_id)).size !== runs.length) issues.push('structure');
  for (const [i,r] of runs.entries()) {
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
  if (!after) return verified(before) ? 'unchanged' : 'unresolved';
  return before.summary.contract_passed === false && !verified(before) && verified(after)
    ? 'verified-repair' : 'unresolved';
}
export function arbitrate(bundle, comparison) {
  if (!audit(bundle).consistent) return { decision: 'stop' };
  const observed = bundle.runs[1].summary.difference;
  if (!comparison || comparison.observed !== observed) return { decision: 'insufficient' };
  const votes = comparison.judgments.filter(j => j.status === 'ok' && j.verdict && j.verdict !== 'uncertain');
  return { decision: votes.length < 2 ? 'insufficient' :
    new Set(votes.map(j => j.verdict)).size > 1 ? 'evidence-resolves-dispute' :
    votes[0].verdict === observed ? 'corroborated' : 'reject-consensus',
    observed, contradicted: votes.filter(j => j.verdict !== observed).map(j => j.model) };
}
export async function crossCheck(bundle, models) {
  if (!audit(bundle).consistent) throw Error('Inconsistent evidence');
  const r = bundle.runs[1];
  return compareModels({mode:'collaborate',models}, {
    effectiveSeverity:r.summary.effective_rule?.[0] ?? null, ignored:r.summary.script_ignored,
    probeExit:r.results.probe.exit_code, evidenceConflict:false, firstRecheckFailed:false
  }, r.summary.difference);
}
