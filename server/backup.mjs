import {createCipheriv,createDecipheriv,createHash,randomBytes,scryptSync} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {existsSync,mkdtempSync,mkdirSync,readFileSync,readdirSync,renameSync,rmSync,chmodSync,writeFileSync,statSync,statfsSync} from 'node:fs';
import {join,resolve,sep} from 'node:path';

const MAGIC='VPSMANAGER-BACKUP-1\n';
const KDF={N:1<<15,r:8,p:1,keyLength:32};
const FILES=['control.sqlite','vault.key','config.json'];
const WORKLOAD_ENTRY=/^workloads\/[A-Za-z0-9._-]+(\.[A-Za-z0-9]*)*$/;
export const MAX_WORKLOAD_BYTES=512*1024*1024;
function derive(passphrase,salt){return scryptSync(passphrase,salt,KDF.keyLength,{N:KDF.N,r:KDF.r,p:KDF.p,maxmem:96*1024*1024});}
function digest(value){return createHash('sha256').update(value).digest('hex');}
export function assertPassphrase(passphrase){if(typeof passphrase!=='string'||passphrase.length<12)throw new Error('Provide a backup passphrase of at least 12 characters. It cannot be recovered.');}
/** Consistent point-in-time SQLite copy via VACUUM INTO; never writes to the live database. */
export function snapshotDatabase(dataDirectory,snapshotPath){
 const source=new DatabaseSync(join(dataDirectory,'control.sqlite'),{readOnly:true});
 try{source.exec(`VACUUM INTO '${snapshotPath.replace(/'/g,"''")}'`);}finally{source.close();}
 chmodSync(snapshotPath,0o600);
}
function manifestOf(files){return Object.keys(files).sort().map(name=>({name,sha256:digest(files[name]),size:files[name].length}));}
function seal(files,passphrase,created){
 const salt=randomBytes(16),iv=randomBytes(12);
 const key=derive(passphrase,salt);
 const encoded={};for(const [name,content] of Object.entries(files))encoded[name]=content.toString('base64');
 const plaintext=Buffer.from(JSON.stringify({created,manifest:manifestOf(files),files:encoded}),'utf8');
 const cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from(MAGIC,'utf8'));
 const ciphertext=Buffer.concat([cipher.update(plaintext),cipher.final()]);
 const header={v:1,kdf:{salt:salt.toString('base64'),N:KDF.N,r:KDF.r,p:KDF.p},iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),created};
 return Buffer.concat([Buffer.from(MAGIC,'utf8'),Buffer.from(JSON.stringify(header)+'\n','utf8'),ciphertext]);
}
function openPackage(packagePath,passphrase){
 const raw=readFileSync(packagePath);
 if(!raw.subarray(0,MAGIC.length).equals(Buffer.from(MAGIC,'utf8')))throw new Error('This file is not a vps-manager backup package.');
 const newline=raw.indexOf(0x0a,MAGIC.length);
 let header;try{header=JSON.parse(raw.subarray(MAGIC.length,newline).toString('utf8'));}catch{throw new Error('Backup header is unreadable.');}
 if(header.v!==1)throw new Error('Unsupported backup version: '+(header.v??'unknown')+'.');
 let plaintext;
 try{
  const key=derive(passphrase,Buffer.from(header.kdf.salt,'base64'));
  const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(header.iv,'base64'));
  decipher.setAAD(Buffer.from(MAGIC,'utf8'));
  decipher.setAuthTag(Buffer.from(header.tag,'base64'));
  plaintext=Buffer.concat([decipher.update(raw.subarray(newline+1)),decipher.final()]);
 }catch{throw new Error('Backup verification failed: the passphrase is wrong or the package is corrupted.');}
 const payload=JSON.parse(plaintext.toString('utf8'));
 if(!payload||typeof payload.files!=='object'||Array.isArray(payload.files))throw new Error('Backup payload is malformed.');
 return {header,payload};
}
function readEntries(dataDirectory,{configPath}={}){
 const work=mkdtempSync('/tmp/vps-manager-snapshot-');
 try{
  const files={};
  snapshotDatabase(dataDirectory,join(work,'control.sqlite'));
  files['control.sqlite']=readFileSync(join(work,'control.sqlite'));
  const vaultKey=join(dataDirectory,'vault.key');
  if(!existsSync(vaultKey))throw new Error('Missing vault key. Restore the matching key from backup before creating a backup.');
  files['vault.key']=readFileSync(vaultKey);
  const config=configPath||'/etc/vps-manager/config.json';
  if(existsSync(config))files['config.json']=readFileSync(config);
  for(const name of FILES)if(files[name]===undefined)delete files[name];
  return files;
 }finally{rmSync(work,{recursive:true,force:true});}
}
function requireManifest(payload){
 const manifest=payload.manifest;
 if(!Array.isArray(manifest)||!manifest.length)throw new Error('Backup manifest is missing; the package predates digest-sealed backups and must be re-created.');
 const names=Object.keys(payload.files).sort();
 const listed=manifest.map(entry=>entry.name).sort();
 if(names.length!==listed.length||names.some((name,index)=>name!==listed[index]))throw new Error('Backup entries do not match the sealed manifest.');
 for(const entry of manifest){
  const actual=digest(Buffer.from(payload.files[entry.name],'base64'));
  if(actual!==entry.sha256)throw new Error('Entry '+entry.name+' does not match its recorded digest.');
 }
 return manifest;
}
function inspectRestored(directory){
 const db=new DatabaseSync(join(directory,'control.sqlite'),{readOnly:true});
 try{
  const check=db.prepare('PRAGMA quick_check').get();
  if(!check||check.quick_check!=='ok')throw new Error('Restored database failed its integrity check.');
  return {owner:db.prepare('SELECT COUNT(*) AS n FROM owners').get().n>0,ready:!!db.prepare('SELECT ready FROM settings WHERE id=1').get()?.ready,
   sessions:db.prepare('SELECT kind, COUNT(*) AS n FROM sessions GROUP BY kind').all().reduce((map,row)=>(map[row.kind]=row.n,map),{})};
 }finally{db.close();}
}
/**
 * Create an encrypted, self-verifying backup: consistent SQLite snapshot,
 * matching vault key and instance configuration, sealed with AES-256-GCM.
 */
export function createBackup({dataDirectory,configPath,output,passphrase,now=Date.now,extraFiles={},minFreeBytes}={}){
 assertPassphrase(passphrase);
 if(!existsSync(join(dataDirectory,'control.sqlite')))throw new Error('No control database at '+dataDirectory+'; nothing to back up.');
 const created=new Date(now()).toISOString();
 const files=readEntries(dataDirectory,{configPath});
 for(const [name,content] of Object.entries(extraFiles)){
  if(!WORKLOAD_ENTRY.test(name))throw new Error('Refusing backup entry with unexpected name: '+name);
  if(!(content instanceof Buffer)||!content.length)throw new Error('Workload entry '+name+' is empty.');
  if(content.length>MAX_WORKLOAD_BYTES)throw new Error('Workload entry '+name+' exceeds the '+Math.round(MAX_WORKLOAD_BYTES/1024/1024)+' MB per-entry limit.');
  files[name]=content;
 }
 if(minFreeBytes!==undefined){
  let free;try{free=statfsSync(resolve(output,'..')).bavail*statfsSync(resolve(output,'..')).bsize;}catch{free=null;}
  if(free!==null&&free<minFreeBytes)throw new Error('Not enough free disk space for this backup ('+Math.round(free/1024/1024)+' MB available).');
 }
 const manifest=manifestOf(files);
 const sealed=seal(files,passphrase,created);
 mkdirSync(resolve(output,'..'),{recursive:true});
 const staged=output+'.partial';
 writeFileSync(staged,sealed,{mode:0o600});
 renameSync(staged,output);
 return {output,created,size:sealed.length,entries:manifest};
}
/** Decrypt, authenticate and inspect a package; reports facts only, never secrets. */
export function verifyBackup({packagePath,passphrase,workDirectory}={}){
 assertPassphrase(passphrase);
 const {header,payload}=openPackage(packagePath,passphrase);
 const manifest=requireManifest(payload);
 const work=workDirectory||mkdtempSync('/tmp/vps-manager-verify-');
 try{
  for(const entry of Object.keys(payload.files)){
   const target=join(work,entry);
   if(entry.includes('/'))mkdirSync(resolve(target,'..'),{recursive:true,mode:0o700});
   writeFileSync(target,Buffer.from(payload.files[entry],'base64'),{mode:0o600});
   chmodSync(target,0o600);
  }
  const state=inspectRestored(work);
  return {created:header.created,entries:manifest.map(entry=>entry.name),size:statSync(packagePath).size,...state};
 }finally{rmSync(work,{recursive:true,force:true});}
}
/** Restore into a fresh, isolated directory. Never touches the live data directory. */
export function restoreBackup({packagePath,passphrase,targetDirectory}={}){
 assertPassphrase(passphrase);
 const target=resolve(targetDirectory);
 const live=resolve('/var/lib/vps-manager');
 if(target===live)throw new Error('Refusing to restore directly over the live data directory. Restore into an empty directory and use "backup activate".');
 if(existsSync(target)&&(statSync(target).isDirectory()?readdirSync(target).length:1))throw new Error('Restore target already exists and is not empty: '+target);
 const {header,payload}=openPackage(packagePath,passphrase);
 const manifest=requireManifest(payload);
 const workloadEntries=[];
 for(const entry of manifest){
  if(!FILES.includes(entry.name)&&!WORKLOAD_ENTRY.test(entry.name))throw new Error('Refusing to restore unexpected entry '+entry.name+'.');
  if(WORKLOAD_ENTRY.test(entry.name))workloadEntries.push(entry);
 }
 mkdirSync(target,{recursive:true,mode:0o700});chmodSync(target,0o700);
 try{
  for(const entry of Object.keys(payload.files)){
   const fileTarget=join(target,entry);
   if(entry.includes('/'))mkdirSync(resolve(fileTarget,'..'),{recursive:true,mode:0o700});
   writeFileSync(fileTarget,Buffer.from(payload.files[entry],'base64'),{mode:0o600});
   chmodSync(fileTarget,0o600);
  }
  const state=inspectRestored(target);
  if(!state.owner)throw new Error('Restored snapshot contains no administrator; refusing to activate an unusable state.');
  return {target,created:header.created,workloadEntries:workloadEntries.map(item=>({name:item.name,size:item.size,sha256:item.sha256})),...state};
 }catch(error){rmSync(target,{recursive:true,force:true});throw error;}
}
/** Swap an isolated restored directory into the live location, preserving the previous state. */
export function activateRestored({restoredDirectory,liveDirectory='/var/lib/vps-manager',now=Date.now}={}){
 const restored=resolve(restoredDirectory),live=resolve(liveDirectory);
 if(restored===live||restored.startsWith(live+sep)||live.startsWith(restored+sep))throw new Error('Live and restored directories must be separate, non-nested paths.');
 if(!existsSync(join(restored,'control.sqlite'))||!existsSync(join(restored,'vault.key')))throw new Error('Restored directory is incomplete; activate refused.');
 if(!inspectRestored(restored).owner)throw new Error('The restored database has no administrator; activate refused.');
 let previous=null;
 if(existsSync(live)){previous=live+'.previous-'+new Date(now()).toISOString().replace(/[:.]/g,'-');if(existsSync(previous))throw new Error('Previous-state directory already exists; activate refused.');}
 // A point-in-time restore must not revive browser sessions or one-time recovery links.
 // Keep the enrolled factor encrypted and active; discard only pending enrollment.
 const db=new DatabaseSync(join(restored,'control.sqlite'));
 try{
  db.exec('BEGIN IMMEDIATE; DELETE FROM sessions; DELETE FROM claims;');
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='owner_recovery'").get())db.exec('DELETE FROM owner_recovery');
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='owner_security'").get())db.exec('UPDATE owner_security SET pending_expires=0');
  db.exec("DELETE FROM secrets WHERE id='auth.totp.pending'");
  db.prepare('INSERT INTO audit(event,at) VALUES(?,?)').run('backup.activated_sessions_revoked',now());db.exec('COMMIT');
 }catch(error){db.exec('ROLLBACK');throw error;}finally{db.close();}
 if(previous)renameSync(live,previous);
 try{renameSync(restored,live);}catch(error){if(previous)renameSync(previous,live);throw error;}
 chmodSync(live,0o700);
 return {activated:true,live,previous,sessionsRevoked:true};
}

/** Keep the newest `keep` completed backup packages in a directory; returns what was removed. */
export function pruneBackups({directory,keep,now=Date.now()}={}){
 if(!Number.isInteger(keep)||keep<1)throw new Error('Retention needs a keep count of at least 1.');
 const files=readdirSync(directory).filter(name=>name.endsWith('.vpsm')).map(name=>{
  const full=join(directory,name);
  return {name,full,at:statSync(full).mtimeMs};
 }).sort((a,b)=>b.at-a.at);
 const removed=[];
 for(const item of files.slice(keep)){rmSync(item.full,{force:true});removed.push(item.name);}
 return {kept:files.slice(0,keep).map(item=>item.name),removed};
}
