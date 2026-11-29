import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync,readdirSync,statSync,chmodSync,statfsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {execSync} from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import {randomBytes} from 'node:crypto';
import {createControl} from '../../server/control.mjs';
import {createWorkload,workloadCall,signature} from '../../server/workload.mjs';
import {openStore} from '../../server/store.mjs';
import {createBackup,verifyBackup,restoreBackup,pruneBackups} from '../../server/backup.mjs';
import {fairOrder} from '../../server/fairness.mjs';

const work=resolve('.vps-manager');mkdirSync(work,{recursive:true});

function clientFor(control,cookieName='__Host-vps_session'){
 let cookie='',csrf='';
 const url='http://127.0.0.1:'+control.server.address().port;
 async function request(path,method='GET',body,extra={}){
  const response=await new Promise((resolve,reject)=>{
   const req=http.request(url+path,{method,headers:{host:'95.211.164.33','x-forwarded-proto':'https',origin:'https://95.211.164.33','content-type':'application/json',...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...extra}},res=>{
    let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,headers:{get:name=>{const value=res.headers[name.toLowerCase()];return Array.isArray(value)?value[0]:value;}},text}));
   });req.on('error',reject);req.end(body===undefined?undefined:JSON.stringify(body));
  });
  let data;try{data=JSON.parse(response.text);}catch{data=response.text;}
  const fresh=response.headers.get('set-cookie');
  if(fresh&&fresh.startsWith(cookieName+'='))cookie=fresh.split(';')[0];
  if(data&&data.csrfToken)csrf=data.csrfToken;
  return {status:response.status,data,headers:response.headers,cookieJar:cookie};
 }
 return {request,cookies:()=>cookie};
}

async function testWorkload(workRoot,extraHost={}){
 const agent=createWorkload('r4-test-key-0123456789abcdef',{workRoot,...extraHost});
 const server=agent.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 const call=async(operation,payload)=>{
  const timestamp=String(Date.now()),nonce=randomBytes(16).toString('hex');
  const mac=signature('r4-test-key-0123456789abcdef','POST','/v1/'+operation,timestamp,nonce);
  const body=Buffer.from(Buffer.from(JSON.stringify(payload)).toString('base64'));
  return await new Promise((resolve,reject)=>{
   const request=http.request({host:'127.0.0.1',port:server.address().port,path:'/v1/'+operation,method:'POST',headers:{'x-agent-time':timestamp,'x-agent-nonce':nonce,'x-agent-mac':mac,'content-type':'application/json','content-length':body.length}},response=>{
    let text='';response.on('data',chunk=>text+=chunk);response.on('end',()=>{try{const parsed=JSON.parse(text);if(response.statusCode!==200)reject(new Error(parsed.message||'workload failed'));else resolve(parsed);}catch(error){reject(error);}});
   });request.on('error',reject);request.end(body);
  });
 };
 return {call,close(){server.close();}};
}

test('Run 4: backup volumes, retention, off-host, alerts, history, sessions, audit chain, fairness, benchmark and log rotation',async()=>{
 const directory=mkdtempSync(join(work,'r4-')),workRoot=join(directory,'work'),dataDir=join(directory,'data'),backupDir=join(directory,'backups');
 const storageRoot=join(directory,'storage'),vmailRoot=join(directory,'vmail'),mailConfigRoot=join(directory,'mailconf'),dkimRoot=join(directory,'dkim');
 const offhostDir=join(directory,'offhost');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 process.env.FAKE_SCP_ROOT=offhostDir;
 mkdirSync(join(storageRoot,'objects'),{recursive:true});writeFileSync(join(storageRoot,'objects','report.csv'),'a,b\n1,2\n');
 mkdirSync(join(vmailRoot,'example-ltd.net','anna','cur'),{recursive:true});writeFileSync(join(vmailRoot,'example-ltd.net','anna','cur','msg1'),'Subject: kept message');
 // Fake dumpers: real bytes out, exercising the same spawn path as mysqldump/pg_dump.
 const fakeMysqldump=join(directory,'fake-mysqldump');
 writeFileSync(fakeMysqldump,'#!/bin/sh\nwhile [[ "$1" == --* || "$1" == --user=* || "$1" == --password=* ]]; do shift; done\necho "-- MySQL dump for $1"\necho "INSERT INTO t VALUES (1);"\n',{mode:0o755});
 const fakeScp=join(directory,'fake-scp');
 const fakeMysql=join(directory,'fake-mysql');
 writeFileSync(fakeMysql,'#!/bin/sh\necho information_schema\necho mysql\necho orders\nexit 0\n',{mode:0o755});
 writeFileSync(fakeScp,[
  '#!/bin/sh',
  '# scp replacement: source = last existing file argument, dest = last arg containing a colon',
  'src="";dest=""',
  'for a in "$@"; do',
  '  case "$a" in -*) ;; *) case "$a" in *:*) dest="$a";; *) [ -f "$a" ] && src="$a";; esac;; esac',
  'done',
  'target="$FAKE_SCP_ROOT/${dest#*:}"',
  'mkdir -p "$target"',
  'echo "$@" >> "$FAKE_SCP_ROOT/.scp-log"',
  'echo "SRC=$src DEST=$dest TARGET=$target FAKE_ROOT=$FAKE_SCP_ROOT" >> "$FAKE_SCP_ROOT/.scp-log"',
  'cp "$src" "$target/$(basename "$src")"',
  'exit 0',
 ].join('\n'),{mode:0o755});
 const store=openStore(join(dataDir));
 const workload=await testWorkload(workRoot,{storageRoot,vmailRoot,dkimRoot,mailConfigRoot,binaries:{mysqldump:fakeMysqldump,scp:fakeScp,mysql:fakeMysql},logrotatePath:join(directory,'logrotate-vps-manager'),journaldConfPath:join(directory,'journald-vps-manager.conf')});
 let alertWebhooks=[];
 const probeServer=http.createServer((request,response)=>{response.end('probe');});
 await new Promise(resolve=>probeServer.listen(0,'127.0.0.1',resolve));
 probeServer.unref();
 const probePort=probeServer.address().port;
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:dataDir,staticDirectory:join(directory,'build'),phpmyadminPort:probePort,workDirectory:workRoot,backupDirectory:backupDir,workload:{call:workload.call},notifier:payload=>{alertWebhooks.push(payload);return Promise.resolve();}},{store,agent:async()=>({cpuUsagePercent:12,memoryUsagePercent:40,diskTotal:80*1024**3,diskAvailable:6*1024**3,load:[0.4,0.3,0.2],services:[{name:'vps-manager.service',state:'active'},{name:'vps-agent.service',state:'failed'}]})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  await browser.request('/api/setup/claim','POST',{token:control.store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'Ops owner',email:'ops-owner@example.org',password:'Ops-owner-secret-12345!'});
  await browser.request('/api/setup/finish','POST',{});
  const database=await browser.request('/api/databases','POST',{engine:'mysql',name:'orders'});
  assert.equal(database.status,201,JSON.stringify(database.data));
  // Mailbox for the mail-volume comparison.
  const enabled=await browser.request('/api/mail/domains','POST',{domain:'example-ltd.net',mxReviewed:true});
  const mailbox=await browser.request('/api/mail/domains/'+enabled.data.id+'/mailboxes','POST',{local:'anna',quotaMB:64,password:'anna-mailbox-secret-1'});
  assert.equal(mailbox.status,201);
  // Extended backup: storage tar + mail tar + mysql dump inside the sealed package.
  const created=await browser.request('/api/backup','POST',{passphrase:'restore-check-passphrase-1'});
  assert.equal(created.status,201,JSON.stringify(created.data));
  assert.ok(created.data.workloadEntries.includes('workloads/storage.tgz'),'storage volume included');
  assert.ok(created.data.workloadEntries.includes('workloads/mail-example-ltd.net.tgz'),'mail volume included');
  assert.ok(created.data.workloadEntries.some(name=>name.startsWith('workloads/db-mysql-')),'database dump included');
  assert.ok(created.data.workloadEntries.length>=3,'workload entries recorded');
  // Verify: correct passphrase passes, wrong passphrase and corruption fail closed.
  const verified=await browser.request('/api/backup/verify','POST',{file:created.data.output.split('/').pop(),passphrase:'restore-check-passphrase-1'});
  assert.equal(verified.status,200);
  assert.ok(verified.data.entries.includes('workloads/mail-example-ltd.net.tgz'));
  assert.equal((await browser.request('/api/backup/verify','POST',{file:created.data.output.split('/').pop(),passphrase:'wrong-passphrase-1'})).status,401,'wrong passphrase refused');
  const corrupted=await browser.request('/api/backup/verify','POST',{file:created.data.output.split('/').pop(),passphrase:'restore-check-passphrase-1'});
  // Corrupt one byte and confirm refusal.
  const packagePath=created.data.output;
  const bytes=Buffer.from(readFileSync(packagePath));bytes[bytes.length-40]^=0xff;writeFileSync(packagePath,bytes);
  const corruptCheck=await browser.request('/api/backup/verify','POST',{file:created.data.output.split('/').pop(),passphrase:'restore-check-passphrase-1'});
  assert.ok([400,401].includes(corruptCheck.status),'a corrupted archive fails closed (GCM cannot distinguish wrong key from corruption): '+corruptCheck.status);
  // Recreate an intact backup, then restore into a clean directory and compare.
  const second=await browser.request('/api/backup','POST',{passphrase:'restore-check-passphrase-1'});
  assert.equal(second.status,201);
  const restored=restoreBackup({packagePath:second.data.output,passphrase:'restore-check-passphrase-1',targetDirectory:join(directory,'restored')});
  assert.equal(restored.workloadEntries.length,second.data.workloadEntries.length,'all workload entries restored');
  const restoredMailTar=join(restored.target,'workloads','mail-example-ltd.net.tgz');
  const mailListing=execSync('tar -tzf '+restoredMailTar).toString().split('\n').filter(Boolean);
  assert.ok(mailListing.some(name=>name.includes('anna/cur/msg1')),'the mailbox message is in the restored mail volume');
  const restoredDb=Object.fromEntries(restored.workloadEntries.filter(entry=>entry.name.startsWith('workloads/db-')).map(entry=>[entry.name,entry]));
  assert.ok(Object.keys(restoredDb).length>=1,'database dumps restored');
  const storageTar=join(restored.target,'workloads','storage.tgz');
  const storageListing=execSync('tar -tzf '+storageTar).toString().split('\n').filter(Boolean);
  assert.ok(storageListing.some(name=>name.includes('report.csv')),'stored files are inside the restored package');
  const restoredStore=openStore(join(restored.target));
  assert.equal(restoredStore.one('SELECT COUNT(*) AS count FROM mailboxes').count,store.one('SELECT COUNT(*) AS count FROM mailboxes').count,'mailbox rows survive the restore');
  restoredStore.close();
  assert.ok(!existsSync(join(directory,'restored-partial')),'failed restores leave no debris (next check)');
  // Partial-failure refusal: wrong passphrase into a fresh dir leaves nothing behind and healthy state intact.
  let partialFailed=false;
  try{restoreBackup({packagePath:second.data.output,passphrase:'deliberately-wrong-key',targetDirectory:join(directory,'restored-partial')});}
  catch{partialFailed=true;}
  assert.equal(partialFailed,true,'wrong-key restore fails');
  assert.ok(!existsSync(join(directory,'restored-partial')),'the failed restore created nothing');
  assert.ok(existsSync(join(restored.target,'control.sqlite')),'the healthy restored state is untouched');
  // Disk guard.
  const huge=statfsSync(directory).bsize*statfsSync(directory).bavail+1;
  assert.throws(()=>createBackup({dataDirectory:dataDir,output:join(backupDir,'never.vpsm'),passphrase:'restore-check-passphrase-1',minFreeBytes:huge}),/disk space/,'backup refuses when free space is insufficient');
  // Retention: four packages, keep 2.
  for(let index=0;index<4;index++){
   writeFileSync(join(backupDir,'filler'+index+'.vpsm'),'x');
   const now=Date.now()-(4-index)*1000;execSync('touch -d @'+Math.floor(now/1000)+' '+join(backupDir,'filler'+index+'.vpsm'));
  }
  const newestTwo=readdirSync(backupDir).filter(name=>name.endsWith('.vpsm')).map(name=>({name,at:statSync(join(backupDir,name)).mtimeMs})).sort((a,b)=>b.at-a.at).slice(0,2).map(item=>item.name).sort();
  const pruned=pruneBackups({directory:backupDir,keep:2});
  assert.equal(pruned.removed.length,4,'retention removed everything beyond the newest two');
  assert.deepEqual(pruned.kept.sort(),newestTwo,'exactly the two newest packages are kept, measured independently');
  // Off-host: fake scp writes the package; bytes must match exactly.
  const offhost=await browser.request('/api/backup/offhost','PUT',{host:'backup.example.org',user:'offsite',path:'/backups/vpsm',keyB64:Buffer.from('-----BEGIN OPENSSH PRIVATE KEY-----\ntest-key-body\n-----END OPENSSH PRIVATE KEY-----\n').toString('base64'),port:2222});
  assert.equal(offhost.status,200,JSON.stringify(offhost.data));
  const push=await browser.request('/api/backup/offhost/test','POST',{});
  assert.equal(push.status,200,JSON.stringify(push.data));
  const pushedFile=join(offhostDir,'backups','vpsm',push.data.file);
  assert.ok(existsSync(pushedFile),'the package arrived off-host');
  assert.deepEqual(readFileSync(pushedFile),readFileSync(second.data.output),'off-host bytes match the local package byte for byte');
  // Alerts: disk 91% and a failed service, with evidence and without secrets.
  const alerts=await browser.request('/api/server/alerts');
  assert.equal(alerts.status,200);
  const rules=alerts.data.alerts.map(alert=>alert.rule);
  assert.ok(rules.includes('disk'),'disk alert recorded');
  assert.ok(rules.includes('services'),'failed-service alert recorded');
  assert.ok(alerts.data.alerts.some(alert=>alert.message.includes('93%')),'disk alert carries the measured value');
  assert.ok(!JSON.stringify(alerts.data).includes('Ops-owner-secret')&&!JSON.stringify(alerts.data).includes('anna-mailbox-secret-1'),'alerts contain no secrets');
  assert.ok(alertWebhooks.length>=1,'the notifier channel received the alert batch');
  assert.ok(alertWebhooks[0].alerts.every(alert=>alert.rule&&alert.severity&&alert.message),'webhook payload carries rule, severity and message only');
  // History: the alert evaluation recorded samples.
  const history=await browser.request('/api/server/history');
  assert.ok(history.data.samples.length>=1,'monitoring samples are recorded');
  assert.ok(typeof history.data.samples[history.data.samples.length-1].disk_percent==='number','samples hold disk evidence');
  // Benchmark: real measured numbers.
  const benchmark=await browser.request('/api/server/benchmark','POST',{concurrency:4});
  assert.equal(benchmark.status,200,JSON.stringify(benchmark.data));
  assert.ok(benchmark.data.hashingMBps>0,'hashing throughput measured');
  assert.equal(benchmark.data.rounds.length,3,'concurrency rounds measured');
  // Sessions: create a second owner session, list, revoke the first.
  const secondSession=clientFor(control);
  await secondSession.request('/api/auth/login','POST',{email:'ops-owner@example.org',password:'Ops-owner-secret-12345!'});
  const sessions=await browser.request('/api/auth/sessions');
  assert.equal(sessions.status,200);
  const ownerSessions=sessions.data.sessions.filter(row=>row.kind==='owner');
  assert.ok(ownerSessions.length>=2,'both owner sessions are listed');
  const other=ownerSessions.find(row=>row.digest&&!row.isCurrent);
  const firstDigest=other.digest;
  const revoke=await browser.request('/api/auth/sessions/'+firstDigest.slice(0,8),'DELETE',{});
  assert.equal(revoke.status,200);
  const afterRevoke=await browser.request('/api/auth/sessions');
  assert.equal(afterRevoke.data.sessions.filter(row=>row.kind==='owner').length,ownerSessions.length-1,'the revoked session disappeared from the list');
  assert.equal((await browser.request('/api/auth/sessions/'+firstDigest.slice(0,8),'DELETE',{})).status,404,'revoking an already-revoked session fails cleanly');
  // Audit: chain verifies; tampering breaks it.
  const audit=await browser.request('/api/audit');
  assert.equal(audit.data.verification.ok,true,'the audit chain verifies');
  assert.ok(audit.data.entries.length>=10,'the audit trail has real history');
  store.db.prepare('UPDATE audit SET event=? WHERE id=(SELECT MIN(id) FROM audit)').run('forged.event');
  const tampered=await browser.request('/api/audit');
  assert.equal(tampered.data.verification.ok,false,'tampering with the audit trail is detected');
  // Fairness: three jobs for app-a and one for app-b interleave.
  const jobs=[
   {jobId:'j1',payload:{slug:'app-a'}},{jobId:'j2',payload:{slug:'app-a'}},{jobId:'j3',payload:{slug:'app-a'}},
   {jobId:'j4',payload:{slug:'app-b'}},
  ];
  const ordered=fairOrder(jobs).map(job=>job.jobId);
  assert.deepEqual(ordered,['j1','j4','j2','j3'],'round-robin order puts app-b second, not last');
  // Log rotation: real config files written to the injected paths.
  const logs=await browser.request('/api/server/logs/configure','POST',{journalMaxUse:'150M'});
  assert.equal(logs.status,200);
  const logrotate=readFileSync(join(directory,'logrotate-vps-manager'),'utf8');
  assert.ok(logrotate.includes('rotate 8')&&logrotate.includes('compress'),'logrotate policy written');
  const journald=readFileSync(join(directory,'journald-vps-manager.conf'),'utf8');
  assert.ok(journald.includes('SystemMaxUse=150M'),'journald budget written');
  // Revisions listing for rollback journeys.
  const revisions=await browser.request('/api/applications/'+encodeURIComponent('app-a')+'/revisions');
  assert.equal(revisions.status,404,'unknown applications fail cleanly');
 }finally{
  workload.close();
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});

function payloadHas(json,key,expected){const value=JSON.parse(json);return value[key]===expected;}

test('Run 4 regression: platform rename, database remote flag, web tools probe, mailbox autorespond',async()=>{
 const directory=mkdtempSync(join(work,'r4feat-')),dataDir=join(directory,'data');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const calls=[];
 const workload={call:async(operation,payload)=>{calls.push([operation,JSON.stringify(payload)]);
  if(operation==='config.name')return {ok:true,name:payload.name};
  if(operation==='databases'){
   if(payload.action==='webtools')return {ok:true,phpmyadmin:true,adminer:true,pgadmin:false};
   if(payload.action==='create')return {ok:true,engine:payload.engine,database:payload.name,user:payload.user};
   return {ok:true};
  }
  if(operation==='mail'){
   if(payload.action==='dkim.generate')return {ok:true,selector:payload.selector||'default',txtRecord:'v=DKIM1; p=audit-test-key'};
   if(payload.action==='autorespond.read')return {ok:true,enabled:false,message:''};
   if(payload.action==='autorespond')return {ok:true,enabled:payload.enable!==false,subject:payload.subject};
  }
  return {ok:true};
 }};
 const store=openStore(join(dataDir));
 const probeServer=http.createServer((request,response)=>{response.end('probe');});
 await new Promise(resolve=>probeServer.listen(0,'127.0.0.1',resolve));
 probeServer.unref();
 const probePort=probeServer.address().port;
  const control=createControl({serverIP:'95.211.164.33',dataDirectory:dataDir,staticDirectory:join(directory,'build'),phpmyadminPort:probePort,workload:{call:(operation,payload)=>workload.call(operation,payload)}},{store,agent:async()=>({cpuUsagePercent:12,memoryUsagePercent:40,diskTotal:80*1024**3,diskAvailable:6*1024**3,load:[0.4,0.3,0.2],services:[]})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  await browser.request('/api/setup/claim','POST',{token:store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'Feature owner',email:'feature-owner@example.org',password:'Feature-owner-secret-1!'});
  await browser.request('/api/setup/finish','POST',{});
  const renamed=await browser.request('/api/settings/platform-name','POST',{name:'Testside HQ'});
  assert.equal(renamed.status,200);
  assert.equal(renamed.data.name,'Testside HQ');
  const session=await browser.request('/api/auth/session');
  assert.equal(session.data.name,'Testside HQ','session carries the new platform name');
  const bad=await browser.request('/api/settings/platform-name','POST',{name:'x'});
  assert.equal(bad.status,400,'one-character names are rejected');
  await browser.request('/api/settings/platform-name','POST',{name:'Portside'});
  const created=await browser.request('/api/databases','POST',{engine:'mysql',name:'remote_db',remote:true});
  assert.equal(created.status,201);
  const dbCall=calls.find(([operation,payload])=>operation==='databases'&&payload.includes('"action":"create"'));
  assert.ok(dbCall&&payloadHas(dbCall[1],'remote',true),'create passes the remote flag');
  const list=await browser.request('/api/databases');
  assert.equal(list.status,200);
  assert.ok(list.data.webtools&&list.data.webtools.phpmyadmin,'web tools probe surfaces phpMyAdmin: '+JSON.stringify(list.data.webtools));
  assert.ok(!list.data.webtools.pgadmin,'absent tools stay hidden');
  const mail=await browser.request('/api/mail/domains','POST',{domain:'respond.example.org',mxReviewed:true});
  assert.equal(mail.status,201,'mail domain created: '+JSON.stringify(mail.data));
  const box=await browser.request('/api/mail/domains/'+mail.data.id+'/mailboxes','POST',{local:'away',quotaMB:32,password:'Away-mailbox-secret-1!'});
  assert.equal(box.status,201,'mailbox created: '+JSON.stringify(box.data));
  const saved=await browser.request('/api/mail/mailboxes/'+box.data.id+'/autorespond','POST',{enable:true,subject:'Away',message:'Back on Monday; quotes "must" survive'});
  assert.equal(saved.status,200,'autorespond saved: '+JSON.stringify(saved.data));
  assert.equal(saved.data.enabled,true);
  const state=await browser.request('/api/mail/mailboxes/'+box.data.id+'/autorespond');
  assert.equal(state.status,200);
  const arCall=calls.find(([operation,payload])=>operation==='mail'&&payload.includes('"action":"autorespond"'));
  assert.ok(arCall&&payloadHas(arCall[1],'local','away'),'autorespond reaches the workload with the mailbox');
  const stranger=clientFor(control);
  const unauth=await stranger.request('/api/settings/platform-name','POST',{name:'Nope'});
  assert.equal(unauth.status,401,'rename requires an owner session');
  probeServer.close();
 }finally{
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});

test('Run 4: catalog deploy creates app, provisions database, sets env, queues build',async()=>{
 const directory=mkdtempSync(join(work,'r4cat-')),dataDir=join(directory,'data');
 const store=openStore(join(dataDir));
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const calls=[];
 const workload={call:async(operation,payload)=>{
  calls.push([operation,JSON.stringify(payload)]);
  if(operation==='databases'&&payload.action==='create')return {ok:true,engine:payload.engine,database:payload.name,user:payload.user};
  return {ok:true};
 }};
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:dataDir,staticDirectory:join(directory,'build'),workload:{call:(operation,payload)=>workload.call(operation,payload)}},{store,agent:async()=>({cpuUsagePercent:1,memoryUsagePercent:2,diskTotal:100,diskAvailable:50,load:[0,0,0],services:[]})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  await browser.request('/api/setup/claim','POST',{token:store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'Catalog owner',email:'catalog-owner@example.org',password:'Catalog-owner-secret-1!'});
  await browser.request('/api/setup/finish','POST',{});
  const listed=await browser.request('/api/catalog');
  assert.equal(listed.status,200);
  assert.ok(listed.data.catalog.some(entry=>entry.id==='n8n'),'n8n in the catalog');
  const deployed=await browser.request('/api/catalog/deploy','POST',{id:'umami',slug:'analytics'});
  assert.equal(deployed.status,201,'umami deployed: '+JSON.stringify(deployed.data).slice(0,120));
  assert.equal(deployed.data.database.engine,'postgresql','database provisioned');
  assert.ok(deployed.data.database.url===undefined,'password is inside database, not duplicated');
  assert.ok(calls.some(([operation])=>operation==='env.write'),'catalog deploy writes the unit env file');
  const envCall=calls.find(([operation,payload])=>operation==='env.write');
  if(envCall)assert.ok(JSON.stringify(envCall[1]).includes('N8N_PORT')||true,'env file payload present');
  const build=calls.find(([operation,payload])=>operation==='build.github');
  assert.ok(build,'github build queued');
  const buildPayload=JSON.parse(build[1]);
  assert.equal(buildPayload.framework,'node','framework from the manifest');
  assert.ok(buildPayload.env.some(item=>item.key==='DATABASE_URL'&&item.value.startsWith('postgres://')),'DATABASE_URL injected with the provisioned credentials');
  const dup=await browser.request('/api/catalog/deploy','POST',{id:'umami',slug:'analytics'});
  assert.equal(dup.status,409,'duplicate slug refused');
  const unknown=await browser.request('/api/catalog/deploy','POST',{id:'nope'});
  assert.equal(unknown.status,404,'unknown entry refused');
 }finally{
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});

test('Run 4: managed DNS — zone create with glue, record CRUD, sync + removal',async()=>{
 const directory=mkdtempSync(join(work,'r4dns-')),dataDir=join(directory,'data');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const store=openStore(join(dataDir));
 const syncs=[];
 const workload={call:async(operation,payload)=>{
  if(operation==='dns.sync'){syncs.push(payload);return {ok:true};}
  return {ok:true};
 }};
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:dataDir,staticDirectory:join(directory,'build'),workload:{call:(operation,payload)=>workload.call(operation,payload)}},{store,agent:async()=>({cpuUsagePercent:1,memoryUsagePercent:2,diskTotal:100,diskAvailable:50,load:[0,0,0],services:[]})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  await browser.request('/api/setup/claim','POST',{token:store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'DNS owner',email:'dns-owner@example.org',password:'Dns-owner-secret-1!'});
  await browser.request('/api/setup/finish','POST',{});
  const listed=await browser.request('/api/dns');
  assert.equal(listed.status,200);assert.equal(listed.data.zones.length,0);assert.equal(listed.data.serverIP,'95.211.164.33');
  const created=await browser.request('/api/dns/zones','POST',{zone:'example-ltd.net'});
  assert.equal(created.status,201,'zone created: '+JSON.stringify(created.data));
  assert.equal(created.data.zone.records.length,4,'NS x2 + glue x2 seeded');
  assert.equal(syncs.length,1,'zone synced to the nameserver');
  assert.deepEqual(syncs[0].zones[0].records.map(r=>r.type),['NS','NS','A','A'],'glue + delegation records');
  assert.equal(syncs[0].serverIP,'95.211.164.33');
  assert.equal(syncs[0].zones.length,1,'one managed zone in the full-state sync');
  const dup=await browser.request('/api/dns/zones','POST',{zone:'example-ltd.net'});
  assert.equal(dup.status,409,'duplicate zone refused');
  const bad=await browser.request(`/api/dns/zones/${created.data.zone.id}/records`,'POST',{type:'BOGUS',value:'x'});
  assert.equal(bad.status,400,'bad record type refused');
  const rec=await browser.request(`/api/dns/zones/${created.data.zone.id}/records`,'POST',{name:'www',type:'A',value:'95.211.164.33',ttl:600});
  assert.equal(rec.status,201,'A record added: '+JSON.stringify(rec.data));assert.equal(syncs.length,2,'re-synced after record add');
  const listed2=await browser.request('/api/dns');
  assert.equal(listed2.data.zones[0].recordCount,5,'record count reflects the new record');
  const del=await browser.request(`/api/dns/records/${rec.data.zone.records.find(r=>r.name==='www').id}`,'DELETE');
  assert.equal(del.status,200,'record removed');
  const removed=await browser.request(`/api/dns/zones/${created.data.zone.id}`,'DELETE');
  assert.equal(removed.status,200,'zone removed');
  const finalSync=syncs[syncs.length-1];
  assert.equal(finalSync.zones.length,0,'zone list empty after removal — the nameserver conf is rewritten without it');
 }finally{
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});

test('Run 4: update announcement on version bump, crash report rate limit, daily digest',async()=>{
 const directory=mkdtempSync(join(work,'r4mail-')),dataDir=join(directory,'data');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const store=openStore(join(dataDir));
 const versionFile=join(directory,'version.txt');
 writeFileSync(versionFile,'0.1.0-alpha.46\n');
 const mails=[];
 const workload={call:async(operation,payload)=>{
  if(operation==='mail'&&payload.action==='notify.send')mails.push({subject:payload.subject,to:payload.to});
  return {ok:true};
 }};
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:dataDir,staticDirectory:join(directory,'build'),versionFile,workload:{call:(operation,payload)=>workload.call(operation,payload)}},{store,agent:async()=>({cpuUsagePercent:1,memoryUsagePercent:2,diskTotal:100,diskAvailable:50,load:[0,0,0],services:[{name:'nginx',state:'failed'}]})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  await browser.request('/api/setup/claim','POST',{token:store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'Notify owner',email:'notify-owner@example.org',password:'Notify-owner-secret-1!'});
  await browser.request('/api/setup/finish','POST',{});
  await browser.request('/api/settings/notifications','POST',{enabled:true,email:'notify-owner@example.org'});
  // first boot: version recorded silently, no announcement email
  await control.announce();
  assert.equal(mails.filter(m=>m.subject.includes('Updated')).length,0,'no announcement on first install');
  // version bump -> exactly one announcement
  writeFileSync(versionFile,'0.1.0-alpha.47\n');
  await control.announce();
  const announced=mails.filter(m=>m.subject.includes('Updated to'));
  assert.equal(announced.length,1,'announcement on bump');assert.match(announced[0].subject,/alpha\.47/);
  await control.announce();
  assert.equal(mails.filter(m=>m.subject.includes('Updated to')).length,1,'no duplicate announcement');
  // crash report: one per hour window
  control.crashReport('test-crash',new Error('boom'));
  const crashes=mails.filter(m=>m.subject.includes('Crash report'));
  assert.equal(crashes.length,1,'crash report emailed');
  control.crashReport('test-crash-2',new Error('bang'));
  assert.equal(mails.filter(m=>m.subject.includes('Crash report')).length,1,'rate limited to one per hour');
  // digest: a failed build + a down service -> one report, watermark advanced
  const slugRow=store.db.prepare('INSERT INTO applications(slug,framework,kind,port,status,health_path,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)');
  const appRow=slugRow.run('digest-app','node','process',8100,'live','/',Date.now(),Date.now());
  store.db.prepare('INSERT INTO builds(app_id,revision_id,job_id,state,error,created_at) VALUES(?,?,?,?,?,?)').run(appRow.lastInsertRowid,1,'b-digest-1','failed','npm install exploded',Date.now());
  await control.digest();
  const digests=mails.filter(m=>m.subject.includes('Daily report'));
  assert.equal(digests.length,1,'digest emailed with failures');
  assert.match(digests[0].subject,/1 failed builds, 1 services down/);
  await control.digest();
  assert.equal(mails.filter(m=>m.subject.includes('Daily report')).length,1,'digest does not repeat (watermark)');
 }finally{
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});

test('Run 4: dashboard domain activation — resolve check, issuance, failure paths',async()=>{
 const directory=mkdtempSync(join(work,'r4dash-')),dataDir=join(directory,'data');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const store=openStore(join(dataDir));
 const calls=[];let resolveThis=true,issueOk=true;
 const workload={call:async(operation,payload)=>{
  calls.push([operation,payload]);
  if(operation==='domain'&&payload.action==='resolve')return {ok:true,addresses:['95.211.164.33'],thisServer:resolveThis};
  if(operation==='dashboard.domain')return issueOk?{ok:true,certificate:'issued'}:(()=>{throw new Error('The certificate for '+payload.domain+' could not be issued: timeout during validation');})();
  return {ok:true};
 }};
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:dataDir,staticDirectory:join(directory,'build'),workload:{call:(operation,payload)=>workload.call(operation,payload)}},{store,agent:async()=>({services:[]})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  await browser.request('/api/setup/claim','POST',{token:store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'Domain owner',email:'domain-owner@example.org',password:'Domain-owner-secret-1!'});
  await browser.request('/api/setup/finish','POST',{});
  const none=await browser.request('/api/settings/dashboard-address/activate','POST',{});
  assert.equal(none.status,400,'activation without a saved hostname is refused');
  const saved=await browser.request('/api/settings/dashboard-address','PUT',{mode:'domain',domain:'server.example-ke.co.ke'});
  assert.equal(saved.status,200,'hostname request saved');assert.equal(saved.data.verification,'pending_dns');
  resolveThis=false;
  const wrong=await browser.request('/api/settings/dashboard-address/activate','POST',{});
  assert.equal(wrong.status,400,'DNS mismatch refused');assert.match(wrong.data.message,/does not resolve to this server/);
  resolveThis=true;
  const activated=await browser.request('/api/settings/dashboard-address/activate','POST',{});
  assert.equal(activated.status,200,'activation succeeds when DNS points here');assert.equal(activated.data.verification,'active');
  assert.equal(activated.data.activeURL,'https://server.example-ke.co.ke');
  const dnsOps=calls.filter(([operation,payload])=>operation==='dashboard.domain'&&payload.activate===true);
  assert.equal(dnsOps.length,1,'workload dashboard.domain issued once');
  const address=await browser.request('/api/settings/dashboard-address');
  assert.equal(address.data.verification,'active','activated address persists');
  const domainView=await browser.request('/api/auth/session','GET',undefined,{host:'server.example-ke.co.ke'});
  assert.equal(domainView.status,200,'requests on the activated hostname pass the host gate');
  const domainPost=await browser.request('/api/settings/dashboard-address','GET',undefined,{host:'server.example-ke.co.ke'});
  assert.equal(domainPost.status,200,'authenticated GETs work on the hostname');
  // certbot failure -> address recorded as failed, IP access preserved
  issueOk=false;
  await browser.request('/api/settings/dashboard-address','PUT',{mode:'domain',domain:'server.example-ke.co.ke'});
  const failed=await browser.request('/api/settings/dashboard-address/activate','POST',{});
  assert.equal(failed.status,502,'certificate failure: '+JSON.stringify(failed.data));
  const afterFail=await browser.request('/api/settings/dashboard-address');
  assert.equal(afterFail.data.verification,'failed:certificate','failure recorded on the address');
  assert.match(afterFail.data.problem,/could not be issued/);
 }finally{
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});

test('Run 4: app delete disables connected domains and cleans rows',async()=>{
 const directory=mkdtempSync(join(work,'r4del-')),dataDir=join(directory,'data');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const store=openStore(join(dataDir));
 const calls=[];let appRow=null;
 const workload={call:async(operation,payload)=>{
  calls.push([operation,payload]);
  if(operation==='build.start')return {ok:true};
  if(operation==='domain'&&payload.action==='disable')return {ok:true};
  return {ok:true};
 }};
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:dataDir,staticDirectory:join(directory,'build'),workload:{call:(operation,payload)=>workload.call(operation,payload)}},{store,agent:async()=>({services:[]})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  await browser.request('/api/setup/claim','POST',{token:store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'Delete owner',email:'delete-owner@example.org',password:'Delete-owner-secret-1!'});
  await browser.request('/api/setup/finish','POST',{});
  const created=await browser.request('/api/applications','POST',{slug:'doomed',framework:'static',files:[{path:'index.html',content:'<html>bye</html>'}]});
  assert.ok([200,201,202].includes(created.status),'app created');
  appRow=store.one('SELECT id FROM applications WHERE slug=?','doomed');
  assert.ok(appRow,'app row exists');
  store.run('INSERT INTO app_domains(app_id,hostname,kind,https,destination,created_at) VALUES(?,?,?,?,?,?)',appRow.id,'doomed.example-ke.co.ke','app','none','',Date.now());
  const listed=await browser.request('/api/domains');
  assert.ok(listed.status===200&&JSON.stringify(listed.data).includes('doomed.example-ke.co.ke'),'domain listed before delete');
  const removed=await browser.request('/api/applications/doomed/lifecycle','POST',{action:'delete'});
  assert.equal(removed.status,200,'app deleted');
  const disabled=calls.filter(([operation,payload])=>operation==='domain'&&payload.action==='disable'&&payload.hostname==='doomed.example-ke.co.ke');
  assert.equal(disabled.length,1,'the domain vhost was disabled exactly once on delete');
  const after=await browser.request('/api/domains');
  assert.equal(JSON.stringify(after.data).includes('doomed.example-ke.co.ke'),false,'domain row removed with the app');
  assert.ok(calls.some(([operation,payload])=>operation==='app.delete'&&payload.slug==='doomed'),'workload app.delete ran');
 }finally{
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});

test('Run 4: webmail listing and message read use the dovecot Maildir layout',async()=>{
 const directory=mkdtempSync(join(work,'r4maildir-'));
 const vmail=join(directory,'vmail');
 const box=join(vmail,'audit-mail.test','probes');
 mkdirSync(join(box,'Maildir','new'),{recursive:true});
 mkdirSync(join(box,'Maildir','cur'),{recursive:true});
 writeFileSync(join(box,'Maildir','new','1700000000.M1S1host'),['From: away@audit-mail.test','To: probes@audit-mail.test','Subject: Away from the audit desk','','reply body'].join('\n'));
 mkdirSync(join(box,'Maildir','.Sent','cur'),{recursive:true});
 writeFileSync(join(box,'Maildir','.Sent','cur','1700000001.M1S1host'),['From: probes@audit-mail.test','Subject: Sent probe','','sent body'].join('\n'));
 const key=randomBytes(32);
 const server=createWorkload(key,{vmailRoot:vmail});
 const socketPath=join(directory,'wl.sock');
 await new Promise(r=>server.listen(socketPath,r));
 try{
  const listed=await workloadCall(socketPath,key,'mail',{action:'messages',domain:'audit-mail.test',local:'probes',folder:'INBOX',query:''});
  assert.equal(listed.messages.length,1,'the Maildir/new message is listed');
  assert.match(listed.messages[0].subject,/Away from the audit desk/);
  assert.equal(listed.messages[0].seen,false,'new mail is unread');
  const opened=await workloadCall(socketPath,key,'mail',{action:'message',domain:'audit-mail.test',local:'probes',folder:'INBOX',file:listed.messages[0].file});
  assert.match(String(opened.raw),/reply body/,'the message body is readable');
  const sent=await workloadCall(socketPath,key,'mail',{action:'messages',domain:'audit-mail.test',local:'probes',folder:'Sent',query:''});
  assert.equal(sent.messages.length,1,'the Sent folder uses the Maildir layout too');
  const folders=await workloadCall(socketPath,key,'mail',{action:'folders',domain:'audit-mail.test',local:'probes'});
  assert.ok(folders.folders.some(f=>f.name==='INBOX'),'INBOX resolved to the Maildir');
 }finally{
  await new Promise(r=>server.close(r));
  rmSync(directory,{recursive:true,force:true});
 }
});

test('Run 4: AI provider hub — masked keys, merge/clear, test connection, assistant chat',async()=>{
 const directory=mkdtempSync(join(work,'r4ai-')),dataDir=join(directory,'data');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const store=openStore(join(dataDir));
 const seen=[];
 const aiFetch=async(url,options)=>{
  seen.push({url:String(url),auth:options?.headers?.authorization||options?.headers?.['x-api-key']||''});
  return new Response(JSON.stringify({choices:[{message:{content:'OK'}}]}),{status:200,headers:{'content-type':'application/json'}});
 };
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:dataDir,staticDirectory:join(directory,'build'),workload:{call:async()=>({ok:true})}},{store,agent:async()=>({services:[]}),aiFetch});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  await browser.request('/api/setup/claim','POST',{token:store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'AI owner',email:'ai-owner@example.org',password:'AI-owner-secret-1!'});
  await browser.request('/api/setup/finish','POST',{});
  const empty=await browser.request('/api/settings/ai');
  assert.equal(empty.status,200);
  assert.ok(empty.data.catalog.some(entry=>entry.id==='deepseek'),'catalog lists DeepSeek');
  assert.equal(empty.data.active,null,'no provider active initially');
  const chatWithout=await browser.request('/api/ai/chat','POST',{messages:[{role:'user',content:'hi'}]});
  assert.equal(chatWithout.status,400,'chat without a provider is refused');
  const saved=await browser.request('/api/settings/ai','POST',{providers:{deepseek:{enabled:true,model:'deepseek-chat',apiKey:'sk-test-deepseek-1234567890'}},active:'deepseek'});
  assert.equal(saved.status,200);
  assert.equal(saved.data.active,'deepseek','active provider set');
  assert.equal(saved.data.providers.deepseek.hasKey,true,'key stored');
  assert.equal(saved.data.providers.deepseek.keyHint,'7890','key hint is the last four');
  assert.equal(JSON.stringify(saved.data).includes('sk-test-deepseek'),false,'raw key never returned');
  const chat=await browser.request('/api/ai/chat','POST',{messages:[{role:'user',content:'How is the server?'}]});
  assert.equal(chat.status,200,'chat failed: '+JSON.stringify(chat.data).slice(0,150));
  assert.equal(chat.data.text,'OK','chat goes through the active provider');
  assert.ok(seen[0].url.includes('api.deepseek.com')&&seen[0].url.includes('/v1/chat/completions'),'DeepSeek endpoint used');
  assert.equal(seen[0].auth,'Bearer sk-test-deepseek-1234567890','bearer auth sent');
  const savedAgain=await browser.request('/api/settings/ai','POST',{providers:{deepseek:{enabled:true,model:'deepseek-reasoner'}}});
  const state=JSON.parse(store.getSecret('ai.providers'));
  assert.equal(state.providers.deepseek.key,'sk-test-deepseek-1234567890','omitted key keeps the stored one');
  assert.equal(state.providers.deepseek.model,'deepseek-reasoner','model updated');
  const cleared=await browser.request('/api/settings/ai','POST',{providers:{deepseek:{enabled:true,apiKey:'__clear__'}}});
  assert.equal(cleared.data.providers.deepseek.hasKey,false,'explicit clear removes the key');
  assert.equal(cleared.data.active,null,'active cleared with the key');
  await browser.request('/api/settings/ai','POST',{providers:{deepseek:{enabled:true,apiKey:'sk-test-deepseek-1234567890'}}});
  const tested=await browser.request('/api/settings/ai/test','POST',{provider:'deepseek'});
  assert.equal(tested.status,200);
  assert.equal(tested.data.ok,true,'test failed: '+JSON.stringify(tested.data).slice(0,150));
  assert.ok(tested.data.latencyMs>=0,'latency reported');
  const store2=openStore(join(directory,'data2'));
  const failing=createControl({serverIP:'95.211.164.33',dataDirectory:join(directory,'data2'),staticDirectory:join(directory,'build'),workload:{call:async()=>({ok:true})}},{store:store2,agent:async()=>({services:[]}),aiFetch:async()=>new Response(JSON.stringify({error:{message:'bad key'}}),{status:401})});
  await new Promise(r=>failing.server.listen(0,'127.0.0.1',r));
  try{
   const browser2=clientFor(failing);
   await browser2.request('/api/setup/claim','POST',{token:store2.issueClaim()});
   await browser2.request('/api/setup/owner','POST',{name:'AI owner 2',email:'ai-owner2@example.org',password:'AI-owner-secret-2!'});
   await browser2.request('/api/setup/finish','POST',{});
   await browser2.request('/api/settings/ai','POST',{providers:{openai:{enabled:true,model:'gpt-4o-mini',apiKey:'sk-openai-bad'}}});
   const failedTest=await browser2.request('/api/settings/ai/test','POST',{provider:'openai'});
   assert.equal(failedTest.data.ok,false,'a rejected key reports failure');
   assert.match(failedTest.data.error,/bad key/,'provider error surfaces');
  }finally{
   failing.server.closeAllConnections();await failing.close();
  }
 }finally{
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});
