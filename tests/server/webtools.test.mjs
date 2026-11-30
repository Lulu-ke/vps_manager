import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {execSync} from 'node:child_process';
import {createControl} from '../../server/control.mjs';
import {openStore} from '../../server/store.mjs';

const work=resolve('.vps-manager');mkdirSync(work,{recursive:true});

function clientFor(control){
 const cookies={};let csrf='';
 const url='http://127.0.0.1:'+control.server.address().port;
 const agent=new http.Agent({keepAlive:false});
 async function request(path,method='GET',body,extra={}){
  const response=await new Promise((resolve,reject)=>{
   const req=http.request(url+path,{method,agent,headers:{host:'95.211.164.33','x-forwarded-proto':'https',origin:'https://95.211.164.33','content-type':'application/json',...(Object.keys(cookies).length?{cookie:Object.entries(cookies).map(([name,value])=>name+'='+value).join('; ')}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...extra}},res=>{
    let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,headers:{get:name=>{const value=res.headers[name.toLowerCase()];return Array.isArray(value)?value[0]:value;},setCookie:res.headers['set-cookie']||[]},text}));
   });req.on('error',reject);req.end(body===undefined?undefined:JSON.stringify(body));
  });
  let data;try{data=JSON.parse(response.text);}catch{data=response.text;}
  for(const raw of response.headers.setCookie){const pair=raw.split(';')[0],split=pair.indexOf('=');if(split>0)cookies[pair.slice(0,split)]=pair.slice(split+1);}
  if(data&&data.csrfToken)csrf=data.csrfToken;
  return {status:response.status,data,headers:response.headers};
 }
 return {request,jar:()=>({...cookies})};
}

test('web tools: authcheck and launch are session-gated; phpMyAdmin relay logs in and hands off the session',async()=>{
 const TOKEN='T'.repeat(32);
 const tlsDirectory=mkdtempSync(join(work,'wt-tls-'));
 execSync('openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -subj /CN=127.0.0.1 -days 2',{cwd:tlsDirectory});
 const upstream=https.createServer({key:readFileSync(join(tlsDirectory,'key.pem')),cert:readFileSync(join(tlsDirectory,'cert.pem'))},(req,res)=>{
  const url=new URL(req.url,'http://upstream.test');
  if(req.method==='POST'&&url.pathname==='/index.php'&&url.searchParams.get('route')==='/login'){
   const chunks=[];req.on('data',chunk=>chunks.push(chunk));req.on('end',()=>{
    const form=new URLSearchParams(Buffer.concat(chunks).toString());
    if(form.get('token')===TOKEN&&form.get('pma_username')==='vpsmanager_pma'&&form.get('server')==='1'){
     res.setHeader('Set-Cookie','__Secure-phpMyAdmin_https=relayed-session; path=/; secure; HttpOnly');
     res.writeHead(302,{Location:'/index.php?route=/'});res.end();
    }else{res.writeHead(200,{'Content-Type':'text/html'});res.end('<html>login failed</html>');}
   });return;
  }
  if(url.searchParams.get('route')==='/'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<html>navigation</html>');return;}
  res.writeHead(200,{'Content-Type':'text/html'});
  res.end('<html><form><input name="token" value="'+TOKEN+'"><input name="pma_username"><input name="pma_password"></form></html>');
 });
 await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
 const pmaPort=upstream.address().port;
 const calls=[];
 const directory=mkdtempSync(join(work,'wt-'));
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const store=openStore(join(directory,'data'));
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:join(directory,'data'),staticDirectory:join(directory,'build'),workDirectory:join(directory,'work'),phpmyadminPort:pmaPort,pgadminPort:59999,workload:{call:async(operation,payload)=>{calls.push({operation,payload});return {ok:true,user:'vpsmanager_pma'};}}},{store,agent:async()=>({connected:true})});
 await new Promise(resolve=>control.server.listen(0,'127.0.0.1',resolve));
 const browser=clientFor(control);
 try{
  assert.equal((await browser.request('/api/webtools/authcheck')).status,401,'authcheck requires a session');
  assert.equal((await browser.request('/api/webtools/launch/phpmyadmin')).status,401,'launch requires a session');
  assert.equal((await browser.request('/api/webtools/launch/pgadmin')).status,401,'launch requires a session');
  await browser.request('/api/setup/claim','POST',{token:control.store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'WT owner',email:'wt-owner@example.org',password:'Test-webtools-secret-123!'});
  await browser.request('/api/setup/finish','POST',{});
  const check=await browser.request('/api/webtools/authcheck');
  assert.equal(check.status,204,'authcheck allows the owner session');
  assert.equal(check.headers.get('x-remote-user'),'wt-owner@example.org','authcheck passes the owner identity');
  const launch=await browser.request('/api/webtools/launch/phpmyadmin');
  assert.equal(launch.status,302,'phpMyAdmin launch redirects to the tool — got '+launch.status+' '+String(launch.text).slice(0,200));
  assert.equal(launch.headers.get('location'),'https://95.211.164.33:'+pmaPort+'/index.php');
  assert.match(launch.headers.get('set-cookie')||'',/__Secure-phpMyAdmin_https=relayed-session/,'the relayed phpMyAdmin session cookie is handed off');
  assert.equal(calls.filter(call=>call.payload?.action==='admin').length,1,'the MySQL admin account is provisioned once');
  assert.equal(calls[0].operation,'databases');
  const again=await browser.request('/api/webtools/launch/phpmyadmin');
  assert.equal(again.status,302);
  assert.equal(calls.filter(call=>call.payload?.action==='admin').length,1,'the vault credential is reused');
  const pgadmin=await browser.request('/api/webtools/launch/pgadmin');
  assert.equal(pgadmin.status,302,'pgAdmin launch redirects to the tool');
  assert.equal(pgadmin.headers.get('location'),'https://95.211.164.33:59999/');
  const databases=await browser.request('/api/databases');
  assert.deepEqual(databases.data.webtools,{phpmyadmin:'/api/webtools/launch/phpmyadmin',adminer:'https://95.211.164.33:'+pmaPort+'/adminer/'},'webtools reports launch endpoints');
 }finally{
  try{control.server.closeAllConnections();}catch{}
  try{upstream.closeAllConnections();}catch{}
  try{await control.close();}catch{}
  try{await new Promise(resolve=>upstream.close(()=>resolve()));}catch{}
  rmSync(directory,{recursive:true,force:true});
  rmSync(tlsDirectory,{recursive:true,force:true});
 }
});
