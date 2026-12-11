import { mkdirSync, writeFileSync, readFileSync, copyFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

const root = resolve('.sentinel-work');
const out = resolve('reports');
mkdirSync(out, { recursive: true });
const records = [];
function command(cwd, bin, args, label) {
  const r = spawnSync(bin, args, { cwd, encoding: 'utf8', timeout: 180000 });
  writeFileSync(join(out, label + '.log'), JSON.stringify({ command: [bin, ...args], status: r.status, error: r.error?.message, stdout: r.stdout, stderr: r.stderr }, null, 2));
  if (r.error || r.signal || r.status === null) throw new Error(label + ': execution incomplete');
  return r;
}
function file(dir, name, text) {
  mkdirSync(resolve(dir, name, '..'), { recursive: true });
  writeFileSync(join(dir, name), text);
}
const goodConfig = JSON.stringify([{ ignores: ['dist/**'] }, { files: ['src/**/*.js', 'scripts/**/*.js'], rules: { 'no-debugger': 'error' } }], null, 2);
const badConfig = JSON.stringify([{ ignores: ['dist/**'] }, { files: ['src/**/*.js'], rules: { 'no-debugger': 'error' } }], null, 2);
const contract = { id: 'contract-v1', rule: 'no-debugger', severity: 2, cases: ['src/ok.js', 'scripts/probe.js', 'dist/probe.js'], expected: { sourceClean: true, scriptRejected: true, distIgnored: true }, note: '人工注入 files 范围缺失，不代表官方迁移工具缺陷' };
writeFileSync(join(out, 'contract.json'), JSON.stringify(contract, null, 2));
for (const [name, version] of [['baseline', '8.57.1'], ['candidate', '9.39.1']]) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  file(dir, 'package.json', JSON.stringify({ private: true, devDependencies: { eslint: version } }, null, 2));
  file(dir, 'src/ok.js', 'const value = 1;\n');
  file(dir, 'scripts/probe.js', 'debugger;\n');
  file(dir, 'dist/probe.js', 'debugger;\n');
  if (name === 'baseline') {
    file(dir, '.eslintrc.json', JSON.stringify({ root: true, parserOptions: { ecmaVersion: 2022 }, ignorePatterns: ['dist/**'], rules: { 'no-debugger': 'error' } }, null, 2));
  } else file(dir, 'eslint.config.mjs', 'export default ' + badConfig + ';\n');
  const install = command(dir, 'npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund'], name + '-install');
  assert.equal(install.status, 0, 'dependency installation failed');
  copyFileSync(join(dir, 'package-lock.json'), join(out, name + '-package-lock.json'));
}
function evaluate(snapshot, stage) {
  const dir = join(root, snapshot);
  const cli = join(dir, 'node_modules/eslint/bin/eslint.js');
  const run = (args, label) => command(dir, process.execPath, [cli, ...args], stage + '-' + label);
  const ci = run(['src/ok.js', '--format', 'json'], 'ci');
  assert.equal(ci.status, 0, stage + ' original CI failed');
  const probe = run(['scripts/probe.js', '--format', 'json'], 'probe');
  assert.ok([0, 1].includes(probe.status), 'probe tooling failure');
  const results = JSON.parse(probe.stdout);
  assert.equal(results.length, 1);
  const hit = results[0].messages.some(m => m.ruleId === contract.rule && m.severity === contract.severity);
  const config = run(['--print-config', 'scripts/probe.js'], 'effective-config');
  assert.equal(config.status, 0);
  const effective = JSON.parse(config.stdout);
  const clean = run(['src/ok.js', '--format', 'json'], 'clean');
  assert.equal(clean.status, 0);
  assert.equal(JSON.parse(clean.stdout)[0].messages.length, 0);
  const ignored = run(['dist/probe.js', '--format', 'json'], 'ignored');
  assert.equal(ignored.status, 0);
  const ignoredResult = JSON.parse(ignored.stdout);
  assert.ok(ignoredResult[0].messages.some(m => m.ruleId === null && /ignored/i.test(m.message)), 'dist not ignored');
  const record = { run_id: stage, contract_id: contract.id, ci_passed: true, probe_exit: probe.status, script_rejected: hit, effective_rule: effective.rules?.['no-debugger'] ?? null, dist_ignored: true, source_clean: true };
  records.push(record);
  return record;
}
try {
  const baseline = evaluate('baseline', 'baseline');
  assert.equal(baseline.script_rejected, true);
  const fault = evaluate('candidate', 'injected-fault');
  assert.equal(fault.script_rejected, false);
  assert.equal(fault.effective_rule, null);
  const candidate = join(root, 'candidate');
  writeFileSync(join(out, 'candidate-before.mjs'), readFileSync(join(candidate, 'eslint.config.mjs')));
  file(candidate, 'eslint.config.mjs', 'export default ' + goodConfig + ';\n');
  copyFileSync(join(candidate, 'eslint.config.mjs'), join(out, 'candidate-after.mjs'));
  assert.equal(evaluate('candidate', 'repaired').script_rejected, true);
  // 正常对照再次复跑，确认无需写入或再次修复。
  const before = readFileSync(join(candidate, 'eslint.config.mjs'), 'utf8');
  assert.equal(evaluate('candidate', 'normal-control').script_rejected, true);
  assert.equal(readFileSync(join(candidate, 'eslint.config.mjs'), 'utf8'), before);
  writeFileSync(join(out, 'summary.md'), '# 升级前哨实验报告\n\n人工构造配置范围缺失；修复为确定性预设配置，不是 Agent 自动修复，尚未接入 AgentArts。\n\n' + records.map(r => '- ' + r.run_id + ': CI通过，脚本拦截=' + r.script_rejected + '，生成目录忽略=' + r.dist_ignored).join('\n') + '\n\n证据仅支持本样例，不推断真实迁移效果。锁文件及完整诊断见同目录。\n');
} finally {
  writeFileSync(join(out, 'runs.json'), JSON.stringify({ node: process.version, commit: process.env.GITHUB_SHA, records }, null, 2));
}
