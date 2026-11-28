<script lang="ts">
 import {onMount} from 'svelte';
 import {api,serverSession} from './client';
 interface DeploymentRelease{id:string;files:number;bytes:number;active:boolean}
 interface Deployment{slug:string;url:string;current:string|null;releaseCount:number;deployedBytes?:number;releases:DeploymentRelease[]}
 let deployments=$state<Deployment[]|null>(null),error=$state(''),notice=$state(''),busy=$state(false);
 let slug=$state(''),picked=$state<{path:string;content:string}[]|null>(null),pickedBytes=$state(0),pickedName=$state('');
 const visible=$derived($serverSession?.authenticated===true&&$serverSession?.ready===true);
 async function load(){deployments=await api<Deployment[]>('/api/deployments');}
 function toBase64(file:File){return new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]||'');reader.onerror=()=>reject(new Error('Could not read '+file.name));reader.readAsDataURL(file);});}
 async function pick(event:Event){
  const input=event.currentTarget as HTMLInputElement;notice='';error='';
  const chosen=[...(input.files||[])].filter(file=>{const path=String((file as File & {webkitRelativePath?:string}).webkitRelativePath||file.name);return !path.split('/').some(part=>!part||part.startsWith('.'));});
  if(!chosen.length){picked=null;pickedBytes=0;pickedName='';input.value='';return;}
  let total=0;const encoded:{path:string;content:string}[]=[];
  try{
   for(const file of chosen){
    total+=file.size;
    if(total>8*1024*1024)throw new Error('The bundle is larger than the 8 MB limit.');
    encoded.push({path:String((file as File & {webkitRelativePath?:string}).webkitRelativePath||file.name),content:await toBase64(file)});
   }
  }catch(problem){error=(problem as Error).message;picked=null;pickedBytes=0;pickedName='';input.value='';return;}
  picked=encoded;pickedBytes=total;pickedName=encoded[0].path.split('/')[0];
 }
 async function deploy(event:SubmitEvent){
  event.preventDefault();
  if(busy||!picked)return;
  busy=true;error='';notice='';
  try{
   const result=await api<{slug:string;release:string;url:string;files:number}>('/api/deployments','POST',{slug:slug.trim(),files:picked});
   notice=`Deployed ${result.files} file(s) as release ${result.release}. Your application is served at ${result.url}`;
   picked=null;pickedBytes=0;pickedName='';slug='';
   await load();
  }catch(problem){error=(problem as Error).message;}
  finally{busy=false;}
 }
 onMount(()=>{if(visible)load().catch(problem=>error=(problem as Error).message);});
</script>

{#if visible}
<section class="panel" id="live-deployments">
 <div class="settings-section">
  <div class="section-heading"><div><h2>Server deployments</h2><p class="settings-supporting-copy">Static bundles installed on your VPS and served by nginx under /apps/. Releases are kept as history; the newest one is live.</p></div></div>
  {#if error}<p class="field-error" role="alert">{error}</p>{/if}
  {#if notice}<div class="info-strip neutral" role="status">{notice}</div>{/if}
  {#if deployments===null}<p class="mini-note">Loading deployments…</p>
  {:else if deployments.length===0}<p class="mini-note">No applications deployed yet. Pick a folder with an index.html and deploy it below.</p>
  {:else}<div class="review-box">{#each deployments as item}<p><strong>{item.slug}</strong> · {item.releaseCount} release{item.releaseCount===1?'':'s'} · current <code>{item.current||'-'}</code> · <a href={item.url} target="_blank" rel="noopener noreferrer">open {item.url}</a></p>{/each}</div>{/if}
  <form id="live-deploy-form" onsubmit={deploy}>
   <div class="field"><label for="live-deploy-name">Application name</label><input id="live-deploy-name" name="slug" bind:value={slug} maxlength="50" placeholder="portfolio-site" required></div>
   <div class="field"><label for="live-deploy-files">Bundle folder or files (includes index.html)</label><input id="live-deploy-files" type="file" multiple webkitdirectory onchange={pick}></div>
   {#if picked}<p class="mini-note" role="status">{pickedName}: {picked.length} file(s), {Math.ceil(pickedBytes/1024)} KB ready to deploy.</p>{/if}
   <button class="button primary" type="submit" disabled={busy||!picked}>{busy?'Deploying…':'Deploy to server →'}</button>
  </form>
 </div>
</section>
{/if}
