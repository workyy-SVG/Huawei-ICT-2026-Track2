type Counts={errors:number,warnings:number}
type Diagnostic={ruleId:string|null,severity:1|2,message:string}
type FileDiagnostics={path:string,counts:Counts,messages:Diagnostic[],coverageWarning:boolean}
const limit=5*1024*1024

function readReport(text:string,root:string){
 let data:unknown
 try{data=JSON.parse(text.replace(/^\uFEFF/,''))}catch{throw Error('文件不是有效的 ESLint JSON 报告')}
 if(!Array.isArray(data)||data.length===0||data.length>10000)throw Error('请选择非空的 ESLint JSON 报告（最多 10,000 个文件）')
 const result=new Map<string,FileDiagnostics>()
 const prefix=root.trim().replace(/\\/g,'/').replace(/\/$/,'')
 for(const entry of data){
  if(typeof entry?.filePath!=='string'||!entry.filePath||!Array.isArray(entry.messages))throw Error('报告缺少 filePath 或 messages 字段')
  let path=entry.filePath.replace(/\\/g,'/').replace(/^\.\//,'')
  if(prefix){
   if(!path.startsWith(prefix+'/'))throw Error('有文件不在填写的报告根目录下')
   path=path.slice(prefix.length+1)
  }
  if(result.has(path))throw Error('同一报告包含重复的文件路径')
  const counts={errors:0,warnings:0},messages:Diagnostic[]=[]
  let coverageWarning=false
  for(const msg of entry.messages){
   if(typeof msg?.message!=='string'||(msg.ruleId!==null&&typeof msg.ruleId!=='string')||![1,2].includes(msg.severity))throw Error('报告包含无法识别的 ESLint 诊断')
   if(msg.ruleId===null)coverageWarning=true
   if(msg.severity===2)counts.errors++
   else counts.warnings++
   messages.push({ruleId:msg.ruleId,severity:msg.severity,message:msg.message})
  }
  result.set(path,{path,counts,messages,coverageWarning})
 }
 return result
}
export async function compareReports(before:File,after:File,beforeRoot:string,afterRoot:string){
 if(before.size>limit||after.size>limit)throw Error('每份报告最多 5 MB')
 const [left,right]=await Promise.all([before.text(),after.text()])
 const a=readReport(left,beforeRoot),b=readReport(right,afterRoot)
 const onlyBefore=[...a.keys()].filter(path=>!b.has(path)).sort()
 const onlyAfter=[...b.keys()].filter(path=>!a.has(path)).sort()
 const comparable:string[]=[],coverageWarnings:string[]=[]
 const ruleCounts=new Map<string,{before:Counts,after:Counts}>()
 function add(messages:Diagnostic[],side:'before'|'after'){
  for(const m of messages){
   if(!m.ruleId)continue
   let row=ruleCounts.get(m.ruleId)
   if(!row){row={before:{errors:0,warnings:0},after:{errors:0,warnings:0}};ruleCounts.set(m.ruleId,row)}
   if(m.severity===2)row[side].errors++
   else row[side].warnings++
  }
 }
 for(const [path,old] of a){
  const next=b.get(path)
  if(!next)continue
  if(old.coverageWarning||next.coverageWarning){coverageWarnings.push(path);continue}
  comparable.push(path)
  add(old.messages,'before');add(next.messages,'after')
 }
 const changes=[...ruleCounts].flatMap(([rule,{before,after}])=>before.errors===after.errors&&before.warnings===after.warnings?[]:[{rule,before,after}])
 return {before:before.name,after:after.name,comparableCount:comparable.length,onlyBefore,onlyAfter,coverageWarnings,changes}
}
export type ReportComparison=Awaited<ReturnType<typeof compareReports>>
