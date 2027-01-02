'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {syncLibrary,LibraryError}=require('./library-sync.cjs');
const {getLibrary,tokenStore,gitSession,AccessError}=require('./library-github.cjs');
const version=require('./app-release.json').version;
const mb=n=>Math.round(n/1048576).toLocaleString('ko-KR');
const origins=new Set(['http://127.0.0.1:43187','http://localhost:43187']);

function createBookUpdates({root,existing,refresh,fetchLibrary=getLibrary,store=tokenStore(root),login=gitSession}) {
  let current=null, lastAttempt=0, counter=0;
  let status={phase:'idle',message:'유관사 · 경영 · NCS 교재를 확인할 수 있습니다.'};
  const marker=path.join(root,'.books-checked.json');
  async function ready(){
    await fs.mkdir(root,{recursive:true});
    const s=await fs.lstat(root);
    if(!s.isDirectory()||s.isSymbolicLink())throw new AccessError('교재 폴더를 확인하세요.','DIRECTORY');
  }
  async function recent(){
    try{
      const stat=await fs.lstat(marker);
      if(!stat.isFile()||stat.size>1024)return false;
      const saved=JSON.parse(await fs.readFile(marker,'utf8'));
      const age=Date.now()-saved.at;
      return saved.version===version&&age>=0&&age<6*3600000;
    }catch{return false;}
  }
  async function markChecked(){
    const temp=marker+'.'+require('node:crypto').randomUUID();
    try{
      await fs.writeFile(temp,JSON.stringify({version,at:Date.now()}),{flag:'wx'});
      await fs.rename(temp,marker);
    }finally{await fs.unlink(temp).catch(()=>{});}
  }
  function progress({done,total,downloaded,bytes,totalBytes}){
    const message=totalBytes==null?'PC에 있는 교재와 비교 중…':
      totalBytes?'교재 '+done+'/'+total+'개 · '+mb(bytes)+' / '+mb(totalBytes)+' MiB 받는 중…':'교재 확인을 마무리하고 있습니다…';
    Object.assign(status,{done,total,downloaded,bytes,totalBytes,message});
  }
  async function run(action,token){
    let changed=false;
    try{
      await ready();
      if(action==='auto'&&await recent()){
        status={phase:'complete',message:'최근 교재 확인을 마쳤습니다.',downloaded:0};
        return;
      }
      lastAttempt=Date.now();
      if(action==='forget'){
        await store.remove();
        await fs.unlink(marker).catch(()=>{});
        status={phase:'idle',message:'뷰어에 저장한 토큰을 지웠습니다. PC의 Git 로그인은 유지됩니다.'};
        return;
      }
      if(action==='connect'&&!/^github_pat_[a-zA-Z0-9_]{20,240}$/.test(token))throw new AccessError('GitHub의 Fine-grained 토큰을 입력하세요.');
      const access=action==='connect'?token:action==='login'?await login(true):await store.read();
      if(action==='login'&&!access)throw new AccessError('Git 로그인을 확인할 수 없습니다. Git for Windows가 없으면 아래 읽기 전용 토큰을 사용하세요.');
      const {manifest,openAsset}=await fetchLibrary(access);
      if(action==='connect')await store.save(access);
      if(action==='login')await store.remove();
      status.message='기존 교재를 확인하고 있습니다…';
      const result=await syncLibrary({root,manifest,openAsset,existing:await existing(),progress});
      changed=result.downloaded>0;
      if(changed)await refresh();
      if(!result.conflicts)await markChecked().catch(()=>{});
      let message=result.downloaded?'새 교재 '+result.downloaded+'개를 책장에 추가했습니다.':'교재 '+result.skipped+'개가 모두 최신입니다.';
      if(result.conflicts)message='교재 '+result.downloaded+'개를 받았습니다. 이름이 같은 로컬 파일 '+result.conflicts+'개는 보존했습니다.';
      status={phase:'complete',message,...result,run:counter,total:manifest.files.length};
    }catch(e){
      if(status.downloaded&&!changed)await refresh().catch(()=>{});
      const message=e instanceof AccessError||e instanceof LibraryError?e.message:'교재 확인에 실패했습니다. 인터넷 연결을 확인하고 다시 시도하세요.';
      status={phase:e.code==='LIBRARY_AUTH'?'auth':'error',message,downloaded:status.downloaded||0,run:counter};
    }
  }
  function start(action,token){
    if(current||action==='auto'&&Date.now()-lastAttempt<60000)return;
    status={phase:'busy',run:++counter,message:action==='login'?'GitHub 로그인 창을 확인하세요…':'비공개 교재 목록을 확인하고 있습니다…'};
    current=run(action,token).finally(()=>{current=null;});
  }
  async function handler(req,res,url){
    const prefix='/api/textbooks/';
    if(!url.pathname.startsWith(prefix))return false;
    const reply=(code,value)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));return true;};
    const action=url.pathname.slice(prefix.length);
    if(action==='status'&&req.method==='GET')return reply(200,status);
    if(req.method!=='POST'||!origins.has(req.headers.origin)||!req.headers['content-type']?.startsWith('application/json')){
      req.resume();return reply(403,{error:'잘못된 교재 요청입니다.'});
    }
    if(!['auto','sync','connect','login','forget'].includes(action)){req.resume();return reply(404,{error:'잘못된 작업입니다.'});}
    let token='';
    if(action==='connect'){
      let body='';
      for await(const chunk of req){body+=chunk;if(body.length>512)return reply(400,{error:'잘못된 입력입니다.'});}
      try{token=JSON.parse(body).token;}catch{return reply(400,{error:'잘못된 입력입니다.'});}
      if(typeof token!=='string')return reply(400,{error:'잘못된 입력입니다.'});
    }else req.resume();
    start(action,token);
    return reply(200,status);
  }
  return {handler,start,status:()=>({...status}),wait:()=>current};
}
module.exports={createBookUpdates};
