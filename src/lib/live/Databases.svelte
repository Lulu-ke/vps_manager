<script lang="ts">
 import {onMount} from 'svelte';
 import {api,serverSession} from './client';
 interface Database{id:number;engine:string;name:string;user:string;createdAt:number;passwordSet:boolean}
 interface WebTools{phpmyadmin?:string;adminer?:string;pgadmin?:string}
 let databases=$state<Database[]>([]),engine=$state('mysql'),name=$state(''),error=$state(''),notice=$state(''),busy=$state(false),remote=$state(false);
 let webtools=$state<WebTools>({});
 let revealed=$state<{id:number;password:string}|null>(null),tab=$state('list');
 const visible=$derived($serverSession?.authenticated===true&&$serverSession?.ready===true);
 async function load(){try{const list=await api<{databases:Database[];webtools?:WebTools}>('/api/databases');databases=list.databases;webtools=list.webtools||{};error='';}catch(problem){error=(problem as Error).message;}}
 async function create(){
  busy=true;error='';notice='';
  try{
   const created=await api<{id:number;password:string}>('/api/databases','POST',{engine,name,remote});
   revealed={id:created.id,password:created.password};
   notice=`Database ${name} is ready. The password is shown once — store it now.`;
   name='';await load();
  }catch(problem){error=(problem as Error).message;}
  finally{busy=false;}
 }
 async function drop(database:Database){
  if(!window.confirm(`Delete ${database.name} and its user from the server?`))return;
  try{await api('/api/databases/'+database.id,'DELETE');notice=`${database.name} removed.`;await load();}catch(problem){error=(problem as Error).message;}
 }
 onMount(async()=>{
  if(!visible)return;
  await load();
 });
</script>

{#if visible}
<section class="panel" id="live-databases">
 <div class="settings-section">
  <div class="section-heading"><div><h2>Databases</h2><p class="settings-supporting-copy">Create MySQL/MariaDB and PostgreSQL databases and dedicated users on your VPS. Grants are scoped to one database, passwords are generated and stored encrypted, and are shown once at creation.</p></div></div>
  <p role="tablist" aria-label="Database sections">
   <button class="button small" role="tab" aria-selected={tab==='list'} onclick={()=>tab='list'}>Your databases</button>
   <button class="button small" role="tab" aria-selected={tab==='create'} onclick={()=>tab='create'}>Create</button>
   <button class="button small" role="tab" aria-selected={tab==='tools'} onclick={()=>tab='tools'}>Admin tools</button>
  </p>
  {#if error}<p class="field-error" role="alert">{error}</p>{/if}
  {#if notice}<div class="info-strip neutral" role="status">{notice}</div>{/if}
  {#if tab==='list'}
   {#if databases.length===0}<p class="mini-note">No databases yet — create one in the Create tab.</p>
   {:else}
    <div class="review-box">
     {#each databases as database}
      <p><strong>{database.name}</strong> <span class="mini-note">{database.engine} · user {database.user} · created {new Date(database.createdAt).toLocaleString()}</span> <button class="button small" onclick={()=>drop(database)}>Delete</button></p>
     {/each}
    </div>
   {/if}
  {:else if tab==='create'}
   <p>
    <select bind:value={engine} aria-label="Engine"><option value="mysql">MySQL / MariaDB</option><option value="postgresql">PostgreSQL</option></select>
    <input bind:value={name} placeholder="database name, e.g. shop_db" aria-label="Database name">
    <button class="button primary" disabled={busy||!name} onclick={create}>Create on server</button>
   </p>
   <p class="mini-note"><label><input type="checkbox" bind:checked={remote}> Allow remote connections (MySQL only — creates the user for any host and listens on all interfaces; use a strong password and close port 3306 when not needed)</label></p>
   {#if revealed}
    <div class="review-box">
     <p><strong>{databases.find(database=>database.id===revealed?.id)?.name||'New database'}</strong></p>
     <p><code>{revealed?.password}</code></p>
     <p class="mini-note">Copy this password now — it is encrypted at rest and not displayed again.</p>
    </div>
   {/if}
  {:else}
   <div class="review-box">
    <p><strong>phpMyAdmin / Adminer / pgAdmin</strong></p>
    {#if webtools.phpmyadmin||webtools.adminer}
    <p>
     {#if webtools.phpmyadmin}<a class="button small" href={webtools.phpmyadmin} target="_blank" rel="noopener" aria-label="phpMyAdmin (opens in a new tab)">Open phpMyAdmin (MySQL/MariaDB)</a>{/if}
     {#if webtools.adminer}<a class="button small" href={webtools.adminer} target="_blank" rel="noopener" aria-label="Adminer (opens in a new tab)">Open Adminer (MySQL and PostgreSQL)</a>{/if}
    </p>
    <p class="mini-note">phpMyAdmin and Adminer run on this server at restricted ports. Keep those ports closed to the public when you finish working, and prefer SSH tunnels for daily work.</p>
    {:else}
    <p class="mini-note">Install phpMyAdmin or Adminer on the VPS and their links appear here automatically. Until then, connect directly: <code>mysql -u {databases[0]?.user||'user'} -p {databases[0]?.name||'database'}</code> over SSH.</p>
    {/if}
   </div>
  {/if}
 </div>
</section>
{/if}
