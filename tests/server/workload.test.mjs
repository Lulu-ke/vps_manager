import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createControl} from '../../server/control.mjs';
import {createWorkload,workloadCall,signature} from '../../server/workload.mjs';
import {openStore} from '../../server/store.mjs';

const work=resolve('.vps-manager');mkdirSync(work,{recursive:true});
const b64=value=>Buffer.from(value).toString('base64');

function fixtureFiles(){
 return [
  {path:'index.html',content:b64('<h1>static fixture</h1>')},
  {path:'assets/app.css',content:b64('body{color:#345}')},
 ];
}
function nodeFixture(main='server.js',port=8100,message='hello from the fixture'){
 const files=[{path:'package.json',content:b64(JSON.stringify({name:'fixture',main,scripts:{start:'node '+main}}))},{path:main,content:b64(`
const http=require('node:http');
const port=process.env.PORT||${port};
http.createServer((req,res)=>{res.setHeader('Content-Type','text/plain');res.setHeader('X-App','fixture');res.end(process.env.MESSAGE||'${message}');}).listen(port,'127.0.0.1');
`)}];
 return files;
}
function clientFor(control){
 let cookie='',csrf='';
 const url='http://127.0.0.1:'+control.server.address().port;
 const agent=new http.Agent({keepAlive:false});
 async function request(path,method='GET',body,extra={}){
  const response=await new Promise((resolve,reject)=>{
   const req=http.request(url+path,{method,agent,headers:{host:'95.211.164.33','x-forwarded-proto':'https',origin:'https://95.211.164.33','content-type':'application/json',...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...extra}},res=>{
    let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,headers:{get:name=>{const value=res.headers[name.toLowerCase()];return Array.isArray(value)?value[0]:value;}},text}));
   });req.on('error',reject);req.end(body===undefined?undefined:JSON.stringify(body));
  });
  let data;try{data=JSON.parse(response.text);}catch{data=response.text;}
  const fresh=response.headers.get('set-cookie');if(fresh)cookie=fresh.split(';')[0];
  if(data&&data.csrfToken)csrf=data.csrfToken;
  return {status:response.status,data,headers:response.headers};
 }
 return {request};
}
/** A real in-process workload agent for tests: real builds, real servers, real health checks, no systemd/nginx. */
async function testWorkload(workRoot){
 const nginxCalls=[],stopped=new Map(),started=[];
 const agent=createWorkload('workload-test-key-0123456789abcdef',{healthTimeout:45_000,
  workRoot,
  users:()=>process.getuid().toString(),
  unitWriter:()=>{},
  ctl:()=>{},
  nginxSync:values=>{nginxCalls.push(values);return {ok:true};},
  startProcess:(slug,unit)=>{
   const env={...process.env,PORT:String(unit.port)};
   for(const item of unit.env||[])env[item.key]=item.value;
   const child=spawn('/bin/sh',['-lc',unit.execStart],{cwd:unit.cwd,env,stdio:['ignore','pipe','pipe'],detached:true});
   child.stderr.on('data',c=>console.error('[proc-err]',String(c).slice(0,200)));
   started.push(slug);
   stopped.set(slug,()=>{try{process.kill(-child.pid,'SIGKILL');}catch{try{child.kill('SIGKILL');}catch{}}});
   return {pid:child.pid};
  },
 });
 const server=agent.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 const call=async(operation,payload)=>{
  const timestamp=String(Date.now()),nonce=randomBytes(16).toString('hex');
  const mac=signature('workload-test-key-0123456789abcdef','POST','/v1/'+operation,timestamp,nonce);
  const body=payload===undefined?Buffer.alloc(0):Buffer.from(Buffer.from(JSON.stringify(payload)).toString('base64'));
  return await new Promise((resolve,reject)=>{
   const request=http.request({host:'127.0.0.1',port:server.address().port,path:'/v1/'+operation,method:'POST',headers:{'x-agent-time':timestamp,'x-agent-nonce':nonce,'x-agent-mac':mac,'content-type':'application/json','content-length':body.length}},response=>{
    let text='';response.on('data',chunk=>text+=chunk);response.on('end',()=>{try{const parsed=JSON.parse(text);if(response.statusCode!==200)reject(new Error(parsed.message||'workload failed'));else resolve(parsed);}catch(error){reject(error);}});
   });request.on('error',reject);request.end(body);
  });
 };
 return {call,nginxCalls,started,close(){server.close();for(const stop of stopped.values())stop();}};
}

async function onboard(browser,control){
 await browser.request('/api/setup/claim','POST',{token:control.store.issueClaim()});
 await browser.request('/api/setup/owner','POST',{name:'Run one owner',email:'run1-owner@example.org',password:'Test-run1-secret-123!'});
 await browser.request('/api/setup/finish','POST',{});
}

async function waitFor(fn,label,timeout=30_000){
 const started=Date.now();
 while(Date.now()-started<timeout){
  if(fn())return;
  await new Promise(resolve=>setTimeout(resolve,150));
 }
 throw new Error('Timed out waiting: '+label);
}

test('static application deploys through UI API, materializes on disk and flips origin config',async()=>{
 const directory=mkdtempSync(join(work,'wl-')),workRoot=join(directory,'work');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const store=openStore(join(directory,'data'));
 const workload=await testWorkload(workRoot);
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:join(directory,'data'),staticDirectory:join(directory,'build'),workDirectory:workRoot,workload:{call:workload.call}},{store,agent:async()=>({connected:true})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  assert.equal((await browser.request('/api/applications')).status,401);
  await onboard(browser,control);
  const created=await browser.request('/api/applications','POST',{slug:'static-site',framework:'static',files:fixtureFiles()});
  assert.equal(created.status,202,JSON.stringify(created.data));
  assert.equal(created.data.port,8100);
  assert.equal(created.data.origin,'https://95.211.164.33:8100');
  await waitFor(()=>workload.nginxCalls.length>=2,'nginx sync after create');
  const detail=await browser.request('/api/applications/static-site');
  assert.equal(detail.status,200);
  assert.equal(detail.data.status,'live');
  assert.match(detail.data.currentRevision,/^\d{14}-[0-9a-f]{6}$/);
  const release=readFileSync(join(workRoot,'static-site','current','index.html'),'utf8');
  assert.match(release,/static fixture/);
  assert.ok(existsSync(join(workRoot,'static-site','current','assets/app.css')));
  const last=workload.nginxCalls.at(-1);
  assert.equal(last.servers[0].kind,'static');
  assert.equal(last.servers[0].root,join(workRoot,'static-site','current'));
  assert.equal(last.serverIP,'95.211.164.33');
  assert.equal((await browser.request('/api/applications','POST',{slug:'static-site',framework:'static',files:fixtureFiles()})).status,400,'duplicate slug must be rejected');
  assert.equal((await browser.request('/api/applications','POST',{slug:'../escape',framework:'static',files:fixtureFiles()})).status,400);
  assert.equal((await browser.request('/api/applications','POST',{slug:'traversal',framework:'static',files:[{path:'../../etc/passwd',content:'eA=='}]})).status,400);
 }finally{
  workload.close();
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});

test('node application builds, starts a real server, passes a real health check and serves its port',async()=>{
 const directory=mkdtempSync(join(work,'wl-node-')),workRoot=join(directory,'work');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const store=openStore(join(directory,'data'));
 const workload=await testWorkload(workRoot);
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:join(directory,'data'),staticDirectory:join(directory,'build'),workDirectory:workRoot,workload:{call:workload.call}},{store,agent:async()=>({connected:true})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  await onboard(browser,control);
  const created=await browser.request('/api/applications','POST',{slug:'node-app',framework:'node',env:[{key:'MESSAGE',value:'fixture-env-secret'}],files:nodeFixture()});
  assert.equal(created.status,202,JSON.stringify(created.data));
  await waitFor(()=>workload.started.includes('node-app'),'process start');
  await waitFor(()=>(control.store.one("SELECT status FROM applications WHERE slug='node-app'")||{}).status==='live','node app live');
  const detail=await browser.request('/api/applications/node-app');
  assert.equal(detail.data.envKeys.includes('MESSAGE'),true);
  assert.ok(!JSON.stringify(detail.data).includes('fixture-env-secret'),'environment values must never be listed');
  const log=(await browser.request('/api/applications/node-app/builds/'+detail.data.builds[0].job_id+'/log')).data.log;
  assert.ok(!log.includes('fixture-env-secret'),'build logs must redact environment values');
  // A real request to the app's own port proves it runs.
  const served=await new Promise((resolve,reject)=>{
   http.get({host:'127.0.0.1',port:8100,path:'/'},res=>{let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve({status:res.statusCode,text,appHeader:res.headers['x-app']}));}).on('error',reject);
  });
  assert.equal(served.status,200);
  assert.equal(served.text,'fixture-env-secret','the environment must reach the real process');
  assert.equal(served.appHeader,'fixture');
 }finally{
  workload.close();
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});

test('python application builds a real venv and serves its port',async()=>{
 const directory=mkdtempSync(join(work,'wl-py-')),workRoot=join(directory,'work');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const store=openStore(join(directory,'data'));
 const workload=await testWorkload(workRoot);
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:join(directory,'data'),staticDirectory:join(directory,'build'),workDirectory:workRoot,workload:{call:workload.call}},{store,agent:async()=>({connected:true})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  await onboard(browser,control);
  const files=[
   {path:'main.py',content:b64("import http.server,os\nclass H(http.server.BaseHTTPRequestHandler):\n def do_GET(self):\n  self.send_response(200);self.send_header('Content-Type','text/plain');self.end_headers();self.wfile.write(b'python fixture '+os.environ.get('MESSAGE','').encode())\n def log_message(self,*args):pass\nhttp.server.HTTPServer(('127.0.0.1',int(os.environ.get('PORT','8100'))),H).serve_forever()")},
  ];
  const created=await browser.request('/api/applications','POST',{slug:'py-app',framework:'python',startCmd:'python3 main.py',env:[{key:'MESSAGE',value:'with-env'}],files});
  assert.equal(created.status,202,JSON.stringify(created.data));
  await waitFor(()=>(control.store.one("SELECT status FROM applications WHERE slug='py-app'")||{}).status==='live','python app live',60_000);
  const served=await new Promise((resolve,reject)=>{http.get({host:'127.0.0.1',port:8100,path:'/'},res=>{let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve(text));}).on('error',reject);});
  assert.equal(served,'python fixture with-env');
 }finally{
  workload.close();
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});

test('failed build keeps the previous release live and records the failure',async()=>{
 const directory=mkdtempSync(join(work,'wl-fail-')),workRoot=join(directory,'work');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const store=openStore(join(directory,'data'));
 const workload=await testWorkload(workRoot);
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:join(directory,'data'),staticDirectory:join(directory,'build'),workDirectory:workRoot,workload:{call:workload.call}},{store,agent:async()=>({connected:true})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  await onboard(browser,control);
  await browser.request('/api/applications','POST',{slug:'site',framework:'static',files:fixtureFiles()});
  await waitFor(()=>(control.store.one("SELECT status FROM applications WHERE slug='site'")||{}).status==='live','first deploy live');
  const good=(await browser.request('/api/applications/site')).data.currentRevision;
  const failing=await browser.request('/api/applications','POST',{slug:'site2',framework:'node',files:[{path:'package.json',content:b64(JSON.stringify({name:'broken',scripts:{start:'node missing.js'}}))}]});
  assert.equal(failing.status,202);
  await waitFor(()=>(control.store.one("SELECT status FROM applications WHERE slug='site2'")||{}).status==='failed','failed app recorded',75_000);
  const detail=await browser.request('/api/applications/site2');
  assert.equal(detail.data.currentRevision,null);
  assert.equal(detail.data.builds[0].state,'failed');
  assert.ok(detail.data.builds[0].error.length>0);
  const stillGood=await browser.request('/api/applications/site');
  assert.equal(stillGood.data.currentRevision,good,'the healthy application must be untouched');
 }finally{
  workload.close();
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});

test('redeploy creates a second release and rollback restores the prior release on disk',async()=>{
 const directory=mkdtempSync(join(work,'wl-rb-')),workRoot=join(directory,'work');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const store=openStore(join(directory,'data'));
 const workload=await testWorkload(workRoot);
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:join(directory,'data'),staticDirectory:join(directory,'build'),workDirectory:workRoot,workload:{call:workload.call}},{store,agent:async()=>({connected:true})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  await onboard(browser,control);
  await browser.request('/api/applications','POST',{slug:'rb',framework:'static',files:fixtureFiles()});
  await waitFor(()=>(control.store.one("SELECT status FROM applications WHERE slug='rb'")||{}).status==='live','v1 live');
  const v1=(await browser.request('/api/applications/rb')).data.currentRevision;
  assert.match(readFileSync(join(workRoot,'rb','current','index.html'),'utf8'),/static fixture/);
  const v2=await browser.request('/api/applications/rb/redeploy','POST',{framework:'static',files:[{path:'index.html',content:b64('<h1>version two</h1>')}]});
  assert.equal(v2.status,202,JSON.stringify(v2.data));
  await waitFor(()=>(control.store.one("SELECT status,current_revision AS currentRevision FROM applications WHERE slug='rb'")||{}).currentRevision===v2.data.revision,'v2 promoted');
  assert.match(readFileSync(join(workRoot,'rb','current','index.html'),'utf8'),/version two/);
  const rolled=await browser.request('/api/applications/rb/rollback','POST',{revision:v1});
  assert.equal(rolled.status,200,JSON.stringify(rolled.data));
  assert.match(readFileSync(join(workRoot,'rb','current','index.html'),'utf8'),/static fixture/,'rollback must restore the prior release bytes');
  assert.equal((await browser.request('/api/applications/rb/rollback','POST',{revision:'20991231235959-deadbe'})).status,500,'unknown release must be refused');
 }finally{
  workload.close();
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});
