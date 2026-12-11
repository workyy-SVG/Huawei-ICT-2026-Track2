import { Executor } from './executor.mjs';
const methods = { inspect_repo: 'inspectRepo', run_checks: 'runChecks', get_run_evidence: 'getRunEvidence', apply_candidate_patch: 'applyCandidatePatch' };
try {
  const method = methods[process.argv[2]];
  if (!method) throw new Error('Unknown operation');
  const executor = new Executor(process.env.SENTINEL_DATA_DIR);
  console.log(JSON.stringify(await executor[method](JSON.parse(process.argv[3] ?? '{}')), null, 2));
} catch (e) { console.error(JSON.stringify({ status: 'error', message: e.message })); process.exitCode = 1; }
