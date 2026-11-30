import http from 'node:http';
import https from 'node:https';
import {spawn} from 'node:child_process';
import {catalogList,catalogEntry} from './catalog.mjs';
import {readFileSync,statSync,realpathSync,existsSync,lstatSync,unlinkSync,chmodSync,createReadStream,readdirSync,mkdirSync} from 'node:fs';
import {resolve,sep,extname,join,basename,dirname} from 'node:path';
import {isIP} from 'node:net';
import {domainToASCII} from 'node:url';
import {parseCron} from './cron.mjs';
import {createBackup,verifyBackup,pruneBackups} from './backup.mjs';
import {sendMail} from './smtp.mjs';
import {fairOrder} from './fairness.mjs';
import {parseMessage} from './mailmime.mjs';
import {isDirectExecution} from './entrypoint.mjs';
import {createHash,createHmac,randomBytes} from 'node:crypto';
import {openStore,hashPassword,verifyPassword,equal,digest,token} from './store.mjs';
import {agentStatus} from './agent.mjs';
import {installBundle,listBundles} from './apps.mjs';
import {aiState,aiSaveProviders,aiTest,aiComplete} from './ai.mjs';
import {createSecurity} from './security.mjs';
import {createRegistry,revisionId} from './registry.mjs';
import {inspectSources,planRecipe} from './recipes.mjs';
import {workloadCall} from './workload.mjs';
const cookieName='__Host-vps_session';
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.ico':'image/x-icon','.json':'application/json'};
export const ipOrigin=ip=>`https://${isIP(ip)===6?'['+ip+']':ip}`;
export function dashboardAddress(input,ip){if(!input||!['ip','domain'].includes(input.mode))throw new Error('Choose the server IP or a custom domain.');let domain=null;if(input.mode==='domain'){domain=domainToASCII(String(input.domain||'').trim().toLowerCase());if(domain.length>253||isIP(domain)||!domain.includes('.')||!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])$/.test(domain)||domain.split('.').some(label=>!label||label.length>63||label.startsWith('-')||label.endsWith('-')))throw new Error('Enter a hostname such as panel.example.com.');}return {mode:input.mode,serverIP:ip,activeURL:ipOrigin(ip),requestedDomain:domain,verification:domain?'pending_dns':'not_configured',problem:domain?'DNS and HTTPS must be verified before this address can be activated. IP access remains available.':null};}
function fault(status,code,message){return Object.assign(new Error(message),{status,code});}
function ownerValues(body){const name=String(body.name||'').trim(),email=String(body.email||'').trim().toLowerCase(),password=body.password;if(name.length<1||name.length>60||/[\x00-\x1f]/.test(name))throw fault(400,'invalid_owner','Enter your name.');if(email.length>254||!/^\S+@[^@\s]+\.[^@\s]+$/.test(email))throw fault(400,'invalid_owner','Enter a valid email address.');if(typeof password!=='string'||password.length<12||password.length>128||/[\x00-\x1f]/.test(password))throw fault(400,'invalid_password','Use a password between 12 and 128 characters without control characters.');return {name,email,password};}
export function createControl(config,{store=openStore(config.dataDirectory),transportTLS=true,agent=()=>agentStatus(config.agentSocket,readFileSync(config.agentKey)),aiFetch=globalThis.fetch}={}){
 if(!isIP(config.serverIP))throw new Error('A valid server IP is required.');
 const security=createSecurity(store);
 let origin=ipOrigin(config.serverIP); // the active origin: the IP until a custom domain is activated
 const ipHost=new URL(origin).host;
 function refreshOrigin(){const current=address();origin=current.mode==='domain'&&current.verification==='active'&&current.requestedDomain?'https://'+current.requestedDomain:ipOrigin(config.serverIP);}
 const root=realpathSync(config.staticDirectory),index=readFileSync(resolve(root,'index.html'));
 const hashes=[...index.toString().matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter(m=>!m[1].includes('src=')).map(m=>"'sha256-"+createHash('sha256').update(m[2]).digest('base64')+"'");
 const csp=`default-src 'self'; script-src 'self' ${hashes.join(' ')}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
 let hashing=false;const dummyPromise=hashPassword('unavailable-owner-account-password');
 const registry=createRegistry(store);
 const workload=config.workload||{call:(operation,payload,options)=>workloadCall(config.workloadSocket,readFileSync(config.workloadKey),operation,payload,options)};
 async function runJob(job,attempt=0){
  const startedAt=Date.now();
  const runInfo=store.run('INSERT INTO job_runs(job_id,started_at,status) VALUES(?,?,?)',job.id,startedAt,'running');
  try{
   const result=await workload.call('job.run',{slug:job.app_slug||null,command:job.command,timeout:job.timeout_seconds,env:job.app_slug?registry.getEnv(job.app_slug):[]});
   const status=result.status==='ok'?'ok':result.status;
   store.run("UPDATE job_runs SET finished_at=?,status=CASE WHEN status='cancelled' THEN 'cancelled' ELSE ? END,exit_code=CASE WHEN status='cancelled' THEN exit_code ELSE ? END,log=CASE WHEN status='cancelled' THEN log ELSE ? END WHERE id=?",Date.now(),status,result.exitCode,((result.stdout||'')+(result.stderr||'')).slice(0,10_000),runInfo.lastInsertRowid);
   if(status!=='ok'&&attempt<Math.min(job.max_retries||0,5)){
    store.run('UPDATE job_runs SET status=?,log=? WHERE id=?','retry-scheduled',(((result.stdout||'')+(result.stderr||'')).slice(0,9_000))+'\n[retry '+Number(attempt+1)+' scheduled]',runInfo.lastInsertRowid);
    const retryTimer=setTimeout(()=>{try{if(store.db.prepare('SELECT enabled FROM jobs WHERE id=?').get(job.id)?.enabled)runJob(job,attempt+1).catch(()=>{});}catch{}},15_000);
    if(retryTimer.unref)retryTimer.unref();
    jobTimers.push(retryTimer);
   }
  }catch(error){
   store.run('UPDATE job_runs SET finished_at=?,status=?,log=? WHERE id=?',Date.now(),'failed',String(error.message||error).slice(0,10_000),runInfo.lastInsertRowid);
  }finally{
   const cancelled=store.db.prepare('SELECT status FROM job_runs WHERE id=?').get(runInfo.lastInsertRowid);
   if(cancelled&&cancelled.status==='cancelled')store.run('UPDATE jobs SET running=0 WHERE id=?',job.id);
   else store.run('UPDATE jobs SET running=0 WHERE id=?',job.id);
  }
 }
 let schedulerTimer=null,backupTimer=null,vacationTimer=null,alertTimer=null;
 const jobTimers=[];
 function tickScheduler(){
  try{
   const jobs=store.db.prepare('SELECT * FROM jobs WHERE enabled=1 AND running=0').all();
   for(const job of jobs){
    let due=false;try{due=parseCron(job.schedule).matches(new Date(),job.timezone);}catch{continue;}
    if(due){
     store.run('UPDATE jobs SET running=1 WHERE id=?',job.id);
     runJob(job).catch(()=>{});
    }
   }
  }catch{}
 }
 // Build queue: serialized on the host (a 1 vCPU target), durable rows survive restarts.
 const pending=[];let draining=false;
 function collectApplicationFolderFiles(workRoot,folderRelative){
 const folderPath=resolve(workRoot,String(folderRelative||''));
 if(folderPath!==workRoot&&!folderPath.startsWith(workRoot+sep))throw fault(400,'invalid_path','Choose a folder inside the application files root.');
 if(!existsSync(folderPath)||!statSync(folderPath).isDirectory())throw fault(400,'invalid_path','That folder does not exist on the server.');
 const files=[];let totalSize=0;
 const walk=(dir,relative)=>{
  for(const entry of readdirSync(dir,{withFileTypes:true})){
   if(files.length>=2000)throw fault(400,'too_many_files','The folder contains more than 2,000 files.');
   if(['node_modules','.git','.cache','.next','dist','.npm','builds','releases','logs','env','.vps-manager'].includes(entry.name))continue;
   const full=join(dir,entry.name),child=relative?relative+'/'+entry.name:entry.name;
   if(entry.isDirectory()){walk(full,child);continue;}
   if(!entry.isFile())continue;
   const content=readFileSync(full);
   totalSize+=content.length;
   if(totalSize>48*1024*1024)throw fault(400,'too_large','The folder exceeds the 48 MB source limit.');
   files.push({path:child,content:content.toString('base64')});
  }
 };
 walk(folderPath,'');
 if(!files.length)throw fault(400,'empty_folder','Choose a folder that contains project files.');
 return files;
}
function enqueueBuildJob(job){pending.push(job);drainQueue();}
 async function drainQueue(){
  if(draining)return;draining=true;
  try{
   pending.splice(0,pending.length,...fairOrder(pending));
   while(pending.length){
    const job=pending.shift();
    let result=null;
    try{result=await workload.call(job.payload.repo?'build.github':'build.start',job.payload,{timeout:15*60_000});}
    catch(error){result={ok:false,error:error.message};}
    const app=registry.finishBuild(job.jobId,result.ok!==false&&result.ok===true?true:false,result.ok===true?null:result.error||'The build did not complete.');
    if(!app||app.status!=='live')try{await syncApplicationNginx();}catch{}
    if(app&&app.kind==='static'&&result.ok)try{await syncApplicationNginx();}catch{}
   }
  }finally{draining=false;}
 }
 const workRoot=resolve(config.workDirectory||'/var/lib/vps-manager-work');
 async function syncDnsAll(){
  const zones=registry.dnsZones().map(entry=>{const full=registry.dnsZone(entry.id);return {zone:full.zone,records:full.records};});
  await workload.call('dns.sync',{serverIP:config.serverIP,zones}).catch(error=>{throw fault(502,'dns_sync_failed',error.message);});
 }
 async function disableApplicationDomains(slug){
  const rows=store.db.prepare('SELECT d.hostname FROM app_domains d JOIN applications a ON a.id=d.app_id WHERE a.slug=?').all(slug);
  for(const row of rows){await workload.call('domain',{action:'disable',hostname:row.hostname}).catch(()=>{});}
  store.db.prepare('DELETE FROM app_domains WHERE app_id=(SELECT id FROM applications WHERE slug=?)').run(slug);
 }
 async function syncApplicationNginx(){
  const servers=registry.listApplications().map(app=>({slug:app.slug,port:app.port,serverIP:config.serverIP,kind:app.kind,root:join(workRoot,app.slug,'current')}));
  await workload.call('nginx.sync',{servers,serverIP:config.serverIP});
 }
 for(const stale of store.db.prepare("SELECT job_id FROM builds WHERE state='queued'").all())registry.finishBuild(stale.job_id,false,'The service restarted before this build ran. Deploy again to retry.');
 function redact(slug,text){let output=String(text);try{for(const item of registry.getEnv(slug))if(item.value&&item.value.length>=4)output=output.split(item.value).join('••••••');}catch{}return output;}
 function originOf(app){
 const attached=registry.domains(app.slug).find(domain=>domain.kind==='app'&&domain.hostname);
 return attached?'https://'+attached.hostname:ipOrigin(config.serverIP)+':'+app.port;
}
 function notifications(){try{return JSON.parse(store.one('SELECT notifications FROM settings WHERE id=1').notifications)||{};}catch{return {enabled:false,email:''};}}
 function address(){const value=JSON.parse(store.one('SELECT address FROM settings WHERE id=1').address);return value.mode?value:dashboardAddress({mode:'ip'},config.serverIP);}
 function rawCookie(req){const match=(req.headers.cookie||'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(cookieName+'='));if(match.length!==1)return '';return match[0].slice(cookieName.length+1);}
 function setCookie(res,result){res.setHeader('Set-Cookie',`${cookieName}=${result.raw}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(result.ttl/1000)}`);}
 function send(res,status,value){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));}
 function requireSession(req,kind='owner',csrf=false){const raw=rawCookie(req),current=store.session(raw);if(!current||current.kind!==kind)throw fault(401,'authentication_required','Sign in to continue.');if(csrf&&!equal(req.headers['x-csrf-token'],current.csrfToken))throw fault(403,'invalid_csrf','Refresh this page and try again.');return {raw,...current};}
 async function body(req,limit=8192){if(!(req.headers['content-type']||'').toLowerCase().startsWith('application/json'))throw fault(415,'json_required','Send a JSON request.');let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>limit)throw fault(413,'request_too_large','The request is too large.');chunks.push(chunk);}try{const parsed=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error();return parsed;}catch{throw fault(400,'invalid_json','The request is not valid JSON.');}}
 async function passwordWork(fn){if(hashing)throw fault(429,'authentication_busy','Another sign-in is being checked. Try again shortly.');hashing=true;try{return await fn();}finally{hashing=false;}}
 function webtoolFetch(url,{method='GET',jar={},form=null,timeout=6000}={}){
  return new Promise((resolve,reject)=>{
   const target=new URL(url),secure=target.protocol==='https:';
   const payload=form?new URLSearchParams(form).toString():null;
   const request=(secure?https:http).request({hostname:target.hostname,port:Number(target.port)||(secure?443:80),path:target.pathname+target.search,method,headers:{...(payload?{'content-type':'application/x-www-form-urlencoded','content-length':Buffer.byteLength(payload)}:{}),...(Object.keys(jar).length?{cookie:Object.entries(jar).map(([name,value])=>name+'='+value).join('; ')}:{})},...(secure?{rejectUnauthorized:false}:{})},response=>{
    for(const raw of response.headers['set-cookie']||[]){const pair=raw.split(';')[0],split=pair.indexOf('=');if(split>0)jar[pair.slice(0,split)]=pair.slice(split+1);}
    let text='';response.setEncoding('utf8');response.on('data',chunk=>{text+=chunk;if(text.length>2_000_000)request.destroy();});response.on('end',()=>resolve({status:response.statusCode,location:response.headers.location||null,text}));response.on('error',reject);
   });
   request.setTimeout(timeout,()=>request.destroy(new Error('Upstream timeout.')));
   request.on('error',reject);
   if(payload)request.write(payload);
   request.end();
  });
 }
 async function webtoolCreds(){
  const stored=store.getSecret('webtools.mysqladmin');
  if(stored){try{return JSON.parse(stored);}catch{/* fall through to regeneration */}}
  const password=randomBytes(24).toString('base64url');
  await workload.call('databases',{engine:'mysql',action:'admin',password}).catch(error=>{throw fault(502,'webtool_admin_failed',error.message);});
  const credentials={user:'vpsmanager_pma',password};
  store.setSecret('webtools.mysqladmin',JSON.stringify(credentials));
  store.audit('webtool.mysqladmin_created');
  return credentials;
 }
 async function launchPhpMyAdmin(){
  const pmaPort=Number(config.phpmyadminPort)||8406;
  const credentials=await webtoolCreds();
  const jar={};
  let page=await webtoolFetch('https://127.0.0.1:'+pmaPort+'/index.php',{jar});
  if(page.status>=300&&page.status<400&&page.location)page=await webtoolFetch(new URL(page.location,'https://127.0.0.1:'+pmaPort+'/').toString(),{jar});
  const token=(page.text.match(/name="token" value="([^"]+)"/)||[])[1];
  if(!token)return null;
  await webtoolFetch('https://127.0.0.1:'+pmaPort+'/index.php?route=/login',{method:'POST',jar,form:{pma_username:credentials.user,pma_password:credentials.password,token,server:'1'}});
  const main=await webtoolFetch('https://127.0.0.1:'+pmaPort+'/index.php?route=/',{jar});
  if(main.status===200&&!main.text.includes('name="pma_password"'))return jar;
  return null;
 }
 function pushOffhost(file){
  const raw=store.getSecret('backup.offhost');
  if(!raw)return Promise.reject(new Error('No off-host destination configured.'));
  const destination=JSON.parse(raw);
  return workload.call('backup.push',{file,destination,keyB64:store.getSecret('backup.offhost.key')||''});
 }
 function readReleaseVersion(){
  try{return readFileSync(config.versionFile||'/opt/vps-manager/current/version.txt','utf8').trim();}catch{return 'unknown';}
 }
 function notifyOwner(subject,body){
  const settings=notifications();
  if(!settings.enabled||!settings.email)return false;
  workload.call('mail',{action:'notify.send',to:settings.email,subject:String(subject).slice(0,200),body:String(body).slice(0,8000)}).catch(()=>{});
  return true;
 }
 function ownerExists(){try{return Boolean(store.one('SELECT id FROM owners LIMIT 1'));}catch{return false;}}
 function announceUpdate(){
  const version=readReleaseVersion();
  if(version==='unknown')return;
  let previous=null;try{previous=store.getSecret('announce.version');}catch{}
  if(previous===version)return;
  try{store.setSecret('announce.version',version);}catch{}
  if(!ownerExists()||previous===null)return; // first install records the version silently
  const body=['Your server manager was updated.','','Previous version: '+(previous||'first run'),'Current version: '+version,'','The dashboard kept running throughout; applications and data are unaffected.','Release notes: https://github.com/Lulu-ke/vps_manager/releases','','Sent automatically once per update.'].join('\n');
  notifyOwner('['+(config.name||'Portside')+'] Updated to '+version,body);
  store.audit('platform.update.announced');
 }
 function crashReport(kind,error){
  try{
   const now=Date.now();
   let last=0;try{last=Number(store.getSecret('crash.mail.stamp')||0);}catch{}
   if(now-last<60*60*1000)return;
   try{store.setSecret('crash.mail.stamp',String(now));}catch{}
   const stack=String(error&&error.stack||error||'').slice(0,2000);
   notifyOwner('['+(config.name||'Portside')+'] Crash report: '+kind,['An internal error occurred on your server.','','Kind: '+kind,'Time: '+new Date().toISOString(),'',''+stack,'','The dashboard is still running. If crashes repeat, check the journal: journalctl -u vps-manager'].join('\n'));
   store.audit('platform.crash.reported');
  }catch{}
 }
 async function dailyDigest(){
  try{
   if(!ownerExists())return;
   let since=0;try{since=Number(store.getSecret('digest.builds.since')||0);}catch{}
   const failed=store.db.prepare('SELECT b.id,b.job_id,b.error,a.slug FROM builds b JOIN applications a ON a.id=b.app_id WHERE b.id>? AND b.state=? ORDER BY b.id').all(since,'failed');
   let maxId=since;
   const services=[];
   try{const status=await agent();for(const service of status.services||[])if(!['active','inactive'].includes(service.state))services.push((service.name||'service')+' = '+service.state);}catch{}
   const lines=[];
   if(failed.length)lines.push('Failed builds ('+failed.length+'):');
   for(const build of failed.slice(-5)){maxId=Math.max(maxId,build.id);lines.push(' - '+(build.slug||'app')+' '+build.job_id+': '+(build.error||'build failed'));}
   if(services.length)lines.push('Services not running ('+services.length+'):');
   for(const item of services.slice(-5))lines.push(' - '+item);
   try{store.setSecret('digest.builds.since',String(maxId||since));}catch{}
   const servicesHash=createHash('sha256').update(services.sort().join('|')).digest('hex');
   let previousServices=null;try{previousServices=store.getSecret('digest.services.hash');}catch{}
   if(failed.length===0&&previousServices===servicesHash)return; // nothing new since the last report
   try{store.setSecret('digest.services.hash',servicesHash);}catch{}
   if(!lines.length)return;
   notifyOwner('['+(config.name||'Portside')+'] Daily report: '+failed.length+' failed builds, '+services.length+' services down',lines.join('\n')+'\n\nSent automatically every 24 hours.');
  }catch{}
 }
 const digestTimer=setInterval(()=>{dailyDigest();},24*60*60*1000);if(digestTimer.unref)digestTimer.unref();
 setTimeout(()=>{announceUpdate();dailyDigest();},90_000).unref?.();
 const alertMailStamp=new Map();
 function queueAlertEmail(rule,severity,message){
  try{
   const settings=notifications();
   if(!settings.enabled||!settings.email)return;
   const now=Date.now(),last=alertMailStamp.get(rule)||0;
   if(now-last<60*60*1000)return;
   alertMailStamp.set(rule,now);
   const body=['A ' + severity + ' alert fired on your server.','',''+message,'','Sent automatically by your server manager. Configure in Settings > Server.'].join('\n');
   workload.call('mail',{action:'notify.send',to:settings.email,subject:'['+(config.name||'Portside')+'] '+severity+': '+rule,body}).catch(()=>{});
  }catch{}
 }
 async function evaluateAlerts(){
  let agentState=null;
  try{agentState=await agent();}catch{}
  if(agentState){
   const disk=agentState.diskTotal>0&&Number.isFinite(agentState.diskTotal)?100*(1-agentState.diskAvailable/agentState.diskTotal):null;    if(disk!==null&&disk>=90){store.setAlert('disk','warning','Disk usage is '+Math.round(disk)+'% — free space before the next backup or deploy.');queueAlertEmail('disk','warning',store.one('SELECT message FROM alerts WHERE rule=? ORDER BY id DESC LIMIT 1')?.message||'');}
   else store.resolveAlert('disk');
   const failed=(agentState.services||[]).filter(service=>service.state&&!['active','inactive'].includes(service.state));
   if(failed.length)queueAlertEmail('services','critical',failed.map(service=>service.name+' is '+service.state).join(', ')+' — check Monitoring.');
   if(failed.length)store.setAlert('services','warning','Services not active: '+failed.map(service=>service.name).join(', '));
   else store.resolveAlert('services');
  }
  const last=Number(store.getSecret('backup.last')||0);
  if(store.one('SELECT ready FROM settings WHERE id=1')?.ready){
   if(!last||Date.now()-last>3*24*3600_000){store.setAlert('backup','warning','No successful backup in more than three days. Create one and test a restore.');queueAlertEmail('backup','warning','No successful backup in more than three days. Create one and test a restore.');}
   else store.resolveAlert('backup');
  }
  store.recordSample({cpu:Number.isFinite(agentState?.cpuUsagePercent)?agentState.cpuUsagePercent:null,memory:Number.isFinite(agentState?.memoryUsagePercent)?agentState.memoryUsagePercent:null,disk:agentState?.diskTotal>0?100*(1-agentState.diskAvailable/agentState.diskTotal):null,load:Array.isArray(agentState?.load)?agentState.load[0]:null});
  if(config.notifier){
   const open=store.listAlerts().filter(alert=>!alert.resolvedAt&&alert.severity!=='info');
   if(open.length)try{await config.notifier({alerts:open.map(alert=>({rule:alert.rule,severity:alert.severity,message:alert.message}))});}catch{}
  }
 }
 function tickBackupSchedule(){
  const raw=store.getSecret('backup.schedule');
  if(!raw)return;
  let parsed;try{parsed=JSON.parse(raw);}catch{return;}
  if(!parsed.enabled)return;
  const now=new Date();
  const lastRun=Number(store.getSecret('backup.schedule.last')||0);
  if(now.getHours()!==Number(parsed.hour)||now.getDate()===new Date(lastRun).getDate())return;
  store.setSecret('backup.schedule.last',String(Date.now()));
  const passphrase=store.getSecret('backup.passphrase');
  if(!passphrase)return;
  Promise.resolve().then(async()=>{
   const values={passphrase,includeWorkloads:parsed.includeWorkloads!==false};
   await createBackupViaApi(values);
   const backupDir=config.backupDirectory||'/var/backups/vps-manager';
   pruneBackups({directory:backupDir,keep:Number(parsed.keep)||3});
  }).catch(error=>{store.setAlert('backup','warning','Scheduled backup failed: '+String(error.message).slice(0,140));});
 }
 async function createBackupViaApi(values){
  // Internal path for the scheduler: mirrors POST /api/backup without a request.
  const backupDir=config.backupDirectory||'/var/backups/vps-manager';
  const extraFiles={};
  if(values.includeWorkloads!==false){
   const storage=await workload.call('backup.volume',{kind:'storage'}).catch(()=>null);
   if(storage&&!storage.empty)extraFiles['workloads/storage.tgz']=Buffer.from(storage.content,'base64');
   for(const database of store.db.prepare('SELECT * FROM databases').all()){
    const dump=await workload.call('backup.dump',{engine:database.engine,name:database.name,password:store.getSecret('database.'+database.id)}).catch(()=>null);
    if(dump)extraFiles['workloads/db-'+database.engine+'-'+database.name+'.sql']=Buffer.from(dump.content,'base64');
   }
   for(const app of registry.listApplications()){
    const volume=await workload.call('backup.volume',{kind:'app',slug:app.slug}).catch(()=>null);
    if(volume&&!volume.empty)extraFiles['workloads/app-'+app.slug+'.tgz']=Buffer.from(volume.content,'base64');
   }
   for(const domain of store.db.prepare('SELECT domain FROM mail_domains').all()){
    const volume=await workload.call('backup.volume',{kind:'mail',domain:domain.domain}).catch(()=>null);
    if(volume&&!volume.empty)extraFiles['workloads/mail-'+domain.domain+'.tgz']=Buffer.from(volume.content,'base64');
   }
  }
  mkdirSync(backupDir,{recursive:true,mode:0o700});
  const name='vpsm-'+new Date().toISOString().replace(/[:.]/g,'-')+'.vpsm';
  const result=createBackup({dataDirectory:config.dataDirectory,configPath:config.configPath||'/etc/vps-manager/config.json',output:join(backupDir,name),passphrase:values.passphrase,extraFiles});
  store.setSecret('backup.last',String(Date.now()));
  store.audit('backup.created');
  if(store.getSecret('backup.offhost'))await pushOffhost(join(backupDir,name)).catch(()=>{});
  return result;
 }
 if(config.jobsScheduler!==false)schedulerTimer=setInterval(tickScheduler,20_000);if(config.jobsScheduler!==false)schedulerTimer.unref?.();
 if(config.jobsScheduler!==false){alertTimer=setInterval(()=>{evaluateAlerts().catch(()=>{});},30_000);alertTimer.unref?.();vacationTimer=setInterval(()=>{workload.call('mail',{action:'vacation.sweep'}).catch(()=>{});},60_000);vacationTimer.unref?.();}
 if(config.backupScheduler!==false)backupTimer=setInterval(tickBackupSchedule,10*60_000);if(config.backupScheduler!==false)backupTimer.unref?.();
 const server=http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',csp);res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  try{
   refreshOrigin();
   const host=String(req.headers.host||'').toLowerCase();
   if(host!==ipHost&&host!==new URL(origin).host)throw fault(421,'invalid_host','This dashboard address is not active.');
   if(transportTLS&&req.headers['x-forwarded-proto']!=='https')throw fault(400,'https_required','Use HTTPS to open this server.');
   const url=new URL(req.url,origin),path=url.pathname;
   if(req.method==='GET'&&path.startsWith('/f/')){
    const token=path.slice(3).replace(/[^A-Za-z0-9_-]/g,'');
    if(!token)throw fault(404,'unknown_link','That link does not exist.');
    const tokenDigest=digest(token);
    const row=store.db.prepare('SELECT t.id AS tokenId,t.expires_at AS expiresAt,t.revoked_at AS revokedAt,t.scope AS scope,o.id AS objectId,o.path AS objectPath,o.name AS name,o.content_type AS contentType,o.size AS size FROM storage_tokens t JOIN storage_objects o ON o.id=t.object_id WHERE t.digest=?').get(tokenDigest);
    if(!row||row.revokedAt||(row.expiresAt&&row.expiresAt<Date.now()))throw fault(404,'unknown_link','That link does not exist or is no longer active.');
    const storageRoot=resolve(config.storageRoot||'/srv/vps-manager-storage');
    const file=resolve(storageRoot,row.objectPath);
    if(!file.startsWith(storageRoot+sep)&&file!==storageRoot||!existsSync(file)||!statSync(file).isFile())throw fault(404,'gone','The linked object is gone.');
    store.run('UPDATE storage_tokens SET last_used=? WHERE id=?',Date.now(),row.tokenId);
    const stats=statSync(file);
    const range=req.headers.range;
    const baseHeaders={'Content-Type':row.contentType,'Accept-Ranges':'bytes','Cache-Control':'private, max-age=60','X-Content-Type-Options':'nosniff'};
    if(range){
     const match=/^bytes=(\d*)-(\d*)$/.exec(String(range));
     let start=match&&match[1]?Number(match[1]):0,end=match&&match[2]?Number(match[2]):stats.size-1;
     if(Number.isNaN(start)||Number.isNaN(end)||start>end||start>=stats.size){res.writeHead(416,{'Content-Range':'bytes */'+stats.size});return res.end();}
     end=Math.min(end,stats.size-1);
     res.writeHead(206,{...baseHeaders,'Content-Range':'bytes '+start+'-'+end+'/'+stats.size,'Content-Length':end-start+1});
     const ranged=createReadStream(file,{start,end});ranged.on('error',()=>{if(!res.headersSent)send(res,404,{code:'gone',message:'The file is gone.'});else res.destroy();});return ranged.pipe(res);
    }
    res.writeHead(200,{...baseHeaders,'Content-Length':stats.size,'Content-Disposition':(req.query||'').includes('download')?'attachment; filename="'+row.name+'"':'inline'});
    const stream=createReadStream(file);stream.on('error',()=>{if(!res.headersSent)send(res,404,{code:'gone',message:'The file is gone.'});else res.destroy();});return stream.pipe(res);
   }
   if(path.startsWith('/api/')){
    if(req.method==='POST'&&path.startsWith('/api/webhooks/github/')){
     const slug=decodeURIComponent(path.split('/')[4]);
     const app=registry.application(slug);if(!app)throw fault(404,'unknown_webhook','Unknown webhook.');
     const link=registry.githubLink(slug);if(!link)throw fault(404,'unknown_webhook','No repository is connected to this application.');
     const raw=[];let rawSize=0;
     for await(const chunk of req){rawSize+=chunk.length;if(rawSize>1024*1024)throw fault(413,'request_too_large','The webhook payload is too large.');raw.push(chunk);}
     const rawBody=Buffer.concat(raw);
     const signatureHeader=String(req.headers['x-hub-signature-256']||'');
     const secret=registry.webhookSecret(slug);
     const expected='sha256='+createHmac('sha256',secret||'').update(rawBody).digest('hex');
     if(!signatureHeader||signatureHeader.length!==expected.length||!equal(signatureHeader,expected))throw fault(401,'invalid_signature','The webhook signature is invalid.');
     const event=String(req.headers['x-github-event']||'');
     if(event!=='push')return send(res,200,{ok:true,ignored:event});
     const delivery=String(req.headers['x-github-delivery']||'');
     if(!delivery||!registry.recordDelivery(slug,delivery))return send(res,200,{ok:true,duplicate:true});
     let payload;try{payload=JSON.parse(rawBody.toString('utf8'));}catch{throw fault(400,'invalid_json','The webhook payload is not valid JSON.');}
     const ref=String(payload.ref||'');
     if(!ref.startsWith('refs/heads/')||ref.slice('refs/heads/'.length)!==link.branch)return send(res,200,{ok:true,ignored:ref||'no branch ref'});
     const token=registry.githubToken(slug);
     const revision=new Date().toISOString().replace(/\D/g,'').slice(0,14)+'-'+createHash('sha256').update(delivery).digest('hex').slice(0,6);
     const githubBase=String(config.githubFetchBase||'https://codeload.github.com');
     const info=store.transaction(()=>{const rev=store.run('INSERT INTO revisions(app_id,revision,source,status,created_at) VALUES(?,?,?,?,?)',app.id,revision,'github','building',Date.now());store.run('INSERT INTO builds(app_id,revision_id,job_id,state,created_at) VALUES(?,?,?,?,?)',app.id,rev.lastInsertRowid,'b'+revision,'queued',Date.now());store.run('UPDATE applications SET status=? WHERE id=?','building',app.id);});
     enqueueBuildJob({jobId:'b'+revision,payload:{jobId:'b'+revision,slug,revision,recipe:'auto',kind:'auto',port:app.port,healthPath:'/',repo:link.repo,branch:link.branch,token,url:githubBase+'/'+link.repo+'/tar.gz/refs/heads/'+link.branch,env:registry.getEnv(slug)}});
     store.audit('app.webhook_deploy');
     return send(res,202,{ok:true,queued:true,revision});
    }
    if(!['GET','POST','PUT','DELETE'].includes(req.method))throw fault(405,'method_not_allowed','Method not allowed.');
    const requestOrigin=String(req.headers.origin||'');
    if(req.method!=='GET'&&requestOrigin!==origin&&requestOrigin!==ipOrigin(config.serverIP)&&!(req.headers.authorization||'').startsWith('Bearer '))throw fault(403,'invalid_origin','This request must come from your dashboard.');
    if(req.method==='GET'&&path==='/api/setup/status'){const settings=store.one('SELECT ready FROM settings WHERE id=1'),claim=store.one('SELECT consumed_at FROM claims WHERE id=1');return send(res,200,{state:settings.ready?'ready':store.owner()?'owner_created':claim?.consumed_at?'claimed':'unclaimed',serverIP:config.serverIP,https:transportTLS?'valid':'pending',mfaRequired:false});}
    if(req.method==='GET'&&path==='/api/auth/session'){const current=store.session(rawCookie(req)),owner=current?.kind==='owner'?store.owner():null;return send(res,200,{authenticated:!!owner,setup:current?.kind==='setup',mfaPending:current?.kind==='preauth',recovery:security.recoveryState(rawCookie(req)),csrfToken:current?.csrfToken||null,owner:owner?{name:owner.name,email:owner.email}:null,ready:!!store.one('SELECT ready FROM settings WHERE id=1').ready,serverIP:config.serverIP,name:config.name||'Portside',address:owner?address():null});}
    if(req.method==='POST'&&path==='/api/setup/claim'){if(!store.throttle('claim:'+digest(req.headers['x-real-ip']||req.socket.remoteAddress||'local'),10))throw fault(429,'rate_limited','Wait a few minutes before trying another claim.');const values=await body(req);if(typeof values.token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(values.token))throw fault(400,'invalid_claim','This claim link is invalid.');const result=store.consume(values.token);values.token='';if(!result)throw fault(409,'claim_unavailable','This claim expired, was already used, or the server already has an owner.');setCookie(res,result);return send(res,200,{next:'owner',expiresAt:result.expiresAt,csrfToken:result.csrfToken});}
    if(req.method==='POST'&&path==='/api/setup/owner'){const current=requireSession(req,'setup',true);const values=ownerValues(await body(req));const passwordHash=await passwordWork(()=>hashPassword(values.password));values.password='';const result=store.createOwner(current.raw,values,passwordHash);if(!result)throw fault(409,'owner_exists','Setup is no longer available. Sign in with the existing owner.');setCookie(res,result);return send(res,201,{next:'address',csrfToken:result.csrfToken});}
    if(req.method==='POST'&&path==='/api/auth/login'){if(!store.throttle('login:'+digest(req.headers['x-real-ip']||req.socket.remoteAddress||'local'),8))throw fault(429,'rate_limited','Wait a few minutes before trying to sign in again.');const values=await body(req);if(typeof values.password!=='string'||values.password.length>128)throw fault(400,'invalid_login','Enter your email and password.');const row=store.one('SELECT * FROM owners WHERE id=1');const valid=await passwordWork(()=>verifyPassword(values.password,row?.password_hash||'').then(async result=>{if(!row)await verifyPassword(values.password,await dummyPromise);return result;}));values.password='';if(!row||!equal(String(values.email||'').trim().toLowerCase(),row.email)||!valid)throw fault(401,'invalid_login','The email or password is incorrect.');const result=security.status().mfaEnabled?security.beginLogin():store.signIn();setCookie(res,result);return send(res,200,{csrfToken:result.csrfToken,next:result.kind==='preauth'?'mfa':store.one('SELECT ready FROM settings WHERE id=1').ready?'overview':'address'});}
    if(req.method==='POST'&&path==='/api/auth/logout'){const current=requireSession(req,'owner',true);store.run('DELETE FROM sessions WHERE digest=?',digest(current.raw));store.audit('session.revoked');res.setHeader('Set-Cookie',`${cookieName}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`);return send(res,200,{ok:true});}
    if((req.method==='POST'&&path==='/api/setup/address')||(req.method==='PUT'&&path==='/api/settings/dashboard-address')){requireSession(req,'owner',true);const values=await body(req);let requested;try{requested=dashboardAddress(values,config.serverIP);}catch(error){throw fault(400,'invalid_address',error.message);}store.run('UPDATE settings SET address=? WHERE id=1',JSON.stringify(requested));store.audit('dashboard.address_requested');return send(res,200,requested);}
    if(req.method==='GET'&&path==='/api/settings/dashboard-address'){requireSession(req);return send(res,200,address());}
    if(req.method==='GET'&&path==='/api/catalog'){requireSession(req);return send(res,200,{catalog:catalogList()});}
    if(req.method==='POST'&&path==='/api/catalog/deploy'){
     requireSession(req,'owner',true);
     const values=await body(req);
     const entry=catalogEntry(values.id);
     if(!entry)throw fault(404,'unknown_catalog_entry','That catalog entry does not exist.');
     const slug=String(values.slug||entry.id).toLowerCase();
     if(store.db.prepare('SELECT id FROM applications WHERE slug=?').get(slug))throw fault(409,'slug_taken','An application with that name already exists.');
     const app=registry.createApplication({slug,framework:entry.framework});
     const port=app.port;
     const envItems=entry.env.map(item=>({key:item.key,value:item.valueFrom==='port'?String(port):item.value}));
     let databaseInfo=null;
     if(entry.database){
      const engine=entry.database.engine;
      const name='c_'+slug.replace(/-/g,'_');
      const user='u'+name.slice(0,57)+'_'+randomBytes(2).toString('hex');
      const password=randomBytes(18).toString('base64url');
      const existingDb=store.db.prepare('SELECT id,user FROM databases WHERE name=? AND engine=?').get(name,engine);
      if(existingDb){
       await workload.call('databases',{engine,name,user:existingDb.user,password,action:'password'}).catch(()=>{});
       store.setSecret('database.'+existingDb.id,password);
       store.audit('database.password_rotated');
       databaseInfo={id:existingDb.id,engine,name,user:existingDb.user,password};
      }else{
       const result=await workload.call('databases',{engine,name,user,password,action:'create'}).catch(error=>{throw fault(400,'database_failed',error.message);});
       const info=store.run('INSERT INTO databases(engine,name,user,created_at) VALUES(?,?,?,?)',engine,name,user,Date.now());
       store.setSecret('database.'+info.lastInsertRowid,password);
       store.audit('database.create');
       databaseInfo={id:info.lastInsertRowid,engine,name,user,password};
      }
      if(entry.envFromDatabase==='DATABASE_URL'){
       const url=engine==='postgresql'?'postgres://'+encodeURIComponent(user)+':'+encodeURIComponent(password)+'@127.0.0.1:5432/'+name:'mysql://'+encodeURIComponent(user)+':'+encodeURIComponent(password)+'@127.0.0.1:3306/'+name;
       envItems.push({key:'DATABASE_URL',value:url});
      }else if(entry.envFromDatabase==='wordpress'){
       envItems.push({key:'WORDPRESS_DB_NAME',value:name});
       envItems.push({key:'WORDPRESS_DB_USER',value:user});
       envItems.push({key:'WORDPRESS_DB_PASSWORD',value:password});
      }
     }
     for(const item of envItems.slice(0,64))registry.setEnv(slug,String(item.key||''),String(item.value??''));
     try{if(registry.getEnv(slug).length)await workload.call('env.write',{slug,env:registry.getEnv(slug)}).catch(()=>{});}catch{}
     const webhookSecret=token();
     registry.setGithubLink(slug,{repo:entry.repo,branch:entry.branch,token:''},webhookSecret);
     const revision=revisionId(Date.now);
     const githubBase=String(config.githubFetchBase||'https://codeload.github.com');
     store.transaction(()=>{
      const rev=store.run('INSERT INTO revisions(app_id,revision,source,status,created_at) VALUES(?,?,?,?,?)',app.id,revision,'catalog','building',Date.now());
      store.run('INSERT INTO builds(app_id,revision_id,job_id,state,created_at) VALUES(?,?,?,?,?)',app.id,rev.lastInsertRowid,'b'+revision,'queued',Date.now());
      return rev;
     });
     enqueueBuildJob({jobId:'b'+revision,payload:{jobId:'b'+revision,slug,revision,recipe:'auto',kind:'auto',framework:entry.framework,port:app.port,healthPath:entry.healthPath,memoryMax:entry.memoryMax||'512M',healthTimeout:entry.id==='n8n'?480_000:undefined,repo:entry.repo,branch:entry.branch,token:'',url:githubBase+'/'+entry.repo+'/tar.gz/refs/heads/'+entry.branch,startCmd:entry.startCmd||undefined,buildCmd:entry.buildCmd||undefined,env:registry.getEnv(slug)}});
     store.audit('catalog.deploy');
     return send(res,201,{ok:true,slug,revision,port:app.port,database:databaseInfo?{id:databaseInfo.id,engine:databaseInfo.engine,name:databaseInfo.name,user:databaseInfo.user,password:databaseInfo.password}:null,webhookPath:'/api/webhooks/github/'+slug,note:entry.name+' is deploying; watch it on the application page.'});
    }
    if(req.method==='POST'&&path==='/api/settings/platform-name'){requireSession(req,'owner',true);const values=await body(req);const name=String(values.name||'').trim();if(!/^[A-Za-z0-9][A-Za-z0-9 ._-]{1,39}$/.test(name))throw fault(400,'invalid_name','Platform names use 2 to 40 letters, digits, spaces, dots, dashes or underscores.');await workload.call('config.name',{name}).catch(error=>{throw fault(503,'workload_unavailable',error.message);});config.name=name;store.audit('platform.renamed');return send(res,200,{ok:true,name});}
    if(req.method==='GET'&&path==='/api/settings/platform-name'){requireSession(req);return send(res,200,{name:config.name||'Portside'});}
    if(req.method==='GET'&&path==='/api/settings/notifications'){requireSession(req);return send(res,200,notifications());}
    if(req.method==='POST'&&path==='/api/settings/notifications'){requireSession(req,'owner',true);const values=await body(req);const email=String(values.email||'').trim();if(values.enabled&&email&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))throw fault(400,'invalid_email','Enter a valid notification email address.');const next={enabled:values.enabled===true&&!!email,email};

 try{store.run('UPDATE settings SET notifications=? WHERE id=1',JSON.stringify(next));}
 catch(problem){try{store.db.exec("ALTER TABLE settings ADD COLUMN notifications TEXT NOT NULL DEFAULT '{}'");store.run('UPDATE settings SET notifications=? WHERE id=1',JSON.stringify(next));}catch{throw fault(500,'storage_failed','The settings storage needs a restart.');}}
 store.audit('notifications.updated');return send(res,200,next);}
    if(req.method==='GET'&&path==='/api/settings/ai'){requireSession(req);return send(res,200,aiState(store));}
    if(req.method==='POST'&&path==='/api/settings/ai'){requireSession(req,'owner',true);const values=await body(req);const result=aiSaveProviders(store,values);store.audit('ai.providers.updated');return send(res,200,result);}
    if(req.method==='POST'&&path==='/api/settings/ai/test'){requireSession(req,'owner',true);const values=await body(req);const result=await aiTest(store,String(values.provider||''),aiFetch);return send(res,200,result);}
    if(req.method==='POST'&&path==='/api/ai/chat'){requireSession(req);const values=await body(req,256*1024);const messages=(Array.isArray(values.messages)?values.messages:[]).slice(-16).map(item=>({role:item.role==='assistant'?'assistant':'user',content:String(item.content||'').slice(0,8000)})).filter(item=>item.content);if(!messages.length)throw fault(400,'no_messages','Ask a question first.');const result=await aiComplete(store,{messages,maxTokens:600},aiFetch).catch(error=>{throw fault(400,'ai_unavailable',error.message);});return send(res,200,result);}
    if(req.method==='POST'&&path==='/api/setup/finish'){requireSession(req,'owner',true);store.run('UPDATE settings SET ready=1 WHERE id=1');store.audit('setup.completed');return send(res,200,{state:'ready',next:'/overview'});}
    if(req.method==='GET'&&path==='/api/settings/security'){requireSession(req);return send(res,200,security.status());}
    if(req.method==='POST'&&path==='/api/auth/mfa'){const current=requireSession(req,'preauth',true);if(!store.throttle('mfa:'+digest(current.raw),5)||!store.throttle('mfa-owner',20))throw fault(429,'rate_limited','Wait before trying another code.');const values=await body(req),result=security.finishLogin(current.raw,values.code);if(!result)throw fault(400,'invalid_code','Use a fresh authenticator code or an unused recovery code.');setCookie(res,result);return send(res,200,{csrfToken:result.csrfToken,next:store.one('SELECT ready FROM settings WHERE id=1').ready?'overview':'address'});}
    if(req.method==='POST'&&path.startsWith('/api/settings/security/mfa/')){const current=requireSession(req,'owner',true);if(!store.throttle('security:'+digest(current.raw),10))throw fault(429,'rate_limited','Wait before trying again.');const values=await body(req),operation=path.split('/').at(-1);if(operation==='confirm'){const result=security.confirmEnrollment(values.code,current.raw);if(!result)throw fault(400,'invalid_code','The enrollment expired or the authenticator code is invalid.');setCookie(res,result);return send(res,200,{csrfToken:result.csrfToken,recoveryCodes:result.recoveryCodes});}
     if(typeof values.password!=='string'||values.password.length>128||!await passwordWork(()=>verifyPassword(values.password,store.one('SELECT password_hash FROM owners WHERE id=1').password_hash)))throw fault(403,'reauthentication_required','Enter your current administrator password.');values.password='';
     if(operation==='enroll'){if(security.status().mfaEnabled)throw fault(409,'already_enabled','MFA is already enabled.');return send(res,200,security.beginEnrollment(config.name||'Portside'));}
     if(!['disable','codes'].includes(operation))throw fault(404,'not_found','Unknown security operation.');const result=security.changeFactor(current.raw,values.code,operation==='codes');if(!result)throw fault(400,'invalid_code','Use a fresh authenticator code or an unused recovery code.');setCookie(res,result);return send(res,200,{csrfToken:result.csrfToken,...(result.recoveryCodes?{recoveryCodes:result.recoveryCodes}:{})});}
    if(req.method==='POST'&&path==='/api/auth/recovery/claim'){if(!store.throttle('recover:'+digest(req.headers['x-real-ip']||req.socket.remoteAddress||'local'),10))throw fault(429,'rate_limited','Wait before trying another recovery link.');const values=await body(req),result=security.consumeRecovery(values.token);values.token='';if(!result)throw fault(409,'recovery_unavailable','This recovery link expired or was already used. Generate another one on the server.');setCookie(res,result);return send(res,200,{csrfToken:result.csrfToken,next:'recover'});}
    if(req.method==='POST'&&path==='/api/auth/recovery/reset'){const current=requireSession(req,'recovery',true);if(!store.throttle('recovery-reset:'+digest(current.raw),5))throw fault(429,'rate_limited','Wait before trying again.');const values=await body(req);ownerValues({name:'Owner',email:'owner@example.org',password:values.password});const hash=await passwordWork(()=>hashPassword(values.password));values.password='';if(!security.resetPassword(current.raw,hash,values.code))throw fault(400,'invalid_recovery','Recovery expired or needs a fresh MFA/recovery code.');res.setHeader('Set-Cookie',`${cookieName}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`);return send(res,200,{next:'login'});}
    if(req.method==='GET'&&path==='/api/server/status'){requireSession(req);try{return send(res,200,await agent());}catch{throw fault(503,'agent_unavailable','The server agent is unavailable. Check its service.');}}
    if(req.method==='GET'&&path==='/api/deployments'){requireSession(req);if(!config.appsDirectory)throw fault(501,'not_available','Application deployment is not enabled on this server yet.');return send(res,200,listBundles({appsDirectory:config.appsDirectory}));}
    if(req.method==='POST'&&path==='/api/deployments'){requireSession(req,'owner',true);if(!config.appsDirectory)throw fault(501,'not_available','Application deployment is not enabled on this server yet.');const values=await body(req,18*1024*1024);let result;try{result=installBundle({appsDirectory:config.appsDirectory,slug:values.slug,files:values.files});}catch(error){throw fault(400,'invalid_bundle',error.message);}store.audit('app.deployed');return send(res,201,result);}
    if(req.method==='GET'&&path==='/api/applications'){requireSession(req);return send(res,200,registry.listApplications().map(app=>({...app,currentRevision:app.current_revision,origin:originOf(app)})));}
    if(req.method==='POST'&&path==='/api/applications'){
     const current=requireSession(req,'owner',true);
     const values=await body(req,64*1024*1024);
     let app,job,plan;
     try{
      const sources=inspectSources(values.files||[]);
      plan=planRecipe({framework:values.framework,layout:sources.layout,packageJson:sources.packageJson,startCmd:values.startCmd,buildCmd:values.buildCmd,healthPath:values.healthPath,hasRequirements:!!sources.files['requirements.txt']});
      app=registry.createApplication({slug:values.slug,framework:plan.framework});
      for(const item of Array.isArray(values.env)?values.env.slice(0,64):[])registry.setEnv(app.slug,String(item.key||''),String(item.value??''));
      job=registry.enqueueBuild(app.slug,'upload',plan.steps,plan.execStart);
     }catch(error){
      try{if(app)await disableApplicationDomains(app.slug).catch(()=>{});}catch{}
      try{if(app)await workload.call('app.delete',{slug:app.slug}).catch(()=>{});}catch{}
      try{if(app)registry.deleteApplication(app.slug);}catch{}
      throw fault(400,'invalid_application',error.message);
     }
     if(registry.getEnv(app.slug).length)await workload.call('env.write',{slug:app.slug,env:registry.getEnv(app.slug)}).catch(()=>{});
     const payload={jobId:job.jobId,slug:app.slug,revision:job.revision,recipe:plan.framework,kind:plan.kind,port:app.port,healthPath:plan.healthPath,steps:plan.steps,execStart:plan.execStart,env:registry.getEnv(app.slug),files:(values.files||[]).map(file=>({path:file.path,content:file.content}))};
     enqueueBuildJob({jobId:job.jobId,payload});
     try{await syncApplicationNginx();}catch{}
     store.audit('app.created');
     return send(res,202,{slug:app.slug,port:app.port,origin:originOf(app),revision:job.revision,jobId:job.jobId,framework:plan.framework,kind:plan.kind});
    }
    if(req.method==='POST'&&path==='/api/applications/folder'){
     requireSession(req,'owner',true);
     if(!config.appsDirectory)throw fault(501,'not_available','Application deployment is not enabled on this server yet.');
     const values=await body(req,1024*1024);
     const workRoot=resolve(config.workDirectory||'/var/lib/vps-manager-work');
     const folderPath=resolve(workRoot,String(values.path||''));
     if(folderPath!==workRoot&&!folderPath.startsWith(workRoot+sep))throw fault(400,'invalid_path','Choose a folder inside the application files root.');
     if(!existsSync(folderPath)||!statSync(folderPath).isDirectory())throw fault(400,'invalid_path','That folder does not exist on the server.');
     const files=collectApplicationFolderFiles(workRoot,values.path);
     if(!files.length)throw fault(400,'empty_folder','Choose a folder that contains project files.');
     let app,job,plan;
     try{
      const sources=inspectSources(files);
      plan=planRecipe({framework:values.framework,layout:sources.layout,packageJson:sources.packageJson,startCmd:values.startCmd,buildCmd:values.buildCmd,healthPath:values.healthPath});
      app=registry.createApplication({slug:values.slug,framework:plan.framework});
      for(const item of Array.isArray(values.env)?values.env.slice(0,64):[])registry.setEnv(app.slug,String(item.key||''),String(item.value??''));
      job=registry.enqueueBuild(app.slug,'upload',plan.steps,plan.execStart);
     }catch(error){
      try{if(app)await disableApplicationDomains(app.slug).catch(()=>{});}catch{}
      try{if(app)await workload.call('app.delete',{slug:app.slug}).catch(()=>{});}catch{}
      try{if(app)registry.deleteApplication(app.slug);}catch{}
      throw fault(400,'invalid_application',error.message);
     }
     if(registry.getEnv(app.slug).length)await workload.call('env.write',{slug:app.slug,env:registry.getEnv(app.slug)}).catch(()=>{});
     const payload={jobId:job.jobId,slug:app.slug,revision:job.revision,recipe:plan.framework,kind:plan.kind,port:app.port,healthPath:plan.healthPath,steps:plan.steps,execStart:plan.execStart,env:registry.getEnv(app.slug),files:files.map(file=>({path:file.path,content:file.content}))};
     enqueueBuildJob({jobId:job.jobId,payload});
     try{await syncApplicationNginx();}catch{}
     store.audit('app.created_from_folder');
     return send(res,202,{slug:app.slug,port:app.port,origin:originOf(app),revision:job.revision,jobId:job.jobId,framework:plan.framework,kind:plan.kind});
    }
    if(req.method==='POST'&&/^\/api\/applications\/[^/]+\/redeploy$/.test(path)){
     requireSession(req,'owner',true);
     const slug=decodeURIComponent(path.split('/')[3]),values=await body(req,64*1024*1024);
     const app=registry.application(slug);if(!app)throw fault(404,'unknown_application','No such application.');
     const sourceFiles=Array.isArray(values.files)&&values.files.length?values.files:collectApplicationFolderFiles(resolve(config.workDirectory||'/var/lib/vps-manager-work'),values.path);
     const sources=inspectSources(sourceFiles);
     const plan=planRecipe({framework:values.framework||app.framework,layout:sources.layout,packageJson:sources.packageJson,startCmd:values.startCmd,buildCmd:values.buildCmd,healthPath:values.healthPath,hasRequirements:!!sources.files['requirements.txt']});
     const job=registry.enqueueBuild(slug,'redeploy',plan.steps,plan.execStart);
     if(Array.isArray(values.env))for(const item of values.env.slice(0,64))registry.setEnv(slug,String(item.key||''),String(item.value??''));
     enqueueBuildJob({jobId:job.jobId,payload:{jobId:job.jobId,slug,revision:job.revision,recipe:plan.framework,kind:plan.kind,port:app.port,healthPath:plan.healthPath,steps:plan.steps,execStart:plan.execStart,env:registry.getEnv(slug),files:sourceFiles.map(file=>({path:file.path,content:file.content}))}});
     store.audit('app.redeployed');
     return send(res,202,{slug,revision:job.revision,jobId:job.jobId,origin:originOf(app)});
    }
    if(req.method==='GET'&&path.startsWith('/api/applications/')&&path.split('/').length===4){
     requireSession(req);
     const app=registry.application(decodeURIComponent(path.split('/')[3]));
     if(!app)throw fault(404,'unknown_application','No such application.');
     return send(res,200,{...app,currentRevision:app.current_revision,origin:originOf(app),revisions:registry.revisions(app.slug),builds:registry.builds(app.slug),envKeys:registry.envKeys(app.slug),volumes:registry.volumes(app.slug)});
    }
    if(req.method==='GET'&&/^\/api\/applications\/[^/]+\/builds\/[^/]+\/log$/.test(path)){
     requireSession(req);
     const slug=decodeURIComponent(path.split('/')[3]),id=decodeURIComponent(path.split('/')[5]);
     const app=registry.application(slug);if(!app)throw fault(404,'unknown_application','No such application.');
     try{const result=await workload.call('build.log',{slug,jobId:id});return send(res,200,{log:redact(slug,result.log||''),truncated:!!result.truncated});}
     catch(error){throw fault(503,'workload_unavailable',error.message);}
    }
    if(req.method==='POST'&&/^\/api\/applications\/[^/]+\/lifecycle$/.test(path)){
     requireSession(req,'owner',true);
     const slug=decodeURIComponent(path.split('/')[3]),values=await body(req);
     const app=registry.application(slug);if(!app)throw fault(404,'unknown_application','No such application.');
     if(!['start','stop','restart','delete'].includes(values.action))throw fault(400,'invalid_action','Unknown lifecycle action.');
     if(values.action==='delete'){
      await disableApplicationDomains(slug).catch(()=>{});
      await workload.call('app.delete',{slug}).catch(error=>{throw fault(503,'workload_unavailable',error.message);});
      registry.deleteApplication(slug);await syncApplicationNginx().catch(()=>{});
      store.audit('app.deleted');return send(res,200,{ok:true,slug});
     }
     await workload.call('appctl',{slug,action:values.action}).catch(error=>{throw fault(503,'workload_unavailable',error.message);});
     registry.setApplicationStatus(slug,values.action==='stop'?'stopped':app.current_revision?'live':'creating');
     store.audit('app.lifecycle');
     return send(res,200,{ok:true,slug,status:registry.application(slug).status});
    }
    if(req.method==='POST'&&/^\/api\/applications\/[^/]+\/rollback$/.test(path)){
     requireSession(req,'owner',true);
     const slug=decodeURIComponent(path.split('/')[3]),values=await body(req);
     if(typeof values.revision!=='string')throw fault(400,'invalid_revision','Choose a release to roll back to.');
     const app=registry.markRevisionLive(slug,values.revision);
     const result=await workload.call('release.activate',{slug,revision:values.revision}).catch(error=>{registry.setApplicationStatus(slug,'failed');throw fault(503,'workload_unavailable',error.message);});
     if(!result.ok)throw fault(500,'rollback_failed',result.error||'The rollback could not be applied.');
     store.audit('app.rolled_back');
     return send(res,200,{ok:true,slug,currentRevision:values.revision});
    }
    if(req.method==='GET'&&/^\/api\/applications\/[^/]+\/revisions$/.test(path)){
     requireSession(req,'owner',true);
     const slug=decodeURIComponent(path.split('/')[3]);
     const app=registry.application(slug);
     if(!app)throw fault(404,'unknown_app','That application does not exist.');
     return send(res,200,{revisions:registry.listRevisions(slug)});
    }
    if(req.method==='POST'&&/^\/api\/applications\/[^/]+\/disk$/.test(path)){
     requireSession(req,'owner',true);
     const slug=decodeURIComponent(path.split('/')[3]);
     const app=registry.application(slug);
     if(!app)throw fault(404,'unknown_app','That application does not exist.');
     const budgetMB=Math.min(Math.max(Number(values.budgetMB)||1024,64),20480);
     const usage=await workload.call('disk.usage',{path:join(config.workDirectory||'/var/lib/vps-manager-work',slug)}).catch(error=>{throw fault(503,'workload_unavailable',error.message);});
     return send(res,200,{bytes:usage.bytes,budgetMB,overBudget:usage.bytes>budgetMB*1024*1024});
    }
    if(req.method==='PUT'&&/^\/api\/applications\/[^/]+\/env$/.test(path)){
     requireSession(req,'owner',true);
     const slug=decodeURIComponent(path.split('/')[3]),values=await body(req);
     registry.setEnv(slug,String(values.key||''),String(values.value??''));
     const result=await workload.call('env.write',{slug,env:registry.getEnv(slug)}).catch(error=>{throw fault(503,'workload_unavailable',error.message);});
     if(!result.ok)throw fault(500,'env_failed',result.error||'The environment could not be applied.');
     store.audit('app.env_changed');
     return send(res,200,{ok:true,keys:registry.envKeys(slug)});
    }
    if(req.method==='DELETE'&&/^\/api\/applications\/[^/]+\/env\/[^/]+$/.test(path)){
     requireSession(req,'owner',true);
     const slug=decodeURIComponent(path.split('/')[3]),key=decodeURIComponent(path.split('/')[5]);
     registry.deleteEnv(slug,key);
     await workload.call('env.write',{slug,env:registry.getEnv(slug)}).catch(error=>{throw fault(503,'workload_unavailable',error.message);});
     return send(res,200,{ok:true,keys:registry.envKeys(slug)});
    }
    if(req.method==='POST'&&/^\/api\/applications\/[^/]+\/volumes$/.test(path)){
     requireSession(req,'owner',true);
     const slug=decodeURIComponent(path.split('/')[3]),values=await body(req);
     const volume=registry.addVolume(slug,String(values.name||''));
     const result=await workload.call('volume.create',{slug,name:volume.name}).catch(error=>{throw fault(503,'workload_unavailable',error.message);});
     return send(res,201,{ok:true,...volume,served:result.path});
    }
    if(req.method==='POST'&&/^\/api\/applications\/[^/]+\/github$/.test(path)){
     requireSession(req,'owner',true);
     const slug=decodeURIComponent(path.split('/')[3]),values=await body(req);
     registry.application(slug);
     const secret=token();registry.setGithubLink(slug,{repo:String(values.repo||''),branch:String(values.branch||'main'),token:typeof values.token==='string'&&values.token.length?values.token:undefined},secret);
     registry.setWebhookSecret(slug,secret);
     store.audit('app.github_link_saved');
     return send(res,201,{ok:true,webhookPath:'/api/webhooks/github/'+slug,secret,note:'Create the webhook in GitHub with JSON content type and this secret; it is shown once.'});
    }
    if(req.method==='GET'&&/^\/api\/applications\/[^/]+\/github$/.test(path)){
     requireSession(req);
     const slug=decodeURIComponent(path.split('/')[3]);
     const link=registry.githubLink(slug);
     return send(res,200,link?{connected:true,...link,webhookPath:'/api/webhooks/github/'+slug}:{connected:false});
    }
    if(req.method==='DELETE'&&/^\/api\/applications\/[^/]+\/github$/.test(path)){
     requireSession(req,'owner',true);
     const slug=decodeURIComponent(path.split('/')[3]);
     registry.clearGithubLink(slug);
     return send(res,200,{ok:true});
    }
    if(path.startsWith('/api/files')){
     requireSession(req,'owner',true);
     const workRootPath=resolve(config.workDirectory||'/var/lib/vps-manager-work');
     const roots=[{id:'apps',label:'Application files',path:workRootPath},{id:'storage',label:'Persistent storage',path:resolve('/srv/vps-manager-storage')},{id:'home',label:'Linux home',path:resolve('/home/vpsmanager')}];
     if(req.method==='GET'&&path==='/api/files/roots')return send(res,200,{roots:roots.map(item=>({id:item.id,label:item.label}))});
     const values=req.method==='GET'?Object.fromEntries(url.searchParams):await body(req,16*1024*1024);
     const chosen=roots.find(item=>item.id===values.root);
     if(!chosen)throw fault(400,'unknown_root','Choose a file root.');
     if(req.method==='GET'&&path==='/api/files/list'||req.method==='GET'&&path==='/api/files/content'||req.method==='GET'&&path==='/api/files/download'){
      const operation=await workload.call('files',{action:path==='/api/files/list'?'list':path==='/api/files/content'?'read':'read',root:chosen.path,path:values.path||'.'}).catch(error=>{throw fault(503,'workload_unavailable',error.message);});
      if(path==='/api/files/download'){
       const target=resolve(chosen.path,String(values.path||'.'));
       res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="'+basename(String(values.path||'file'))+'"','Cache-Control':'no-store'});
       return res.end(readFileSync(target));
      }
      return send(res,200,operation);
     }
     if(req.method==='POST'&&path==='/api/files/upload'){
      const result=await workload.call('files',{action:'upload',root:chosen.path,path:String(values.path||''),contentB64:String(values.contentB64||'')}).catch(error=>{throw fault(400,'file_operation_failed',error.message);});
      store.audit('files.upload');
      return send(res,201,result);
     }
     if(req.method==='POST'&&path==='/api/files/op'){
      const result=await workload.call('files',{action:String(values.action||''),root:chosen.path,path:String(values.path||''),to:values.to,content:values.content}).catch(error=>{throw fault(400,'file_operation_failed',error.message);});
      store.audit('files.operation');
      return send(res,200,result);
     }
     throw fault(404,'not_implemented','This file operation is not connected yet.');
    }
    if(path==='/api/databases'||path.match(/^\/api\/databases\/\d+(\/password)?$/)){
     requireSession(req,'owner',true);
     const values=req.method==='GET'?Object.fromEntries(url.searchParams):req.method==='DELETE'?{}:await body(req);
     if(req.method==='GET'){
      const rows=store.db.prepare('SELECT id,engine,name,user,created_at AS createdAt FROM databases ORDER BY id DESC').all();
      const net=await import('node:net');
      const listening=port=>new Promise(resolve=>{const socket=net.default.connect({host:'127.0.0.1',port},()=>{socket.destroy();resolve(true);});socket.on('error',()=>resolve(false));socket.setTimeout(1200,()=>{socket.destroy();resolve(false);});});
      const pmaPort=Number(config.phpmyadminPort)||8406,pgaPort=Number(config.pgadminPort)||8405;
      const tools={phpmyadmin:await listening(pmaPort),adminer:await listening(pmaPort),pgadmin:await listening(pgaPort)};
      const webtools={};
      if(tools.phpmyadmin)webtools.phpmyadmin='/api/webtools/launch/phpmyadmin';
      if(tools.adminer)webtools.adminer='https://'+(req.headers.host||config.serverIP).split(':')[0]+':'+pmaPort+'/adminer/';
      if(tools.pgadmin)webtools.pgadmin='/api/webtools/launch/pgadmin';
      return send(res,200,{databases:rows.map(row=>({...row,passwordSet:Boolean(store.getSecret('database.'+row.id))})),webtools});
     }
     if(req.method==='POST'&&/^\/api\/databases\/\d+\/password$/.test(path)){
      const id=path.split('/')[3];
      const meta=store.db.prepare('SELECT engine,name,user FROM databases WHERE id=?').get(id);
      if(!meta)throw fault(404,'unknown_database','Unknown database.');
      const password=String(values.password||'');
      if(password.length<10)throw fault(400,'weak_password','Use at least 10 characters.');
      await workload.call('databases',{engine:meta.engine,name:meta.name,user:meta.user,password,action:'password'}).catch(error=>{throw fault(400,'database_failed',error.message);});
      store.setSecret('database.'+id,password);
      store.audit('database.password_rotated');
      return send(res,200,{ok:true});
     }
     if(req.method==='POST'){
      const engine=String(values.engine||'');
      const name=String(values.name||'').toLowerCase();
      const user='u'+name.slice(0,57)+'_'+randomBytes(2).toString('hex');
      const password=randomBytes(18).toString('base64url');
      const result=await workload.call('databases',{engine,name,user,password,action:'create',remote:values.remote===true}).catch(error=>{throw fault(400,'database_failed',error.message);});
      const remote=values.remote===true&&engine==='mysql';
      const info=store.run('INSERT INTO databases(engine,name,user,created_at) VALUES(?,?,?,?)',engine,name,user,Date.now());
      store.setSecret('database.'+info.lastInsertRowid,password);
      store.audit('database.create');
      return send(res,201,{id:info.lastInsertRowid,...result,password});
     }
     const id=path.split('/')[3];
     const row=store.db.prepare('SELECT id FROM databases WHERE id=?').get(id);
     if(!row)throw fault(404,'unknown_database','Unknown database.');
     if(req.method==='DELETE'){
      const meta=store.db.prepare('SELECT engine,name,user FROM databases WHERE id=?').get(id);
      await workload.call('databases',{engine:meta.engine,name:meta.name,user:meta.user,action:'delete'}).catch(()=>{});
      store.run('DELETE FROM databases WHERE id=?',id);
      store.deleteSecret?.('database.'+id);
      store.setSecret('database.'+id,'');
      store.audit('database.delete');
      return send(res,200,{ok:true});
     }
     throw fault(405,'method_not_allowed','Unsupported method.');
    }
    if(path==='/api/webtools/authcheck'&&req.method==='GET'){
     const current=requireSession(req,'owner');
     res.setHeader('X-Remote-User',(store.owner()||{}).email||'');
     store.audit('webtool.authcheck');
     res.writeHead(204);res.end();return;
    }
    if(path.startsWith('/api/webtools/launch/')&&req.method==='GET'){
     requireSession(req,'owner');
     const tool=path.split('/')[4];
     const host=(req.headers.host||config.serverIP).split(':')[0];
     if(tool==='pgadmin'){
      store.audit('webtool.launch.pgadmin');
      res.writeHead(302,{Location:'https://'+host+':'+(Number(config.pgadminPort)||8405)+'/'});res.end();return;
     }
     if(tool==='phpmyadmin'){
      let jar=null;
      try{jar=await launchPhpMyAdmin();}
      catch{/* upstream unreachable or login flow failed — fall through to manual login */}
      store.audit(jar?'webtool.launch.phpmyadmin':'webtool.launch.phpmyadmin.manual');
      const cookies=Object.entries(jar||{}).map(([name,value])=>name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax');
      res.writeHead(302,{Location:'https://'+host+':'+(Number(config.phpmyadminPort)||8406)+'/index.php',...(cookies.length?{'Set-Cookie':cookies}:{})});res.end();return;
     }
     throw fault(404,'unknown_webtool','Unknown tool.');
    }
    if(path==='/api/settings/dashboard-address/activate'&&req.method==='POST'){
     requireSession(req,'owner',true);
     const current=address();
     if(current.mode!=='domain'||!current.requestedDomain)throw fault(400,'no_domain_request','Save a custom hostname first, then activate it.');
     const domain=current.requestedDomain;
     let resolution=null;
     try{resolution=await workload.call('domain',{action:'resolve',hostname:domain,serverIP:config.serverIP});}
     catch(error){throw fault(502,'dns_check_failed',error.message);}
     if(!resolution||resolution.thisServer!==true)throw fault(400,'domain_not_pointing','The hostname does not resolve to this server yet. Add an A record for '+domain+' pointing at '+config.serverIP+'.');
     let result;
     try{result=await workload.call('dashboard.domain',{domain,activate:true});}
     catch(error){
      const stored=dashboardAddress({mode:'domain',domain},config.serverIP);
      stored.verification='failed:certificate';stored.problem=error.message;
      store.run('UPDATE settings SET address=? WHERE id=1',JSON.stringify(stored));
      store.audit('dashboard.address_failed');
      throw fault(502,'certificate_failed',error.message);
     }
     const activated={mode:'domain',serverIP:config.serverIP,activeURL:'https://'+domain,requestedDomain:domain,verification:'active',problem:null};
     store.run('UPDATE settings SET address=? WHERE id=1',JSON.stringify(activated));
     store.audit('dashboard.address_activated');
     return send(res,200,activated);
    }
    if(path==='/api/dns'&&req.method==='GET'){
     requireSession(req,'owner');
     const dash=address();
     const hostDomain=dash.mode==='domain'&&dash.verification==='active'?dash.requestedDomain:null;
     return send(res,200,{zones:registry.dnsZones(),nameservers:['ns1.'+(hostDomain||'set-domain.example'),'ns2.'+(hostDomain||'set-domain.example')],serverIP:config.serverIP});
    }
    if(path==='/api/dns/zones'&&req.method==='POST'){
     requireSession(req,'owner',true);
     const values=await body(req);
     let zone;
     try{zone=registry.dnsZoneCreate(values.zone,config.serverIP);}
     catch(error){const message=error.message||'Invalid zone.';throw fault(String(message).includes('already managed')?409:400,'dns_zone_invalid',message);}
     await syncDnsAll();
     return send(res,201,{ok:true,zone:registry.dnsZone(zone.id)});
    }
    if(path.match(/^\/api\/dns\/zones\/\d+$/)&&req.method==='DELETE'){
     requireSession(req,'owner',true);
     const zoneId=Number(path.split('/')[4]);
     registry.dnsZoneDelete(zoneId);
     await syncDnsAll();
     return send(res,200,{ok:true});
    }
    if(path.match(/^\/api\/dns\/zones\/\d+\/records$/)&&req.method==='POST'){
     requireSession(req,'owner',true);
     const zoneId=Number(path.split('/')[4]);
     const values=await body(req);
     try{registry.dnsRecordCreate(zoneId,values);}
     catch(error){throw fault(400,'dns_record_invalid',error.message||'Invalid record.');}
     await syncDnsAll();
     return send(res,201,{ok:true,zone:registry.dnsZone(zoneId)});
    }
    if(path.match(/^\/api\/dns\/records\/\d+$/)&&req.method==='DELETE'){
     requireSession(req,'owner',true);
     const recordId=Number(path.split('/')[4]);
     const removed=registry.dnsRecordDelete(recordId);
     await syncDnsAll();
     return send(res,200,{ok:true});
    }

    if(path.match(/^\/api\/applications\/[^/]+\/domains$/)||path.match(/^\/api\/applications\/[^/]+\/domains\/\d+$/)||path==='/api/domains'){
     requireSession(req,'owner',true);
     const values=req.method==='GET'||req.method==='DELETE'?{}:await body(req);
     if(path==='/api/domains'&&req.method==='GET'){
      const rows=store.db.prepare('SELECT a.slug AS slug,d.id,d.hostname,d.kind,d.https,d.destination FROM app_domains d JOIN applications a ON a.id=d.app_id ORDER BY d.id DESC').all();
      return send(res,200,{domains:rows});
     }
     const slug=path.split('/')[3];
     if(req.method==='GET')return send(res,200,{domains:registry.domains(slug)});
     if(req.method==='POST'){
      const hostname=String(values.hostname||'').toLowerCase().replace(/\.$/,'');
      const kind=values.kind==='redirect'?'redirect':'app';
      const target=kind==='redirect'?String(values.destination||''):registry.application(slug)?.kind==='static'?join(config.workDirectory||'/var/lib/vps-manager-work',slug,'current'):'http://127.0.0.1:'+registry.application(slug).port;
      const result=await workload.call('domain',{action:'enable',hostname,kind,target,https:!!values.https,staging:!!values.staging,email:values.email,serverIP:config.serverIP}).catch(error=>{throw fault(400,'domain_failed',error.message);});
      const domain=registry.addDomain(slug,{hostname,kind,https:result.certificate,destination:String(values.destination||'')});
      store.audit('domain.enable');
      return send(res,201,{domain,result});
     }
     const domainId=path.split('/').pop();
     const hostname=registry.removeDomain(slug,Number(domainId));
     await workload.call('domain',{action:'disable',hostname}).catch(error=>{throw fault(400,'domain_failed',error.message);});
     store.audit('domain.disable');
     return send(res,200,{ok:true});
    }
    if(path.startsWith('/api/storage')||path.startsWith('/api/jobs')||path.startsWith('/api/sshkeys')||path.startsWith('/api/apitokens')||path.startsWith('/api/terminal')||path.startsWith('/api/workspace')){
     // Workspace bearer tokens (machine clients) authenticate specific scopes.
     if(path.startsWith('/api/workspace/')){
      const values=req.method==='GET'?{}:await body(req,70*1024*1024);
      const header=req.headers.authorization||'';
      const token=header.startsWith('Bearer ')?header.slice(7).trim():'';
      const row=token?store.db.prepare('SELECT * FROM api_tokens WHERE digest=?').get(digest(token)):null;
      if(!row||row.revoked_at||(row.expires_at&&row.expires_at<Date.now()))throw fault(401,'invalid_token','The workspace token is missing, expired or revoked.');
      const scopes=JSON.parse(row.scopes);
      const scopeAllowed=scope=>scopes.includes(scope);
      store.run('UPDATE api_tokens SET last_used=? WHERE id=?',Date.now(),row.id);
      if(req.method==='GET'&&path==='/api/workspace/status'&&scopeAllowed('status:read')){
       const apps=registry.listApplications().map(app=>({slug:app.slug,status:app.status,kind:app.kind,port:app.port}));
       return send(res,200,{applications:apps,ready:store.ready!==false});
      }
      if(req.method==='GET'&&path==='/api/workspace/storage'&&scopeAllowed('storage:read')){
       const objects=store.db.prepare('SELECT id,path,name,size,scope,content_type AS contentType,created_at AS createdAt FROM storage_objects ORDER BY id DESC').all();
       return send(res,200,{objects});
      }
      if(req.method==='POST'&&path==='/api/workspace/storage'&&scopeAllowed('storage:write')){
       const name=String(values.name||'').replace(/\.{2,}/g,'_').replace(/[^A-Za-z0-9._-]/g,'_').replace(/^\.+/, '').slice(0,120);
       const content=Buffer.from(String(values.contentB64||''),'base64');
       if(!name||!content.length)throw fault(400,'invalid_object','Provide a name and contentB64.');
       if(content.length>64*1024*1024)throw fault(413,'too_large','Objects are limited to 64 MB.');
       await workload.call('storage',{action:'write',path:'apps/'+name,content:content.toString('base64')}).catch(error=>{throw fault(400,'storage_failed',error.message);});
       const info=store.run('INSERT INTO storage_objects(path,name,size,scope,content_type,created_at) VALUES(?,?,?,?,?,?)','apps/'+name,name,content.length,'app','application/octet-stream',Date.now());
       return send(res,201,{id:info.lastInsertRowid,name,path:'apps/'+name,size:content.length});
      }
      if(req.method==='POST'&&/^\/api\/workspace\/jobs\/\d+$/.test(path)&&scopeAllowed('jobs:run')){
       const job=store.db.prepare('SELECT id,name,app_slug,command,timeout_seconds,enabled FROM jobs WHERE id=?').get(path.split('/')[3]);
       if(!job||!job.enabled)throw fault(404,'unknown_job','That job does not exist or is disabled.');
       const result=await workload.call('job.run',{slug:job.app_slug||null,command:job.command,timeout:job.timeout_seconds}).catch(error=>{throw fault(503,'job_failed',error.message);});
       store.run('INSERT INTO job_runs(job_id,started_at,finished_at,status,exit_code,log) VALUES(?,?,?,?,?,?)',job.id,Date.now(),Date.now(),result.status,result.exitCode,((result.stdout||'')+(result.stderr||'')).slice(0,10_000));
       return send(res,200,result);
      }
      throw fault(403,'scope_denied','This token is not allowed that operation.');
     }
     requireSession(req,'owner',true);
     const values=req.method==='GET'?Object.fromEntries(url.searchParams):req.method==='DELETE'?{}:await body(req,70*1024*1024);
     if(path.startsWith('/api/storage')){
      if(req.method==='GET'&&path==='/api/storage'){
       const usage=await workload.call('storage',{action:'usage'}).catch(()=>({bytes:0}));
       const objects=store.db.prepare('SELECT id,path,name,size,scope,content_type AS contentType,created_at AS createdAt,expires_at AS expiresAt FROM storage_objects ORDER BY id DESC').all();
       return send(res,200,{objects,usage:usage.bytes,quota:(config.storageQuotaMB||2048)*1024*1024});
      }
      if(req.method==='POST'&&path==='/api/storage'){
       const name=String(values.name||'').replace(/\.{2,}/g,'_').replace(/[^A-Za-z0-9._-]/g,'_').replace(/^\.+/, '').slice(0,120);
       const content=Buffer.from(String(values.contentB64||''),'base64');
       if(!name||!content.length)throw fault(400,'invalid_object','Provide a name and content.');
       const usage=await workload.call('storage',{action:'usage'}).catch(()=>({bytes:0}));
       const quota=(config.storageQuotaMB||2048)*1024*1024;
       if(usage.bytes+content.length>quota)throw fault(413,'quota_exceeded','The storage quota is full. Delete objects or raise the quota.');
       const storagePath='objects/'+Date.now().toString(36)+'-'+name;
       await workload.call('storage',{action:'write',path:storagePath,content:content.toString('base64')}).catch(error=>{throw fault(400,'storage_failed',error.message);});
       const expiresIn=values.expiresIn?Number(values.expiresIn):null;
       const info=store.run('INSERT INTO storage_objects(path,name,size,scope,content_type,created_at,expires_at) VALUES(?,?,?,?,?,?,?)',storagePath,name,content.length,String(values.scope||'private'),String(values.contentType||'application/octet-stream'),Date.now(),expiresIn?Date.now()+expiresIn:null);
       store.audit('storage.upload');
       return send(res,201,{id:info.lastInsertRowid,name,path:storagePath,size:content.length});
      }
      if(req.method==='GET'&&/^\/api\/storage\/\d+\/content$/.test(path)){
       const object=store.db.prepare('SELECT * FROM storage_objects WHERE id=?').get(path.split('/')[3]);
       if(!object)throw fault(404,'unknown_object','Unknown object.');
       const result=await workload.call('storage',{action:'read',path:object.path}).catch(error=>{throw fault(400,'storage_failed',error.message);});
       return send(res,200,{content:result.content,contentType:object.contentType,name:object.name});
      }
      if(req.method==='POST'&&/^\/api\/storage\/\d+\/links$/.test(path)){
       const object=store.db.prepare('SELECT id,name FROM storage_objects WHERE id=?').get(path.split('/')[3]);
       if(!object)throw fault(404,'unknown_object','Unknown object.');
       const rawToken=randomBytes(32).toString('base64url');
       const expiresIn=values.expiresIn?Number(values.expiresIn):null;
       const info=store.run('INSERT INTO storage_tokens(object_id,digest,scope,expires_at,created_at) VALUES(?,?,?,?,?)',object.id,digest(rawToken),String(values.scope||'read'),expiresIn?Date.now()+expiresIn:null,Date.now());
       store.audit('storage.link_created');
       return send(res,201,{id:info.lastInsertRowid,token:rawToken,url:'/f/'+rawToken,expiresAt:expiresIn?Date.now()+expiresIn:null});
      }
      if(req.method==='DELETE'&&/^\/api\/storage\/links\/\d+$/.test(path)){
       store.run('UPDATE storage_tokens SET revoked_at=? WHERE id=?',Date.now(),path.split('/')[4]);
       store.audit('storage.link_revoked');
       return send(res,200,{ok:true});
      }
      if(req.method==='DELETE'&&/^\/api\/storage\/\d+$/.test(path)){
       const object=store.db.prepare('SELECT * FROM storage_objects WHERE id=?').get(path.split('/')[3]);
       if(!object)throw fault(404,'unknown_object','Unknown object.');
       await workload.call('storage',{action:'delete',path:object.path}).catch(()=>{});
       store.run('DELETE FROM storage_tokens WHERE object_id=?',object.id);
       store.run('DELETE FROM storage_objects WHERE id=?',object.id);
       store.audit('storage.delete');
       return send(res,200,{ok:true});
      }
      throw fault(404,'not_implemented','Unknown storage operation.');
     }
     if(path.startsWith('/api/jobs')){
      if(req.method==='GET'&&path==='/api/jobs'){
       const jobs=store.db.prepare('SELECT id,name,app_slug AS appSlug,schedule,timezone,command,timeout_seconds AS timeoutSeconds,max_retries AS maxRetries,enabled,running,created_at AS createdAt FROM jobs ORDER BY id DESC').all();
       return send(res,200,{jobs:jobs.map(job=>{
        let nextRun=null;try{nextRun=parseCron(job.schedule).nextAfter(new Date(),job.timezone)?.toISOString()||null;}catch{nextRun=null;}
        return {...job,nextRun};
       })});
      }
      if(req.method==='POST'&&path==='/api/jobs'){
       const schedule=String(values.schedule||'');
       let parsed;try{parsed=parseCron(schedule);}catch(error){throw fault(400,'invalid_schedule',error.message);}
       const command=String(values.command||'').trim();
       if(!command||/[\r\n]/.test(command))throw fault(400,'invalid_command','A job needs a single-line command.');
       const timezone=String(values.timezone||'UTC');
       try{new Intl.DateTimeFormat('en-GB',{timeZone:timezone});}catch{throw fault(400,'invalid_timezone','Unknown timezone.');}
       const appSlug=values.appSlug?String(values.appSlug):null;
       if(appSlug&&!registry.application(appSlug))throw fault(400,'unknown_app','That application does not exist.');
       const info=store.run('INSERT INTO jobs(name,app_slug,schedule,timezone,command,timeout_seconds,max_retries,enabled,created_at) VALUES(?,?,?,?,?,?,?,?,?)',String(values.name||'Scheduled job').slice(0,120),appSlug,schedule,timezone,command,Math.min(Number(values.timeoutSeconds)||60,600),Math.min(Number(values.maxRetries)||0,5),values.enabled===false?0:1,Date.now());
       store.audit('job.create');
       return send(res,201,{id:info.lastInsertRowid,nextRun:parsed.nextAfter(new Date(),timezone)?.toISOString()||null});
      }
      const jobId=path.split('/')[3];
      const job=/^\/api\/jobs\/\d+/.test(path)?store.db.prepare('SELECT * FROM jobs WHERE id=?').get(jobId):null;
      if(!job)throw fault(404,'unknown_job','Unknown job.');
      if(req.method==='PUT'&&path.match(/^\/api\/jobs\/\d+$/)){
       if(values.schedule!==undefined)try{parseCron(String(values.schedule));}catch(error){throw fault(400,'invalid_schedule',error.message);}
       store.run('UPDATE jobs SET schedule=COALESCE(?,schedule),timezone=COALESCE(?,timezone),command=COALESCE(?,command),enabled=COALESCE(?,enabled),timeout_seconds=COALESCE(?,timeout_seconds),max_retries=COALESCE(?,max_retries) WHERE id=?',values.schedule??null,values.timezone??null,values.command?String(values.command).trim():null,values.enabled===undefined?null:values.enabled?1:0,values.timeoutSeconds?Math.min(Number(values.timeoutSeconds),600):null,values.maxRetries!==undefined?Math.min(Number(values.maxRetries),5):null,job.id);
       return send(res,200,{ok:true});
      }
      if(req.method==='DELETE'&&path.match(/^\/api\/jobs\/\d+$/)){
       store.run('DELETE FROM job_runs WHERE job_id=?',job.id);
       store.run('DELETE FROM jobs WHERE id=?',job.id);
       return send(res,200,{ok:true});
      }
      if(req.method==='POST'&&/^\/api\/jobs\/\d+\/run$/.test(path)){
       if(job.running)throw fault(409,'already_running','That job is already running.');
       store.run('UPDATE jobs SET running=1 WHERE id=?',job.id);
       runJob(job).catch(()=>{});
       return send(res,202,{ok:true,queued:true});
      }
      if(req.method==='POST'&&/^\/api\/jobs\/\d+\/cancel$/.test(path)){
       store.run('UPDATE jobs SET running=0 WHERE id=?',job.id);
       const active=store.db.prepare('SELECT id FROM job_runs WHERE job_id=? AND status=? ORDER BY id DESC LIMIT 1').get(job.id,'running');
       if(active)store.run('UPDATE job_runs SET status=?,finished_at=? WHERE id=?','cancelled',Date.now(),active.id);
       return send(res,200,{ok:true});
      }
      if(req.method==='GET'&&/^\/api\/jobs\/\d+\/runs$/.test(path)){
       const runs=store.db.prepare('SELECT id,started_at AS startedAt,finished_at AS finishedAt,status,exit_code AS exitCode,log FROM job_runs WHERE job_id=? ORDER BY id DESC LIMIT 50').all(job.id);
       return send(res,200,{runs});
      }
      throw fault(404,'not_implemented','Unknown job operation.');
     }
     if(path.startsWith('/api/sshkeys')){
      if(req.method==='GET')return send(res,200,{keys:store.db.prepare('SELECT id,label,fingerprint,deployed,created_at AS createdAt,revoked_at AS revokedAt FROM ssh_keys WHERE revoked_at IS NULL ORDER BY id DESC').all()});
      if(req.method==='POST'){
       const publicKey=String(values.publicKey||'').trim().replace(/[\r\n]+/g,'');
       const fingerprint=createHash('sha256').update(publicKey.split(' ')[1]||publicKey).digest('base64');
       const info=store.run('INSERT INTO ssh_keys(label,public_key,fingerprint,deployed,created_at) VALUES(?,?,?,1,?)',String(values.label||'SSH key').slice(0,120),publicKey,fingerprint,Date.now());
       await workload.call('sshkeys',{action:'deploy',keyId:info.lastInsertRowid,publicKey}).catch(async error=>{
        store.run('UPDATE ssh_keys SET deployed=0 WHERE id=?',info.lastInsertRowid);
        throw fault(400,'sshkey_failed',error.message);
       });
       store.audit('sshkey.deployed');
       return send(res,201,{id:info.lastInsertRowid,fingerprint:'SHA256:'+fingerprint});
      }
      const keyId=path.split('/')[3];
      const key=path.match(/^\/api\/sshkeys\/\d+$/)?store.db.prepare('SELECT * FROM ssh_keys WHERE id=?').get(keyId):null;
      if(!key)throw fault(404,'unknown_key','Unknown SSH key.');
      if(req.method==='DELETE'){
       await workload.call('sshkeys',{action:'revoke',keyId:key.id}).catch(()=>{});
       store.run('UPDATE ssh_keys SET revoked_at=? WHERE id=?',Date.now(),key.id);
       store.audit('sshkey.revoked');
       return send(res,200,{ok:true});
      }
      throw fault(405,'method_not_allowed','Unsupported method.');
     }
     if(path==='/api/terminal'&&req.method==='POST'){
      const result=await workload.call('terminal.exec',{command:String(values.command||'')}).catch(error=>{throw fault(400,'terminal_denied',error.message);});
      store.audit('terminal.exec');
      return send(res,200,result);
     }
     if(path==='/api/apitokens'||path.match(/^\/api\/apitokens\/\d+$/)){
      if(req.method==='GET')return send(res,200,{tokens:store.db.prepare('SELECT id,name,scopes,expires_at AS expiresAt,revoked_at AS revokedAt,last_used AS lastUsed,created_at AS createdAt FROM api_tokens ORDER BY id DESC').all()});
      if(req.method==='POST'){
       const scopes=Array.isArray(values.scopes)?values.scopes.filter(scope=>['status:read','storage:read','storage:write','jobs:run'].includes(scope)):[];
       if(!scopes.length)throw fault(400,'invalid_scopes','Pick at least one supported scope.');
       const rawToken=randomBytes(32).toString('base64url');
       const expiresIn=values.expiresIn?Number(values.expiresIn):null;
       const info=store.run('INSERT INTO api_tokens(name,digest,scopes,expires_at,created_at) VALUES(?,?,?,?,?)',String(values.name||'API token').slice(0,120),digest(rawToken),JSON.stringify(scopes),expiresIn?Date.now()+expiresIn:null,Date.now());
       store.audit('apitoken.create');
       return send(res,201,{id:info.lastInsertRowid,token:rawToken,scopes,expiresAt:expiresIn?Date.now()+expiresIn:null});
      }
      const tokenId=path.split('/')[3];
      if(req.method==='DELETE'&&path.match(/^\/api\/apitokens\/\d+$/)){
       store.run('UPDATE api_tokens SET revoked_at=? WHERE id=?',Date.now(),tokenId);
       store.audit('apitoken.revoke');
       return send(res,200,{ok:true});
      }
      throw fault(405,'method_not_allowed','Unsupported method.');
     }
     throw fault(404,'not_implemented','This operation is not connected yet.');
    }
    if(path.startsWith('/api/backup')||path.startsWith('/api/server/ops')){
     requireSession(req,'owner',true);
     const values=req.method==='GET'?Object.fromEntries(url.searchParams):await body(req,32*1024*1024);
     const backupDir=config.backupDirectory||'/var/backups/vps-manager';
     const backupJson=()=>{const raw=store.getSecret('backup.settings');try{return JSON.parse(raw||'{}');}catch{return {}}};
     const schedule=()=>{const raw=store.getSecret('backup.schedule');try{return JSON.parse(raw||'{}');}catch{return {}}};
     if(req.method==='POST'&&path==='/api/backup'){
      const includeWorkloads=values.includeWorkloads!==false;
      const extraFiles={};
      if(includeWorkloads){
       const storage=await workload.call('backup.volume',{kind:'storage'}).catch(error=>{throw fault(503,'backup_failed','Storage volume: '+error.message);});
       if(!storage.empty)extraFiles['workloads/storage.tgz']=Buffer.from(storage.content,'base64');
       for(const database of store.db.prepare('SELECT * FROM databases').all()){
        const password=store.getSecret('database.'+database.id);
        const dump=await workload.call('backup.dump',{engine:database.engine,name:database.name,password}).catch(error=>{throw fault(503,'backup_failed',database.engine+' '+database.name+': '+error.message);});
        extraFiles['workloads/db-'+database.engine+'-'+database.name+'.sql']=Buffer.from(dump.content,'base64');
       }
       for(const app of registry.listApplications()){
        const volume=await workload.call('backup.volume',{kind:'app',slug:app.slug}).catch(error=>{throw fault(503,'backup_failed','App '+app.slug+': '+error.message);});
        if(!volume.empty)extraFiles['workloads/app-'+app.slug+'.tgz']=Buffer.from(volume.content,'base64');
       }
       for(const domain of store.db.prepare('SELECT domain FROM mail_domains').all()){
        const volume=await workload.call('backup.volume',{kind:'mail',domain:domain.domain}).catch(error=>{throw fault(503,'backup_failed','Mail '+domain.domain+': '+error.message);});
        if(!volume.empty)extraFiles['workloads/mail-'+domain.domain+'.tgz']=Buffer.from(volume.content,'base64');
       }
      }
      mkdirSync(backupDir,{recursive:true,mode:0o700});
      const name='vpsm-'+new Date().toISOString().replace(/[:.]/g,'-')+'.vpsm';
      const result=createBackup({dataDirectory:config.dataDirectory,configPath:config.configPath||'/etc/vps-manager/config.json',output:join(backupDir,name),passphrase:String(values.passphrase||''),extraFiles});
      store.setSecret('backup.last',String(Date.now()));
      store.audit('backup.created');
      const offhost=schedule().offhost!==false&&store.getSecret('backup.offhost');
      if(offhost){await pushOffhost(join(backupDir,name)).catch(()=>{});}
      return send(res,201,{...result,workloadEntries:Object.keys(extraFiles)});
     }
     if(req.method==='GET'&&path==='/api/backup'){
      const files=existsSync(backupDir)?readdirSync(backupDir).filter(name=>name.endsWith('.vpsm')).map(name=>{
       const full=join(backupDir,name);
       return {name,size:statSync(full).size,created:statSync(full).mtimeMs};
      }).sort((a,b)=>b.created-a.created):[];
      const storedSchedule=schedule();
      const offhost=store.getSecret('backup.offhost');
      let destination=null;
      if(offhost){try{const parsed=JSON.parse(offhost);destination={host:parsed.host,user:parsed.user,path:parsed.path,port:parsed.port};}catch{}}
      return send(res,200,{files,lastBackupAt:Number(store.getSecret('backup.last')||0),schedule:storedSchedule,destination});
     }
     if(req.method==='POST'&&path==='/api/backup/verify'){
      const file=String(values.file||'');
      if(file.includes('..')||!file.endsWith('.vpsm'))throw fault(400,'invalid_backup','Choose a backup file from the list.');
      let result;
      try{result=verifyBackup({packagePath:join(backupDir,file),passphrase:String(values.passphrase||'')});}
      catch(error){
       const message=String(error.message||'');
       if(message.includes('passphrase is wrong')||message.includes('passphrase of at least'))throw fault(401,'backup_unauthorized',message);
       throw fault(400,'backup_invalid',message);
      }
      return send(res,200,{...result,workloadEntries:result.entries.filter(name=>name.startsWith('workloads/'))});
     }
     if(req.method==='POST'&&path==='/api/backup/prune'){
      const keep=Math.min(Math.max(Number(values.keep)||3,1),30);
      mkdirSync(backupDir,{recursive:true});
      const result=pruneBackups({directory:backupDir,keep});
      store.audit('backup.pruned');
      return send(res,200,result);
     }
     if(req.method==='PUT'&&path==='/api/backup/schedule'){
      const hour=Math.min(Math.max(Number(values.hour),0)||3,23);
      const keep=Math.min(Math.max(Number(values.keep)||3,1),30);
      const passphrase=String(values.passphrase||'');
      if(values.enabled!==false&&passphrase.length<12)throw fault(400,'weak_passphrase','Unattended backups need a stored passphrase of at least 12 characters (encrypted with the vault key).');
      store.setSecret('backup.schedule',JSON.stringify({enabled:values.enabled!==false,hour,keep,includeWorkloads:values.includeWorkloads!==false}));
      if(values.enabled!==false)store.setSecret('backup.passphrase',passphrase);
      store.audit('backup.schedule_updated');
      return send(res,200,{ok:true,schedule:{enabled:values.enabled!==false,hour,keep,includeWorkloads:values.includeWorkloads!==false}});
     }
     if(req.method==='PUT'&&path==='/api/backup/offhost'){
      const host=String(values.host||'').trim(),user=String(values.user||'').trim(),pathValue=String(values.path||'').trim();
      if(!/^[A-Za-z0-9._-]+$/.test(host)||!user||!pathValue)throw fault(400,'invalid_destination','Provide the off-host host, user and path.');
      const keyB64=String(values.keyB64||'');
      if(!keyB64)throw fault(400,'invalid_key','Provide the SSH private key for the off-host copy.');
      store.setSecret('backup.offhost',JSON.stringify({host,user,path:pathValue,port:Number(values.port)||22}));
      store.setSecret('backup.offhost.key',keyB64);
      store.audit('backup.offhost_configured');
      return send(res,200,{ok:true});
     }
     if(req.method==='POST'&&path==='/api/backup/offhost/test'){
      const files=existsSync(backupDir)?readdirSync(backupDir).filter(name=>name.endsWith('.vpsm')).sort():[];
      if(!files.length)throw fault(400,'no_backup','Create a backup before testing the off-host copy.');
      await pushOffhost(join(backupDir,files[files.length-1]));
      store.audit('backup.offhost_tested');
      return send(res,200,{ok:true,file:files[files.length-1]});
     }
     throw fault(404,'not_implemented','Unknown backup operation.');
    }
    if(path==='/api/server/history'||path==='/api/server/alerts'||path==='/api/server/benchmark'||path==='/api/server/logs/configure'||path==='/api/audit'||path==='/api/auth/sessions'||/^\/api\/auth\/sessions\//.test(path)){
     const values=req.method==='GET'?Object.fromEntries(url.searchParams):req.method==='DELETE'?{}:await body(req,1024*1024);
     if(req.method==='GET'&&path==='/api/server/history'){
      requireSession(req);
      return send(res,200,{samples:store.listSamples(120),benchmarks:store.listBenchmarks()});
     }
     if(req.method==='GET'&&path==='/api/server/alerts'){
      requireSession(req);
      await evaluateAlerts();
      return send(res,200,{alerts:store.listAlerts()});
     }
     if(req.method==='POST'&&path==='/api/server/benchmark'){
      requireSession(req,'owner',true);
      const result=await workload.call('benchmark',{concurrency:Number(values.concurrency)||4}).catch(error=>{throw fault(503,'benchmark_failed',error.message);});
      const id=store.recordBenchmark({hashingMBps:result.hashingMBps,concurrency:result.concurrency,rounds:result.concurrentRoundsMs});
      store.audit('server.benchmarked');
      return send(res,200,{id,hashingMBps:result.hashingMBps,concurrency:result.concurrency,rounds:result.concurrentRoundsMs});
     }
     if(req.method==='POST'&&path==='/api/server/logs/configure'){
      requireSession(req,'owner',true);
      const result=await workload.call('logs.configure',{journalMaxUse:String(values.journalMaxUse||'200M')}).catch(error=>{throw fault(503,'logs_failed',error.message);});
      store.audit('server.logs_configured');
      return send(res,200,{ok:true,paths:result});
     }
     if(req.method==='GET'&&path==='/api/audit'){
      requireSession(req,'owner',true);
      const verification=store.verifyAudit();
      return send(res,200,{verification,entries:store.db.prepare('SELECT id,event,at FROM audit ORDER BY id DESC LIMIT 100').all()});
     }
     if(req.method==='GET'&&path==='/api/auth/sessions'){
      const current=requireSession(req,'owner',true);
      return send(res,200,{sessions:store.listSessions().map(row=>({...row,digest:row.digest.slice(0,8)+'…',revocable:true,isCurrent:row.digest===current.digest}))});
     }
     if(req.method==='DELETE'&&/^\/api\/auth\/sessions\/[0-9a-f]{8}$/.test(path)){
      const current=requireSession(req,'owner',true);
      const prefix=path.split('/')[4];
      const match=store.listSessions().find(row=>row.digest.startsWith(prefix)&&row.kind==='owner');
      if(!match)throw fault(404,'unknown_session','That session is no longer active.');
      if(match.digest===current.digest)throw fault(400,'current_session','Sign out instead of revoking the session you are using.');
      store.run('DELETE FROM sessions WHERE digest=?',match.digest);
      store.audit('session.revoked');
      return send(res,200,{ok:true});
     }
     throw fault(404,'not_implemented','Unknown server operation.');
    }
    if(path.startsWith('/api/mail')||path.startsWith('/api/webmail')){
     const mailCookieName='__Host-vps_mail_session';
     const rawMailCookie=(req.headers.cookie||'').split(/;\s*/).find(entry=>entry.startsWith(mailCookieName+'='))?.split('=')[1];
     const safeName=value=>String(value||'').toLowerCase().replace(/\.{2,}/g,'_').replace(/[^a-z0-9._-]/g,'_');
     const mailDomainRecords=domain=>{
      const selector=domain.dkim_selector||'default';
      return [
       {type:'MX',host:domain.domain,value:'10 mail.'+domain.domain,note:'Publish at your DNS provider after reviewing existing MX records.'},
       {type:'TXT (SPF)',host:domain.domain,value:'v=spf1 mx -all',note:'Review all legitimate senders before publishing; add provider SPF includes if you also send from a mail service.'},
       {type:'TXT (DKIM)',host:selector+'._domainkey.'+domain.domain,value:domain.dkim_record||'(generate a DKIM key first)',note:'Publish the selector record created here.'},
       {type:'TXT (DMARC)',host:'_dmarc.'+domain.domain,value:'v=DMARC1; p=quarantine; rua=mailto:postmaster@'+domain.domain,note:'Start with p=none if you are still observing reports.'},
      ];
     };
     if(path.startsWith('/api/webmail/')){
      const values=req.method==='GET'?Object.fromEntries(url.searchParams):req.method==='DELETE'?{}:await body(req,52*1024*1024);
      const mailbox=rawMailCookie?store.mailSession(rawMailCookie):null;
      if(req.method==='POST'&&path==='/api/webmail/login'){
       if(!store.one('SELECT ready FROM settings WHERE id=1')?.ready)throw fault(503,'not_ready','Finish setup first.');
       if(!store.throttle('webmail:'+digest(req.headers['x-real-ip']||req.socket.remoteAddress||'local'),10))throw fault(429,'rate_limited','Wait a few minutes before trying again.');
       const address=String(values.address||'').trim().toLowerCase();
       const match=/^([a-z0-9._-]+)@([a-z0-9._-]+)$/.exec(address);
       if(!match)throw fault(400,'invalid_login','Enter your full mailbox address.');
       const row=store.db.prepare('SELECT m.id,m.local,d.domain FROM mailboxes m JOIN mail_domains d ON d.id=m.domain_id WHERE m.local=? AND d.domain=?').get(match[1],match[2]);
       const auth=await workload.call('mail',{action:'auth',domain:row?row.domain:match[2],local:row?row.local:match[1],password:String(values.password||'')}).catch(()=>({ok:false}));
       values.password='';
       if(!row||!auth.ok)throw fault(401,'invalid_login','The mailbox address or password is incorrect.');
       const session=store.createMailSession(row.id,address);
       res.setHeader('Set-Cookie',`${mailCookieName}=${session.raw}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(session.ttl/1000)}`);
       store.audit('webmail.signed_in');
       return send(res,200,{address,csrfToken:session.csrfToken});
      }
      if(req.method==='POST'&&path==='/api/webmail/logout'){
       store.dropMailSession(rawMailCookie);
       res.setHeader('Set-Cookie',`${mailCookieName}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`);
       return send(res,200,{ok:true});
      }
      if(!mailbox)throw fault(401,'authentication_required','Sign in to webmail first.');
      const identity=safeName(mailbox.address.split('@')[0]),domainName=safeName(mailbox.address.split('@')[1]);
      if(req.method==='GET'&&path==='/api/webmail/folders'){
       const result=await workload.call('mail',{action:'folders',domain:domainName,local:identity}).catch(error=>{throw fault(503,'mail_unavailable',error.message);});
       return send(res,200,{address:mailbox.address,folders:result.folders.map(folder=>folder.name)});
      }
      if(req.method==='GET'&&path==='/api/webmail/messages'){
       const result=await workload.call('mail',{action:'messages',domain:domainName,local:identity,folder:safeName(values.folder||'INBOX'),query:String(values.query||'').slice(0,200)}).catch(error=>{throw fault(503,'mail_unavailable',error.message);});
       return send(res,200,{messages:result.messages});
      }
      if(req.method==='GET'&&path==='/api/webmail/message'){
       const result=await workload.call('mail',{action:'message',domain:domainName,local:identity,folder:safeName(values.folder||'INBOX'),file:String(values.file||''),markRead:values.markRead!=='false'}).catch(error=>{throw fault(404,'unknown_message',error.message);});
       const parsed=parseMessage(result.raw);
       return send(res,200,{headers:{subject:parsed.headers.subject,from:parsed.headers.from,to:parsed.headers.to,date:parsed.headers.date,messageId:parsed.headers['message-id']},text:parsed.text,attachments:parsed.attachments.map(item=>({name:item.name,contentType:item.contentType,content:item.content}))});
      }
      if(req.method==='POST'&&path==='/api/webmail/send'){
       const to=String(values.to||'').trim();
       if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to))throw fault(400,'invalid_recipient','Enter a valid recipient address.');
       if(!config.smtp?.host)throw fault(503,'smtp_unconfigured','Configure the SMTP relay in the installer before sending.');
       const messageId=Date.now()+'.'+randomBytes(4).toString('hex');
       const result=await sendMail({host:config.smtp.host,port:config.smtp.port||587,auth:config.smtp.auth,user:config.smtp.user+':'+config.smtp.password,from:mailbox.address,to,subject:String(values.subject||''),text:String(values.text||''),attachments:(values.attachments||[]).map(item=>({name:String(item.name||'file'),contentType:item.contentType,content:Buffer.from(String(item.contentB64||''),'base64')})),headers:values.inReplyTo?{'In-Reply-To':values.inReplyTo,'References':values.inReplyTo}:{},messageId}).catch(error=>{throw fault(502,'send_failed','The mail server refused the message: '+error.message);});
       const composed=['From: '+mailbox.address,'To: '+to,'Subject: '+(values.subject||''),'Date: '+new Date().toUTCString(),'Message-ID: <'+messageId+'>','Content-Type: text/plain; charset=utf-8','',String(values.text||'')].join('\r\n')+'\r\n';
       await workload.call('mail',{action:'save',domain:domainName,local:identity,folder:'Sent',content:Buffer.from(composed).toString('base64')}).catch(()=>{});
       store.audit('webmail.sent');
       return send(res,200,{ok:true,messageId});
      }
      if(req.method==='POST'&&path==='/api/webmail/draft'){
       const composed=['From: '+mailbox.address,'To: '+(values.to||''),'Subject: '+(values.subject||''),'Date: '+new Date().toUTCString(),'Message-ID: <'+Date.now()+'.'+randomBytes(4).toString('hex')+'>','Content-Type: text/plain; charset=utf-8','',String(values.text||'')].join('\r\n')+'\r\n';
       const saved=await workload.call('mail',{action:'save',domain:domainName,local:identity,folder:'Drafts',content:Buffer.from(composed).toString('base64')}).catch(error=>{throw fault(503,'mail_unavailable',error.message);});
       return send(res,201,{ok:true,file:saved.file});
      }
      throw fault(404,'not_implemented','Unknown webmail operation.');
     }
     requireSession(req,'owner',true);
     const values=req.method==='GET'?Object.fromEntries(url.searchParams):req.method==='DELETE'?{}:await body(req,52*1024*1024);
     if(req.method==='GET'&&path==='/api/mail'){
      const domains=store.db.prepare('SELECT id,domain,mx_reviewed AS mxReviewed,dkim_selector AS dkimSelector,dkim_record AS dkimRecord,created_at AS createdAt FROM mail_domains ORDER BY id DESC').all();
      const mailboxes=store.db.prepare('SELECT m.id,m.domain_id AS domainId,m.local,m.quota_mb AS quotaMb,d.domain,m.created_at AS createdAt FROM mailboxes m JOIN mail_domains d ON d.id=m.domain_id ORDER BY m.id DESC').all();
      const forwarders=store.db.prepare('SELECT f.id,f.domain_id AS domainId,f.source,f.destination,d.domain FROM mail_forwarders f JOIN mail_domains d ON d.id=f.domain_id ORDER BY f.id DESC').all();
      const queue=await workload.call('mail',{action:'queue'}).catch(()=>({queue:[],empty:true}));
      return send(res,200,{domains,mailboxes,forwarders,queue:queue.queue,dns:domains.map(domain=>({domainId:domain.id,records:mailDomainRecords(domain)}))});
     }
     if(req.method==='POST'&&path==='/api/mail/domains'){
      const domain=String(values.domain||'').toLowerCase();
      if(!/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(domain))throw fault(400,'invalid_domain','Enter a valid domain.');
      if(values.mxReviewed!==true)throw fault(400,'mx_review_required','Review the existing MX records at your DNS provider and confirm before enabling mail for this domain.');
      const dkim=await workload.call('mail',{action:'dkim.generate',domain,selector:String(values.dkimSelector||'default')}).catch(error=>{throw fault(400,'dkim_failed',error.message);});
      const info=store.run('INSERT INTO mail_domains(domain,mx_reviewed,dkim_selector,dkim_record,created_at) VALUES(?,?,?,?,?)',domain,1,dkim.selector,dkim.txtRecord,Date.now());
      store.audit('mail.domain_enabled');
      return send(res,201,{id:info.lastInsertRowid,domain,dkimRecord:dkim.txtRecord,records:mailDomainRecords({domain,dkim_selector:dkim.selector,dkim_record:dkim.txtRecord})});
     }
     if(req.method==='POST'&&/^\/api\/mail\/domains\/\d+\/mailboxes$/.test(path)){
      const domainRow=store.db.prepare('SELECT * FROM mail_domains WHERE id=?').get(path.split('/')[4]);
      if(!domainRow)throw fault(404,'unknown_domain','Unknown mail domain.');
      const local=safeName(values.local);
      if(!local)throw fault(400,'invalid_mailbox','Enter a mailbox name.');
      const quotaMB=Math.min(Math.max(Number(values.quotaMB)||256,32),10240);
      const password=String(values.password||'');
      if(password.length<10)throw fault(400,'weak_password','Mailbox passwords must be at least 10 characters.');
      await workload.call('mail',{action:'mailbox.create',domain:domainRow.domain,local}).catch(error=>{throw fault(400,'mailbox_failed',error.message);});
      await workload.call('mail',{action:'password',domain:domainRow.domain,local,password}).catch(error=>{throw fault(400,'mailbox_failed',error.message);});
      await workload.call('mail',{action:'quota',domain:domainRow.domain,local,quotaMB}).catch(error=>{throw fault(400,'mailbox_failed',error.message);});
      const info=store.run('INSERT INTO mailboxes(domain_id,local,quota_mb,created_at) VALUES(?,?,?,?)',domainRow.id,local,quotaMB,Date.now());
      store.setSecret('mailbox.password.'+info.lastInsertRowid,password);
      store.audit('mail.mailbox_created');
      return send(res,201,{id:info.lastInsertRowid,address:local+'@'+domainRow.domain,quotaMB});
     }
     if(req.method==='POST'&&/^\/api\/mail\/mailboxes\/\d+\/password$/.test(path)){
      const mailbox=store.db.prepare('SELECT m.*,d.domain FROM mailboxes m JOIN mail_domains d ON d.id=m.domain_id WHERE m.id=?').get(path.split('/')[4]);
      if(!mailbox)throw fault(404,'unknown_mailbox','Unknown mailbox.');
      const password=String(values.password||'');
      if(password.length<10)throw fault(400,'weak_password','Mailbox passwords must be at least 10 characters.');
      await workload.call('mail',{action:'password',domain:mailbox.domain,local:mailbox.local,password}).catch(error=>{throw fault(400,'mailbox_failed',error.message);});
      store.setSecret('mailbox.password.'+mailbox.id,password);
      store.audit('mail.mailbox_password_reset');
      return send(res,200,{ok:true});
     }
     if(req.method==='POST'&&/^\/api\/mail\/mailboxes\/\d+\/restore$/.test(path)){
      const mailbox=store.db.prepare('SELECT m.*,d.domain FROM mailboxes m JOIN mail_domains d ON d.id=m.domain_id WHERE m.id=?').get(path.split('/')[4]);
      if(!mailbox)throw fault(404,'unknown_mailbox','Unknown mailbox.');
      await workload.call('mail',{action:'mailbox.create',domain:mailbox.domain,local:mailbox.local}).catch(error=>{throw fault(400,'mailbox_failed',error.message);});
      const result=await workload.call('mail',{action:'restore',domain:mailbox.domain,local:mailbox.local,content:String(values.contentB64||'')}).catch(error=>{throw fault(400,'restore_failed',error.message);});
      store.audit('mail.mailbox_restored');
      return send(res,200,{ok:true,files:result.files});
     }
     if(req.method==='POST'&&path==='/api/mail/forwarders'){
      const domainRow=store.db.prepare('SELECT * FROM mail_domains WHERE id=?').get(Number(values.domainId));
      if(!domainRow)throw fault(404,'unknown_domain','Unknown mail domain.');
      const source=safeName(values.source),destination=String(values.destination||'').trim().toLowerCase();
      if(!source||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destination))throw fault(400,'invalid_forwarder','Provide a local source and a full destination address.');
      if(source+'@'+domainRow.domain===destination)throw fault(400,'forwarder_loop','A forwarder cannot point at itself.');
      // Loop prevention: walk the forwarder graph from the new destination.
      const edges=store.db.prepare('SELECT f.source,d.domain AS domain,f.destination FROM mail_forwarders f JOIN mail_domains d ON d.id=f.domain_id').all();
      edges.push({source,domain:domainRow.domain,destination});
      const route=address=>{const match=/^([a-z0-9._-]+)@([a-z0-9._-]+)$/.exec(address);const edge=edges.find(item=>item.source===match?.[1]&&item.domain===match?.[2]);return edge?edge.destination:null;};
      let current=destination;
      for(let hop=0;hop<8;hop++){current=route(current);if(!current)break;if(current===source+'@'+domainRow.domain)throw fault(400,'forwarder_loop','That forwarder would create a delivery loop.');}
      const info=store.run('INSERT INTO mail_forwarders(domain_id,source,destination,created_at) VALUES(?,?,?,?)',domainRow.id,source,destination,Date.now());
      await workload.call('mail',{action:'alias.set',address:source+'@'+domainRow.domain,destination}).catch(()=>{});
      store.audit('mail.forwarder_created');
      return send(res,201,{id:info.lastInsertRowid});
     }
     const mailId=path.split('/')[4];
     if(req.method==='DELETE'&&/^\/api\/mail\/mailboxes\/\d+$/.test(path)){
      const mailbox=store.db.prepare('SELECT m.*,d.domain FROM mailboxes m JOIN mail_domains d ON d.id=m.domain_id WHERE m.id=?').get(mailId);
      if(!mailbox)throw fault(404,'unknown_mailbox','Unknown mailbox.');
      await workload.call('mail',{action:'mailbox.delete',domain:mailbox.domain,local:mailbox.local}).catch(()=>{});
      store.run('DELETE FROM mailboxes WHERE id=?',mailbox.id);
      store.setSecret('mailbox.password.'+mailbox.id,'');
      store.audit('mail.mailbox_deleted');
      return send(res,200,{ok:true});
     }
     if(req.method==='DELETE'&&/^\/api\/mail\/forwarders\/\d+$/.test(path)){
      const fwd=store.db.prepare('SELECT f.source,d.domain AS domain,f.destination FROM mail_forwarders f JOIN mail_domains d ON d.id=f.domain_id WHERE f.id=?').get(mailId);
      if(fwd)await workload.call('mail',{action:'alias.remove',address:fwd.source+'@'+fwd.domain}).catch(()=>{});
      store.run('DELETE FROM mail_forwarders WHERE id=?',mailId);
      return send(res,200,{ok:true});
     }
     if(req.method==='GET'&&/^\/api\/mail\/mailboxes\/\d+\/autorespond$/.test(path)){
      const mailbox=store.db.prepare('SELECT m.*,d.domain FROM mailboxes m JOIN mail_domains d ON d.id=m.domain_id WHERE m.id=?').get(path.split('/')[4]);
      if(!mailbox)throw fault(404,'unknown_mailbox','Unknown mailbox.');
      const state=await workload.call('mail',{action:'autorespond.read',domain:mailbox.domain,local:mailbox.local}).catch(()=>({enabled:false,message:''}));
      return send(res,200,{enabled:!!state.enabled,message:state.message||''});
     }
     if(req.method==='POST'&&/^\/api\/mail\/mailboxes\/\d+\/autorespond$/.test(path)){
      requireSession(req,'owner',true);
      const mailbox=store.db.prepare('SELECT m.*,d.domain FROM mailboxes m JOIN mail_domains d ON d.id=m.domain_id WHERE m.id=?').get(path.split('/')[4]);
      if(!mailbox)throw fault(404,'unknown_mailbox','Unknown mailbox.');
      const result=await workload.call('mail',{action:'autorespond',domain:mailbox.domain,local:mailbox.local,enable:values.enable!==false,subject:String(values.subject||'Out of office'),message:String(values.message||'')}).catch(error=>{throw fault(400,'autorespond_failed',error.message);});
      store.audit('mail.autorespond_changed');
      return send(res,200,{ok:true,enabled:!!result.enabled});
     }
     if(req.method==='DELETE'&&/^\/api\/mail\/domains\/\d+$/.test(path)){
      const domainRow=store.db.prepare('SELECT * FROM mail_domains WHERE id=?').get(mailId);
      if(!domainRow)throw fault(404,'unknown_domain','Unknown mail domain.');
      for(const mailbox of store.db.prepare('SELECT * FROM mailboxes WHERE domain_id=?').all(domainRow.id)){
       await workload.call('mail',{action:'mailbox.delete',domain:domainRow.domain,local:mailbox.local}).catch(()=>{});
      }
      await workload.call('mail',{action:'domain.remove',domain:domainRow.domain}).catch(()=>{});
      store.run('DELETE FROM mailboxes WHERE domain_id=?',domainRow.id);
      store.run('DELETE FROM mail_forwarders WHERE domain_id=?',domainRow.id);
      store.run('DELETE FROM mail_domains WHERE id=?',domainRow.id);
      store.audit('mail.domain_disabled');
      return send(res,200,{ok:true});
     }
     throw fault(404,'not_implemented','Unknown mail operation.');
    }
    throw fault(404,'not_implemented','This server operation is not connected yet.');
   }
   if(!['GET','HEAD'].includes(req.method))throw fault(405,'method_not_allowed','Method not allowed.');
   let decoded;try{decoded=decodeURIComponent(path);}catch{throw fault(400,'invalid_path','Invalid path.');}if(decoded.split('/').some(part=>part.startsWith('.')||part.includes('\\'))||decoded.includes('\0'))throw fault(404,'not_found','File not found.');
   const target=resolve(root,'.'+decoded);if(target!==root&&!target.startsWith(root+sep))throw fault(404,'not_found','File not found.');
   let file;try{file=realpathSync(target);if(!file.startsWith(root+sep)||!statSync(file).isFile()||!types[extname(file)])file=null;}catch{file=null;}
   if(!file){
    // SPA fallback: deep links and page refreshes serve the app shell; only
    // asset-like paths (with an extension or under /_app/) are real 404s.
    const looksLikeAsset=extname(decoded)!==''||decoded.startsWith('/_app/');
    if(looksLikeAsset||!['GET','HEAD'].includes(req.method))throw fault(404,'not_found','File not found.');
    res.setHeader('Content-Type','text/html; charset=utf-8');
    return res.end(req.method==='HEAD'?undefined:index);
   }
   if(path.startsWith('/_app/immutable/'))res.setHeader('Cache-Control','public,max-age=31536000,immutable');res.setHeader('Content-Type',types[extname(file)]);res.end(req.method==='HEAD'?undefined:readFileSync(file));
  }catch(error){if(!error.status)console.error('[control] internal error:',error&&error.stack||error);send(res,error.status||500,{code:error.code||'internal_error',message:error.status?error.message:'The request could not be completed.'});}
 });
 server.requestTimeout=15_000;server.headersTimeout=10_000;server.keepAliveTimeout=5000;
 const crashHandler=(kind)=>(error)=>{crashReport(kind,error);};
 try{process.on('uncaughtException',crashHandler('uncaughtException'));process.on('unhandledRejection',crashHandler('unhandledRejection'));}catch{}
 return {server,store,runJob,tickScheduler,announce:announceUpdate,digest:dailyDigest,crashReport,close:()=>new Promise(resolve=>{if(digestTimer)clearInterval(digestTimer);if(schedulerTimer)clearInterval(schedulerTimer);if(backupTimer)clearInterval(backupTimer);if(vacationTimer)clearInterval(vacationTimer);if(alertTimer)clearInterval(alertTimer);for(const timer of jobTimers.splice(0))clearTimeout(timer);server.close(()=>{try{store.close();}catch{}resolve();});})};
}
if(isDirectExecution(import.meta.url)){process.umask(0o077);const config=JSON.parse(readFileSync(process.env.VPS_MANAGER_CONFIG||'/etc/vps-manager/config.json','utf8'));const control=createControl(config);if(existsSync(config.controlSocket)){if(!lstatSync(config.controlSocket).isSocket())throw new Error('Control socket path is occupied.');unlinkSync(config.controlSocket);}control.server.listen(config.controlSocket,()=>chmodSync(config.controlSocket,0o660));for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>control.close().then(()=>process.exit(0)));}
