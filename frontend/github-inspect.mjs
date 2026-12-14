import {createHash} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
const execute=promisify(execFile)
const configFiles=['eslint.config.js','eslint.config.mjs','eslint.config.cjs','eslint.config.ts','.eslintrc','.eslintrc.js','.eslintrc.cjs','.eslintrc.json','.eslintrc.yml','.eslintrc.yaml']
const supportedFiles=[...configFiles,'package-lock.json','pnpm-lock.yaml','yarn.lock']
const sha=/^[a-f0-9]{40}$/i
async function snapshot(owner,repo,revision,origin='https://github.com'){
 const root=await mkdtemp(join(tmpdir(),'sentinel-git-'))
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('GIT_')))
 Object.assign(env,{GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null'})
 const git=async(...args)=>(await execute('git',['-c','credential.helper=','-c','http.followRedirects=false','-c','protocol.file.allow=never','-C',root,...args],{env,timeout:25000,windowsHide:true,maxBuffer:2000000})).stdout
 try{
  await git('init','--bare')
  await git('fetch','--depth=1','--no-tags',origin+'/'+owner+'/'+repo+'.git',revision)
  if((await git('rev-parse','FETCH_HEAD')).trim()!==revision.toLowerCase())throw Error('仓库返回的提交不匹配')
  const tree=(await git('ls-tree',revision)).trim().split('\n')
  if(!tree.some(line=>/^100[67]44 blob [a-f0-9]+\tpackage.json$/.test(line)))throw Error('提交根目录没有公开可读的 package.json')
  const pkg=JSON.parse(await git('show',revision+':package.json'))
  const files=tree.flatMap(line=>{
   const m=/^100[67]44 blob ([a-f0-9]+)\t(.+)$/.exec(line)
   return m&&supportedFiles.includes(m[2])?[{name:m[2],sha:m[1]}]:[]
  })
  if(pkg.eslintConfig)files.push({name:'package.json 内嵌 eslintConfig',sha:createHash('sha256').update(JSON.stringify(pkg.eslintConfig)).digest('hex')})
  return {revision,name:pkg.name,version:pkg.version,eslint:pkg.devDependencies?.eslint||pkg.dependencies?.eslint||null,files}
 }finally{
  if(dirname(root)===tmpdir())await rm(root,{recursive:true,force:true}).catch(()=>{})
 }
}
export async function inspectGithub({repository,before,after,provider}={}){
 if(typeof repository!=='string'||typeof before!=='string'||typeof after!=='string'||!sha.test(before)||!sha.test(after)||before===after)throw Error('请填写公开仓库和两个不同的完整 40 位提交 SHA')
 let url
 try{url=new URL(repository.trim())}catch{throw Error('请输入完整的公开仓库网址')}
 const allowed=new Set(['https://github.com','https://gitee.com','https://gitlab.com'])
 const expected={GitHub:'https://github.com',Gitee:'https://gitee.com',GitLab:'https://gitlab.com'}[provider]
 if(provider&&(!expected||expected!==url.origin))throw Error('请选择与仓库网址对应的导入平台')
 const parts=url.pathname.replace(/\/$/,'').slice(1).split('/')
 if(parts.length)parts[parts.length-1]=parts.at(-1).replace(/\.git$/,'')
 if(!allowed.has(url.origin)||url.username||url.password||url.search||url.hash||parts.length<2||
    (url.hostname!=='gitlab.com'&&parts.length!==2)||!parts.every(p=>/^[\w.-]+$/.test(p)&&p!=='.'&&p!=='..'&&p!=='-'))
  throw Error('请填写 GitHub、Gitee 或 GitLab.com 的公开仓库首页网址')
 const repo=parts.pop(),owner=parts.join('/')
 let baseline,candidate
 try{[baseline,candidate]=await Promise.all([snapshot(owner,repo,before,url.origin),snapshot(owner,repo,after,url.origin)])}
 catch(err){if(/^(提交|仓库)/.test(err.message))throw err;throw Error('无法读取该平台的公开仓库或提交，请检查链接、提交编号和本机网络') }
 return compare(owner,repo,baseline,candidate)
}
function compare(owner,repo,baseline,candidate){
 const names=[...new Set([...baseline.files,...candidate.files].map(f=>f.name))]
 const changes=names.map(name=>{
  const a=baseline.files.find(f=>f.name===name),b=candidate.files.find(f=>f.name===name)
  return {name,status:!a?'新增':!b?'移除':a.sha===b.sha?'未变化':'内容变更'}
 })
 return {repo:owner+'/'+repo,baseline,candidate,changes}
}
const hex=/^[a-f0-9]{40}$/i
function pullPayload(value,number){
 if(!value||typeof value!=='object')return null
 if(value.number===number&&hex.test(value.baseSha||'')&&hex.test(value.headSha||''))return value
 for(const child of Object.values(value)){
  const data=pullPayload(child,number)
  if(data)return data
 }
 return null
}
export async function inspectPullRequest(value){
 let url
 try{url=new URL(value)}catch{throw Error('请填写完整的 GitHub PR 链接')}
 const path=/^\/([\w.-]+)\/([\w.-]+)\/pull\/([1-9]\d{0,9})\/?$/.exec(url.pathname)
 if(url.origin!=='https://github.com'||url.username||url.password||!path)throw Error('请填写 GitHub 的 PR 链接，例如 /pull/123')
 const [,owner,repo,num]=path
 const canonical=url.origin+url.pathname.replace(/\/$/,'')
 const response=await fetch(canonical,{redirect:'error',signal:AbortSignal.timeout(12000)})
 if(!response.ok)throw Error('GitHub PR 返回 HTTP '+response.status)
 const html=await response.text()
 let pr
 for(const match of html.matchAll(/<script\b[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)){
  try{pr=pullPayload(JSON.parse(match[1]),Number(num));if(pr)break}catch{}
 }
 if(!pr)throw Error('GitHub PR 未提供可识别的提交，请用两个 SHA 导入')
 const headOwner=pr.headRepositoryOwnerLogin||owner
 const headRepo=pr.headRepositoryName||repo
 if(![headOwner,headRepo].every(part=>typeof part==='string'&&/^[\w.-]+$/.test(part)))throw Error('GitHub PR 的来源仓库无法识别')
 const [baseline,candidate]=await Promise.all([snapshot(owner,repo,pr.baseSha),snapshot(headOwner,headRepo,pr.headSha)])
 return {url:canonical,title:String(pr.title||'').slice(0,200),...compare(owner,repo,baseline,candidate)}
}
