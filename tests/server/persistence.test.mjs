import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createControl} from '../../server/control.mjs';
import http from 'node:http';

const work=resolve('.vps-manager');mkdirSync(work,{recursive:true});
const owner={name:'Restart owner',email:'restart-owner@example.org',password:'Test-restart-secret-123!'};

function startControl(directory){
 const build=join(directory,'build');mkdirSync(build,{recursive:true});
 writeFileSync(join(build,'index.html'),'<html><script>console.log("bootstrap");</script><body>Console</body></html>');
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:join(directory,'data'),staticDirectory:build},{agent:async()=>({connected:true,capabilities:['server.status']})});
 return new Promise(r=>control.server.listen(0,'127.0.0.1',()=>r(control)));
}
// keepAlive:false so every request releases its socket and server.close() resolves.
function clientFor(control){
 let cookie='',csrf='';
 const url='http://127.0.0.1:'+control.server.address().port;
 const agent=new http.Agent({keepAlive:false});
 async function request(path,method='GET',body,extra={}){
  return new Promise((resolve,reject)=>{
   const req=http.request(url+path,{method,agent,headers:{host:'95.211.164.33','x-forwarded-proto':'https',origin:'https://95.211.164.33','content-type':'application/json',...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...extra}},res=>{
    let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,headers:{get:name=>{const value=res.headers[name.toLowerCase()];return Array.isArray(value)?value[0]:value;}},text}));
   });
   req.on('socket',socket=>{socket.setTimeout(10000,()=>req.destroy(new Error('client socket timeout')));});
   req.on('error',reject);
   req.end(body===undefined?undefined:JSON.stringify(body));
  }).then(response=>{
   let data;try{data=JSON.parse(response.text);}catch{data=response.text;}
   const fresh=response.headers.get('set-cookie');if(fresh)cookie=fresh.split(';')[0];
   if(data&&data.csrfToken)csrf=data.csrfToken;
   return {status:response.status,data,headers:response.headers};
  });
 }
 return {request,get cookie(){return cookie;}};
}

test('owner, session and settings persist across a full control-service restart',async()=>{
 const directory=mkdtempSync(join(work,'restart-'));
 let control=null;
 try{
  // First service run: full onboarding through the real API.
  control=await startControl(directory);
  const browser=clientFor(control);
  const raw=control.store.issueClaim();
  assert.equal((await browser.request('/api/setup/claim','POST',{token:raw})).status,200);
  assert.equal((await browser.request('/api/setup/owner','POST',owner)).status,201);
  assert.equal((await browser.request('/api/setup/address','POST',{mode:'ip'})).data.mode,'ip');
  assert.equal((await browser.request('/api/setup/finish','POST',{})).data.state,'ready');
  const ownerCookie=browser.cookie;
  assert.match(ownerCookie,/^__Host-vps_session=[A-Za-z0-9_-]{43}$/);
  control.store.setSecret('restart.probe','Survives-a-service-restart');
  await control.close();
  control=null;

  // Second service run over the same data directory: nothing was lost.
  control=await startControl(directory);
  const resumed=clientFor(control);
  const status=await resumed.request('/api/setup/status');
  assert.equal(status.data.state,'ready');
  assert.equal(status.data.serverIP,'95.211.164.33');
  const session=await resumed.request('/api/auth/session','GET',undefined,{cookie:ownerCookie});
  assert.equal(session.data.authenticated,true);
  assert.equal(session.data.owner.email,owner.email);
  assert.equal(session.data.ready,true);
  assert.equal(control.store.getSecret('restart.probe'),'Survives-a-service-restart');
  // Fresh sign-in still works and issues a new session; forged cookies stay unauthenticated.
  assert.equal((await resumed.request('/api/auth/login','POST',{email:owner.email,password:owner.password})).status,200);
  assert.notEqual(resumed.cookie,ownerCookie);
  assert.equal((await resumed.request('/api/auth/session','GET',undefined,{cookie:ownerCookie})).data.authenticated,true);
  assert.equal((await resumed.request('/api/auth/session','GET',undefined,{cookie:'__Host-vps_session=AAAAA'})).data.authenticated,false);
 }finally{
  if(control)await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});
