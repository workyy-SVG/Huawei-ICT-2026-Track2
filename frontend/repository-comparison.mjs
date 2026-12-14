const configFiles=['eslint.config.js','eslint.config.mjs','eslint.config.cjs','eslint.config.ts','.eslintrc','.eslintrc.js','.eslintrc.cjs','.eslintrc.json','.eslintrc.yml','.eslintrc.yaml']
export const supportedFiles=[...configFiles,'package-lock.json','pnpm-lock.yaml','yarn.lock']
export const sha=/^[a-f0-9]{40}$/i

export function parseRepository({repository,before,after,provider}={}){
 if(typeof repository!=='string'||typeof before!=='string'||typeof after!=='string'||!sha.test(before)||!sha.test(after)||before.toLowerCase()===after.toLowerCase())throw Error('请填写公开仓库和两个不同的完整 40 位提交 SHA')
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
 return {owner,repo,before:before.toLowerCase(),after:after.toLowerCase(),origin:url.origin,hostname:url.hostname}
}

export function compare(owner,repo,baseline,candidate){
 const names=[...new Set([...baseline.files,...candidate.files].map(f=>f.name))]
 const changes=names.map(name=>{
  const a=baseline.files.find(f=>f.name===name),b=candidate.files.find(f=>f.name===name)
  return {name,status:!a?'新增':!b?'移除':a.sha===b.sha?'未变化':'内容变更'}
 })
 return {repo:owner+'/'+repo,baseline,candidate,changes}
}
function pullPayload(value,number){
 if(!value||typeof value!=='object')return null
 if(value.number===number&&sha.test(value.baseSha||'')&&sha.test(value.headSha||''))return value
 for(const child of Object.values(value)){
  const data=pullPayload(child,number)
  if(data)return data
 }
 return null
}
export function parsePullRequest(value){
 let url
 try{url=new URL(value)}catch{throw Error('请填写完整的 GitHub PR 链接')}
 const path=/^\/([\w.-]+)\/([\w.-]+)\/pull\/([1-9]\d{0,9})\/?$/.exec(url.pathname)
 if(url.origin!=='https://github.com'||url.username||url.password||!path)throw Error('请填写 GitHub 的 PR 链接，例如 /pull/123')
 const [,owner,repo,num]=path
 const canonical=url.origin+url.pathname.replace(/\/$/,'')
 return {owner,repo,num,canonical}
}

export function readPullRequest(html,number){
 let pr
 for(const match of html.matchAll(/<script\b[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)){
  try{pr=pullPayload(JSON.parse(match[1]),Number(number));if(pr)break}catch{}
 }
 return pr
}

export function pullHead(pr,owner,repo){
 const headOwner=pr.headRepositoryOwnerLogin||owner
 const headRepo=pr.headRepositoryName||repo
 if(![headOwner,headRepo].every(part=>typeof part==='string'&&/^[\w.-]+$/.test(part)&&!['.','..','-'].includes(part)))throw Error('GitHub PR 的来源仓库无法识别')
 return {headOwner,headRepo}
}
