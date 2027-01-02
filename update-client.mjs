function initBookUpdates({toast,reloadLibrary}) {
 const $=id=>document.getElementById(id);
 const dialog=$('updateDialog'),message=$('textbookStatus'),meter=$('textbookProgress');
 const controls=['textbookCheck','textbookConnect','textbookLogin','textbookForget'];
 let active=false,autoAttempted=false,lastReload=0;
 const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 async function request(action,token) {
  const url='/api/textbooks/'+action;
  const response=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(7000),...(action==='status'?{}:
   {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(token?{token}:{})})});
  if(!response.ok)throw Error('교재를 확인하지 못했습니다.');
  return response.json();
 }
 function show(data){
  message.textContent=data.message;
  meter.hidden=!(data.phase==='busy'&&data.totalBytes>0);
  if(!meter.hidden){meter.max=data.totalBytes;meter.value=data.bytes;}
  $('showUpdate').classList.toggle('books-pending',data.phase==='busy'||data.phase==='auth'||data.phase==='error');
  if(data.phase==='auth')$('textbookAccess').open=true;
 }
 async function start(action='sync',token){
  if(active||action==='auto'&&autoAttempted)return;
  active=true;autoAttempted=true;
  for(const id of controls)$(id).disabled=true;
  try{
   let result=await request(action,token);token='';
   show(result);
   while(result.phase==='busy'){
    await sleep(850);
    result=await request('status');
    show(result);
   }
   if(result.phase==='complete'&&(action==='connect'||action==='login'))$('textbookAccess').open=false;
   if(result.downloaded&&result.run!==lastReload){
    lastReload=result.run;
    await reloadLibrary();
    if(!dialog.open)toast(result.message);
   }
   if(!dialog.open&&result.phase==='auth')toast('새 교재를 받으려면 책장 → 업데이트에서 GitHub에 연결하세요.');
   if(!dialog.open&&result.phase==='error')toast('교재를 모두 받지 못했습니다. 책장 → 업데이트에서 다시 확인하세요.');
  }catch{
   message.textContent='교재 서버에 연결하지 못했습니다. 다시 확인하세요.';
   meter.hidden=true;
  }finally{
   for(const id of controls)$(id).disabled=false;
   active=false;
  }
 }
 $('textbookCheck').onclick=()=>void start();
 $('textbookLogin').onclick=()=>void start('login');
 $('textbookForget').onclick=()=>void start('forget');
 $('textbookConnect').onclick=()=>{
  const input=$('textbookToken'),token=input.value.trim();
  input.value='';
  if(!token){input.focus();return;}
  void start('connect',token);
 };
 dialog.addEventListener('close',()=>{$('textbookToken').value='';});
 // Old viewer releases reload this page after replacing the app. A changed
 // version bypasses the recent-check cache, even if the app is already up to date.
 setTimeout(()=>{if(!dialog.open)void start('auto');},5500);
 return start;
}

export function initUpdateClient({beforeRestart,toast,reloadLibrary}){
 const syncBooks=initBookUpdates({toast,reloadLibrary});
 const $=id=>document.getElementById(id);
 let busy=false,checking=false;
 const message=text=>$('updateStatus').textContent=text;
 const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 async function request(action){
  const response=await fetch('/api/update/'+action,{method:'POST'});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||'업데이트를 확인하지 못했습니다.');
  return data;
 }
 async function read(url){
  const response=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(3000)});
  if(!response.ok)throw new Error('서버 응답 오류');
  return response.json();
 }
 async function check(){
  if(busy||checking)return;
  checking=true;
  $('updateCheck').disabled=$('updateInstall').disabled=true;
  message('업데이트 확인 중…');
  try{
   const data=await request('check');
   $('updateCurrent').textContent=data.current;
   $('updateInstall').disabled=!data.available;
   if(!data.available)void syncBooks();
   else if($('textbookProgress').hidden)$('textbookStatus').textContent='새 버전이 열리면 교재를 자동으로 확인합니다.';
   message(data.available?`새 버전 ${data.latest}을 받을 수 있습니다.`:'최신 버전입니다.');
   $('showUpdate').classList.toggle('update-available',data.available);
  }catch(error){message(error.message);void syncBooks();}
  finally{checking=false;$('updateCheck').disabled=false;}
 }
 $('showUpdate').onclick=async()=>{
  $('updateDialog').showModal();
  try{
   const data=await read('/api/update/status');
   $('updateCurrent').textContent=data.current;
   $('updateRepository').textContent=data.repository;
   if(data.phase==='error'){message(data.message);void syncBooks();return;}
  }catch{}
  await check();
 };
 $('updateClose').onclick=()=>{if(!busy)$('updateDialog').close();};
 $('updateDialog').addEventListener('cancel',event=>{event.stopPropagation();if(busy)event.preventDefault();});
 $('updateCheck').onclick=check;
 $('updateInstall').onclick=async()=>{
  if(busy||checking)return;
  busy=true;
  for(const id of ['updateInstall','updateCheck','updateClose'])$(id).disabled=true;
  let downloading=true;
  const timer=setInterval(async()=>{
   try{
    const data=await read('/api/update/status');
    if(downloading&&data.message)message(data.message);
   }catch{}
  },1000);
  try{
   beforeRestart();
   message('업데이트를 다운로드하고 검증합니다…');
   const result=await request('install');
   downloading=false;
   clearInterval(timer);
   if(!result.scheduled){message('최신 버전입니다.');return;}
   message('프로그램을 다시 시작합니다. 이 창을 닫지 말고 기다려 주세요.');
   const deadline=Date.now()+75000;
   while(Date.now()<deadline){
    await sleep(750);
    try{
     const status=await read('/api/update/status');
     if(status.current===result.version){location.reload();return;}
     if(status.phase==='error'){message(status.message);return;}
    }catch{}
   }
   message('새 버전 실행을 확인하지 못했습니다. [다시 확인]을 누르세요. 연결되지 않으면 뷰어를 닫고 최신 설치 파일로 덮어 설치해 주세요.');
  }catch(error){message(error.message);}
  finally{
   downloading=false;clearInterval(timer);busy=false;
   $('updateCheck').disabled=$('updateClose').disabled=false;
  }
 };
 setTimeout(async()=>{
  if(busy||checking)return;
  try{
   const data=await request('check');
   if(data.available){$('showUpdate').classList.add('update-available');$('showUpdate').title=`새 버전 ${data.latest}`;}
  }catch{}
 },5000);
}
