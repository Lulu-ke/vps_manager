import http from 'node:http';
import {readFileSync,statSync,realpathSync,existsSync,lstatSync,unlinkSync,chmodSync} from 'node:fs';
import {resolve,sep,extname,join,basename,dirname} from 'node:path';
import {isIP} from 'node:net';
import {domainToASCII} from 'node:url';
import {isDirectExecution} from './entrypoint.mjs';
import {createHash,createHmac,randomBytes} from 'node:crypto';
import {openStore,hashPassword,verifyPassword,equal,digest,token} from './store.mjs';
import {agentStatus} from './agent.mjs';
import {installBundle,listBundles} from './apps.mjs';
import {createSecurity} from './security.mjs';
import {createRegistry} from './registry.mjs';
import {inspectSources,planRecipe} from './recipes.mjs';
import {workloadCall} from './workload.mjs';
const cookieName='__Host-vps_session';
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.ico':'image/x-icon','.json':'application/json'};
export const ipOrigin=ip=>`https://${isIP(ip)===6?'['+ip+']':ip}`;
export function dashboardAddress(input,ip){if(!input||!['ip','domain'].includes(input.mode))throw new Error('Choose the server IP or a custom domain.');let domain=null;if(input.mode==='domain'){domain=domainToASCII(String(input.domain||'').trim().toLowerCase());if(domain.length>253||isIP(domain)||!domain.includes('.')||!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])$/.test(domain)||domain.split('.').some(label=>!label||label.length>63||label.startsWith('-')||label.endsWith('-')))throw new Error('Enter a hostname such as panel.example.com.');}return {mode:input.mode,serverIP:ip,activeURL:ipOrigin(ip),requestedDomain:domain,verification:domain?'pending_dns':'not_configured',problem:domain?'DNS and HTTPS must be verified before this address can be activated. IP access remains available.':null};}
function fault(status,code,message){return Object.assign(new Error(message),{status,code});}
function ownerValues(body){const name=String(body.name||'').trim(),email=String(body.email||'').trim().toLowerCase(),password=body.password;if(name.length<1||name.length>60||/[\x00-\x1f]/.test(name))throw fault(400,'invalid_owner','Enter your name.');if(email.length>254||!/^\S+@[^@\s]+\.[^@\s]+$/.test(email))throw fault(400,'invalid_owner','Enter a valid email address.');if(typeof password!=='string'||password.length<12||password.length>128||/[\x00-\x1f]/.test(password))throw fault(400,'invalid_password','Use a password between 12 and 128 characters without control characters.');return {name,email,password};}
export function createControl(config,{store=openStore(config.dataDirectory),transportTLS=true,agent=()=>agentStatus(config.agentSocket,readFileSync(config.agentKey))}={}){
 if(!isIP(config.serverIP))throw new Error('A valid server IP is required.');
 const security=createSecurity(store);
 const origin=ipOrigin(config.serverIP),root=realpathSync(config.staticDirectory),index=readFileSync(resolve(root,'index.html'));
 const hashes=[...index.toString().matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter(m=>!m[1].includes('src=')).map(m=>"'sha256-"+createHash('sha256').update(m[2]).digest('base64')+"'");
 const csp=`default-src 'self'; script-src 'self' ${hashes.join(' ')}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
 let hashing=false;const dummyPromise=hashPassword('unavailable-owner-account-password');
 const registry=createRegistry(store);
 const workload=config.workload||{call:(operation,payload)=>workloadCall(config.workloadSocket,readFileSync(config.workloadKey),operation,payload)};
 // Build queue: serialized on the host (a 1 vCPU target), durable rows survive restarts.
 const pending=[];let draining=false;
 function enqueueBuildJob(job){pending.push(job);drainQueue();}
 async function drainQueue(){
  if(draining)return;draining=true;
  try{
   while(pending.length){
    const job=pending.shift();
    let result=null;
    try{result=await workload.call(job.payload.repo?'build.github':'build.start',job.payload);}
    catch(error){result={ok:false,error:error.message};}
    const app=registry.finishBuild(job.jobId,result.ok!==false&&result.ok===true?true:false,result.ok===true?null:result.error||'The build did not complete.');
    if(!app||app.status!=='live')try{await syncApplicationNginx();}catch{}
    if(app&&app.kind==='static'&&result.ok)try{await syncApplicationNginx();}catch{}
   }
  }finally{draining=false;}
 }
 const workRoot=resolve(config.workDirectory||'/var/lib/vps-manager-work');
 async function syncApplicationNginx(){
  const servers=registry.listApplications().map(app=>({slug:app.slug,port:app.port,serverIP:config.serverIP,kind:app.kind,root:join(workRoot,app.slug,'current')}));
  await workload.call('nginx.sync',{servers,serverIP:config.serverIP});
 }
 for(const stale of store.db.prepare("SELECT job_id FROM builds WHERE state='queued'").all())registry.finishBuild(stale.job_id,false,'The service restarted before this build ran. Deploy again to retry.');
 function redact(slug,text){let output=String(text);try{for(const item of registry.getEnv(slug))if(item.value&&item.value.length>=4)output=output.split(item.value).join('••••••');}catch{}return output;}
 function originOf(app){return ipOrigin(config.serverIP)+':'+app.port;}
 function address(){const value=JSON.parse(store.one('SELECT address FROM settings WHERE id=1').address);return value.mode?value:dashboardAddress({mode:'ip'},config.serverIP);}
 function rawCookie(req){const match=(req.headers.cookie||'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(cookieName+'='));if(match.length!==1)return '';return match[0].slice(cookieName.length+1);}
 function setCookie(res,result){res.setHeader('Set-Cookie',`${cookieName}=${result.raw}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(result.ttl/1000)}`);}
 function send(res,status,value){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));}
 function requireSession(req,kind='owner',csrf=false){const raw=rawCookie(req),current=store.session(raw);if(!current||current.kind!==kind)throw fault(401,'authentication_required','Sign in to continue.');if(csrf&&!equal(req.headers['x-csrf-token'],current.csrfToken))throw fault(403,'invalid_csrf','Refresh this page and try again.');return {raw,...current};}
 async function body(req,limit=8192){if(!(req.headers['content-type']||'').toLowerCase().startsWith('application/json'))throw fault(415,'json_required','Send a JSON request.');let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>limit)throw fault(413,'request_too_large','The request is too large.');chunks.push(chunk);}try{const parsed=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error();return parsed;}catch{throw fault(400,'invalid_json','The request is not valid JSON.');}}
 async function passwordWork(fn){if(hashing)throw fault(429,'authentication_busy','Another sign-in is being checked. Try again shortly.');hashing=true;try{return await fn();}finally{hashing=false;}}
 const server=http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',csp);res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  try{
   const host=req.headers.host;if(host!==new URL(origin).host)throw fault(421,'invalid_host','This dashboard address is not active.');
   if(transportTLS&&req.headers['x-forwarded-proto']!=='https')throw fault(400,'https_required','Use HTTPS to open this server.');
   const url=new URL(req.url,origin),path=url.pathname;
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
    if(req.method!=='GET'&&req.headers.origin!==origin)throw fault(403,'invalid_origin','This request must come from your dashboard.');
    if(req.method==='GET'&&path==='/api/setup/status'){const settings=store.one('SELECT ready FROM settings WHERE id=1'),claim=store.one('SELECT consumed_at FROM claims WHERE id=1');return send(res,200,{state:settings.ready?'ready':store.owner()?'owner_created':claim?.consumed_at?'claimed':'unclaimed',serverIP:config.serverIP,https:transportTLS?'valid':'pending',mfaRequired:false});}
    if(req.method==='GET'&&path==='/api/auth/session'){const current=store.session(rawCookie(req)),owner=current?.kind==='owner'?store.owner():null;return send(res,200,{authenticated:!!owner,setup:current?.kind==='setup',mfaPending:current?.kind==='preauth',recovery:security.recoveryState(rawCookie(req)),csrfToken:current?.csrfToken||null,owner:owner?{name:owner.name,email:owner.email}:null,ready:!!store.one('SELECT ready FROM settings WHERE id=1').ready,serverIP:config.serverIP,name:config.name||'Portside',address:owner?address():null});}
    if(req.method==='POST'&&path==='/api/setup/claim'){if(!store.throttle('claim:'+digest(req.headers['x-real-ip']||req.socket.remoteAddress||'local'),10))throw fault(429,'rate_limited','Wait a few minutes before trying another claim.');const values=await body(req);if(typeof values.token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(values.token))throw fault(400,'invalid_claim','This claim link is invalid.');const result=store.consume(values.token);values.token='';if(!result)throw fault(409,'claim_unavailable','This claim expired, was already used, or the server already has an owner.');setCookie(res,result);return send(res,200,{next:'owner',expiresAt:result.expiresAt,csrfToken:result.csrfToken});}
    if(req.method==='POST'&&path==='/api/setup/owner'){const current=requireSession(req,'setup',true);const values=ownerValues(await body(req));const passwordHash=await passwordWork(()=>hashPassword(values.password));values.password='';const result=store.createOwner(current.raw,values,passwordHash);if(!result)throw fault(409,'owner_exists','Setup is no longer available. Sign in with the existing owner.');setCookie(res,result);return send(res,201,{next:'address',csrfToken:result.csrfToken});}
    if(req.method==='POST'&&path==='/api/auth/login'){if(!store.throttle('login:'+digest(req.headers['x-real-ip']||req.socket.remoteAddress||'local'),8))throw fault(429,'rate_limited','Wait a few minutes before trying to sign in again.');const values=await body(req);if(typeof values.password!=='string'||values.password.length>128)throw fault(400,'invalid_login','Enter your email and password.');const row=store.one('SELECT * FROM owners WHERE id=1');const valid=await passwordWork(()=>verifyPassword(values.password,row?.password_hash||'').then(async result=>{if(!row)await verifyPassword(values.password,await dummyPromise);return result;}));values.password='';if(!row||!equal(String(values.email||'').trim().toLowerCase(),row.email)||!valid)throw fault(401,'invalid_login','The email or password is incorrect.');const result=security.status().mfaEnabled?security.beginLogin():store.signIn();setCookie(res,result);return send(res,200,{csrfToken:result.csrfToken,next:result.kind==='preauth'?'mfa':store.one('SELECT ready FROM settings WHERE id=1').ready?'overview':'address'});}
    if(req.method==='POST'&&path==='/api/auth/logout'){const current=requireSession(req,'owner',true);store.run('DELETE FROM sessions WHERE digest=?',digest(current.raw));store.audit('session.revoked');res.setHeader('Set-Cookie',`${cookieName}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`);return send(res,200,{ok:true});}
    if((req.method==='POST'&&path==='/api/setup/address')||(req.method==='PUT'&&path==='/api/settings/dashboard-address')){requireSession(req,'owner',true);const values=await body(req);let requested;try{requested=dashboardAddress(values,config.serverIP);}catch(error){throw fault(400,'invalid_address',error.message);}store.run('UPDATE settings SET address=? WHERE id=1',JSON.stringify(requested));store.audit('dashboard.address_requested');return send(res,200,requested);}
    if(req.method==='GET'&&path==='/api/settings/dashboard-address'){requireSession(req);return send(res,200,address());}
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
    if(req.method==='POST'&&/^\/api\/applications\/[^/]+\/redeploy$/.test(path)){
     requireSession(req,'owner',true);
     const slug=decodeURIComponent(path.split('/')[3]),values=await body(req,64*1024*1024);
     const app=registry.application(slug);if(!app)throw fault(404,'unknown_application','No such application.');
     const sources=inspectSources(values.files||[]);
     const plan=planRecipe({framework:values.framework||app.framework,layout:sources.layout,packageJson:sources.packageJson,startCmd:values.startCmd,buildCmd:values.buildCmd,healthPath:values.healthPath,hasRequirements:!!sources.files['requirements.txt']});
     const job=registry.enqueueBuild(slug,'redeploy',plan.steps,plan.execStart);
     if(Array.isArray(values.env))for(const item of values.env.slice(0,64))registry.setEnv(slug,String(item.key||''),String(item.value??''));
     enqueueBuildJob({jobId:job.jobId,payload:{jobId:job.jobId,slug,revision:job.revision,recipe:plan.framework,kind:plan.kind,port:app.port,healthPath:plan.healthPath,steps:plan.steps,execStart:plan.execStart,env:registry.getEnv(slug),files:(values.files||[]).map(file=>({path:file.path,content:file.content}))}});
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
     const roots=[{id:'apps',label:'Application files',path:workRootPath},{id:'storage',label:'Persistent storage',path:resolve('/srv/vps-manager-storage')}];
     if(req.method==='GET'&&path==='/api/files/roots')return send(res,200,{roots:roots.map(item=>({id:item.id,label:item.label}))});
     const values=req.method==='GET'?Object.fromEntries(url.searchParams):await body(req,4*1024*1024);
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
     if(req.method==='POST'&&path==='/api/files/op'){
      const result=await workload.call('files',{action:String(values.action||''),root:chosen.path,path:String(values.path||''),to:values.to,content:values.content}).catch(error=>{throw fault(400,'file_operation_failed',error.message);});
      store.audit('files.operation');
      return send(res,200,result);
     }
     throw fault(404,'not_implemented','This file operation is not connected yet.');
    }
    if(path==='/api/databases'||path.match(/^\/api\/databases\/\d+$/)){
     requireSession(req,'owner',true);
     const values=req.method==='GET'?Object.fromEntries(url.searchParams):req.method==='DELETE'?{}:await body(req);
     if(req.method==='GET'){
      const rows=store.db.prepare('SELECT id,engine,name,user,created_at AS createdAt FROM databases ORDER BY id DESC').all();
      return send(res,200,{databases:rows.map(row=>({...row,passwordSet:Boolean(store.getSecret('database.'+row.id))}))});
     }
     if(req.method==='POST'){
      const engine=String(values.engine||'');
      const name=String(values.name||'').toLowerCase();
      const user='u'+name.slice(0,57)+'_'+randomBytes(2).toString('hex');
      const password=randomBytes(18).toString('base64url');
      const result=await workload.call('databases',{engine,name,user,password,action:'create'}).catch(error=>{throw fault(400,'database_failed',error.message);});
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
    throw fault(404,'not_implemented','This server operation is not connected yet.');
   }
   if(!['GET','HEAD'].includes(req.method))throw fault(405,'method_not_allowed','Method not allowed.');
   let decoded;try{decoded=decodeURIComponent(path);}catch{throw fault(400,'invalid_path','Invalid path.');}if(decoded.split('/').some(part=>part.startsWith('.')||part.includes('\\'))||decoded.includes('\0'))throw fault(404,'not_found','File not found.');
   const target=resolve(root,'.'+decoded);if(target!==root&&!target.startsWith(root+sep))throw fault(404,'not_found','File not found.');
   let file;try{file=realpathSync(target);if(!file.startsWith(root+sep)||!statSync(file).isFile()||!types[extname(file)])file=null;}catch{file=null;}
   if(!file){if(path!=='/'&&path!=='/index.html')throw fault(404,'not_found','File not found.');res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(req.method==='HEAD'?undefined:index);}
   if(path.startsWith('/_app/immutable/'))res.setHeader('Cache-Control','public,max-age=31536000,immutable');res.setHeader('Content-Type',types[extname(file)]);res.end(req.method==='HEAD'?undefined:readFileSync(file));
  }catch(error){if(!error.status)console.error('[control] internal error:',error&&error.stack||error);send(res,error.status||500,{code:error.code||'internal_error',message:error.status?error.message:'The request could not be completed.'});}
 });
 server.requestTimeout=15_000;server.headersTimeout=10_000;server.keepAliveTimeout=5000;
 return {server,store,close:()=>new Promise(resolve=>server.close(()=>{store.close();resolve();}))};
}
if(isDirectExecution(import.meta.url)){process.umask(0o077);const config=JSON.parse(readFileSync(process.env.VPS_MANAGER_CONFIG||'/etc/vps-manager/config.json','utf8'));const control=createControl(config);if(existsSync(config.controlSocket)){if(!lstatSync(config.controlSocket).isSocket())throw new Error('Control socket path is occupied.');unlinkSync(config.controlSocket);}control.server.listen(config.controlSocket,()=>chmodSync(config.controlSocket,0o660));for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>control.close().then(()=>process.exit(0)));}
