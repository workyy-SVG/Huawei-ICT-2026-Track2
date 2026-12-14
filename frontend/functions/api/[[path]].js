import importExamples from '../../import-examples.json'
import {inspectPublicRepository} from '../../public-repository.mjs'

const project='01a2369889597d2a842328c728f4141f'
const hostname='functiongraph.cn-southwest-2.myhuaweicloud.com'
const algorithm='SDK-HMAC-SHA256'
const utf8=new TextEncoder()
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const scenarios=new Set(['normal','injected-rule-off','injected-scope-loss','injected-severity-drop','injected-file-ignored'])
const hex=bytes=>Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('')
const digest=async data=>hex(await crypto.subtle.digest('SHA-256',utf8.encode(data)))
async function hmac(secret,message){
 const key=await crypto.subtle.importKey('raw',utf8.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign'])
 return hex(await crypto.subtle.sign('HMAC',key,utf8.encode(message)))
}
function equal(a,b){
 if(a.length!==b.length)return false
 let mismatch=0
 for(let i=0;i<a.length;i++)mismatch|=a.charCodeAt(i)^b.charCodeAt(i)
 return mismatch===0
}
function json(body,status=200,headers={}){
 return Response.json(body,{status,headers:{'Cache-Control':'no-store',...headers}})
}
function cookie(name,value,age){
 return name+'='+value+'; Max-Age='+age+'; Path=/; Secure; HttpOnly; SameSite=Strict'
}
async function validCookie(request,name,secret){
 const raw=request.headers.get('Cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1)||''
 const [value,signature]=raw.split('.')
 return signature&&equal(signature,await hmac(secret,name+':'+value))?value:null
}
async function signedCookie(name,value,secret,age){
 return cookie(name,value+'.'+await hmac(secret,name+':'+value),age)
}
export async function invoke(env,payload,asyncCall){
 const credentials=JSON.parse(env.SENTINEL_INVOKER)
 const urn=encodeURIComponent(credentials.urn)
 const path='/v2/'+project+'/fgs/functions/'+urn+'/invocations'+(asyncCall?'-async':'')
 const date=new Date().toISOString().replace(/[-:]|\.\d{3}/g,'')
 const body=JSON.stringify(payload)
 const signed='content-type;host;x-sdk-date'
 const canonical=['POST',path+'/','', 'content-type:application/json\nhost:'+hostname+'\nx-sdk-date:'+date+'\n',signed,await digest(body)].join('\n')
 const signature=await hmac(credentials.sk,[algorithm,date,await digest(canonical)].join('\n'))
 const response=await fetch('https://'+hostname+path,{method:'POST',headers:{
  'Content-Type':'application/json','X-Sdk-Date':date,
  Authorization:algorithm+' Access='+credentials.ak+', SignedHeaders='+signed+', Signature='+signature
 },body})
 if(!response.ok)throw Error('FunctionGraph HTTP '+response.status)
 if(asyncCall){
  if(response.status!==202)throw Error('FunctionGraph returned unexpected status')
  return null
 }
 const result=await response.json()
 if(!result||result.errorMessage||result.jobId!==payload.jobId)throw Error('云端状态返回异常')
 return result
}
const sessionName='__Host-sentinel-session',jobName='__Host-sentinel-job'
function isPublicExample(input){
 if(input?.pullRequest!==undefined)return input.provider==='GitHub'&&input.pullRequest===importExamples.pr.url
 const sources=[['GitHub','github.com',importExamples.commits],['Gitee','gitee.com',importExamples.gitee],['GitLab','gitlab.com',importExamples.gitlab]]
 return sources.some(([provider,host,example])=>input?.provider===provider
  &&input.repository==='https://'+host+'/'+example.repo
  &&input.before===example.before&&input.after===example.after)
}
export async function onRequest({request,env,params}){
 const [action,...rest]=params.path||[]
 if(rest.length||!['data','access','run','github-inspect'].includes(action))return json({error:'接口不存在'},404)
 const secret=env.SENTINEL_WEB_ACCESS
 if(!secret||!env.SENTINEL_INVOKER)return json({error:'实时检测尚未配置'},503)
 const post=action!=='data'
 if(request.method!==(post?'POST':'GET'))return json({error:'请求方式不支持'},405)
 if(post&&(request.headers.get('Origin')!==new URL(request.url).origin||request.headers.get('X-Sentinel')!=='local'))
  return json({error:'请从固定工作台提交'},403)
 const auth=Number(await validCookie(request,sessionName,secret))>Date.now()
 const jobId=auth?await validCookie(request,jobName,secret):null
 try{
  if(action==='access'){
   const code=(await request.json())?.code
   if(typeof code!=='string'||code.length>256||!equal(await digest(code),await digest(secret)))return json({error:'访问码不正确'},401)
   const maxAge=7*86400
   return json({authorized:true},200,{'Set-Cookie':await signedCookie(sessionName,String(Date.now()+maxAge*1000),secret,maxAge)})
  }
  if(action==='github-inspect'){
   if(Number(request.headers.get('Content-Length'))>4096)return json({error:'导入请求过大'},413)
   try{
    const raw=await request.text()
    if(new TextEncoder().encode(raw).byteLength>4096)return json({error:'导入请求过大'},413)
    const input=JSON.parse(raw)
    if(!auth&&!isPublicExample(input))return json({error:'请先验证检测访问码'},401)
    return json(await inspectPublicRepository(input))
   }catch(error){
    return json({error:/^(请|公开仓库平台返回|提交根目录|GitHub PR|仓库文件|无法完整读取|无法读取|GitLab 仓库)/.test(error.message)
     ?error.message:'无法读取公开仓库，请核对链接、提交编号或稍后重试'},422)
   }
  }
  if(action==='run'){
   if(!auth)return json({error:'请先验证检测访问码'},401)
   const scenario=(await request.json())?.scenario
   if(!scenarios.has(scenario))return json({error:'请选择检测场景'},400)
   if(jobId){
    const prior=await invoke(env,{operation:'read',jobId},false)
    if(!['completed','partial','failed'].includes(prior.status))return json({error:'已有任务在执行，请等本次结果返回'},409)
   }
   const id=crypto.randomUUID()
   await invoke(env,{operation:'run',jobId:id,scenario},true)
   return json({accepted:true,task_id:''},202,{'Set-Cookie':await signedCookie(jobName,id,secret,86400)})
  }
  const state={publicMode:true,authorized:auth,history:[],runs:[],configured:true,connected:true,obsConnected:true,progress:''}
  if(jobId&&uuid.test(jobId)){
   const job=await invoke(env,{operation:'read',jobId},false)
   if(job.scenario)state.jobScenario=job.scenario
   if(job.run)state.runs=[job.run]
   if(job.receipt)state.history=[job.receipt]
   if(job.status==='failed')state.syncError=job.stage
   if(['queued','running'].includes(job.status))state.progress=job.stage||'任务已提交，等待华为云启动'
  }
  return json(state)
 }catch(error){
  return json({error:/^FunctionGraph HTTP \d{3}$/.test(error.message)?error.message:'云端服务暂不可用'},502)
 }
}
