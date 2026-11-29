<script lang="ts">
 import {onMount} from 'svelte';
 import {api,serverSession} from './client';
 import {readProjectZip} from '$lib/models/zip-project.js';
 interface Revision{revision:string;source:string;status:string}
 interface Build{job_id:string;state:string;error:string|null;revision:string}
 interface Application{slug:string;framework:string;kind:string;port:number;status:string;currentRevision:string|null;origin:string;revisions?:Revision[];builds?:Build[];envKeys?:string[];volumes?:{name:string;path:string}[]}
 let apps=$state<Application[]|null>(null),error=$state(''),notice=$state(''),busy=$state(false);
 interface CatalogEntry{id:string;name:string;description:string;framework:string;database:{engine:string}|null;healthPath:string;ramNote:string}
 let catalog=$state<CatalogEntry[]|null>(null),catalogBusy=$state('');
 let slug=$state(''),framework=$state('static'),startCmd=$state(''),envText=$state(''),picked=$state<{path:string;content:string}[]|null>(null),sourceLabel=$state(''),zipBusy=$state(false);
 let openSlug=$state(''),detail=$state<Application|null>(null),logText=$state(''),logJob=$state('');
 let envKey=$state(''),envValue=$state(''),volumeName=$state('');
 const visible=$derived($serverSession?.authenticated===true&&$serverSession?.ready===true);
 const FRAMEWORKS=['static','node','next','python'];
 async function load(){
  apps=await api<Application[]>('/api/applications');
  try{const list=await api<{catalog:CatalogEntry[]}>('/api/catalog');catalog=list.catalog;}catch{/* catalog stays hidden on older servers */}
 }
 async function deployCatalog(entry:CatalogEntry){
  const slug=(window.prompt(`Name for ${entry.name} (lowercase letters, numbers, dashes)`,entry.id)||'').trim();
  if(!slug)return;
  catalogBusy=entry.id;error='';notice='';
  try{
   const result=await api<{slug:string;revision:string;port:number;note:string}>('/api/catalog/deploy','POST',{id:entry.id,slug});
   notice=result.note+` It will get its own port (${result.port}); the build log appears on the application page in a moment.`;
   await load();
  }catch(problem){error=(problem as Error).message;}
  finally{catalogBusy='';}
 }
 function parseEnv(){const rows=[];for(const line of envText.split('\n')){const trimmed=line.trim();if(!trimmed)continue;const at=trimmed.indexOf('=');if(at<1||!trimmed.slice(0,at).match(/^[A-Za-z_][A-Za-z0-9_]*$/))throw new Error('Environment lines must look like KEY=value.');rows.push({key:trimmed.slice(0,at),value:trimmed.slice(at+1)});}return rows;}
 async function fromZip(file:File){
  zipBusy=true;error='';
  try{
   const archive=await readProjectZip(file);
   const encoded:{path:string;content:string}[]=[];
   for(const name of archive.files.slice(0,600)){
    const bytes=await archive.readFile(name);
    encoded.push({path:name,content:BufferToBase64(bytes)});
   }
   picked=encoded;sourceLabel=file.name+' ('+encoded.length+' files)';
  }catch(problem){error=(problem as Error).message;picked=null;sourceLabel='';}
  finally{zipBusy=false;}
 }
 function BufferToBase64(bytes:Uint8Array){let binary='';const chunk=0x8000;for(let offset=0;offset<bytes.length;offset+=chunk)binary+=String.fromCharCode(...bytes.subarray(offset,offset+chunk));return btoa(binary);}
 async function fromFolder(event:Event){
  const input=event.currentTarget as HTMLInputElement;
  const chosen=[...(input.files||[])].filter(file=>{const path=String((file as File & {webkitRelativePath?:string}).webkitRelativePath||file.name);return !path.split('/').some(part=>!part||part.startsWith('.'))&&!path.split('/').includes('node_modules')&&!path.split('/').includes('.git');});
  const encoded:{path:string;content:string}[]=[];let total=0;
  try{
   for(const file of chosen){
    total+=file.size;
    if(total>48*1024*1024)throw new Error('Sources exceed the 48 MB limit.');
    encoded.push({path:String((file as File & {webkitRelativePath?:string}).webkitRelativePath||file.name),content:BufferToBase64(new Uint8Array(await file.arrayBuffer()))});
   }
  }catch(problem){error=(problem as Error).message;return;}
  picked=encoded;sourceLabel=(encoded[0]?.path.split('/')[0]||'folder')+' ('+encoded.length+' files)';
 }
 async function deploy(event:SubmitEvent){
  event.preventDefault();
  if(busy||!picked)return;
  busy=true;error='';notice='';
  try{
   const envRows=parseEnv();
   const result=await api<{slug:string;origin:string;revision:string;jobId:string}>('/api/applications','POST',{slug:slug.trim(),framework,files:picked,startCmd:startCmd.trim()||undefined,env:envRows});
   notice=`Deploying ${result.slug} — revision ${result.revision} will be served at ${result.origin} when the build and health check pass.`;
   picked=null;sourceLabel='';slug='';envText='';startCmd='';
   await pollUntilSettled(result.slug);
  }catch(problem){error=(problem as Error).message;}
  finally{busy=false;}
 }
 async function pollUntilSettled(name:string){
  for(let attempt=0;attempt<200;attempt++){
   await new Promise(resolve=>setTimeout(resolve,1500));
   try{const current=await api<Application>('/api/applications/'+encodeURIComponent(name));if(current.status!=='building')break;}catch{break;}
  }
  await load();
 }
 async function lifecycle(name:string,action:string){
  busy=true;error='';notice='';
  try{
   const result=await api<{ok:boolean}>('/api/applications/'+encodeURIComponent(name)+'/lifecycle','POST',{action});
   notice=action==='delete'?`${name} was deleted from the server.`:`${name}: ${action} accepted.`;
   if(openSlug===name&&action==='delete'){openSlug='';detail=null;}
   await load();
   if(openSlug===name)await show(name);
  }catch(problem){error=(problem as Error).message;}
  finally{busy=false;}
 }
 async function show(name:string){
  openSlug=name;logText='';
  try{detail=await api<Application>('/api/applications/'+encodeURIComponent(name));}catch(problem){error=(problem as Error).message;}
 }
 async function saveEnv(){
  if(!detail||!envKey)return;
  try{
   await api('/api/applications/'+encodeURIComponent(detail.slug)+'/env','PUT',{key:envKey,value:envValue});
   envKey='';envValue='';notice=`Environment for ${detail.slug} updated; the application restarts to pick it up.`;
   await show(detail.slug);
  }catch(problem){error=(problem as Error).message;}
 }
 async function removeEnv(key:string){
  if(!detail)return;
  try{await api('/api/applications/'+encodeURIComponent(detail.slug)+'/env/'+encodeURIComponent(key),'DELETE');await show(detail.slug);}catch(problem){error=(problem as Error).message;}
 }
 async function addVolume(){
  if(!detail||!volumeName)return;
  try{await api('/api/applications/'+encodeURIComponent(detail.slug)+'/volumes','POST',{name:volumeName});volumeName='';notice='Volume created; it survives redeploys and restarts.';await show(detail.slug);}catch(problem){error=(problem as Error).message;}
 }
 async function rollback(revision:string){
  if(!detail)return;
  try{await api('/api/applications/'+encodeURIComponent(detail.slug)+'/rollback','POST',{revision});notice=`${detail.slug} rolled back to ${revision}.`;await show(detail.slug);await load();}catch(problem){error=(problem as Error).message;}
 }
 async function showLog(jobId:string){
  logJob=jobId;
  try{const result=await api<{log:string;truncated:boolean}>('/api/applications/'+encodeURIComponent(openSlug)+'/builds/'+encodeURIComponent(jobId)+'/log');logText=result.log;}catch(problem){logText='Could not read the log: '+(problem as Error).message;}
 }
 function pick(event:Event){const input=event.currentTarget as HTMLInputElement;const file=input.files?.[0];if(file)fromZip(file);}
 function pickFolder(event:Event){fromFolder(event);}
 onMount(()=>{if(visible)load().catch(problem=>error=(problem as Error).message);});
</script>

{#if visible}
<section class="panel" id="live-applications">
 <div class="settings-section">
  <div class="section-heading"><div><h2>Your applications</h2><p class="settings-supporting-copy">Each application runs on its own HTTPS origin on a dedicated port, isolated from this dashboard: uploaded code never runs in the control service and application origins cannot see your dashboard session.</p></div></div>
  {#if error}<p class="field-error" role="alert">{error}</p>{/if}
  {#if notice}<div class="info-strip neutral" role="status">{notice}</div>{/if}
  {#if apps===null}<p class="mini-note">Loading applications…</p>
  {:else if apps.length===0}<p class="mini-note">No applications yet. Deploy your first one below.</p>
  {:else}
   {#each apps as app}
    <div class="review-box">
     <p><strong>{app.slug}</strong> · {app.framework} · {app.status} · <a href={app.origin} target="_blank" rel="noopener noreferrer">{app.origin}</a> · release <code>{app.currentRevision||'-'}</code> <button class="button small" onclick={()=>openSlug===app.slug?(openSlug='',detail=null):show(app.slug)}>{openSlug===app.slug?'Hide':'Manage'}</button></p>
     {#if openSlug===app.slug&&detail}
      <p class="mini-note">Releases: {#each detail.revisions||[] as revision}<code>{revision.revision}</code> ({revision.status}){#if revision.status==='live'&&detail.currentRevision!==revision.revision} <button class="button small" onclick={()=>rollback(revision.revision)}>Roll back here</button>{/if} {/each}</p>
      <p class="mini-note">Environment keys: {#each detail.envKeys||[] as key}<code>{key}</code> <button class="button small" onclick={()=>removeEnv(key)}>Remove</button> {/each}{#if (detail.envKeys||[]).length===0}none{/if}</p>
      <div class="field"><label for="env-key-{app.slug}">Add or update an environment variable</label><input id="env-key-{app.slug}" bind:value={envKey} placeholder="KEY"><input bind:value={envValue} placeholder="value"><button class="button small" onclick={saveEnv}>Save and restart</button></div>
      <p class="mini-note">Volumes: {#each detail.volumes||[] as volume}<code>{volume.path}</code> {/each}{#if (detail.volumes||[]).length===0}none{/if} <input bind:value={volumeName} placeholder="volume-name"><button class="button small" onclick={addVolume}>Add volume</button></p>
      <p>
       {#if detail.kind==='process'}<button class="button small" disabled={busy} onclick={()=>lifecycle(app.slug,'restart')}>Restart</button><button class="button small" disabled={busy} onclick={()=>lifecycle(app.slug,'stop')}>Stop</button><button class="button small" disabled={busy} onclick={()=>lifecycle(app.slug,'start')}>Start</button>{/if}
       <button class="button small" disabled={busy} onclick={()=>{if(window.confirm('Delete '+app.slug+' and all of its releases from the server?'))lifecycle(app.slug,'delete');}}>Delete</button>
       <label class="button small" for="redeploy-{app.slug}">Redeploy source<input id="redeploy-{app.slug}" type="file" multiple webkitdirectory style="display:none" onchange={pickFolder}></label>
      </p>
      <p class="mini-note">Builds: {#each detail.builds||[] as build}<button class="button small" onclick={()=>showLog(build.job_id)}>{build.revision} {build.state}</button> {/each}</p>
      {#if logText}<pre class="review-box mono">{logText}</pre>{/if}
     {/if}
    </div>
   {/each}
  {/if}
  {#if catalog&&catalog.length}
  <div class="section-heading"><div><h2>One-click catalog</h2><p class="settings-supporting-copy">Prepared apps that deploy through the same pipeline — databases are provisioned automatically, RAM footprint documented per app.</p></div></div>
   <div class="review-box">
    {#each catalog as entry}
     <p><strong>{entry.name}</strong> <span class="mini-note">{entry.framework}{entry.database?' · provisions '+entry.database.engine:''} · {entry.ramNote}</span></p>
     <p class="mini-note">{entry.description}</p>
     <p><button class="button small primary" disabled={catalogBusy!==''} onclick={()=>deployCatalog(entry)}>{catalogBusy===entry.id?'Deploying…':'Deploy '+entry.name}</button></p>
    {/each}
   </div>
  {/if}
  <form id="live-app-deploy" onsubmit={deploy}>
   <div class="field"><label for="app-slug">Application name</label><input id="app-slug" name="slug" bind:value={slug} maxlength="32" placeholder="my-site" required></div>
   <div class="field"><label for="app-framework">Framework</label><select id="app-framework" name="framework" bind:value={framework}>{#each FRAMEWORKS as option}<option value={option}>{option}</option>{/each}</select></div>
   <div class="field"><label for="app-zip">ZIP archive (up to 20 MB)</label><input id="app-zip" type="file" accept=".zip" onchange={pick} disabled={zipBusy}></div>
   <div class="field"><label for="app-folder">…or a project folder</label><input id="app-folder" type="file" multiple webkitdirectory onchange={pickFolder}></div>
   {#if picked}<p class="mini-note" role="status">{sourceLabel} ready to deploy.</p>{/if}
   <div class="field"><label for="app-start">Custom start command (optional)</label><input id="app-start" name="startCmd" bind:value={startCmd} placeholder="npm start"></div>
   <div class="field"><label for="app-env">Environment variables (KEY=value per line; stored encrypted)</label><textarea id="app-env" name="env" bind:value={envText} rows="3" placeholder="DATABASE_URL=postgres://…"></textarea></div>
   <button class="button primary" type="submit" disabled={busy||!picked}>{busy?'Deploying…':'Deploy application →'}</button>
  </form>
 </div>
</section>
{/if}
