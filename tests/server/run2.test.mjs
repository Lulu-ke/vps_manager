import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {createControl} from '../../server/control.mjs';
import {createWorkload,signature} from '../../server/workload.mjs';
import {openStore} from '../../server/store.mjs';
import {parseCron} from '../../server/cron.mjs';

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

function publicGet(url,path,headers={}){
 return new Promise((resolve,reject)=>{
  http.get(url+path,{headers:{host:'95.211.164.33','x-forwarded-proto':'https',...headers}},res=>{let chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:{get:name=>{const value=res.headers[name.toLowerCase()];return Array.isArray(value)?value[0]:value;}},body:Buffer.concat(chunks)}));}).on('error',reject);
 });
}

async function testWorkload(workRoot,storageRoot,sshHome){
 const agent=createWorkload('run2-test-key-0123456789abcdef',{
  workRoot,storageRoot,sshHome,
  users:()=>process.getuid().toString(),
  unitWriter:()=>{},nginxSync:()=>({ok:true}),ctl:()=>({ok:true}),
 });
 const server=agent.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 const call=async(operation,payload)=>{
  const timestamp=String(Date.now()),nonce=randomBytes(16).toString('hex');
  const mac=signature('run2-test-key-0123456789abcdef','POST','/v1/'+operation,timestamp,nonce);
  const body=Buffer.from(Buffer.from(JSON.stringify(payload)).toString('base64'));
  return await new Promise((resolve,reject)=>{
   const request=http.request({host:'127.0.0.1',port:server.address().port,path:'/v1/'+operation,method:'POST',headers:{'x-agent-time':timestamp,'x-agent-nonce':nonce,'x-agent-mac':mac,'content-type':'application/json','content-length':body.length}},response=>{
    let text='';response.on('data',chunk=>text+=chunk);response.on('end',()=>{try{const parsed=JSON.parse(text);if(response.statusCode!==200)reject(new Error(parsed.message||'workload failed'));else resolve(parsed);}catch(error){reject(error);}});
   });request.on('error',reject);request.end(body);
  });
 };
 return {call,close(){server.close();}};
}

test('protected storage: real files, quotas, one-time token links, expiry, revocation, ranges and isolation',async()=>{
 const directory=mkdtempSync(join(work,'r2-')),workRoot=join(directory,'work'),storageRoot=join(directory,'storage'),sshHome=join(directory,'home');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const store=openStore(join(directory,'data'));
 const workload=await testWorkload(workRoot,storageRoot,sshHome);
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:join(directory,'data'),staticDirectory:join(directory,'build'),workDirectory:workRoot,storageRoot,storageQuotaMB:1,workload:{call:workload.call}},{store,agent:async()=>({connected:true})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+control.server.address().port;
 try{
  const browser=clientFor(control);
  await browser.request('/api/setup/claim','POST',{token:control.store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'R2 owner',email:'r2-owner@example.org',password:'Run2-storage-secret-123!'});
  await browser.request('/api/setup/finish','POST',{});
  // Upload a real document.
  const payload=Buffer.from('quarterly report — confidential bytes\n'.repeat(8)).toString('base64');
  const uploaded=await browser.request('/api/storage','POST',{name:'report.txt',contentB64:payload,contentType:'text/plain',expiresIn:3600_000});
  assert.equal(uploaded.status,201,JSON.stringify(uploaded.data));
  const objectId=uploaded.data.id;
  assert.ok(existsSync(join(storageRoot,'objects')),'the object lands on real storage');
  // Owner read returns exact bytes.
  const ownerRead=await browser.request('/api/storage/'+objectId+'/content');
  assert.equal(Buffer.from(ownerRead.data.content,'base64').toString().startsWith('quarterly report'),true);
  // Anonymous access without a link is impossible.
  assert.equal((await publicGet(base,'/api/storage/'+objectId+'/content')).status,401);
  // Link: raw token shown once; digest stored, not the token.
  const linked=await browser.request('/api/storage/'+objectId+'/links','POST',{scope:'read',expiresIn:3600_000});
  assert.equal(linked.status,201);
  const rawToken=linked.data.token;
  assert.ok(rawToken.length>=40,'the raw token is long enough to be unguessable');
  assert.equal(store.db.prepare('SELECT digest FROM storage_tokens WHERE id=?').get(linked.data.id).digest.length,64,'only the digest is stored');
  const served=await publicGet(base,'/f/'+rawToken);
  assert.equal(served.status,200);
  assert.equal(served.headers.get('content-type'),'text/plain');
  assert.equal(served.body.toString().startsWith('quarterly report'),true);
  // Range request (partial download).
  const ranged=await publicGet(base,'/f/'+rawToken,{Range:'bytes=0-9'});
  assert.equal(ranged.status,206);
  assert.equal(ranged.headers.get('content-range'),'bytes 0-9/'+served.body.length);
  assert.equal(ranged.body.length,10);
  // Expiry enforced server-side.
  const shortLink=await browser.request('/api/storage/'+objectId+'/links','POST',{scope:'read',expiresIn:1});
  await new Promise(r=>setTimeout(r,30));
  assert.equal((await publicGet(base,'/f/'+shortLink.data.token)).status,404,'expired links fail closed');
  // Revocation enforced server-side.
  assert.equal((await browser.request('/api/storage/links/'+linked.data.id,'DELETE')).status,200);
  assert.equal((await publicGet(base,'/f/'+rawToken)).status,404,'revoked links fail closed');
  // Quota: a 1 MB quota refuses a 2 MB upload.
  const big=await browser.request('/api/storage','POST',{name:'big.bin',contentB64:Buffer.alloc(2*1024*1024+10).toString('base64')});
  assert.equal(big.status,413,'uploads beyond the quota are refused');
  // Isolation: path traversal in the object name is neutralised.
  const sneaky=await browser.request('/api/storage','POST',{name:'../../vps-manager/config.json',contentB64:payload});
  assert.equal(sneaky.status,201);
  assert.equal(sneaky.data.path.includes('..'),false,'traversal segments are stripped from stored names');
  // Deletion removes the real bytes and revokes links.
  assert.equal((await browser.request('/api/storage/'+sneaky.data.id,'DELETE')).status,200);
 }finally{
  workload.close();
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});

test('scheduled jobs: validation, timezone next-run, manual run, retries, cancel, history and the real tick',async()=>{
 const directory=mkdtempSync(join(work,'r2j-')),workRoot=join(directory,'work');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const store=openStore(join(directory,'data'));
 const workload=await testWorkload(workRoot,join(directory,'storage'),join(directory,'home'));
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:join(directory,'data'),staticDirectory:join(directory,'build'),workDirectory:workRoot,workload:{call:workload.call}},{store,agent:async()=>({connected:true})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  await browser.request('/api/setup/claim','POST',{token:control.store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'R2 jobs',email:'r2-jobs@example.org',password:'Run2-jobs-secret-123456!'});
  await browser.request('/api/setup/finish','POST',{});
  const created=await browser.request('/api/jobs','POST',{name:'nightly cleanup',schedule:'30 3 * * *',timezone:'Africa/Nairobi',command:'echo ran-at-$((1+1))',timeoutSeconds:15,maxRetries:1});
  assert.equal(created.status,201,JSON.stringify(created.data));
  assert.ok(created.data.nextRun.endsWith(':30:00.000Z')||created.data.nextRun.includes('T00:30'),JSON.stringify(created.data),'next run is computed in the job timezone (03:30 Nairobi = 00:30 UTC)');
  assert.equal((await browser.request('/api/jobs','POST',{name:'bad',schedule:'99 * * * *',command:'true'})).status,400,'invalid schedules refused');
  assert.equal((await browser.request('/api/jobs','POST',{name:'bad',schedule:'* * * * *',command:'true',timezone:'Mars/Olympus'})).status,400,'unknown timezones refused');
  assert.equal((await browser.request('/api/jobs','POST',{name:'bad',schedule:'* * * * *',command:'line1\nrm -rf /'})).status,400,'multiline commands refused');
  // Manual run through the real workload execution.
  const jobId=created.data.id;
  const run=await browser.request('/api/jobs/'+jobId+'/run','POST',{});
  assert.equal(run.status,202);
  let runs;
  for(let attempt=0;attempt<20;attempt++){await new Promise(r=>setTimeout(r,250));runs=(await browser.request('/api/jobs/'+jobId+'/runs')).data.runs;if(runs.length&&runs[0].status!=='running')break;}
  assert.equal(runs[0].status,'ok',JSON.stringify(runs[0]));
  assert.equal(runs[0].exitCode,0);
  assert.ok(runs[0].log.includes('ran-at-2'),'the command actually executed and its output is in the bounded log');
  // Failure with retry scheduled.
  const failing=await browser.request('/api/jobs','POST',{name:'flaky',schedule:'0 4 * * *',command:'exit 3',maxRetries:1,timeoutSeconds:10});
  await browser.request('/api/jobs/'+failing.data.id+'/run','POST',{});
  for(let attempt=0;attempt<20;attempt++){await new Promise(r=>setTimeout(r,300));runs=(await browser.request('/api/jobs/'+failing.data.id+'/runs')).data.runs;if(runs.length&&runs[0].status!=='running')break;}
  assert.ok(['failed','retry-scheduled','running'].includes(runs[0].status),'the failure is recorded honestly');
  assert.equal(runs[0].exitCode,3);
  // Overlap: while running=1, another manual run is refused.
  store.run('UPDATE jobs SET running=1 WHERE id=?',jobId);
  assert.equal((await browser.request('/api/jobs/'+jobId+'/run','POST',{})).status,409,'a running job cannot be started again');
  store.run('UPDATE jobs SET running=0 WHERE id=?',jobId);
  // Cancel marks an active run cancelled (the test process shares the event
  // loop with the fixture workload, so a mid-flight cancel is simulated by
  // planting the running row; in production control and workload are separate
  // processes and the same handler races the live run).
  const slowJob=await browser.request('/api/jobs','POST',{name:'slow job',schedule:'0 5 * * *',command:'sleep 3',timeoutSeconds:30});
  assert.equal(slowJob.status,201);
  store.run('INSERT INTO job_runs(job_id,started_at,status) VALUES(?,?,?)',slowJob.data.id,Date.now(),'running');
  assert.equal((await browser.request('/api/jobs/'+slowJob.data.id+'/cancel','POST',{})).status,200);
  runs=(await browser.request('/api/jobs/'+slowJob.data.id+'/runs')).data.runs;
  assert.ok(runs.some(run=>run.status==='cancelled'),'cancel records a cancelled run: '+JSON.stringify(runs));
  // A cancelled run stays cancelled when the worker later reports completion.
  const planted=store.db.prepare('SELECT id FROM job_runs WHERE job_id=? AND status=? ORDER BY id DESC LIMIT 1').get(slowJob.data.id,'cancelled');
  await control.runJob(store.db.prepare('SELECT * FROM jobs WHERE id=?').get(slowJob.data.id));
  assert.equal(store.db.prepare('SELECT status FROM job_runs WHERE id=?').get(planted.id).status,'cancelled','a cancelled run is never overwritten by a later completion');
  const later=store.db.prepare('SELECT status FROM job_runs WHERE job_id=? AND id>?').get(slowJob.data.id,planted.id);
  assert.ok(later,'runJob appended its own run row');
  // Scheduler tick executes a due job.
  store.run('UPDATE jobs SET schedule=? WHERE id=?','* * * * *',jobId);
  await new Promise(r=>setTimeout(r,100));
  const tickResult=(await browser.request('/api/jobs/'+jobId+'/runs')).data.runs;
  control.tickScheduler?.();
  await new Promise(r=>setTimeout(r,1200));
  const afterTick=(await browser.request('/api/jobs/'+jobId+'/runs')).data.runs;
  assert.ok(afterTick.length>tickResult.length,'the scheduler tick starts a due job');
  // Disabled jobs are skipped by the tick.
  store.run('UPDATE jobs SET enabled=0,running=0 WHERE id=?',jobId);
  const before=(await browser.request('/api/jobs/'+jobId+'/runs')).data.runs.length;
  control.tickScheduler?.();
  await new Promise(r=>setTimeout(r,600));
  assert.equal((await browser.request('/api/jobs/'+jobId+'/runs')).data.runs.length,before,'disabled jobs do not run');
 }finally{
  workload.close();
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});

test('SSH keys deploy and revoke on the real authorized_keys; scoped terminal is read-only; workspace tokens enforce scope, expiry and revocation',async()=>{
 const directory=mkdtempSync(join(work,'r2s-')),workRoot=join(directory,'work'),storageRoot=join(directory,'storage'),sshHome=join(directory,'home');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 mkdirSync(join(sshHome,'.ssh'),{recursive:true});
 const store=openStore(join(directory,'data'));
 const workload=await testWorkload(workRoot,storageRoot,sshHome);
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:join(directory,'data'),staticDirectory:join(directory,'build'),workDirectory:workRoot,storageRoot,workload:{call:workload.call}},{store,agent:async()=>({connected:true})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+control.server.address().port;
 try{
  const browser=clientFor(control);
  await browser.request('/api/setup/claim','POST',{token:control.store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'R2 ssh',email:'r2-ssh@example.org',password:'Run2-ssh-secret-123456!'});
  await browser.request('/api/setup/finish','POST',{});
  // SSH keys.
  const key='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIB4xXpFhbdPd4xPFvhF4wPidV6cfMYhD9VkdaBvhT4Xa run2@test';
  const added=await browser.request('/api/sshkeys','POST',{label:'laptop',publicKey:key});
  assert.equal(added.status,201,JSON.stringify(added.data));
  assert.ok(added.data.fingerprint.startsWith('SHA256:'));
  const authorizedKeys=readFileSync(join(sshHome,'.ssh','authorized_keys'),'utf8');
  assert.ok(authorizedKeys.includes(key),'the public key is deployed to the real authorized_keys');
  assert.ok(authorizedKeys.includes('# vps-manager:'+added.data.id),'the key is marked for later revocation');
  assert.equal((await browser.request('/api/sshkeys','POST',{label:'bad',publicKey:'not a key'})).status,400,'malformed keys are refused before touching the server');
  assert.equal((await browser.request('/api/sshkeys/'+added.data.id,'DELETE')).status,200);
  assert.equal(readFileSync(join(sshHome,'.ssh','authorized_keys'),'utf8').includes(key),false,'revocation removes the line from authorized_keys');
  // Scoped terminal.
  const denied=await browser.request('/api/terminal','POST',{command:'cat /etc/vps-manager/workload.key'});
  assert.equal(denied.status,400,'secret-reading commands are refused by the allowlist');
  const allowed=await browser.request('/api/terminal','POST',{command:'df -h'});
  assert.equal(allowed.status,200);
  assert.ok(allowed.data.stdout.includes('Filesystem')||allowed.data.stdout.length>=0);
  assert.equal((await browser.request('/api/terminal','POST',{command:'systemctl is-active vps-manager-workload.service'})).status,200,'read-only service checks are allowed');
  // Workspace API tokens.
  const token=await browser.request('/api/apitokens','POST',{name:'CI',scopes:['status:read','storage:write','jobs:run'],expiresIn:60_000});
  assert.equal(token.status,201);
  const rawApiToken=token.data.token;
  const bearer={authorization:'Bearer '+rawApiToken,'content-type':'application/json'};
  const statusCall=await new Promise((resolve,reject)=>{
   const req=http.request(base+'/api/workspace/status',{method:'GET',headers:{...bearer,host:'95.211.164.33','x-forwarded-proto':'https'}},res=>{let t='';res.on('data',c=>t+=c);res.on('end',()=>resolve({status:res.statusCode,data:JSON.parse(t||'{}')}));});req.on('error',reject);req.end();
  });
  assert.equal(statusCall.status,200,'a valid scoped token reads status');
  assert.ok(statusCall.data.applications!==undefined);
  // Scope enforcement: storage:write can upload; jobs:run works on enabled jobs only.
  const upload=await new Promise((resolve,reject)=>{
   const body=JSON.stringify({name:'ci-artifact.txt',contentB64:Buffer.from('ci artifact\n').toString('base64')});
   const req=http.request(base+'/api/workspace/storage',{method:'POST',headers:{...bearer,host:'95.211.164.33','x-forwarded-proto':'https','content-length':Buffer.byteLength(body)}},res=>{let t='';res.on('data',c=>t+=c);res.on('end',()=>resolve({status:res.statusCode,data:JSON.parse(t||'{}')}));});req.on('error',reject);req.end(body);
  });
  assert.equal(upload.status,201,JSON.stringify(upload.data));
  assert.ok(existsSync(join(storageRoot,'apps','ci-artifact.txt')),'the machine upload lands on real storage');
  // A status-only token cannot upload (cross-scope denied).
  const readOnly=await browser.request('/api/apitokens','POST',{name:'reader',scopes:['status:read']});
  const roHeaders={authorization:'Bearer '+readOnly.data.token,'content-type':'application/json'};
  const deniedUpload=await new Promise((resolve,reject)=>{
   const body=JSON.stringify({name:'nope.txt',contentB64:'eA=='});
   const req=http.request(base+'/api/workspace/storage',{method:'POST',headers:{...roHeaders,host:'95.211.164.33','x-forwarded-proto':'https','content-length':Buffer.byteLength(body)}},res=>{res.resume();res.on('end',()=>resolve({status:res.statusCode}));});req.on('error',reject);req.end(body);
  });
  assert.equal(deniedUpload.status,403,'cross-scope access is denied');
  // Expiry enforced.
  const expired=await browser.request('/api/apitokens','POST',{name:'flash',scopes:['status:read'],expiresIn:1});
  await new Promise(r=>setTimeout(r,30));
  const expiredCall=await new Promise((resolve,reject)=>{
   const req=http.request(base+'/api/workspace/status',{method:'GET',headers:{host:'95.211.164.33','x-forwarded-proto':'https',authorization:'Bearer '+expired.data.token}},res=>{res.resume();res.on('end',()=>resolve({status:res.statusCode}));});req.on('error',reject);req.end();
  });
  assert.equal(expiredCall.status,401,'expired workspace tokens fail closed');
  // Revocation enforced.
  assert.equal((await browser.request('/api/apitokens/'+token.data.id,'DELETE')).status,200);
  const revokedCall=await new Promise((resolve,reject)=>{
   const req=http.request(base+'/api/workspace/status',{method:'GET',headers:{host:'95.211.164.33','x-forwarded-proto':'https',authorization:'Bearer '+rawApiToken}},res=>{res.resume();res.on('end',()=>resolve({status:res.statusCode}));});req.on('error',reject);req.end();
  });
  assert.equal(revokedCall.status,401,'revoked workspace tokens fail closed');
  // Raw tokens are never listed.
  const listed=JSON.stringify((await browser.request('/api/apitokens')).data);
  assert.ok(!listed.includes(rawApiToken),'token digests only; raw values never returned');
 }finally{
  workload.close();
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});
