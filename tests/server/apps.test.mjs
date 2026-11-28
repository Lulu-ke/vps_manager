import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {installBundle,listBundles} from '../../server/apps.mjs';
import {createControl} from '../../server/control.mjs';
import http from 'node:http';

const work=resolve('.vps-manager');mkdirSync(work,{recursive:true});
const bundle={slug:'portfolio-site',files:[
 {path:'index.html',content:Buffer.from('<!doctype html><html><body><h1>First app</h1></body></html>').toString('base64')},
 {path:'assets/style.css',content:Buffer.from('body{color:#333}').toString('base64')},
]};

test('bundle install stages, releases and swaps current atomically; listing shows history',()=>{
 const directory=mkdtempSync(join(work,'apps-')),apps=join(directory,'apps');mkdirSync(apps);
 try{
  const first=installBundle({appsDirectory:apps,...bundle});
  assert.match(first.release,/^\d{14}-[0-9a-f]{6}$/);
  assert.equal(first.url,'/apps/portfolio-site/');
  const current=readFileSync(join(apps,'portfolio-site','current','index.html'),'utf8');
  assert.match(current,/First app/);
  assert.equal(readFileSync(join(apps,'portfolio-site','current','assets/style.css'),'utf8'),'body{color:#333}');
  assert.equal(listBundles({appsDirectory:apps}).length,1);
  assert.equal(listBundles({appsDirectory:apps})[0].releaseCount,1);
  assert.equal(listBundles({appsDirectory:apps})[0].current,first.release);
  // A second deploy keeps history and swaps current.
  const second=installBundle({appsDirectory:apps,...bundle,files:[{path:'index.html',content:Buffer.from('<h1>Version two</h1>').toString('base64')}]});
  assert.notEqual(second.release,first.release);
  assert.match(readFileSync(join(apps,'portfolio-site','current','index.html'),'utf8'),/Version two/);
  const listing=listBundles({appsDirectory:apps})[0];
  assert.equal(listing.releaseCount,2);
  assert.equal(listing.releases[0].id,second.release);
  assert.equal(listing.releases[0].active,true);
  assert.equal(listing.releases[1].active,false);
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test('bundle validation rejects traversal, hidden files, missing index and bad slugs',()=>{
 const directory=mkdtempSync(join(work,'apps-bad-')),apps=join(directory,'apps');mkdirSync(apps);
 try{
  const file=(path,content='x')=>({path,content:Buffer.from(content).toString('base64')});
  assert.throws(()=>installBundle({appsDirectory:apps,slug:'ok',files:[file('../../etc/passwd'),file('index.html')]}),/Relative jumps/);
  assert.throws(()=>installBundle({appsDirectory:apps,slug:'ok',files:[file('/etc/passwd'),file('index.html')]}),/Invalid file path/);
  assert.throws(()=>installBundle({appsDirectory:apps,slug:'ok',files:[file('a\\b.txt'),file('index.html')]}),/Invalid file path/);
  assert.throws(()=>installBundle({appsDirectory:apps,slug:'ok',files:[file('.well-known/x'),file('index.html')]}),/hidden files/);
  assert.throws(()=>installBundle({appsDirectory:apps,slug:'ok',files:[file('home.html')]}),/index\.html/);
  assert.throws(()=>installBundle({appsDirectory:apps,slug:'Bad Slug',files:[file('index.html')]}),/lowercase letters/);
  assert.throws(()=>installBundle({appsDirectory:apps,slug:'ok',files:[]}),/no files/);
  // Lenient base64 decoding never throws; malformed content must not crash the installer.
  installBundle({appsDirectory:apps,slug:'ok',files:[{path:'index.html',content:'not@base64!!'}]});
  assert.equal(listBundles({appsDirectory:apps}).length,1,'only the accepted bundle is listed');
 }finally{rmSync(directory,{recursive:true,force:true});}
});

function clientFor(control,agentRef){
 let cookie='',csrf='';
 const url='http://127.0.0.1:'+control.server.address().port;
 const agent=new http.Agent({keepAlive:false});
 if(agentRef)agentRef.agent=agent;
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

test('control API lists and installs bundles for an authenticated owner only',async()=>{
 const directory=mkdtempSync(join(work,'apps-api-')),apps=join(directory,'apps');mkdirSync(apps);
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:join(directory,'data'),staticDirectory:join(directory,'build'),appsDirectory:apps},{agent:async()=>({connected:true})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 let sockets=null;
 try{
  sockets={};const browser=clientFor(control,sockets);
  assert.equal((await browser.request('/api/deployments')).status,401);
  const raw=control.store.issueClaim();
  assert.equal((await browser.request('/api/setup/claim','POST',{token:raw})).status,200);
  assert.equal((await browser.request('/api/setup/owner','POST',{name:'Deploy owner',email:'deploy-owner@example.org',password:'Test-deploy-secret-123!'})).status,201);
  assert.equal((await browser.request('/api/setup/finish','POST',{})).status,200);
  assert.deepEqual(await browser.request('/api/deployments').then(r=>r.data),[]);
  assert.equal((await browser.request('/api/deployments','POST',{slug:'portfolio-site',files:bundle.files})).status,201);
  const deployed=(await browser.request('/api/deployments')).data;
  assert.equal(deployed.length,1);
  assert.equal(deployed[0].slug,'portfolio-site');
  assert.equal(deployed[0].current,readFileSync(join(apps,'portfolio-site','current','index.html'),'utf8').includes('First app')?deployed[0].current:null);
  assert.equal((await browser.request('/api/deployments','POST',{slug:'../escape',files:bundle.files})).status,400);
  assert.equal((await browser.request('/api/deployments','POST',{slug:'portfolio-site',files:[{path:'../../etc/passwd',content:'eA=='}]})).status,400);
  assert.equal((await browser.request('/api/deployments','POST',{slug:'portfolio-site',files:bundle.files},{origin:'https://evil.example'})).status,403,'CSRF/origin checks must guard deployment');
 }finally{
  sockets?.agent?.destroy();
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});
