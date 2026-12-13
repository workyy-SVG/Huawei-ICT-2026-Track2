import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const root=await mkdtemp(join(tmpdir(),'sentinel-loop-'));
const client=new Client({name:'verify-loop',version:'1'});
async function call(name,args){
 const r=await client.callTool({name,arguments:args},undefined,{timeout:300000});
 assert.ok(!r.isError, name);
 return r.structuredContent;
}
try{
 await client.connect(new StdioClientTransport({command:process.execPath,args:['src/server.mjs','--stdio'],env:{SENTINEL_DATA_DIR:root}}));
 for(const [scenario,diagnosis,workflow] of [
 ['normal','none','unchanged'],['injected-rule-off','rule-disabled','repaired'],
 ['injected-scope-loss','rule-missing','repaired'],['injected-severity-drop','rule-severity-changed','repaired'],
 ['injected-file-ignored','file-ignored','needs-review']]){
 const {task_id,steps,patch_ids,workflow:actual,status}=await call('verify_migration',{scenario});
 console.log(scenario,actual,status,steps?.[1]?.diagnosis);
 assert.equal(actual,workflow);
 assert.equal(steps[1].diagnosis,diagnosis);
 assert.equal(steps.at(-1).passed,workflow!=='needs-review');
 const input={task_id,run_ids:steps.map(s=>s.run_id),patch_ids};
 assert.deepEqual((await call('audit_runs',input)).steps,steps);
 assert.equal(patch_ids.length,workflow==='repaired'?1:0);
 if(patch_ids.length){
 const result=await call('rollback_candidate',{task_id,patch_id:patch_ids[0]});
 assert.equal(result.rollback_of,patch_ids[0]);
 assert.equal((await call('audit_runs',input)).status,'rolled-back');
 }
 }
}finally{await client.close();await rm(root,{recursive:true,force:true});}
