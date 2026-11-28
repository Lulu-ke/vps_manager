<script lang="ts">
 import {onMount} from 'svelte';
 import {api,serverSession} from './client';
 interface Application{slug:string;kind:string;status:string;port:number}
 interface Domain{id:number;slug:string;hostname:string;kind:string;https:string;destination:string}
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
</section>
{/if}
