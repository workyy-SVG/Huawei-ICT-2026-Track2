import {Github,Radar,Cpu,Sparkles} from 'lucide-react'
import {useState,useRef,useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {ShieldCheck,Layers,Play,ArrowDownRight,Power,FolderSearch,FileX,CheckCircle2,TriangleAlert,ChevronRight,RotateCcw,WandSparkles,Download,BookOpen,GitBranch,ArrowUpRight,Activity,Box,FlaskConical} from 'lucide-react'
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
type Data={publicMode?:boolean,mcpRestoreError?:string,obsConnected?:boolean,progress?:string,syncError?:string,history:Receipt[],configured:boolean,connected:boolean,runs:Run[]}
const idxOf=(r:Receipt)=>!r.verified||!r.evidence?-1:r.evidence.ignored?3:r.evidence.effectiveSeverity===null?2:[1,0,4][r.evidence.effectiveSeverity]
const titleOf=(s?:string)=>s==='none'?'无差异':cases.find(c=>c[4]===s)?.[0]||s||'无判断'
const level=(n:number|string|null,ignored:boolean)=>ignored?'文件忽略':n===null?'未匹配':typeof n==='string'?n:['off','warn','error'][n]??'未知'
const state=(r:Receipt)=>!r.verified?'摘要未核实':r.result.http?'HTTP '+r.result.http:r.result.status==='received'?'收到判断':r.result.status==='runtime_error'?'运行时异常':'复核失败'
const fmt=(s:string)=>new Date(s).toLocaleString('zh-CN',{hour12:false})
async function api(action:string,body?:object){
 const headers={'X-Sentinel':'local','Content-Type':'application/json','X-Sentinel-Access':sessionStorage.getItem('sentinel-access')||''}
 const response=await fetch('/api/'+action,body?{method:'POST',headers,body:JSON.stringify(body)}:{headers})
 const v=await response.json()
 if(response.status===401)sessionStorage.removeItem('sentinel-access')
 if(!response.ok)throw Error(v.error||'服务请求失败')
 return v
}
function App(){
 const [data,update]=useState<Data>({history:[],runs:[],configured:false,connected:false})
 const [idx,select]=useState(0),[live,mode]=useState(false),[chosen,choose]=useState(''),[busy,wait]=useState(''),[problem,error]=useState(''),[panel,set]=useState(''),[filter,filterBy]=useState(-1)
 const dialog=useRef<HTMLDialogElement>(null),key=useRef<HTMLInputElement>(null),rememberMcp=useRef<HTMLInputElement>(null)
 const obsForm=useRef<HTMLFormElement>(null)
 const refresh=async()=>update(await api('data'))
 useEffect(()=>{refresh().catch(()=>error('服务不可用，请通过本机服务地址打开'));const timer=setInterval(()=>refresh().catch(()=>{}),2500);return()=>clearInterval(timer)},[])
 function open(name:string){set(name);dialog.current?.showModal()}
 function change(i:number){select(i);choose('');error('')}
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
 const receipt=live?data.history.find(row=>row.id===run?.reviewId):item
 const votes=receipt?.result.judgments||[],e=item?.evidence
 const record=live?run&&{...run,reviewReceipt:receipt}:item
 const done=run?.audited?({'verified-repair':'修复已验证','unchanged':'无需修复',unresolved:'需人工复核'} as Record<string,string>)[run.status]:'未通过审计'
 const good=live?run?.audited:item?.verified&&item?.result.status==='received'
 const result=live?run?done:'待检测':item?state(item):'无回执'
 const all=data.history,counts=[all.filter(r=>r.result.status==='received').length,all.filter(r=>r.result.status!=='received').length]
 const colors=['#08796c','#ef8852']
 async function send(connect=false){
 if(busy)return
 if(!connect&&!data.connected){if(data.publicMode)error('云端 MCP 尚未就绪');else open('连接 MCP');return}
 if(!connect&&!data.obsConnected){if(data.publicMode)error('云端 OBS 尚未就绪');else open('连接 OBS');return}
 if(!connect&&data.publicMode&&!sessionStorage.getItem('sentinel-access')){
  const code=window.prompt('输入检测访问码')
  if(!code)return
  sessionStorage.setItem('sentinel-access',code)
 }
 wait(connect?'验证连接中':'等待 MCP 检测和审计');error('')
 try{
 if(connect){filterBy(-1);const k=key.current?.value||'';if(key.current)key.current.value='';await api('connect',{key:k,remember:rememberMcp.current?.checked===true});dialog.current?.close();mode(true)}
 else{const r=await api('run',{scenario:cases[idx][1]});choose(r.task_id)}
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
 ['三模型回执',receipt?state(receipt):run?.reviewError||'待回执',ShieldCheck]
 ] as const:[
 ['OBS 输入',item?'inbox · JSON':'无数据',Box],
 ['请求编号',item?item.id.slice(0,8):'—',GitBranch],
 ['输入摘要',item?.verified?'SHA-256 一致':'未验证',ShieldCheck],
 ['复核回执',result,Cpu],
 ['模型判断',votes.length?votes.length+' 条响应':'无响应记录',Activity]
 ] as const
 return <div className="shell t0 contrast" style={{'--rail':'#103f40','--page':'#e1f1eb','--accent':'#08665f','--pop':'#ff814b','--ink':'#153b39','--side':'#f7faf6'} as React.CSSProperties}>
 <aside><div className="brand"><span className="mark"><Layers/></span><div>升级前哨<small>Upgrade Sentinel</small></div></div>
 <label>功能导航</label>
 {['智能工作台','执行记录','模型分析','证据中心'].map((t,i)=>{const Icon=[Box,Activity,FlaskConical,BookOpen][i];return <button key={t} className={i===0?'active':''} onClick={()=>i?open(t):filterBy(-1)}><Icon/>{t}</button>})}
 <label>检测场景 <button onClick={()=>filterBy(-1)}>{filter<0?'05':'全部'}</button></label>
 {cases.map(([s],i)=>{const Icon=icons[i];if(filter>=0&&!all.some(r=>idxOf(r)===i&&Number(r.result.status!=='received')===filter))return null;return <button key={s} disabled={!!busy} className={idx===i?'picked':''} onClick={()=>change(i)}><Icon/>{s}{idx===i&&<ChevronRight className="ml-auto"/>}</button>})}
 <div className="stats"><b>OBS 回执 · 全部批次</b><div className="chart"><div className="donut"><svg viewBox="0 0 100 100">{counts.map((n,i)=><circle key={i} cx="50" cy="50" r="41" fill="none" stroke={colors[i]} strokeWidth="12" pathLength="100" strokeDasharray={Math.max(0,n*100/(all.length||1)-1)+' 100'} strokeDashoffset={i?-counts[0]*100/(all.length||1):0} onClick={()=>groupFilter(i)}/>)}</svg><button onClick={()=>filterBy(-1)}>{all.length}</button></div>
 <div className="legend">{['有判断','失败'].map((s,i)=><button key={i} aria-pressed={filter===i} onClick={()=>groupFilter(i)}><i style={{background:colors[i]}}/>{s}<b>{counts[i]}</b></button>)}</div></div></div>
 <button onClick={()=>open('帮助中心')}><BookOpen/>帮助中心</button></aside>
 <main><header><GitBranch/> eslint-demo <ChevronRight/> <span>ESLint 8 → 9</span>
 <div className="modes ml-auto">{['OBS 历史回放','MCP 实时检测'].map((t,i)=><button key={t} disabled={!!busy} aria-pressed={live===!!i} onClick={()=>{filterBy(-1);mode(!!i);choose('');error('')}}>{t}</button>)}</div>
 <button disabled={data.publicMode} onClick={()=>open('连接 OBS')}><small>{data.obsConnected?'OBS 已连接':'连接 OBS'}</small></button><button disabled={data.publicMode} onClick={()=>open('连接 MCP')}><small>{data.connected?'MCP 已验证':'连接 MCP'}</small></button><a href="https://github.com/workyy-SVG/Huawei-ICT-2026-Track2/tree/sentinel-v4-mcp" target="_blank" rel="noreferrer"><Github/>GitHub</a></header>
 <section><div className="title"><div><h1>智能工作台</h1><p>{live?'AgentArts · 隔离样例自动验证，完成后读取审计结果':'华为云 OBS · 贵阳一 · 历史回执（北京时间）'}</p></div>
 <button className="light ml-auto" onClick={()=>open('证据中心')}><Download/>导出证据</button>
 <button className="solid" disabled={!!busy} onClick={()=>live?send():open('执行记录')}>{live?<Play/>:<Layers/>}{data.progress||busy||(live?'开始检测':'查看全部回执')}</button></div>
 {(problem||data.syncError||data.mcpRestoreError)&&<p role="alert">{problem||data.syncError||data.mcpRestoreError}</p>}
 <article><h2><Activity/>{live?'迁移验证流程':'历史证据关联'} <small>{live?'AgentArts MCP':'OBS 历史回放'}</small><button className="ml-auto" onClick={()=>open('证据中心')}>查看原文<ChevronRight/></button></h2>
 <div className="map"><svg viewBox="0 0 1000 200" preserveAspectRatio="none" className={busy?'running':''}><path d="M125 100 H210 C265 100 237 48 300 48 H450 C535 48 493 100 560 100 H875 M210 100 C265 100 237 152 300 152 H450 C535 152 493 100 560 100"/></svg>
 {flow.map(([t,s,Icon],i)=><button key={t} data-node={i} style={{left:[12.5,37.5,37.5,62.5,87.5][i]+'%',top:[50,24,76,50,50][i]+'%'}} onClick={()=>open('证据中心')}><span><Icon/></span><div>{t}<small>{s}</small></div></button>)}</div></article>
<div className="bottom"><article><h2><GitBranch/>{cases[idx][0]}<small className={'ml-auto '+(good?'':'alert')}>{result}</small></h2>
<div className="body">{live?<>{run?<><p>任务时间　{fmt(run.time)}　{run.task_id.slice(0,8)}</p>
{run.steps.map((s,i)=><div className="model" key={i}><b>{['升级前','升级后','修复后'][i]}</b><code>{level(s.level,s.ignored)}</code><span>探针退出码 {s.probeExit}</span><span className="ml-auto">{titleOf(s.diagnosis)}</span></div>)}</>:<p>尚无此场景的实测记录。点击「开始云端检测」将调用 verify_migration 和 audit_runs。仅操作隔离副本，不修改 GitHub。</p>}</>:item?<><p>{item.time}　 ·　 outbox / {item.id.slice(0,8)}…</p>
<div className="code"><div><b>JSON</b> inbox / request.evidence</div>
<pre>  effectiveSeverity　 {String(e?.effectiveSeverity)}　 {e&&level(e.effectiveSeverity,e.ignored)}</pre>
<pre>  ignored　　　　　 {String(e?.ignored)}</pre>
<pre>  probeExit　　　　 {e?.probeExit}</pre></div>
<p>{item.verified?'输入文件 SHA-256 与回执一致':'摘要未验证'}　·　{rows.length} 份同场景回执</p></>:<p>未找到记录</p>}
<div className="actions"><button className="light" onClick={()=>open('执行记录')}>切换记录 <ChevronRight/></button><button disabled={!!busy} className="solid" onClick={()=>{filterBy(-1);mode(!live);choose('');error('')}}>{live?'查看 OBS 历史':'切换实时检测'}</button></div>
</div></article>
<article><h2><FlaskConical/>{live?'审计与模型复核':'模型分析'}<small className="ml-auto">{live?'audit_runs':'历史回执'}</small></h2>
<div className="body">{live?<><p>{run?'审计状态　'+run.status:'等待 MCP 实测结果'}</p> {run&&<div className="facts"><p>工作流　{run.workflow}</p><p>任务编号　{run.task_id}</p>{run.patch_ids.map(id=><p key={id}>补丁编号　{id}</p>)}</div>}<p>{receipt?state(receipt):run?.reviewError||data.progress||'等待云端回执'}</p>{votes.map(m=><div className="model" key={m.model}>{m.model}<span className="ml-auto">{m.status==='ok'?titleOf(m.verdict):m.status}</span></div>)}{receipt?.result.decision&&<p>仲裁　{receipt.result.decision==='corroborated'?'与执行证据一致':receipt.result.decision}</p>}</>:votes.length?votes.map((m,i)=><button key={i} className="model" onClick={()=>open('模型分析')}><strong>{m.model[0].toUpperCase()}</strong>{m.model}<span className="ml-auto">{m.status==='ok'?titleOf(m.verdict):m.status}</span><ChevronRight/></button>):<p>未收到逐模型判断。{result}，不推测具体失败模型。</p>}
<div className="verdict"><ShieldCheck/><div><b>{live?'复验与审计':'回执结论'}</b><p>{live?run?done+' · 补丁 '+run.patch_ids.length+' 个':'未执行':item?.result.decision==='corroborated'?'模型判断与执行证据一致 · '+titleOf(item.result.observed):item?.result.observed?titleOf(item.result.observed):result}</p></div></div></div></article></div>
</section></main>
<dialog ref={dialog}><h2>{panel}<button className="ml-auto" onClick={()=>dialog.current?.close()}>关闭 ×</button></h2><div className="body">
{panel==='连接 OBS'?<><p>填写有权读取项目桶 inbox、outbox 并写入 inbox 的 OBS 凭据。长期 AK/SK 请留空安全令牌并勾选保存。</p><form ref={obsForm} className="body" autoComplete="off" onSubmit={e=>{e.preventDefault();void connectObs()}}>{[['ak','OBS AK'],['sk','OBS SK'],['token','安全令牌（仅临时凭据填写）']].map(([name,label])=><input key={name} name={name} type="password" placeholder={label} aria-label={label} required={name!=='token'}/>) }<label><input name="remember" type="checkbox" defaultChecked/> 保存长期凭据，下次启动自动连接</label><button className="solid" disabled={!!busy}>{busy||'连接并同步'}</button></form><p role="alert">{problem}</p></>:panel==='连接 MCP'?<><p>sentinel-v4-mcp · Latest<br/>运行时 API Key 只用于本机服务连接华为云，勾选保存后，下次启动会自动验证工具列表。</p><input aria-label="运行时 API Key" type="password" autoComplete="off" placeholder="输入运行时 API Key" ref={key}/><label><input ref={rememberMcp} type="checkbox" defaultChecked/> 保存 API Key，下次启动自动连接</label><button disabled={!!busy} className="solid" onClick={()=>send(true)}>验证连接</button><p role="alert">{problem}</p></>:panel==='帮助中心'?<p>连接 OBS 后每 30 秒同步历史回执。环图统计全部批次，点击图例筛选对应场景。点击执行记录查看早期失败。MCP 需先连接再运行，自动执行受限修复和复验。刷新后可读本地任务记录。</p>:panel==='执行记录'?<>{live?data.runs.map(r=><button disabled={!!busy} key={r.task_id} onClick={()=>{change(cases.findIndex(c=>c[1]===r.scenario));choose(r.task_id);dialog.current?.close()}}>{fmt(r.time)}　{r.scenario}　{r.status}</button>):all.map(r=><button className="model" key={r.id} onClick={()=>{change(idxOf(r));choose(r.id);filterBy(-1);dialog.current?.close()}}>{r.time.slice(-8)}　{cases[idxOf(r)]?.[0]}<span className="ml-auto">{state(r)}</span></button>)}{live&&!data.runs.length&&'尚无 MCP 记录'}</>:panel==='模型分析'&&live?<pre>{receipt?JSON.stringify(receipt.result,null,2):run?.reviewError||'尚无云端回执'}</pre>:record?<><pre>{JSON.stringify(panel==='模型分析'?item?.result:record,null,2)}</pre><a className="solid" download={(live?run.task_id:item.id)+'.json'} href={'data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify(record,null,2))}><Download/>下载记录</a></>:'尚无结果'}
</div></dialog></div>}
createRoot(document.getElementById('root')!).render(<App/>)
