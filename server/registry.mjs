import {randomBytes} from 'node:crypto';
import {digest} from './store.mjs';

const SLUG=/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const KINDS={static:'static',node:'process',next:'process',python:'process',php:'process',docker:'process'};
const ENV_KEY=/^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
export function revisionId(now){return new Date(now()).toISOString().replace(/\D/g,'').slice(0,14)+'-'+randomBytes(3).toString('hex');}
export function jobId(now){return 'b'+new Date(now()).toISOString().replace(/\D/g,'').slice(0,14)+randomBytes(3).toString('hex');}
/**
 * Application registry: durable applications, revisions, builds, encrypted
 * environment and volumes. Ports are allocated from a fixed loopback range and
 * each application owns its own HTTPS origin on a dedicated port.
 */
export function createRegistry(store,{now=Date.now}={}){
 const db=store.db;
 db.exec(`CREATE TABLE IF NOT EXISTS applications(id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE NOT NULL, framework TEXT NOT NULL, kind TEXT NOT NULL, port INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'creating', health_path TEXT NOT NULL DEFAULT '/', current_revision TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS dns_zones(id INTEGER PRIMARY KEY AUTOINCREMENT, zone TEXT UNIQUE NOT NULL, created_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS dns_records(id INTEGER PRIMARY KEY AUTOINCREMENT, zone_id INTEGER NOT NULL, name TEXT NOT NULL DEFAULT '', type TEXT NOT NULL, value TEXT NOT NULL, ttl INTEGER NOT NULL DEFAULT 3600, priority INTEGER, created_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS revisions(id INTEGER PRIMARY KEY AUTOINCREMENT, app_id INTEGER NOT NULL, revision TEXT NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'building', created_at INTEGER NOT NULL, UNIQUE(app_id, revision));
 CREATE TABLE IF NOT EXISTS builds(id INTEGER PRIMARY KEY AUTOINCREMENT, app_id INTEGER NOT NULL, revision_id INTEGER NOT NULL, job_id TEXT NOT NULL UNIQUE, state TEXT NOT NULL DEFAULT 'queued', error TEXT, created_at INTEGER NOT NULL, finished_at INTEGER);
 CREATE TABLE IF NOT EXISTS app_env(id INTEGER PRIMARY KEY AUTOINCREMENT, app_id INTEGER NOT NULL, key TEXT NOT NULL, UNIQUE(app_id,key));
 CREATE TABLE IF NOT EXISTS app_volumes(id INTEGER PRIMARY KEY AUTOINCREMENT, app_id INTEGER NOT NULL, name TEXT NOT NULL, UNIQUE(app_id,name));
 CREATE TABLE IF NOT EXISTS github_links(id INTEGER PRIMARY KEY AUTOINCREMENT, app_id INTEGER NOT NULL UNIQUE, repo TEXT NOT NULL, branch TEXT NOT NULL, has_token INTEGER NOT NULL DEFAULT 0, webhook_digest TEXT NOT NULL, deliveries TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS app_domains(id INTEGER PRIMARY KEY AUTOINCREMENT, app_id INTEGER NOT NULL, hostname TEXT UNIQUE NOT NULL, kind TEXT NOT NULL DEFAULT 'app', https TEXT NOT NULL DEFAULT 'none', destination TEXT NOT NULL, created_at INTEGER NOT NULL);`);
 const one=store.one,run=store.run;
 function listRevisions(slug){const app=one('SELECT id FROM applications WHERE slug=?',slug);if(!app)return [];return db.prepare('SELECT revision,status,source,created_at AS createdAt FROM revisions WHERE app_id=? ORDER BY id DESC LIMIT 20').all(app.id);}
 function application(slug){const app=one('SELECT * FROM applications WHERE slug=?',slug);if(!app)return null;return {...app,currentRevision:app.current_revision};}
 function listApplications(){return db.prepare('SELECT * FROM applications ORDER BY id').all().map(item=>({...item,currentRevision:item.current_revision}))}
 function createApplication(values){
  const slug=String(values.slug||'');
  if(!SLUG.test(slug))throw new Error('Use a short application name of lowercase letters, numbers and dashes.');
  if(!KINDS[values.framework])throw new Error('Choose a supported framework: '+Object.keys(KINDS).join(', ')+'.');
  return store.transaction(()=>{
   if(one('SELECT id FROM applications WHERE slug=?',slug))throw new Error('An application with that name already exists.');
   const used=db.prepare('SELECT port FROM applications').all().map(row=>row.port);
   let port=null;for(let candidate=8100;candidate<=8189;candidate++)if(!used.includes(candidate)){port=candidate;break;}
   if(port===null)throw new Error('All application ports are in use.');
   const stamp=now();
   run('INSERT INTO applications(slug,framework,kind,port,status,health_path,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',slug,values.framework,KINDS[values.framework],port,'creating','/',stamp,stamp);
   return application(slug);
  });
 }
 function enqueueBuild(slug,source,steps,execStart){
  const app=application(slug);
  if(!app)throw new Error('Unknown application.');
  const revision=revisionId(now),id=jobId(now);
  return store.transaction(()=>{
   const info=run('INSERT INTO revisions(app_id,revision,source,status,created_at) VALUES(?,?,?,?,?)',app.id,revision,source,'building',now());
   run('INSERT INTO builds(app_id,revision_id,job_id,state,created_at) VALUES(?,?,?,?,?)',app.id,info.lastInsertRowid,id,'queued',now());
   run('UPDATE applications SET status=?, updated_at=? WHERE id=?','building',now(),app.id);
   return {app,revision,jobId:id,steps,execStart};
  });
 }
 function queuedBuild(jobIdValue){const build=one('SELECT * FROM builds WHERE job_id=?',jobIdValue);if(!build||build.state!=='queued')return null;return {...build,revision:one('SELECT revision FROM revisions WHERE id=?',build.revision_id)?.revision};}
 function finishBuild(jobIdValue,ok,error){
  return store.transaction(()=>{
   const build=one('SELECT * FROM builds WHERE job_id=?',jobIdValue);
   if(!build||build.state!=='queued')return null;
   run('UPDATE builds SET state=?, error=?, finished_at=? WHERE id=?',ok?'done':'failed',ok?null:String(error||'').slice(0,500),now(),build.id);
   const revision=one('SELECT * FROM revisions WHERE id=?',build.revision_id);
   const app=one('SELECT * FROM applications WHERE id=?',build.app_id);
   if(ok){
    run('UPDATE revisions SET status=? WHERE id=?','live',build.revision_id);
    run('UPDATE applications SET status=?, current_revision=?, updated_at=? WHERE id=?','live',revision.revision,now(),app.id);
    store.audit('app.revision_promoted');
   }else{
    run('UPDATE revisions SET status=? WHERE id=?','failed',build.revision_id);
    const previous=one("SELECT revision FROM revisions WHERE app_id=? AND status='live' ORDER BY id DESC LIMIT 1",app.id);
    run('UPDATE applications SET status=?, updated_at=? WHERE id=?',previous?'live':'failed',now(),app.id);
    store.audit('app.build_failed');
   }
   return application(app.slug);
  });
 }
 function markRevisionLive(slug,revision){return store.transaction(()=>{const app=application(slug);if(!app)throw new Error('Unknown application.');const row=one('SELECT * FROM revisions WHERE app_id=? AND revision=?',app.id,revision);if(!row||row.status!=='live')throw new Error('Rollback needs a previously live release.');run('UPDATE applications SET status=?, current_revision=?, updated_at=? WHERE id=?','live',revision,now(),app.id);store.audit('app.rollback');return application(slug);});}
 function setApplicationStatus(slug,status){run('UPDATE applications SET status=?, updated_at=? WHERE id=?',status,now(),application(slug).id);}
  function setEnv(slug,key,value){
  if(!ENV_KEY.test(key))throw new Error('Environment keys use letters, numbers and underscores.');
  if(typeof value!=='string'||value.length>4096)throw new Error('Environment values are limited to 4096 characters.');
  const app=application(slug);
  store.transaction(()=>{
   store.setSecret('appenv.'+app.id+'.'+key,value);
   run('INSERT OR REPLACE INTO app_env(app_id,key) VALUES(?,?)',app.id,key);
  });
  return {key};
 }
 function envKeys(slug){const app=application(slug);return db.prepare('SELECT key FROM app_env WHERE app_id=? ORDER BY key').all(app.id).map(row=>row.key);}
function secretId(appId,key){return 'appenv.'+appId+'.'+key;}
 function getEnv(slug){const app=application(slug);const rows=db.prepare('SELECT key FROM app_env WHERE app_id=? ORDER BY key').all(app.id);return rows.map(row=>({key:row.key,value:store.getSecret(secretId(app.id,row.key))}));}
 function deleteEnv(slug,key){const app=application(slug);run('DELETE FROM app_env WHERE app_id=? AND key=?',app.id,key);return {key};}
 function addVolume(slug,name){
  if(!/^[a-z0-9][a-z0-9-]{0,40}$/.test(name))throw new Error('Volume names use lowercase letters, numbers and dashes.');
  const app=application(slug);
  return store.transaction(()=>{
   if(one('SELECT id FROM app_volumes WHERE app_id=? AND name=?',app.id,name))throw new Error('That volume already exists.');
   run('INSERT INTO app_volumes(app_id,name) VALUES(?,?)',app.id,name);
   return {slug,name,path:'/var/lib/vps-manager-work/'+slug+'/volumes/'+name};
  });
 }
 function volumes(slug){const app=application(slug);return db.prepare('SELECT name FROM app_volumes WHERE app_id=? ORDER BY name').all(app.id).map(row=>({name:row.name,path:'/var/lib/vps-manager-work/'+slug+'/volumes/'+row.name}));}
 function builds(slug){const app=application(slug);return db.prepare('SELECT b.job_id,b.state,b.error,b.created_at,b.finished_at,r.revision FROM builds b JOIN revisions r ON r.id=b.revision_id WHERE b.app_id=? ORDER BY b.id DESC LIMIT 20').all(app.id);}
 function revisions(slug){const app=application(slug);return db.prepare("SELECT revision,source,status,created_at FROM revisions WHERE app_id=? ORDER BY id DESC LIMIT 20").all(app.id);}
 function deleteApplication(slug){
  return store.transaction(()=>{
   const app=application(slug);
   if(!app)throw new Error('Unknown application.');
   for(const row of db.prepare('SELECT key FROM app_env WHERE app_id=?').all(app.id))store.run('DELETE FROM secrets WHERE id=?',secretId(app.id,row.key));
   run('DELETE FROM app_env WHERE app_id=?',app.id);run('DELETE FROM app_volumes WHERE app_id=?',app.id);
   const buildsRows=db.prepare('SELECT id FROM builds WHERE app_id=?').all(app.id);
   run('DELETE FROM builds WHERE app_id=?',app.id);run('DELETE FROM revisions WHERE app_id=?',app.id);run('DELETE FROM applications WHERE id=?',app.id);
   store.audit('app.deleted');
   return {slug};
  });
 }
 function setGithubLink(slug,values,webhookSecret){
  if(!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(values.repo))throw new Error('Use a GitHub repository like owner/name.');
  if(typeof values.branch!=='string'||!/^[-A-Za-z0-9._/]{1,200}$/.test(values.branch))throw new Error('Enter a valid branch name.');
  return store.transaction(()=>{
   const app=application(slug);
   const existing=one('SELECT id FROM github_links WHERE app_id=?',app.id);
   const hasToken=existing?Boolean(existing.has_token)||!!values.token:!!values.token;
   if(values.token)store.setSecret('github.token.'+app.id,values.token);
   if(!existing&&values.token===undefined)store.setSecret('github.token.'+app.id,'');
   const secretDigest=digest(webhookSecret);
   if(existing)run('UPDATE github_links SET repo=?,branch=?,has_token=?,webhook_digest=? WHERE id=?',values.repo,values.branch,hasToken?1:0,secretDigest,existing.id);
   else run('INSERT INTO github_links(app_id,repo,branch,has_token,webhook_digest,created_at) VALUES(?,?,?,?,?,?)',app.id,values.repo,values.branch,hasToken?1:0,secretDigest,now());
   store.audit('app.github_linked');
   return {repo:values.repo,branch:values.branch,hasToken};
  });
 }
 function githubLink(slug){
  const app=application(slug);if(!app)return null;
  const row=one('SELECT * FROM github_links WHERE app_id=?',app.id);
  if(!row)return null;
  return {repo:row.repo,branch:row.branch,hasToken:!!row.has_token,deliveries:JSON.parse(row.deliveries||'[]')};
 }
 function clearGithubLink(slug){const app=application(slug);run('DELETE FROM github_links WHERE app_id=?',app.id);store.run('DELETE FROM secrets WHERE id=?','github.token.'+app.id);store.run('DELETE FROM secrets WHERE id=?','github.webhook.'+app.id);return {slug};}
 function githubToken(slug){const app=application(slug);const value=store.getSecret('github.token.'+app.id);return value&&value.length?value:null;}
 function setWebhookSecret(slug,secret){const app=application(slug);store.setSecret('github.webhook.'+app.id,secret);}
 function webhookSecret(slug){const app=application(slug);try{return store.getSecret('github.webhook.'+app.id);}catch{return null;}}
 function recordDelivery(slug,deliveryId){
  const app=application(slug);if(!app)return false;
  return store.transaction(()=>{
   const row=one('SELECT deliveries FROM github_links WHERE app_id=?',app.id);
   const list=JSON.parse(row.deliveries||'[]');
   if(list.includes(deliveryId))return false;
   list.push(deliveryId);
   run('UPDATE github_links SET deliveries=? WHERE app_id=?',JSON.stringify(list.slice(-32)),app.id);
   return true;
  });
 }
 function domains(slug){
  const app=application(slug);if(!app)return [];
  return db.prepare('SELECT id,hostname,kind,https,destination,created_at AS createdAt FROM app_domains WHERE app_id=? ORDER BY id DESC').all(app.id);
 }
 function addDomain(slug,values){
  const app=application(slug);if(!app)throw new Error('Unknown application.');
  const existing=db.prepare('SELECT id FROM app_domains WHERE hostname=?').get(values.hostname);
  if(existing)throw new Error('That hostname is already connected.');
  db.prepare('INSERT INTO app_domains(app_id,hostname,kind,https,destination,created_at) VALUES(?,?,?,?,?,?)').run(app.id,values.hostname,values.kind||'app',values.https||'none',values.destination||'',Date.now());
  return db.prepare('SELECT id,hostname,kind,https,destination FROM app_domains WHERE hostname=?').get(values.hostname);
 }
 function updateDomainCertificate(hostname,https){db.prepare('UPDATE app_domains SET https=? WHERE hostname=?').run(https,hostname);}
 function removeDomain(slug,domainId){
  const app=application(slug);if(!app)throw new Error('Unknown application.');
  const row=db.prepare('SELECT hostname FROM app_domains WHERE id=? AND app_id=?').get(domainId,app.id);
  if(!row)throw new Error('Unknown domain.');
  db.prepare('DELETE FROM app_domains WHERE id=?').run(domainId);
  return row.hostname;
 }
const DNS_TYPES=['A','AAAA','CNAME','MX','TXT','NS','CAA','SRV'];
const ZONE_RE=/^(?!-)[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/;
function dnsZoneRow(id){const row=one('SELECT * FROM dns_zones WHERE id=?',id);if(!row)throw new Error('Unknown DNS zone.');return row;}
function dnsRecords(zoneId){return db.prepare('SELECT id,name,type,value,ttl,priority FROM dns_records WHERE zone_id=? ORDER BY id').all(zoneId);}
function validateRecord(values){
 const type=String(values.type||'').toUpperCase();
 if(!DNS_TYPES.includes(type))throw new Error('Unsupported record type. Use one of: '+DNS_TYPES.join(', ')+'.');
 const name=String(values.name||'').trim().toLowerCase();
 if(name&&!/^(?!-)[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})*$/.test(name))throw new Error('Record names use lowercase letters, numbers and dashes.');
 if(type==='CNAME'&&name==='')throw new Error('The zone apex cannot be a CNAME.');
 const value=String(values.value||'').trim();
 if(!value||value.length>512)throw new Error('Record value is required (max 512 characters).');
 if(type==='A'&&!/^(\d{1,3}\.){3}\d{1,3}$/.test(value))throw new Error('A records need an IPv4 address.');
 if(type==='AAAA'&&!value.includes(':'))throw new Error('AAAA records need an IPv6 address.');
 if(type==='MX'&&!/^[^@\s]+\.[a-z0-9.-]+$/.test(value.replace(/\.$/,'')))throw new Error('MX records need a hostname.');
 if(type==='CNAME'&&dnsRecords(values.zoneId).some(r=>r.name===name&&r.type!=='CNAME'))throw new Error('A CNAME cannot coexist with other records on the same name.');
 if((type==='MX'||type==='SRV')&&values.priority!==undefined&&!Number.isInteger(Number(values.priority)))throw new Error('Priority must be a whole number.');
 const ttl=Number.isInteger(Number(values.ttl))&&Number(values.ttl)>=60&&Number(values.ttl)<=86400?Number(values.ttl):3600;
 return {name,type,value,ttl,priority:(type==='MX'||type==='SRV')?Number(values.priority||10):null};
}
function dnsZoneListInternal(){
 return db.prepare('SELECT z.id,z.zone,z.created_at AS createdAt,(SELECT COUNT(*) FROM dns_records r WHERE r.zone_id=z.id) AS recordCount FROM dns_zones z ORDER BY z.id').all();
}
function dnsZoneCreate(zoneRaw,serverIP){
 const zone=String(zoneRaw||'').trim().toLowerCase().replace(/\.$/,'');
 if(!ZONE_RE.test(zone))throw new Error('Enter a valid zone like example-ltd.net.');
 return store.transaction(()=>{
  if(one('SELECT id FROM dns_zones WHERE zone=?',zone))throw new Error('That zone is already managed here.');
  const info=run('INSERT INTO dns_zones(zone,created_at) VALUES(?,?)',zone,now());
  // delegation records: nameservers + glue, so the registrar only needs ns1/ns2
  run('INSERT INTO dns_records(zone_id,name,type,value,ttl,priority,created_at) VALUES(?,?,?,?,?,NULL,?)',info.lastInsertRowid,'','NS','ns1.'+zone+'.',86400,now());
  run('INSERT INTO dns_records(zone_id,name,type,value,ttl,priority,created_at) VALUES(?,?,?,?,?,NULL,?)',info.lastInsertRowid,'','NS','ns2.'+zone+'.',86400,now());
  run('INSERT INTO dns_records(zone_id,name,type,value,ttl,priority,created_at) VALUES(?,?,?,?,?,NULL,?)',info.lastInsertRowid,'ns1','A',serverIP,86400,now());
  run('INSERT INTO dns_records(zone_id,name,type,value,ttl,priority,created_at) VALUES(?,?,?,?,?,NULL,?)',info.lastInsertRowid,'ns2','A',serverIP,86400,now());
  store.audit('dns.zone.create');
  return dnsZone(info.lastInsertRowid);
 });
}
function dnsZone(id){const row=dnsZoneRow(id);return {...row,records:dnsRecords(row.id)};}
function dnsZoneDelete(id){
 const row=dnsZoneRow(id);
 store.transaction(()=>{
  run('DELETE FROM dns_records WHERE zone_id=?',id);
  run('DELETE FROM dns_zones WHERE id=?',id);
 });
 store.audit('dns.zone.delete');
 return row;
}
function dnsRecordCreate(zoneId,values){
 const row=dnsZoneRow(zoneId);
 const record=validateRecord({...values,zoneId});
 const info=store.transaction(()=>run('INSERT INTO dns_records(zone_id,name,type,value,ttl,priority,created_at) VALUES(?,?,?,?,?,?,?)',zoneId,record.name,record.type,record.value,record.ttl,record.priority,now()));
 store.audit('dns.record.create');
 return record;
}
function dnsRecordDelete(recordId){
 const row=one('SELECT * FROM dns_records WHERE id=?',recordId);
 if(!row)throw new Error('Unknown DNS record.');
 run('DELETE FROM dns_records WHERE id=?',recordId);
 store.audit('dns.record.delete');
 return row;
}
 return {application,listApplications,createApplication,enqueueBuild,queuedBuild,finishBuild,markRevisionLive,setApplicationStatus,setEnv,listRevisions,envKeys,getEnv,deleteEnv,addVolume,volumes,builds,revisions,deleteApplication,setGithubLink,githubLink,clearGithubLink,githubToken,setWebhookSecret,webhookSecret,recordDelivery,domains,addDomain,updateDomainCertificate,removeDomain,dnsZones:dnsZoneListInternal,dnsZone,dnsZoneCreate,dnsZoneDelete,dnsRecordCreate,dnsRecordDelete};
}
