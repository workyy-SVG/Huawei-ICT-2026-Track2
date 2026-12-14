import {spawnSync} from 'node:child_process'
import {existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

const directory=join(process.env.LOCALAPPDATA||'','UpgradeSentinel','credentials')
const operations={
 encrypt:"$s=ConvertTo-SecureString ([Console]::In.ReadToEnd()) -AsPlainText -Force; [Console]::Write((ConvertFrom-SecureString $s))",
 decrypt:"$s=ConvertTo-SecureString ([Console]::In.ReadToEnd()); $p=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try{[Console]::Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p))}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p)}"
}
function protect(operation,input){
 const result=spawnSync('pwsh.exe',['-NoProfile','-NonInteractive','-Command',
  "$ErrorActionPreference='Stop'; [Console]::InputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); "+operations[operation]],
  {input,encoding:'utf8',windowsHide:true,timeout:15000})
 if(result.status!==0||!result.stdout)throw Error('Windows 本机凭据存储不可用')
 return result.stdout
}
function path(kind){
 if(!['obs','mcp'].includes(kind))throw Error('Unknown credential type')
 return join(directory,kind+'.dpapi')
}
export function loadCredential(kind){
 const file=path(kind)
 return existsSync(file)?JSON.parse(protect('decrypt',readFileSync(file,'utf8'))):null
}
export function saveCredential(kind,value){
 const file=path(kind),encrypted=protect('encrypt',JSON.stringify(value))
 mkdirSync(directory,{recursive:true})
 const temporary=file+'.'+randomUUID()
 writeFileSync(temporary,encrypted,{flag:'wx'})
 renameSync(temporary,file)
}
