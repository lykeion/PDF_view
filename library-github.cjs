'use strict';
const path=require('node:path');
const fs=require('node:fs/promises');
const {spawn}=require('node:child_process');
const {createHash,randomUUID}=require('node:crypto');
const repo='lykeion/pdf-personal-library';
const origin='https://api.github.com/repos/'+repo;
const authorizedHosts=new Set(['release-assets.githubusercontent.com','objects.githubusercontent.com']);
const hash=b=>createHash('sha256').update(b).digest('hex');
class AccessError extends Error {
  constructor(message,code='LIBRARY_AUTH'){super(message);this.code=code;}
}
const authError=()=>new AccessError('교재 저장소를 읽을 수 없습니다. GitHub 연결과 접근 권한을 확인하세요.');
const badRelease=()=>new AccessError('교재 목록과 GitHub 파일 정보가 일치하지 않습니다. 잠시 후 다시 확인하세요.','LIBRARY_DATA');

function invoke(file,args,input,interactive=false) {
  return new Promise(resolve=>{
    const child=spawn(file,args,{cwd:process.env.SystemRoot,windowsHide:true,stdio:['pipe','pipe','ignore'],
      env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:interactive?'always':'never'},
      timeout:interactive?180000:18000});
    let data='';
    child.on('error',()=>resolve(''));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk=>{if(data.length<100000)data+=chunk;});
    child.stdin.on('error',()=>{});
    child.stdin.end(input);
    child.on('close',code=>resolve(code===0?data.trim():''));
  });
}
// Use an existing Git for Windows sign-in without opening a login window at launch.
async function gitSession(interactive=false) {
  const data=await invoke('git.exe',['-c','credential.interactive='+(interactive?'true':'never'),'credential','fill'],
    'protocol=https\nhost=github.com\npath='+repo+'.git\n\n',interactive);
  return data.split(/\r?\n/).find(v=>v.startsWith('password='))?.slice(9)||'';
}
// Optional fallback for PCs without Git. Pass data through stdin, never through command arguments.
async function protect(value,decode=false) {
  const head='Add-Type -AssemblyName System.Security; $v=[Console]::In.ReadToEnd(); $scope=[Security.Cryptography.DataProtectionScope]::CurrentUser; ';
  const cmd=decode
    ? '[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($v),$null,$scope))'
    : '[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($v),$null,$scope))';
  const result=await invoke(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
    ['-NoLogo','-NoProfile','-NonInteractive','-Command',head+cmd],value);
  if(!result)throw new AccessError('이 Windows 계정에서 연결 정보를 열 수 없습니다. 다시 연결하세요.');
  return result;
}
async function regular(file) {
  const s=await fs.lstat(file).catch(error=>{if(error.code!=='ENOENT')throw error;});
  if(!s)return false;
  if(!s.isFile()||s.isSymbolicLink()||s.size>16000)throw new AccessError('저장된 연결 정보를 확인할 수 없습니다.');
  return true;
}
function tokenStore(root){
  const file=path.join(root,'.library-access.dat');
  return {
    async read(){return await regular(file)?protect(await fs.readFile(file,'ascii'),true):gitSession();},
    async save(token){
      await regular(file);
      const temp=path.join(root,'.access-'+randomUUID()+'.tmp');
      try{await fs.writeFile(temp,await protect(token),{flag:'wx'});await fs.rename(temp,file);}
      finally{await fs.unlink(temp).catch(()=>{});}
    },
    async remove(){if(await regular(file))await fs.unlink(file);}
  };
}
async function buffer(response,limit) {
  const chunks=[];let size=0;
  for await(const chunk of response.body){
    size+=chunk.length;if(size>limit)throw badRelease();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function getLibrary(token,request=fetch) {
  if(!token)throw new AccessError('처음 한 번 GitHub에 연결하면 새 교재를 자동으로 받습니다.');
  async function github(route,binary=false) {
    const signal=AbortSignal.timeout(binary?600000:25000);
    const accept=binary?'application/octet-stream':'application/vnd.github+json';
    let response=await request(origin+route,{redirect:'manual',signal,headers:{'User-Agent':'PDFViewer-Books',Accept:accept,Authorization:'Bearer '+token}});
    if([401,403,404].includes(response.status))throw authError();
    if(binary&&[301,302,303,307,308].includes(response.status)){
      const url=new URL(response.headers.get('location'));
      if(url.protocol!=='https:'||!authorizedHosts.has(url.hostname)||url.username||url.password||url.port)throw badRelease();
      // Signed file URLs do not need the GitHub API credential.
      response=await request(url,{redirect:'error',signal,headers:{Accept:accept}});
    }
    if(response.status!==200)throw new AccessError('GitHub에서 교재를 불러오지 못했습니다. 다시 시도하세요.','NETWORK');
    return response;
  }
  const json=async route=>JSON.parse((await buffer(await github(route),4000000)).toString('utf8'));
  const repository=await json('');
  if(repository.private!==true||repository.full_name!==repo)throw authError();
  const latest=await json('/releases/latest');
  if(!Number.isSafeInteger(latest.id)||latest.draft||latest.prerelease)throw badRelease();
  const assets=new Map();
  for(let page=1;page<=101;page++){
    const list=await json('/releases/'+latest.id+'/assets?per_page=100&page='+page);
    if(!Array.isArray(list))throw badRelease();
    for(const a of list){
      if(!Number.isSafeInteger(a.id)||assets.has(a.name)||a.state!=='uploaded')throw badRelease();
      assets.set(a.name,a);
    }
    if(list.length<100)break;
  }
  const meta=assets.get('Library.json');
  if(!meta||meta.size>2000000)throw badRelease();
  const get=async asset=>github('/releases/assets/'+asset.id,true);
  const data=await buffer(await get(meta),2000000);
  if(data.length!==meta.size||meta.digest!=='sha256:'+hash(data))throw badRelease();
  const manifest=JSON.parse(data.toString('utf8'));
  if(!Array.isArray(manifest?.files)||!manifest.files.length)throw badRelease();
  for(const file of manifest.files){
    const a=assets.get(file.asset);
    if(!a||a.size!==file.size||a.digest!=='sha256:'+file.sha256)throw badRelease();
  }
  return {manifest,openAsset:async file=>(await get(assets.get(file.asset))).body};
}
module.exports={getLibrary,tokenStore,gitSession,AccessError};
