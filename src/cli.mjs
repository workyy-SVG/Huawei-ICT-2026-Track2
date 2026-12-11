import { Executor } from './executor.mjs';
const methods = new Map([
  ['inspect_repo', 'inspectRepo'],
  ['run_checks', 'runChecks'],
  ['get_run_evidence', 'getRunEvidence'],
  ['apply_candidate_patch', 'applyCandidatePatch'],
  ['search_migration_guides', 'searchMigrationGuides'],
  ['export_evidence_bundle', 'exportEvidenceBundle']
]);
try {
  const method = methods.get(process.argv[2]);
  if (!method) throw new Error('Unknown operation');
  const executor = new Executor(process.env.SENTINEL_DATA_DIR);
  console.log(JSON.stringify(await executor[method](JSON.parse(process.argv[3] ?? '{}')), null, 2));
} catch (e) { console.error(JSON.stringify({ status: 'error', message: e.message })); process.exitCode = 1; }
