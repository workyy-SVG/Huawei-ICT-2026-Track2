import {runtimeUrl} from './runtime-config.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
const key=readFileSync(0,'utf8').trim().replace(/^Bearer\s+/i,'');
const session=randomUUID();
let seq=0, stage='credentials';
async function request(method,params) {
  const id=++seq;
  const r=await fetch(runtimeUrl,{method:'POST',redirect:'error',signal:AbortSignal.timeout(150000),
    headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',Accept:'application/json, text/event-stream','X-Hw-Agentarts-Session-Id':session},
    body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
  console.log(stage,'HTTP',r.status);
  if(r.status===401){
    const text=await r.text();
    console.log(!text?'empty rejection':/api.?key/i.test(text)?'API key rejected':'nonempty rejection');
  }
  assert.equal(r.status,200);
  const response=await r.json();
  assert.equal(response.id,id);
  assert.ok(!response.error && response.result && !response.result.isError);
  return response.result;
}
async function tool(name,args){
  const r=await request('tools/call',{name,arguments:args});
  return r.structuredContent??JSON.parse(r.content[0].text);
}
try{
  assert.ok(key.length>=32&&!/\s/.test(key)&&!/^\*+$/.test(key));
  stage='tools/list';
  const names=new Set((await request('tools/list',{})).tools.map(t=>t.name));
  for(const n of ['verify_migration','audit_runs','rollback_candidate','inspect_manifest','lookup_package_version','run_checks','diagnose_models','apply_candidate_patch','export_evidence_bundle','get_run_evidence','inspect_repo','search_migration_guides'])assert.ok(names.has(n));
  for(const [scenario,diagnosis,workflow] of [
    ['normal','none','unchanged'],['injected-rule-off','rule-disabled','repaired'],
    ['injected-scope-loss','rule-missing','repaired'],['injected-severity-drop','rule-severity-changed','repaired'],
    ['injected-file-ignored','file-ignored','needs-review']]){
    stage=scenario;
    const result=await tool('verify_migration',{scenario});
    const {task_id,steps,patch_ids}=result;
    assert.equal(result.workflow,workflow);
    assert.equal(steps[1].diagnosis,diagnosis);
    assert.equal(steps.at(-1).passed,workflow!=='needs-review');
    assert.equal(patch_ids.length,workflow==='repaired'?1:0);
    const input={task_id,run_ids:steps.map(s=>s.run_id),patch_ids};
    stage=scenario+' audit';
    const audit=await tool('audit_runs',input);
    assert.deepEqual(audit.steps,steps);
    assert.equal(audit.status,workflow==='repaired'?'verified-repair':workflow==='unchanged'?'unchanged':'unresolved');
    if(patch_ids.length){
      stage=scenario+' rollback';
      const result=await tool('rollback_candidate',{task_id,patch_id:patch_ids[0]});
      assert.equal(result.rollback_of,patch_ids[0]);
      assert.equal((await tool('audit_runs',input)).status,'rolled-back');
    }
    console.log('PASS',scenario,diagnosis,workflow);
  }
  console.log('PASS v8');
}catch(e){console.log('STOP',stage,e.name);process.exitCode=1;}
