import { mkdir, writeFile, readFile, rename, unlink } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { isDeepStrictEqual, promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
import { searchMigrationGuides } from './guides.mjs';
import { reviewEvidence } from './reviewer.mjs';

const require = createRequire(import.meta.url);
const execute = promisify(execFile);
const digest = text => createHash('sha256').update(text).digest('hex');
const namedSeverities = new Map([['off', 0], ['warn', 1], ['error', 2]]);
export const contract = Object.freeze({ id: 'contract-v1', rule: 'no-debugger', severity: 2, script: 'scripts/probe.js', source: 'src/ok.js', ignored: 'dist/probe.js' });
export const scenarios = Object.freeze(['injected-scope-loss', 'injected-severity-drop', 'injected-rule-off', 'injected-file-ignored', 'normal']);
const flat = scenario => [
  { ignores: scenario === 'injected-file-ignored' ? ['dist/**', 'scripts/**'] : ['dist/**'] },
  {
    files: scenario === 'injected-scope-loss' ? ['src/**/*.js'] : ['src/**/*.js', 'scripts/**/*.js'],
    rules: { 'no-debugger': scenario === 'injected-severity-drop' ? 'warn' : scenario === 'injected-rule-off' ? 'off' : 'error' }
  }
];
const configText = config => 'export default ' + JSON.stringify(config, null, 2) + ';\n';
function id(value) { if (!/^[a-f0-9-]{36}$/.test(value ?? '')) throw new Error('Invalid task or run ID'); return value; }
function ensureSnapshot(value) { if (!['baseline', 'candidate'].includes(value)) throw new Error('Unknown snapshot'); }
async function replaceFile(path, contents) {
  const temporary = path + '.tmp';
  await writeFile(temporary, contents);
  await rename(temporary, path);
}
export function summarize(results) {
  if (Object.values(results).some(r => ![0, 1].includes(r.exit_code)) || results.config.exit_code !== 0) throw new Error('Tool execution incomplete');
  const probe = JSON.parse(results.probe.stdout); const ci = JSON.parse(results.ci.stdout); const ignored = JSON.parse(results.ignored.stdout);
  if (probe.length !== 1 || ci.length !== 1 || ignored.length !== 1 ) throw new Error('Missing file processing evidence');
  const script_ignored = probe[0].messages.some(m => m.ruleId === null && /ignored/i.test(m.message));
  const config = script_ignored && results.config.stdout.trim() === 'undefined'
    ? {} : JSON.parse(results.config.stdout);
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw Error('Missing config');
  const script_rejected = probe[0].messages.some(m => m.ruleId === contract.rule && m.severity === contract.severity);
  const ci_passed = results.ci.exit_code === 0 && ci[0].messages.length === 0;
  const dist_ignored = ignored[0].messages.some(m => m.ruleId === null && /ignored/i.test(m.message));
  const rawSeverity = config.rules?.[contract.rule]?.[0] ?? null;
  const severity = namedSeverities.get(rawSeverity) ?? rawSeverity;
  if (![null, 0, 1, 2].includes(severity)) throw new Error('Unrecognized target rule severity');
  const difference = script_ignored ? 'file-ignored' : severity === null ? 'rule-missing' : severity === 0 ? 'rule-disabled' : severity !== contract.severity ? 'rule-severity-changed' : !script_rejected ? 'diagnosis-inconsistent' : 'none';
  return { ci_passed, script_rejected, script_ignored, dist_ignored, effective_rule: config.rules?.[contract.rule] ?? null, difference, contract_passed: difference === 'none' && ci_passed && script_rejected && dist_ignored && results.probe.exit_code === 1, status: 'verified' };
}

export class Executor {
  constructor(dataRoot = '.sentinel-data', reviewer = reviewEvidence) { this.root = resolve(dataRoot); this.busy = new Set(); this.reviewer = reviewer; }
  dir(taskId) { return join(this.root, id(taskId)); }
  async manifest(taskId) { return JSON.parse(await readFile(join(this.dir(taskId), 'task.json'), 'utf8')); }
  async inspectRepo({ repo_id = 'eslint-demo', scenario = 'injected-scope-loss' } = {}) {
    if (repo_id !== 'eslint-demo' || !scenarios.includes(scenario)) throw new Error('Only authorized demo scenarios are allowed');
    const candidate_config = flat(scenario);
    const candidateConfigText = configText(candidate_config);
    const task_id = randomUUID(); const dir = this.dir(task_id);
    for (const snapshot of ['baseline', 'candidate']) {
      const base = join(dir, snapshot);
      for (const folder of ['src', 'scripts', 'dist']) await mkdir(join(base, folder), { recursive: true });
      await writeFile(join(base, 'package.json'), '{"private":true}');
      await writeFile(join(base, 'src/ok.js'), 'const value = 1;\n');
      await writeFile(join(base, 'scripts/probe.js'), 'debugger;\n');
      await writeFile(join(base, 'dist/probe.js'), 'debugger;\n');
      if (snapshot === 'baseline') await writeFile(join(base, '.eslintrc.json'), JSON.stringify({ root: true, parserOptions: { ecmaVersion: 2022 }, ignorePatterns: ['dist/**'], rules: { 'no-debugger': 'error' } }));
      else await writeFile(join(base, 'eslint.config.mjs'), candidateConfigText);
    }
    const task = { task_id, repo_id, scenario, artificial_fault: scenario !== 'normal', contract, versions: { baseline: '8.57.1', candidate: '9.39.1' }, patch_attempts: 0 };
    await writeFile(join(dir, 'task.json'), JSON.stringify(task, null, 2));
    return { ...task, candidate_config, expected_config_sha256: digest(candidateConfigText) };
  }
  async exclusive(taskId, action) {
    id(taskId); if (this.busy.has(taskId)) throw new Error('Task busy; retry after current operation');
    this.busy.add(taskId);
    try {
      await this.recoverPatch(taskId);
      return await action();
    } finally { this.busy.delete(taskId); }
  }
  async recoverPatch(taskId) {
    const dir = this.dir(taskId);
    const path = join(dir, 'pending-patch.json');
    let pending;
    try { pending = JSON.parse(await readFile(path, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    const { patch, task } = pending;
    // Each replacement can be replayed if the process stops before the journal is removed.
    await replaceFile(join(dir, id(patch.patch_id) + '.json'), JSON.stringify(patch, null, 2));
    await replaceFile(join(dir, 'candidate', 'eslint.config.mjs'), patch.after);
    await replaceFile(join(dir, 'task.json'), JSON.stringify(task, null, 2));
    await unlink(path);
  }
  async runChecks({ task_id, snapshot }) {
    ensureSnapshot(snapshot);
    return this.exclusive(task_id, async () => {
      const task = await this.manifest(task_id); const cwd = join(this.dir(task_id), snapshot);
      const pkg = snapshot === 'baseline' ? 'eslint8' : 'eslint9';
      const cli = join(require.resolve(pkg + '/package.json'), '..', 'bin', 'eslint.js');
      const results = {};
      const checks = Object.entries({ ci: [contract.source, '-f', 'json'], probe: [contract.script, '-f', 'json'], config: ['--print-config', contract.script], ignored: [contract.ignored, '-f', 'json'] });
      async function check([name,args]) {
        try {
          const r = await execute(process.execPath, [cli, ...args], { cwd, timeout: 20000, maxBuffer: 1024 * 1024, env: { ...process.env, ESLINT_USE_FLAT_CONFIG: snapshot === 'baseline' ? 'false' : 'true' } });
          results[name] = { exit_code: 0, stdout: r.stdout, stderr: r.stderr };
        } catch (e) {
          results[name] = { exit_code: typeof e.code === 'number' ? e.code : null, stdout: e.stdout ?? '', stderr: e.stderr ?? '', error: e.message };
        }
      }
      // Limit fan-out while keeping the four CLI results separate.
      for (let i=0;i<checks.length;i+=2) await Promise.all(checks.slice(i,i+2).map(check));
      const run_id = randomUUID(); const record = { task_id, run_id, snapshot, contract_id: contract.id, scenario: task.scenario, artificial_fault: task.artificial_fault, timestamp: new Date().toISOString(), results };
      try {
        record.summary = summarize(results);
      } catch (e) { record.summary = { status: 'pending', reason: e.message }; }
      record.config_sha256 = digest(await readFile(join(cwd, snapshot === 'baseline' ? '.eslintrc.json' : 'eslint.config.mjs'), 'utf8'));
      if (snapshot === 'candidate' && task.last_patch?.config_sha256 === record.config_sha256) {
        record.patch_id = task.last_patch.patch_id;
      }
      await mkdir(join(this.dir(task_id), 'runs'), { recursive: true });
      await writeFile(join(this.dir(task_id), 'runs', run_id + '.json'), JSON.stringify(record, null, 2));
      if (record.patch_id && task.patch_attempts === 1) {
        const path = join(this.dir(task_id), 'first-recheck.json');
        try { await readFile(path); }
        catch (error) {
          if (error.code !== 'ENOENT') throw error;
          await replaceFile(path, JSON.stringify({ run_id, patch_id: record.patch_id }));
        }
      }
      if (snapshot === 'baseline' && record.summary.contract_passed) await writeFile(join(this.dir(task_id), 'baseline.json'), JSON.stringify({ run_id, contract_id: contract.id }));
      return { task_id, run_id, snapshot, contract_id: contract.id, config_sha256: record.config_sha256, ...record.summary };
    });
  }
  async getRunEvidence({ task_id, run_id, review_reason, review_claims = [] }) {
    await this.manifest(task_id);
    const record = JSON.parse(await readFile(join(this.dir(task_id), 'runs', id(run_id) + '.json'), 'utf8'));
    if (!review_reason) return record;
    if (record.snapshot !== 'candidate' || record.summary.status !== 'verified' || record.summary.contract_passed) throw new Error('Review requires verified failing candidate evidence');
    if (review_reason === 'evidence-conflict') {
      const allowed = ['rule-disabled', 'rule-missing', 'rule-severity-changed', 'file-ignored', 'none'];
      if (review_claims.length !== 2 || new Set(review_claims).size !== 2 || review_claims.some(c => !allowed.includes(c))) throw new Error('Provide two distinct supported diagnoses');
    } else if (review_reason !== 'first-recheck-failed') throw new Error('Review trigger is not eligible');
    await readFile(join(this.dir(task_id), 'baseline.json'), 'utf8');
    return this.exclusive(task_id, async () => {
      if (review_reason === 'first-recheck-failed') {
        const task = await this.manifest(task_id);
        if (task.patch_attempts !== 1 || !record.patch_id || record.patch_id !== task.last_patch?.patch_id ||
            record.config_sha256 !== task.last_patch.config_sha256) throw new Error('Review trigger is not eligible');
        const first = JSON.parse(await readFile(join(this.dir(task_id), 'first-recheck.json'), 'utf8'));
        if (first.run_id !== run_id || first.patch_id !== record.patch_id) throw new Error('Review trigger is not eligible');
      }
      const path = join(this.dir(task_id), 'review.json');
      try {
        const previous = JSON.parse(await readFile(path, 'utf8'));
        if (previous.run_id !== run_id || previous.reason !== review_reason ||
            JSON.stringify(previous.claims) !== JSON.stringify(review_claims)) {
          throw new Error('Review already reserved for different evidence');
        }
        return { ...record, review: { ...previous, reused: true } };
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
      const review = { run_id, reason: review_reason, claims: review_claims, status: 'pending' };
      // Reserve before networking: no silent paid retries, including after a process restart.
      await writeFile(path, JSON.stringify(review));
      try { Object.assign(review, await this.reviewer({ record, reason: review_reason, claims: review_claims }), { status: 'completed' }); }
      catch { review.status = 'failed'; review.error = 'Review unavailable; inspect provider access and configuration'; }
      await writeFile(path, JSON.stringify(review, null, 2));
      return { ...record, review };
    });
  }
  searchMigrationGuides(args) { return searchMigrationGuides(args); }
  async exportEvidenceBundle({ task_id, run_ids, patch_ids = [] }) {
    if (!Array.isArray(run_ids) || run_ids.length < 1 || run_ids.length > 5 ||
        !Array.isArray(patch_ids) || patch_ids.length > 2) throw new Error('Select one to five runs and up to two patches');
    return this.exclusive(task_id, async () => {
      const task = await this.manifest(task_id);
      const runs = await Promise.all(run_ids.map(run_id => this.getRunEvidence({ task_id, run_id })));
      const patches = await Promise.all(patch_ids.map(async patch_id =>
        JSON.parse(await readFile(join(this.dir(task_id), id(patch_id) + '.json'), 'utf8'))
      ));
      const bundle = { task, runs, patches, rerun: { repo_id: task.repo_id, scenario: task.scenario, contract_id: task.contract.id } };
      try {
        const review = JSON.parse(await readFile(join(this.dir(task_id), 'review.json'), 'utf8'));
        if (run_ids.includes(review.run_id)) bundle.review = review;
      }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (Buffer.byteLength(JSON.stringify(bundle)) > 1024 * 1024) throw new Error('Evidence exceeds 1 MiB; export fewer runs');
      return bundle;
    });
  }
  async rollbackPatch({task_id, patch_id}) {
    return this.exclusive(task_id, async () => {
      const task = await this.manifest(task_id);
      if (task.last_patch?.patch_id !== patch_id) throw Error('Patch superseded');
      const dir = this.dir(task_id);
      const original = JSON.parse(await readFile(join(dir, id(patch_id) + '.json'), 'utf8'));
      const current = await readFile(join(dir, 'candidate', 'eslint.config.mjs'), 'utf8');
      if (digest(current) !== task.last_patch.config_sha256 ||
          digest(original.before) !== task.last_patch.previous_config_sha256) throw Error('Rollback conflict');
      const patch = { patch_id: randomUUID(), rollback_of: patch_id, before: current, after: original.before };
      task.rollback = { patch_id: patch.patch_id, rollback_of: patch_id };
      delete task.last_patch;
      await replaceFile(join(dir, 'pending-patch.json'), JSON.stringify({patch, task}));
      await this.recoverPatch(task_id);
      return task.rollback;
    });
  }
  async applyCandidatePatch({ task_id, expected_config_sha256, config }) {
    return this.exclusive(task_id, async () => {
      const task = await this.manifest(task_id);
      await readFile(join(this.dir(task_id), 'baseline.json'), 'utf8');
      // Accept data only; never evaluate JavaScript supplied by the model.
      const allowedConfig = flat('normal');
      if (!isDeepStrictEqual(config, allowedConfig)) throw new Error('Patch exceeds demo allowlist; restore expected scripts scope and error severity while preserving ignores');
      const path = join(this.dir(task_id), 'candidate', 'eslint.config.mjs');
      const before = await readFile(path, 'utf8');
      const after = configText(allowedConfig);
      if (digest(before) !== expected_config_sha256) {
        if (before === after && task.last_patch?.previous_config_sha256 === expected_config_sha256) {
          return { patch_id: task.last_patch.patch_id, changed: false, config_sha256: digest(after), status: 'pending-recheck' };
        }
        throw new Error('Stale configuration digest');
      }
      if (before === after) return { changed: false, reason: 'Already matches candidate configuration', config_sha256: digest(before) };
      if (task.patch_attempts >= 2) throw new Error('Two patch attempts reached');
      const patch_id = randomUUID();
      const patch = { patch_id, before, after, note: 'Model-proposed JSON config, allowlisted by executor; requires rerun' };
      task.patch_attempts++;
      task.last_patch = { patch_id, config_sha256: digest(after), previous_config_sha256: expected_config_sha256 };
      await replaceFile(join(this.dir(task_id), 'pending-patch.json'), JSON.stringify({ patch, task }));
      await this.recoverPatch(task_id);
      return { patch_id, changed: true, config_sha256: digest(after), status: 'pending-recheck' };
    });
  }
}
