<script lang="ts">
 import {onMount} from 'svelte';
 import {api,serverSession} from './client';
 interface Job{id:number;name:string;appSlug:string|null;schedule:string;timezone:string;command:string;timeoutSeconds:number;maxRetries:number;enabled:number;running:number;nextRun:string|null}
 interface Run{id:number;startedAt:number;finishedAt:number|null;status:string;exitCode:number|null;log:string}
 interface App{slug:string}
 let jobs=$state<Job[]>([]),apps=$state<App[]>([]),runs=$state<Run[]>([]),openJob=$state(0);
 let name=$state(''),schedule=$state('*/15 * * * *'),timezone=$state('UTC'),command=$state(''),appSlug=$state(''),timeoutSeconds=$state(60),maxRetries=$state(0);
 let error=$state(''),notice=$state(''),busy=$state(false);
 const visible=$derived($serverSession?.authenticated===true&&$serverSession?.ready===true);
 const zones=['UTC','Africa/Nairobi','Africa/Lagos','Europe/London','Europe/Berlin','Asia/Dubai','Asia/Kolkata','Asia/Shanghai','Asia/Tokyo','America/New_York','America/Los_Angeles','Australia/Sydney'];
 const examples=['*/15 * * * *','0 * * * *','30 3 * * *','0 9 * * 1-5','0 0 1 * *'];
 async function load(){
  try{
   const [jobList,appList]=await Promise.all([api<{jobs:Job[]}>('/api/jobs'),api<{applications:App[]}>('/api/applications')]);
   jobs=jobList.jobs;apps=appList.applications;error='';
  }catch(problem){error=(problem as Error).message;}
 }
 async function runsFor(job:Job){openJob=job.id;try{runs=(await api<{runs:Run[]}>(`/api/jobs/${job.id}/runs`)).runs;}catch(problem){error=(problem as Error).message;}}
 async function create(){
  busy=true;error='';notice='';
  try{
   const created=await api<{nextRun:string|null}>('/api/jobs','POST',{name,schedule,timezone,command,timeoutSeconds,maxRetries,appSlug:appSlug||null});
   notice=`Job created — next run ${created.nextRun?new Date(created.nextRun).toLocaleString():'unparsed'}.`;
   name='';command='';await load();
  }catch(problem){error=(problem as Error).message;}
  finally{busy=false;}
 }
 async function act(job:Job,action:string){
  error='';
  try{
   if(action==='run')await api(`/api/jobs/${job.id}/run`,'POST',{});
   if(action==='cancel')await api(`/api/jobs/${job.id}/cancel`,'POST',{});
   if(action==='toggle')await api(`/api/jobs/${job.id}`,'PUT',{enabled:!job.enabled});
   if(action==='delete'){if(window.confirm(`Delete ${job.name} and its history?`))await api(`/api/jobs/${job.id}`,'DELETE');}
   await load();if(openJob===job.id)await runsFor(job);
  }catch(problem){error=(problem as Error).message;}
 }
 onMount(async()=>{if(visible)await load();});
</script>

{#if visible}
<section class="panel" id="live-jobs">
 <div class="settings-section">
  <div class="section-heading"><div><h2>Scheduled jobs</h2><p class="settings-supporting-copy">Real cron schedules run commands inside an application folder with its environment, in the timezone you pick. Runs are recorded with bounded logs; overlapping runs are refused and can be cancelled.</p></div></div>
  {#if error}<p class="field-error" role="alert">{error}</p>{/if}
  {#if notice}<div class="info-strip neutral" role="status">{notice}</div>{/if}
  {#if jobs.length===0}<p class="mini-note">No jobs yet — create one below.</p>
  {:else}
   <div class="review-box">
    {#each jobs as job}
     <p><strong>{job.name}</strong> <code>{job.schedule}</code> <span class="mini-note">{job.timezone}{job.appSlug?' · in '+job.appSlug:''} · next {job.nextRun?new Date(job.nextRun).toLocaleString():'—'}{job.running?' · running':''}{job.enabled?'':' · disabled'}</span>
      <button class="button small" onclick={()=>act(job,'run')}>Run now</button>
      <button class="button small" onclick={()=>act(job,'cancel')}>Cancel</button>
      <button class="button small" onclick={()=>act(job,'toggle')}>{job.enabled?'Disable':'Enable'}</button>
      <button class="button small" onclick={()=>act(job,'delete')}>Delete</button>
      <button class="button small" onclick={()=>runsFor(job)}>History</button></p>
    {/each}
   </div>
  {/if}
  {#if openJob}
   <div class="review-box">
    <p><strong>Recent runs</strong></p>
    {#each runs as run}
     <p><span class="mini-note">{new Date(run.startedAt).toLocaleString()} — {run.status}{run.exitCode!==null&&run.exitCode!==0?` (exit ${run.exitCode})`:''}</span>{run.log?` — ${run.log.slice(0,200)}`:''}</p>
    {/each}
    {#if runs.length===0}<p class="mini-note">No runs recorded yet.</p>{/if}
   </div>
  {/if}
  <p>
   <input bind:value={name} placeholder="job name" aria-label="Job name">
   <input bind:value={schedule} placeholder="cron schedule" aria-label="Cron schedule" list="cron-examples">
   <select bind:value={timezone} aria-label="Timezone">{#each zones as zone}<option value={zone}>{zone}</option>{/each}</select>
  </p>
  <p>
   <input bind:value={command} placeholder="single-line command" aria-label="Command" class="mono">
   <select bind:value={appSlug} aria-label="Run inside application"><option value="">work directory</option>{#each apps as app}<option value={app.slug}>{app.slug}</option>{/each}</select>
  </p>
  <p>
   <label class="mini-note" for="job-timeout">Timeout (s)</label><input id="job-timeout" type="number" min="5" max="600" bind:value={timeoutSeconds}>
   <label class="mini-note" for="job-retries">Retries</label><input id="job-retries" type="number" min="0" max="5" bind:value={maxRetries}>
   <button class="button primary" disabled={busy||!name||!command} onclick={create}>Create job</button>
  </p>
  <datalist id="cron-examples">{#each examples as example}<option value={example}></option>{/each}</datalist>
 </div>
</section>
{/if}
