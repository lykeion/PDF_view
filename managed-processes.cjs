'use strict';
const childProcess=require('node:child_process');
const children=new Set();let closing=false;
function execFile(...args){
 if(closing)throw new Error('The viewer is closing.');
 const child=childProcess.execFile(...args);children.add(child);child.once('close',()=>children.delete(child));return child;
}
async function stopChildren(){
 closing=true;
 await Promise.all([...children].map(child=>new Promise(resolve=>{
  if(child.exitCode!==null||child.signalCode!==null){children.delete(child);resolve();return;}
  const timer=setTimeout(()=>{try{child.kill('SIGKILL');}catch{}resolve();},1800);
  child.once('close',()=>{clearTimeout(timer);resolve();});try{child.kill();}catch{clearTimeout(timer);resolve();}
 })));
}
function resumeChildren(){closing=false;}
module.exports={execFile,stopChildren,resumeChildren};
