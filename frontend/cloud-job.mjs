import {ids,uuid,session,verify} from './mcp-detection.mjs'
import {obsClient,review} from './obs.mjs'

function setting(context,name){
 return process.env[name] || context?.getUserData?.(name)
}

export async function handler(event,context){
 const {operation='run',jobId,scenario}=event??{}
 if(!uuid.test(jobId)||!['read','run'].includes(operation)||operation==='run'&&!ids.includes(scenario))
  return {error:'任务参数无效'}
 const obs=obsClient(setting(context,'SENTINEL_OBS_AK'),setting(context,'SENTINEL_OBS_SK'),setting(context,'SENTINEL_OBS_TOKEN'),setting(context,'SENTINEL_OBS_BUCKET'))
 const Key='workbench/jobs/'+jobId+'.json'
 const existing=await obs('getObject',{Key},true)
 if(operation==='read')return existing?JSON.parse(existing.Content):{jobId,status:'queued'}
 if(existing)return JSON.parse(existing.Content)
 const job={jobId,scenario,status:'running',stage:'正在执行 MCP 检测与审计'}
 function persist(){
  return obs('putObject',{Key,Body:JSON.stringify(job),ContentType:'application/json'})
 }
 await persist()
 try{
  const endpoint=setting(context,'SENTINEL_RUNTIME_URL'), key=setting(context,'SENTINEL_RUNTIME_KEY')
  if(!key)throw Error('云端 MCP 凭据未配置')
  const rpc=session(endpoint,key)
  job.run=await verify(scenario,async(name,args)=>{
   const result=await rpc('tools/call',{name,arguments:args})
   return result.structuredContent??JSON.parse(result.content[0].text)
  })
  if(!job.run.audited)throw Error('MCP 审计未通过')
  await review(obs,job.run.steps[1],async stage=>{
   job.stage=stage
   await persist()
  },async(id,input,raw,time)=>{
   job.receipt={...JSON.parse(raw),id,time,verified:true,evidence:JSON.parse(input).request.evidence}
  },id=>{job.run.reviewId=id})
  const votes=job.receipt?.result?.judgments
  const allVotes=Array.isArray(votes)&&votes.length===3&&votes.every(vote=>vote.status==='ok'&&vote.httpStatus===200)
  job.status=allVotes&&job.receipt.result.decision?'completed':'partial'
  job.stage=job.status==='completed'?'已收到三模型回执和仲裁':'复核结果不完整，请查看回执'
 }catch(error){
  job.status='failed'
  job.stage=/^(OBS HTTP \d{3}|等待回执超时|MCP 审计未通过|云端 MCP 凭据未配置)$/.test(error.message)?error.message:'云端检测或复核失败'
 }
 await persist()
 return job
}
