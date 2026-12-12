import { runWorkflow } from '../src/workflow.mjs';
import { scenarios } from '../src/executor.mjs';
import { writeFile } from 'node:fs/promises';
import { mkdir } from 'node:fs/promises';
const [scenario, ...models] = process.argv.slice(2);
if (!scenarios.includes(scenario) || models.length > 3) throw Error('Expected a demo scenario and up to three models');
const selection = models.length > 1 ? { mode: 'collaborate', models } :
  models[0] === 'auto' ? { mode: 'auto' } : models.length ? { mode: 'single', model: models[0] } : undefined;
const { bundle, ...summary } = await runWorkflow({ scenario, selection });
await mkdir('reports', { recursive: true });
const file = 'reports/' + summary.task_id + '.json';
await writeFile(file, JSON.stringify({ ...summary, bundle }, null, 2), { flag: 'wx', mode: 0o600 });
console.log(JSON.stringify({ ...summary, file }, null, 2));
if (!['unchanged', 'repaired'].includes(summary.status)) process.exitCode = 1;
