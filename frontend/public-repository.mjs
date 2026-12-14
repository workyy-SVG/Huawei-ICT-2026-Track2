import {supportedFiles,sha,parseRepository,compare,parsePullRequest,readPullRequest,pullHead} from './repository-comparison.mjs'

const encoder=new TextEncoder(),decoder=new TextDecoder()
const metadataLimit=2*1024*1024
const fileLimit=12*1024*1024
async function request(url,signal,{missing=false,limit=metadataLimit,accept='application/json'}={}){
 const response=await fetch(url,{headers:{'User-Agent':'Upgrade-Sentinel',Accept:accept},redirect:'manual',signal})
 if(missing&&response.status===404){await response.body?.cancel();return null}
 if(!response.ok){await response.body?.cancel();throw Error('公开仓库平台返回 HTTP '+response.status)}
 if(Number(response.headers.get('content-length'))>limit){await response.body?.cancel();throw Error('仓库文件超过比较大小限制')}
 const reader=response.body.getReader()
 const chunks=[]
 let length=0
 try{
  while(true){
   const {done,value}=await reader.read()
   if(done)break
   length+=value.byteLength
   if(length>limit)throw Error('仓库文件超过比较大小限制')
   chunks.push(value)
  }
 }catch(error){
  await reader.cancel().catch(()=>{})
  throw error
 }
 const bytes=new Uint8Array(length)
 let offset=0
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
 return {bytes,headers:response.headers}
}
async function digest(bytes){
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
}
async function indexedFiles(hostname,path,revision,signal){
 const readTree=async url=>{
  const {bytes,headers}=await request(url,signal)
  return {value:JSON.parse(decoder.decode(bytes)),headers}
 }
 if(hostname==='gitee.com'){
  const {value}=await readTree('https://gitee.com/api/v5/repos/'+path+'/git/trees/'+revision)
  if(!Array.isArray(value.tree)||value.truncated)throw Error('无法完整读取 Gitee 仓库根目录')
  return value.tree
 }
 const found=[]
 const prefix='https://gitlab.com/api/v4/projects/'+encodeURIComponent(path)+'/repository/tree?ref='+revision+'&per_page=100&page='
 for(let page=1;page<=5;page++){
  const {value,headers}=await readTree(prefix+page)
  if(!Array.isArray(value))throw Error('无法读取 GitLab 仓库根目录')
  found.push(...value.map(row=>({...row,sha:row.id})))
  if(value.length<100||headers.get('x-next-page')==='')return found
 }
 throw Error('GitLab 仓库根目录条目过多，无法完成比较')
}
async function snapshot(hostname,owner,repo,revision,signal){
 const path=owner+'/'+repo
 const github=hostname==='github.com'
 const raw=github?'https://raw.githubusercontent.com/'+path+'/'+revision+'/'
  :'https://gitlab.com/'+path+'/-/raw/'+revision+'/'
 const tree=github?null:await indexedFiles(hostname,path,revision,signal)
 const entries=tree?.filter(entry=>entry.type==='blob'&&/^100(?:644|755)$/.test(entry.mode)&&sha.test(entry.sha))
 const manifest=entries?.find(entry=>entry.path==='package.json')
 if(entries&&!manifest)throw Error('提交根目录没有公开可读的 package.json')
 let manifestBytes
 if(hostname==='gitee.com'){
  const {bytes}=await request('https://gitee.com/api/v5/repos/'+path+'/git/blobs/'+manifest.sha,signal)
  const blob=JSON.parse(decoder.decode(bytes))
  if(blob.sha!==manifest.sha||blob.encoding!=='base64'||typeof blob.content!=='string')
   throw Error('无法读取 Gitee 仓库的 package.json')
  manifestBytes=Uint8Array.from(atob(blob.content),char=>char.charCodeAt(0))
 }else{
  const mapped=await request(raw+'package.json',signal,{missing:true})
  if(!mapped)throw Error('提交根目录没有公开可读的 package.json')
  manifestBytes=mapped.bytes
 }
 let pkg
 try{pkg=JSON.parse(decoder.decode(manifestBytes))}catch{throw Error('提交根目录的 package.json 格式无效')}
 if(!pkg||typeof pkg!=='object'||Array.isArray(pkg))throw Error('提交根目录的 package.json 格式无效')
 const files=[]
 if(entries){
  for(const entry of entries)if(supportedFiles.includes(entry.path))files.push({name:entry.path,sha:entry.sha})
 }else{
  // Raw URLs avoid the shared, unauthenticated GitHub REST rate limit.
  for(const name of supportedFiles){
   const content=await request(raw+name,signal,{missing:true,limit:fileLimit,accept:'*/*'})
   if(content)files.push({name,sha:await digest(content.bytes)})
  }
 }
 if(pkg.eslintConfig)files.push({name:'package.json 内嵌 eslintConfig',sha:await digest(encoder.encode(JSON.stringify(pkg.eslintConfig)))})
 const string=value=>typeof value==='string'?value.slice(0,250):undefined
 return {revision,name:string(pkg.name),version:string(pkg.version),eslint:string(pkg.devDependencies?.eslint??pkg.dependencies?.eslint)||null,files}
}
export async function inspectPublicRepository(input){
 const signal=AbortSignal.timeout(26000)
 if(input?.pullRequest!==undefined){
  const {owner,repo,num,canonical}=parsePullRequest(input.pullRequest)
  const {bytes}=await request(canonical,signal,{accept:'text/html'})
  const pr=readPullRequest(decoder.decode(bytes),num)
  if(!pr)throw Error('GitHub PR 未提供可识别的提交，请用两个 SHA 导入')
  const {headOwner,headRepo}=pullHead(pr,owner,repo)
  const [baseline,candidate]=await Promise.all([
   snapshot('github.com',owner,repo,pr.baseSha.toLowerCase(),signal),
   snapshot('github.com',headOwner,headRepo,pr.headSha.toLowerCase(),signal)
  ])
  return {url:canonical,title:String(pr.title||'').slice(0,200),...compare(owner,repo,baseline,candidate)}
 }
 const {hostname,owner,repo,before,after}=parseRepository(input)
 const [baseline,candidate]=await Promise.all([
  snapshot(hostname,owner,repo,before,signal),snapshot(hostname,owner,repo,after,signal)
 ])
 return compare(owner,repo,baseline,candidate)
}
