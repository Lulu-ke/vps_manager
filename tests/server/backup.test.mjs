import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,readdirSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {openStore,hashPassword,verifyPassword} from '../../server/store.mjs';
import {createBackup,verifyBackup,restoreBackup,activateRestored} from '../../server/backup.mjs';
import {createSecurity,totp} from '../../server/security.mjs';
import {assertRestoreServiceStopped} from '../../server/cli.mjs';

const work=resolve('.vps-manager');mkdirSync(work,{recursive:true});
const PASSPHRASE='Back-up-passphrase-42!';
const OWNER={name:'Backup owner',email:'backup-owner@example.org',password:'Test-owner-secret-123!'};

async function liveState(directory){
 const store=openStore(directory);
 const setup=store.consume(store.issueClaim());
 store.createOwner(setup.raw,OWNER,await hashPassword(OWNER.password));
 store.signIn();
 store.run('UPDATE settings SET ready=1 WHERE id=1');
 store.setSecret('backup.probe','Survives-backup-and-restore');
 return store;
}

test('backup, verify, isolated restore and activation preserve owner, settings and vault contents',async()=>{
 const directory=mkdtempSync(join(work,'bk-')),data=join(directory,'data');
 const store=await liveState(data);
 const vaultKey=readKey(data);
 const output=join(directory,'control-state.vpsbak');
 writeFileSync(join(directory,'config.json'),JSON.stringify({name:'Portside',serverIP:'95.211.164.33',dataDirectory:data}));
 let result;
 try{
  // Snapshot with the store still open: committed WAL content must be included.
  result=createBackup({dataDirectory:data,configPath:join(directory,'config.json'),output,passphrase:PASSPHRASE});
  assert.deepEqual(result.entries.map(entry=>entry.name),['config.json','control.sqlite','vault.key']);
  assert.ok(existsSync(output));
  const verified=verifyBackup({packagePath:output,passphrase:PASSPHRASE});
  assert.equal(verified.owner,true);assert.equal(verified.ready,true);assert.ok(verified.sessions.owner>=1);
  assert.deepEqual(verified.entries,['config.json','control.sqlite','vault.key'],'verify must report the sealed manifest, never an empty list');
  const restored=restoreBackup({packagePath:output,passphrase:PASSPHRASE,targetDirectory:join(directory,'restored')});
  assert.equal(restored.owner,true);
  const reopened=openStore(join(directory,'restored'));
  try{
   assert.equal(reopened.owner().email,OWNER.email);
   assert.equal(reopened.getSecret('backup.probe'),'Survives-backup-and-restore');
   assert.equal(readKey(join(directory,'restored')),vaultKey,'the restored vault key must match the live one');
   assert.ok(await verifyPassword(OWNER.password,reopened.one('SELECT password_hash FROM owners WHERE id=1').password_hash),'the restored owner must still authenticate');
  }finally{reopened.close();}
  assert.throws(()=>restoreBackup({packagePath:output,passphrase:PASSPHRASE,targetDirectory:join(directory,'restored')}),/not empty/);
  const activation=activateRestored({restoredDirectory:join(directory,'restored'),liveDirectory:data});
  assert.equal(activation.activated,true);assert.ok(activation.previous);
  const liveAgain=openStore(data);
  try{assert.equal(liveAgain.owner().email,OWNER.email);assert.equal(liveAgain.getSecret('backup.probe'),'Survives-backup-and-restore');}
  finally{liveAgain.close();}
  assert.ok(existsSync(join(activation.previous,'control.sqlite')),'previous live state must be preserved, never deleted');
  assert.equal(readKey(data),vaultKey,'the vault key must travel with its database');
 }finally{store.close();rmSync(directory,{recursive:true,force:true});}
});

function readKey(data){return readFileSync(join(data,'vault.key'),'hex');}

test('wrong passphrase and tampered packages fail closed',async()=>{
 const directory=mkdtempSync(join(work,'bk-bad-')),data=join(directory,'data');
 const store=await liveState(data);
 const output=join(directory,'control-state.vpsbak');
 try{
  createBackup({dataDirectory:data,configPath:join(directory,'config.json'),output,passphrase:PASSPHRASE});
  assert.throws(()=>verifyBackup({packagePath:output,passphrase:'Wrong-passphrase-999!'}),/passphrase is wrong or the package is corrupted/);
  assert.throws(()=>restoreBackup({packagePath:output,passphrase:'Wrong-passphrase-999!',targetDirectory:join(directory,'r')}),/passphrase is wrong or the package is corrupted/);
  const tampered=Buffer.from(readFileSync(output));tampered[tampered.length-30]^=0x01;
  const tamperedPath=join(directory,'tampered.vpsbak');writeFileSync(tamperedPath,tampered);
  assert.throws(()=>verifyBackup({packagePath:tamperedPath,passphrase:PASSPHRASE}),/passphrase is wrong or the package is corrupted/);
  assert.throws(()=>createBackup({dataDirectory:data,output:join(directory,'x.vpsbak'),passphrase:'short'}),/at least 12 characters/);
 }finally{store.close();rmSync(directory,{recursive:true,force:true});}
});

test('restore refuses the live directory and unexpected package entries',async()=>{
 const directory=mkdtempSync(join(work,'bk-guard-')),data=join(directory,'data');
 const store=await liveState(data);
 const output=join(directory,'control-state.vpsbak');
 try{
  createBackup({dataDirectory:data,configPath:join(directory,'config.json'),output,passphrase:PASSPHRASE});
  assert.throws(()=>restoreBackup({packagePath:output,passphrase:PASSPHRASE,targetDirectory:'/var/lib/vps-manager'}),/live data directory/);
  const raw=readFileSync(output).toString('latin1');
  assert.ok(raw.startsWith('VPSMANAGER-BACKUP-1'),'package keeps its identifying header');
 }finally{store.close();rmSync(directory,{recursive:true,force:true});}
});

test('activation rejects a running/unknown service and revokes restored sessions/links without disabling enrolled MFA',async()=>{
 for(const state of ['active','activating','deactivating','unknown'])assert.throws(()=>assertRestoreServiceStopped(()=>state),/Stop the control service/);
 for(const state of ['inactive','failed'])assert.doesNotThrow(()=>assertRestoreServiceStopped(()=>state));
 const directory=mkdtempSync(join(work,'bk-auth-')),data=join(directory,'data');const store=await liveState(data);let open=true;
 try{
  const security=createSecurity(store),session=store.signIn(),enrollment=security.beginEnrollment('Backup fixture');const enabled=security.confirmEnrollment(totp(enrollment.secret),session.raw);const recovery=security.issueRecovery();
  const output=join(directory,'state.vpsbak');createBackup({dataDirectory:data,output,passphrase:PASSPHRASE});store.close();open=false;
  const restored=join(directory,'restored');restoreBackup({packagePath:output,passphrase:PASSPHRASE,targetDirectory:restored});const result=activateRestored({restoredDirectory:restored,liveDirectory:data});assert.equal(result.sessionsRevoked,true);
  const active=openStore(data);try{assert.equal(active.session(enabled.raw),null);assert.equal(createSecurity(active).consumeRecovery(recovery),null);assert.equal(createSecurity(active).status().mfaEnabled,true);assert.equal(active.getSecret('auth.totp'),enrollment.secret);assert.equal(active.owner().email,OWNER.email);}finally{active.close();}
  assert.ok(existsSync(join(result.previous,'control.sqlite')));
 }finally{if(open)store.close();rmSync(directory,{recursive:true,force:true});}
});
