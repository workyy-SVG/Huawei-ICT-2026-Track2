import {runWorkflow} from './workflow.mjs';
import {audit,confidence} from './assessment.mjs';
import {inspectManifest,lookupVersion} from './manifest.mjs';
import {scenarios} from './executor.mjs';
import {z} from 'zod';

export function summarizeBundle(bundle) {
  const check = audit(bundle);
  if (!check.consistent) return {status:'untrusted',issues:check.issues};
  const steps=bundle.runs.map(r=>({
    run_id:r.run_id,stage:r.snapshot,diagnosis:r.summary.difference,
    passed:r.summary.contract_passed,ignored:r.summary.script_ignored,
    level:r.summary.effective_rule?.[0] ?? null,probeExit:r.results.probe.exit_code
  }));
  return {task_id:bundle.task.task_id,status:confidence(bundle),steps,
    patch_ids:bundle.patches.map(p=>p.patch_id)};
}

export function addOperations(server,executor) {
  const uuid=z.string().uuid();
  let running=false;
  function register(name,description,inputSchema,run) {
    server.registerTool(name,{description,inputSchema},async input=>{
      try {
        const data=await run(input);
        return {structuredContent:data,content:[{type:'text',text:JSON.stringify(data)}]};
      } catch {
        return {isError:true,content:[{type:'text',text:'Operation failed. Check inputs, evidence and service availability.'}]};
      }
    });
  }
  register('verify_migration','隔离样例内执行基线、检测、受限修复、复验及审计。不会修改真实仓库。',{scenario:z.enum(scenarios)}, async input=>{
    if(running) throw Error('busy');
    running=true;
    try {
      const report=await runWorkflow(input,{executor});
      if(!report.bundle) return {task_id:report.task_id,status:'stopped',stage:report.stage};
      return {...summarizeBundle(report.bundle),workflow:report.status};
    } finally { running=false; }
  });
  register('audit_runs','从同一任务的原始输出重算证据摘要。',{
    task_id:uuid,run_ids:z.array(uuid).min(2).max(3),patch_ids:z.array(uuid).max(1).optional()
  }, async input=>summarizeBundle(await executor.exportEvidenceBundle(input)));
  register('rollback_candidate','按补丁编号回滚当前隔离样例的最后一次修改。',{task_id:uuid,patch_id:uuid},
    input=>executor.rollbackPatch(input));
  register('inspect_manifest','只读公开仓库固定提交的 package.json，不下载运行项目。',{
    platform:z.enum(['github','gitlab','gitee']),owner:z.string(),repo:z.string(),revision:z.string().regex(/^[0-9a-f]{40}$/)
  },input=>inspectManifest(input));
  register('lookup_package_version','只读查询公开 npm 或 PyPI 包版本。',{
    registry:z.enum(['npm','pypi']),name:z.string()
  },input=>lookupVersion(input));
}
