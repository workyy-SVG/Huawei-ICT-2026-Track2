import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Executor} from '../src/executor.mjs';
import {audit,confidence} from '../src/assessment.mjs';
import {runWorkflow} from '../src/workflow.mjs';
async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'review-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return new Executor(dir);
}
test('explicit off is distinct from a missing rule',async t=>{
  const {bundle,status}=await runWorkflow({scenario:'injected-rule-off'},{executor:await fixture(t)});
  assert.equal(bundle.runs[1].summary.difference,'rule-disabled');
  assert.equal(status,'repaired');
  assert.equal(confidence(bundle),'verified-repair');
});
test('ignored file with undefined print-config is classified without expanding scope',async t=>{
  const e=await fixture(t),task=await e.inspectRepo({scenario:'normal'});
  task.candidate_config[0].ignores.push('scripts/**');
  await writeFile(join(e.dir(task.task_id),'candidate','eslint.config.mjs'),'export default '+JSON.stringify(task.candidate_config));
  const r=await e.runChecks({task_id:task.task_id,snapshot:'candidate'});
  assert.equal(r.difference,'file-ignored');
  assert.equal(r.contract_passed,false);
});
test('raw evidence contradicting a summary cannot pass audit', async t=>{
  const {bundle}=await runWorkflow({scenario:'normal'},{executor:await fixture(t)});
  assert.equal(confidence(bundle),'unchanged');
  bundle.runs[1].summary.difference='rule-missing';
  assert.equal(audit(bundle).consistent,false);
  assert.equal(confidence(bundle),'untrusted');
  assert.equal(confidence({}),'untrusted');
});
