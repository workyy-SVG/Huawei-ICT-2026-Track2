import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {runWorkflow} from '../src/workflow.mjs';
import {arbitrate} from '../src/assessment.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const models=['glm-5.3','deepseek-v4.1-flash-1017'];
const evidence={effectiveSeverity:1,ignored:false,probeExit:0,evidenceConflict:false,firstRecheckFailed:false};
const mock=`globalThis.fetch=async (url,opts)=>{
  const {model}=JSON.parse(opts.body);
  if(opts.redirect!=='error'||opts.headers.Authorization!=='Bearer fixture')throw Error();
  const verdict=process.env.DISPUTE==='1'&&model==='glm-5.3'?'none':'rule-severity-changed';
  return {ok:true,json:async()=>({model,choices:[{finish_reason:'stop',message:{content:JSON.stringify({verdict,suggestion:'private text'})}}]})};
};await import('./review-runtime/worker.mjs')`;
function run(dispute,extra={}) {
  return spawnSync(process.execPath,['--input-type=module','-e',mock],{encoding:'utf8',
    env:{...process.env,DISPUTE:dispute},input:JSON.stringify([{mode:'collaborate',models,evidence,...extra},'fixture'])});
}
test('reject repeated models and additional evidence',()=>{
  for(const extra of [{models:[models[0],models[0]]},{evidence:{...evidence,source:'x'}}]){
    const r=run('0',extra);
    assert.equal(r.status,1);
    assert.equal(r.stdout+r.stderr,'');
  }
});
test('isolated review worker with simulated model replies',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'review-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const {Executor}=await import('../src/executor.mjs');
  const {bundle}=await runWorkflow({scenario:'injected-severity-drop'},{executor:new Executor(dir)});
  for(const [flag,expected] of [['0','corroborated'],['1','evidence-resolves-dispute']]){
    const r=run(flag);
    assert.equal(r.status,0);
    assert.doesNotMatch(r.stdout+r.stderr,/private text|fixture/);
    assert.equal(arbitrate(bundle,JSON.parse(r.stdout)).decision,expected);
  }
});
