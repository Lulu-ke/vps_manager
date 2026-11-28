<script lang="ts">
 import {onMount} from 'svelte';
 import {api,serverSession} from './client';
 interface Key{id:number;label:string;fingerprint:string;deployed:number;createdAt:number}
 let keys=$state<Key[]>([]),label=$state(''),publicKey=$state(''),error=$state(''),notice=$state(''),busy=$state(false);
 let command=$state('df -h'),output=$state(''),terminalBusy=$state(false);
 const visible=$derived($serverSession?.authenticated===true&&$serverSession?.ready===true);
 const examples=['df -h','du -sh /var/lib/vps-manager-storage','systemctl is-active vps-manager.service','nginx -t','vps-manager backup --check','journalctl -u vps-manager.service -n 20 --no-pager'];
 async function load(){try{keys=(await api<{keys:Key[]}>('/api/sshkeys')).keys;error='';}catch(problem){error=(problem as Error).message;}}
 async function add(){
  busy=true;error='';notice='';
  try{
   const added=await api<{fingerprint:string}>('/api/sshkeys','POST',{label,publicKey});
   notice=`Key deployed to the server (${added.fingerprint.slice(0,24)}…).`;
   label='';publicKey='';await load();
  }catch(problem){error=(problem as Error).message;}
  finally{busy=false;}
 }
 async function revoke(key:Key){
  if(!window.confirm(`Revoke ${key.label}? Access with that key stops immediately.`))return;
  try{await api('/api/sshkeys/'+key.id,'DELETE');notice=`${key.label} revoked.`;await load();}catch(problem){error=(problem as Error).message;}
 }
 async function run(){
  terminalBusy=true;error='';
  try{const result=await api<{stdout:string;stderr:string;exitCode:number}>('/api/terminal','POST',{command});output=(result.stdout||result.stderr||'(no output)').slice(0,2000);}
  catch(problem){error=(problem as Error).message;}
  finally{terminalBusy=false;}
 }
 onMount(async()=>{if(visible)await load();});
</script>

{#if visible}
<section class="panel" id="live-ssh">
 <div class="settings-section">
  <div class="section-heading"><div><h2>SSH keys and scoped terminal</h2><p class="settings-supporting-copy">Deploy your public keys to the server's access account — revoking a key removes it from authorized_keys immediately. The terminal only runs read-only diagnostics; it never grants a root shell.</p></div></div>
  {#if error}<p class="field-error" role="alert">{error}</p>{/if}
  {#if notice}<div class="info-strip neutral" role="status">{notice}</div>{/if}
  {#if keys.length===0}<p class="mini-note">No keys deployed yet.</p>
  {:else}
   <div class="review-box">
    {#each keys as key}
     <p><strong>{key.label}</strong> <code class="mini-note">{key.fingerprint.slice(0,32)}…</code> <span class="mini-note">{key.deployed?'deployed':''} · {new Date(key.createdAt).toLocaleString()}</span> <button class="button small" onclick={()=>revoke(key)}>Revoke</button></p>
    {/each}
   </div>
  {/if}
  <p>
   <input bind:value={label} placeholder="key label, e.g. laptop" aria-label="Key label">
   <input bind:value={publicKey} placeholder="ssh-ed25519 AAAA… user@host" aria-label="Public key" class="mono">
   <button class="button primary" disabled={busy||!label||!publicKey} onclick={add}>Deploy key</button>
  </p>
  <p>
   <input bind:value={command} placeholder="read-only command" aria-label="Terminal command" class="mono" list="terminal-examples">
   <button class="button small" disabled={terminalBusy} onclick={run}>Run on server</button>
  </p>
  {#if output}<div class="review-box mono" role="log"><pre style="white-space:pre-wrap">{output}</pre></div>{/if}
  <datalist id="terminal-examples">{#each examples as example}<option value={example}></option>{/each}</datalist>
 </div>
</section>
{/if}
