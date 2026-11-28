import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import http from 'node:http';
import {chmodSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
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

// Fake CLI binaries record every SQL statement into a log file next to them.
function fakeBinaries(directory){
 const log=join(directory,'sql.log');
 const mysql=join(directory,'mysql');const psql=join(directory,'psql');
 writeFileSync(mysql,`#!/bin/sh
echo "$@" >> ${JSON.stringify(log)}
case " $* " in *'SHOW DATABASES'*) printf 'appdb\\nsite_db\\ninformation_schema\\n';; *"SELECT User FROM mysql.user"*) printf 'uappdb_1a\\nroot\\n';; esac
exit 0
`);
 writeFileSync(psql,`#!/bin/sh
echo "$@" >> ${JSON.stringify(log)}
case "$*" in *pg_database*) printf 'appdb\\npostgres\\ntemplate0\\n';; esac
exit 0
`);
 chmodSync(mysql,0o755);chmodSync(psql,0o755);
 return {mysql,psql,log};
}

async function testWorkload(workRoot,binaries,directory){
 const sqlLog=binaries.log;
 const agent=createWorkload('db-test-key-0123456789abcdef',{
  workRoot,
  users:()=>process.getuid().toString(),
  unitWriter:()=>{},
  nginxSync:()=>({ok:true}),
  binaries:{mysql:binaries.mysql,psql:binaries.psql},
  reservedHostnames:['95.211.164.33'],
  domainWriter:async(hostname,config)=>{
   if(config===null){try{rmSync(join(directory,'nginx',hostname));}catch{}return;}
   mkdirSync(join(directory,'nginx'),{recursive:true});
   writeFileSync(join(directory,'nginx',hostname),config);
  },
  ctl:async(operation,args)=>{
   if(operation==='nginx-test')return {ok:true};
   if(operation==='nginx-reload')return {ok:true};
   if(operation==='certbot')return {ok:true,stdout:''};
   return {ok:false,error:'unknown '+operation};
  },
 });
 const server=agent.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 const call=async(operation,payload)=>{
  const timestamp=String(Date.now()),nonce=randomBytes(16).toString('hex');
  const mac=signature('db-test-key-0123456789abcdef','POST','/v1/'+operation,timestamp,nonce);
  const body=Buffer.from(Buffer.from(JSON.stringify(payload)).toString('base64'));
  return await new Promise((resolve,reject)=>{
   const request=http.request({host:'127.0.0.1',port:server.address().port,path:'/v1/'+operation,method:'POST',headers:{'x-agent-time':timestamp,'x-agent-nonce':nonce,'x-agent-mac':mac,'content-type':'application/json','content-length':body.length}},response=>{
    let text='';response.on('data',chunk=>text+=chunk);response.on('end',()=>{try{const parsed=JSON.parse(text);if(response.statusCode!==200)reject(new Error(parsed.message||'workload failed'));else resolve(parsed);}catch(error){reject(error);}});
   });request.on('error',reject);request.end(body);
  });
 };
 return {call,close(){server.close();}};
}

test('databases provision on the real CLIs with quoted SQL and encrypted credentials',async()=>{
 const directory=mkdtempSync(join(work,'db-')),workRoot=join(directory,'work');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const binaries=fakeBinaries(directory);
 const store=openStore(join(directory,'data'));
 const workload=await testWorkload(workRoot,binaries,directory);
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:join(directory,'data'),staticDirectory:join(directory,'build'),workDirectory:workRoot,workload:{call:workload.call}},{store,agent:async()=>({connected:true})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  assert.equal((await browser.request('/api/databases')).status,401,'database endpoints require a session');
  await browser.request('/api/setup/claim','POST',{token:control.store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'DB owner',email:'db-owner@example.org',password:'Databases-secret-123!'});
  await browser.request('/api/setup/finish','POST',{});
  const created=await browser.request('/api/databases','POST',{engine:'mysql',name:'appdb'});
  assert.equal(created.status,201,JSON.stringify(created.data));
  assert.ok(created.data.password.length>=24,'the generated password must be strong');
  const sql=readFileSync(binaries.log,'utf8');
  assert.ok(sql.includes('CREATE DATABASE IF NOT EXISTS `appdb`'),'CREATE DATABASE with backtick quoting: '+sql.slice(0,400));
  assert.ok(sql.includes('GRANT ALL PRIVILEGES ON `appdb`.*'),'grant scoped to the one database');
  assert.ok(!sql.includes("'"+created.data.password+"'")==false,'password must be passed to the CLI');
  assert.ok(!JSON.stringify((await browser.request('/api/databases')).data).includes(created.data.password),'stored passwords must never be listed');
  const pg=await browser.request('/api/databases','POST',{engine:'postgresql',name:'site_db'});
  assert.equal(pg.status,201,JSON.stringify(pg.data));
  const sqlAfter=readFileSync(binaries.log,'utf8');
  assert.ok(sqlAfter.includes('CREATE DATABASE "site_db"'),'postgres double-quote quoting');
  assert.ok(sqlAfter.includes('GRANT ALL PRIVILEGES ON DATABASE "site_db"'),'* is never used for postgres grants');
  assert.equal((await browser.request('/api/databases','POST',{engine:'mysql',name:'1bad name'})).status,400,'invalid names refused');
  assert.equal((await browser.request('/api/databases','POST',{engine:'oracle',name:'x'})).status,400,'unknown engines refused');
  const dropped=await browser.request('/api/databases/'+created.data.id,'DELETE');
  assert.equal(dropped.status,200);
  const sqlFinal=readFileSync(binaries.log,'utf8');
  assert.ok(sqlFinal.includes('DROP DATABASE IF EXISTS `appdb`'));
  assert.ok(sqlFinal.includes("DROP USER IF EXISTS 'uappdb_"),'the scoped user is dropped too');
  // Domains: enable, reserved refusal, DNS check, removal.
  const app=await browser.request('/api/applications','POST',{slug:'dom-app',framework:'static',files:[{path:'index.html',content:Buffer.from('<h1>Dom app</h1>').toString('base64')}]});
  assert.equal(app.status,202,JSON.stringify(app.data));
  await new Promise(r=>setTimeout(r,700));
  const domain=await browser.request('/api/applications/dom-app/domains','POST',{hostname:'app.example-ltd.net',https:false});
  assert.equal(domain.status,201,JSON.stringify(domain.data));
  const written=readFileSync(join(directory,'nginx','app.example-ltd.net'),'utf8');
  assert.ok(written.includes('server_name app.example-ltd.net;'),'nginx block written for the hostname');
  assert.ok(written.includes('root '+join(workRoot,'dom-app','current')),'static app served from its current release directory');
  assert.equal((await browser.request('/api/applications/dom-app/domains','POST',{hostname:'95.211.164.33'})).status,400,'the reserved dashboard hostname must be refused');
  assert.equal((await browser.request('/api/applications/dom-app/domains','POST',{hostname:'not a hostname'})).status,400,'invalid hostnames refused');
  const listed=await browser.request('/api/domains');
  assert.equal(listed.status,200);
  assert.ok(listed.data.domains.some(item=>item.hostname==='app.example-ltd.net'&&item.slug==='dom-app'));
  const removed=await browser.request('/api/applications/dom-app/domains/'+domain.data.domain.id,'DELETE');
  assert.equal(removed.status,200);
  assert.equal(existsSync(join(directory,'nginx','app.example-ltd.net')),false,'the nginx block is removed');
 }finally{
  workload.close();
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});
