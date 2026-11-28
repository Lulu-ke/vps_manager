#!/usr/bin/env node
import {readFileSync,existsSync,lstatSync,readdirSync,statSync,chownSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {X509Certificate} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {join,resolve} from 'node:path';
import {openStore} from './store.mjs';
import {ipOrigin} from './control.mjs';
import {agentStatus} from './agent.mjs';
import {isDirectExecution} from './entrypoint.mjs';
import {createBackup,verifyBackup,restoreBackup,activateRestored} from './backup.mjs';
import {installBundle,listBundles} from './apps.mjs';
import {createSecurity} from './security.mjs';
const configPath=()=>process.env.VPS_MANAGER_CONFIG||'/etc/vps-manager/config.json';
export const certPath='/etc/letsencrypt/live/vps-manager-ip/fullchain.pem';
export function releaseVersion(){try{return JSON.parse(readFileSync(new URL('../release.json',import.meta.url),'utf8')).version;}catch{return 'unknown';}}
function systemdState(unit,subcommand){try{const result=spawnSync('systemctl',[subcommand,unit],{encoding:'utf8',timeout:5000});return result.stdout?.trim()||'unknown';}catch{return 'unknown';}}
export function assertRestoreServiceStopped(state=systemdState){if(!['inactive','failed'].includes(state('vps-manager.service','is-active')))throw new Error('Stop the control service before activation: systemctl stop vps-manager.service. Start it after the restore.');}
function parseArgs(argv){
 const values={},positionals=[];
 for(let index=0;index<argv.length;index++){
  const part=argv[index];
  if(part.startsWith('--')){const key=part.slice(2);const next=argv[index+1];if(next===undefined||next.startsWith('--'))values[key]=true;else{values[key]=next;index+=1;}}
  else positionals.push(part);
 }
 return {values,positionals};
}
function readPassphrase(values){
 if(values['passphrase-file'])return readFileSync(values['passphrase-file'],'utf8').replace(/\r?\n$/,'');
 if(process.env.VPS_MANAGER_BACKUP_PASSPHRASE)return process.env.VPS_MANAGER_BACKUP_PASSPHRASE;
 throw new Error('Provide the backup passphrase with --passphrase-file <file> (mode 0600) or the VPS_MANAGER_BACKUP_PASSPHRASE environment variable.');
}
function serviceAccount(){
 const account=readFileSync('/etc/passwd','utf8').split('\n').map(line=>line.split(':')).find(parts=>parts[0]==='vpsmanager');
 if(!account)throw new Error('The service account is missing. Run the installer first.');
 return account;
}
function dropToServiceAccount(account){
 process.setgroups([Number(account[3])]);process.setgid(Number(account[3]));process.setuid(Number(account[2]));
 process.umask(0o022);
}
function collectBundle(directory){
 const root=resolve(directory);
 if(!statSync(root).isDirectory())throw new Error('The bundle source must be a directory.');
 const files=[];let bytes=0;
 const walk=current=>{
  for(const entry of readdirSync(current,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
   const target=join(current,entry.name);
   if(entry.name.startsWith('.'))continue;
   if(entry.isDirectory())walk(target);
   else if(entry.isFile()){
    const content=readFileSync(target);
    bytes+=content.length;
    files.push({path:target.slice(root.length+1),content:content.toString('base64')});
   }
  }
 };
 walk(root);
 return {files,bytes};
}
function chownTree(directory,uid,gid){
 chmodOrChown(directory,uid,gid);
 const stack=[directory];
 while(stack.length){
  const current=stack.pop();
  for(const entry of readdirSync(current,{withFileTypes:true})){
   const target=join(current,entry.name);
   if(entry.isDirectory()){chmodOrChown(target,uid,gid);stack.push(target);}
   else chmodOrChown(target,uid,gid);
  }
 }
}
function chmodOrChown(target,uid,gid){try{chownSync(target,uid,gid);}catch{}}

/**
 * Operator health/renewal check. Every reported value is safe to print:
 * counts, dates, paths and booleans — never keys, digests, session or vault
 * material. The agent key is used for a real authenticated request but is
 * never included in the report.
 */
export async function collectHealth(config,{now=Date.now,agent=(socket,key)=>agentStatus(socket,key),systemctl=systemdState,certificate=certPath}={}){
 const warnings=[];const nowMs=now();
 const socketPath=config.agentSocket,keyPath=config.agentKey;
 const health={name:config.name||'Portside',serverIP:config.serverIP,release:releaseVersion(),dashboard:ipOrigin(config.serverIP)+'/',checkedAt:new Date(nowMs).toISOString()};
 for(const [label,path] of [['controlSocket',config.controlSocket],['agentSocket',socketPath]]){let present=false,isSocket=false;try{present=existsSync(path);isSocket=present&&lstatSync(path).isSocket();}catch{}health[label]={path,present,isSocket};if(config[label]&&!present)warnings.push(`${label} is missing at ${path}.`);}
 let authenticated=false,capabilities=[],agentError=null;
 if(socketPath&&keyPath&&existsSync(keyPath)){try{const status=await agent(socketPath,readFileSync(keyPath));authenticated=status.connected===true;capabilities=status.capabilities||[];}catch(error){agentError=error.message;}}
 else agentError='agent socket or key is missing';
 health.agent={authenticated,capabilities,...(agentError?{error:agentError}:{})};
 if(!authenticated)warnings.push(agentError?`Agent status check failed: ${agentError}.`:'Agent did not confirm an authenticated status response.');
 const databasePath=(config.dataDirectory||'')+'/control.sqlite',vaultKeyPath=(config.dataDirectory||'')+'/vault.key';
 const vaultKeyPresent=existsSync(vaultKeyPath);let owner=false,ready=false,sessions={},databaseError=null;
 try{const db=new DatabaseSync(databasePath,{readOnly:true});
  owner=db.prepare('SELECT COUNT(*) AS n FROM owners').get().n>0;
  ready=!!db.prepare('SELECT ready FROM settings WHERE id=1').get()?.ready;
  for(const row of db.prepare('SELECT kind, COUNT(*) AS n FROM sessions GROUP BY kind').all())sessions[row.kind]=row.n;
  db.close();}catch(error){databaseError=error.message;}
 health.database={path:databasePath,vaultKeyPresent,owner,ready,sessions,...(databaseError?{error:databaseError}:{})};
 if(config.dataDirectory){if(databaseError)warnings.push(`Database check failed: ${databaseError}.`);else if(!vaultKeyPresent)warnings.push('Vault key is missing; restore the matching key from backup.');else if(!owner)warnings.push('No administrator exists yet; onboarding is incomplete.');else if(!ready)warnings.push('Onboarding has not finished; the dashboard is not marked ready.');}
 let certificateHealth={path:certificate,present:existsSync(certificate)};
 if(certificateHealth.present){try{const expires=Date.parse(new X509Certificate(readFileSync(certificate)).validTo);const days=Math.round((expires-nowMs)/86_400_000);certificateHealth={...certificateHealth,notAfter:new Date(expires).toISOString(),daysRemaining:days};if(days<2)warnings.push(`Certificate expires in ${days} day(s); verify the renewal timer.`);}catch(error){certificateHealth={...certificateHealth,error:error.message};warnings.push(`Certificate could not be parsed: ${error.message}.`);}}
 health.certificate=certificateHealth;
 health.renewal={unit:'vps-manager-renew.timer',enabled:systemctl('vps-manager-renew.timer','is-enabled'),active:systemctl('vps-manager-renew.timer','is-active')};
 if(health.renewal.enabled==='disabled')warnings.push('Renewal timer is disabled; the IP certificate will not renew.');
 if(health.renewal.active==='inactive')warnings.push('Renewal timer is inactive.');
 health.warnings=warnings;
 return health;
}
if(isDirectExecution(import.meta.url)){
 if(process.getuid?.()!==0){console.error('Run this command as root.');process.exit(1);}
 const command=process.argv[2],sub=process.argv[3];
 const config=JSON.parse(readFileSync(configPath(),'utf8'));
 try{
  if(command==='claim'){
   dropToServiceAccount(serviceAccount());
   const store=openStore(config.dataDirectory);
   try{if(store.owner()){process.stdout.write(`Server already configured. Sign in at ${ipOrigin(config.serverIP)}/\n`);}else{const raw=store.issueClaim();process.stdout.write(`\nOpen this private link within 15 minutes:\n${ipOrigin(config.serverIP)}/#${raw}\n\nThe link is shown once. Creating a new claim replaces the previous one.\n`);}}catch(error){console.error(error.message);process.exitCode=1;}finally{store.close();}
  }else if(command==='recover'){
   const options=process.argv.slice(3);if(options.some(value=>value!=='--reset-mfa'))throw new Error('Usage: vps-manager recover [--reset-mfa]');
   dropToServiceAccount(serviceAccount());const store=openStore(config.dataDirectory);
   try{const raw=createSecurity(store).issueRecovery({resetMfa:options.includes('--reset-mfa')});process.stdout.write(`Open this private recovery link within 15 minutes:\n${ipOrigin(config.serverIP)}/#recover=${raw}\n${options.includes('--reset-mfa')?'MFA will also be reset after password recovery.':'Existing MFA remains required.'}\n`);}finally{store.close();}
  }else if(command==='health'){
   const health=await collectHealth(config);process.stdout.write(JSON.stringify(health,null,2)+'\n');process.exitCode=health.warnings.length?1:0;
  }else if(command==='backup'){
   const {values,positionals}=parseArgs(process.argv.slice(4));
   if(sub==='create'){
    if(!values.output)throw new Error('Usage: vps-manager backup create --output <file> [--passphrase-file <file>]');
    const summary=createBackup({dataDirectory:config.dataDirectory,configPath:configPath(),output:values.output,passphrase:readPassphrase(values)});
    process.stdout.write(JSON.stringify(summary,null,2)+'\n');
   }else if(sub==='verify'){
    const file=values.output||positionals[0];if(!file)throw new Error('Usage: vps-manager backup verify <file> [--passphrase-file <file>]');
    const state=verifyBackup({packagePath:file,passphrase:readPassphrase(values)});
    process.stdout.write(JSON.stringify({verified:true,...state},null,2)+'\n');
   }else if(sub==='restore'){
    const file=values.output||positionals[0];if(!file||!values.into)throw new Error('Usage: vps-manager backup restore <file> --into <empty-directory> [--passphrase-file <file>]');
    const state=restoreBackup({packagePath:file,passphrase:readPassphrase(values),targetDirectory:values.into});
    process.stdout.write(JSON.stringify({restored:true,...state},null,2)+'\n');
   }else if(sub==='activate'){
    const from=values.from||positionals[0];if(!from)throw new Error('Usage: vps-manager backup activate --from <restored-directory> [--live <live-directory>]');
    assertRestoreServiceStopped();
    const result=activateRestored({restoredDirectory:from,liveDirectory:values.live||config.dataDirectory});
    const account=serviceAccount();
    try{chownTree(result.live,Number(account[2]),Number(account[3]));}catch(error){console.error('Restored, but ownership fix-up failed:',error.message);}
    process.stdout.write(JSON.stringify({...result,restart:'systemctl restart vps-manager.service vps-manager-agent.service'},null,2)+'\n');
   }else throw new Error('Usage: vps-manager backup create|verify|restore|activate');
  }else if(command==='app'){
   const {values,positionals}=parseArgs(process.argv.slice(4));
   if(!config.appsDirectory)throw new Error('Application deployment is not enabled on this server yet. Re-run the installer to add it.');
   if(sub==='deploy'){
    const source=values.dir||positionals[0],name=values.name||positionals[1];
    if(!source||!name)throw new Error('Usage: vps-manager app deploy --dir <folder> --name <slug>');
    const bundle=collectBundle(source);
    if(!bundle.files.length)throw new Error('The bundle directory has no files. Hidden files are skipped.');
    dropToServiceAccount(serviceAccount());
    const result=installBundle({appsDirectory:config.appsDirectory,slug:name,files:bundle.files});
    process.stdout.write(JSON.stringify({deployed:true,...result,sourceBytes:bundle.bytes},null,2)+'\n');
   }else if(sub==='list'){
    dropToServiceAccount(serviceAccount());
    process.stdout.write(JSON.stringify(listBundles({appsDirectory:config.appsDirectory}),null,2)+'\n');
   }else throw new Error('Usage: vps-manager app deploy|list');
  }else{console.error('Usage: vps-manager claim | recover [--reset-mfa] | health | backup <create|verify|restore|activate> | app <deploy|list>');process.exit(1);}
 }catch(error){console.error(error.message);process.exitCode=1;}
}
