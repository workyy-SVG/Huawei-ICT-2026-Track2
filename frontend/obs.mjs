import ObsClient from 'esdk-obs-nodejs'
import {createHash,randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'

const Bucket=process.env.SENTINEL_OBS_BUCKET
export const digest=body=>createHash('sha256').update(body).digest('hex')

export function obsClient(ak,sk,token,bucket=Bucket){
 if(!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket||''))throw Error('Configure SENTINEL_OBS_BUCKET')
 const sdk=new ObsClient({access_key_id:ak,secret_access_key:sk,security_token:token,
  server:'https://obs.cn-southwest-2.myhuaweicloud.com',ssl_verify:true,max_retry_count:0,timeout:12})
 return async (action,params,allowMissing=false)=>{
  const response=await sdk[action]({Bucket:bucket,...params})
  const status=response.CommonMsg.Status
  if(allowMissing&&status===404)return null
  if(status>=300)throw Error('OBS HTTP '+status)
  return response.InterfaceResult
 }
}

export async function collect(obs,save,known){
 let marker
 do {
  const page=await obs('listObjects',{Prefix:'outbox/',MaxKeys:100,Marker:marker})
  for(const object of page.Contents||[]){
   const id=/^outbox\/([\da-f-]{36})\.json$/i.exec(object.Key)?.[1]
   if(id&&!known(id))await importReceipt(obs,id,object.LastModified,save)
  }
  const next=page.NextMarker||page.Contents?.at(-1)?.Key
  if(String(page.IsTruncated)!=='true'||!next||next===marker)break
  marker=next
 }while(marker)
}

async function importReceipt(obs,id,time,save){
 const object=await obs('getObject',{Key:'outbox/'+id+'.json'},true)
 if(!object)return null
 const raw=object.Content
 const receipt=JSON.parse(raw)
 const source=await obs('getObject',{Key:'inbox/'+id+'.json'},true)
 if(!source||receipt.id!==id||JSON.parse(source.Content).id!==id||digest(source.Content)!==receipt.sha256)
  throw Error('OBS 回执校验失败')
 if(!receipt.result||typeof receipt.result.status!=='string')throw Error('OBS 回执格式异常')
 await save(id,source.Content,raw,time||object.LastModified||new Date().toISOString())
 return receipt
}

export async function review(obs,step,stage,save,identify){
 const id=randomUUID()
 const effectiveSeverity=typeof step.level==='string'?['off','warn','error'].indexOf(step.level):step.level
 if(![null,0,1,2].includes(effectiveSeverity)||typeof step.ignored!=='boolean'||!Number.isInteger(step.probeExit))throw Error('MCP 探针字段不完整')
 const payload=JSON.stringify({id,created:Date.now(),request:{mode:'collaborate',
  models:['glm-5.3','deepseek-v4.1-flash-1017','glm-5.4'],
  evidence:{effectiveSeverity,ignored:step.ignored,probeExit:step.probeExit,evidenceConflict:false,firstRecheckFailed:false}}})
 identify(id)
 await stage('正在写入 OBS inbox')
 await obs('putObject',{Key:'inbox/'+id+'.json',Body:payload,ContentType:'application/json'})
 await stage('OBS 已接收，等待云端复核回执')
 for(let i=0;i<36;i++){
  const receipt=await importReceipt(obs,id,null,save)
  if(receipt)return
  await delay(5000)
 }
 throw Error('等待回执超时，可在 OBS 历史同步后查看')
}
