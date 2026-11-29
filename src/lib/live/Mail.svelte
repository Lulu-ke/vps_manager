<script lang="ts">
 import {onMount} from 'svelte';
 import {api,serverSession} from './client';
 interface MailDomain{id:number;domain:string;dkimSelector:string|null;dkimRecord:string|null;createdAt:number}
 interface Mailbox{id:number;domainId:number;local:string;domain:string;quotaMb:number;createdAt:number}
 interface Forwarder{id:number;domainId:number;source:string;destination:string;domain:string}
 interface Record{type:string;host:string;value:string;note:string}
 let domains=$state<MailDomain[]>([]),mailboxes=$state<Mailbox[]>([]),forwarders=$state<Forwarder[]>([]),dns=$state<{domainId:number;records:Record[]}[]>([]),queue=$state<string[]>([]);
 let domain=$state(''),mxReviewed=$state(false),localName=$state(''),quotaMb=$state(256),mailboxPassword=$state('');
 let fwDomain=$state(0),fwSource=$state(''),fwDestination=$state('');
 let error=$state(''),notice=$state(''),busy=$state(false);
 let arBox=$state<Mailbox|null>(null),arEnabled=$state(false),arSubject=$state('Out of office'),arMessage=$state(''),arBusy=$state(false);
 const visible=$derived($serverSession?.authenticated===true&&$serverSession?.ready===true);
 async function load(){
  try{
   const list=await api<{domains:MailDomain[];mailboxes:Mailbox[];forwarders:Forwarder[];queue:string[];dns:{domainId:number;records:Record[]}}>('/api/mail');
   domains=list.domains;mailboxes=list.mailboxes;forwarders=list.forwarders;dns=list.dns as unknown as {domainId:number;records:Record[]}[];queue=list.queue;error='';
  }catch(problem){error=(problem as Error).message;}
 }
 async function openAutorespond(box:Mailbox){
  arBox=box;arBusy=true;error='';
  try{
   const state=await api<{enabled:boolean;message:string}>('/api/mail/mailboxes/'+box.id+'/autorespond');
   arEnabled=state.enabled;arMessage=state.message||'';arSubject='Out of office';
  }catch(problem){error=(problem as Error).message;}
  finally{arBusy=false;}
 }
 async function saveAutorespond(){
  if(!arBox)return;arBusy=true;error='';
  try{
   await api('/api/mail/mailboxes/'+arBox.id+'/autorespond','POST',{enable:arEnabled,subject:arSubject,message:arMessage});
   notice=arEnabled?`Autoresponder saved for ${arBox.local}@${arBox.domain}.`:'Autoresponder disabled.';
   arBox=null;
  }catch(problem){error=(problem as Error).message;}
  finally{arBusy=false;}
 }
 async function enableDomain(){
  busy=true;error='';notice='';
  try{
   const created=await api<{records:Record[]}>('/api/mail/domains','POST',{domain,mxReviewed,dkimSelector:'pside'});
   notice=`Mail enabled for ${domain}. DKIM key generated. Publish the DNS records below — they are the provider's job, not ours.`;
   domain='';mxReviewed=false;await load();
  }catch(problem){error=(problem as Error).message;}
  finally{busy=false;}
 }
 async function addMailbox(domainId:number,domainName:string){
  busy=true;error='';
  try{
   const created=await api<{address:string}>(`/api/mail/domains/${domainId}/mailboxes`,'POST',{local:localName,quotaMB:quotaMb,password:mailboxPassword});
   notice=`${created.address} is live on the server. The password is stored encrypted — share it with the user now; it can be reset any time.`;
   localName='';mailboxPassword='';await load();
  }catch(problem){error=(problem as Error).message;}
  finally{busy=false;}
 }
 async function addForwarder(){
  busy=true;error='';
  try{
   await api('/api/mail/forwarders','POST',{domainId:fwDomain,source:fwSource,destination:fwDestination});
   fwSource='';fwDestination='';await load();
  }catch(problem){error=(problem as Error).message;}
  finally{busy=false;}
 }
 async function drop(kind:string,item:{id:number},name:string){
  if(!window.confirm(`Remove ${name} from the mail server?`))return;
  try{await api(`/api/mail/${kind}/${item.id}`,'DELETE');await load();}catch(problem){error=(problem as Error).message;}
 }
 onMount(async()=>{if(visible)await load();});
</script>

{#if visible}
<section class="panel" id="live-mail">
 <div class="settings-section">
  <div class="section-heading"><div><h2>Mail for your domains</h2><p class="settings-supporting-copy">Self-hosted mail is optional and demand real DNS at your provider. This dashboard never edits your DNS: the records below are instructions, and enabling mail for a domain requires you to confirm you reviewed the existing MX records first.</p></div></div>
  {#if error}<p class="field-error" role="alert">{error}</p>{/if}
  {#if arBox}
   <div class="review-box">
    <p><strong>Autoresponder for {arBox.local}@{arBox.domain}</strong></p>
    <p><label><input type="checkbox" bind:checked={arEnabled}> Enabled — reply once per sender every day while active</label></p>
    {#if arEnabled}
    <p><input bind:value={arSubject} placeholder="Subject, e.g. Out of office" aria-label="Autoresponder subject"></p>
    <p><textarea bind:value={arMessage} rows="4" placeholder="Message sent to anyone who emails this mailbox" aria-label="Autoresponder message"></textarea></p>
    {/if}
    <p><button class="button primary" disabled={arBusy} onclick={saveAutorespond}>{arBusy?'Saving…':'Save autoresponder'}</button> <button class="button small" onclick={()=>arBox=null}>Cancel</button></p>
   </div>
   {/if}
   {#if notice}<div class="info-strip neutral" role="status">{notice}</div>{/if}
  <p>
   <input bind:value={domain} placeholder="example-ltd.net" aria-label="Mail domain">
   <label class="mini-note"><input type="checkbox" bind:value={mxReviewed}> I reviewed the existing MX records with my DNS provider</label>
   <button class="button primary" disabled={busy||!domain||!mxReviewed} onclick={enableDomain}>Enable mail</button>
  </p>
  {#if domains.length===0}<p class="mini-note">No mail domains yet.</p>
  {:else}
   <div class="review-box">
    {#each domains as item}
     <p><strong>{item.domain}</strong> <span class="mini-note">DKIM selector {item.dkimSelector}</span> <button class="button small" onclick={()=>drop('domains',item,item.domain)}>Disable mail</button></p>
    {/each}
   </div>
  {/if}
  {#if dns.length}
   <div class="review-box">
    <p><strong>DNS records to publish at your provider</strong></p>
    {#each dns as section}
     {#each section.records as record}
      <p><code>{record.type}</code> <code>{record.host}</code> → <code class="mono">{record.value.slice(0,120)}{record.value.length>120?'…':''}</code> <span class="mini-note">{record.note}</span></p>
     {/each}
    {/each}
    <p class="mini-note">Deliverability also depends on things you control elsewhere: the VPS provider's outgoing SMTP policy (many block port 25 until you request it), PTR/rDNS for this IP, and the reputation of your domain. DNS checks alone do not guarantee inbox placement.</p>
   </div>
  {/if}
  {#if domains.length}
   <p><strong class="mini-note">Mailboxes</strong></p>
   <div class="review-box">
    {#each mailboxes as box}
     <p><strong>{box.local}@{box.domain}</strong> <span class="mini-note">quota {box.quotaMb} MB · {new Date(box.createdAt).toLocaleString()}</span> <button class="button small" onclick={()=>openAutorespond(box)}>Autoresponder</button> <button class="button small" onclick={()=>drop('mailboxes',box,box.local+'@'+box.domain)}>Delete</button></p>
    {/each}
   </div>
   <p>
    <input bind:value={localName} placeholder="mailbox name" aria-label="Mailbox name">
    <input bind:value={mailboxPassword} placeholder="initial password (10+ chars)" aria-label="Mailbox password">
    <input type="number" min="32" max="10240" bind:value={quotaMb} aria-label="Quota MB">
    <button class="button small" disabled={busy||!localName||!mailboxPassword||!domains.length} onclick={()=>addMailbox(domains[0].id,domains[0].domain)}>Create mailbox</button>
   </p>
   <p><strong class="mini-note">Forwarders</strong></p>
   <div class="review-box">
    {#each forwarders as forwarder}
     <p><code>{forwarder.source}@{forwarder.domain}</code> → <code>{forwarder.destination}</code> <button class="button small" onclick={()=>drop('forwarders',forwarder,forwarder.source+'@'+forwarder.domain)}>Remove</button></p>
    {/each}
    {#if forwarders.length===0}<p class="mini-note">No forwarders yet.</p>{/if}
   </div>
   <p>
    <select bind:value={fwDomain} aria-label="Forwarder domain">{#each domains as item}<option value={item.id}>{item.domain}</option>{/each}</select>
    <input bind:value={fwSource} placeholder="source name" aria-label="Forwarder source">
    <input bind:value={fwDestination} placeholder="full destination address" aria-label="Forwarder destination">
    <button class="button small" disabled={busy||!fwSource||!fwDestination||!fwDomain} onclick={addForwarder}>Add forwarder</button>
   </p>
  {/if}
  {#if queue.length}
   <div class="review-box">
    <p><strong>Mail queue (deferred)</strong></p>
    {#each queue as entry}<p><code class="mini-note">{entry}</code></p>{/each}
   </div>
  {/if}
 </div>
</section>
{/if}
