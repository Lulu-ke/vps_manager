#!/usr/bin/env node
import {readFileSync,existsSync,lstatSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {X509Certificate} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {openStore} from './store.mjs';
import {ipOrigin} from './control.mjs';
import {agentStatus} from './agent.mjs';
import {isDirectExecution} from './entrypoint.mjs';
const configPath=()=>process.env.VPS_MANAGER_CONFIG||'/etc/vps-manager/config.json';
export const certPath='/etc/letsencrypt/live/vps-manager-ip/fullchain.pem';
export function releaseVersion(){try{return JSON.parse(readFileSync(new URL('../release.json',import.meta.url),'utf8')).version;}catch{return 'unknown';}}
function systemdState(unit,subcommand){try{const result=spawnSync('systemctl',[subcommand,unit],{encoding:'utf8',timeout:5000});return result.stdout?.trim()||'unknown';}catch{return 'unknown';}}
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
 const command=process.argv[2];
 if(command!=='claim'&&command!=='health'){console.error('Usage: vps-manager claim | health');process.exit(1);}
 const config=JSON.parse(readFileSync(configPath(),'utf8'));
 if(command==='claim'){
  const account=readFileSync('/etc/passwd','utf8').split('\n').map(line=>line.split(':')).find(parts=>parts[0]==='vpsmanager');
  if(!account)throw new Error('The service account is missing. Run the installer first.');
  process.setgroups([Number(account[3])]);process.setgid(Number(account[3]));process.setuid(Number(account[2]));
  const store=openStore(config.dataDirectory);
  try{if(store.owner()){process.stdout.write(`Server already configured. Sign in at ${ipOrigin(config.serverIP)}/\n`);}else{const raw=store.issueClaim();process.stdout.write(`\nOpen this private link within 15 minutes:\n${ipOrigin(config.serverIP)}/#${raw}\n\nThe link is shown once. Creating a new claim replaces the previous one.\n`);}}catch(error){console.error(error.message);process.exitCode=1;}finally{store.close();}
 }else{
  try{const health=await collectHealth(config);process.stdout.write(JSON.stringify(health,null,2)+'\n');process.exitCode=health.warnings.length?1:0;}
  catch(error){console.error(error.message);process.exitCode=1;}
 }
}
