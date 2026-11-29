<script lang="ts">
 import {onMount} from 'svelte';
 import {api,serverSession} from './client';
 interface Application{slug:string;kind:string;status:string;port:number}
 interface Domain{id:number;slug:string;hostname:string;kind:string;https:string;destination:string}
 interface DnsRecord{id:number;name:string;type:string;value:string;ttl:number;priority:number|null}
 interface DnsZone{id:number;zone:string;recordCount:number;records?:DnsRecord[]}
 let dnsZones=$state<DnsZone[]|null>(null),zoneBusy=$state(false),zoneError=$state(''),newZone=$state(''),openZone=$state<number|null>(null),rName=$state(''),rType=$state('A'),rValue=$state(''),rTtl=$state(3600),rPriority=$state(10),nameserverIp=$state('');
 let domains=$state<Domain[]>([]),apps=$state<Application[]>([]),slug=$state(''),hostname=$state(''),redirect=$state(''),https=$state(false),staging=$state(false),error=$state(''),notice=$state(''),busy=$state(false);
 const visible=$derived($serverSession?.authenticated===true&&$serverSession?.ready===true);
 async function load(){
  try{
   const [domainList,applicationList]=await Promise.all([api<{domains:Domain[]}>('/api/domains'),api<{applications:Application[]}>('/api/applications')]);
   domains=domainList.domains;apps=applicationList.applications;
   if(!slug&&apps.length>0)slug=apps[0].slug;
   error='';
  }catch(problem){error=(problem as Error).message;}
 }
 async function loadDns(){
  try{const result=await api<{zones:DnsZone[];serverIP:string}>('/api/dns');dnsZones=result.zones;nameserverIp=result.serverIP;zoneError='';}
  catch(problem){zoneError=(problem as Error).message;}
 }
 async function createZone(){
  if(!newZone)return;zoneBusy=true;
  try{const created=await api<{zone:DnsZone}>('/api/dns/zones','POST',{zone:newZone});openZone=created.zone.id;newZone='';notice=`${created.zone.zone} is served by this server's nameservers. Point your registrar at ns1/ns2 (both ${nameserverIp}).`;await loadDns();}
  catch(problem){zoneError=(problem as Error).message;}
  finally{zoneBusy=false;}
 }
 async function deleteZone(zone:DnsZone){
  if(!window.confirm(`Stop managing DNS for ${zone.zone}? The zone file is removed from the nameserver.`))return;
  try{await api('/api/dns/zones/'+zone.id,'DELETE');if(openZone===zone.id)openZone=null;await loadDns();}catch(problem){zoneError=(problem as Error).message;}
 }
 async function openZoneRecords(zone:DnsZone){
  openZone=openZone===zone.id?null:zone.id;
  if(openZone!==null)await loadDns();
 }
 async function addRecord(zone:DnsZone){
  zoneBusy=true;
  try{await api(`/api/dns/zones/${zone.id}/records`,'POST',{name:rName,type:rType,value:rValue,ttl:Number(rTtl),priority:rType==='MX'||rType==='SRV'?Number(rPriority):undefined});rName='';rValue='';await loadDns();}
  catch(problem){zoneError=(problem as Error).message;}
  finally{zoneBusy=false;}
 }
 async function deleteRecord(zone:DnsZone,record:DnsRecord){
  try{await api('/api/dns/records/'+record.id,'DELETE');await loadDns();}catch(problem){zoneError=(problem as Error).message;}
 }
 async function connect(){
  busy=true;error='';notice='';
  try{
   const created=await api<{domain:Domain;result:{certificate:string}}>(`/api/applications/${encodeURIComponent(slug)}/domains`,'POST',{hostname,kind:redirect?'redirect':'app',destination:redirect,https,staging});
   notice=created.result.certificate==='none'
    ?`${hostname} now points at ${slug} over HTTP. Run HTTPS once DNS resolves.`
    :`${hostname} connected — certificate: ${created.result.certificate}.`;
   hostname='';redirect='';await load();
  }catch(problem){error=(problem as Error).message;}
  finally{busy=false;}
 }
 async function disconnect(domain:Domain){
  if(!window.confirm(`Stop serving ${domain.hostname}?`))return;
  try{await api(`/api/applications/${encodeURIComponent(domain.slug)}/domains/${domain.id}`,'DELETE');notice=`${domain.hostname} removed.`;await load();}catch(problem){error=(problem as Error).message;}
 }
 onMount(async()=>{
  if(!visible)return;
  await load();
  await loadDns();
 });
</script>

{#if visible}
<section class="panel" id="live-domains">
 <div class="settings-section">
  <div class="section-heading"><div><h2>Application domains</h2><p class="settings-supporting-copy">Point domains and subdomains at your applications. The dashboard's own hostname is reserved and never rewritten. HTTPS uses Let's Encrypt — start in staging while testing DNS, then issue for real.</p></div></div>
  {#if error}<p class="field-error" role="alert">{error}</p>{/if}
  {#if notice}<div class="info-strip neutral" role="status">{notice}</div>{/if}
  {#if domains.length===0}<p class="mini-note">No domains connected yet.</p>
  {:else}
   <div class="review-box">
    {#each domains as domain}
     <p><strong>{domain.hostname}</strong> → {domain.slug} <span class="mini-note">{domain.kind}{domain.https!=='none'?' · HTTPS '+domain.https:''}</span> <button class="button small" onclick={()=>disconnect(domain)}>Remove</button></p>
    {/each}
   </div>
  {/if}
  <p>
   <select bind:value={slug} aria-label="Application">{#each apps as app}<option value={app.slug}>{app.slug}</option>{/each}</select>
   <input bind:value={hostname} placeholder="app.example-ltd.net" aria-label="Hostname">
   <input bind:value={redirect} placeholder="redirect target (optional)" aria-label="Redirect target">
   <label class="mini-note"><input type="checkbox" bind:value={https}> request HTTPS</label>
   {#if https}<label class="mini-note"><input type="checkbox" bind:value={staging}> staging certificate</label>{/if}
   <button class="button primary" disabled={busy||!slug||!hostname} onclick={connect}>Connect domain</button>
  </p>
 </div>

 <div class="section-heading"><div><h2>Managed DNS — this server as your nameserver</h2><p class="settings-supporting-copy">Zones served by bind9 on this server. Point a domain's registrar at ns1/ns2 (both <code>{nameserverIp||'…'}</code>) and manage every record here; changes go live in seconds.</p></div></div>
  {#if zoneError}<p class="field-error" role="alert">{zoneError}</p>{/if}
  {#if dnsZones===null}<p class="mini-note">Loading DNS zones…</p>
  {:else if dnsZones.length===0}<p class="mini-note">No managed zones yet. Add one below to become the authoritative nameserver for it.</p>
  {:else}
   <div class="review-box">
    {#each dnsZones as zone}
     <p><strong>{zone.zone}</strong> <span class="mini-note">{zone.recordCount} records</span> <button class="button small" onclick={()=>openZoneRecords(zone)}>{openZone===zone.id?'Hide records':'Manage records'}</button> <button class="button small" onclick={()=>deleteZone(zone)}>Stop managing</button></p>
     {#if openZone===zone.id&&zone.records}
      <table class="review-box"><thead><tr><th>Name</th><th>Type</th><th>Value</th><th>TTL</th><th></th></tr></thead><tbody>
       {#each zone.records as record}<tr><td>{record.name||'@'}</td><td>{record.type}</td><td class="mono">{record.value}</td><td>{record.ttl}</td><td><button class="button small" onclick={()=>deleteRecord(zone,record)}>Remove</button></td></tr>{/each}
      </tbody></table>
      <p><input bind:value={rName} placeholder="name (empty = @)" aria-label="Record name" style="max-width:12rem"> <select bind:value={rType} aria-label="Record type">{#each ['A','AAAA','CNAME','MX','TXT','NS','CAA','SRV'] as t}<option value={t}>{t}</option>{/each}</select> <input bind:value={rValue} placeholder="value" aria-label="Record value" style="max-width:16rem"> <input type="number" bind:value={rTtl} min="60" max="86400" aria-label="TTL" style="max-width:7rem"> {#if rType==='MX'||rType==='SRV'}<input type="number" bind:value={rPriority} aria-label="Priority" style="max-width:6rem">{/if} <button class="button small primary" disabled={zoneBusy} onclick={()=>addRecord(zone)}>Add record</button></p>
     {/if}
    {/each}
   </div>
  {/if}
  <p><input bind:value={newZone} placeholder="example-ltd.net" aria-label="New zone" maxlength="253"> <button class="button primary" disabled={zoneBusy||!newZone} onclick={createZone}>Manage this zone</button></p>
</section>
{/if}
