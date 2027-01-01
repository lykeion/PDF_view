'use strict';
const path=require('node:path');
const fs=require('node:fs');
const {spawn}=require('node:child_process');
const {stopChildren,resumeChildren}=require('./managed-processes.cjs');
let active=null;
function attachViewerLifecycle(server,{root=__dirname,profileRoot=path.join(root,'.browser-profile'),enabled=true,guardian=process.platform==='win32',graceMs=2200,startupMs=90000,exit=()=>process.exit(process.exitCode||0)}={}){
 const clients=new Set(),sockets=new Set();let idleTimer,startupTimer,closing=false,updating=false,guard=null,releaseWaiter=null,guardianReady=false;
 const controller={handle,shutdown,prepareUpdate,stats:()=>({enabled,clients:clients.size,closing,updating,guardianPid:guard?.pid||null,guardianReady})};
 if(enabled)active=controller;
 server.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));});
 function armIdle(){if(!enabled||closing||updating||clients.size)return;clearTimeout(idleTimer);idleTimer=setTimeout(()=>void shutdown('last-window-closed'),graceMs);}
 function handle(req,res,url){
  if(url.pathname!=='/api/viewer/session')return false;
  if(!enabled){req.resume();res.writeHead(204,{'Cache-Control':'no-store'});res.end();return true;}
  if(req.method!=='GET'||closing){req.resume();res.writeHead(503);res.end();return true;}
  clearTimeout(idleTimer);clearTimeout(startupTimer);
  res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-store','Connection':'keep-alive','X-Accel-Buffering':'no'});res.write('retry: 500\ndata: ready\n\n');
  clients.add(res);const keepalive=setInterval(()=>{if(!res.destroyed)res.write(': alive\n\n');},15000);
  res.once('close',()=>{clearInterval(keepalive);clients.delete(res);armIdle();});return true;
 }
 function startGuardian(){
  if(!guardian||!enabled||closing)return;
  fs.mkdirSync(profileRoot,{recursive:true});
  fs.writeFileSync(path.join(profileRoot,'lifetime-owner.json'),JSON.stringify({pid:process.pid}));
  const powershell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const args=['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'viewer-lifetime.ps1'),'-ServerPid',String(process.pid),'-Root',root,'-ProfileRoot',profileRoot];
  if(path.resolve(profileRoot).toLowerCase()===path.join(root,'.browser-profile').toLowerCase())args.push('-TrackLaunchers');
  const child=spawn(powershell,args,{windowsHide:true,stdio:['pipe','pipe','pipe']});guard=child;guardianReady=false;let buffer='';
  child.stdin.on('error',()=>{});child.stderr.on('data',chunk=>console.error('Viewer process monitor:',chunk.toString().trim()));
  child.stdout.on('data',chunk=>{buffer+=chunk;let index;while((index=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,index).trim();buffer=buffer.slice(index+1);try{const event=JSON.parse(line);if(event.event==='ready')guardianReady=true;if(event.event==='closed')armIdle();if(event.event==='released'&&releaseWaiter){releaseWaiter(true);releaseWaiter=null;}}catch{}}});
  child.once('error',()=>{if(!closing&&!updating)void shutdown('guardian-failed');});
  child.once('exit',()=>{if(guard===child)guard=null;if(releaseWaiter){releaseWaiter(false);releaseWaiter=null;}if(!closing&&!updating)void shutdown('guardian-ended');});
 }
 async function stopGuardian(release=false){
  const child=guard;if(!child)return;
  let confirmed=false;
  await new Promise(resolve=>{const timer=setTimeout(()=>{if(!release)try{child.kill();}catch{}resolve();},3500);const finish=()=>{clearTimeout(timer);resolve();};if(release)releaseWaiter=okay=>{confirmed=okay;finish();};else child.once('exit',finish);try{child.stdin.write(release?'release\n':'close\n');}catch{finish();}});
  if(release&&!confirmed)throw new Error('Unable to transfer the viewer process scope for updating.');
 }
 async function prepareUpdate(){
  if(!enabled)return()=>{};if(closing)throw new Error('The viewer is closing.');
  updating=true;clearTimeout(idleTimer);clearTimeout(startupTimer);try{await stopChildren();await stopGuardian(true);}catch(error){updating=false;resumeChildren();if(!guard)startGuardian();armIdle();throw error;}
  return()=>{updating=false;resumeChildren();startGuardian();armIdle();};
 }
 async function shutdown(reason){
  if(closing||updating)return;closing=true;clearTimeout(idleTimer);clearTimeout(startupTimer);if(active===controller)active=null;
  for(const client of clients)client.end();
  const hardStop=setTimeout(()=>{for(const socket of sockets)socket.destroy();try{guard?.kill();}catch{}exit(reason);},6000);
  const closed=new Promise(resolve=>{server.close(resolve);server.closeIdleConnections?.();setTimeout(()=>{for(const socket of sockets)socket.destroy();resolve();},1700).unref();});
  await stopChildren();await Promise.all([closed,stopGuardian()]);clearTimeout(hardStop);
  try{const file=path.join(profileRoot,'lifetime-owner.json');if(JSON.parse(fs.readFileSync(file,'utf8')).pid===process.pid)fs.unlinkSync(file);}catch{}
  exit(reason);
 }
 if(enabled)server.once('listening',()=>{startGuardian();startupTimer=setTimeout(()=>{if(!clients.size&&!updating)void shutdown('startup-without-viewer');},startupMs);});
 return controller;
}
async function prepareViewerUpdate(){return active?active.prepareUpdate():()=>{};}
module.exports={attachViewerLifecycle,prepareViewerUpdate};
