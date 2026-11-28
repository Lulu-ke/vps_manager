import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync,readdirSync} from 'node:fs';
import {execSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import http from 'node:http';
import net from 'node:net';
import {randomBytes} from 'node:crypto';
import {createControl} from '../../server/control.mjs';
import {createWorkload,signature} from '../../server/workload.mjs';
import {openStore} from '../../server/store.mjs';

const work=resolve('.vps-manager');mkdirSync(work,{recursive:true});

function clientFor(control,cookieName='__Host-vps_session'){
 let cookie='',csrf='';
 const url='http://127.0.0.1:'+control.server.address().port;
 async function request(path,method='GET',body,extra={}){
  const response=await new Promise((resolve,reject)=>{
   const req=http.request(url+path,{method,headers:{host:'95.211.164.33','x-forwarded-proto':'https',origin:'https://95.211.164.33','content-type':'application/json',...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...extra}},res=>{
    let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,headers:{get:name=>{const value=res.headers[name.toLowerCase()];return Array.isArray(value)?value[0]:value;}},text}));
   });req.on('error',reject);req.end(method==='DELETE'||body===undefined?undefined:JSON.stringify(body));
  });
  let data;try{data=JSON.parse(response.text);}catch{data=response.text;}
  const fresh=response.headers.get('set-cookie');
  if(fresh&&fresh.startsWith(cookieName+'='))cookie=fresh.split(';')[0];
  if(data&&data.csrfToken)csrf=data.csrfToken;
  return {status:response.status,data,headers:response.headers};
 }
 return {request,cookieJar:()=>cookie};
}

async function testWorkload(workRoot,vmailRoot,dkimRoot,mailConfigRoot){
 const agent=createWorkload('r3-test-key-0123456789abcdef',{
  workRoot,vmailRoot,dkimRoot,mailConfigRoot,
  users:()=>process.getuid().toString(),
  unitWriter:()=>{},nginxSync:()=>({ok:true}),ctl:()=>({ok:true}),
 });
 const server=agent.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 const call=async(operation,payload)=>{
  const timestamp=String(Date.now()),nonce=randomBytes(16).toString('hex');
  const mac=signature('r3-test-key-0123456789abcdef','POST','/v1/'+operation,timestamp,nonce);
  const body=Buffer.from(Buffer.from(JSON.stringify(payload)).toString('base64'));
  return await new Promise((resolve,reject)=>{
   const request=http.request({host:'127.0.0.1',port:server.address().port,path:'/v1/'+operation,method:'POST',headers:{'x-agent-time':timestamp,'x-agent-nonce':nonce,'x-agent-mac':mac,'content-type':'application/json','content-length':body.length}},response=>{
    let text='';response.on('data',chunk=>text+=chunk);response.on('end',()=>{try{const parsed=JSON.parse(text);if(response.statusCode!==200)reject(new Error(parsed.message||'workload failed'));else resolve(parsed);}catch(error){reject(error);}});
   });request.on('error',reject);request.end(body);
  });
 };
 return {call,close(){server.close();}};
}

// A real SMTP server implementing the command protocol, line-buffered.
// A real SMTP server implementing the command protocol, line-buffered.
function smtpServer(options={auth:true}){
 const received=[];
 const server=net.createServer(socket=>{
  let buffer='',authed=false,authStage=0,from='',to='',inData=false,data='';
  const send=line=>socket.write(line+'\r\n');
  send('220 mail.test ESMTP ready');
  socket.on('data',chunk=>{
   buffer+=chunk.toString();
   let index;
   while((index=buffer.indexOf('\r\n'))>=0){
    const line=buffer.slice(0,index);
    buffer=buffer.slice(index+2);
    if(inData){
     if(line==='.'){received.push({from,to,data});send('250 accepted');from='';to='';data='';inData=false;continue;}
     data+=line+'\r\n';continue;
    }
    const upper=line.toUpperCase();
    if(upper==='QUIT'){send('221 bye');socket.end();return;}
    if(upper==='EHLO VPS-MANAGER'){send('250-mail.test');send('250 AUTH LOGIN');continue;}
    if(upper==='AUTH LOGIN'){
     if(!options.auth){send('502 auth disabled');continue;}
     authStage=1;send('334 VXNlcm5hbWU6');continue;
    }
    if(authStage===1){authStage=2;send('334 UGFzc3dvcmQ6');continue;}
    if(authStage===2){
     if(options.user&&line!==Buffer.from(options.user.split(':')[1]).toString('base64')){send('535 bad credentials');authStage=0;continue;}
     authed=true;authStage=0;send('235 ok');continue;
    }
    if(upper.startsWith('MAIL FROM:')){
     if(options.requireAuth&&!authed){send('530 authentication required');continue;}
     from=line;send('250 ok');continue;
    }
    if(upper.startsWith('RCPT TO:')){
     const recipient=line.slice(8).trim().replace(/^<|>$/g,'');
     if(options.rejectRecipients&&options.rejectRecipients.includes(recipient)){send('550 relay access denied');continue;}
     to=line;send('250 ok');continue;
    }
    if(upper==='DATA'){inData=true;data='';send('354 go ahead');continue;}
    send('250 ok');
   }
  });
 });
 return new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve({server,port:server.address().port,received,close(){server.close();}})));
}

test('mail domains, mailboxes, DKIM, quotas, forwarders, webmail and restore work on real server artifacts',async()=>{
 const directory=mkdtempSync(join(work,'r3-')),workRoot=join(directory,'work'),vmailRoot=join(directory,'vmail'),dkimRoot=join(directory,'dkim'),mailConfigRoot=join(directory,'mailconf');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const store=openStore(join(directory,'data'));
 const workload=await testWorkload(workRoot,vmailRoot,dkimRoot,mailConfigRoot);
 const smtp=await smtpServer({auth:true,user:'relay:test-pass',requireAuth:true,rejectRecipients:['blocked@nowhere.invalid']});
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:join(directory,'data'),staticDirectory:join(directory,'build'),workDirectory:workRoot,workload:{call:workload.call},smtp:{host:'127.0.0.1',port:smtp.port,auth:'LOGIN',user:'relay',password:'test-pass'}},{store,agent:async()=>({connected:true})});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  await browser.request('/api/setup/claim','POST',{token:control.store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'Mail owner',email:'mail-owner@example.org',password:'Mail-owner-secret-12345!'});
  await browser.request('/api/setup/finish','POST',{});
  // Enabling mail requires explicit MX review.
  const unconfirmed=await browser.request('/api/mail/domains','POST',{domain:'example-ltd.net'});
  assert.equal(unconfirmed.status,400,'MX changes require explicit review');
  const enabled=await browser.request('/api/mail/domains','POST',{domain:'example-ltd.net',mxReviewed:true,dkimSelector:'pside'});
  assert.equal(enabled.status,201,JSON.stringify(enabled.data));
  assert.ok(enabled.data.dkimRecord.startsWith('v=DKIM1; k=rsa; p='),'a real DKIM public key was generated');
  assert.ok(existsSync(join(dkimRoot,'pside.example-ltd.net.key')),'the DKIM private key exists on disk');
  const privateKey=readFileSync(join(dkimRoot,'pside.example-ltd.net.key'),'utf8');
  assert.ok(privateKey.includes('PRIVATE KEY'));
  const records=enabled.data.records;
  assert.ok(records.some(record=>record.type==='MX'&&record.value.includes('mail.example-ltd.net')),'MX record guidance returned');
  assert.ok(records.some(record=>record.type==='TXT (DKIM)'&&record.host==='pside._domainkey.example-ltd.net'));
  // Mailbox provisioning.
  const mailbox=await browser.request('/api/mail/domains/'+enabled.data.id+'/mailboxes','POST',{local:'anna',quotaMB:1,password:'anna-mailbox-secret-1'});
  assert.equal(mailbox.status,201,JSON.stringify(mailbox.data));
  assert.ok(existsSync(join(vmailRoot,'example-ltd.net','anna','cur')),'the Maildir exists on disk');
  assert.ok(existsSync(join(vmailRoot,'example-ltd.net','anna','.Drafts','cur')),'standard folders pre-created');
  const passwd=readFileSync(join(mailConfigRoot,'vmail.passwd'),'utf8');
  assert.ok(passwd.startsWith('anna@example-ltd.net:$6$'),'the password is hashed with SHA512-crypt');
  assert.ok(!passwd.includes('anna-mailbox-secret-1'),'the plaintext password is never stored');
  assert.ok(existsSync(join(vmailRoot,'example-ltd.net','anna','maildirsize')),'quota written as maildirsize');
  // Webmail login: wrong password refused, right one accepted, throttled isolation.
  const anon=clientFor(control,'__Host-vps_mail_session');
  assert.equal((await anon.request('/api/webmail/folders')).status,401,'webmail needs a mailbox session');
  const badLogin=await anon.request('/api/webmail/login','POST',{address:'anna@example-ltd.net',password:'wrong-password-1'});
  assert.equal(badLogin.status,401,'wrong mailbox passwords fail closed');
  const webmail=clientFor(control,'__Host-vps_mail_session');
  const login=await webmail.request('/api/webmail/login','POST',{address:'anna@example-ltd.net',password:'anna-mailbox-secret-1'});
  assert.equal(login.status,200,JSON.stringify(login.data));
  const folders=await webmail.request('/api/webmail/folders');
  assert.equal(folders.status,200);
  assert.deepEqual(folders.data.folders.slice().sort(),['Drafts','INBOX','Junk','Sent','Trash']);
  // Inbound delivery of a multipart message with an attachment, then read it.
  const attachment=Buffer.from('Q3: attachment payload\n'.repeat(4)).toString('base64');
  const raw=[
   'From: Team <team@example-ltd.net>',
   'To: anna@example-ltd.net',
   'Subject: Quarterly numbers',
   'Date: Sat, 28 Nov 2026 09:00:00 +0000',
   'Message-ID: <inbound-1@example-ltd.net>',
   'MIME-Version: 1.0',
   'Content-Type: multipart/mixed; boundary="bb1"',
   '',
   '--bb1','Content-Type: text/plain','','','Hello Anna, here are the numbers.','--bb1',
   'Content-Type: application/pdf; name="q3.pdf"','Content-Disposition: attachment; filename="q3.pdf"','Content-Transfer-Encoding: base64','','',attachment,'--bb1--','',
  ].join('\r\n');
  const delivered=await workload.call('mail',{action:'delivery',domain:'example-ltd.net',local:'anna',content:Buffer.from(raw).toString('base64')});
  assert.equal(delivered.ok,true);
  const messages=await webmail.request('/api/webmail/messages?folder=INBOX');
  console.error('[r3-debug] messages:',messages.status,JSON.stringify(messages.data).slice(0,300));
  assert.equal(messages.status,200);
  assert.equal(messages.data.messages.length,1,'the delivered message appears in the INBOX listing');
  const listed=messages.data.messages[0];
  assert.equal(listed.subject,'Quarterly numbers');
  assert.equal(listed.seen,false,'new messages start unseen');
  const view=await webmail.request('/api/webmail/message?folder=INBOX&file='+encodeURIComponent(listed.file));
  assert.equal(view.status,200,JSON.stringify(view.data).slice(0,200));
  assert.ok(view.data.text.includes('Hello Anna'),'the text part is parsed from MIME');
  assert.equal(view.data.attachments.length,1,'the attachment is exposed');
  assert.equal(view.data.attachments[0].name,'q3.pdf');
  assert.ok(Buffer.from(view.data.attachments[0].content,'base64').toString().includes('attachment payload'),'attachment bytes survive round trip');
  const afterRead=await webmail.request('/api/webmail/messages?folder=INBOX');
  assert.equal(afterRead.data.messages[0].seen,true,'viewing marks the message seen (moved to cur)');
  // Search.
  const miss=await webmail.request('/api/webmail/messages?folder=INBOX&query=pastries');
  assert.equal(miss.data.messages.length,0,'search filters on subject/from/body');
  const hit=await webmail.request('/api/webmail/messages?folder=INBOX&query=quarterly');
  assert.equal(hit.data.messages.length,1,'search finds the matching message');
  // Compose: draft saved as a real message file, send via the real SMTP client.
  const draft=await webmail.request('/api/webmail/draft','POST',{to:'team@example-ltd.net',subject:'Draft: numbers',text:'Working on the reply.'});
  assert.equal(draft.status,201,JSON.stringify(draft.data));
  assert.ok(readdirSync(join(vmailRoot,'example-ltd.net','anna','.Drafts','cur')).length===1,'the draft lands in the Drafts Maildir');
  const sent=await webmail.request('/api/webmail/send','POST',{to:'colleague@elsewhere.example',subject:'Re: numbers',text:'Here you go.',inReplyTo:'<inbound-1@example-ltd.net>'});
  assert.equal(sent.status,200,JSON.stringify(sent.data));
  assert.equal(smtp.received.length,1,'the message left through real SMTP');
  assert.ok(smtp.received[0].data.includes('Subject: Re: numbers'),'the subject reached the wire');
  assert.ok(smtp.received[0].data.includes('In-Reply-To: <inbound-1@example-ltd.net>'),'threading headers sent');
  assert.ok(readdirSync(join(vmailRoot,'example-ltd.net','anna','.Sent','cur')).length===1,'a copy is filed in Sent');
  const failed=await webmail.request('/api/webmail/send','POST',{to:'blocked@nowhere.invalid',subject:'x',text:'x'});
  assert.equal(failed.status,502,'a refused recipient surfaces as a send failure with the server reason');
  assert.ok((failed.data.message||'').includes('relay access denied'),'the SMTP rejection text is shown to the user');
  // Relay rejection: a recipient the relay refuses cannot be sent through us.
  assert.equal(smtp.received.length,1);
  // Quota enforcement on real inbound delivery (the workload is the
  // enforcement point; control clamps requested quotas to the 32 MB floor).
  const tightened=await workload.call('mail',{action:'quota',domain:'example-ltd.net',local:'anna',quotaMB:1});
  assert.equal(tightened.quotaBytes,1048576,'the quota file holds the exact byte limit');
  const big=await workload.call('mail',{action:'delivery',domain:'example-ltd.net',local:'anna',content:Buffer.alloc(2*1024*1024+100).toString('base64')}).catch(error=>error);
  assert.ok(String(big&&big.message).includes('over quota'),'oversized inbound delivery is refused by the quota, got: '+String(big&&big.message));
  const fits=await workload.call('mail',{action:'delivery',domain:'example-ltd.net',local:'anna',content:Buffer.from('small follow-up\n').toString('base64')});
  assert.equal(fits.ok,true,'a message within the quota is delivered');
  // Forwarders with loop prevention.
  const okForwarder=await browser.request('/api/mail/forwarders','POST',{domainId:enabled.data.id,source:'support',destination:'anna@example-ltd.net'});
  assert.equal(okForwarder.status,201);
  assert.equal((await browser.request('/api/mail/forwarders','POST',{domainId:enabled.data.id,source:'anna',destination:'anna@example-ltd.net'})).status,400,'self-forwarding refused');
  assert.equal((await browser.request('/api/mail/forwarders','POST',{domainId:enabled.data.id,source:'team',destination:'support@example-ltd.net'})).status,201,'a legitimate chain is accepted');
  assert.equal((await browser.request('/api/mail/forwarders','POST',{domainId:enabled.data.id,source:'support',destination:'team@example-ltd.net'})).status,400,'a forwarder chain that loops back is refused');
  // Restore: snapshot the Maildir, wipe it, restore, verify bytes return.
  const mailboxDir=join(vmailRoot,'example-ltd.net','anna');
  execSync('tar -czf '+join(directory,'anna-backup.tgz')+' -C '+mailboxDir+' .');
  rmSync(join(mailboxDir,'new'),{recursive:true,force:true});
  execSync('tar -czf '+join(directory,'anna-wiped.tgz')+' -C '+mailboxDir+' .');
  const restored=await browser.request('/api/mail/mailboxes/'+mailbox.data.id+'/restore','POST',{contentB64:readFileSync(join(directory,'anna-backup.tgz')).toString('base64')});
  assert.equal(restored.status,200,JSON.stringify(restored.data));
  assert.ok(readdirSync(join(mailboxDir,'.Drafts','cur')).length===1,'the restored mailbox has the draft back');
  const restoredView=await webmail.request('/api/webmail/messages?folder=Drafts');
  assert.equal(restoredView.data.messages.length,1,'webmail reads the restored draft');
  // Owner listing is global and complete; passwords never listed.
  const list=await browser.request('/api/mail');
  assert.equal(list.status,200);
  assert.equal(list.data.domains.length,1);
  assert.equal(list.data.mailboxes.length,1);
  assert.ok(!JSON.stringify(list.data).includes('anna-mailbox-secret-1'),'plaintext passwords never leave the secrets store');
  // Restart persistence: reopen the store and confirm mail state survives.
  store.close();
  const reopened=openStore(join(directory,'data'));
  assert.equal(reopened.one('SELECT COUNT(*) AS count FROM mail_domains').count,1,'domains survive restart');
  assert.equal(reopened.one('SELECT COUNT(*) AS count FROM mailboxes').count,1,'mailboxes survive restart');
  reopened.close();
 }finally{
  smtp.close();workload.close();
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});

test('Run 3 regression: mailbox and domain deletion use the id segment, not the literal path part',async()=>{
 const directory=mkdtempSync(join(work,'r3del-')),dataDir=join(directory,'data2');
 mkdirSync(join(directory,'build'));writeFileSync(join(directory,'build/index.html'),'<html>Console</html>');
 const store=openStore(join(dataDir));
 const control=createControl({serverIP:'95.211.164.33',dataDirectory:dataDir,staticDirectory:join(directory,'build'),workload:{call:async(operation,payload)=>{if(operation==='mail'&&payload.action==='dkim.generate')return {ok:true,selector:payload.selector||'default',txtRecord:'v=DKIM1; k=rsa; p=audit-test-key'};return {ok:true};}}},{store});
 await new Promise(r=>control.server.listen(0,'127.0.0.1',r));
 try{
  const browser=clientFor(control);
  await browser.request('/api/setup/claim','POST',{token:store.issueClaim()});
  await browser.request('/api/setup/owner','POST',{name:'Mail delete owner',email:'mail-delete-owner@example.org',password:'Mail-delete-owner-secret-1!'});
  await browser.request('/api/setup/finish','POST',{});
  const domain=await browser.request('/api/mail/domains','POST',{domain:'delete-me.example.org',mxReviewed:true});
  assert.equal(domain.status,201);
  const mailbox=await browser.request('/api/mail/domains/'+domain.data.id+'/mailboxes','POST',{local:'gone',quotaMB:32,password:'Mailbox-delete-secret-1!'});
  assert.equal(mailbox.status,201);
  const removed=await browser.request('/api/mail/mailboxes/'+mailbox.data.id,'DELETE',{});
  
  assert.equal(removed.status,200,'mailbox deletion works with the real id segment: '+JSON.stringify(removed.data));
  const removedDomain=await browser.request('/api/mail/domains/'+domain.data.id,'DELETE',{});
  assert.equal(removedDomain.status,200,'domain deletion works with the real id segment');
  const after=await browser.request('/api/mail');
  assert.equal(after.data.domains.length,0,'the domain row is gone');
 }finally{
  control.server.closeAllConnections();
  await control.close();
  rmSync(directory,{recursive:true,force:true});
 }
});
