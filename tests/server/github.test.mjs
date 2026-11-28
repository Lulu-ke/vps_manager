import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {execSync,spawn,spawnSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import http from 'node:http';
import {createHmac,randomBytes} from 'node:crypto';
import {createControl} from '../../server/control.mjs';
import {createWorkload,signature} from '../../server/workload.mjs';
import {openStore} from '../../server/store.mjs';

const work=resolve('.vps-manager');mkdirSync(work,{recursive:true});
const b64=value=>Buffer.from(value).toString('base64');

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
 return {request,cookieJar:()=>cookie};
}
async function testWorkload(workRoot){
 const running=new Map();
 const agent=createWorkload('github-test-key-0123456789abcdef',{
  workRoot,
  users:()=>process.getuid().toString(),
  unitWriter:()=>{},
  ctl:()=>{},
  nginxSync:()=>({ok:true}),
  startProcess:(slug,unit)=>{
   const previous=running.get(slug);
      if(previous){
    try{process.kill(-previous.pid,'SIGKILL');}catch{}
    // Wait until the port is actually free before the next release binds it.
    for(let attempt=0;attempt<40;attempt++){
     const probe=spawnSync('node',['-e',"const http=require('node:http');const r=http.get({host:'127.0.0.1',port:"+unit.port+"},res=>{r.resume();process.exit(0)});r.on('error',()=>process.exit(2));"],{encoding:'utf8',timeout:3000});
     if(probe.status===2)break;
    }
    spawnSync('sleep',['0.5']);
   }
   const env={...process.env,PORT:String(unit.port)};
   for(const item of unit.env||[])env[item.key]=item.value;
   const child=spawn('/bin/sh',['-lc',unit.execStart],{cwd:unit.cwd,env,stdio:['ignore','pipe','pipe'],detached:true});
   child.stderr.on('data',c=>console.error('[fixture stderr]',slug,String(c).split('\n').slice(0,3).join(' | ')));
   running.set(slug,child);
   return {pid:child.pid,killGroup:()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}}};
  },
 });
 const server=agent.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 const call=async(operation,payload)=>{
  const timestamp=String(Date.now()),nonce=randomBytes(16).toString('hex');
  const mac=signature('github-test-key-0123456789abcdef','POST','/v1/'+operation,timestamp,nonce);
  const body=Buffer.from(Buffer.from(JSON.stringify(payload)).toString('base64'));
  return await new Promise((resolve,reject)=>{
   const request=http.request({host:'127.0.0.1',port:server.address().port,path:'/v1/'+operation,method:'POST',headers:{'x-agent-time':timestamp,'x-agent-nonce':nonce,'x-agent-mac':mac,'content-type':'application/json','content-length':body.length}},response=>{
    let text='';response.on('data',chunk=>text+=chunk);response.on('end',()=>{try{const parsed=JSON.parse(text);if(response.statusCode!==200)reject(new Error(parsed.message||'workload failed'));else resolve(parsed);}catch(error){reject(error);}});
   });request.on('error',reject);request.end(body);
  });
 };
 return {call,close(){server.close();for(const child of running.values()){try{process.kill(-child.pid,'SIGKILL');}catch{}}}};
}


async function waitFor(fn,label,timeout=45_000){
 const started=Date.now();
 while(Date.now()-started<timeout){
  if(fn())return;
  await new Promise(resolve=>setTimeout(resolve,200));
 }
 throw new Error('Timed out waiting: '+label);
}

test('signed webhooks auto-deploy a repository branch; duplicates, bad signatures and other branches are rejected',async()=>{
 const directory=mkdtempSync(join(work,'gh-')),workRoot=join(directory,'work');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 mkdirSync(join(directory,'repo/sub'),{recursive:true});
 writeFileSync(join(directory,'repo/package.json'),JSON.stringify({name:'repo-app',main:'server.js',scripts:{start:'node server.js'}}));
 writeFileSync(join(directory,'repo/server.js'),"const http=require('node:http');http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<h1>Deployed from GitHub push</h1>');}).listen(process.env.PORT,'127.0.0.1');");
 execSync('tar -czf '+join(directory,'main.tgz')+' -C '+join(directory,'repo')+' .');
 const sourceServer=http.createServer((req,res)=>{
  if(req.method==='GET'){res.setHeader('Content-Type','application/x-gzip');res.end(readFileSync(join(directory,'main.tgz')));}
  else{res.statusCode=404;res.end('{}');}
 });
 await new Promise(r=>sourceServer.listen(0,'127.0.0.1',r));
 const sourceURL='http://127.0.0.1:'+sourceServer.address().port+'/tarball/main';
 const workload=await testWorkload(workRoot);
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:join(directory,'data'),staticDirectory:join(directory,'build'),workDirectory:workRoot,githubFetchBase:'http://127.0.0.1:'+sourceServer.address().port,workload:{call:workload.call}},{agent:async()=>({connected:true})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  await browser.request('/api/setup/claim','POST',{token:control.store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'GH owner',email:'gh-owner@example.org',password:'Test-github-secret-123!'});
  await browser.request('/api/setup/finish','POST',{});
  const created0=await browser.request('/api/applications','POST',{slug:'gh-app',framework:'node',files:[{path:'package.json',content:b64('{"name":"placeholder","scripts":{"start":"node placeholder.js"}}')},{path:'placeholder.js',content:b64("const http=require('node:http');http.createServer((req,res)=>{res.end('placeholder');}).listen(process.env.PORT,'127.0.0.1');")}]});
  await waitFor(()=>(control.store.one("SELECT status FROM applications WHERE slug='gh-app'")||{}).status==='live','placeholder live');
  const linked=await browser.request('/api/applications/gh-app/github','POST',{repo:'example-ltd/repo-app',branch:'main',token:'ghp_test-token-value-1234567890'});
  assert.equal(linked.status,201,JSON.stringify(linked.data));
  const secret=linked.data.secret;
  assert.match(linked.data.webhookPath,/\/api\/webhooks\/github\/gh-app/);
  const stored=control.store.one('SELECT encrypted FROM secrets').encrypted;
  assert.ok(!stored.includes('ghp_test-token-value-1234567890'),'the GitHub token must be stored encrypted');
  const status=await browser.request('/api/applications/gh-app/github');
  assert.equal(status.data.hasToken,true);
  assert.ok(!JSON.stringify(status.data).includes('ghp_test-token'),'the token must never be returned');
  const body=JSON.stringify({ref:'refs/heads/main',after:'0'.repeat(40)});
  const sign=value=>'sha256='+createHmac('sha256',secret).update(Buffer.from(value)).digest('hex');
  const raw=async(path,method,payload,headers)=>{
   const response=await new Promise((resolve,reject)=>{
    const req=http.request('http://127.0.0.1:'+control.server.address().port+path,{method,headers:{host:'95.211.164.33','x-forwarded-proto':'https',...headers}},res=>{let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve({status:res.statusCode,text}));});req.on('error',reject);req.end(payload);
   });
   try{return {status:response.status,data:JSON.parse(response.text)};}catch{return {status:response.status,data:response.text};}
  };
  const bad=await raw('/api/webhooks/github/gh-app','POST',body,{'x-hub-signature-256':'sha256='+('0'.repeat(64)),'x-github-event':'push','x-github-delivery':'delivery-1','content-type':'application/json'});
  assert.equal(bad.status,401,'an invalid signature must fail closed');
  const uploadRevision=(await browser.request('/api/applications/gh-app')).data.revisions.find(revision=>revision.source==='upload').revision;
  const good=await raw('/api/webhooks/github/gh-app','POST',body,{'x-hub-signature-256':sign(body),'x-github-event':'push','x-github-delivery':'delivery-1','content-type':'application/json'});
  assert.equal(good.status,202,JSON.stringify(good.data));
  await waitFor(()=>(control.store.one("SELECT status,current_revision AS currentRevision FROM applications WHERE slug='gh-app'")||{}).currentRevision!==uploadRevision,'github revision promoted',90_000);
  let served='';for(let attempt=0;attempt<100;attempt++){try{served=await new Promise((resolve,reject)=>{http.get({host:'127.0.0.1',port:8100,path:'/'},res=>{let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve(text));}).on('error',reject);});break;}catch{await new Promise(r=>setTimeout(r,100));}}
  assert.match(served,/Deployed from GitHub push/,'the webhook build must serve the repository bytes');
  const dup=await raw('/api/webhooks/github/gh-app','POST',body,{'x-hub-signature-256':sign(body),'x-github-event':'push','x-github-delivery':'delivery-1','content-type':'application/json'});
  assert.equal(dup.data.duplicate,true,'a replayed delivery must be deduplicated');
  const other=await raw('/api/webhooks/github/gh-app','POST',JSON.stringify({ref:'refs/heads/develop'}),{'x-hub-signature-256':sign(JSON.stringify({ref:'refs/heads/develop'})),'x-github-event':'push','x-github-delivery':'delivery-2','content-type':'application/json'});
  assert.equal(other.data.ignored,'refs/heads/develop','pushes to other branches must be ignored');
  const anonymous=clientFor(control);
  const noAuth=await anonymous.request('/api/applications/gh-app/github');
  assert.equal(noAuth.status,401,'the link status endpoint must require a session');
  const noAuthPost=await anonymous.request('/api/applications/gh-app/github','POST',{repo:'x/y',branch:'main'});
  assert.equal(noAuthPost.status,401,'linking must require a session');
 }finally{
  workload.close();sourceServer.close();
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});
