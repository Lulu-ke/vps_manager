<script lang="ts">
 import {onMount} from 'svelte';
 import {api} from './client';

 interface ProviderState{enabled:boolean;model:string;baseUrl:string;hasKey:boolean;keyHint:string|null}
 interface CatalogEntry{id:string;label:string;apiStyle:string;baseUrl:string;models:string[];keyPattern:string}
 interface AiState{providers:Record<string,ProviderState>;active:string|null;catalog:CatalogEntry[]}

 let hub=$state<AiState|null>(null);
 let drafts=$state<Record<string,{enabled:boolean;model:string;apiKey:string;baseUrl:string}>>({});
 let testResults=$state<Record<string,{ok:boolean;latencyMs?:number;sample?:string;error?:string}>>({});
 let error=$state(''),notice=$state(''),busy=$state(false),testing=$state('');

 const providerList=$derived(hub?hub.catalog.map(entry=>({entry,slot:drafts[entry.id],saved:hub!.providers[entry.id]})):[]);

 onMount(()=>{load();});

 async function load(){
  error='';
  try{
   const value=await api<AiState>('/api/settings/ai');
   hub=value;
   const next:Record<string,{enabled:boolean;model:string;apiKey:string;baseUrl:string}>={};
   for(const entry of value.catalog){
    const saved=value.providers[entry.id]||{enabled:false,model:'',baseUrl:'',hasKey:false,keyHint:null};
    next[entry.id]={enabled:saved.enabled,model:saved.model||entry.baseUrl&&entry.models[0]||'',apiKey:'',baseUrl:saved.baseUrl||entry.baseUrl};
   }
   drafts=next;
  }catch(problem){error=(problem as Error).message;}
 }

 async function save(entryId:string){
  busy=true;error='';notice='';
  try{
   const slot=drafts[entryId];
   const payload:{enabled:boolean;model:string;apiKey?:string;baseUrl?:string}={enabled:slot.enabled,model:slot.model.trim()};
   if(slot.apiKey.trim())payload.apiKey=slot.apiKey.trim();
   if(entryId==='custom'||drafts[entryId].baseUrl!==(hub?.catalog.find(item=>item.id===entryId)?.baseUrl||''))payload.baseUrl=slot.baseUrl.trim();
   const result=await api<AiState>('/api/settings/ai','POST',{providers:{[entryId]:payload},active:hub?.active||null});
   hub=result;
   drafts[entryId]={...drafts[entryId],apiKey:''};
   notice='Saved '+label(entryId)+'.';
  }catch(problem){error=(problem as Error).message;}
  finally{busy=false;}
 }

 async function test(entryId:string){
  testing=entryId;error='';
  try{const result=await api<{ok:boolean;latencyMs?:number;sample?:string;error?:string}>('/api/settings/ai/test','POST',{provider:entryId});testResults={...testResults,[entryId]:result};}
  catch(problem){testResults={...testResults,[entryId]:{ok:false,error:(problem as Error).message}};}
  finally{testing='';}
 }

 async function activate(entryId:string){
  busy=true;error='';notice='';
  try{hub=await api<AiState>('/api/settings/ai','POST',{active:entryId,providers:{}});notice=label(entryId)+' is now the active model for the assistant.';}
  catch(problem){error=(problem as Error).message;}
  finally{busy=false;}
 }

 function label(id:string){return hub?.catalog.find(entry=>entry.id===id)?.label||id;}

 function canActivate(id:string){
  const saved=hub?.providers[id];
  return !!saved&&saved.enabled&&saved.hasKey;
 }
</script>

<section class="panel"><div class="settings-section"><div class="section-heading"><div><h2>AI models</h2><p class="settings-supporting-copy">Bring your own key. Add one or more providers, then choose which one powers the assistant. Keys are stored on this server only and are never shown again — only their last four characters. Requests go straight from this server to the provider.</p></div></div>
{#if error}<p class="field-error" role="alert">{error}</p>{/if}
{#if notice}<p class="mini-note" role="status">{notice}</p>{/if}
{#if hub}
 {#each providerList as {entry,slot,saved} (entry.id)}
  <form class="ai-provider-card" onsubmit={(event)=>{event.preventDefault();save(entry.id);}}>
   <div class="ai-provider-head">
    <label><input type="checkbox" bind:checked={slot.enabled}> <strong>{entry.label}</strong></label>
    {#if canActivate(entry.id)}
     {#if hub?.active===entry.id}<span class="mini-note">Active</span>{:else}<button class="button" type="button" onclick={()=>activate(entry.id)} disabled={busy}>Make active</button>{/if}
    {/if}
   </div>
   {#if slot.enabled}
    <p class="ai-provider-row">
     <label>Model</label>
     {#if entry.models.length}<select bind:value={slot.model} aria-label={entry.label+' model'}>{#each entry.models as model}<option value={model}>{model}</option>{/each}{#if !entry.models.includes(slot.model)}<option value={slot.model}>{slot.model}</option>{/if}</select>
     {:else}<input bind:value={slot.model} placeholder="e.g. my-model" aria-label={entry.label+' model'}>{/if}
     <label>API key</label>
     <input bind:value={slot.apiKey} type="password" autocomplete="off" placeholder={saved?.hasKey?('Saved key ····'+(saved.keyHint||'')):entry.keyPattern||'API key'} aria-label={entry.label+' API key'}>
     {#if entry.id==='custom'}<label>Base URL</label><input bind:value={slot.baseUrl} placeholder="https://your-endpoint/v1" aria-label="Custom base URL">{/if}
    </p>
    <div class="ai-provider-actions">
     <button class="button primary" type="submit" disabled={busy}>Save</button>
     <button class="button" type="button" onclick={()=>test(entry.id)} disabled={busy||testing!==''||!saved?.hasKey}>{testing===entry.id?'Testing…':'Test connection'}</button>
     {#if testResults[entry.id]}
      {#if testResults[entry.id].ok}<span class="mini-note" role="status">OK · {testResults[entry.id].latencyMs} ms · “{testResults[entry.id].sample}”</span>
      {:else}<span class="field-error" role="alert">{testResults[entry.id].error}</span>{/if}
     {/if}
    </div>
   {:else}
    <p class="ai-provider-actions"><button class="button primary" type="submit" disabled={busy}>Save</button><span class="mini-note">Enable to add a key and models.</span></p>
   {/if}
  </form>
 {/each}
{:else}<p class="mini-note">Loading provider settings…</p>{/if}
</div></section>
