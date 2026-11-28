import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,chmodSync,existsSync,openSync,writeFileSync,closeSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomBytes,createHash,createHmac,timingSafeEqual,argon2,createCipheriv,createDecipheriv} from 'node:crypto';
import {promisify} from 'node:util';

export const digest=value=>createHash('sha256').update(value).digest('hex');
export const token=()=>randomBytes(32).toString('base64url');
export const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const derive=promisify(argon2);
const policy={memory:19456,passes:2,parallelism:1,tagLength:32};
export async function hashPassword(password){const salt=randomBytes(16);const value=await derive('argon2id',{...policy,message:password,nonce:salt});return JSON.stringify({v:1,salt:salt.toString('base64'),hash:value.toString('base64')});}
export async function verifyPassword(password,encoded){let record;try{record=JSON.parse(encoded);}catch{return false;}if(record.v!==1||!record.salt||!record.hash)return false;const value=await derive('argon2id',{...policy,message:password,nonce:Buffer.from(record.salt,'base64')});return equal(value.toString('base64'),record.hash);}
export function openStore(directory,{clock=Date.now}={}){
 mkdirSync(directory,{recursive:true,mode:0o700});chmodSync(directory,0o700);
 const keyPath=join(directory,'vault.key');
 if(!existsSync(keyPath)&&existsSync(join(directory,'control.sqlite')))throw new Error('Missing vault key. Restore the matching key from backup.');
 if(!existsSync(keyPath)){const fd=openSync(keyPath,'wx',0o600);try{writeFileSync(fd,randomBytes(32));}finally{closeSync(fd);}}
 chmodSync(keyPath,0o600);const key=readFileSync(keyPath);if(key.length!==32)throw new Error('Invalid vault key. Restore the matching key from backup.');
 const path=join(directory,'control.sqlite');const db=new DatabaseSync(path);chmodSync(path,0o600);
 db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id=1),ready INTEGER NOT NULL DEFAULT 0,address TEXT NOT NULL DEFAULT '{}');
 INSERT OR IGNORE INTO settings(id) VALUES(1);
 CREATE TABLE IF NOT EXISTS owners(id INTEGER PRIMARY KEY CHECK(id=1),name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,created_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS claims(id INTEGER PRIMARY KEY CHECK(id=1),digest TEXT NOT NULL,expires_at INTEGER NOT NULL,consumed_at INTEGER);
 CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('setup','owner')),expires_at INTEGER NOT NULL,last_used INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,event TEXT NOT NULL,at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS secrets(id TEXT PRIMARY KEY,encrypted TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS limits(id TEXT PRIMARY KEY,count INTEGER NOT NULL,reset_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS databases(id INTEGER PRIMARY KEY AUTOINCREMENT,engine TEXT NOT NULL,name TEXT NOT NULL UNIQUE,user TEXT NOT NULL,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS storage_objects(id INTEGER PRIMARY KEY AUTOINCREMENT,path TEXT NOT NULL UNIQUE,name TEXT NOT NULL,size INTEGER NOT NULL,scope TEXT NOT NULL DEFAULT 'private',content_type TEXT NOT NULL DEFAULT 'application/octet-stream',created_at INTEGER NOT NULL,expires_at INTEGER);
CREATE TABLE IF NOT EXISTS storage_tokens(id INTEGER PRIMARY KEY AUTOINCREMENT,object_id INTEGER NOT NULL,digest TEXT NOT NULL UNIQUE,scope TEXT NOT NULL,expires_at INTEGER,revoked_at INTEGER,created_at INTEGER NOT NULL,last_used INTEGER);
CREATE TABLE IF NOT EXISTS jobs(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,app_slug TEXT,schedule TEXT NOT NULL,timezone TEXT NOT NULL DEFAULT 'UTC',command TEXT NOT NULL,timeout_seconds INTEGER NOT NULL DEFAULT 60,max_retries INTEGER NOT NULL DEFAULT 0,enabled INTEGER NOT NULL DEFAULT 1,running INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS job_runs(id INTEGER PRIMARY KEY AUTOINCREMENT,job_id INTEGER NOT NULL,started_at INTEGER NOT NULL,finished_at INTEGER,status TEXT NOT NULL,exit_code INTEGER,log TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS ssh_keys(id INTEGER PRIMARY KEY AUTOINCREMENT,label TEXT NOT NULL,public_key TEXT NOT NULL,fingerprint TEXT NOT NULL,deployed INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,revoked_at INTEGER);
CREATE TABLE IF NOT EXISTS api_tokens(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,digest TEXT NOT NULL UNIQUE,scopes TEXT NOT NULL,expires_at INTEGER,revoked_at INTEGER,last_used INTEGER,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS mail_domains(id INTEGER PRIMARY KEY AUTOINCREMENT,domain TEXT NOT NULL UNIQUE,mx_reviewed INTEGER NOT NULL DEFAULT 0,dkim_selector TEXT,dkim_record TEXT,dkim_active INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS mailboxes(id INTEGER PRIMARY KEY AUTOINCREMENT,domain_id INTEGER NOT NULL,local TEXT NOT NULL,quota_mb INTEGER NOT NULL,created_at INTEGER NOT NULL,UNIQUE(domain_id,local));
CREATE TABLE IF NOT EXISTS mail_forwarders(id INTEGER PRIMARY KEY AUTOINCREMENT,domain_id INTEGER NOT NULL,source TEXT NOT NULL,destination TEXT NOT NULL,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS mail_sessions(digest TEXT PRIMARY KEY,mailbox_id INTEGER NOT NULL,address TEXT NOT NULL,expires_at INTEGER NOT NULL);`);
 // Preserve existing owner/setup sessions while adding bounded MFA/recovery grants.
 if(!db.prepare("SELECT sql FROM sqlite_master WHERE name='sessions'").get().sql.includes("'preauth'"))db.exec(`BEGIN IMMEDIATE;
 CREATE TABLE sessions_upgrade(digest TEXT PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('setup','owner','preauth','recovery')),expires_at INTEGER NOT NULL,last_used INTEGER NOT NULL);
 INSERT INTO sessions_upgrade SELECT * FROM sessions; DROP TABLE sessions; ALTER TABLE sessions_upgrade RENAME TO sessions; COMMIT;`);
 if(!db.prepare("SELECT sql FROM sqlite_master WHERE name='sessions'").get().sql.includes("'mailbox'"))db.exec(`BEGIN IMMEDIATE;
 CREATE TABLE sessions_upgrade2(digest TEXT PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('setup','owner','preauth','recovery','mailbox')),expires_at INTEGER NOT NULL,last_used INTEGER NOT NULL);
 INSERT INTO sessions_upgrade2 SELECT * FROM sessions; DROP TABLE sessions; ALTER TABLE sessions_upgrade2 RENAME TO sessions; COMMIT;`);
 db.exec(`CREATE TABLE IF NOT EXISTS owner_security(id INTEGER PRIMARY KEY CHECK(id=1),mfa_enabled INTEGER NOT NULL DEFAULT 0,last_totp INTEGER NOT NULL DEFAULT -1,recovery_codes TEXT NOT NULL DEFAULT '[]',pending_expires INTEGER NOT NULL DEFAULT 0);
 INSERT OR IGNORE INTO owner_security(id) VALUES(1);
 CREATE TABLE IF NOT EXISTS owner_recovery(id INTEGER PRIMARY KEY CHECK(id=1),digest TEXT NOT NULL,expires_at INTEGER NOT NULL,consumed_at INTEGER,reset_mfa INTEGER NOT NULL DEFAULT 0,session_digest TEXT);`);
 const one=(sql,...params)=>db.prepare(sql).get(...params),run=(sql,...params)=>db.prepare(sql).run(...params);
 function transaction(fn){db.exec('BEGIN IMMEDIATE');try{const value=fn();db.exec('COMMIT');return value;}catch(error){db.exec('ROLLBACK');throw error;}}
 function audit(event){run('INSERT INTO audit(event,at) VALUES(?,?)',event,clock());run('DELETE FROM audit WHERE id <= (SELECT COALESCE(MAX(id),0)-1000 FROM audit)');}
 function issueClaim(){return transaction(()=>{if(owner())throw new Error('Server already has an owner. Claim issuance is disabled.');const raw=token();run('DELETE FROM sessions WHERE kind=\'setup\'');run('INSERT OR REPLACE INTO claims VALUES(1,?,?,NULL)',digest(raw),clock()+15*60_000);audit('claim.issued');return raw;});}
 function owner(){return one('SELECT id,name,email,created_at FROM owners WHERE id=1');}
 function session(raw){if(!raw||!/^[A-Za-z0-9_-]{43}$/.test(raw))return null;const row=one('SELECT * FROM sessions WHERE digest=?',digest(raw));if(!row)return null;if(row.expires_at<=clock()||row.kind==='owner'&&row.last_used+30*60_000<=clock()){run('DELETE FROM sessions WHERE digest=?',row.digest);return null;}run('UPDATE sessions SET last_used=? WHERE digest=?',clock(),row.digest);return {...row,csrfToken:createHmac('sha256',key).update('csrf:'+raw).digest('base64url')};}
 function newSession(kind){const raw=token(),ttl=kind==='owner'?8*60*60_000:kind==='setup'?30*60_000:kind==='preauth'?5*60_000:10*60_000;run('DELETE FROM sessions WHERE expires_at<=?',clock());run('INSERT INTO sessions VALUES(?,?,?,?)',digest(raw),kind,clock()+ttl,clock());return {raw,kind,ttl,csrfToken:createHmac('sha256',key).update('csrf:'+raw).digest('base64url'),expiresAt:new Date(clock()+ttl).toISOString()};}
 function consume(raw){return transaction(()=>{const claim=one('SELECT * FROM claims WHERE id=1');if(owner()||!claim||claim.consumed_at!==null||claim.expires_at<=clock()||!equal(claim.digest,digest(raw)))return null;run('UPDATE claims SET consumed_at=? WHERE id=1',clock());const result=newSession('setup');audit('claim.consumed');return result;});}
 function createOwner(raw,values,passwordHash){return transaction(()=>{if(owner())return null;const current=session(raw);if(!current||current.kind!=='setup')return null;run('INSERT INTO owners VALUES(1,?,?,?,?)',values.name,values.email,passwordHash,clock());run('DELETE FROM sessions');const result=newSession('owner');audit('owner.created');return result;});}
 function signIn(){return transaction(()=>{const sessions=db.prepare('SELECT digest FROM sessions WHERE kind=\'owner\' ORDER BY last_used DESC').all();for(const row of sessions.slice(9))run('DELETE FROM sessions WHERE digest=?',row.digest);const result=newSession('owner');audit('session.created');return result;});}
 function throttle(id,max=10,period=5*60_000){return transaction(()=>{const now=clock();run('DELETE FROM limits WHERE reset_at<=?',now);let row=one('SELECT * FROM limits WHERE id=?',id);if(!row){if(one('SELECT COUNT(*) AS count FROM limits').count>=4096)return false;run('INSERT INTO limits VALUES(?,1,?)',id,now+period);return true;}if(row.count>=max)return false;run('UPDATE limits SET count=count+1 WHERE id=?',id);return true;});}
 function setSecret(id,value){if(!/^[a-zA-Z0-9._-]{1,128}$/.test(id))throw new Error('Invalid secret identifier.');const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from('v1:'+id));const ciphertext=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);run('INSERT OR REPLACE INTO secrets VALUES(?,?)',id,JSON.stringify({v:1,iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:ciphertext.toString('base64')}));}
 function getSecret(id){const row=one('SELECT encrypted FROM secrets WHERE id=?',id);if(!row)return null;const encrypted=JSON.parse(row.encrypted);if(encrypted.v!==1)throw new Error('Unsupported vault record.');const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(encrypted.iv,'base64'));decipher.setAAD(Buffer.from('v1:'+id));decipher.setAuthTag(Buffer.from(encrypted.tag,'base64'));return Buffer.concat([decipher.update(Buffer.from(encrypted.data,'base64')),decipher.final()]).toString('utf8');}
 function createMailSession(mailboxId,address,ttl=12*3600_000){const raw=token(),sessionDigest=digest(raw);db.prepare('INSERT INTO mail_sessions(digest,mailbox_id,address,expires_at) VALUES(?,?,?,?)').run(sessionDigest,mailboxId,address,clock()+ttl);db.prepare('DELETE FROM mail_sessions WHERE expires_at<?').run(clock());return {raw,ttl,csrfToken:createHmac('sha256',key).update('mailcsrf:'+raw).digest('base64url'),expiresAt:new Date(clock()+ttl).toISOString()};}
 function mailSession(raw){if(!raw)return null;const row=one('SELECT * FROM mail_sessions WHERE digest=?',digest(raw));if(!row)return null;if(row.expires_at<=clock()){run('DELETE FROM mail_sessions WHERE digest=?',row.digest);return null;}return {mailboxId:row.mailbox_id,address:row.address};}
 function dropMailSession(raw){if(!raw)return;db.prepare('DELETE FROM mail_sessions WHERE digest=?').run(digest(raw));}
 return {db,one,run,transaction,now:clock,newSession,audit,owner,session,issueClaim,consume,createOwner,signIn,throttle,setSecret,getSecret,createMailSession,mailSession,dropMailSession,close(){db.close();key.fill(0);}};
}
