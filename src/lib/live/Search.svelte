<script lang="ts">
 import {onMount} from 'svelte';
 import {api} from './client';

 interface Entry{label:string;target:string;kind:'page'|'doc'|'app'|'mailbox'|'domain'|'database'|'job'}
 interface Mailbox{id:number;local:string;domain:string}
 interface App{slug:string;id:number;status:string}
 interface Zone{name:string;id:number}
 interface DatabaseRow{id:number;name:string;engine:string}
 interface Job{id:number;name:string}

 let open=$state(false),query=$state(''),busy=$state(false),liveReady=$state(false);
 let entries=$state<Entry[]>([]);
 let inputEl:HTMLInputElement|null=null;
 let debounce:number|undefined;

 const staticEntries:Entry[]=[
  {label:'Overview',target:'#/overview',kind:'page'},
  {label:'Applications — deploy and manage apps',target:'#/applications',kind:'page'},
  {label:'Deployments — bundles and GitHub',target:'#/deployments',kind:'page'},
  {label:'Databases — MySQL/PostgreSQL, phpMyAdmin',target:'#/databases',kind:'page'},
  {label:'Domains & DNS — zones and subdomains',target:'#/domains',kind:'page'},
  {label:'Email — domains, mailboxes, autoresponders',target:'#/email',kind:'page'},
  {label:'File manager — upload, edit, extract',target:'#/files',kind:'page'},
  {label:'Storage — objects and share links',target:'#/storage',kind:'page'},
  {label:'Monitoring — metrics, benchmarks, alerts',target:'#/monitoring',kind:'page'},
  {label:'Activity — audit trail',target:'#/activity',kind:'page'},
  {label:'Cron jobs — schedules and runs',target:'#/cron',kind:'page'},
  {label:'Access — SSH keys and API tokens',target:'#/access',kind:'page'},
  {label:'Settings — server, security, backups',target:'#/settings/server',kind:'page'},
  {label:'AI models — DeepSeek, Gemini, ChatGPT keys',target:'#/settings/ai',kind:'page'},
  {label:'Security — MFA, sessions, recovery',target:'#/settings/security',kind:'page'},
  {label:'Backups — schedules, off-host, restore',target:'#/settings/backups',kind:'page'},
  {label:'Assistant — ask about your server',target:'#/assistant',kind:'page'},
  {label:'Documentation — manual, walkthroughs, API',target:'#/docs',kind:'doc'},
  {label:'Docs: quickstart — first application',target:'#/docs',kind:'doc'},
  {label:'Docs: email walkthrough',target:'#/docs',kind:'doc'},
  {label:'Docs: databases walkthrough',target:'#/docs',kind:'doc'},
  {label:'Docs: custom domain walkthrough',target:'#/docs',kind:'doc'},
  {label:'Docs: developer API reference',target:'#/docs',kind:'doc'}
 ];

 function apiLabel(entry:Entry){return kindPrefix(entry.kind)+entry.label;}

 function kindPrefix(kind:Entry['kind']){return kind==='page'?'':kind==='doc'?'Docs · ':'';}

 async function fetchLive(){
  if(liveReady||busy)return;
  busy=true;
  const found:Entry[]=[];
  const push=(label:string,target:string,kind:Entry['kind'])=>found.push({label,target,kind});
  try{const value=await api<{applications:App[]}>('/api/applications');for(const app of value.applications||[])push(app.slug+' — application ('+app.status+')','#/applications/'+app.id,'app');}catch{}
  try{const value=await api<{mailboxes:Mailbox[]}>('/api/mail');for(const box of (value.mailboxes||[]).slice(0,20))push(box.local+'@'+box.domain+' — mailbox','#/email','mailbox');}catch{}
  try{const value=await api<{zones:Zone[];domains?:Zone[]}>('/api/domains');for(const zone of (value.zones||value.domains||[]).slice(0,20))push(zone.name+' — domain','#/domains','domain');}catch{}
  try{const value=await api<{databases:DatabaseRow[]}>('/api/databases');for(const row of value.databases||[])push(row.name+' — '+row.engine+' database','#/databases','database');}catch{}
  try{const value=await api<{jobs:Job[]}>('/api/jobs');for(const job of (value.jobs||[]).slice(0,20))push(job.name+' — scheduled job','#/cron','job');}catch{}
  entries=found;
  liveReady=true;busy=false;
 }

 function results(){
  const q=query.trim().toLowerCase();
  const all=[...staticEntries,...entries];
  if(!q)return all.slice(0,12);
  return all.filter(entry=>entry.label.toLowerCase().includes(q)||entry.kind.toLowerCase().includes(q)).slice(0,12);
 }

 function go(entry:Entry){
  location.hash=entry.target;
  close();
 }

 function onTriggerClick(event:Event){
  if(!open){event.stopPropagation();event.preventDefault();show();}
 }

 function onKeydown(event:KeyboardEvent){
  if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){
   event.stopPropagation();event.preventDefault();
   open?close():show();
  }else if(event.key==='Escape'&&open)close();
 }

 function show(){
  open=true;query='';
  setTimeout(()=>inputEl?.focus(),30);
  void fetchLive();
 }
 function close(){open=false;}

 onMount(()=>{
  document.querySelector('.search-trigger')?.addEventListener('click',onTriggerClick,true);
  window.addEventListener('keydown',onKeydown,true);
  return ()=>{
   document.querySelector('.search-trigger')?.removeEventListener('click',onTriggerClick,true);
   window.removeEventListener('keydown',onKeydown,true);
  };
 });

 function cleared(event:Event){event.stopPropagation();}
</script>

{#if open}
 <div class="search-overlay" role="dialog" aria-modal="true" aria-label="Search the console">
  <div class="review-box">
   <p><input bind:this={inputEl} bind:value={query} placeholder="Search pages, apps, mailboxes, domains, databases, jobs, docs…" aria-label="Search" oninput={()=>{clearTimeout(debounce);debounce=window.setTimeout(()=>void fetchLive(),400);}} onkeydown={(event)=>{if(event.key==='Enter'){const first=results()[0];if(first)go(first);}}}></p>
   {#each results() as entry}
    <p><button class="button small" onclick={()=>go(entry)}>{apiLabel(entry)}</button></p>
   {/each}
   {#if results().length===0}<p class="mini-note">Nothing matches “{query}”.</p>{/if}
   <p class="mini-note">Enter opens the first match · Esc closes{busy?' · loading live items…':''}</p>
  </div>
  <button class="button small" onclick={close}>Close search</button>
 </div>
{/if}
