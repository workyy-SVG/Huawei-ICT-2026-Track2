import {loadCredential,saveCredential} from './credentials.mjs'
import {obsClient,collect,review} from './obs.mjs'
import Fastify from 'fastify'
import {randomUUID,createHash,timingSafeEqual} from 'node:crypto'
import {readFileSync,existsSync,mkdirSync,writeFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {homedir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {isDeepStrictEqual} from 'node:util'
const root=fileURLToPath(new URL('.',import.meta.url))
const dir=join(process.env.LOCALAPPDATA||homedir(),'UpgradeSentinel','evidence')
mkdirSync(dir,{recursive:true})
const ids=['normal','injected-rule-off','injected-scope-loss','injected-severity-drop','injected-file-ignored']
const endpoint=process.env.SENTINEL_RUNTIME_URL
let key=(process.env.SENTINEL_RUNTIME_KEY||'').trim()
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const read=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''))
function history(){
 const rows=[]
 const entries=new Map(read(join(root,'manifest.json')).map(x=>[x.id,x.time]))
 for(const name of readdirSync(dir).filter(n=>n.endsWith('.time'))) entries.set(name.slice(0,-5),read(join(dir,name)))
 for(const [id,time] of entries){
  if(!uuid.test(id))continue
  const path=join(dir,id+'.json')
  if(!existsSync(path))continue
  const r=read(path)
  if(r.id!==id||!r.result||!/^\w{64}$/.test(r.sha256))continue
  const original=join(dir,id+'.input')
  const verified=existsSync(original)?createHash('sha256').update(readFileSync(original)).digest('hex')===r.sha256:null
  const evidence=verified?read(original).request.evidence:null
  rows.push({...r,time,verified,evidence})
 }
 return rows.sort((a,b)=>b.time.localeCompare(a.time))
}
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
function session(){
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
const app=Fastify({logger:false,bodyLimit:4096})
const port=Number(process.env.PORT||17846)
const publicOrigin=process.env.SENTINEL_PUBLIC_ORIGIN
const publicMode=Boolean(publicOrigin)
const accessCode=process.env.SENTINEL_ACCESS_CODE
if(publicMode&&(!/^https:\/\/[^/]+$/.test(publicOrigin)||!accessCode||accessCode.length<16))
 throw Error('Configure an HTTPS public origin and an access code of at least 16 characters')
const origin=publicOrigin||'http://127.0.0.1:'+port
const host=new URL(origin).host
const hash=value=>createHash('sha256').update(value).digest()
const authorized=req=>!publicMode||timingSafeEqual(hash(String(req.headers['x-sentinel-access']||'')),hash(accessCode))
app.addHook('onRequest',async(req,res)=>{
 res.header('Cache-Control','no-store').header('X-Frame-Options','DENY').header('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'")
 if(publicMode&&req.method==='POST'&&!authorized(req))return res.code(401).send({error:'请输入有效的检测访问码'})
 if(publicMode&&req.method==='POST'&&req.url!=='/api/run')return res.code(404).send({})
 if(req.headers.host!==host||req.method==='POST'&&(req.headers.origin!==origin||req.headers['x-sentinel']!=='local'))return res.code(403).send({})
})
app.get('/',async(_,res)=>res.type('text/html; charset=utf-8').send(readFileSync(join(root,'dist/index.html'))))
let busy=false,connected=false,obs,progress='',syncError='',syncing=false
let mcpRestoreError=''
function save(id,input,output,time){
 writeFileSync(join(dir,id+'.input'),input)
 writeFileSync(join(dir,id+'.json'),output)
 writeFileSync(join(dir,id+'.time'),JSON.stringify(new Date(time).toLocaleString('sv-SE',{timeZone:'Asia/Shanghai'})))
}
async function sync(){
 if(!obs||syncing)return
 syncing=true
 try{await collect(obs,save,id=>existsSync(join(dir,id+'.time'))||existsSync(join(dir,id+'.input')));syncError=''}
 catch{syncError='OBS 自动同步失败，请检查凭据和权限'}
 finally{syncing=false}
}
setInterval(sync,30000).unref()
app.post('/api/obs',async(req,res)=>{
 if(busy||syncing)return res.code(409).send({error:'当前有任务正在执行'})
 const {ak,sk,token='',remember}=req.body||{}
 if([ak,sk].some(v=>typeof v!=='string'||!v.trim())||typeof token!=='string')return res.code(400).send({error:'请填写完整的 OBS AK 和 SK'})
 try{
 const candidate=obsClient(ak.trim(),sk.trim(),token.trim())
 await candidate('listObjects',{Prefix:'outbox/',MaxKeys:1})
 if(remember===true&&!token.trim())saveCredential('obs',{ak:ak.trim(),sk:sk.trim()})
 obs=candidate
 void sync()
 return {connected:true}
 }catch{return res.code(502).send({error:'OBS 连接失败，请检查临时凭据及桶权限'})}
})
app.get('/api/data',async req=>({publicMode,history:authorized(req)?history():[],configured:!!key,connected,obsConnected:!!obs,progress,syncError,mcpRestoreError,runs:!authorized(req)?[]:readdirSync(dir).filter(n=>n.endsWith('.run')).map(n=>read(join(dir,n))).sort((a,b)=>b.time.localeCompare(a.time))}))
app.post('/api/:action',async(req,res)=>{
 if(busy)return res.code(409).send({error:'任务执行中'})
 busy=true
 try{
 const {action}=req.params
 if(action==='connect'){
 const k=req.body?.key?.trim().replace(/^Bearer +/i,'')
 if(k&&/^[!-~]{32,2048}$/.test(k)&&!k.includes('*'))key=k
 else if(k)throw Error('请填写完整运行时 API Key')
 }
 if(!key)throw Error('请先连接 MCP 运行时')
 const rpc=session()
 if(action==='connect'){
 const {tools}=await rpc('tools/list',{})
 connected=['verify_migration','audit_runs'].every(n=>tools.some(t=>t.name===n))
 if(!connected)throw Error('运行时缺少迁移或审计工具')
 if(req.body?.remember===true)saveCredential('mcp',{key})
 mcpRestoreError=''
 return {count:tools.length}
 }
 const scenario=req.body?.scenario
 if(action!=='run'||!ids.includes(scenario))throw Error('未知请求')
 if(!obs)throw Error('请先连接 OBS')
 progress='正在执行 MCP 检测与审计'
 const result=await verify(scenario,async(name,args)=>{
 const v=await rpc('tools/call',{name,arguments:args})
 return v.structuredContent??JSON.parse(v.content[0].text)
 })
 connected=true
 const persist=()=>writeFileSync(join(dir,result.task_id+'.run'),JSON.stringify(result))
 persist()
 if(result.audited){
  try{
   await review(obs,result.steps[1],value=>{progress=value},save,id=>{result.reviewId=id;persist()})
  }catch(e){result.reviewError=/^(OBS HTTP|等待回执|MCP 探针|OBS 回执)/.test(e.message)?e.message:'复核请求结果待核实，请查看历史回执'}
 }else result.reviewError='审计未通过，未提交复核'
 persist()
 return result
 }catch(e){connected=false;return res.code(502).send({error:/^(请|MCP|AgentArts|连接|运行时)/.test(e.message)?e.message:'无法确认结果，请检查运行时'})}finally{busy=false;progress=''}
})
async function restoreObs(){
 try{
  const saved=publicMode?{ak:process.env.SENTINEL_OBS_AK,sk:process.env.SENTINEL_OBS_SK,token:process.env.SENTINEL_OBS_TOKEN}:loadCredential('obs')
  if(!saved?.ak||!saved.sk)return
  const candidate=obsClient(saved.ak,saved.sk,saved.token||'')
  await candidate('listObjects',{Prefix:'outbox/',MaxKeys:1})
  obs=candidate
  await sync()
 }catch{syncError='已保存的 OBS 凭据验证失败，请重新连接 OBS'}
}
async function restoreMcp(){
 try{
  if(!key&&!publicMode)key=loadCredential('mcp')?.key||''
  if(!key)return
  const {tools}=await session()('tools/list',{})
  connected=['verify_migration','audit_runs'].every(name=>tools.some(tool=>tool.name===name))
  if(!connected)throw Error('Missing MCP tools')
 }catch{mcpRestoreError='已保存的 MCP 凭据验证失败，请重新连接 MCP'}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 await app.listen({host:'127.0.0.1',port})
 void Promise.all([restoreObs(),restoreMcp()])
}
