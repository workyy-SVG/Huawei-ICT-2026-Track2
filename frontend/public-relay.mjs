import {inspectGithub,inspectPullRequest} from './github-inspect.mjs'
import Fastify from 'fastify'
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

const app=Fastify({bodyLimit:4096})
const local='http://127.0.0.1:17846'
const codePath=join(process.env.LOCALAPPDATA,'UpgradeSentinel','public-access.txt')
const runPath=join(process.env.LOCALAPPDATA,'UpgradeSentinel','public-run-ids.json')
let code
try{code=readFileSync(codePath,'utf8').trim()}catch{}
if(!code||code.length<20)code=randomBytes(18).toString('base64url')
const hash=value=>createHash('sha256').update(value).digest()
const sessionAge=7*24*60*60
const sign=expires=>createHmac('sha256',code).update('sentinel-session:'+expires).digest('hex')
function authorized(req){
 const value=String(req.headers.cookie||'').match(/(?:^|;\s*)__Host-sentinel-session=(\d+)\.([a-f0-9]{64})(?:;|$)/)
 return Boolean(value&&Number(value[1])>Date.now()&&timingSafeEqual(hash(value[2]),hash(sign(value[1]))))
}
const runs=new Set()
try{for(const id of JSON.parse(readFileSync(runPath,'utf8')))runs.add(id)}catch{}
let active=false, lastStart=0, failure=''
const valid=new Set(['normal','injected-rule-off','injected-scope-loss','injected-severity-drop','injected-file-ignored'])
const readState=async()=> (await fetch(local+'/api/data',{signal:AbortSignal.timeout(8000)})).json()
app.addHook('onRequest',async(req,res)=>{
 res.header('Cache-Control','no-store').header('X-Content-Type-Options','nosniff')
 res.header('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'")
})
app.post('/api/access',async(req,res)=>{
 if(req.headers.origin!=='https://'+req.headers.host)return res.code(403).send({error:'请从公开工作台提交'})
 if(!timingSafeEqual(hash(String(req.body?.code||'')),hash(code)))return res.code(401).send({error:'访问码不正确，请重试'})
 const expires=String(Date.now()+sessionAge*1000)
 res.header('Set-Cookie','__Host-sentinel-session='+expires+'.'+sign(expires)+'; Max-Age='+sessionAge+'; Path=/; Secure; HttpOnly; SameSite=Strict')
 return {authorized:true}
})
app.get('/',async(_,res)=>res.type('text/html; charset=utf-8').send(readFileSync(new URL('./dist/index.html',import.meta.url))))
app.get('/api/data',async(req,res)=>{
 try{
  const data=await readState()
  const visible=authorized(req)?data.runs.filter(run=>runs.has(run.task_id)):[]
  const ids=new Set(visible.map(r=>r.reviewId))
  return {publicMode:true,authorized:authorized(req),connected:data.connected,obsConnected:data.obsConnected,history:data.history.filter(r=>ids.has(r.id)),runs:visible,
   progress:authorized(req)&&active?(data.progress||'正在等待检测结果'):'',syncError:authorized(req)?failure:''}
 }catch{return res.code(503).send({error:'本机工作台暂未在线'})}
})
app.post('/api/run',async(req,res)=>{
 if(!authorized(req))return res.code(401).send({error:'请输入有效的检测访问码'})
 if(req.headers.origin!=='https://'+req.headers.host)return res.code(403).send({error:'请从公开工作台提交'})
 const scenario=req.body?.scenario
 if(!valid.has(scenario))return res.code(400).send({error:'请选择有效的演示场景'})
 if(active||Date.now()-lastStart<30000)return res.code(429).send({error:'已有检测任务或请求过快，请稍后再试'})
 const data=await readState().catch(()=>null)
 if(!data?.connected||!data.obsConnected)return res.code(503).send({error:'云端连接尚未就绪'})
 if(active||data.progress||Date.now()-lastStart<30000)return res.code(429).send({error:'当前有检测任务'})
 active=true
 lastStart=Date.now()
 failure=''
 void (async()=>{
  try{
   const response=await fetch(local+'/api/run',{method:'POST',headers:{Origin:local,'X-Sentinel':'local','Content-Type':'application/json'},body:JSON.stringify({scenario}),signal:AbortSignal.timeout(520000)})
   const result=await response.json()
   if(!response.ok||!result.task_id){failure=result.error||'检测未返回结果';return}
   runs.add(result.task_id)
   writeFileSync(runPath,JSON.stringify([...runs]))
  }catch{failure='未收到检测结果，请稍后查看本机工作台'}
  finally{active=false}
 })()
 return res.code(202).send({accepted:true,task_id:''})
})
let inspecting=false,lastInspect=0
app.post('/api/github-inspect',async(req,res)=>{
 if(!authorized(req))return res.code(401).send({error:'请输入有效的检测访问码'})
 if(req.headers.origin!=='https://'+req.headers.host)return res.code(403).send({error:'请从公开工作台提交'})
 if(inspecting||Date.now()-lastInspect<3000)return res.code(429).send({error:'有一笔导入正在处理，请稍后'})
 inspecting=true
 lastInspect=Date.now()
 try{return req.body?.pullRequest?await inspectPullRequest(req.body.pullRequest):await inspectGithub(req.body||{})}
 catch(error){return res.code(422).send({error:/^(请|GitHub|提交|文件|仓库|无法读取)/.test(error.message)?error.message:'无法读取仓库，请检查仓库及提交是否公开'})}
 finally{inspecting=false}
})
await app.listen({port:17848,host:'127.0.0.1'})
writeFileSync(join(process.env.LOCALAPPDATA,'UpgradeSentinel','public-access.txt'),code+'\n')
