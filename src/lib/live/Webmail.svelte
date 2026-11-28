<script lang="ts">
 import {onMount} from 'svelte';
 
 interface Message{folder:string;file:string;subject:string;from:string;date:string;seen:boolean;size:number}
 interface Attachment{name:string;contentType:string;content:string}
 let signedIn=$state(false),address=$state(''),password=$state('');
 let folders=$state<string[]>([]),folder=$state('INBOX'),messages=$state<Message[]>([]),query=$state('');
 let open=$state<null|{headers:{subject?:string;from?:string;to?:string;date?:string;messageId?:string},text:string,attachments:Attachment[]}>(null);
 let compose=$state<null|{to:string;subject:string;text:string;replyTo?:string}>(null);
 let error=$state(''),notice=$state(''),busy=$state(false);
 let csrf=$state('');
 /* eslint-disable @typescript-eslint/no-explicit-any */
 async function request(path:string,method:string='GET',values?:unknown,extra:Record<string,string>={}):Promise<{status:number;data:any}>{
  const response=await fetch(path,{method,headers:{'content-type':'application/json','x-forwarded-proto':'https',...(csrf?{'x-csrf-token':csrf}:{}),...extra},body:values===undefined?undefined:JSON.stringify(values)});
  let data;try{data=await response.json();}catch{data={};}
  if(data&&data.csrfToken)csrf=data.csrfToken;
  return {status:response.status,data};
 }
 async function signIn(){
  busy=true;error='';
  try{
   const result=await request('/api/webmail/login','POST',{address,password});
   if(result.status===200){address=result.data.address;signedIn=true;await loadFolders();await loadMessages();}
   else error=result.data.message||'Sign in failed.';
  }catch(problem){error=(problem as Error).message;}
  finally{password='';busy=false;}
 }
 async function signOut(){
  await request('/api/webmail/logout','POST',{});
  signedIn=false;messages=[];folders=[];open=null;compose=null;
 }
 async function loadFolders(){
  try{const result=await request('/api/webmail/folders');folders=result.data.folders||[];}catch(problem){error=(problem as Error).message;}
 }
 async function loadMessages(){
  try{
   const result=await request('/api/webmail/messages?folder='+encodeURIComponent(folder)+(query?'&query='+encodeURIComponent(query):''));
   messages=result.data.messages||[];
  }catch(problem){error=(problem as Error).message;}
 }
 async function read(message:Message){
  error='';
  try{
   const result=await request('/api/webmail/message?folder='+encodeURIComponent(message.folder)+'&file='+encodeURIComponent(message.file));
   open={headers:result.data.headers,text:result.data.text,attachments:result.data.attachments||[]};
   compose=null;
  }catch(problem){error=(problem as Error).message;}
 }
 async function saveDraft(){
  if(!compose)return;
  try{await request('/api/webmail/draft','POST',compose);notice='Draft saved to the Drafts folder on the server.';await loadMessages();}catch(problem){error=(problem as Error).message;}
 }
 async function send(){
  if(!compose)return;
  busy=true;error='';notice='';
  try{
   const result=await request('/api/webmail/send','POST',compose);
   if(result.status===200){notice='Message sent.';compose=null;folder='Sent';await loadMessages();}
   else error=result.data.message||'The server refused the message.';
  }catch(problem){error=(problem as Error).message;}
  finally{busy=false;}
 }
 function startReply(){
  if(!open)return;
  compose={to:open.headers.from||'',subject:'Re: '+(open.headers.subject||''),text:'\n\n> '+(open.text||'').slice(0,500).split('\n').join('\n> '),replyTo:open.headers.messageId};
  open=null;
 }
 onMount(async()=>{
  try{
   const probe=await request('/api/webmail/folders');
   if(probe.status===200){signedIn=true;address=probe.data.address||'';folders=probe.data.folders||[];}
  }catch{}
 });
</script>

<section class="panel" id="live-webmail">
 <div class="settings-section">
  <div class="section-heading"><div><h2>Webmail</h2><p class="settings-supporting-copy">Mailbox access is scoped to one mailbox — this session can read its folders, send through the authenticated submission relay and keep drafts on the server. Nothing here grants dashboard-owner rights.</p></div></div>
  {#if error}<p class="field-error" role="alert">{error}</p>{/if}
  {#if notice}<div class="info-strip neutral" role="status">{notice}</div>{/if}
  {#if !signedIn}
   <p>
    <input bind:value={address} placeholder="anna@example-ltd.net" aria-label="Mailbox address">
    <input type="password" bind:value={password} placeholder="mailbox password" aria-label="Mailbox password">
    <button class="button primary" disabled={busy||!address||!password} onclick={signIn}>Sign in</button>
   </p>
  {:else}
   <p><strong>{address}</strong> <button class="button small" onclick={signOut}>Sign out</button></p>
   <p role="tablist" aria-label="Folders">
    {#each folders as name}
     <button class="button small" role="tab" aria-selected={name===folder} onclick={()=>{folder=name;open=null;loadMessages();}}>{name}</button>
    {/each}
   </p>
   <p>
    <input bind:value={query} placeholder="search subject, sender, body" aria-label="Search">
    <button class="button small" onclick={()=>loadMessages()}>Search</button>
    <button class="button small" onclick={()=>{query='';loadMessages();}}>Clear</button>
    <button class="button small" onclick={()=>{compose={to:'',subject:'',text:''};open=null;}}>Compose</button>
   </p>
   {#if messages.length===0}<p class="mini-note">No messages in this folder.</p>
   {:else}
    <div class="review-box">
     {#each messages as message}
      <p><button class="button small" onclick={()=>read(message)}>{message.seen?'':'●'} {message.subject||'(no subject)'}</button> <span class="mini-note">{message.from} · {message.date}</span></p>
     {/each}
    </div>
   {/if}
   {#if open}
    <div class="review-box">
     <p><strong>{open.headers.subject}</strong></p>
     <p class="mini-note">From {open.headers.from} · To {open.headers.to} · {open.headers.date}</p>
     <p class="mono" style="white-space:pre-wrap">{open.text}</p>
     {#each open.attachments as attachment}
      <p><a class="mini-note" download={attachment.name} href={'data:'+attachment.contentType+';base64,'+attachment.content}>📎 {attachment.name}</a></p>
     {/each}
     <p><button class="button small" onclick={startReply}>Reply</button></p>
    </div>
   {/if}
   {#if compose}
    <div class="review-box">
     <p><input bind:value={compose.to} placeholder="to" aria-label="To"></p>
     <p><input bind:value={compose.subject} placeholder="subject" aria-label="Subject"></p>
     <p><textarea bind:value={compose.text} rows="8" aria-label="Message text" class="mono" style="width:100%"></textarea></p>
     <p><button class="button primary" disabled={busy} onclick={send}>Send</button> <button class="button small" disabled={busy} onclick={saveDraft}>Save draft</button></p>
    </div>
   {/if}
  {/if}
 </div>
</section>
