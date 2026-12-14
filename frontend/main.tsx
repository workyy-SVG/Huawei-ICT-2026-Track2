/// <reference types="vite/client" />
import {Github,Radar,Cpu,Sparkles} from 'lucide-react'
import {useState,useRef,useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {ShieldCheck,Layers,Play,ArrowDownRight,Power,FolderSearch,FileX,CheckCircle2,TriangleAlert,ChevronRight,RotateCcw,WandSparkles,Download,BookOpen,GitBranch,ArrowUpRight,Activity,Box,FlaskConical} from 'lucide-react'
import {compareReports,type ReportComparison} from './report-compare'
import {compareProjectFiles} from './project-files'
import {runBehavior,type BehaviorInput,type BehaviorResult} from './behavior'
import importExamples from './import-examples.json'
import publishedEvidence from './published-evidence.json'
import './style.css'
const cases=[
['规则级别下降','injected-severity-drop','warn','规则降为警告，含 debugger 的文件仍可通过 CI。','rule-severity-changed'],
['规则意外关闭','injected-rule-off','off','规则被关闭，调试语句不再触发检查。','rule-disabled'],
['规则作用域丢失','injected-scope-loss','未匹配','配置未覆盖 scripts 目录，该目录下的调试语句漏检。','rule-missing'],
['文件被忽略','injected-file-ignored','未扫描','文件被排除在检测范围外。请维护者确认忽略意图后再修改。','file-ignored'],
['正常升级','normal','error','同一探针仍能拦截调试语句，无需生成补丁。','none']]
const icons=[ArrowDownRight,Power,FolderSearch,FileX,CheckCircle2]
type Vote={model:string,status:string,verdict:string,responseHash?:string,httpStatus?:number}
type Receipt={time:string,id:string,verified:boolean,sha256:string,evidence?:{effectiveSeverity:number|null,ignored:boolean,probeExit:number},result:{status:string,http?:number,observed?:string,decision?:string,judgments?:Vote[]}}
type Run={reviewId?:string,reviewError?:string,time:string,scenario:string,task_id:string,steps:{level:number|string|null,ignored:boolean,passed:boolean,probeExit:number,diagnosis:string,run_id:string}[],audited:boolean,status:string,workflow:string,patch_ids:string[]}
type Data={publicMode?:boolean,mcpRestoreError?:string,obsConnected?:boolean,progress?:string,jobScenario?:string,syncError?:string,history:Receipt[],configured:boolean,connected:boolean,runs:Run[]}
const exhibitionMode=import.meta.env.MODE==='exhibition'
const cloudMode=import.meta.env.MODE==='cloud'
const initialData:Data=exhibitionMode||cloudMode
 ? {...publishedEvidence,publicMode:true,configured:false,connected:false,obsConnected:false}
 : {history:[],runs:[],configured:false,connected:false}
const idxOf=(r:Receipt)=>!r.verified||!r.evidence?-1:r.evidence.ignored?3:r.evidence.effectiveSeverity===null?2:[1,0,4][r.evidence.effectiveSeverity]
const titleOf=(s?:string)=>s==='none'?'无差异':cases.find(c=>c[4]===s)?.[0]||s||'无判断'
const level=(n:number|string|null,ignored:boolean)=>ignored?'文件忽略':n===null?'未匹配':typeof n==='string'?n:['off','warn','error'][n]??'未知'
const state=(r:Receipt)=>!r.verified?'摘要未核实':r.result.http?'HTTP '+r.result.http:r.result.status==='received'?'收到判断':r.result.status==='runtime_error'?'运行时异常':'复核失败'
const fmt=(s:string)=>new Date(s).toLocaleString('zh-CN',{hour12:false})
async function api(action:string,body?:object){
 if(exhibitionMode)throw Error('固定展示版暂未开放云端在线请求')
 const headers={'X-Sentinel':'local','Content-Type':'application/json'}
 const response=await fetch('/api/'+action,body?{method:'POST',headers,body:JSON.stringify(body)}:{headers})
 const v=await response.json()

 if(!response.ok)throw Error(v.error||'服务请求失败')
 return v
}
function AccessForm({onFinish}:{onFinish:(allowed:boolean)=>void}){
 const field=useRef<HTMLInputElement>(null)
 const [checking,setChecking]=useState(false),[message,setMessage]=useState('')
 return <form className="access-form" aria-label="检测访问验证" onSubmit={async event=>{
  event.preventDefault()
  const code=field.current?.value.trim()
  if(!code||checking)return
  setChecking(true);setMessage('')
  try{await api('access',{code});onFinish(true)}
  catch(err){setMessage((err as Error).message);setChecking(false);field.current?.focus()}
 }}>
  <div><b>输入检测访问码</b><p>验证后，此浏览器 7 天内可继续使用。已复制访问码的话，可以直接粘贴。</p></div>
  <div className="access-input">
   <input ref={field} autoFocus type="password" aria-label="检测访问码" autoComplete="current-password" maxLength={256} required disabled={checking}/>
   <button type="button" className="light" disabled={checking} onClick={async()=>{
    try{const value=(await navigator.clipboard.readText()).trim();if(field.current)field.current.value=value.slice(0,256);setMessage(value?'':'剪贴板中没有文本。')}
    catch{setMessage('请在输入框按 Ctrl + V 粘贴访问码。')}
    field.current?.focus()
   }}>粘贴</button>
   <button type="submit" className="solid" disabled={checking}>{checking?'正在验证…':'验证并继续'}</button>
   <button type="button" className="light" disabled={checking} onClick={()=>onFinish(false)}>取消</button>
  </div>
  {message&&<p role="alert">{message}</p>}
 </form>
}
type GithubSnapshot={revision:string,name?:string,version?:string,eslint:string|null}
type GithubResult={url?:string,title?:string,repo:string,baseline:GithubSnapshot,candidate:GithubSnapshot,changes:{name:string,status:string}[]}
type Project=({kind:'github',data:GithubResult,source?:string}|{kind:'report',data:ReportComparison})&{time:string,sample?:boolean}
type ImportTask={label:string,description:string,requiresAccess?:boolean,run:(progress:(step:string)=>void)=>Promise<Project|BehaviorResult>}
const sampleSource='export function calculateTotal(price, quantity) {\n  debugger;\n  return price * quantity;\n}\n'
const probes=[
 {label:'规则降级',filename:'checkout.js',source:sampleSource,before:'error',after:'warn'},
 {label:'规则关闭',filename:'logger.js',source:'export function log(value) {\n  debugger;\n  return String(value);\n}\n',before:'error',after:'off'},
 {label:'正常升级',filename:'format.js',source:'export const format = value => String(value);\n',before:'error',after:'error'}
] satisfies (BehaviorInput&{label:string})[]
function sampleJson(name:string,data:unknown){
 return new File([JSON.stringify(data,null,2)],name,{type:'application/json'})
}
function sampleProject(after:boolean){
 return [
  sampleJson('package.json',{name:'eslint-upgrade-example',version:after?'1.1.0':'1.0.0',devDependencies:{eslint:after?'^9.0.0':'^8.57.1'}}),
  sampleJson('.eslintrc.json',{rules:{'no-debugger':after?'warn':'error'}})
 ]
}
function sampleReport(after:boolean){
 return sampleJson(after?'升级后示例报告.json':'升级前示例报告.json',[
  {filePath:'src/demo.js',messages:[{ruleId:'no-debugger',severity:after?1:2,message:'检测到 debugger 语句'}]},
  {filePath:after?'src/new.js':'src/old.js',messages:[]}
 ])
}
function GithubImport({onImported}:{onImported:(task:ImportTask)=>void}){
 const [method,setMethod]=useState<'pr'|'commits'|'gitee'|'gitlab'|'files'|'reports'|'behavior'>('behavior')
 const [probe,setProbe]=useState(0)
 const [source,setSource]=useState(''),[filename,setFilename]=useState('输入.js')
 const [beforeRule,setBeforeRule]=useState<BehaviorInput['before']>('error'),[afterRule,setAfterRule]=useState<BehaviorInput['after']>('warn')
 const oldFiles=useRef<HTMLInputElement>(null),newFiles=useRef<HTMLInputElement>(null)
 const repositorySource=method==='gitee'?'Gitee':method==='gitlab'?'GitLab':'GitHub'
 const [repositories,setRepositories]=useState({gitee:{repository:'',before:'',after:''},gitlab:{repository:'',before:'',after:''}})
 const [pullRequest,setPullRequest]=useState('')
 const oldReport=useRef<HTMLInputElement>(null),newReport=useRef<HTMLInputElement>(null)
 const oldRoot=useRef<HTMLInputElement>(null),newRoot=useRef<HTMLInputElement>(null)
 const [fields,fill]=useState({repository:'',before:'',after:''})
 const repoFields=method==='gitee'||method==='gitlab'?repositories[method]:fields
 function updateRepo(key:keyof typeof fields,value:string){
  if(method==='gitee'||method==='gitlab')setRepositories(previous=>({...previous,[method]:{...previous[method],[key]:value}}))
  else fill(previous=>({...previous,[key]:value}))
 }
 const [error,setError]=useState('')
 function stage(sample=false){
  setError('')
  const prepare=(label:string,description:string,run:ImportTask['run'],requiresAccess=false)=>onImported({label,description,run,requiresAccess})
  try{
   if(method==='behavior'){
    const input=sample?probes[probe]:{filename,source,before:beforeRule,after:afterRule}
    if(!input.source.trim())throw Error('请上传或输入 JavaScript')
    prepare(input.filename,'对同一份源码分别运行 ESLint 8 和 ESLint 9，并比较 no-debugger 诊断。',progress=>runBehavior(input,progress))
   }else if(method==='reports'){
    const before=sample?sampleReport(false):oldReport.current?.files?.[0],after=sample?sampleReport(true):newReport.current?.files?.[0]
    if(!before||!after)throw Error('请选择两份 ESLint JSON 报告')
    const [beforeRoot,afterRoot]=sample?['','']:[oldRoot.current?.value||'',newRoot.current?.value||'']
    prepare('ESLint 报告',before.name+' → '+after.name+'。开始后比较两份报告的诊断。',async()=>({kind:'report',data:await compareReports(before,after,beforeRoot,afterRoot),sample,time:new Date().toISOString()}))
   }else if(method==='files'){
    const before=sample?sampleProject(false):Array.from(oldFiles.current?.files||[]),after=sample?sampleProject(true):Array.from(newFiles.current?.files||[])
    prepare('项目文件',before.length+' 份升级前文件 → '+after.length+' 份升级后文件。开始后比较依赖和配置。',async()=>({kind:'github',source:'本机项目文件',data:await compareProjectFiles(before,after),sample,time:new Date().toISOString()}))
   }else{
    const example=importExamples[method]
    const host={GitHub:'github.com',Gitee:'gitee.com',GitLab:'gitlab.com'}[repositorySource]
    const repo=sample?{repository:'https://'+host+'/'+example.repo,before:example.before,after:example.after}:repoFields
    const request=method==='pr'?{pullRequest:sample?importExamples.pr.url:pullRequest}:repo
    prepare(repositorySource,'开始后重新向平台读取两个版本，并比较依赖和配置。',async()=>{
     return {kind:'github',source:repositorySource,data:await api('github-inspect',{...request,provider:repositorySource}),sample,time:new Date().toISOString()}
    },!sample||!cloudMode)
   }
  }catch(err){setError((err as Error).message)}
 }
 const labels={behavior:'JavaScript 实测',commits:'GitHub 仓库',pr:'GitHub 合并请求',gitee:'Gitee 仓库',gitlab:'GitLab 仓库',files:'上传项目文件',reports:'ESLint 报告'}
 return <div className="import-layout"><nav className="import-modes" aria-label="导入方式">{(['behavior','commits','pr','gitee','gitlab','files','reports'] as const).map(key=><button key={key} aria-pressed={method===key} onClick={()=>{setMethod(key);setError('')}}>{labels[key]}</button>)}</nav>
 <form className="github-form" aria-label={labels[method]} onSubmit={e=>{e.preventDefault();stage()}}>
 <h3>{labels[method]}</h3>
 {method==='behavior'?<>
 <p>上传或粘贴 JavaScript，选择升级前后的规则级别。点击开始后，在浏览器解析和检查源码。</p>
 <label>内置 JavaScript 示例<select value={probe} onChange={e=>setProbe(Number(e.target.value))}>{probes.map((example,index)=><option key={example.label} value={index}>{example.label}</option>)}</select></label>
 <label>JavaScript 文件<input type="file" accept=".js,.mjs,.cjs" onChange={async e=>{
  const file=e.currentTarget.files?.[0]
  if(!file)return
  setError('')
  try{if(file.size>128*1024)throw Error('文件大小最多 128 KB');setSource(await file.text());setFilename(file.name)}catch(err){setError((err as Error).message)}
 }}/></label>
 <label className="import-wide import-source">JavaScript 源码<textarea rows={5} value={source} onChange={e=>setSource(e.target.value)} /></label>
 <label className="import-before">升级前 · ESLint 8<select value={beforeRule} onChange={e=>setBeforeRule(e.target.value as BehaviorInput['before'])}><option value="error">错误</option><option value="warn">警告</option><option value="off">关闭</option></select></label>
 <label className="import-after">升级后 · ESLint 9<select value={afterRule} onChange={e=>setAfterRule(e.target.value as BehaviorInput['after'])}><option value="error">错误</option><option value="warn">警告</option><option value="off">关闭</option></select></label>
 </>:method==='pr'?<><p>粘贴公开的 GitHub 合并请求链接，自动对比升级前后的依赖和配置。</p><label className="import-wide">GitHub 合并请求链接<input value={pullRequest} required onChange={e=>setPullRequest(e.target.value.trim())} placeholder="https://github.com/组织名/仓库名/pull/123"/></label></>:method==='commits'||method==='gitee'||method==='gitlab'?<>{(['repository','before','after'] as const).map((key,i)=><label key={key} className={i===0?'import-wide':i===1?'import-before':'import-after'}>{[repositorySource+' 仓库网址','升级前提交编号','升级后提交编号'][i]}<input value={repoFields[key]} required onChange={e=>updateRepo(key,e.target.value.trim())} placeholder={i?'完整 40 位提交编号':'https://'+({GitHub:'github.com',Gitee:'gitee.com',GitLab:'gitlab.com'}[repositorySource])+'/组织名/仓库名'}/></label>)}</>:method==='files'?<>
 <p>升级前后各选一组项目文件。每组需要 package.json，可同时选择 ESLint 配置和锁文件。文件在浏览器内比较。</p>
 <label className="import-before">升级前项目文件<input type="file" multiple required ref={oldFiles}/></label>
 <label className="import-after">升级后项目文件<input type="file" multiple required ref={newFiles}/></label>
 </>:<>
 <p>选择升级前、升级后的两份 ESLint JSON 报告。请使用相同检查参数。只有报告来自不同目录时，才需要填下面的根目录。</p>
 <div className="import-before import-pair"><label>升级前报告<input type="file" accept=".json,application/json" required ref={oldReport}/></label>
 <label>升级前报告根目录（可选）<input ref={oldRoot} placeholder="例如 /runner/baseline"/></label></div>
 <div className="import-after import-pair"><label>升级后报告<input type="file" accept=".json,application/json" required ref={newReport}/></label>
 <label>升级后报告根目录（可选）<input ref={newRoot} placeholder="例如 /runner/candidate"/></label></div>
 </>}
 <div className="actions"><button type="button" className="light" onClick={()=>stage(true)}>导入示例</button><button type="submit" className="solid">确认导入</button></div>
 {error&&<p role="alert">{error}</p>}
 </form></div>
}
function ProjectResult({project}:{project:Project}){
 if(project.kind==='github'){
  const {repo,url,title,baseline,candidate,changes}=project.data
  return <div className="github-result"><b>{repo}{title?' · '+title:''}</b>
  {url&&<a href={url} target="_blank" rel="noreferrer">查看 GitHub PR <ArrowUpRight/></a>}
  <div className="github-versions">{[baseline,candidate].map((v,i)=><div key={i} className="facts"><b>{i?'升级后':'升级前'} · {v.version||'无项目版本'}</b><p>ESLint 依赖　{v.eslint||'未声明'}</p><code>{v.revision}</code></div>)}</div>
  {changes.length?changes.map(c=><div className="model" key={c.name}><code>{c.name}</code><span className="ml-auto">{c.status}</span></div>):<p>根目录未发现支持的 ESLint 配置或锁文件。</p>}
  <p>已完成文件比较。行为探针、自动修复与三模型复核尚未运行。</p></div>
 }
 const {before,after,comparableCount,onlyBefore,onlyAfter,coverageWarnings,changes}=project.data
 return <div className="github-result"><b>{before} → {after}</b>
 <p>共同可比较文件 {comparableCount}，仅升级前 {onlyBefore.length}，仅升级后 {onlyAfter.length}，存在无规则诊断而排除 {coverageWarnings.length}。</p>
 <p>仅在一份报告出现的文件不计入规则变化。报告未提供运行参数，比较结果取决于两次检查的配置和范围。</p>
 {[['仅升级前',onlyBefore],['仅升级后',onlyAfter],['需核查覆盖范围',coverageWarnings]].map(([label,files])=>Array.isArray(files)&&files.length>0&&<details key={String(label)}><summary>{label} · {files.length} 个文件</summary><ul>{files.slice(0,100).map(file=><li key={file}>{file}</li>)}</ul></details>)}
 {changes.slice(0,100).map(c=><div className="model" key={c.rule}><code>{c.rule}</code><span className="ml-auto">{c.before.errors} 错误 / {c.before.warnings} 警告 → {c.after.errors} 错误 / {c.after.warnings} 警告</span></div>)}
 {changes.length>100&&<p>详细证据可导出全部 {changes.length} 条规则变化。</p>}
 {!changes.length&&<p>{comparableCount?'共同文件未发现规则诊断数量变化。':'没有可比较的共同文件。'}</p>}</div>
}
function BehaviorResults({result}:{result:BehaviorResult}){
 return <>
  <p>{fmt(result.time)} · 本次运行 {result.id}</p>
  <p>源码 SHA-256　<code>{result.sha256}</code></p>
  {result.checks.map((check,i)=><div className="facts" key={check.version}>
   <b>{i?'升级后':'升级前'} · ESLint {check.version} · no-debugger = {check.rule}</b>
   <p>{check.errors} 条错误 · {check.warnings} 条警告</p>
   {check.messages.map((message,index)=><p key={index}>第 {message.line} 行，第 {message.column} 列 · {message.ruleId||'解析错误'} · {message.message}</p>)}
  </div>)}
  <p>{result.conclusion}</p>
 </>
}
const resultRoutes={'执行记录':'execution','模型分析':'models','证据中心':'evidence'} as const
type ResultPage=keyof typeof resultRoutes
type ResultEntry={label:string;summary?:string;content:React.ReactNode}
function readResultPage(){
 return (Object.keys(resultRoutes) as ResultPage[]).find(page=>location.hash==='#'+resultRoutes[page])||null
}
function resultDownload(value:object){
 return 'data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify(value,null,2))
}
function ResultWorkspace({page,context,entries,recordPicker,onBack,download}:{page:ResultPage;context:string;entries:ResultEntry[];recordPicker?:React.ReactNode;onBack:()=>void;download?:{name:string;value:object}}){
 const [selected,selectEntry]=useState(0)
 const active=entries[selected]||entries[0]
 return <section className="result-workspace">
  <div className="title"><div><h1>{page}</h1><p>{context}</p></div>
   <button className="light ml-auto" onClick={onBack}>返回任务</button>
   {download&&<a className="solid" download={download.name} href={resultDownload(download.value)}><Download/>下载证据</a>}
  </div>
  <div className="result-split">
   <article aria-label={page==='模型分析'?'模型列表':'记录与步骤'}>
    <h2>{page==='模型分析'?'模型列表':page==='证据中心'?'证据目录':'执行步骤'}</h2>
    <div className="result-list">
     {recordPicker}
     {entries.map((entry,index)=><button key={entry.label} aria-pressed={active===entry} onClick={()=>selectEntry(index)}><span>{entry.label}{entry.summary&&<small>{entry.summary}</small>}</span><ChevronRight/></button>)}
    </div>
   </article>
   <article aria-live="polite"><h2>{active?.label||'暂无结果'}</h2><div className="result-detail">
    {active?.content||<p>本次任务暂无可查看的数据。</p>}
   </div></article>
  </div>
 </section>
}
function App(){
 const [task,setTask]=useState<ImportTask|null>(null)
 const [behavior,setBehavior]=useState<BehaviorResult|null>(null)
 const [importProgress,setImportProgress]=useState(''),[importError,setImportError]=useState('')
 function clearImport(){setTask(null);setBehavior(null);setProject(null);setImportError('')}
 const [awaitingAccess,setAwaitingAccess]=useState(false)
 const settleAccess=useRef<((allowed:boolean)=>void)|null>(null)
 function finishAccess(allowed:boolean){
  const resolve=settleAccess.current
  settleAccess.current=null
  setAwaitingAccess(false)
  resolve?.(allowed)
 }
 async function ensureAccess(){
  const status=await api('data')
  if(!status.publicMode||status.authorized)return true
  return new Promise<boolean>(resolve=>{settleAccess.current=resolve;setAwaitingAccess(true)})
 }
 async function startImport(){
  if(!task||importProgress||busy)return
  setProject(null);setBehavior(null);setImportError('')
  setImportProgress(task.requiresAccess?'正在检查访问权限…':'正在检测…')
  try{
   if(task.requiresAccess&&!await ensureAccess())return
   setImportProgress('正在检测…')
   const result=await task.run(setImportProgress)
   if(result.kind==='behavior')setBehavior(result)
   else setProject(result)
  }catch(err){setImportError((err as Error).message)}
  finally{setImportProgress('')}
 }
 const [project,setProject]=useState<Project|null>(null)
 const [data,update]=useState<Data>(initialData)
 const [submittedScenario,setSubmittedScenario]=useState<string>()
 const [idx,select]=useState(0),[live,mode]=useState(exhibitionMode||cloudMode),[chosen,choose]=useState(''),[busy,wait]=useState(''),[problem,error]=useState(''),[panel,set]=useState(''),[filter,filterBy]=useState(-1)
 const [resultPage,setResultPage]=useState(readResultPage)
 useEffect(()=>{
  const sync=()=>setResultPage(readResultPage())
  window.addEventListener('hashchange',sync)
  return ()=>window.removeEventListener('hashchange',sync)
 },[])
 function showResult(page:ResultPage|null){
  const hash=page?'#'+resultRoutes[page]:''
  if(location.hash!==hash)history.pushState(null,'',location.pathname+location.search+hash)
  setResultPage(page)
 }
 const dialog=useRef<HTMLDialogElement>(null),key=useRef<HTMLInputElement>(null),rememberMcp=useRef<HTMLInputElement>(null)
 const obsForm=useRef<HTMLFormElement>(null)
 const refresh=async()=>{
  const result:Data=await api('data')
  if(cloudMode){
   const seed=initialData.runs.filter(run=>!result.runs.some(row=>row.task_id===run.task_id))
   const history=initialData.history.filter(receipt=>!result.history.some(row=>row.id===receipt.id))
   update({...result,runs:[...result.runs,...seed],history:[...result.history,...history]})
  }else update(result)
 }
 useEffect(()=>{if(exhibitionMode)return;refresh().catch(()=>error('服务不可用，请通过本机服务地址打开'));const timer=setInterval(()=>refresh().catch(()=>{}),cloudMode?6000:2500);return()=>clearInterval(timer)},[])
 function open(name:string){
  if(Object.hasOwn(resultRoutes,name)){showResult(name as ResultPage);return}
  set(name);dialog.current?.showModal()
 }
 function change(i:number){clearImport();select(i);choose('');error('')}
 function groupFilter(i:number){
 if(busy)return
 if(filter===i){filterBy(-1);return}
 const row=data.history.find(r=>Number(r.result.status!=='received')===i&&idxOf(r)>=0)
 if(row){filterBy(i);mode(false);change(idxOf(row));choose(row.id)}
}
const rows=data.history.filter(r=>idxOf(r)===idx&&(filter<0||Number(r.result.status!=='received')===filter))
 const item=rows.find(r=>r.id===chosen)||rows[0]
 const runs=data.runs.filter(r=>r.scenario===cases[idx][1])
 const run=runs.find(r=>r.task_id===chosen)||runs[0]
 const historicalCloudResult=cloudMode&&run?.task_id===initialData.runs[0]?.task_id
 const scenario=cases[idx][1]
 const currentProgress=live&&(data.jobScenario||submittedScenario)===scenario?data.progress:''
 const currentFailure=live&&(data.jobScenario||submittedScenario)===scenario?data.syncError:''
 const receipt=live?data.history.find(row=>row.id===run?.reviewId):item
 const showPreviousResult=Boolean(currentProgress&&historicalCloudResult)
 const votes=showPreviousResult?[]:receipt?.result.judgments||[],e=item?.evidence
 const reviewStatus=currentProgress
  ? {label:'等待模型回执',detail:currentProgress}
  : run?.reviewError||currentFailure
   ? {label:'检测结束，未收到模型结果',detail:run?.reviewError||currentFailure}
   : receipt||run
    ? {label:'检测结束，未收到模型结果',detail:'当前记录没有逐模型判断。可在执行记录或证据中心查看已有结果。'}
    : {label:live?'尚未检测':'暂无历史回执',detail:live?'当前场景还没有云端检测记录。返回任务后可点击「开始检测」。':'当前场景还没有已保存的 OBS 回执。'}
 const record=live?run&&{...run,reviewReceipt:receipt}:item
 const done=run?.audited?({'verified-repair':'修复已验证','unchanged':'无需修复',unresolved:'需人工复核'} as Record<string,string>)[run.status]:'未通过审计'
 const good=live?run?.audited:item?.verified&&item?.result.status==='received'
 const result=live?run?done:'待检测':item?state(item):'无回执'
 const all=data.history,counts=[all.filter(r=>r.result.status==='received').length,all.filter(r=>r.result.status!=='received').length]
 const colors=['#08796c','#ef8852']
 async function send(connect=false){
 if(busy||importProgress)return
 if(!connect&&!data.connected){if(data.publicMode)error('云端 MCP 尚未就绪');else open('连接 MCP');return}
 if(!connect&&!data.obsConnected){if(data.publicMode)error('云端 OBS 尚未就绪');else open('连接 OBS');return}
 wait(connect?'验证连接中':'正在检查访问权限…');error('')
 try{
 if(!connect&&data.publicMode&&!await ensureAccess())return
 if(!connect)wait('等待 MCP 检测和审计')
 if(connect){filterBy(-1);const k=key.current?.value||'';if(key.current)key.current.value='';await api('connect',{key:k,remember:rememberMcp.current?.checked===true});dialog.current?.close();mode(true)}
 else{const scenarioId=cases[idx][1];const r=await api('run',{scenario:scenarioId});setSubmittedScenario(scenarioId);choose(r.task_id)}
 await refresh()
 }catch(err){error((err as Error).message);await refresh().catch(()=>{})}finally{wait('')}
 }
 async function connectObs(){
 const form=obsForm.current
 if(!form||busy)return
 const fields=new FormData(form)
 const credentials={ak:fields.get('ak'),sk:fields.get('sk'),token:fields.get('token'),remember:fields.has('remember')}
 form.reset()
 wait('正在验证 OBS');error('')
 try{await api('obs',credentials);await refresh();dialog.current?.close()}
 catch(err){error((err as Error).message)}
 finally{wait('')}
 }
 const flow=live?[
 ['迁移验证',busy?'请求中':run?'已返回':'待请求',Box],
 ['升级前基线',run?level(run.steps[0].level,run.steps[0].ignored):'待获取',CheckCircle2],
 ['升级后探针',run?titleOf(run.steps[1].diagnosis):'待获取',Radar],
 ['OBS 任务',run?.reviewId?.slice(0,8)||'待提交',WandSparkles],
 ['三模型回执',votes.length&&receipt?state(receipt):reviewStatus.label,ShieldCheck]
 ] as const:[
 ['OBS 输入',item?'inbox · JSON':'无数据',Box],
 ['请求编号',item?item.id.slice(0,8):'—',GitBranch],
 ['输入摘要',item?.verified?'SHA-256 一致':'未验证',ShieldCheck],
 ['复核回执',result,Cpu],
 ['模型判断',votes.length?votes.length+' 条响应':'无响应记录',Activity]
 ] as const
 const currentId=behavior?.id||(task?project?.time:live?run?.task_id:item?.id)
 const context=[task?.label||cases[idx][0],currentId].filter(Boolean).join(' · ')
 const imported=behavior||project
 const evidence=task?imported:record
 const decision=receipt?.result.decision
 const decisionText=decision==='corroborated'?'与执行证据一致':decision
 const voteEntries:ResultEntry[]=votes.map(vote=>({
  label:vote.model,summary:vote.status==='ok'?'收到判断':vote.status,
  content:<><p>模型判断　{titleOf(vote.verdict)}</p>{vote.httpStatus&&<p>响应状态　HTTP {vote.httpStatus}</p>}
   {vote.responseHash&&<p>响应摘要　<code>{vote.responseHash}</code></p>}
   {decisionText&&<div className="verdict"><ShieldCheck/><div><b>最终仲裁</b><p>{decisionText}</p></div></div>}</>
 }))
 const steps:ResultEntry[]=task
  ? behavior?behavior.checks.map((check,index)=>({label:index?'升级后检查':'升级前检查',summary:'ESLint '+check.version,content:<><p>ESLint {check.version} · no-debugger = {check.rule}</p><p>{check.errors} 条错误 · {check.warnings} 条警告</p>{check.messages.map((message,index)=><p key={index}>第 {message.line} 行，第 {message.column} 列 · {message.message}</p>)}</>}))
   : [{label:project?'导入比较':'导入任务',summary:project?'已完成':'待检测',content:project?<ProjectResult project={project}/>:<p>{importError||importProgress||'请返回任务，点击「开始检测」。'}</p>}]
  : live&&run?run.steps.map((step,index)=>({
   label:['升级前基线','升级后探针','修复复验'][index]||'复验步骤 '+(index+1),summary:titleOf(step.diagnosis),
   content:<><p>规则级别　{level(step.level,step.ignored)}</p><p>探针退出码　{step.probeExit}</p><p>执行编号　<code>{step.run_id}</code></p><p>审计状态　{done}</p></>
  })):item&&!live?[{label:'OBS 复核回执',summary:state(item),content:<><p>时间　{item.time}</p><p>回执编号　<code>{item.id}</code></p><p>{item.verified?'输入摘要已校验':'输入摘要未校验'}</p></>}]:[]
 if(!task&&live&&run?.reviewId)steps.push({label:'OBS 与模型复核',summary:receipt?state(receipt):'等待回执',content:<><p>回执编号　<code>{run.reviewId}</code></p><p>{run.reviewError||data.syncError||decisionText||data.progress||'等待复核回执'}</p></>})
 const executionEntries=steps.length?steps:[{label:'等待检测',content:<p>{data.progress||'当前场景暂无检测记录。'}</p>}]
 const modelEntries=task?[{label:'本次未运行模型复核',content:<p>当前导入任务使用 ESLint 实测、文件比较或报告比较。选择云端检测场景可以查看该场景的模型回执。</p>}]
  :votes.length?voteEntries:[{label:reviewStatus.label,content:<p>{reviewStatus.detail}</p>}]
 const evidenceEntries:ResultEntry[]=evidence?[
  {label:'检测证据',content:behavior?<BehaviorResults result={behavior}/>:project?<ProjectResult project={project}/>:<>{executionEntries.map(entry=><div className="facts result-evidence" key={entry.label}><b>{entry.label}</b>{entry.content}</div>)}</>},
  {label:'原始 JSON',content:<pre>{JSON.stringify(evidence,null,2)}</pre>}
 ]:[{label:'暂无证据',content:<p>完成检测后可在这里查看并下载证据。</p>}]
 const recordOptions=live?data.runs.map(row=>({id:row.task_id,scenario:cases.findIndex(c=>c[1]===row.scenario),time:fmt(row.time)}))
  :all.map(row=>({id:row.id,scenario:idxOf(row),time:row.time}))
 const recordPicker=!task&&recordOptions.length>1?<label className="result-record-picker">选择任务<select value={currentId||''} onChange={event=>{
  const selected=recordOptions.find(row=>row.id===event.target.value)
  if(selected&&selected.scenario>=0){change(selected.scenario);choose(selected.id);filterBy(-1)}
 }}><option value="" disabled>请选择任务</option>{recordOptions.filter(row=>row.scenario>=0).map(row=><option key={row.id} value={row.id}>{row.time} · {cases[row.scenario][0]}</option>)}</select></label>:undefined
 return <div className="shell t0 contrast" style={{'--rail':'#103f40','--page':'#e1f1eb','--accent':'#08665f','--pop':'#ff814b','--ink':'#153b39','--side':'#f7faf6'} as React.CSSProperties}>
 <aside><div className="brand"><span className="mark"><Layers/></span><div>升级前哨<small>Upgrade Sentinel</small></div></div>
 <label>功能导航</label>
 {['智能工作台','导入项目','执行记录','模型分析','证据中心'].map(t=>{const Icon=({智能工作台:Box,导入项目:Github,执行记录:Activity,模型分析:FlaskConical,证据中心:BookOpen})[t]||Box;return <button key={t} aria-current={(resultPage||'智能工作台')===t?'page':undefined} className={(resultPage||'智能工作台')===t?'active':''} disabled={t==='导入项目'&&!!importProgress} onClick={()=>{if(t==='智能工作台'){filterBy(-1);showResult(null)}else open(t)}}><Icon/>{t}</button>})}
 <label>检测场景 <button onClick={()=>filterBy(-1)}>{filter<0?'05':'全部'}</button></label>
 {cases.map(([s],i)=>{const Icon=icons[i];if(filter>=0&&!all.some(r=>idxOf(r)===i&&Number(r.result.status!=='received')===filter))return null;return <button key={s} disabled={!!busy||!!importProgress} className={idx===i?'picked':''} onClick={()=>{change(i);showResult(null)}}><Icon/>{s}{idx===i&&<ChevronRight className="ml-auto"/>}</button>})}
 <div className="stats"><b>OBS 回执 · 全部批次</b><div className="chart"><div className="donut"><svg viewBox="0 0 100 100">{counts.map((n,i)=><circle key={i} cx="50" cy="50" r="41" fill="none" stroke={colors[i]} strokeWidth="12" pathLength="100" strokeDasharray={Math.max(0,n*100/(all.length||1)-1)+' 100'} strokeDashoffset={i?-counts[0]*100/(all.length||1):0} onClick={()=>groupFilter(i)}/>)}</svg><button onClick={()=>filterBy(-1)}>{all.length}</button></div>
 <div className="legend">{['有判断','失败'].map((s,i)=><button key={i} aria-pressed={filter===i} onClick={()=>groupFilter(i)}><i style={{background:colors[i]}}/>{s}<b>{counts[i]}</b></button>)}</div></div></div>
 <button onClick={()=>open('帮助中心')}><BookOpen/>帮助中心</button></aside>
 <main><header><GitBranch/> {task?.label||'eslint-demo'} <ChevronRight/> <span>{task?'当前导入任务':'ESLint 8 → 9'}</span>
 <div className="modes ml-auto">{['OBS 历史回放',exhibitionMode?'MCP 实测回放':'MCP 实时检测'].map((t,i)=><button key={t} disabled={!!busy||!!importProgress} aria-pressed={!task&&live===!!i} onClick={()=>{clearImport();filterBy(-1);mode(!!i);choose('');error('');showResult(null)}}>{t}</button>)}</div>
 {exhibitionMode?<small>公开回执</small>:<><button disabled={data.publicMode} onClick={()=>open('连接 OBS')}><small>{data.obsConnected?'OBS 已连接':'连接 OBS'}</small></button><button disabled={data.publicMode} onClick={()=>open('连接 MCP')}><small>{data.connected?'MCP 已验证':'连接 MCP'}</small></button></>}<a href="https://github.com/workyy-SVG/Huawei-ICT-2026-Track2/tree/sentinel-v4-mcp" target="_blank" rel="noreferrer"><Github/>GitHub</a></header>
 {resultPage&&!awaitingAccess?<ResultWorkspace key={resultPage+'-'+(currentId||context)} page={resultPage} context={context}
  onBack={()=>showResult(null)}
  entries={resultPage==='执行记录'?executionEntries:resultPage==='模型分析'?modelEntries:evidenceEntries}
  recordPicker={resultPage==='执行记录'?recordPicker:undefined}
  download={resultPage==='证据中心'&&evidence?{name:(currentId||'sentinel-evidence')+'.json',value:evidence}:undefined}
 />:task?<section><div className="title"><div><h1>{task.label}</h1><p>{task.description}</p></div>
 {(project||behavior)&&<button className="light ml-auto" onClick={()=>open('证据中心')}><Download/>导出证据</button>}
 <button className="solid" disabled={!!importProgress} onClick={()=>void startImport()}><Play/>{importProgress||(project||behavior?'重新检测':'开始检测')}</button></div>
 {awaitingAccess&&<AccessForm onFinish={finishAccess}/>}
 {importError&&<p role="alert">{importError}</p>}
 <article><h2><Activity/>本次检测<small>{awaitingAccess?'等待访问验证':importProgress||(project||behavior?'已完成':'已导入 · 待检测')}</small></h2><div className="body" aria-live="polite">
 {behavior?<BehaviorResults result={behavior}/>:project?<ProjectResult project={project}/>:<p>{awaitingAccess?'验证通过后开始比较。':importProgress||'输入已准备好。点击「开始检测」后生成本次结果。'}</p>}</div></article>
 </section>:<section className="dashboard"><div className="title"><div><h1>智能工作台</h1><p>{exhibitionMode?'已完成的真实云端任务 · 固定展示':live?'AgentArts · 隔离样例自动验证，完成后读取审计结果':'华为云 OBS · 贵阳一 · 历史回执（北京时间）'}</p></div>
 <button className="light ml-auto" onClick={()=>open('证据中心')}><Download/>导出证据</button>
 <button className="solid" disabled={!!busy||!!data.progress} onClick={()=>live&&!exhibitionMode?send():open('执行记录')}>{live?<Play/>:<Layers/>}{data.progress||busy||(exhibitionMode?'查看已发布记录':live?'开始检测':'查看全部回执')}</button></div>
 {awaitingAccess&&<AccessForm onFinish={finishAccess}/>}
 {(problem||data.syncError||data.mcpRestoreError)&&<p role="alert">{problem||data.syncError||data.mcpRestoreError}</p>}
 {historicalCloudResult&&live&&<p>当前展示已发布的真实云端回执。开始检测后将生成新的任务。</p>}
 <article><h2><Activity/>{live?'迁移验证流程':'历史证据关联'} <small>{live?'AgentArts MCP':'OBS 历史回放'}</small><button className="ml-auto" onClick={()=>open('证据中心')}>查看原文<ChevronRight/></button></h2>
 <div className="map"><svg viewBox="0 0 1000 200" preserveAspectRatio="none" className={busy?'running':''}><path d="M125 100 H210 C265 100 237 48 300 48 H450 C535 48 493 100 560 100 H875 M210 100 C265 100 237 152 300 152 H450 C535 152 493 100 560 100"/></svg>
 {flow.map(([t,s,Icon],i)=><button key={t} data-node={i} style={{left:[12.5,37.5,37.5,62.5,87.5][i]+'%',top:[50,24,76,50,50][i]+'%'}} onClick={()=>open('证据中心')}><span><Icon/></span><div>{t}<small>{s}</small></div></button>)}</div></article>
<div className="bottom"><article><h2><GitBranch/>{cases[idx][0]}<small className={'ml-auto '+(good?'':'alert')}>{result}</small></h2>
<div className="body">{live?<>{run?<><p>任务时间　{fmt(run.time)}　{run.task_id.slice(0,8)}</p>
{run.steps.map((s,i)=><div className="model" key={i}><b>{['升级前','升级后','修复后'][i]}</b><code>{level(s.level,s.ignored)}</code><span>探针退出码 {s.probeExit}</span><span className="ml-auto">{titleOf(s.diagnosis)}</span></div>)}</>:<p>{exhibitionMode?'此场景暂无公开回执。请选择「规则级别下降」查看已验收的完整记录。':'尚无此场景的实测记录。点击「开始云端检测」将调用 verify_migration 和 audit_runs。仅操作隔离副本，不修改 GitHub。'}</p>}</>:item?<><p>{item.time}　 ·　 outbox / {item.id.slice(0,8)}…</p>
<div className="code"><div><b>JSON</b> inbox / request.evidence</div>
<pre>  effectiveSeverity　 {String(e?.effectiveSeverity)}　 {e&&level(e.effectiveSeverity,e.ignored)}</pre>
<pre>  ignored　　　　　 {String(e?.ignored)}</pre>
<pre>  probeExit　　　　 {e?.probeExit}</pre></div>
<p>{item.verified?'输入文件 SHA-256 与回执一致':'摘要未验证'}　·　{rows.length} 份同场景回执</p></>:<p>未找到记录</p>}
<div className="actions"><button className="light" onClick={()=>open('执行记录')}>切换记录 <ChevronRight/></button><button disabled={!!busy} className="solid" onClick={()=>{filterBy(-1);mode(!live);choose('');error('')}}>{live?'查看 OBS 历史':exhibitionMode?'查看 MCP 实测回放':'切换实时检测'}</button></div>
</div></article>
<article><h2><FlaskConical/>{live?'审计与模型复核':'模型分析'}<small className="ml-auto">{live?'audit_runs':'历史回执'}</small></h2>
<div className="body">{live?<><p>{run&&!showPreviousResult?'审计状态　'+run.status:reviewStatus.label}</p> {run&&!showPreviousResult&&<div className="facts"><p>工作流　{run.workflow}</p><p title={run.task_id}>任务编号　{run.task_id.slice(0,8)}</p><p>补丁　{run.patch_ids.length} 个</p></div>}{!votes.length&&<p>{reviewStatus.detail}</p>}{votes.map(m=><div className="model" key={m.model}>{m.model}<span className="ml-auto">{m.status==='ok'?titleOf(m.verdict):m.status}</span></div>)}{votes.length>0&&receipt?.result.decision&&<p>仲裁　{receipt.result.decision==='corroborated'?'与执行证据一致':receipt.result.decision}</p>}</>:votes.length?votes.map((m,i)=><button key={i} className="model" onClick={()=>open('模型分析')}><strong>{m.model[0].toUpperCase()}</strong>{m.model}<span className="ml-auto">{m.status==='ok'?titleOf(m.verdict):m.status}</span><ChevronRight/></button>):<p>未收到逐模型判断。{result}，不推测具体失败模型。</p>}
<div className="verdict"><ShieldCheck/><div><b>{live?'复验与审计':'回执结论'}</b><p>{live?run&&!showPreviousResult?done+' · 补丁 '+run.patch_ids.length+' 个':currentProgress?'等待本次复验':'未执行':item?.result.decision==='corroborated'?'模型判断与执行证据一致 · '+titleOf(item.result.observed):item?.result.observed?titleOf(item.result.observed):result}</p></div></div></div></article></div>
</section>}</main>
<dialog ref={dialog} className={panel==='导入项目'?'import-dialog':undefined}><h2>{panel}<button className="ml-auto" onClick={()=>dialog.current?.close()}>关闭 ×</button></h2><div className="body">
{panel==='导入项目'?<GithubImport onImported={value=>{clearImport();setTask(value);showResult(null);dialog.current?.close()}}/>:panel==='连接 OBS'?<><p>填写有权读取项目桶 inbox、outbox 并写入 inbox 的 OBS 凭据。长期 AK/SK 请留空安全令牌并勾选保存。</p><form ref={obsForm} className="body" autoComplete="off" onSubmit={e=>{e.preventDefault();void connectObs()}}>{[['ak','OBS AK'],['sk','OBS SK'],['token','安全令牌（仅临时凭据填写）']].map(([name,label])=><input key={name} name={name} type="password" placeholder={label} aria-label={label} required={name!=='token'}/>) }<label><input name="remember" type="checkbox" defaultChecked/> 保存长期凭据，下次启动自动连接</label><button className="solid" disabled={!!busy}>{busy||'连接并同步'}</button></form><p role="alert">{problem}</p></>:panel==='连接 MCP'?<><p>sentinel-v4-mcp · Latest<br/>运行时 API Key 只用于本机服务连接华为云，勾选保存后，下次启动会自动验证工具列表。</p><input aria-label="运行时 API Key" type="password" autoComplete="off" placeholder="输入运行时 API Key" ref={key}/><label><input ref={rememberMcp} type="checkbox" defaultChecked/> 保存 API Key，下次启动自动连接</label><button disabled={!!busy} className="solid" onClick={()=>send(true)}>验证连接</button><p role="alert">{problem}</p></>:panel==='帮助中心'?<p>{exhibitionMode?'这里展示已校验并发布的真实云端回执。云端实时检测上线前，可以使用「导入项目」在浏览器内实测 JavaScript。':'连接 OBS 后每 30 秒同步历史回执。环图统计全部批次，点击图例筛选对应场景。点击执行记录查看早期失败。MCP 需先连接再运行，自动执行受限修复和复验。刷新后可读本地任务记录。'}</p>:null}
</div></dialog></div>}
createRoot(document.getElementById('root')!).render(<App/>)
