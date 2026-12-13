import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Executor} from '../src/executor.mjs';
import {runWorkflow} from '../src/workflow.mjs';
import {bindEvidence} from '../src/binding.mjs';
import {arbitrate} from '../src/assessment.mjs';
import {inspectManifest} from '../src/manifest.mjs';
import {rankGuides,readScreenshot} from '../src/auxiliary.mjs';

test('real disabled rule repair, duplicate votes, replay and rollback',async t=>{
  const root=await mkdtemp(join(tmpdir(),'sentinel-check-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const executor=new Executor(root);
  const {bundle,status}=await runWorkflow({scenario:'injected-rule-off'},{executor});
  assert.equal(status,'repaired');
  const vote={model:'glm-5.3',status:'ok',verdict:'rule-disabled'};
  const comparison={observed:vote.verdict,binding:bindEvidence(bundle.runs[1]),judgments:[vote,vote]};
  assert.equal(arbitrate(bundle,comparison).decision,'stop');
  comparison.judgments=[vote,{...vote,model:'glm-5.4'}];
  assert.equal(arbitrate(bundle,comparison).decision,'corroborated');
  comparison.binding=bindEvidence(bundle.runs[0]);
  assert.equal(arbitrate(bundle,comparison).decision,'stop');
  const task_id=bundle.task.task_id;
  await executor.rollbackPatch({task_id,patch_id:bundle.patches[0].patch_id});
  assert.equal(await readFile(join(root,task_id,'candidate','eslint.config.mjs'),'utf8'),bundle.patches[0].before);
});

test('manifest rejects path traversal and never executes package scripts',async()=>{
  const input={platform:'github',owner:'team',repo:'app',revision:'a'.repeat(40)};
  await assert.rejects(inspectManifest({...input,repo:'../bad'},assert.fail));
  const result=await inspectManifest(input,async (_,options)=>{
    assert.equal(options.redirect,'error');
    return Response.json({scripts:{install:'ignored'},dependencies:{lint:'npm:eslint@8.57.1'}});
  });
  assert.deepEqual(result.eslintRanges,['8.57.1']);
});

test('opt-in model, guide ranking and screenshot adapters use isolated credentials',async()=>{
  process.env.SENTINEL_MODEL_KIMI='fixture-kimi';
  const {routeDiagnosis}=await import('../src/model-router.mjs?fixture');
  const evidence={effectiveSeverity:1,ignored:false,probeExit:0,evidenceConflict:false,firstRecheckFailed:false};
  const result=await routeDiagnosis({mode:'single',model:'kimi',evidence},{
    url:'https://proxy.invalid',token:'fixture',fetchImpl:async (_,options)=>{
      assert.equal(JSON.parse(options.body).model,'fixture-kimi');
      return Response.json({model:'fixture-kimi',choices:[{message:{content:'ok'}}]});
    }
  });
  assert.equal(result.results[0].status,'ok');
  for(const kind of ['VISION','RERANK']){
    process.env['SENTINEL_'+kind+'_URL']='https://fixture.invalid';
    process.env['SENTINEL_'+kind+'_TOKEN']=kind;
  }
  process.env.SENTINEL_VISION_MODEL='fixture';
  const ranked=await rankGuides('files',async (_,opts)=>{
    assert.equal(opts.headers.Authorization,'Bearer RERANK');
    return Response.json({results:[{index:1,relevance_score:0.9}]});
  });
  assert.equal(ranked.length,1);
  const resultOCR=await readScreenshot(Buffer.from('89504e470d0a1a0a','hex'),async (_,opts)=>{
    assert.equal(opts.headers.Authorization,'Bearer VISION');
    return Response.json({choices:[{message:{content:'no-debugger'}}]});
  });
  assert.equal(resultOCR.untrustedText,'no-debugger');
});
