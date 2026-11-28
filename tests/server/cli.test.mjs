import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync,unlinkSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {openStore,hashPassword} from '../../server/store.mjs';
import {collectHealth} from '../../server/cli.mjs';

const work=resolve('.vps-manager');mkdirSync(work,{recursive:true});

async function populatedStore(directory){
 const store=openStore(directory);
 const setup=store.consume(store.issueClaim());
 const passwordHash=await hashPassword('Test-owner-secret-123!');
 assert.ok(store.createOwner(setup.raw,{name:'Health owner',email:'health-owner@example.org'},passwordHash));
 store.signIn();
 store.run('UPDATE settings SET ready=1 WHERE id=1');
 store.setSecret('health.probe','never-print-vault-plaintext');
 return store;
}

function selfSignedCertificate(directory){
 const result=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',join(directory,'key.pem'),'-out',join(directory,'cert.pem'),'-days','365','-subj','/CN=95.211.164.33'],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 return join(directory,'cert.pem');
}

test('health command reports onboarding, agent, certificate and renewal state without credentials',async()=>{
 const directory=mkdtempSync(join(work,'health-')),data=join(directory,'data');
 const store=await populatedStore(data);
 writeFileSync(join(data,'agent.key'),'k'.repeat(32));
 const vaultKey=readFileSync(join(data,'vault.key')).toString('hex');
 const cert=selfSignedCertificate(directory);
 const fakeAgent=async()=>{receivedKey=true;return {connected:true,capabilities:['server.status']};};
 let receivedKey=false;
 try{
  const health=await collectHealth({name:'Portside',serverIP:'95.211.164.33',dataDirectory:data,controlSocket:join(directory,'control.sock'),agentSocket:join(directory,'agent.sock'),agentKey:join(data,'agent.key')},{agent:fakeAgent,systemctl:(unit,sub)=>sub==='is-enabled'?'enabled':'active',certificate:cert,now:()=>Date.now()});
  assert.equal(health.serverIP,'95.211.164.33');
  assert.equal(health.database.owner,true);
  assert.equal(health.database.ready,true);
  assert.ok(health.database.sessions.owner>=1);
  assert.equal(health.database.vaultKeyPresent,true);
  assert.equal(health.agent.authenticated,true);
  assert.deepEqual(health.agent.capabilities,['server.status']);
  assert.ok(receivedKey,'agent check must authenticate with the real key');
  assert.equal(health.certificate.present,true);
  assert.ok(health.certificate.daysRemaining>300);
  assert.equal(health.renewal.enabled,'enabled');
  assert.equal(health.renewal.active,'active');
  // Unix-socket binds are prohibited in this workspace, so the two socket paths are the only expected warnings here.
  assert.equal(health.warnings.length,2,JSON.stringify(health));
  assert.match(health.warnings[0],/controlSocket is missing/);
  assert.match(health.warnings[1],/agentSocket is missing/);
  const report=JSON.stringify(health);
  assert.ok(!report.includes(vaultKey),'vault key material must never appear in the report');
  assert.ok(!report.includes('never-print-vault-plaintext'),'vault contents must never appear in the report');
  assert.ok(!report.includes('health-owner@example.org'),'account identity stays out of the operator report');
 }finally{store.close();rmSync(directory,{recursive:true,force:true});}
});

test('health command fails closed with warnings for missing agent, vault key, certificate parse and disabled timer',async()=>{
 const directory=mkdtempSync(join(work,'health-bad-')),data=join(directory,'data');
 const store=await populatedStore(data);
 const cert=selfSignedCertificate(directory);
 try{
  writeFileSync(join(data,'agent.key'),'k'.repeat(32));
  unlinkSync(join(data,'vault.key'));
  const health=await collectHealth({name:'Portside',serverIP:'95.211.164.33',dataDirectory:data,controlSocket:join(directory,'missing-control.sock'),agentSocket:join(directory,'agent.sock'),agentKey:join(data,'agent.key')},{agent:async()=>{throw new Error('agent down');},systemctl:(unit,sub)=>sub==='is-enabled'?'disabled':'inactive',certificate:cert,now:()=>Date.now()});
  const messages=health.warnings.join(' ');
  assert.equal(health.agent.authenticated,false);
  assert.match(messages,/Agent status check failed: agent down/);
  assert.match(messages,/Vault key is missing/);
  assert.match(messages,/missing at .*control\.sock/);
  assert.match(messages,/Renewal timer is disabled/);
  assert.match(messages,/Renewal timer is inactive/);
 }finally{store.close();rmSync(directory,{recursive:true,force:true});}
});
