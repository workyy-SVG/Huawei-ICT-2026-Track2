import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'

export const ids=['normal','injected-rule-off','injected-scope-loss','injected-severity-drop','injected-file-ignored']
export const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

export async function verify(scenario,send){
 const data=await send('verify_migration',{scenario})
 const {task_id,steps,patch_ids}=data
 if(!uuid.test(task_id)||!Array.isArray(steps)||steps.length<2||!steps.every(s=>uuid.test(s.run_id))||!Array.isArray(patch_ids)||!patch_ids.every(id=>uuid.test(id)))throw Error('MCP 返回异常，请核对执行记录')
 const record={scenario,time:new Date().toISOString(),task_id,steps,patch_ids,workflow:data.workflow,status:data.status,audited:false}
 try{
 const audit=await send('audit_runs',{task_id,run_ids:steps.map(s=>s.run_id),patch_ids})
 record.audited=task_id===audit.task_id&&isDeepStrictEqual(audit.steps,steps)&&isDeepStrictEqual(audit.patch_ids,patch_ids)&&audit.status===data.status&&['verified-repair','unchanged','unresolved'].includes(audit.status)
 }catch{record.auditError='审计请求失败'}
 return record
}
export function session(endpoint,key){
 let url
 try{url=new URL(endpoint)}catch{throw Error('请配置 SENTINEL_RUNTIME_URL')}
 if(url.protocol!=='https:'||!url.hostname.endsWith('.huaweicloud-agentarts.com')||url.username||url.password)
   throw Error('请配置有效的 AgentArts HTTPS 运行时地址')
 const sid=randomUUID()
 let id=0
 return async (method,params)=>{
 let r
 try{r=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(150000),headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',Accept:'application/json, text/event-stream','X-Hw-Agentarts-Session-Id':sid},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})})}catch{throw Error('连接失败或超时，请核实云端状态后再操作')}
 if(!r.ok)throw Error('AgentArts HTTP '+r.status)
 const v=await r.json()
 if(v.id!==id||v.error||!v.result||v.result.isError)throw Error('MCP 未返回有效结果')
 return v.result
 }
}
