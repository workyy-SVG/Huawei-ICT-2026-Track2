const names=new Set(['package.json','package-lock.json','npm-shrinkwrap.json','pnpm-lock.yaml','yarn.lock','bun.lock',
 'eslint.config.js','eslint.config.cjs','eslint.config.mjs','eslint.config.ts','eslint.config.cts','eslint.config.mts',
 '.eslintrc','.eslintrc.js','.eslintrc.cjs','.eslintrc.json','.eslintrc.yml','.eslintrc.yaml','.eslintignore'])
type ProjectFile={name:string,sha:string}
async function snapshot(set:File[],label:string){
 if(!set.some(file=>file.name==='package.json'))throw Error(label+'需要选择 package.json')
 const entries=new Map<string,string>()
 let size=0
 for(const file of set){
  if(!names.has(file.name))throw Error('不支持的项目文件：'+file.name)
  if(entries.has(file.name))throw Error('同一版本请选择一份 '+file.name)
  size+=file.size
  if(size>10*1024*1024)throw Error('每个版本的文件总大小最多 10 MB')
  entries.set(file.name,await file.text())
 }
 let pkg
 try{pkg=JSON.parse(entries.get('package.json')!.replace(/^\uFEFF/,''))}catch{throw Error(label+'的 package.json 格式无效')}
 if(!pkg||typeof pkg!=='object'||Array.isArray(pkg))throw Error(label+'的 package.json 必须是 JSON 对象')
 if(pkg.eslintConfig)entries.set('package.json 内嵌 eslintConfig',JSON.stringify(pkg.eslintConfig))
 const files:ProjectFile[]=await Promise.all([...entries].map(async ([name,body])=>{
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body))
  return {name,sha:[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('')}
 }))
 const string=(value:unknown)=>typeof value==='string'?value:undefined
 return {revision:label+'本机文件',name:string(pkg.name),version:string(pkg.version),eslint:string(pkg.devDependencies?.eslint??pkg.dependencies?.eslint)||null,files}
}
export async function compareProjectFiles(before:File[],after:File[]){
 const [baseline,candidate]=await Promise.all([snapshot(before,'升级前'),snapshot(after,'升级后')])
 const filenames=[...new Set([...baseline.files,...candidate.files].map(file=>file.name))]
 const changes=filenames.map(name=>{
  const a=baseline.files.find(file=>file.name===name),b=candidate.files.find(file=>file.name===name)
  return {name,status:!a?'新增':!b?'移除':a.sha===b.sha?'未变化':'内容变更'}
 })
 return {repo:candidate.name||baseline.name||'本机项目',baseline,candidate,changes}
}
