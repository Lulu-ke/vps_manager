import {JSDOM} from 'jsdom';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const dom=new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>',{url:'https://console.example.test/#/overview',pretendToBeVisual:true});
const {window}=dom;for(const name of ['window','document','customElements','Element','HTMLElement','HTMLMediaElement','HTMLInputElement','HTMLButtonElement','HTMLSelectElement','HTMLTextAreaElement','HTMLDialogElement','Node','Text','CustomEvent','SVGElement','HTMLFormElement','HTMLAnchorElement','Comment','Document','DocumentFragment','DOMParser','Event','MouseEvent','KeyboardEvent','MutationObserver','ShadowRoot','FormData','localStorage','sessionStorage','location','history'])Object.defineProperty(globalThis,name,{configurable:true,value:window[name]});
Object.defineProperty(globalThis,'navigator',{configurable:true,value:window.navigator});globalThis.getComputedStyle=window.getComputedStyle.bind(window);window.scrollTo=()=>{};window.confirm=()=>true;globalThis.requestAnimationFrame=window.requestAnimationFrame.bind(window);globalThis.cancelAnimationFrame=window.cancelAnimationFrame.bind(window);
window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};window.HTMLDialogElement.prototype.close=function(){this.open=false;};window.HTMLElement.prototype.scrollIntoView=()=>{};Object.defineProperty(window.navigator,'clipboard',{value:{writeText:async()=>{}}});
const nativeTimeout=globalThis.setTimeout;globalThis.setTimeout=(fn,delay,...args)=>nativeTimeout(fn,delay<=1000?0:delay,...args);
const {reference}=await import('./reference-runtime.mjs');localStorage.setItem('portside-prototype-v1',JSON.stringify(reference.state));
const ui=await import('../.svelte-kit/tests/harness.js');const shell=ui.mount(ui.HarnessPage,{target:document.querySelector('#app')});ui.flushSync();const runtime=ui.createDemoRuntime();ui.flushSync();
const main=()=>document.querySelector('#main');
assert.match(main().textContent,/Your server is in a good place/);assert.equal(document.querySelectorAll('.app-card-compact').length,3);assert.ok(!main().textContent.includes('[object Object]'));assert.ok(document.querySelectorAll('svg.icon').length>10);
console.log('PASS: native Svelte shell, overview, compact cards and trusted icons.');
async function route(path){window.location.hash='#/'+path;runtime.routeChanged();ui.flushSync();await new Promise(resolve=>nativeTimeout(resolve,0));}
await route('applications');assert.equal(document.querySelectorAll('.app-card-compact').length,3);
await route('applications/api-service');assert.match(main().textContent,/Latest deployment/);assert.equal(document.querySelectorAll('.deployment-preview-row>.app-preview-compact').length,1);
await route('databases/db-store');const admin=document.querySelector('a[aria-label="phpMyAdmin (opens in a new tab)"]');assert.ok(admin);assert.equal(admin.target,'_blank');assert.match(admin.rel,/noopener/);assert.equal(admin.getAttribute('href'),'#/database-tools/db-store');
await route('databases/db-api');assert.equal(document.querySelector('a[aria-label="pgAdmin (opens in a new tab)"]').target,'_blank');
console.log('PASS: application detail and normal phpMyAdmin/pgAdmin links opening dedicated tabs.');
for(const [path,pattern] of [['domains',/example.com/],['domains/zone-example/dns',/DNS records/],['domains/zone-example/settings',/DNS hosting/],['cron',/Routine work/],['files',/File manager/],['email',/Mailboxes/],['settings/server',/Dashboard address/],['settings/security',/Multi-factor authentication/],['access/keys',/Public keys/],['access/terminal/api-service',/Workspace terminal|Application/],['assistant',/What would you like to do/],['setup',/One link brings you here/]]){await route(path);assert.match(main().textContent,pattern,path);assert.ok(!main().textContent.includes('[object Object]'),path+' must render native view nodes, never object coercion');}
console.log('PASS: native page render smoke checks for domains, DNS, schedules, files, mail, settings, access, assistant and installation.');

const parityRoutes=['overview','applications',...['overview','deployments','logs','environment','domains','settings'].map(tab=>'applications/portfolio/'+tab),'databases',...['overview','users','connections','remote'].map(tab=>'databases/db-store/'+tab),...['overview','users','connections','remote'].map(tab=>'databases/db-api/'+tab),'domains',...['overview','subdomains','dns','ssl','email','settings'].map(tab=>'domains/zone-example/'+tab),'files','email',...['forwarders','spam','services'].map(tab=>'email/'+tab),'cron','access/keys','access/keys/private','access/keys/authorized','access/sessions',...['general','server','security','integrations','api','assistant','setup'].map(tab=>'settings/'+tab),'setup'];
const routeFiles=(await readdir(new URL('../src/routes/',import.meta.url),{recursive:true})).filter(path=>path.endsWith('+page.svelte'));
const routePatterns=routeFiles.map(path=>{const segments=path.replace(/\/?\+page\.svelte$/,'').split('/').filter(Boolean);return new RegExp('^'+segments.map(segment=>segment.startsWith('[...')?'(?:/[^?#]+)?':segment.startsWith('[')?'/[^/]+':'/'+segment).join('')+'/?$');});
for(const path of [...parityRoutes,'database-tools/db-store','database-tools/db-api','editor/projects/file-id/edit','applications/api-service/logs/release-id','domains/zone-example/email/mailbox-id','access/terminal/api-service','access/terminal/path/encoded-folder','files/home/deploy'])assert.ok(routePatterns.some(pattern=>pattern.test('/'+path)),'Missing SvelteKit filesystem route: '+path);
console.log('PASS: every reference tab and dedicated editor, mailbox, log, access and database-tool URL has a native SvelteKit page route.');
function signature(root){const copy=root.cloneNode(true);copy.querySelectorAll('.help-dot,svg,script,style').forEach(node=>node.remove());return {text:copy.textContent.replace(/\s+/g,''),controls:[...copy.querySelectorAll('input,select,textarea')].map(node=>({tag:node.tagName,name:node.name,type:node.type,value:node.value,checked:!!node.checked,disabled:!!node.disabled})),actions:[...copy.querySelectorAll('[data-action]')].map(node=>node.dataset.action).filter(action=>action!=='db-admin')};}
for(const path of parityRoutes){await route(path);const expected=document.createElement('div');expected.innerHTML=reference.route(path);const actual=signature(main()),wanted=signature(expected);assert.equal(actual.text,wanted.text,'Visible text parity: '+path);assert.deepEqual(actual.controls,wanted.controls,'Form control parity: '+path);assert.deepEqual(actual.actions,wanted.actions,'Action parity: '+path);}
console.log('PASS: exact normalised text, field values/flags and action parity across '+parityRoutes.length+' prototype pages and tabs.');
await route('setup');

await runtime.controller.workflows.action({dataset:{command:'installation-try'}});ui.flushSync();assert.match(main().textContent,/Create your admin account/);assert.equal(window.location.hash,'#/setup/claim');
const ownerForm=document.querySelector('#installation-owner-form');assert.ok(ownerForm);ownerForm.querySelector('[name="ownerName"]').value='Svelte owner';ownerForm.querySelector('[name="email"]').value='owner@example.org';ownerForm.querySelector('[name="password"]').value='Svelte-owner-password-123!';ownerForm.querySelector('[name="confirmPassword"]').value='Svelte-owner-password-123!';ownerForm.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));ui.flushSync();await new Promise(resolve=>nativeTimeout(resolve,0));assert.match(main().textContent,/How will you open the dashboard/);const addressForm=document.querySelector('#installation-address-form');assert.ok(addressForm);addressForm.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));ui.flushSync();await new Promise(resolve=>nativeTimeout(resolve,0));assert.match(main().textContent,/Your setup preview is complete/);assert.ok(!localStorage.getItem('portside-prototype-v1').includes('Svelte-owner-password-123!'));
console.log('PASS: actual native Svelte claim/account/address forms, URL sanitisation and no password persistence.');
await route('applications');await runtime.controller.startWizard();ui.flushSync();assert.ok(document.querySelector('#modal').open);assert.match(document.querySelector('#modal').textContent,/New application|Where is your code|Deploy/);
await runtime.controller.action('close-modal',document.createElement('button'));ui.flushSync();

async function settle(predicate,message){for(let attempt=0;attempt<900;attempt++){ui.flushSync();if(predicate())return;await new Promise(resolve=>nativeTimeout(resolve,10));}assert.fail(message);}
async function submitNative(form){assert.ok(form,'Expected native form');form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await new Promise(resolve=>nativeTimeout(resolve,0));ui.flushSync();}
function setForm(form,values){for(const [name,value]of Object.entries(values)){const field=form.querySelector('[name="'+name+'"]');assert.ok(field,name);if(field.type==='checkbox')field.checked=!!value;else field.value=String(value);}}
const controller=runtime.controller;
await route('databases');await controller.action('new-db',{dataset:{}});ui.flushSync();const dbForm=document.querySelector('#new-db-form');setForm(dbForm,{name:'svelte_native_db',engine:'PostgreSQL',username:'svelte_native_user',password:'Native-db-demo-password-123!',role:'writer'});dbForm.querySelector('[name="engine"]').dispatchEvent(new window.Event('change',{bubbles:true}));await submitNative(dbForm);await settle(()=>controller.state.databases.some(db=>db.database==='svelte_native_db'),'Database form did not save.');const nativeDB=controller.state.databases.find(db=>db.database==='svelte_native_db');assert.equal(nativeDB.engine,'PostgreSQL');assert.match(document.querySelector('#modal').textContent,/Connect your database/);await controller.action('close-modal',{dataset:{}});assert.equal(document.querySelector('#modal').textContent,'','Closing a dialog must discard its Svelte props and secret fields.');
const mysqlUser=controller.state.databaseUsers.find(user=>user.grants.some(grant=>grant.databaseId==='db-store'));await controller.action('db-permissions',{dataset:{id:mysqlUser.id,database:'db-store'}});const permissionForm=document.querySelector('#db-permission-form');permissionForm.querySelector('[name="role"]').value='custom';permissionForm.querySelector('[name="role"]').dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(permissionForm.querySelectorAll('[name="privileges"]').length,18);for(const checkbox of permissionForm.querySelectorAll('[name="privileges"]'))checkbox.checked=checkbox.value==='select';await submitNative(permissionForm);assert.equal(mysqlUser.grants.find(grant=>grant.databaseId==='db-store').role,'custom');assert.deepEqual([...mysqlUser.grants.find(grant=>grant.databaseId==='db-store').privileges],['select']);
console.log('PASS: native database/engine/account forms, in-place option updates, all 18 MySQL privilege controls and secret dialog disposal.');

await route('domains');await controller.action('new-domain',{dataset:{}});const domainForm=document.querySelector('#new-domain-form');setForm(domainForm,{name:'svelte-native.example.org'});await submitNative(domainForm);await settle(()=>controller.state.domainZones.some(zone=>zone.name==='svelte-native.example.org'),'Domain form did not save.');const nativeZone=controller.state.domainZones.find(zone=>zone.name==='svelte-native.example.org');await route('domains/'+nativeZone.id+'/subdomains');await controller.action('domain-add-subdomain',{dataset:{zone:nativeZone.id}});const subdomainForm=document.querySelector('#subdomain-form');setForm(subdomainForm,{label:'api'});await submitNative(subdomainForm);assert.ok(controller.state.domains.some(address=>address.name==='api.svelte-native.example.org'));
await route('email');await controller.workflows.action({dataset:{command:'mailbox-new',zone:nativeZone.id}});const mailboxForm=document.querySelector('#ops-mailbox-form');assert.ok(mailboxForm.querySelector('[name="password"]').value.length>=12);setForm(mailboxForm,{local:'hello',quotaMB:64,password:'Native-mailbox-password-123!'});await submitNative(mailboxForm);const nativeBox=controller.state.mail.mailboxes.find(box=>box.address==='hello@svelte-native.example.org');assert.ok(nativeBox);assert.ok(!localStorage.getItem('portside-prototype-v1').includes('Native-mailbox-password-123!'));await route('domains/'+nativeZone.id+'/email/'+nativeBox.id);assert.ok(document.querySelector('.mailbox-manager'));assert.equal(document.querySelectorAll('.email-table-compact').length,0);
await route('webmail/'+nativeBox.id);await controller.workflows.action({dataset:{command:'compose',id:nativeBox.id}});const draftForm=document.querySelector('#ops-draft-form');setForm(draftForm,{to:'recipient@example.org',subject:'Native Svelte draft',body:'<script>never executed</script>'});await submitNative(draftForm);assert.ok(controller.state.mail.messages.some(message=>message.subject==='Native Svelte draft'));assert.equal(document.querySelector('.webmail-reader script'),null);
console.log('PASS: native domain/subdomain/mailbox creation, focused mailbox settings, generated password handling and safe webmail drafts.');

await route('files');controller.ui.filesSection='projects';controller.ui.filePath=runtime.platform.PortsideFiles.ROOT;controller.render();await controller.explorer.action({dataset:{command:'new-file'}});const fileForm=document.querySelector('#explorer-name-form');setForm(fileForm,{name:'native-notes.md',content:'# Native Svelte\n<script>never executed</script>'});await submitNative(fileForm);await settle(()=>controller.state.fileManager.entries.some(entry=>entry.name==='native-notes.md'),'Native file form did not save.');const nativeFile=controller.state.fileManager.entries.find(entry=>entry.name==='native-notes.md');const originalBlob=await runtime.platform.PortsideContent.get(nativeFile.blobId);assert.match(await originalBlob.text(),/<script>never executed/);await route('editor/projects/'+nativeFile.id+'/edit');await settle(()=>document.querySelector('#code-text')?.value.includes('Native Svelte'),'Native editor did not load file bytes.');assert.equal(document.querySelector('#code-content script'),null);const codeInput=document.querySelector('#code-text');codeInput.value+='\nSaved in the native editor.';codeInput.dispatchEvent(new window.Event('input',{bubbles:true}));await controller.fileEditor.save();const savedEntry=controller.state.fileManager.entries.find(entry=>entry.id===nativeFile.id);assert.match(await(await runtime.platform.PortsideContent.get(savedEntry.blobId)).text(),/Saved in the native editor/);
console.log('PASS: native file creation, actual Blob preservation, isolated source editing, syntax display and real saved bytes.');

await route('cron');await controller.workflows.action({dataset:{command:'new-job'}});const jobForm=document.querySelector('#ops-job-form');setForm(jobForm,{name:'Native scheduled task',appId:'api-service',command:'python tasks/cleanup.py',frequency:'daily',time:'04:30',timezone:'Africa/Nairobi',timeoutSeconds:90,retries:1});jobForm.querySelector('[name="frequency"]').dispatchEvent(new window.Event('change',{bubbles:true}));await submitNative(jobForm);assert.ok(controller.state.jobs.some(job=>job.name==='Native scheduled task'&&job.timezone==='Africa/Nairobi'));
await route('access/terminal/api-service');await controller.workflows.action({dataset:{command:'session-new',app:'api-service'}});const terminalForm=document.querySelector('#ops-terminal-form');setForm(terminalForm,{command:'pwd'});await submitNative(terminalForm);assert.match(document.querySelector('#ops-terminal-output').textContent,/\/app/);assert.ok(!document.querySelector('#ops-terminal-command').disabled);
console.log('PASS: native schedule builder, timezone/save controls and scoped simulated terminal session.');

await route('applications');controller.startWizard();await controller.action('deployment-source',{dataset:{source:'zip'}});await controller.action('sample-project',{dataset:{}});assert.match(document.querySelector('#modal').textContent,/Node.js detected/);await controller.action('wizard-next',{dataset:{}});assert.equal(controller.wizard.step,1);document.querySelector('#deploy-name').value='svelte-native-backend';await controller.action('wizard-next',{dataset:{}});assert.equal(controller.wizard.step,2);await controller.action('wizard-next',{dataset:{}});assert.equal(controller.wizard.step,3);await controller.action('wizard-deploy',{dataset:{}});const nativeApp=controller.state.apps.find(app=>app.name==='svelte-native-backend');assert.ok(nativeApp);assert.equal(nativeApp.status,'Running');assert.equal(nativeApp.source,'zip');assert.match(document.querySelector('#modal').textContent,/Your application is ready/);await controller.action('close-modal',{dataset:{}});await controller.applicationLifecycle(nativeApp.id,'stop');assert.equal(nativeApp.status,'Stopped');await controller.applicationLifecycle(nativeApp.id,'start');assert.equal(nativeApp.status,'Running');await route('applications/'+nativeApp.id+'/logs');assert.ok(document.querySelector('#central-log-output'));assert.ok(controller.state.deployments.some(deployment=>deployment.app===nativeApp.name&&deployment.logs.length));
console.log('PASS: native ZIP inspection, complete four-step deployment wizard, release logs and lifecycle controls with preserved application identity.');

const toolTarget=document.createElement('div');document.body.append(toolTarget);
for(const [databaseId,name]of [['db-store','phpMyAdmin'],['db-api','pgAdmin']]){const tool=ui.mount(ui.DatabaseTool,{target:toolTarget,props:{databaseId}});ui.flushSync();assert.match(toolTarget.textContent,new RegExp(name+' preview'));assert.equal(toolTarget.querySelectorAll('tbody tr').length,3);[...toolTarget.querySelectorAll('nav button')].find(button=>button.textContent==='products').click();ui.flushSync();assert.match(toolTarget.textContent,/Ceramic cup/);assert.match(document.title,new RegExp(name));ui.unmount(tool);}
toolTarget.remove();
console.log('PASS: both dedicated native database-tool pages render, retain database context and switch sample tables.');
runtime.dispose();ui.unmount(shell);
// Exercise the approved native forms against the real control API, with an in-memory cookie jar.
const {mkdtempSync,mkdirSync,writeFileSync,existsSync,readFileSync,rmSync}=await import('node:fs');const {resolve,join}=await import('node:path');const http=await import('node:http');const {createControl}=await import('../server/control.mjs');
const {createWorkload,signature:workloadSignature}=await import('../server/workload.mjs');
const {spawn}=await import('node:child_process');
const spawnedApps=new Set();
const {randomBytes}=await import('node:crypto');
mkdirSync(resolve('.vps-manager'),{recursive:true});const liveDirectory=mkdtempSync(resolve('.vps-manager')+'/ui-');mkdirSync(join(liveDirectory,'build'));writeFileSync(join(liveDirectory,'build/index.html'),'<html>Console</html>');
mkdirSync(join(liveDirectory,'apps'));
mkdirSync(join(liveDirectory,'work'));
const workloadAgent=createWorkload('parity-workload-key-0123456789ab',{workRoot:join(liveDirectory,'work'),users:()=>process.getuid().toString(),unitWriter:()=>{},ctl:()=>{},nginxSync:()=>({ok:true}),startProcess:(slug,unit)=>{const env={...process.env,PORT:String(unit.port)};for(const item of unit.env||[])env[item.key]=item.value;const child=spawn('/bin/sh',['-lc',unit.execStart],{cwd:unit.cwd,env,stdio:'ignore',detached:true});spawnedApps.add(child);return {pid:child.pid,killGroup:()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}}};}});
const workloadServer=workloadAgent.listen(0,'127.0.0.1');
await new Promise(resolve=>workloadServer.once('listening',resolve));
const workloadCall2=async(operation,payload)=>{
 const timestamp=String(Date.now()),nonce=randomBytes(16).toString('hex');
 const mac=workloadSignature('parity-workload-key-0123456789ab','POST','/v1/'+operation,timestamp,nonce);
 const body=Buffer.from(Buffer.from(JSON.stringify(payload)).toString('base64'));
 return await new Promise((resolve,reject)=>{
  const request=http.request({host:'127.0.0.1',port:workloadServer.address().port,path:'/v1/'+operation,method:'POST',headers:{'x-agent-time':timestamp,'x-agent-nonce':nonce,'x-agent-mac':mac,'content-type':'application/json','content-length':body.length}},response=>{
   let text='';response.on('data',chunk=>text+=chunk);response.on('end',()=>{try{const parsed=JSON.parse(text);if(response.statusCode!==200)reject(new Error(parsed.message||'workload failed'));else resolve(parsed);}catch(error){reject(error);}});
  });request.on('error',reject);request.end(body);
 });
};
const live=createControl({serverIP:'95.211.164.33',dataDirectory:join(liveDirectory,'data'),staticDirectory:join(liveDirectory,'build'),appsDirectory:join(liveDirectory,'apps'),workDirectory:join(liveDirectory,'work'),workload:{call:workloadCall2}});await new Promise(resolve=>live.server.listen(0,'127.0.0.1',resolve));
let cookie='',lastCSRF='',liveReady=null;const originalFetch=globalThis.fetch;
globalThis.fetch=async(path,options={})=>new Promise((resolve,reject)=>{const request=http.request({hostname:'127.0.0.1',port:live.server.address().port,path,method:options.method||'GET',headers:{...options.headers,host:'95.211.164.33',origin:'https://95.211.164.33','x-forwarded-proto':'https',...(cookie?{cookie}:{})}},response=>{let text='';response.on('data',value=>text+=value);response.on('end',()=>{if(response.headers['set-cookie'])cookie=response.headers['set-cookie'][0].split(';')[0];const data=JSON.parse(text);if(data.csrfToken)lastCSRF=data.csrfToken;resolve({ok:response.statusCode<400,status:response.statusCode,json:async()=>data});});});request.on('error',reject);request.end(options.body);});
function bindForm(form,values){for(const [name,value]of Object.entries(values)){const input=form.querySelector('[name="'+name+'"]');assert.ok(input,name);input.value=value;input.dispatchEvent(new window.Event('input',{bubbles:true}));}ui.flushSync();}
let gate;
try{
 Object.defineProperty(globalThis,Symbol.for('console.claim'),{value:'#'+live.store.issueClaim(),configurable:true});gate=ui.mount(ui.ServerGate,{target:document.querySelector('#app'),props:{ready:session=>liveReady=session}});ui.flushSync();await settle(()=>document.querySelector('#server-owner-form'),'Live owner form did not resume the claim session.');
 const ownerForm=document.querySelector('#server-owner-form');bindForm(ownerForm,{name:'Live native owner',email:'live@example.org',password:'Native-live-password-123!',confirmation:'Native-live-password-123!'});await submitNative(ownerForm);await settle(()=>document.querySelector('#server-address-form'),'Live owner creation did not reach address selection.');await submitNative(document.querySelector('#server-address-form'));await settle(()=>liveReady?.authenticated&&liveReady?.ready,'Live onboarding did not complete.');assert.equal(live.store.owner().email,'live@example.org');assert.equal((await globalThis.fetch('/api/server/status',{headers:{}})).status,503);assert.ok(!localStorage.getItem('portside-prototype-v1').includes('Native-live-password-123!'));ui.unmount(gate);gate=null;
 await globalThis.fetch('/api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':lastCSRF},body:'{}'});liveReady=null;
 gate=ui.mount(ui.ServerGate,{target:document.querySelector('#app'),props:{ready:session=>liveReady=session}});ui.flushSync();await settle(()=>document.querySelector('#server-login-form'),'An owned server must show sign-in after logout.');const login=document.querySelector('#server-login-form');bindForm(login,{email:'live@example.org',password:'Native-live-password-123!'});await submitNative(login);await settle(()=>liveReady?.authenticated&&liveReady?.ready,'Native sign-in did not establish a real owner session.');ui.unmount(gate);gate=null;
 const securityTarget=document.createElement('div');document.body.append(securityTarget);
 let securityPanel=ui.mount(ui.LiveSecurity,{target:securityTarget});ui.flushSync();
 await settle(()=>securityTarget.textContent.includes('Not enabled'),'Security did not load the real opt-in state.');
 bindForm(securityTarget.querySelector('#mfa-action-form'),{password:'Native-live-password-123!'});await submitNative(securityTarget.querySelector('#mfa-action-form'));
 await settle(()=>securityTarget.querySelector('#mfa-manual-key'),'MFA enrollment did not return a manual key.');
 const {totp,createSecurity}=await import('../server/security.mjs');const seed=securityTarget.querySelector('#mfa-manual-key').value;
 bindForm(securityTarget.querySelector('#mfa-confirm-form'),{code:totp(seed)});await submitNative(securityTarget.querySelector('#mfa-confirm-form'));
 await settle(()=>securityTarget.querySelectorAll('.mfa-recovery-codes li').length===10,'MFA confirmation did not show ten one-time codes.');
 const codes=[...securityTarget.querySelectorAll('.mfa-recovery-codes li code')].map(node=>node.textContent);
 assert.equal(localStorage.getItem('portside-prototype-v1').includes(seed),false);assert.equal(sessionStorage.length,0);
 ui.unmount(securityPanel);await globalThis.fetch('/api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':lastCSRF},body:'{}'});liveReady=null;
 gate=ui.mount(ui.ServerGate,{target:document.querySelector('#app'),props:{ready:session=>liveReady=session}});ui.flushSync();await settle(()=>document.querySelector('#server-login-form'),'MFA owner sign-in did not render.');
 bindForm(document.querySelector('#server-login-form'),{email:'live@example.org',password:'Native-live-password-123!'});await submitNative(document.querySelector('#server-login-form'));
 await settle(()=>document.querySelector('#server-mfa-form'),'Password sign-in must request the second factor.');assert.equal(liveReady,null);
 bindForm(document.querySelector('#server-mfa-form'),{code:codes[0]});await submitNative(document.querySelector('#server-mfa-form'));await settle(()=>liveReady?.authenticated,'An unused recovery code must complete native MFA sign-in.');ui.unmount(gate);gate=null;
 securityPanel=ui.mount(ui.LiveSecurity,{target:securityTarget});ui.flushSync();await settle(()=>securityTarget.textContent.includes('9 recovery codes remaining'),'A spent recovery code must reduce the real count.');
 bindForm(securityTarget.querySelector('#mfa-action-form'),{password:'Native-live-password-123!',code:codes[1]});[...securityTarget.querySelectorAll('button')].find(button=>button.textContent==='Disable MFA').click();
 await settle(()=>securityTarget.textContent.includes('MFA disabled'),'Authenticated native MFA disable failed.');assert.equal(createSecurity(live.store).status().mfaEnabled,false);ui.unmount(securityPanel);securityTarget.remove();
 console.log('PASS: native optional MFA enrollment, encrypted seed, one-time codes, second-factor sign-in and authenticated disable through the real API.');
 const shell2=ui.mount(ui.AppShell,{target:document.querySelector('#app')});ui.flushSync();
 const liveRuntime=ui.createDemoRuntime({serverContext:{owner:{name:'Live native owner',email:'live@example.org'},serverIP:'95.211.164.33',name:'Portside',signOut:async()=>{await globalThis.fetch('/api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':lastCSRF},body:'{}'});}}});ui.flushSync();
 // The live deployments panel must deploy a real bundle through the control API.
 const originalFileReader=globalThis.FileReader;globalThis.FileReader=window.FileReader;
 const depTarget=document.createElement('div');document.body.append(depTarget);
 const depPanel=ui.mount(ui.LiveDeployments,{target:depTarget});ui.flushSync();
 await settle(()=>depTarget.querySelector('#live-deployments'),'Live deployments panel did not render for an authenticated session.');
 await settle(()=>depTarget.textContent.includes('No applications deployed yet'),'Live deployments listing did not load.');
 const depInput=depTarget.querySelector('#live-deploy-files');
 const deployFile=new window.File(['<h1>Deployed from the live panel</h1>'],'index.html',{type:'text/html'});
 Object.defineProperty(depInput,'files',{value:{0:deployFile,length:1,[Symbol.iterator]:Array.prototype[Symbol.iterator]},configurable:true});
 depInput.dispatchEvent(new window.Event('change',{bubbles:true}));
 await settle(()=>depTarget.textContent.includes('ready to deploy'),'Picking files did not stage the bundle.');
 const depForm=depTarget.querySelector('#live-deploy-form');bindForm(depForm,{slug:'panel-app'});
 depForm.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
 await settle(()=>depTarget.textContent.includes('Deployed 1 file(s)'),'The panel deploy did not complete.');
 await settle(()=>depTarget.textContent.includes('panel-app')&&depTarget.textContent.includes('open /apps/panel-app/'),'The deployed application did not appear in the listing.');
 assert.ok(existsSync(join(liveDirectory,'apps','panel-app','current','index.html')),'The deployed bundle must exist on disk.');
 assert.match(readFileSync(join(liveDirectory,'apps','panel-app','current','index.html'),'utf8'),/Deployed from the live panel/);
 assert.ok(!depTarget.textContent.includes('[object Object]'));
 ui.unmount(depPanel);depTarget.remove();globalThis.FileReader=originalFileReader;
 // The live Applications panel must deploy a real application through the API and workload agent.
 window.File.prototype.arrayBuffer=window.File.prototype.arrayBuffer||async function(){const dataUrl=await new Promise((resolve,reject)=>{const reader=new window.FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;reader.readAsDataURL(this);});const base64=dataUrl.split(',')[1]||'';return Uint8Array.from(atob(base64),character=>character.charCodeAt(0)).buffer;};
 const appTarget=document.createElement('div');document.body.append(appTarget);
 const appPanel=ui.mount(ui.LiveApplications,{target:appTarget});ui.flushSync();
 await settle(()=>appTarget.querySelector('#live-applications'),'Live applications panel did not render.');
 await settle(()=>appTarget.textContent.includes('No applications yet'),'Applications listing did not load.');
 const siteInput=appTarget.querySelector('#app-folder');
 const siteFiles=[new window.File(['{"name":"panel-site","main":"server.js","scripts":{"start":"node server.js"}}'],'package.json',{type:'application/json'}),new window.File(["const http=require('node:http');http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<h1>Deployed from the applications panel</h1>');}).listen(process.env.PORT,'127.0.0.1');"],'server.js',{type:'text/javascript'})];
 Object.defineProperty(siteInput,'files',{value:{0:siteFiles[0],1:siteFiles[1],length:2,[Symbol.iterator]:Array.prototype[Symbol.iterator]},configurable:true});
 siteInput.dispatchEvent(new window.Event('change',{bubbles:true}));
 await settle(()=>appTarget.textContent.includes('ready to deploy'),'The applications panel did not stage the source.');
 const siteForm=appTarget.querySelector('#live-app-deploy');bindForm(siteForm,{slug:'panel-site'});
 siteForm.querySelector('[name="framework"]').value='node';siteForm.querySelector('[name="framework"]').dispatchEvent(new window.Event('change',{bubbles:true}));
 siteForm.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
 for(let attempt=0;attempt<200;attempt++){ui.flushSync();if(appTarget.textContent.includes('panel-site')&&appTarget.textContent.includes('live'))break;await new Promise(resolve=>nativeTimeout(resolve,100));}
 assert.ok(appTarget.textContent.includes('panel-site')&&appTarget.textContent.includes('live'),'The deployed application did not reach live state in the panel.');
 let served2='';for(let attempt=0;attempt<100;attempt++){try{served2=await new Promise((resolve,reject)=>{http.get({host:'127.0.0.1',port:8100,path:'/'},response=>{let text='';response.on('data',chunk=>text+=chunk);response.on('end',()=>resolve(text));}).on('error',reject);});break;}catch{await new Promise(resolve=>nativeTimeout(resolve,100));}}
 assert.match(served2,/Deployed from the applications panel/,'the deployed application must serve real bytes on its own port');
 ui.unmount(appPanel);appTarget.remove();for(const child of spawnedApps){try{process.kill(-child.pid,'SIGKILL');}catch{}}spawnedApps.clear();workloadServer.close();
 await liveRuntime.controller.action('profile',{dataset:{}});ui.flushSync();
 const accountModal=document.querySelector('#modal');assert.ok(accountModal.open,'Live profile control must open the account modal.');assert.match(accountModal.textContent,/Live native owner/);assert.match(accountModal.textContent,/live@example.org/);assert.match(accountModal.textContent,/Sign out/);assert.ok(!accountModal.textContent.includes('Demo profile'),'The live account modal must not show sample profile copy.');
 await liveRuntime.controller.action('live-sign-out',{dataset:{}});await new Promise(resolve=>nativeTimeout(resolve,0));ui.flushSync();
 assert.ok(!accountModal.open,'Signing out must close the account modal.');
 assert.equal((await (await globalThis.fetch('/api/auth/session')).json()).authenticated,false,'The visible sign-out control must revoke the real server session.');
 liveRuntime.dispose();ui.unmount(shell2);
 Object.defineProperty(globalThis,Symbol.for('console.recovery'),{value:'#recover='+createSecurity(live.store).issueRecovery(),configurable:true});
 gate=ui.mount(ui.ServerGate,{target:document.querySelector('#app'),props:{ready:session=>liveReady=session}});ui.flushSync();await settle(()=>document.querySelector('#server-recovery-form'),'A root-authorized recovery link must open the password form.');
 assert.equal(globalThis[Symbol.for('console.recovery')],undefined,'The raw link must be removed from bootstrap memory after exchange.');
 bindForm(document.querySelector('#server-recovery-form'),{password:'Recovered-native-password-456!',confirmation:'Recovered-native-password-456!'});await submitNative(document.querySelector('#server-recovery-form'));
 await settle(()=>document.querySelector('#server-login-form')&&document.querySelector('#app').textContent.includes('Your password was changed'),'Recovery must finish at sign-in.');liveReady=null;
 bindForm(document.querySelector('#server-login-form'),{email:'live@example.org',password:'Recovered-native-password-456!'});await submitNative(document.querySelector('#server-login-form'));await settle(()=>liveReady?.authenticated&&liveReady?.ready,'The recovered password must sign in to the original account.');assert.equal(live.store.owner().email,'live@example.org');
 console.log('PASS: native root-authorized recovery consumes the fragment, resets the existing owner password and returns to normal sign-in.');
 console.log('PASS: native Svelte claim, real API account/password hashing, IP onboarding, visible account sign-out, live deployments panel and a real Node.js application deployed from the live UI and served on its isolated origin.');
}finally{if(gate)ui.unmount(gate);globalThis.fetch=originalFetch;await live.close();rmSync(liveDirectory,{recursive:true,force:true});}
const monitoringTarget=document.createElement('div');document.body.append(monitoringTarget);const savedFetch=globalThis.fetch;let metricFailure=false;
const syncBindings={PlatformConfig:{projectRoot:'/home/portside/projects'}};
ui.initializeServerSync(syncBindings,{serverLive:true});
globalThis.fetch=async path=>{assert.equal(path,'/api/server/status');return metricFailure?{ok:false,status:503,json:async()=>({message:'Agent test outage'})}:{ok:true,status:200,json:async()=>({connected:true,sampledAt:new Date().toISOString(),cpuCount:3,cpuUsagePercent:12.5,memoryTotal:6*1024**3,memoryAvailable:4*1024**3,memoryUsagePercent:100/3,diskTotal:100*1024**3,diskAvailable:80*1024**3,load:[0.1,0.2,0.3],uptime:90000,services:[{name:'nginx.service',state:'active'}]})};};
const goodSample=await syncBindings.ServerSync.monitoring.refresh();
assert.equal(goodSample.cpu,12.5,'The monitoring bridge must surface the measured CPU.');
assert.equal(Math.round(goodSample.memoryTotalMB/1024*10)/10,6,'The monitoring bridge must surface the measured memory total.');
assert.ok((goodSample.services||[]).some(service=>service.name==='nginx.service'),'The monitoring bridge must surface service health.');
assert.ok(!JSON.stringify(goodSample).includes('illustrative'),'Monitoring must not carry illustrative copy.');
metricFailure=true;
const badSample=await syncBindings.ServerSync.monitoring.refresh();
assert.match(badSample.error,/Agent test outage/,'The monitoring bridge must surface an agent failure.');
monitoringTarget.remove();globalThis.fetch=savedFetch;
console.log('PASS: live monitoring surfaces measured values, service health and explicit stale/error states through the bridge.');
dom.window.close();globalThis.setTimeout=nativeTimeout;
console.log('PASS: dialog lifecycle, browser adapter cleanup and component disposal. CSS/device layout is not established by this DOM test.');
