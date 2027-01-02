export function initUpdateClient({beforeRestart}){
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
   message(data.available?`새 버전 ${data.latest}을 받을 수 있습니다.`:'최신 버전입니다.');
   $('showUpdate').classList.toggle('update-available',data.available);
  }catch(error){message(error.message);}
  finally{checking=false;$('updateCheck').disabled=false;}
 }
 $('showUpdate').onclick=async()=>{
  $('updateDialog').showModal();
  try{
   const data=await read('/api/update/status');
   $('updateCurrent').textContent=data.current;
   $('updateRepository').textContent=data.repository;
   if(data.phase==='error'){message(data.message);return;}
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
