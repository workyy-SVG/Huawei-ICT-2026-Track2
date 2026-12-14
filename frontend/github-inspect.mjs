import {createHash} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
const execute=promisify(execFile)
import {supportedFiles,parseRepository,compare,parsePullRequest,readPullRequest,pullHead} from './repository-comparison.mjs'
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
 const {owner,repo,before:base,after:head,origin}=parseRepository({repository,before,after,provider})
 let baseline,candidate
 try{[baseline,candidate]=await Promise.all([snapshot(owner,repo,base,origin),snapshot(owner,repo,head,origin)])}
 catch(err){if(/^(提交|仓库)/.test(err.message))throw err;throw Error('无法读取该平台的公开仓库或提交，请检查链接、提交编号和本机网络') }
 return compare(owner,repo,baseline,candidate)
}

export async function inspectPullRequest(value){
 const {owner,repo,num,canonical}=parsePullRequest(value)
 const response=await fetch(canonical,{redirect:'error',signal:AbortSignal.timeout(12000)})
 if(!response.ok)throw Error('GitHub PR 返回 HTTP '+response.status)
 const pr=readPullRequest(await response.text(),num)
 if(!pr)throw Error('GitHub PR 未提供可识别的提交，请用两个 SHA 导入')
 const {headOwner,headRepo}=pullHead(pr,owner,repo)
 const [baseline,candidate]=await Promise.all([snapshot(owner,repo,pr.baseSha),snapshot(headOwner,headRepo,pr.headSha)])
 return {url:canonical,title:String(pr.title||'').slice(0,200),...compare(owner,repo,baseline,candidate)}
}
