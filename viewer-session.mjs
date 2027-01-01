// A live connection survives backgrounding/minimizing and closes with the page.
// No unload request is used: refreshes and multiple windows keep their server.
const connection=new EventSource('/api/viewer/session');
window.addEventListener('pagehide',event=>{if(!event.persisted)connection.close();});
