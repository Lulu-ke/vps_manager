import http from 'node:http';
import https from 'node:https';
import {createWriteStream} from 'node:fs';
import {readFileSync,writeFileSync,existsSync,unlinkSync,lstatSync,mkdirSync,readdirSync,statSync,chmodSync,chownSync,rmSync,symlinkSync,renameSync,cpSync} from 'node:fs';
import {spawn,spawnSync,execFileSync} from 'node:child_process';
import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {join,resolve,dirname,basename,sep} from 'node:path';
import {isDirectExecution} from './entrypoint.mjs';
import {detectFromDirectory,planRecipe} from './recipes.mjs';

export function signature(key,method,path,timestamp,nonce){return createHmac('sha256',key).update([method,path,timestamp,nonce].join('\n')).digest('hex');}
const MAX_LOG=10*1024*1024,BUILD_TIMEOUT=15*60_000,HEALTH_TIMEOUT=45_000;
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
ExecStart=${unit.execStart}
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
function syncNginx(values){
 let config='';
 for(const item of values.servers){
  if(!SLUG.test(item.slug)||!Number.isInteger(item.port)||item.port<PORT_RANGE[0]||item.port>PORT_RANGE[1])throw new Error('Invalid server entry.');
  const cert='/etc/letsencrypt/live/vps-manager-ip/fullchain.pem',key='/etc/letsencrypt/live/vps-manager-ip/privkey.pem';
  config+=`server {
 listen ${item.port} ssl;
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
function healthCheck(port,path){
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
  const retry=()=>{if(Date.now()-started>HEALTH_TIMEOUT)resolve({healthy:false,status:0});else setTimeout(attempt,1500);};
  attempt();
 });
}
/**
 * Privileged workload agent. Fixed operations only, HMAC-authenticated over a
 * local socket, argument arrays (no shell), strict input validation, timeouts
 * and bounded logs. Application code never executes in the control process;
 * application processes run as dedicated non-root system users.
 */
export function createWorkload(key,host={}){const {now=Date.now,random=id=>randomBytes(id),exec=runStep,unitWriter=writeUnit,nginxSync=syncNginx,health=healthCheck,users=ensureUser,ctl=systemctl,workRoot='/var/lib/vps-manager-work',startProcess,githubFetch}=host;
 const root=resolve(workRoot);
 const binaries={mysql:host?.mysqlBin||'/usr/bin/mysql',psql:host?.psqlBin||'/usr/bin/psql',certbot:host?.certbotBin||'/usr/bin/certbot',...(host?.binaries||{})};
 const defaultStart=(slug,unit)=>{unitWriter(slug,{...unit,workRoot:root});ctl('restart','vps-app-'+slug);};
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
   if(plan.kind==='static'){probe={healthy:true,status:200};}
   else{launch(values.slug,{cwd:release,port:values.port,execStart:plan.execStart,memoryMax:values.memoryMax,env:values.env||[]});probe=await health(values.port,values.healthPath||'/');}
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
   if(values.recipe==='static'){probe={healthy:true,status:200};}
   else{launch(values.slug,{cwd:result.release,port:values.port,execStart:values.execStart,memoryMax:values.memoryMax,env:values.env||[]});probe=await health(values.port,values.healthPath||'/');}
   if(!probe.healthy){
    if(values.recipe!=='static'){try{ctl('stop','vps-app-'+values.slug);}catch{}}
    return {ok:false,error:'The application did not pass its health check.',logPath:result.logPath,health:probe};
   }
   const work=resolve(root,values.slug);
   const link=join(work,'.current-'+random(4).toString('hex'));
   symlinkSync(join('releases',values.revision),link);
   renameSync(link,join(work,'current'));
   return {ok:true,release:result.release,health:probe,logPath:result.logPath};
  },
  async 'appctl'(values){
   if(!SLUG.test(values.slug)||!['start','stop','restart'].includes(values.action))throw new Error('Invalid appctl request.');
   ctl(values.action,'vps-app-'+values.slug);
   return {ok:true};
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
  async 'databases'(values){
   const engine=values.engine;
   if(engine!=='mysql'&&engine!=='postgresql')throw new Error('Only MySQL/MariaDB and PostgreSQL are supported.');
   const name=String(values.name||'').toLowerCase();
   const user=String(values.user||'').toLowerCase();
   const password=String(values.password||'');
   if(!/^[a-z][a-z0-9_]{0,62}$/.test(name))throw new Error('Database names start with a letter and use letters, digits and underscores.');
   if(!/^[a-z][a-z0-9_]{0,62}$/.test(user))throw new Error('Database users start with a letter and use letters, digits and underscores.');
   const host=engine==='mysql'?binaries.mysql:binaries.psql;
   const run=sql=>{const result=engine==='mysql'?spawnSync(host,['-N','-B','-e',sql],{encoding:'utf8',timeout:30_000}):spawnSync(host,['-Atc',sql],{encoding:'utf8',timeout:30_000});if(result.status!==0)throw new Error((result.stderr||'Database command failed').split('\n')[0]);return result.stdout.trim();};
   const action=values.action;
   if(action==='list'){
    const names=engine==='mysql'?run('SHOW DATABASES').split('\n').filter(n=>n&&!['information_schema','performance_schema','mysql','sys'].includes(n)):[]
    const out=engine==='mysql'?names:run("SELECT datname FROM pg_database WHERE NOT datistemplate AND datname <> 'postgres'").split('\n').filter(Boolean);
    let users=[];
    try{users=engine==='mysql'?run("SELECT User FROM mysql.user WHERE User NOT IN ('root','mysql.sys','mysql.session','mysql.infoschema','debian-sys-maint')").split('\n').filter(Boolean):run("SELECT username FROM pg_roles WHERE rolcanlogin AND rolname <> 'postgres'").split('\n').filter(Boolean);}catch{}
    return {ok:true,engine,databases:out,users};
   }
   if(action==='create'){
    if(engine==='mysql'){run('CREATE DATABASE IF NOT EXISTS `'+name.replace(/`/g,'')+'` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');run("CREATE USER IF NOT EXISTS '"+user.replace(/'/g,'')+"'@'localhost' IDENTIFIED BY '"+password.replace(/['\\]/g,'\\$&')+"'");run("GRANT ALL PRIVILEGES ON `"+name.replace(/`/g,'')+"`.* TO '"+user.replace(/'/g,'')+"'@'localhost'");run('FLUSH PRIVILEGES');}
    else{const pq=x=>x.replace(/"/g,'');const ph=x=>x.replace(/['\\]/g,'\\$&');run('CREATE DATABASE "'+pq(name)+'"');run("CREATE USER \""+pq(user)+"\" WITH PASSWORD '"+ph(password)+"'");run('GRANT ALL PRIVILEGES ON DATABASE "'+pq(name)+'" TO "'+pq(user)+'"');}
    return {ok:true,engine,database:name,user};
   }
   if(action==='delete'){
    if(engine==='mysql'){run('DROP DATABASE IF EXISTS `'+name.replace(/`/g,'')+'`');run("DROP USER IF EXISTS '"+user.replace(/'/g,'')+"'@'localhost'");}
    else{run('DROP DATABASE IF EXISTS "'+name.replace(/"/g,'')+'"');run('DROP USER IF EXISTS "'+user.replace(/"/g,'')+'"');}
    return {ok:true};
   }
   if(action==='password'){
    if(engine==='mysql')run("ALTER USER '"+user.replace(/'/g,'')+"'@'localhost' IDENTIFIED BY '"+password.replace(/['\\]/g,'\\$&')+"'");
    else{const pq=x=>x.replace(/"/g,'');const ph=x=>x.replace(/['\\]/g,'\\$&');run("ALTER USER \""+pq(user)+"\" WITH PASSWORD '"+ph(password)+"'");}
    return {ok:true};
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
    await host.domainWriter(hostname,config);
    const testResult=await host.ctl('nginx-test',[]);
    if(!testResult.ok)throw new Error('The new domain configuration failed the server test: '+(testResult.error||'nginx -t'));
    await host.ctl('nginx-reload',[]);
    let certificate='none';
    if(values.https){
     const staging=values.staging?'--staging':'';
     const certResult=await host.ctl('certbot',['--nginx','-d',hostname,'--non-interactive','--agree-tos','-m',values.email||'admin@'+hostname,staging].filter(Boolean));
     certificate=certResult.ok?(values.staging?'staging':'issued'):certResult.error||'failed';
    }
    return {ok:true,hostname,certificate};
   }
   if(action==='disable'){
    await host.domainWriter(hostname,null);
    const testResult=await host.ctl('nginx-test',[]);
    if(!testResult.ok)throw new Error('The configuration after removal failed the server test.');
    await host.ctl('nginx-reload',[]);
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
   const allowedRoots=[root,resolve('/srv/vps-manager-storage')];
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
      const result=spawnSync('unzip','-q','-o',target,'-d',staging,{timeout:120_000});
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
