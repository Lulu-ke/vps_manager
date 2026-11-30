import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {execSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createControl} from '../../server/control.mjs';
import {createWorkload,signature} from '../../server/workload.mjs';
import {openStore} from '../../server/store.mjs';

const work=resolve('.vps-manager');mkdirSync(work,{recursive:true});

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
 const agent=createWorkload('files-test-key-0123456789abcdef',{
  workRoot,
  users:()=>process.getuid().toString(),
  unitWriter:()=>{},
  ctl:()=>{},
  nginxSync:()=>({ok:true}),
  startProcess:(slug,unit)=>{
   const env={...process.env,PORT:String(unit.port)};
   for(const item of unit.env||[])env[item.key]=item.value;
   const child=spawn('/bin/sh',['-lc',unit.execStart],{cwd:unit.cwd,env,stdio:'ignore',detached:true});
   return {pid:child.pid,killGroup:()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}}};
  },
 });
 const server=agent.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 const call=async(operation,payload)=>{
  const timestamp=String(Date.now()),nonce=randomBytes(16).toString('hex');
  const mac=signature('files-test-key-0123456789abcdef','POST','/v1/'+operation,timestamp,nonce);
  const body=Buffer.from(Buffer.from(JSON.stringify(payload)).toString('base64'));
  return await new Promise((resolve,reject)=>{
   const request=http.request({host:'127.0.0.1',port:server.address().port,path:'/v1/'+operation,method:'POST',headers:{'x-agent-time':timestamp,'x-agent-nonce':nonce,'x-agent-mac':mac,'content-type':'application/json','content-length':body.length}},response=>{
    let text='';response.on('data',chunk=>text+=chunk);response.on('end',()=>{try{const parsed=JSON.parse(text);if(response.statusCode!==200)reject(new Error(parsed.message||'workload failed'));else resolve(parsed);}catch(error){reject(error);}});
   });request.on('error',reject);request.end(body);
  });
 };
 return {call,close(){server.close();}};
}

test('file manager reads and writes real server files; traversal and unsafe extraction fail closed',async()=>{
 const directory=mkdtempSync(join(work,'fm-')),workRoot=join(directory,'work');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const store=openStore(join(directory,'data'));
 const workload=await testWorkload(workRoot);
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:join(directory,'data'),staticDirectory:join(directory,'build'),workDirectory:workRoot,workload:{call:workload.call}},{store,agent:async()=>({connected:true})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  assert.equal((await browser.request('/api/files/roots')).status,401,'file endpoints require a session');
  await browser.request('/api/setup/claim','POST',{token:control.store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'FM owner',email:'fm-owner@example.org',password:'Test-files-secret-123!'});
  await browser.request('/api/setup/finish','POST',{});
  const roots=await browser.request('/api/files/roots');
  assert.equal(roots.status,200);
  assert.deepEqual(roots.data.roots.map(item=>item.id),['apps','storage','home']);
  const appsRoot=roots.data.roots[0].path;
  const written=await browser.request('/api/files/op','POST',{root:'apps',action:'write',path:'notes/hello.txt',content:'# real server file\nsaved through the file manager\n'});
  assert.equal(written.status,200,JSON.stringify(written.data));
  assert.ok(readFileSync(join(workRoot,'notes/hello.txt'),'utf8').includes('real server file'),'bytes must land on the server');
  const list=await browser.request('/api/files/list?root=apps&path=notes');
  assert.equal(list.status,200);
  assert.ok(list.data.entries.some(entry=>entry.name==='hello.txt'&&!entry.dir));
  const read=await browser.request('/api/files/content?root=apps&path=notes/hello.txt');
  assert.ok(read.data.content.includes('saved through the file manager'));
  const escapeRead=await browser.request('/api/files/content?root=apps&path=../data/control.sqlite');
  assert.equal(escapeRead.status,503,'traversal must be refused by the workload');
  const escapeWrite=await browser.request('/api/files/op','POST',{root:'apps',action:'write',path:'../escaped.txt',content:'nope'});
  assert.equal(escapeWrite.status,400);
  assert.equal((await browser.request('/api/files/op','POST',{root:'apps',action:'rename',path:'notes',to:'../renamed-escape'})).status,400,'rename must stay inside the root');
  // mkdir, rename, copy, delete on real paths.
  assert.equal((await browser.request('/api/files/op','POST',{root:'apps',action:'mkdir',path:'notes/archive'})).status,200);
  assert.equal((await browser.request('/api/files/op','POST',{root:'apps',action:'copy',path:'notes/hello.txt',to:'notes/archive/hello-copy.txt'})).status,200);
  assert.ok(existsSyncPublic(join(workRoot,'notes/archive/hello-copy.txt')));
  assert.equal((await browser.request('/api/files/op','POST',{root:'apps',action:'rename',path:'notes/hello.txt',to:'notes/hello-renamed.txt'})).status,200);
  assert.ok(existsSyncPublic(join(workRoot,'notes/hello-renamed.txt')));
  assert.equal((await browser.request('/api/files/op','POST',{root:'apps',action:'delete',path:'notes/archive'})).status,200);
  assert.equal(existsSyncPublic(join(workRoot,'notes/archive')),false);
  // Safe extraction: a benign tgz extracts; a path-traversal tgz is refused.
  mkdirSync(join(directory,'pack/data'),{recursive:true});
  writeFileSync(join(directory,'pack/data/inside.txt'),'extracted bytes');
  execSync('tar -czf '+join(workRoot,'good.tgz')+' -C '+join(directory,'pack')+' data');
  const extracted=await browser.request('/api/files/op','POST',{root:'apps',action:'extract',path:'good.tgz',to:'unpacked'});
  assert.equal(extracted.status,200,JSON.stringify(extracted.data));
  assert.ok(readFileSync(join(workRoot,'unpacked/data/inside.txt'),'utf8').includes('extracted bytes'));
  execSync('python3 /home/z/my-project/scripts/make_evil_tar.py '+join(workRoot,'evil.tgz')+' '+join(directory,'evil-marker.txt'));
  const refused=await browser.request('/api/files/op','POST',{root:'apps',action:'extract',path:'evil.tgz',to:'never'});
  assert.equal(refused.status,400,'traversal archives must be refused');
  assert.equal(existsSyncPublic(join(directory,'evil-marker.txt')),false,'nothing may escape the destination');
  // Unknown root refused.
  assert.equal((await browser.request('/api/files/list?root=nope&path=.')).status,400);
 }finally{
  workload.close();
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});
function existsSyncPublic(path){return existsSync(path);}
