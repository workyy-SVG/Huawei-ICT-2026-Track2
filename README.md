# 升级前哨 · 华为 ICT 大赛 2026 赛道 2

升级 ESLint 后，原来的 CI 可能继续通过，但某些文件已经漏检，或同一条规则从错误降成了警告。升级前哨在隔离样例上运行升级前后的行为检查，定位差异，应用受限的最小配置补丁，并用同一组探针复验。

**已上线版本为 AgentArts V5。** 部署时运行时状态为「正常」，`Latest` 指向 `v5`，镜像标签为 `6ed86c66db48`。华为云构建 `20261212.5` 通过了全部 7 项测试。下方复跑使用同一个固定版本，公开仓库即可下载，运行样例无需登录华为云或提供模型密钥。 [V5 部署标签与构建记录](https://github.com/workyy-SVG/Huawei-ICT-2026-Track2/releases/tag/agentarts-v5) · [V5 源码](https://github.com/workyy-SVG/Huawei-ICT-2026-Track2/tree/agentarts-v5)

## 1. 换一台电脑复跑 V5

准备 Git 和 Node.js 22（云端使用 `22.22.2`）。以下命令可在 PowerShell、macOS 或 Linux 的终端执行。

```sh
git clone --branch agentarts-v5 --single-branch https://github.com/workyy-SVG/Huawei-ICT-2026-Track2.git sentinel-v5
cd sentinel-v5
git rev-parse --short=12 HEAD
npm ci --ignore-scripts --no-audit --no-fund
npm test
```

提交应显示 `6ed86c66db48`，测试摘要应显示 `7` 项通过、`0` 项失败。取出标签时 Git 可能提示 `detached HEAD`，这表示已检出用于复跑的固定版本。依赖安装可能提示 ESLint 8 已停止维护，本实验固定该版本作为迁移前基线。若 Windows PowerShell 阻止 `npm.ps1`，把上述两处 `npm` 改为 `npm.cmd` 即可。

### 跑出三组对照和原始证据

将以下代码保存为刚才 `sentinel-v5` 目录下的 `reproduce-v5.mjs`，运行 `node reproduce-v5.mjs`。程序会为每组创建独立任务，在系统临时目录输出证据，终端会打印表格和证据目录的完整路径。

```js
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Executor } from './src/executor.mjs';

const evidenceDir = await mkdtemp(join(tmpdir(), 'sentinel-v5-'));
const executor = new Executor(join(evidenceDir, 'tasks'));
const results = [];
const cases = [
  ['injected-scope-loss', 'rule-missing'],
  ['injected-severity-drop', 'rule-severity-changed'],
  ['normal', 'none']
];

for (const [scenario, expectedDifference] of cases) {
  const task = await executor.inspectRepo({ repo_id: 'eslint-demo', scenario });
  const { task_id } = task;
  const baseline = await executor.runChecks({ task_id, snapshot: 'baseline' });
  const candidate = await executor.runChecks({ task_id, snapshot: 'candidate' });
  assert.equal(baseline.contract_passed, true);
  assert.equal(candidate.status, 'verified');
  assert.equal(candidate.ci_passed, true);
  assert.equal(candidate.difference, expectedDifference);
  assert.equal(candidate.contract_passed, scenario === 'normal');
  const runs = [baseline, candidate];
  const patch_ids = [];

  if (scenario !== 'normal') {
    const config = structuredClone(task.candidate_config);
    if (scenario === 'injected-scope-loss') config[1].files.push('scripts/**/*.js');
    else config[1].rules['no-debugger'] = 'error';
    const patch = await executor.applyCandidatePatch({
      task_id, config, expected_config_sha256: candidate.config_sha256
    });
    assert.equal(patch.status, 'pending-recheck');
    patch_ids.push(patch.patch_id);
    const recheck = await executor.runChecks({ task_id, snapshot: 'candidate' });
    assert.equal(recheck.contract_passed, true);
    runs.push(recheck);
  }

  const bundle = await executor.exportEvidenceBundle({
    task_id, run_ids: runs.map(run => run.run_id), patch_ids
  });
  assert.equal(bundle.task.patch_attempts, patch_ids.length);
  await writeFile(join(evidenceDir, `${scenario}.json`), JSON.stringify(bundle, null, 2));
  for (const [index, run] of bundle.runs.entries()) {
    results.push({
      scenario, phase: ['baseline', 'candidate', 'recheck'][index],
      ci: run.results.ci.exit_code, probe: run.results.probe.exit_code,
      difference: run.summary.difference, passed: run.summary.contract_passed
    });
  }
}

console.table(results);
console.log(`Evidence: ${evidenceDir}`);
```

## 2. 应该看到什么

三个任务各自的旧版基线都应通过。旧版探针退出码为 `1`，表示 ESLint 成功拦截了违规脚本。候选版的原 CI 在三组里都返回 `0`，差异由探针和生效配置揭示。

| 测试场景 | 候选探针 | 候选诊断与契约 | 修复及复验 |
| --- | --- | --- | --- |
| `injected-scope-loss` 范围丢失 | 退出码 `0`，脚本没有命中目标规则 | `rule-missing`，`passed=false` | 恢复 `scripts/**/*.js` 的检查范围。复验探针为 `1`，契约通过。 |
| `injected-severity-drop` 严重级别降级 | 退出码 `0`，仍有级别 `1` 的警告 | `rule-severity-changed`，`passed=false` | 将 `no-debugger` 恢复为 `error`。复验探针为 `1`，契约通过。 |
| `normal` 独立正常对照 | 退出码 `1`，命中级别 `2` 的错误 | `none`，`passed=true` | 直接结束，导出记录中的 `patch_attempts` 为 `0`。 |

证据目录有三个同名场景的 JSON 文件。每份包含任务 ID、运行 ID、配置 SHA-256、ESLint 原始输出和退出码。`runs[].results.probe` 是违规探针证据，`runs[].results.config` 是生效配置，`patches` 记录补丁前后内容。任务 ID、运行 ID、时间与本机路径每次生成。

## 3. 测试数据从哪里来

`eslint-demo` 由执行器当场生成，文件内容如下。基线锁定 ESLint `8.57.1`，候选锁定 `9.39.1`。两类故障是对内置候选配置的人工注入，结果适用于这组预审样例。 [样例生成与诊断代码](https://github.com/workyy-SVG/Huawei-ICT-2026-Track2/blob/agentarts-v5/src/executor.mjs)

| 文件 | 内容 | 冻结契约 |
| --- | --- | --- |
| `src/ok.js` | `const value = 1;` | 原 CI 检查通过 |
| `scripts/probe.js` | `debugger;` | `no-debugger` 以错误级别 `2` 拦截 |
| `dist/probe.js` | `debugger;` | 生成目录 `dist/**` 继续被忽略 |

## V5 的三项回归验证

| 改动 | 验证方式 |
| --- | --- |
| 复核绑定首次修复后运行 | 用测试替身复核，检查修复前记录与后续运行均无法冒充首次复验，导出的复核意见对应原运行 ID。 [提交 `b7e9476`](https://github.com/workyy-SVG/Huawei-ICT-2026-Track2/commit/b7e9476) |
| 补丁校验允许 JSON 对象字段换序 | 交换字段顺序后应用等价配置，确认额外规则仍被拒绝。 [提交 `bf847a5`](https://github.com/workyy-SVG/Huawei-ICT-2026-Track2/commit/bf847a5) |
| 补丁写入中断后可恢复 | 模拟写到一半中断并重启，确认重试复用补丁 ID，补丁计数为 `1`，复验通过。 [提交 `6ed86c6`](https://github.com/workyy-SVG/Huawei-ICT-2026-Track2/commit/6ed86c6) |
