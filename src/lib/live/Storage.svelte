<script lang="ts">
 import {onMount} from 'svelte';
 import {api,serverSession} from './client';
 interface Object{path:string;name:string;dir:boolean;size:number;modified:number}
 interface Stored{id:number;path:string;name:string;size:number;scope:string;contentType:string;createdAt:number;expiresAt:number|null}
 let objects=$state<Stored[]>([]),usage=$state(0),quota=$state(0);
 let name=$state(''),fileData=$state<File|null>(null),error=$state(''),notice=$state(''),busy=$state(false);
 let revealed=$state<{name:string;url:string}|null>(null),expiry=$state(3600);
 const visible=$derived($serverSession?.authenticated===true&&$serverSession?.ready===true);
 const usagePct=$derived(quota>0?Math.min(100,Math.round(usage/quota*100)):0);
 async function load(){
  try{
   const list=await api<{objects:Stored[];usage:number;quota:number}>('/api/storage');
   objects=list.objects;usage=list.usage;quota=list.quota;error='';
  }catch(problem){error=(problem as Error).message;}
 }
 async function upload(){
  if(!fileData)return;
  busy=true;error='';notice='';
  try{
   const buffer=await fileData.arrayBuffer();
   const created=await api<{id:number}>('/api/storage','POST',{name:fileData.name,contentB64:bufferToBase64(buffer),contentType:fileData.type||'application/octet-stream'});
   notice=`${fileData.name} stored on the server.`;
   fileData=null;name='';await load();
  }catch(problem){error=(problem as Error).message;}
  finally{busy=false;}
 }
 function bufferToBase64(buffer:ArrayBuffer){
  const bytes=new Uint8Array(buffer);let binary='';
  for(let index=0;index<bytes.length;index+=0x8000)binary+=String.fromCharCode(...bytes.subarray(index,index+0x8000));
  return btoa(binary);
 }
 function formatSize(size:number){return size>1048576?(size/1048576).toFixed(1)+' MB':size>1024?(size/1024).toFixed(1)+' KB':size+' B';}
 async function makeLink(object:Stored){
  error='';
  try{
   const link=await api<{token:string;url:string}>(`/api/storage/${object.id}/links`,'POST',{scope:'read',expiresIn:expiry*1000});
   revealed={name:object.name,url:link.url};
  }catch(problem){error=(problem as Error).message;}
 }
 async function drop(object:Stored){
  if(!window.confirm(`Delete ${object.name} from server storage? Links stop working too.`))return;
  try{await api('/api/storage/'+object.id,'DELETE');await load();}catch(problem){error=(problem as Error).message;}
 }
 onMount(async()=>{if(visible)await load();});
</script>

{#if visible}
<section class="panel" id="live-storage">
 <div class="settings-section">
  <div class="section-heading"><div><h2>Protected storage</h2><p class="settings-supporting-copy">Private documents live in isolated server storage, separate from application files and platform state. Links are scoped, expiring and revocable; the raw token is shown once and only its digest is kept.</p></div></div>
  <p class="mini-note">{formatSize(usage)} of {formatSize(quota)} used ({usagePct}%)</p>
  {#if error}<p class="field-error" role="alert">{error}</p>{/if}
  {#if notice}<div class="info-strip neutral" role="status">{notice}</div>{/if}
  <p>
   <label class="mini-note" for="storage-file">Upload a file (up to 64 MB)</label>
   <input id="storage-file" type="file" onchange={(event)=>{const files=event.currentTarget.files;fileData=files&&files[0]||null;}}>
   <button class="button primary" disabled={busy||!fileData} onclick={upload}>Upload to server</button>
  </p>
  {#if objects.length===0}<p class="mini-note">Nothing stored yet.</p>
  {:else}
   <div class="review-box">
    {#each objects as object}
     <p><strong>{object.name}</strong> <span class="mini-note">{formatSize(object.size)} · {new Date(object.createdAt).toLocaleString()}</span> <button class="button small" onclick={()=>makeLink(object)}>Create expiring link</button> <button class="button small" onclick={()=>drop(object)}>Delete</button></p>
    {/each}
   </div>
  {/if}
  {#if revealed}
   <div class="review-box">
    <p><strong>Link for {revealed.name}</strong> (expires in {expiry>=3600?(expiry/3600)+' h':(expiry/60)+' min'})</p>
    <p><code>{revealed.url}</code></p>
    <p class="mini-note">Copy it now — the token is stored only as a digest and cannot be shown again. Revoke it any time from the list of links on request.</p>
   </div>
  {/if}
  <p>
   <label class="mini-note" for="storage-expiry">Link expiry</label>
   <select id="storage-expiry" bind:value={expiry}><option value={3600}>1 hour</option><option value={86400}>1 day</option><option value={604800}>7 days</option></select>
  </p>
 </div>
</section>
{/if}
