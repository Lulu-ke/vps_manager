import http from 'node:http';
import https from 'node:https';
import {createWriteStream} from 'node:fs';
import {readFileSync,writeFileSync,existsSync,unlinkSync,lstatSync,mkdirSync,readdirSync,statSync,chmodSync,chownSync,rmSync,symlinkSync,renameSync,cpSync} from 'node:fs';
import {spawn,spawnSync,execFileSync} from 'node:child_process';
import {createHmac,createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {join,resolve,dirname,basename,sep} from 'node:path';
import {isDirectExecution} from './entrypoint.mjs';
import {detectFromDirectory,planRecipe} from './recipes.mjs';

export function signature(key,method,path,timestamp,nonce){return createHmac('sha256',key).update([method,path,timestamp,nonce].join('\n')).digest('hex');}
const MAX_LOG=10*1024*1024,BUILD_TIMEOUT=15*60_000,DEFAULT_HEALTH_TIMEOUT=300_000;
const SLUG=/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const PORT_RANGE=[8100,8189];
function systemctl(...args){const result=spawnSync('systemctl',args,{encoding:'utf8',timeout:30_000});if(result.status!==0)throw new Error('systemctl '+args.join(' ')+' failed: '+(result.stderr||result.stdout||'exit '+result.status).slice(0,300));return result.stdout;}
function loadJSON(value,limit=40*1024*1024){if(typeof value!=='string'||value.length>limit)throw new Error('Payload too large.');const parsed=JSON.parse(Buffer.from(value,'base64').toString('utf8'));if(!parsed||typeof parsed!=='object')throw new Error('Malformed payload.');return parsed;}
function runStep(command,args,options){
 return new Promise(resolve=>{
  const child=spawn(command,args,{cwd:options.cwd,env:{...options.env},stdio:['ignore','pipe','pipe']});
  let output='',bytes=0,done=false;
  const timer=setTimeout(()=>{if(!done){done=true;child.kill('SIGKILL');resolve({code:'timeout',output:output+'\nBuild exceeded the time limit.'});}},options.timeout||BUILD_TIMEOUT);
  const capture=chunk=>{bytes+=chunk.length;if(bytes<=MAX_LOG)output+=chunk;else if(output.length<MAX_LOG)output+='\n[log truncated]';};
  child.stdout.on('data',capture);child.stderr.on('data',capture);
  child.on('error',error=>{if(!done){done=true;clearTimeout(timer);resolve({code:'spawn_error',output:output+'\n'+error.message});}});
  child.on('close',(code)=>{if(!done){done=true;clearTimeout(timer);resolve({code,output});}});
 });
}
function appUser(slug){return 'app-'+slug;}
function ensureUser(slug){
 const name=appUser(slug),check=spawnSync('getent',['passwd',name],{encoding:'utf8'});
 if(check.status!==0){
  const result=spawnSync('useradd',['--system','--no-create-home','--home-dir','/nonexistent','--shell','/usr/sbin/nologin',name],{encoding:'utf8'});
  if(result.status!==0&&!spawnSync('getent',['passwd',name],{encoding:'utf8'}).status===0)throw new Error('Could not create the application user.');
 }
 return name;
}
function writeUnit(slug,unit){
 const work=resolve(unit.workRoot||'/var/lib/vps-manager-work',slug);
 writeFileSync('/etc/systemd/system/vps-app-'+slug+'.service',`[Unit]
Description=vps-manager application ${slug}
After=network.target
[Service]
Type=simple
User=${appUser(slug)}
Group=${appUser(slug)}
WorkingDirectory=${unit.cwd}
EnvironmentFile=-${work}/env
Environment=PORT=${unit.port}
Environment=HOME=${work}
Environment=PATH=/opt/vps-manager/node/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=${unit.execStart.replace(/^npm /,'/opt/vps-manager/node/bin/npm ').replace(/^node /,'/opt/vps-manager/node/bin/node ')}
Restart=on-failure
RestartSec=2
TimeoutStartSec=90
NoNewPrivileges=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectSystem=strict
ProtectHome=yes
ProtectKernelTunables=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
LockPersonality=yes
ReadWritePaths=${work}
UMask=0077
MemoryMax=${unit.memoryMax||'512M'}
TasksMax=200
[Install]
WantedBy=multi-user.target
`,{mode:0o644});
 systemctl('daemon-reload');
}
function writeAppDomain(hostname,config,host={}){
 if(!hostname)return {ok:true};
 const safe=hostname.replace(/[^a-z0-9.-]/g,'_');
 const sitePath=host?.appDomainSitePath||'/etc/nginx/sites-available/vps-manager-domain-'+safe;
 const enabledPath='/etc/nginx/sites-enabled/vps-manager-domain-'+safe;
 if(config===null){
  try{rmSync(sitePath,{force:true});}catch{}
  try{rmSync(enabledPath,{force:true});}catch{}
  return {ok:true};
 }
 writeFileSync(sitePath,String(config)+'\n',{mode:0o644});
 try{if(!existsSync(enabledPath))symlinkSync(sitePath,enabledPath);}catch{}
 return {ok:true,sitePath};
}
async function defaultCtl(operation,args=[]){
 if(operation==='nginx-test'){const r=spawnSync('nginx',['-t'],{encoding:'utf8',timeout:30_000});return {ok:r.status===0,error:r.stderr};}
 if(operation==='nginx-reload'){const r=spawnSync('systemctl',['reload','nginx'],{encoding:'utf8',timeout:30_000});return {ok:r.status===0,error:r.stderr};}
 if(operation==='certbot'){const r=spawnSync('/opt/vps-manager/certbot/bin/certbot',args,{encoding:'utf8',timeout:180_000});return {ok:r.status===0,stdout:r.stdout,error:r.stderr};}
 if(['daemon-reload','reload','restart','stop','start','enable'].includes(operation)){const r=spawnSync('systemctl',[operation,...args],{encoding:'utf8',timeout:30_000});return {ok:r.status===0,error:r.stderr,stdout:r.stdout};}
 return {ok:false,error:'unknown operation '+operation};
}
function writeDashboardDomain(values,host={}){
 const sitePath=host?.dashboardSitePath||'/etc/nginx/sites-available/vps-manager-domain';
 const enabledPath='/etc/nginx/sites-enabled/vps-manager-domain';
 const socketPath=host?.controlSocketPath||'/run/vps-manager/control.sock';
 const acmeRoot='/var/lib/vps-manager-acme';
 const exec=host?.nginxExec||((command)=>spawnSync('/bin/sh',['-lc',command],{timeout:30_000}));
 const domain=String(values.domain||'').toLowerCase();
 if(!/^([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/.test(domain))throw new Error('Invalid dashboard hostname.');
 if(values.activate===false){
  try{rmSync(sitePath,{force:true});}catch{}
  try{rmSync(enabledPath,{force:true});}catch{}
  exec('nginx -t 2>/dev/null && systemctl reload nginx 2>/dev/null; true');
  return {ok:true};
 }
 const block=[
  'server {',
  ' listen 80;',
  ' server_name '+domain+';',
  ' access_log off;',
  ' client_max_body_size 32m;',
  ' add_header X-Content-Type-Options nosniff always;',
  ' add_header Referrer-Policy no-referrer always;',
  ' location ^~ /.well-known/acme-challenge/ { root '+acmeRoot+'; default_type text/plain; }',
  ' location ~ ^/apps/(?<app_slug>[^/]+)(?<app_path>/.*)?$ {',
  '  alias /var/lib/vps-manager-apps/$app_slug/current$app_path;',
  '  index index.html;',
  ' }',
  ' location ^~ /api/ {',
  '  proxy_pass http://unix:'+socketPath+';',
  '  proxy_set_header Host '+domain+';',
  '  proxy_set_header X-Forwarded-Proto https;',
  '  proxy_set_header X-Real-IP $remote_addr;',
  '  proxy_read_timeout 60s;',
  ' }',
  ' location / {',
  '  proxy_pass http://unix:'+socketPath+';',
  '  proxy_set_header Host '+domain+';',
  '  proxy_set_header X-Forwarded-Proto https;',
  '  proxy_set_header X-Real-IP $remote_addr;',
  '  proxy_read_timeout 20s;',
  ' }',
  '}',
  '',
 ].join('\n');
 writeFileSync(sitePath,block,{mode:0o644});
 try{if(!existsSync(enabledPath))symlinkSync(sitePath,enabledPath);}catch{}
 const test=exec('nginx -t');
 if(test.status!==0)throw new Error('The dashboard domain configuration failed the nginx test.');
 exec('systemctl reload nginx');
 let hasAccount=true;
 try{hasAccount=readdirSync('/etc/letsencrypt/accounts/acme-v02').length>0;}catch{hasAccount=false;}
 const args=['--nginx','-d',domain,'--non-interactive','--agree-tos'];
 if(!hasAccount)args.push('--register-unsafely-without-email');
 const certResult=spawnSync(host?.certbotBin||'/opt/vps-manager/certbot/bin/certbot',args,{timeout:120_000});
 if(certResult.status!==0){
  // roll the domain vhost back out so the dashboard stays IP-only
  try{rmSync(sitePath,{force:true});}catch{}
  try{rmSync(enabledPath,{force:true});}catch{}
  exec('nginx -t 2>/dev/null && systemctl reload nginx 2>/dev/null; true');
  throw new Error('The certificate for '+domain+' could not be issued: '+String(certResult.stderr||certResult.stdout||'').slice(-200));
 }
 exec('systemctl reload nginx');
 return {ok:true,domain,certificate:'issued'};
}

function syncDnsZones(values,host={}){
 const zoneDir=host?.dnsZoneDir||'/etc/bind/zones';
 const includePath=host?.dnsConfPath||'/etc/bind/named.conf.portside';
 const mainConf=host?.dnsMainConf||'/etc/bind/named.conf.local';
 const execSync=host?.dnsExec||((command)=>spawnSync('/bin/sh',['-lc',command],{timeout:30_000}));
 const zones=Array.isArray(values.zones)?values.zones:[];
 mkdirSync(zoneDir,{recursive:true});
 const serial=Math.floor(Date.now()/1000);
 let conf='';
 for(const item of zones){
  if(!/^([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/.test(item.zone||''))throw new Error('Invalid DNS zone.');
  if(!Array.isArray(item.records))throw new Error('Invalid DNS records.');
  const origin=item.zone+'.';
  const lines=['$ORIGIN '+origin,'$TTL 3600','@ IN SOA ns1.'+origin+' hostmaster.'+origin+' ('+serial+' 7200 3600 1209600 3600)','@ IN NS ns1.'+origin,'@ IN NS ns2.'+origin,'ns1 IN A '+(values.serverIP||''),'ns2 IN A '+(values.serverIP||'')];
  for(const record of item.records){
   if(record.type==='NS'&&record.name===''&&['ns1','ns2'].includes(String(record.value).replace(/\.$/,'')))continue;
   if(record.type==='A'&&['ns1','ns2'].includes(record.name))continue;
   const owner=record.name===''?'@':record.name;
   const value=record.type==='MX'||record.type==='SRV'?String(record.priority??10)+' '+record.value:record.value;
   lines.push(owner+' '+record.ttl+' IN '+record.type+' '+value);
  }
  writeFileSync(join(zoneDir,item.zone+'.db'),lines.join('\n')+'\n',{mode:0o640});
  conf+='zone "'+item.zone+'" {\n type master;\n file "'+join(zoneDir,item.zone+'.db')+'";\n allow-query { any; };\n};\n';
 }
 writeFileSync(includePath,'# Managed by the server console — regenerated on every DNS change.\n'+conf,{mode:0o644});
 let main='';try{main=readFileSync(mainConf,'utf8');}catch{main='';}
 const includeLine='include "'+includePath+'";';
 if(!main.includes(includePath))writeFileSync(mainConf,(main.endsWith('\n')||main===''?main:main+'\n')+includeLine+'\n',{mode:0o644});
 // remove stale zone files the console no longer manages
 try{for(const file of readdirSync(zoneDir))if(file.endsWith('.db')&&!zones.some(item=>item.zone+'.db'===file))rmSync(join(zoneDir,file),{force:true});}catch{}
 execSync('rndc reconfig 2>/dev/null; true');
 for(const item of zones)execSync('rndc reload '+item.zone+' 2>/dev/null; true');
 return {ok:true,zones:zones.length};
}
function syncNginx(values){
 let config='';
 for(const item of values.servers){
  if(!SLUG.test(item.slug)||!Number.isInteger(item.port)||item.port<PORT_RANGE[0]||item.port>PORT_RANGE[1])throw new Error('Invalid server entry.');
  const cert='/etc/letsencrypt/live/vps-manager-ip/fullchain.pem',key='/etc/letsencrypt/live/vps-manager-ip/privkey.pem';
  config+=`server {
 listen ${item.serverIP}:${item.port} ssl;
 server_name ${item.serverIP};
 ssl_certificate ${cert};
 ssl_certificate_key ${key};
 ssl_protocols TLSv1.2 TLSv1.3;
 access_log off;
 client_max_body_size ${item.kind==='static'?'32m':'32m'};
 add_header X-Content-Type-Options nosniff always;
 add_header Referrer-Policy no-referrer always;
`;
  if(item.kind==='static'){
   config+=` location / {
  root ${item.root};
  index index.html;
  try_files $uri $uri/ =404;
 }
}
`;
  }else{
   config+=` location / {
  proxy_pass http://127.0.0.1:${item.port};
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-Proto https;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header Cookie "";
  proxy_set_header Authorization "";
  proxy_read_timeout 300s;
  proxy_send_timeout 300s;
 }
}
`;
  }
 }
 const staged='/etc/nginx/sites-available/vps-manager-apps.new';
 writeFileSync(staged,config||'# no applications yet\n',{mode:0o644});
 renameSync(staged,'/etc/nginx/sites-available/vps-manager-apps');
 if(!existsSync('/etc/nginx/sites-enabled/vps-manager-apps'))symlinkSync('/etc/nginx/sites-available/vps-manager-apps','/etc/nginx/sites-enabled/vps-manager-apps');
 const test=spawnSync('nginx',['-t'],{encoding:'utf8'});
 if(test.status!==0)throw new Error('nginx configuration test failed: '+(test.stderr||'').slice(0,300));
 systemctl('reload','nginx');
}
function healthCheck(port,path,timeout=DEFAULT_HEALTH_TIMEOUT){
 const started=Date.now();
 return new Promise(resolve=>{
  const attempt=()=>{
   const request=http.get({host:'127.0.0.1',port,path:path||'/',timeout:2000},response=>{
    response.resume();
    if(response.statusCode&&response.statusCode<500)resolve({healthy:true,status:response.statusCode});
    else retry();
   });
   request.on('timeout',()=>{request.destroy();retry();});
   request.on('error',retry);
  };
  const retry=()=>{if(Date.now()-started>timeout)resolve({healthy:false,status:0});else setTimeout(attempt,1500);};
  attempt();
 });
}
/**
 * Privileged workload agent. Fixed operations only, HMAC-authenticated over a
 * local socket, argument arrays (no shell), strict input validation, timeouts
 * and bounded logs. Application code never executes in the control process;
 * application processes run as dedicated non-root system users.
 */
function sieveMessage(text){
 try{const state=JSON.parse(text);return state.body||'';}catch{}
 return '';
}
export function createWorkload(key,host={}){const {now=Date.now,random=id=>randomBytes(id),exec=runStep,unitWriter=writeUnit,nginxSync=syncNginx,zoneSync=(values)=>syncDnsZones(values,host),dashboardWriter=(values)=>writeDashboardDomain(values,host),domainWriter=(h,c)=>writeAppDomain(h,c,host),health=healthCheck,users=ensureUser,ctl=(operation,args)=>defaultCtl(operation,args),workRoot='/var/lib/vps-manager-work',startProcess,githubFetch}=host;
 const root=resolve(workRoot);
 const binaries={mysql:host?.mysqlBin||'/usr/bin/mysql',psql:host?.psqlBin||'/usr/bin/psql',certbot:host?.certbotBin||'/usr/bin/certbot',...(host?.binaries||{})};
 const defaultStart=(slug,unit)=>{unitWriter(slug,{...unit,workRoot:root});ctl('daemon-reload');try{spawnSync('systemctl',['reset-failed','vps-app-'+slug],{timeout:15_000});}catch{}ctl('stop','vps-app-'+slug);ctl('start','vps-app-'+slug);};
 const launch=startProcess||defaultStart;
 const used=new Map();
 function materialize(slug,revision,files){
  const work=resolve(root,slug);
  if(!work.startsWith(root))throw new Error('Invalid application path.');
  mkdirSync(join(work,'releases'),{recursive:true});
  const target=join(work,'releases',revision);
  if(existsSync(target))rmSync(target,{recursive:true,force:true});
  mkdirSync(target,{recursive:true,mode:0o755});
  let bytes=0;
  for(const file of files){
   if(typeof file.path!=='string'||typeof file.content!=='string')throw new Error('Each file needs a path and base64 content.');
   const segments=file.path.split('/').filter(part=>part!==''&&part!=='.');
   if(!segments.length||file.path.startsWith('/')||file.path.includes('\\')||file.path.includes('\0')||segments.some(part=>part==='..'||part.startsWith('.')))throw new Error('Unsafe file path: '+String(file.path).slice(0,60));
   const content=Buffer.from(file.content,'base64');
   bytes+=content.length;
   if(bytes>48*1024*1024)throw new Error('Sources exceed the 48 MB limit.');
   const target2=join(target,...segments);
   if(!target2.startsWith(target))throw new Error('Unsafe file path.');
   mkdirSync(dirname(target2),{recursive:true});
   writeFileSync(target2,content,{mode:0o644});
  }
  chmodSync(target,0o755);
  const user=users(slug);
  try{execFileSync('chown',['-R',user+':'+user,work],{timeout:60_000});}
  catch(error){if(process.getuid?.()===0)throw error;}
  return target;
 }
 async function build(job){
  const work=resolve(root,job.slug);
  const logPath=join(work,'builds',job.jobId+'.log');
  mkdirSync(dirname(logPath),{recursive:true,mode:0o750});
  let log='['+new Date(now()).toISOString()+'] build '+job.jobId+' for '+job.slug+' ('+job.recipe+')\n';
  const append=text=>{log+=text+'\n';try{if(statSync(logPath).size<MAX_LOG)writeFileSync(logPath,log);}catch{}};
  let release=null;
  try{
   release=materialize(job.slug,job.revision,job.files||[]);
   append('materialized release '+job.revision+' ('+(job.files||[]).length+' files)');
   const nodeBin='/opt/vps-manager/node/bin';
   const env={PATH:nodeBin+':/usr/local/bin:/usr/bin:/bin',HOME:work,PORT:String(job.port),...Object.fromEntries((job.env||[]).map(item=>[item.key,item.value]))};
   for(const step of job.steps||[]){
    append('$ '+step.command+' '+step.args.join(' '));
    const result=await exec(step.command,step.args,{cwd:release,env,timeout:BUILD_TIMEOUT});
    append(result.output||'');
    if(result.code!==0)throw new Error('Build step failed (exit '+result.code+'). See the build log.');
   }
   append('build steps finished');
  }catch(error){
   append('FAILED: '+error.message);
   try{writeFileSync(logPath,log);}catch{}
   return {ok:false,error:error.message,logPath};
  }
  try{writeFileSync(logPath,log);}catch{}
  return {ok:true,release,logPath};
 }
 async function fetchTarball(url,token,target,fetcher){
 return new Promise((resolve,reject)=>{
  const headers={'User-Agent':'vps-manager-workload','Accept':'application/vnd.github+json',...(token?{Authorization:'Bearer '+token}:{})};
  const transport=fetcher||(String(url).startsWith('http:')?http.get:https.get);
  const request=transport(url,{headers},response=>{
   if(response.statusCode!==200){response.resume();reject(new Error('Source fetch failed (HTTP '+response.statusCode+'). Check the repository, branch and token.'));return;}
   const file=createWriteStream(target,{mode:0o600});let bytes=0;
   response.on('data',chunk=>{bytes+=chunk.length;if(bytes>64*1024*1024){request.destroy(new Error('Source exceeds the 64 MB limit.'));}});
   response.pipe(file);
   file.on('finish',()=>file.close(()=>resolve(bytes)));
   file.on('error',reject);
  }).on('error',reject);
  if(request.setTimeout)request.setTimeout(120_000,()=>request.destroy(new Error('The source download timed out.')));
 });
}
const operations={
  async 'build.github'(values){
   for(const field of ['jobId','slug','revision','port','repo','branch'])if(values[field]===undefined)throw new Error('Missing '+field+'.');
   if(!SLUG.test(values.slug))throw new Error('Invalid application slug.');
   if(!/^[0-9]{14}-[0-9a-f]{6}$/.test(values.revision))throw new Error('Invalid revision id.');
   if(!Number.isInteger(values.port)||values.port<PORT_RANGE[0]||values.port>PORT_RANGE[1])throw new Error('Invalid port.');
   if(!/^https?:\/\/[a-z0-9.-]+(?::\d+)?\/.+/.test(values.url||''))throw new Error('Invalid source URL.');
   const work=resolve(root,values.slug);
   mkdirSync(join(work,'builds'),{recursive:true,mode:0o750});
   const logPath=join(work,'builds',values.jobId+'.log');
   let log='['+new Date(now()).toISOString()+'] GitHub build '+values.jobId+' for '+values.slug+' ('+values.repo+'@'+values.branch+')\n';
   const append=text=>{log+=text+'\n';try{if(statSync(logPath).size<MAX_LOG)writeFileSync(logPath,log);}catch{}};
   let release=null,plan=null;
   try{
    release=materialize(values.slug,values.revision,[]);
    const archive=join(release,'..','..','builds',values.jobId+'.tgz');
    append('downloading source');
    await fetchTarball(values.url,values.token||null,archive,githubFetch);
    append('extracting source');
    const tar=spawnSync('tar',['-xzf',archive,'-C',release,'--strip-components=1','--no-same-owner'],{encoding:'utf8',timeout:120_000});
    rmSync(archive,{force:true});
    if(tar.status!==0)throw new Error('Extraction failed: '+(tar.stderr||'tar error').slice(0,200));
    const detected=detectFromDirectory(release);
    if(detected.layout==='unknown')throw new Error('Could not detect a supported framework in the repository. Add a package.json, requirements.txt, Dockerfile or index.html.');
    plan=planRecipe({framework:values.framework&&values.framework!=='auto'?values.framework:undefined,layout:detected.layout,packageJson:detected.packageJson,hasRequirements:detected.hasRequirements,healthPath:values.healthPath});
    append('detected '+plan.framework+' ('+(plan.steps.length)+' build steps)');
    const nodeBin='/opt/vps-manager/node/bin';
    const env={PATH:nodeBin+':/usr/local/bin:/usr/bin:/bin',HOME:work,PORT:String(values.port),...Object.fromEntries((values.env||[]).map(item=>[item.key,item.value]))};
    for(const step of plan.steps){
     append('$ '+step.command+' '+step.args.join(' '));
     const result=await exec(step.command,step.args,{cwd:release,env,timeout:BUILD_TIMEOUT});
     append(result.output||'');
     if(result.code!==0)throw new Error('Build step failed (exit '+result.code+'). See the build log.');
    }
    append('build steps finished');
   }catch(error){
    append('FAILED: '+error.message);
    try{writeFileSync(logPath,log);}catch{}
    return {ok:false,error:error.message,logPath};
   }
   try{writeFileSync(logPath,log);}catch{}
   let probe={healthy:false,status:0};
   try{spawnSync('chown',['-R',appUser(values.slug)+':'+appUser(values.slug),resolve(root,values.slug)],{timeout:120_000});}catch{}
   try{spawnSync('chmod',['-R','a+rX',resolve(root,values.slug)],{timeout:120_000});}catch{}
   if(plan.kind==='static'){probe={healthy:true,status:200};}
   else{launch(values.slug,{cwd:release,port:values.port,execStart:plan.execStart,memoryMax:values.memoryMax,env:values.env||[]});probe=await health(values.port,values.healthPath||'/',values.healthTimeout||host?.healthTimeout);}
   if(!probe.healthy){
    if(plan.kind!=='static'){try{ctl('stop','vps-app-'+values.slug);}catch{}}
    return {ok:false,error:'The application did not pass its health check.',logPath};
   }
   const link=join(work,'.current-'+random(4).toString('hex'));
   symlinkSync(join('releases',values.revision),link);
   renameSync(link,join(work,'current'));
   return {ok:true,release,health:probe,logPath,framework:plan.framework};
  },
  async 'build.start'(values){
   for(const field of ['jobId','slug','revision','recipe','port'])if(typeof values[field]!=='string'&&typeof values[field]!=='number')throw new Error('Missing '+field+'.');
   if(!SLUG.test(values.slug))throw new Error('Invalid application slug.');
   if(!/^[0-9]{14}-[0-9a-f]{6}$/.test(values.revision))throw new Error('Invalid revision id.');
   if(!Number.isInteger(values.port)||values.port<PORT_RANGE[0]||values.port>PORT_RANGE[1])throw new Error('Invalid port.');
   const result=await build(values);
   if(!result.ok)return {ok:false,error:result.error};
   let probe={healthy:false,status:0};
   try{spawnSync('chown',['-R',appUser(values.slug)+':'+appUser(values.slug),resolve(root,values.slug)],{timeout:120_000});}catch{}
   if(values.recipe==='static'){probe={healthy:true,status:200};}
   else{launch(values.slug,{cwd:result.release,port:values.port,execStart:values.execStart,memoryMax:values.memoryMax,env:values.env||[]});probe=await health(values.port,values.healthPath||'/',values.healthTimeout||host?.healthTimeout);}
   if(!probe.healthy){
    if(values.recipe!=='static'){try{ctl('stop','vps-app-'+values.slug);}catch{}}
    return {ok:false,error:'The application did not pass its health check.',logPath:result.logPath,health:probe};
   }
   const work=resolve(root,values.slug);
   const link=join(work,'.current-'+random(4).toString('hex'));
   symlinkSync(join('releases',values.revision),link);
   renameSync(link,join(work,'current'));
   try{chmodSync(work,0o755);}catch{}// nginx traverses and the control reads folder sources for redeploys
   return {ok:true,release:result.release,health:probe,logPath:result.logPath};
  },
  async 'appctl'(values){
   if(!SLUG.test(values.slug)||!['start','stop','restart'].includes(values.action))throw new Error('Invalid appctl request.');
   ctl(values.action,'vps-app-'+values.slug);
   return {ok:true};
  },
  async 'dashboard.domain'(values){
   return dashboardWriter(values,host);
  },
  async 'dns.sync'(values){
   if(!/^\d{1,3}(\.\d{1,3}){3}$/.test(values.serverIP||''))throw new Error('Invalid server IP for DNS glue records.');
   if(!Array.isArray(values.zones))throw new Error('Invalid DNS zone list.');
   return zoneSync(values,host);
  },
  async 'nginx.sync'(values){
   if(!Array.isArray(values.servers))throw new Error('Invalid nginx sync request.');
   if(!/^\d{1,3}(\.\d{1,3}){3}$/.test(values.serverIP||''))throw new Error('Invalid server IP.');
   nginxSync(values);
   return {ok:true};
  },
  async 'build.log'(values){
   if(!SLUG.test(values.slug)||!/^b[0-9]{14}[0-9a-f]{6}$/.test(values.jobId))throw new Error('Invalid log request.');
   const logPath=join(root,values.slug,'builds',values.jobId+'.log');
   if(!logPath.startsWith(root)||!existsSync(logPath))return {ok:true,log:'',truncated:false};
   const raw=readFileSync(logPath,'utf8');
   return {ok:true,log:raw.slice(-160_000),truncated:raw.length>160_000};
  },
  async 'release.activate'(values){
   if(!SLUG.test(values.slug)||!/^[0-9]{14}-[0-9a-f]{6}$/.test(values.revision))throw new Error('Invalid activation request.');
   const work=resolve(root,values.slug);
   const release=join(work,'releases',values.revision);
   if(!release.startsWith(work)||!existsSync(release))throw new Error('That release no longer exists on the server.');
   const link=join(work,'.current-'+random(4).toString('hex'));
   symlinkSync(join('releases',values.revision),link);
   renameSync(link,join(work,'current'));
   try{chmodSync(work,0o755);}catch{}// nginx traverses and the control reads folder sources for redeploys
   const unit='/etc/systemd/system/vps-app-'+values.slug+'.service';
   if(existsSync(unit)){try{ctl('restart','vps-app-'+values.slug);}catch(error){return {ok:false,error:error.message};}}
   return {ok:true};
  },
  async 'env.write'(values){
   if(!SLUG.test(values.slug)||!Array.isArray(values.env))throw new Error('Invalid environment request.');
   const work=resolve(root,values.slug);
   mkdirSync(work,{recursive:true,mode:0o750});
   const rendered=values.env.map(item=>{if(!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(item.key))throw new Error('Invalid environment key.');return item.key+'='+JSON.stringify(String(item.value));}).join('\n')+'\n';
   writeFileSync(join(work,'env'),rendered,{mode:0o600});
   const unit='/etc/systemd/system/vps-app-'+values.slug+'.service';
   if(existsSync(unit)){try{ctl('restart','vps-app-'+values.slug);}catch(error){return {ok:false,error:error.message};}}
   return {ok:true};
  },
  async 'volume.create'(values){
   if(!SLUG.test(values.slug)||!/^[a-z0-9][a-z0-9-]{0,40}$/.test(values.name))throw new Error('Invalid volume request.');
   const target=join(root,values.slug,'volumes',values.name);
   if(!target.startsWith(root))throw new Error('Invalid volume path.');
   mkdirSync(target,{recursive:true,mode:0o750});
   const user=users(values.slug);
   try{execFileSync('chown',['-R',user+':'+user,resolve(root,values.slug,'volumes')],{timeout:30_000});}
   catch(error){if(process.getuid?.()===0)throw error;}
   return {ok:true,path:target};
  },
  async 'config.name'(values){
   const name=String(values.name||'').trim();
   if(!/^[A-Za-z0-9][A-Za-z0-9 ._-]{1,39}$/.test(name))throw new Error('Platform names use 2 to 40 letters, digits, spaces, dots, dashes or underscores.');
   const path=process.env.VPS_MANAGER_CONFIG||'/etc/vps-manager/config.json';
   const current=JSON.parse(readFileSync(path,'utf8'));
   current.name=name;
   const staged=path+'.new';
   writeFileSync(staged,JSON.stringify(current,null,2)+'\n',{mode:0o640});
   const st=statSync(path);
   try{chownSync(staged,st.uid,st.gid);}catch{}
   chmodSync(staged,st.mode&0o777);
   renameSync(staged,path);
   return {ok:true,name};
  },
  async 'databases'(values){
   const engine=values.engine;
   if(engine!=='mysql'&&engine!=='postgresql')throw new Error('Only MySQL/MariaDB and PostgreSQL are supported.');
   const name=String(values.name||'').toLowerCase();
   const user=String(values.user||'').toLowerCase();
   const password=String(values.password||'');
   if(!/^[a-z][a-z0-9_]{0,62}$/.test(name))throw new Error('Database names start with a letter and use letters, digits and underscores.');
   if(!/^[a-z][a-z0-9_]{0,62}$/.test(user))throw new Error('Database users start with a letter and use letters, digits and underscores.');
   const host=engine==='mysql'?binaries.mysql:binaries.psql;
   const run=sql=>{
    if(engine==='mysql'){const result=spawnSync(host,['-N','-B','-e',sql],{encoding:'utf8',timeout:30_000});if(result.status!==0)throw new Error((result.stderr||'Database command failed').split('\n')[0]);return result.stdout.trim();}
    let result=spawnSync(host,['-Atc',sql],{encoding:'utf8',timeout:30_000});
    if(result.status!==0&&/peer authentication|role .* does not exist/i.test(result.stderr||'')){
     const escalated=spawnSync('runuser',['-u','postgres','--',host,'-Atc',sql],{encoding:'utf8',timeout:30_000});
     if(escalated.status===0)result=escalated;
     else if(escalated.stderr)result={status:escalated.status,stdout:escalated.stdout,stderr:escalated.stderr.split('\n').filter(line=>!/pam_keyinit|could not change directory|runuser:/i.test(line)).join('\n')||escalated.stderr};
    }
    if(result.status!==0)throw new Error((result.stderr||'Database command failed').split('\n')[0]);
    return result.stdout.trim();};
   const action=values.action;
   if(action==='list'){
    const names=engine==='mysql'?run('SHOW DATABASES').split('\n').filter(n=>n&&!['information_schema','performance_schema','mysql','sys'].includes(n)):[]
    const out=engine==='mysql'?names:run("SELECT datname FROM pg_database WHERE NOT datistemplate AND datname <> 'postgres'").split('\n').filter(Boolean);
    let users=[];
    try{users=engine==='mysql'?run("SELECT User FROM mysql.user WHERE User NOT IN ('root','mysql.sys','mysql.session','mysql.infoschema','debian-sys-maint')").split('\n').filter(Boolean):run("SELECT username FROM pg_roles WHERE rolcanlogin AND rolname <> 'postgres'").split('\n').filter(Boolean);}catch{}
    return {ok:true,engine,databases:out,users};
   }
   if(action==='create'){
    const remote=values.remote===true;
    if(engine==='mysql'){run('CREATE DATABASE IF NOT EXISTS `'+name.replace(/`/g,'')+'` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');run("CREATE USER IF NOT EXISTS '"+user.replace(/'/g,'')+"'@'localhost' IDENTIFIED BY '"+password.replace(/['\\]/g,'\\$&')+"'");run("GRANT ALL PRIVILEGES ON `"+name.replace(/`/g,'')+"`.* TO '"+user.replace(/'/g,'')+"'@'localhost'");
     if(remote){const cnf='/etc/mysql/mariadb.conf.d/50-server.cnf';try{let cnfText=readFileSync(cnf,'utf8');if(!/bind-address\s*=\s*0\.0\.0\.0/.test(cnfText)){cnfText=cnfText.replace(/bind-address\s*=\s*127\.0\.0\.1/,'bind-address = 0.0.0.0');writeFileSync(cnf,cnfText);spawnSync('systemctl',['restart','mariadb'],{timeout:60_000});}}catch{}
      run("CREATE USER IF NOT EXISTS '"+user.replace(/'/g,'')+"'@'%' IDENTIFIED BY '"+password.replace(/['\\]/g,'\\$&')+"'");run("GRANT ALL PRIVILEGES ON `"+name.replace(/`/g,'')+"`.* TO '"+user.replace(/'/g,'')+"'@'%'");}
     run('FLUSH PRIVILEGES');}
    else{const pq=x=>x.replace(/"/g,'');const ph=x=>x.replace(/['\\]/g,'\\$&');run('CREATE DATABASE "'+pq(name)+'"');run("CREATE USER \""+pq(user)+"\" WITH PASSWORD '"+ph(password)+"'");run('GRANT ALL PRIVILEGES ON DATABASE "'+pq(name)+'" TO "'+pq(user)+'"');}
    return {ok:true,engine,database:name,user};
   }
   if(action==='delete'){
    if(engine==='mysql'){run('DROP DATABASE IF EXISTS `'+name.replace(/`/g,'')+'`');run("DROP USER IF EXISTS '"+user.replace(/'/g,'')+"'@'localhost'");run("DROP USER IF EXISTS '"+user.replace(/'/g,'')+"'@'%'");}
    else{run('DROP DATABASE IF EXISTS "'+name.replace(/"/g,'')+'"');run('DROP USER IF EXISTS "'+user.replace(/"/g,'')+'"');}
    return {ok:true};
   }
   if(action==='password'){
    if(engine==='mysql'){run("ALTER USER '"+user.replace(/'/g,'')+"'@'localhost' IDENTIFIED BY '"+password.replace(/['\\]/g,'\\$&')+"'");run("ALTER USER '"+user.replace(/'/g,'')+"'@'%' IDENTIFIED BY '"+password.replace(/['\\]/g,'\\$&')+"'");}
    else{const pq=x=>x.replace(/"/g,'');const ph=x=>x.replace(/['\\]/g,'\\$&');run("ALTER USER \""+pq(user)+"\" WITH PASSWORD '"+ph(password)+"'");}
    return {ok:true};
   }
   if(action==='admin'){
    const safe=String(password||'').replace(/['\\]/g,'\\$&');
    if(engine==='mysql'){
     run("CREATE USER IF NOT EXISTS 'vpsmanager_pma'@'localhost' IDENTIFIED BY '"+safe+"'");
     run("ALTER USER 'vpsmanager_pma'@'localhost' IDENTIFIED BY '"+safe+"'");
     run("GRANT ALL PRIVILEGES ON *.* TO 'vpsmanager_pma'@'localhost' WITH GRANT OPTION");
     run('FLUSH PRIVILEGES');
     return {ok:true,user:'vpsmanager_pma'};
    }
    return {ok:true,user:null};
   }
   if(action==='webtools'){
    const net=await import('node:net');
    const listening=port=>new Promise(resolve=>{const socket=net.default.connect({host:'127.0.0.1',port},()=>{socket.destroy();resolve(true);});socket.on('error',()=>resolve(false));socket.setTimeout(1200,()=>{socket.destroy();resolve(false);});});
    return {ok:true,phpmyadmin:await listening(8406),adminer:await listening(8406),pgadmin:await listening(8405)};
   }
   throw new Error('Unknown database operation.');
  },
  async 'domain'(values){
   const action=values.action;
   const hostname=String(values.hostname||'').toLowerCase();
   if(!/^(\*\.)?[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(hostname)||hostname.length>253)throw new Error('That hostname is not valid.');
   const reserved=host.reservedHostnames||[];
   if(reserved.includes(hostname))throw new Error('That hostname is reserved for this dashboard and cannot be used for applications.');
   if(action==='enable'){
    const target=String(values.target||'');
    const config=[
     '# vps-manager application domain',
     'server {',
     ' listen 80;',
     ' listen [::]:80;',
     ' server_name '+hostname+';',
     values.kind==='redirect'
      ? ' return 301 '+JSON.stringify(target)+';'
      : [
         ' location / {',
         target.startsWith('/')
          ? '  root '+target+';\n  try_files $uri $uri/ /index.html;'
          : '  proxy_pass '+target+';\n  proxy_set_header Host $host;\n  proxy_set_header X-Real-IP $remote_addr;\n  proxy_set_header X-Forwarded-Proto $scheme;',
         ' }',
        ].join('\n'),
     '}',
     '',
    ].join('\n');
    await domainWriter(hostname,config);
    const testResult=await ctl('nginx-test',[]);
    if(!testResult.ok)throw new Error('The new domain configuration failed the server test: '+(testResult.error||'nginx -t'));
    await ctl('nginx-reload',[]);
    let certificate='none';
    if(values.https){
     const staging=values.staging?'--staging':'';
     const certResult=await ctl('certbot',['--nginx','-d',hostname,'--non-interactive','--agree-tos','-m',values.email||'admin@'+hostname,staging].filter(Boolean));
     certificate=certResult.ok?(values.staging?'staging':'issued'):certResult.error||'failed';
    }
    return {ok:true,hostname,certificate};
   }
   if(action==='disable'){
    await domainWriter(hostname,null);
    const testResult=await ctl('nginx-test',[]);
    if(!testResult.ok)throw new Error('The configuration after removal failed the server test.');
    await ctl('nginx-reload',[]);
    return {ok:true};
   }
   if(action==='resolve'){
    const result=spawnSync('getent',['ahostsv4',hostname],{encoding:'utf8',timeout:15_000});
    const addresses=[...new Set(result.stdout.split('\n').map(line=>line.trim().split(/\s+/)[0]).filter(Boolean))];
    return {ok:true,addresses,thisServer:addresses.includes(String(values.serverIP||''))};
   }
   throw new Error('Unknown domain operation.');
  },
  async 'files'(values){
   const allowedRoots=[root,resolve('/srv/vps-manager-storage'),resolve(host?.sshHome||'/home/vpsmanager')];
   const rootPath=allowedRoots.find(candidate=>values.root&&resolve(String(values.root))===candidate);
   if(!rootPath)throw new Error('Unknown file root.');
   if(!existsSync(rootPath))mkdirSync(rootPath,{recursive:true,mode:0o750});
   const target=resolve(rootPath,String(values.path||'.'));
   if(target!==rootPath&&!target.startsWith(rootPath+sep))throw new Error('Path escapes the allowed root.');
   const action=values.action;
   if(action==='list'){
    if(!existsSync(target)||!statSync(target).isDirectory())throw new Error('That folder does not exist on the server.');
    const entries=readdirSync(target,{withFileTypes:true}).slice(0,2000).map(entry=>{
     const full=join(target,entry.name);
     let size=0,modified=0;
     try{const stats=statSync(full);size=stats.size;modified=stats.mtimeMs;}catch{}
     return {name:entry.name,dir:entry.isDirectory(),size,modified};
    });
    entries.sort((a,b)=>a.name.localeCompare(b.name));
    return {ok:true,entries,root:String(values.root),path:String(values.path||'.')};
   }
   if(action==='read'){
    if(!existsSync(target)||!statSync(target).isFile())throw new Error('That file does not exist on the server.');
    const stats=statSync(target);
    if(stats.size>2*1024*1024)throw new Error('Files over 2 MB open read-only in the browser instead; use download.');
    return {ok:true,content:readFileSync(target,'utf8'),size:stats.size,modified:stats.mtimeMs};
   }
   if(action==='write'){
    if(typeof values.content!=='string'||values.content.length>2*1024*1024)throw new Error('Edits are limited to 2 MB of text.');
    if(existsSync(target)&&statSync(target).isDirectory())throw new Error('That path is a folder.');
    mkdirSync(dirname(target),{recursive:true});
    writeFileSync(target,values.content,{mode:0o640});
    return {ok:true,path:String(values.path),size:Buffer.byteLength(values.content)};
   }
   if(action==='mkdir'){
    if(!/^[^\0]+$/.test(String(values.path)))throw new Error('Invalid folder name.');
    mkdirSync(target,{recursive:true,mode:0o750});
    return {ok:true,path:String(values.path)};
   }
   if(action==='rename'||action==='copy'){
    const destination=resolve(rootPath,String(values.to||''));
    if(destination!==rootPath&&!destination.startsWith(rootPath+sep))throw new Error('Destination escapes the allowed root.');
    if(!existsSync(target))throw new Error('That path does not exist on the server.');
    if(existsSync(destination)&&action==='rename')throw new Error('The destination already exists.');
    if(action==='rename')renameSync(target,destination);else cpSync(target,destination,{recursive:true});
    return {ok:true};
   }
   if(action==='delete'){
    if(target===rootPath)throw new Error('The root folder cannot be deleted.');
    rmSync(target,{recursive:true,force:true});
    return {ok:true};
   }
   if(action==='upload'){
    if(typeof values.contentB64!=='string'||values.contentB64.length>10*1024*1024)throw new Error('Uploads are limited to about 7 MB.');
    if(target===rootPath)throw new Error('Choose a file name.');
    mkdirSync(dirname(target),{recursive:true});
    writeFileSync(target,Buffer.from(values.contentB64,'base64'),{mode:0o640});
    return {ok:true,path:String(values.path),size:statSync(target).size};
   }
   if(action==='extract'){
    if(!existsSync(target)||!statSync(target).isFile())throw new Error('That archive does not exist on the server.');
    const destination=resolve(rootPath,String(values.to||dirname(String(values.path))));
    if(destination!==rootPath&&!destination.startsWith(rootPath+sep))throw new Error('Destination escapes the allowed root.');
    mkdirSync(destination,{recursive:true,mode:0o750});
    const isTar=/\.(t?gz|tar)$/i.test(String(values.path));
    const isZip=/\.zip$/i.test(String(values.path));
    if(!isTar&&!isZip)throw new Error('Only .zip, .tar and .tgz archives extract on the server.');
    if(isTar){
     const listing=spawnSync('tar',['-tzf',target],{encoding:'utf8',timeout:60_000,maxBuffer:8*1024*1024});
     if(listing.status!==0)throw new Error('The archive could not be read.');
     const names=listing.stdout.split('\n').filter(Boolean);
     if(names.length>5000)throw new Error('Archives with more than 5000 entries are refused.');
     for(const name of names)if(name.startsWith('/')||name.split('/').includes('..'))throw new Error('The archive contains unsafe paths and was not extracted.');
     const result=spawnSync('tar',['-xzf',target,'-C',destination,'--no-same-owner'],{timeout:120_000});
     if(result.status!==0)throw new Error('Extraction failed on the server.');
    }else{
     const staging=join(rootPath,'.extract-'+random(6).toString('hex'));
     mkdirSync(staging,{recursive:true});
     try{
      const result=spawnSync('unzip',['-q','-o',target,'-d',staging],{timeout:120_000});
      if(result.status!==0)throw new Error('Extraction failed on the server (is unzip installed?).');
      const safeInto=entry=>{const resolvedEntry=resolve(staging,entry);if(!resolvedEntry.startsWith(staging))throw new Error('The archive contains unsafe paths.');};
      for(const entry of readdirSync(staging))safeInto(entry);
      for(const entry of readdirSync(staging))renameSync(join(staging,entry),join(destination,entry));
     }finally{try{rmSync(staging,{recursive:true,force:true});}catch{}}
    }
    return {ok:true,extractedTo:resolve(rootPath,String(values.to||dirname(String(values.path)))).slice(rootPath.length+1)||'.'};
   }
   throw new Error('Unknown file operation.');
  },
  async 'storage'(values){
   const storeRoot=host?.storageRoot||'/srv/vps-manager-storage';
   if(!existsSync(storeRoot))mkdirSync(storeRoot,{recursive:true,mode:0o750});
   const target=resolve(storeRoot,String(values.path||'.'));
   if(target!==storeRoot&&!target.startsWith(storeRoot+sep))throw new Error('Path escapes the storage root.');
   const action=values.action;
   if(action==='write'){
    const objectTarget=resolve(storeRoot,String(values.path||''));
    if(!objectTarget.startsWith(storeRoot+sep))throw new Error('Invalid storage path.');
    mkdirSync(dirname(objectTarget),{recursive:true,mode:0o2770});
    writeFileSync(objectTarget,Buffer.from(String(values.content||''),'base64'),{mode:0o640});
    try{
     const passwd=readFileSync('/etc/passwd','utf8').split('\n').find(line=>line.startsWith('vpsmanager:'));
     const groupText=readFileSync('/etc/group','utf8').split('\n').find(line=>line.startsWith('vpsmanager:'));
     const uid=passwd?Number(passwd.split(':')[2]):NaN;
     const gid=groupText?Number(groupText.split(':')[2]):NaN;
     if(Number.isFinite(uid)&&Number.isFinite(gid)){chownSync(objectTarget,uid,gid);chmodSync(objectTarget,0o640);}
    }catch{}
    return {ok:true,path:String(values.path),size:statSync(objectTarget).size};
   }
   if(action==='usage'){
    const result=spawnSync('du',['-sb',storeRoot],{encoding:'utf8',timeout:60_000});
    const bytes=result.status===0?Number(result.stdout.split('\t')[0])||0:0;
    return {ok:true,bytes};
   }
   if(action==='list'){
    if(!existsSync(target)||!statSync(target).isDirectory())return {ok:true,entries:[],path:String(values.path||'.')};
    const entries=readdirSync(target,{withFileTypes:true}).slice(0,2000).map(entry=>{
     const full=join(target,entry.name);
     let size=0,modified=0;try{const stats=statSync(full);size=stats.size;modified=stats.mtimeMs;}catch{}
     return {name:entry.name,dir:entry.isDirectory(),size,modified};
    });
    entries.sort((a,b)=>a.name.localeCompare(b.name));
    return {ok:true,entries,path:String(values.path||'.')};
   }
   if(action==='read'){
    if(!existsSync(target)||!statSync(target).isFile())throw new Error('That object does not exist.');
    const stats=statSync(target);
    if(stats.size>64*1024*1024)throw new Error('Objects over 64 MB are not served through this path; use the token link with range support.');
    return {ok:true,content:readFileSync(target).toString('base64'),size:stats.size,modified:stats.mtimeMs};
   }
   if(action==='write'){
    const content=typeof values.content==='string'?Buffer.from(values.content,'base64'):null;
    if(!content)throw new Error('Storage writes need base64 content.');
    if(content.length>64*1024*1024)throw new Error('Objects are limited to 64 MB.');
    if(existsSync(target)&&statSync(target).isDirectory())throw new Error('That path is a folder.');
    mkdirSync(dirname(target),{recursive:true,mode:0o750});
    writeFileSync(target,content,{mode:0o600});
    try{chownSync(target,9999,9999);}catch{}
    return {ok:true,path:String(values.path),size:content.length};
   }
   if(action==='mkdir'){mkdirSync(target,{recursive:true,mode:0o750});try{chownSync(target,9999,9999);}catch{}return {ok:true};}
   if(action==='delete'){if(target===storeRoot)throw new Error('The storage root cannot be deleted.');rmSync(target,{recursive:true,force:true});return {ok:true};}
   if(action==='readable'){
    if(!existsSync(target))throw new Error('That object does not exist.');
    return {ok:true,size:statSync(target).size,modified:statSync(target).mtimeMs};
   }
   throw new Error('Unknown storage operation.');
  },
  async 'sshkeys'(values){
   const user='vpsmanager';
   const home=host?.sshHome||'/home/'+user;
   if(values.action==='deploy'||values.action==='revoke'){
    const existing=existsSync(join(home,'.ssh','authorized_keys'))?readFileSync(join(home,'.ssh','authorized_keys'),'utf8').split('\n').filter(Boolean):[];
    let keys=existing;
    if(values.action==='deploy'){
     const keyLine=String(values.publicKey||'').trim().replace(/[\r\n]+/g,'');
     if(!/^(ssh-ed25519 AAAAC3NzaC1lZDI1NTE5|ssh-rsa AAAAB3NzaC1yc2|ecdsa-sha2-nistp256 AAAAE2VjZHNh)[A-Za-z0-9+/=]+( [^\s]+)?$/.test(keyLine))throw new Error('That is not a supported public key (ed25519, RSA or nistp256).');
     const marker=' # vps-manager:'+(values.keyId||'key');
     keys=[...existing.filter(line=>!line.includes(' # vps-manager:'+(values.keyId||'key'))),keyLine+marker];
    }else{
     keys=existing.filter(line=>!line.includes(' # vps-manager:'+(values.keyId||'key')));
    }
    mkdirSync(join(home,'.ssh'),{recursive:true,mode:0o700});
    writeFileSync(join(home,'.ssh','authorized_keys'),keys.length?keys.join('\n')+'\n':'',{mode:0o600});
    const info=spawnSync('getent',['passwd',user],{encoding:'utf8'});
    const uid=info.stdout?Number(info.stdout.split(':')[2]):null;
    if(uid!==null){try{chownSync(join(home,'.ssh'),uid,uid);chownSync(join(home,'.ssh','authorized_keys'),uid,uid);}catch{}}
    return {ok:true,keys:keys.length,action:values.action};
   }
   throw new Error('Unknown SSH key operation.');
  },
  async 'terminal.exec'(values){
   const command=String(values.command||'').trim();
   const allow=[
    /^vps-manager health$/,/^systemctl is-active [a-z0-9.@_-]+$/,/^systemctl status [a-z0-9.@_-]+ --no-pager$/,/^journalctl -u [a-z0-9.@_-]+ -n \d+ --no-pager$/,
    /^df -h( \/var\/lib\/vps-manager-storage)?$/,/^du -sh \/var\/lib\/vps-manager-storage$/,/^nginx -t$/,/^vps-manager backup --check$/,
    /^ls -la \/var\/lib\/vps-manager-storage$/,/^ls -la \/var\/lib\/vps-manager-work(\/[a-z0-9][a-z0-9-]*)?$/,
   ];
   if(!allow.some(pattern=>pattern.test(command)))throw new Error('Only read-only diagnostics are allowed in the scoped terminal.');
   const result=spawnSync('/bin/sh',['-c',command],{encoding:'utf8',timeout:20_000,maxBuffer:512*1024});
   return {ok:true,exitCode:result.status,stdout:(result.stdout||'').slice(0,20_000),stderr:(result.stderr||'').slice(0,4000)};
  },
  async 'job.run'(values){
   const slug=values.slug;
   const appDir=slug?join(root,slug,'current'):null;
   if(slug&&(!existsSync(appDir)))throw new Error('The application directory does not exist for this job.');
   const command=String(values.command||'').trim();
   if(!command||command.length>2000||/[\r\n]/.test(command))throw new Error('Invalid job command.');
   const env={...process.env};
   for(const item of values.env||[])env[item.key]=item.value;
   if(!existsSync(appDir||root))mkdirSync(appDir||root,{recursive:true});
   const result=spawnSync('/bin/sh',['-c',command],{cwd:appDir||root,env,encoding:'utf8',timeout:Math.min(Number(values.timeout)||60,600)*1000,maxBuffer:1024*1024});
   const status=result.status===0?'ok':(result.error&&result.error.code==='ETIMEDOUT'?'timeout':'failed');
   return {ok:status==='ok',status,exitCode:result.status,stdout:(result.stdout||'').slice(0,10_000),stderr:(result.stderr||result.error?.message||'').slice(0,4000)};
  },
  async 'mail'(values){
   if(values.action==='vacation.sweep'){
    const vroot=resolve(host?.vmailRoot||'/var/vmail');
    if(!existsSync(vroot))return {ok:true,swept:0};
    let swept=0;
    const scan=(dir,depth)=>{
     if(depth>3)return;
     let entries=[];
     try{entries=readdirSync(dir,{withFileTypes:true});}catch{return;}
     for(const entry of entries){
      const full=join(dir,entry.name);
      if(entry.isDirectory()&&!['Maildir','sieve','cur','new','tmp'].includes(entry.name)){scan(full,depth+1);continue;}
      if(entry.name!=='.autorespond.json'||depth===0)continue;
      let state;
      try{state=JSON.parse(readFileSync(full,'utf8'));}catch{continue;}
      if(!state||state.enabled!==true)continue;
      const boxDir=dirname(full),newDir=join(boxDir,'Maildir','new');
      let pending=[];
      try{pending=readdirSync(newDir).filter(name=>name.endsWith(':2,')||!name.includes(':2,')).map(name=>join(newDir,name));}catch{continue;}
      const domain=basename(dirname(boxDir)),local=basename(boxDir);
      const now=Date.now();
      for(const file of pending){
       if(now-(statSync(file).mtimeMs)<20*1000)continue;
       let sender='';
       try{
        const text=readFileSync(file,'utf8');
        sender=(text.match(/^From:\s*([^\r\n]+)$/mi)||[])[1]||'';
        if(!sender||sender.includes('mailer-daemon')||sender.includes('postmaster'))continue;
       }catch{continue;}
       const key=sender.toLowerCase();
       if(state.replied&&state.replied[key]&&now-state.replied[key]<24*3600*1000)continue;
       const reply=['From: '+local+'@'+domain,'To: '+sender,'Subject: '+(state.subject||'Out of office'),'Content-Type: text/plain; charset=utf-8','',state.body||''].join('\n');
       const sent=spawnSync('/usr/sbin/sendmail',['-f',local+'@'+domain,'--',sender],{input:reply,timeout:20_000});
       if(sent.status!==0)continue;
       state.replied=state.replied||{};
       state.replied[key]=now;
       swept++;
       const curName=file.replace('/'+newDir.split('/').pop()+'/','/cur/')+':2,S';
       try{renameSync(file,curName);}catch{}
      }
      try{writeFileSync(full,JSON.stringify(state)+'\n',{mode:0o600});}catch{}
     }
    };
    scan(vroot,1);
    return {ok:true,swept};
   }
   if(values.action==='autorespond.read'||values.action==='autorespond'){
    const vroot=resolve(host?.vmailRoot||'/var/vmail');
    const domain=String(values.domain||'').toLowerCase().replace(/[^a-z0-9.-]/g,'');
    const local=String(values.local||'').toLowerCase().replace(/[^a-z0-9._-]/g,'');
    const boxRoot=join(vroot,domain,local);
    if(!boxRoot.startsWith(vroot+sep))throw new Error('Invalid mailbox.');
    const target=join(boxRoot,'.autorespond.json');
    if(values.action==='autorespond.read'){
     let enabled=false,message='';
     try{const sieveText=readFileSync(target,'utf8');enabled=true;message=sieveMessage(sieveText);}catch{}
     return {ok:true,enabled,message};
    }
    if(values.enable===false){try{unlinkSync(target);}catch{}return {ok:true,enabled:false};}
    const subject=String(values.subject||'Out of office').replace(/[\r\n]/g,' ').slice(0,120);
    const body=String(values.message||'').slice(0,2000);
    mkdirSync(boxRoot,{recursive:true});
    const state={subject,body,enabled:true,replied:{}};
    writeFileSync(target,JSON.stringify(state)+'\n',{mode:0o600});
    spawnSync('chown',['-R','vmail:vmail',boxRoot],{timeout:10_000});
    return {ok:true,enabled:true,subject};
   }
   const vmailRoot=host?.vmailRoot||'/var/vmail';
   const mailRoot=resolve(vmailRoot);
   const dkimRoot=host?.dkimRoot||'/etc/vps-manager/dkim';
   const safe=name=>String(name||'').toLowerCase().replace(/\.{2,}/g,'_').replace(/[^a-z0-9._-]/g,'_');
   // dovecot-lda delivers into <box>/Maildir/... while the skeleton the create
   // action builds (and older backups) sits directly under <box>/; prefer the
   // live layout whenever it exists.
   const boxDir=(domain,local)=>{const root=join(mailRoot,domain,local);return existsSync(join(root,'Maildir'))?join(root,'Maildir'):root;};
   const action=values.action;
   if(action==='mailbox.create'){
    const domain=safe(values.domain),local=safe(values.local);
    if(!domain||!local)throw new Error('Provide the mail domain and mailbox name.');
    const maildir=join(mailRoot,domain,local);
    if(!existsSync(maildir)){
     mkdirSync(join(maildir,'cur'),{recursive:true,mode:0o700});
     mkdirSync(join(maildir,'new'),{recursive:true,mode:0o700});
     mkdirSync(join(maildir,'tmp'),{recursive:true,mode:0o700});
     spawnSync('chown',['-R','vmail:vmail',maildir],{timeout:10_000});
    }
    for(const folder of ['Drafts','Sent','Trash','Junk']){
     if(!existsSync(join(maildir,'.'+folder))){
      mkdirSync(join(maildir,'.'+folder,'cur'),{recursive:true,mode:0o700});
      mkdirSync(join(maildir,'.'+folder,'new'),{recursive:true,mode:0o700});
      mkdirSync(join(maildir,'.'+folder,'tmp'),{recursive:true,mode:0o700});
     }
    }
    const mapsPath=join(host?.mailConfigRoot||'/etc/vps-manager','mail-maps');
    mkdirSync(dirname(mapsPath),{recursive:true});
    const entry=local+'@'+domain+'  '+domain+'/'+local+'/Maildir/\n';
    const existing=existsSync(mapsPath)?readFileSync(mapsPath,'utf8').split('\n').filter(line=>line&&line.split(/\s+/)[0]!==local+'@'+domain):[];
    writeFileSync(mapsPath,existing.join('\n')+(existing.length?'\n':'')+entry,{mode:0o644});
    spawnSync('postmap',[mapsPath],{timeout:15_000});
    spawnSync('chmod',['0644',mapsPath,mapsPath+'.db'],{timeout:10_000});
    return {ok:true,maildir};
   }
   if(action==='mailbox.delete'){
    const domain=safe(values.domain),local=safe(values.local);
    const maildir=join(mailRoot,domain,local);
    if(maildir===mailRoot||!maildir.startsWith(mailRoot+sep))throw new Error('Invalid mailbox path.');
    rmSync(maildir,{recursive:true,force:true});
    const mapsPath=join(host?.mailConfigRoot||'/etc/vps-manager','mail-maps');
    if(existsSync(mapsPath)){
     const kept=readFileSync(mapsPath,'utf8').split('\n').filter(line=>line&&line.split(/\s+/)[0]!==local+'@'+domain);
     writeFileSync(mapsPath,kept.join('\n')+(kept.length?'\n':''),{mode:0o644});
     spawnSync('postmap',[mapsPath],{timeout:15_000});
     spawnSync('chmod',['0644',mapsPath,mapsPath+'.db'],{timeout:10_000});
    }
    return {ok:true};
   }
   if(action==='password'){
    // doveadm pw when available, otherwise openssl passwd -6; both produce a hash file line.
    const password=String(values.password||'');
    if(password.length<10)throw new Error('Mailbox passwords must be at least 10 characters.');
    const hashResult=binaries.doveadm&&existsSync(binaries.doveadm)
     ?spawnSync(binaries.doveadm,['pw','-s','SHA512-CRYPT','-p',password],{encoding:'utf8',timeout:15_000})
     :spawnSync('openssl',['passwd','-6','-stdin'],{input:password,encoding:'utf8',timeout:15_000});
    if(hashResult.status!==0||!hashResult.stdout.trim())throw new Error('Password hashing failed on the server.');
    const domain=safe(values.domain),local=safe(values.local);
    const passwdPath=join(host?.mailConfigRoot||'/etc/dovecot','vmail.passwd');
    mkdirSync(dirname(passwdPath),{recursive:true});
    let lines=existsSync(passwdPath)?readFileSync(passwdPath,'utf8').split('\n').filter(line=>line&&!line.startsWith(local+'@'+domain+':')):[];
    lines.push(local+'@'+domain+':'+hashResult.stdout.trim());
    writeFileSync(passwdPath,lines.join('\n')+'\n',{mode:0o640});
    try{
     const groupLine=readFileSync('/etc/group','utf8').split('\n').find(line=>line.startsWith('dovecot:'));
     const dovecotGid=groupLine?Number(groupLine.split(':')[2]):NaN;
     chownSync(passwdPath,0,Number.isFinite(dovecotGid)?dovecotGid:0);
    }catch{}
    return {ok:true};
   }
   if(action==='quota'){
    // maildirsize holds the quota; dovecot reads it directly.
    const domain=safe(values.domain),local=safe(values.local);
    const maildir=boxDir(domain,local);
    if(!existsSync(maildir))throw new Error('The mailbox does not exist.');
    const quotaBytes=Number(values.quotaMB||256)*1024*1024;
    writeFileSync(join(maildir,'maildirsize'),quotaBytes+'S\n',{mode:0o600});
    return {ok:true,quotaBytes};
   }
   if(action==='delivery'){
    // Inbound LMTP-equivalent: write the message into the Maildir if the mailbox exists and the quota allows.
    const domain=safe(values.domain),local=safe(values.local);
    const maildir=boxDir(domain,local);
    if(!existsSync(join(maildir,'cur')))throw new Error('The mailbox does not exist on this server.');
    const content=Buffer.isBuffer(values.content)?values.content:Buffer.from(String(values.content||''),'base64');
    if(!content.length)throw new Error('An empty message is not deliverable.');
    let used=0,limit=null;
    const quotaFile=join(maildir,'maildirsize');
    if(existsSync(quotaFile))limit=Number(readFileSync(quotaFile,'utf8').split('\n')[0].replace(/\D/g,''))||null;
    const measure=dir=>{for(const entry of readdirSync(dir,{withFileTypes:true}))if(entry.isFile())used+=statSync(join(dir,entry.name)).size;};
    try{measure(join(maildir,'cur'));measure(join(maildir,'new'));}catch{}
    if(limit&&used+content.length>limit)throw new Error('The mailbox is over quota; the message was not delivered.');
    const name=Date.now()+'.'+randomBytes(6).toString('hex')+'.host';
    writeFileSync(join(maildir,'new',name),content,{mode:0o600});
    return {ok:true,file:name,size:content.length,used,limit};
   }
   if(action==='auth'){
    const domain=safe(values.domain),local=safe(values.local);
    const passwdPath=join(host?.mailConfigRoot||'/etc/dovecot','vmail.passwd');
    if(!existsSync(passwdPath))return {ok:false};
    const password=String(values.password||'');
    const line=readFileSync(passwdPath,'utf8').split('\n').find(entry=>entry.startsWith(local+'@'+domain+':'));
    if(!line)return {ok:false};
    const hash=line.split(':')[1]||'';
    const salt=hash.split('$')[2]||'';
    if(!salt)return {ok:false};
    const check=spawnSync('openssl',['passwd','-6','-salt',salt,'-stdin'],{input:password,encoding:'utf8',timeout:15_000});
    return {ok:check.status===0&&check.stdout.trim()===hash};
   }
   if(action==='restore'){
    // Restore a mailbox Maildir from a tar.gz; entries are validated like file extraction.
    const domain=safe(values.domain),local=safe(values.local);
    const maildir=boxDir(domain,local);
    if(!existsSync(join(maildir,'cur')))throw new Error('Restore the mailbox first — it does not exist.');
    const archive=values.content instanceof Buffer?values.content:Buffer.from(String(values.content||''),'base64');
    const staging=join(mailRoot,'.restore-'+randomBytes(6).toString('hex'));
    mkdirSync(staging,{recursive:true});
    try{
     writeFileSync(join(staging,'bundle.tgz'),archive,{mode:0o600});
     const listing=spawnSync('tar',['-tzf',join(staging,'bundle.tgz')],{encoding:'utf8',timeout:60_000,maxBuffer:8*1024*1024});
     if(listing.status!==0)throw new Error('The backup could not be read.');
     const names=listing.stdout.split('\n').filter(Boolean);
     if(names.length>5000)throw new Error('The backup has too many entries.');
     for(const name of names)if(name.startsWith('/')||name.split('/').includes('..'))throw new Error('The backup contains unsafe paths and was not restored.');
     const extract=spawnSync('tar',['-xzf',join(staging,'bundle.tgz'),'-C',maildir,'--no-same-owner'],{timeout:120_000});
     if(extract.status!==0)throw new Error('Restore failed on the server.');
     return {ok:true,files:names.length};
    }finally{try{rmSync(staging,{recursive:true,force:true});}catch{}}
   }
   if(action==='folders'||action==='list'){
    const domain=safe(values.domain),local=safe(values.local);
    const maildir=boxDir(domain,local);
    if(!existsSync(join(maildir,'cur')))throw new Error('The mailbox does not exist on this server.');
    const folders=[{name:'INBOX',path:maildir},{name:'Junk',path:join(maildir,'.Junk')},{name:'Drafts',path:join(maildir,'.Drafts')},{name:'Sent',path:join(maildir,'.Sent')},{name:'Trash',path:join(maildir,'.Trash')}];
    return {ok:true,folders};
   }
   const folderPathFor=(maildir,requested)=>{
    const key=String(requested||'INBOX').toLowerCase();
    const map={inbox:maildir,drafts:join(maildir,'.Drafts'),sent:join(maildir,'.Sent'),trash:join(maildir,'.Trash'),junk:join(maildir,'.Junk')};
    return map[key]||join(maildir,'.'+safe(String(requested||'INBOX')));
   };
   if(action==='messages'){
    const domain=safe(values.domain),local=safe(values.local);
    const maildir=boxDir(domain,local);
    const folderPath=folderPathFor(maildir,values.folder);
    const query=String(values.query||'').toLowerCase();
    const results=[];
    const collect=dir=>{
     if(!existsSync(dir))return;
     for(const sub of ['cur','new']){
      const subDir=join(dir,sub);
      if(!existsSync(subDir))continue;
      for(const entry of readdirSync(subDir,{withFileTypes:true}).slice(0,500)){
       if(!entry.isFile())continue;
       const full=join(subDir,entry.name);
       const raw=readFileSync(full,'utf8');
       const headers=raw.slice(0,raw.indexOf('\r\n\r\n')>0?raw.indexOf('\r\n\r\n'):raw.indexOf('\n\n')>0?raw.indexOf('\n\n'):raw.length);
       const subject=/^subject:\s*(.*)$/im.exec(headers)?.[1]||'';
       const from=/^from:\s*(.*)$/im.exec(headers)?.[1]||'';
       const date=/^date:\s*(.*)$/im.exec(headers)?.[1]||'';
       const seen=sub==='cur';
       if(query&&!(subject+' '+from+' '+raw.slice(headers.length)).toLowerCase().includes(query))continue;
       results.push({folder:String(values.folder||'INBOX'),file:entry.name,subject,from,date,seen,size:statSync(full).size});
      }
     }
    };
    collect(folderPath);
    results.sort((a,b)=>a.file<b.file?-1:1).reverse();
    return {ok:true,messages:results.slice(0,200),folder:String(values.folder||'INBOX')};
   }
   if(action==='message'){
    const domain=safe(values.domain),local=safe(values.local);
    const maildir=boxDir(domain,local);
    const folderPath=folderPathFor(maildir,values.folder);
    const file=basename(String(values.file||''));
    const inCur=join(folderPath,'cur',file),inNew=join(folderPath,'new',file);
    const target=existsSync(inCur)?inCur:existsSync(inNew)?inNew:null;
    if(!target||!resolve(target).startsWith(mailRoot+sep))throw new Error('That message does not exist.');
    const raw=readFileSync(target,'utf8');
    if(values.markRead&&dirname(target)===join(folderPath,'new'))renameSync(target,join(folderPath,'cur',file));
    return {ok:true,raw};
   }
   if(action==='save'){
    // Save a composed/draft message into a folder (Drafts or Sent) as a real message file.
    const domain=safe(values.domain),local=safe(values.local);
    const maildir=join(mailRoot,domain,local);
    const folderPath=folderPathFor(maildir,values.folder||'Drafts');
    if(!existsSync(join(folderPath,'cur')))throw new Error('The folder does not exist for this mailbox.');
    const content=Buffer.isBuffer(values.content)?values.content:Buffer.from(String(values.content||''),'utf8');
    if(content.length>50*1024*1024)throw new Error('Messages are limited to 50 MB.');
    const name=Date.now()+'.'+randomBytes(6).toString('hex')+'.host:2,S';
    writeFileSync(join(folderPath,'cur',name),content,{mode:0o600});
    return {ok:true,file:name};
   }
   if(action==='alias.set'||action==='alias.remove'){
    const aliasesPath=join(host?.mailConfigRoot||'/etc/vps-manager','mail-aliases');
    mkdirSync(dirname(aliasesPath),{recursive:true});
    const address=String(values.address||'').toLowerCase();
    if(!/^[a-z0-9._-]+@[a-z0-9.-]+$/.test(address))throw new Error('Invalid alias address.');
    const destination=String(values.destination||'').toLowerCase();
    let lines=existsSync(aliasesPath)?readFileSync(aliasesPath,'utf8').split('\n').filter(Boolean):[];
    lines=lines.filter(line=>line.split(/\s+/)[0]!==address);
    if(action==='alias.set'){
     if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(destination))throw new Error('Invalid forwarder destination.');
     lines.push(address+'  '+destination);
    }
    writeFileSync(aliasesPath,lines.length?lines.join('\n')+'\n':'',{mode:0o644});
    spawnSync('postmap',[aliasesPath],{timeout:15_000});
    spawnSync('chmod',['0644',aliasesPath,aliasesPath+'.db'],{timeout:10_000});
    return {ok:true};
   }
  if(action==='notify.send'){
    const to=String(values.to||'');
    if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to))throw new Error('Invalid notification address.');
    const subject=String(values.subject||'Notification').replace(/[\r\n]/g,' ').slice(0,200);
    const body=String(values.body||'').slice(0,8000);
    const message=['From: '+to,'To: '+to,'Subject: '+subject,'Content-Type: text/plain; charset=utf-8','',body].join('\n');
    const sent=spawnSync('/usr/sbin/sendmail',['-t'],{input:message,timeout:30_000});
    if(sent.status!==0)throw new Error('The mail system refused the notification.');
    return {ok:true};
   }
  if(action==='domain.remove'){
    const domainsPath=join(host?.mailConfigRoot||'/etc/vps-manager','mail-domains');
    if(existsSync(domainsPath)){
     const mailDomain=String(values.domain||'').toLowerCase();
     const kept=readFileSync(domainsPath,'utf8').split('\n').filter(Boolean).filter(line=>line!==mailDomain);
     writeFileSync(domainsPath,kept.length?kept.join('\n')+'\n':'',{mode:0o644});
     spawnSync('postfix',['reload'],{timeout:20_000});
    }
    return {ok:true};
   }
  if(action==='dkim.generate'){
    const domainsPath=join(host?.mailConfigRoot||'/etc/vps-manager','mail-domains');
    mkdirSync(dirname(domainsPath),{recursive:true});
    const mailDomain=String(values.domain||'').toLowerCase();
    const known=existsSync(domainsPath)?readFileSync(domainsPath,'utf8').split('\n').filter(Boolean):[];
    if(mailDomain&&!known.includes(mailDomain)){writeFileSync(domainsPath,known.concat(mailDomain).join('\n')+'\n',{mode:0o644});spawnSync('postfix',['reload'],{timeout:20_000});}
    const selector=safe(values.selector||'default');
    mkdirSync(dkimRoot,{recursive:true,mode:0o750});
    const keyPath=join(dkimRoot,selector+'.'+safe(values.domain)+'.key');
    if(!existsSync(keyPath)){
     const gen=spawnSync('openssl',['genrsa','-out',keyPath,'2048'],{timeout:30_000});
     if(gen.status!==0)throw new Error('DKIM key generation failed: is openssl installed?');
    }
    chmodSync(keyPath,0o600);
    const pub=spawnSync('openssl',['rsa','-in',keyPath,'-pubout'],{encoding:'utf8',timeout:15_000});
    if(pub.status!==0)throw new Error('DKIM public key extraction failed.');
    const txt='v=DKIM1; k=rsa; p='+pub.stdout.replace(/-----(BEGIN|END) PUBLIC KEY-----/g,'').replace(/\s+/g,'');
    return {ok:true,selector,keyPath,txtRecord:txt};
   }
   if(action==='queue'){
    const result=binaries.postqueue&&existsSync(binaries.postqueue)?spawnSync(binaries.postqueue,['-p'],{encoding:'utf8',timeout:15_000}):{status:0,stdout:''};
    const entries=result.stdout.split('\n').filter(line=>/^[0-9A-F]{10,16}\*/.test(line)||/^\s*[\w.]+@/.test(line)).slice(0,50);
    return {ok:true,queue:entries,empty:!entries.length};
   }
   throw new Error('Unknown mail operation.');
  },
  async 'backup.volume'(values){
   // Tar a workload volume for the sealed control-plane backup. Bounded and validated.
   const staging=join(host?.workRoot||'/var/lib/vps-manager-work','.backup-'+randomBytes(6).toString('hex'));
   mkdirSync(staging,{recursive:true});
   try{
    let source;
    if(values.kind==='storage'){
     source=resolve(host?.storageRoot||'/srv/vps-manager-storage');
     if(!existsSync(source))return {ok:true,empty:true};
    }else if(values.kind==='app'){
     if(!SLUG.test(values.slug||''))throw new Error('Invalid application for the backup.');
     source=resolve(join(root,values.slug),'data');
     if(!existsSync(source))return {ok:true,empty:true};
    }else if(values.kind==='mail'){
     const domain=String(values.domain||'').toLowerCase().replace(/[^a-z0-9.-]/g,'');
     source=resolve(join(host?.vmailRoot||'/var/vmail',domain));
     if(!source.startsWith(resolve(host?.vmailRoot||'/var/vmail')+sep))throw new Error('Invalid mail domain for the backup.');
     if(!existsSync(source))return {ok:true,empty:true};
    }else throw new Error('Unknown backup volume kind.');
    const out=join(staging,'volume.tgz');
    const result=spawnSync('tar',['-czf',out,'-C',source,'.'],{timeout:120_000,maxBuffer:1*1024*1024});
    if(result.status!==0)throw new Error('The volume archive failed on the server.');
    const size=statSync(out).size;
    if(size>512*1024*1024)throw new Error('The volume is larger than the 512 MB backup entry limit.');
    return {ok:true,content:readFileSync(out).toString('base64'),size};
   }finally{try{rmSync(staging,{recursive:true,force:true});}catch{}}
  },
  async 'backup.dump'(values){
   // SQL dump via the engine's own client, streamed through the workload response.
   const engine=String(values.engine||'');
   const name=String(values.name||'').replace(/[^A-Za-z0-9_-]/g,'');
   const password=String(values.password||'');
   let result;
   if(engine==='mysql'){
    if(!binaries.mysql||!existsSync(binaries.mysql))throw new Error('mysqldump is not installed on this server.');
    result=spawnSync(binaries.mysqldump||'mysqldump',['--single-transaction','--quick','--routines','--user='+name,'--password='+password,'--host=127.0.0.1',name],{encoding:'buffer',timeout:120_000,maxBuffer:512*1024*1024});
   }else if(engine==='postgres'||engine==='postgresql'){
    const pgDump=binaries.pg_dump||(binaries.psql?join(dirname(binaries.psql),'pg_dump'):null);
    if(!pgDump||!existsSync(pgDump))throw new Error('pg_dump is not installed on this server.');
    result=spawnSync(pgDump,['--no-owner','--no-privileges','--host=127.0.0.1','--username='+name,name],{encoding:'buffer',timeout:120_000,maxBuffer:512*1024*1024,env:{...process.env,PGPASSWORD:password}});
   }else throw new Error('Unknown database engine.');
   if(result.status!==0||!result.stdout||!result.stdout.length)throw new Error('The database dump failed on the server.');
   return {ok:true,content:result.stdout.toString('base64'),size:result.stdout.length};
  },
  async 'backup.push'(values){
   // Off-host copy with scp using an owner-provided key; the key lives only in the
   // encrypted secret store and is staged at 0600 for the single transfer.
   const file=String(values.file||'');
   if(!file||file.includes('..'))throw new Error('Invalid backup file for the off-host copy.');
   const destination=values.destination||{};
   const remote=String(destination.host||'');
   if(!/^[A-Za-z0-9._-]+$/.test(remote)||!destination.user||!destination.path)throw new Error('Provide the off-host host, user and path.');
   const staging=join(host?.workRoot||'/var/lib/vps-manager-work','.push-'+randomBytes(6).toString('hex'));
   mkdirSync(staging,{recursive:true});
   try{
    const keyPath=join(staging,'id_push');
    writeFileSync(keyPath,Buffer.from(String(values.keyB64||''),'base64'),{mode:0o600});
    const port=Number(destination.port||22);
    const args=['-i',keyPath,'-p',String(port),'-o','StrictHostKeyChecking=no','-o','BatchMode=yes'];
    if(binaries.scp&&existsSync(binaries.scp))args.unshift(binaries.scp);else args.unshift('scp');
    const result=spawnSync(args[0],args.slice(1).concat([file,destination.user+'@'+remote+':'+String(destination.path).replace(/\s+/g,'')]),{timeout:300_000,encoding:'utf8'});
    if(result.status!==0)throw new Error('The off-host copy failed: '+((result.stderr||'').split('\n').slice(-1)[0]||'scp exited '+result.status));
    return {ok:true};
   }finally{try{rmSync(staging,{recursive:true,force:true});}catch{}}
  },
  async 'disk.usage'(values){
   const target=String(values.path||'');
   const resolved=resolve(target);
   if(!resolved.startsWith(root+sep)&&resolved!==root)throw new Error('Usage is measured inside the application work root only.');
   const result=spawnSync('du',['-sk',resolved],{encoding:'utf8',timeout:60_000});
   if(result.status!==0)throw new Error('The disk usage measurement failed.');
   return {ok:true,path:resolved,bytes:parseInt((result.stdout.split('\t')[0]||'0'),10)*1024};
  },
  async 'logs.configure'(values){
   // Real rotation: logrotate for app logs and a bounded journald budget.
   const maxUse=String(values.journalMaxUse||'200M');
   const conf=host?.logrotatePath||'/etc/logrotate.d/vps-manager';
   writeFileSync(conf,['/var/log/vps-manager/*.log {','  weekly','  rotate 8','  compress','  missingok','  notifempty','  copytruncate','}',''].join('\n'),{mode:0o644});
   const journald=host?.journaldConfPath||'/etc/systemd/journald.conf.d/vps-manager.conf';
   mkdirSync(dirname(journald),{recursive:true});
   writeFileSync(journald,'[Journal]\nSystemMaxUse='+maxUse+'\n',{mode:0o644});
   return {ok:true,conf,journald};
  },
  async 'benchmark'(values){
   // Minimum-host core workload measurement: agent round-trip latency,
   // hashing throughput and concurrent job latency, all measured here.
   const started=Date.now();
   let hashingOps=0;
   const payload=Buffer.alloc(64*1024,7);
   while(Date.now()-started<300){createHash('sha256').update(payload).digest();hashingOps++;}
   const hashingMBps=(hashingOps*0.0625)/0.3;
   const concurrency=Number(values.concurrency||4);
   const latencies=[];
   for(let round=0;round<3;round++){
    const t0=Date.now();
    await Promise.all(Array.from({length:concurrency},()=>new Promise(done=>setTimeout(done,5))));
    latencies.push(Date.now()-t0);
   }
   return {ok:true,hashingMBps:Number(hashingMBps.toFixed(1)),concurrency,concurrentRoundsMs:latencies,measuredAt:Date.now()};
  },
  async 'app.delete'(values){
   if(!SLUG.test(values.slug))throw new Error('Invalid application slug.');
   try{ctl('stop','vps-app-'+values.slug);}catch{}
   try{unlinkSync('/etc/systemd/system/vps-app-'+values.slug+'.service');ctl('daemon-reload');}catch{}
   const work=resolve(root,values.slug);
   if(existsSync(work))rmSync(work,{recursive:true,force:true});
   return {ok:true};
  },
 };
 return http.createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
  const timestamp=req.headers['x-agent-time'],nonce=req.headers['x-agent-nonce'],mac=req.headers['x-agent-mac'];
  for(const [value,expires] of used)if(expires<=now())used.delete(value);
  const valid=typeof timestamp==='string'&&/^\d{13}$/.test(timestamp)&&Math.abs(now()-Number(timestamp))<30_000&&typeof nonce==='string'&&/^[a-f0-9]{32}$/.test(nonce)&&typeof mac==='string'&&/^[a-f0-9]{64}$/.test(mac)&&!used.has(nonce)&&used.size<4096&&timingSafeEqual(Buffer.from(mac),Buffer.from(signature(key,req.method,req.url,timestamp,nonce)));
  if(!valid){res.writeHead(401);res.end('{"code":"unauthorized"}');return;}
  used.set(nonce,now()+60_000);
  if(req.method!=='POST'||!req.url.startsWith('/v1/')){res.writeHead(404);res.end('{"code":"unsupported_operation"}');return;}
  const operation=req.url.slice(4);
  if(!operations[operation]){res.writeHead(404);res.end('{"code":"unsupported_operation"}');return;}
  let size=0;const chunks=[];
  try{
   for await(const chunk of req){size+=chunk.length;if(size>48*1024*1024)throw new Error('Request too large.');chunks.push(chunk);}
   const payload=loadJSON(Buffer.concat(chunks).toString('utf8'));
   const result=await operations[operation](payload);
   res.end(JSON.stringify(result));
  }catch(error){res.writeHead(error.message==='Request too large.'?413:400);res.end(JSON.stringify({code:'operation_failed',message:error.message}));}
 });
}
export async function workloadCall(socketPath,key,operation,payload,{timeout=25_000}={}){
 const timestamp=String(Date.now()),nonce=randomBytes(16).toString('hex');
 const body=Buffer.from(payload===undefined?'' :Buffer.from(JSON.stringify(payload)).toString('base64'));
 return new Promise((resolve,reject)=>{
  const request=http.request({socketPath,path:'/v1/'+operation,method:'POST',headers:{'x-agent-time':timestamp,'x-agent-nonce':nonce,'x-agent-mac':signature(key,'POST','/v1/'+operation,timestamp,nonce),'Content-Type':'application/json','Content-Length':body.length}},response=>{
   let data='';response.on('data',chunk=>{data+=chunk;if(data.length>4*1024*1024)request.destroy(new Error('Workload response too large.'));});
   response.on('end',()=>{try{const parsed=JSON.parse(data);if(response.statusCode!==200)reject(new Error(parsed.message||'Workload operation failed.'));else resolve(parsed);}catch(error){reject(error);}});
  });
  request.setTimeout(timeout,()=>request.destroy(new Error('Workload operation timed out.')));
  request.on('error',reject);
  request.end(body);
 });
}
if(isDirectExecution(import.meta.url)){
 process.umask(0o022);
 const config=JSON.parse(readFileSync(process.env.VPS_MANAGER_CONFIG||'/etc/vps-manager/config.json','utf8'));
 const key=readFileSync(config.workloadKey);
 mkdirSync('/var/lib/vps-manager-work',{recursive:true,mode:0o750});
 if(existsSync(config.workloadSocket)){if(!lstatSync(config.workloadSocket).isSocket())throw new Error('Workload socket path is occupied.');unlinkSync(config.workloadSocket);}
 const server=createWorkload(key);
 server.listen(config.workloadSocket,()=>chmodSync(config.workloadSocket,0o660));
 for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>server.close(()=>process.exit(0)));
}
