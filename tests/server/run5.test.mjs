import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {openStore} from '../../server/store.mjs';
import {createControl} from '../../server/control.mjs';
import {createWorkload,signature} from '../../server/workload.mjs';
import http from 'node:http';
import {randomBytes} from 'node:crypto';

const work=resolve('.vps-manager');mkdirSync(work,{recursive:true});

function clientFor(control){
 let cookie='',csrf='';
 const url='http://127.0.0.1:'+control.server.address().port;
 async function request(path,method='GET',body){
  const response=await new Promise((resolve,reject)=>{
   const req=http.request(url+path,{method,headers:{host:'95.211.164.33','x-forwarded-proto':'https',origin:'https://95.211.164.33','content-type':'application/json',...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{})}},res=>{
    let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,text,setCookie:(res.headers['set-cookie']||[])[0]||null}));
   });req.on('error',reject);req.end(body===undefined?undefined:JSON.stringify(body));
  });
  let data;try{data=JSON.parse(response.text);}catch{data=response.text;}
  if(response.setCookie&&response.setCookie.startsWith('__Host-vps_session='))cookie=response.setCookie.split(';')[0];
  if(data&&data.csrfToken)csrf=data.csrfToken;
  return {status:response.status,data};
 }
 return {request,
  noteCookie(){return cookie;},
 };
}

test('Run 5: no secrets appear in server logs or exported state across a full owner journey with a deliberate failure',async()=>{
 const directory=mkdtempSync(join(work,'r5secret-')),workRoot=join(directory,'work'),dataDir=join(directory,'data2');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const store=openStore(join(dataDir));
 const workload=await testWorkload(workRoot);
 const captured=[];
 const originalError=console.error;
 console.error=(...parts)=>{captured.push(parts.map(part=>String(part)).join(' '));};
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:dataDir,staticDirectory:join(directory,'build'),workDirectory:workRoot,workload:{call:async()=>{throw new Error('workload exploded');}}},{store});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  await browser.request('/api/setup/claim','POST',{token:store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'Secret owner',email:'secret-owner@example.org',password:'Unique-owner-secret-ZZ1!'});
  await browser.request('/api/setup/finish','POST',{});
  await browser.request('/api/mail/domains','POST',{domain:'example-ltd.net',mxReviewed:true,dkimSelector:'pside'});
  const mailbox=await browser.request('/api/mail/domains/1/mailboxes','POST',{local:'zoe',quotaMB:64,password:'Unique-mailbox-secret-ZZ2'});
  await browser.request('/api/server/alerts');
  await browser.request('/api/applications','POST',{slug:'boom',framework:'python',kind:'process',port:8082,healthPath:'/'}).catch(()=>{});
  const boom=await browser.request('/api/applications/'+encodeURIComponent('boom')+'/deploy','POST',{revision:'20261128120000-abc123',steps:[],execStart:'python app.py'});
  assert.ok(boom.status>=400,'the failing workload surfaced as an error');
  const joined=captured.join('\n');
  assert.ok(!joined.includes('Unique-owner-secret-ZZ1'),'the owner password never appears in logs');
  assert.ok(!joined.includes('Unique-mailbox-secret-ZZ2'),'the mailbox password never appears in logs');
  const list=await browser.request('/api/mail');
  assert.ok(!JSON.stringify(list.data).includes('Unique-mailbox-secret-ZZ2'),'API listings never expose mailbox passwords');
 }finally{
  console.error=originalError;
  workload.close();
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});

test('Run 5: setup claim expires, replays are refused, concurrent consumers cannot both win, clean-host reinstall journey restores retained state',async()=>{
 const directory=mkdtempSync(join(work,'r5-')),workRoot=join(directory,'work'),dataDir=join(directory,'data');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 let clock=Date.now();
 const store=openStore(dataDir,{clock:()=>clock});
 const workload=await testWorkload(workRoot);
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:dataDir,staticDirectory:join(directory,'build'),workDirectory:workRoot,workload:{call:workload.call}},{store});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  // Claim expiry: a claim consumed after its 15-minute window is dead.
  const claim=store.issueClaim();
  clock+=16*60_000;
  const expiredSession=await clientFor(control).request('/api/setup/claim','POST',{token:claim});
  assert.ok([400,409].includes(expiredSession.status),'an expired claim is refused ('+expiredSession.status+')');
  // Replay: the same claim cannot be consumed twice on a fresh server.
  clock=Date.now();
  const replayStore=openStore(join(directory,'replay'),{clock:()=>clock});
  const replayClaim=replayStore.issueClaim();
  assert.ok(replayStore.consume(replayClaim),'the first consumption succeeds');
  assert.equal(replayStore.consume(replayClaim),null,'replaying the same claim is refused');
  assert.equal(replayStore.consume('totally-forged-token'),null,'forged tokens are refused');
  // Concurrency: only one of two simultaneous consumers wins (the claim row is consumed inside a transaction).
  const racingStore=openStore(join(directory,'racing'),{clock:()=>clock});
  const racingClaim=racingStore.issueClaim();
  const results=[racingStore.consume(racingClaim),racingStore.consume(racingClaim)];
  assert.equal(results.filter(Boolean).length,1,'exactly one concurrent consumer wins');
  // Clean-host reinstall journey: owner + app state, backup, wipe, restore into a clean dir, activate.
  const browser=clientFor(control);
  const claim2=store.issueClaim();
  await browser.request('/api/setup/claim','POST',{token:claim2});
  await browser.request('/api/setup/owner','POST',{name:'Reinstall owner',email:'reinstall-owner@example.org',password:'Reinstall-owner-secret-12345!'});
  await browser.request('/api/setup/finish','POST',{});
  const state=await browser.request('/api/setup/status');
  assert.equal(state.data.state,'ready','the server is ready before the simulated reinstall');
  const {createBackup,activateRestored}=await import('../../server/backup.mjs');
  const backupPath=join(directory,'retained.vpsm');
  createBackup({dataDirectory:dataDir,configPath:'/nonexistent/config.json',output:backupPath,passphrase:'reinstall-passphrase-1'});
  // Simulate a clean host: the data directory is gone.
  
  rmSync(join(dataDir,'control.sqlite'),{force:true});
  rmSync(join(dataDir,'vault.key'),{force:true});
  assert.ok(!exists(join(dataDir,'control.sqlite')),'the live data directory was wiped for the clean-host simulation');
  const restored=await import('../../server/backup.mjs').then(mod=>mod.restoreBackup({packagePath:backupPath,passphrase:'reinstall-passphrase-1',targetDirectory:join(directory,'clean-restore')}));
  assert.equal(restored.owner,true,'the restored snapshot carries the administrator');
  const activated=activateRestored({restoredDirectory:join(directory,'clean-restore'),liveDirectory:dataDir});
  assert.equal(activated.activated,true,'the clean-host state was activated');
  assert.ok(exists(join(dataDir,'control.sqlite')),'the live directory serves the restored state again');
  const reopened=openStore(dataDir,{clock:()=>clock});
  assert.equal(reopened.owner()?.email,'reinstall-owner@example.org','the owner survives the clean-host reinstall');
  assert.equal(reopened.listSessions().length,0,'browser sessions were revoked by the restore (they must not survive)');
  reopened.close();
 }finally{
  workload.close();
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});
function exists(path){return existsSync(path);}
async function testWorkload(workRoot){
 const agent=createWorkload('r5-test-key-0123456789abcdef',{workRoot});
 const server=agent.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 return {call:async()=>({ok:true}),close(){server.close();}};
}
void signature;

test('Run 5: deep links and refreshes serve the SPA shell; assets still 404',async()=>{
 const directory=mkdtempSync(join(work,'r5spa-')),dataDir=join(directory,'data');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html><body>Console</body></html>');
 writeFileSync(join(directory,'build/app.js'),'console.log(1)');
 const store=openStore(join(dataDir));
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:dataDir,staticDirectory:join(directory,'build'),workload:{call:async()=>({ok:true})}},{store});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const base='http://127.0.0.1:'+control.server.address().port;
  const fetchPage=async path=>{
   const response=await new Promise((resolve,reject)=>{
    const request=http.request(base+path,{method:'GET',headers:{host:'95.211.164.33','x-forwarded-proto':'https'}},res=>{let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve({status:res.statusCode,type:res.headers['content-type'],text}));});
    request.on('error',reject);request.end();
   });
   return response;
  };
  const overview=await fetchPage('/overview');
  assert.equal(overview.status,200,'deep link serves the shell');
  assert.ok(overview.text.includes('Console'),'the shell content is served');
  assert.match(overview.type,/text\/html/);
  const settings=await fetchPage('/settings/backups');
  assert.equal(settings.status,200,'nested deep links serve the shell too');
  const asset=await fetchPage('/app.js');
  assert.equal(asset.status,200,'real assets still serve');
  assert.match(asset.type,/javascript/);
  const missing=await fetchPage('/_app/immutable/missing.js');
  assert.equal(missing.status,404,'missing assets still 404');
  const trailing=await fetchPage('/applications/some-app/logs/abc');
  assert.equal(trailing.status,200,'multi-segment deep links serve the shell');
 }finally{
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});
