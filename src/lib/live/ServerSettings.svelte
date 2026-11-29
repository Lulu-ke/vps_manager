<script lang="ts">
 import {onMount} from 'svelte';
 import {api,serverSession,refreshSession,logout,type Address} from './client';
 import AddressFields from './AddressFields.svelte';
 import Security from './Security.svelte';
import Backups from './Backups.svelte';
import AiProviders from './AiProviders.svelte';
 let {section}:{section:string}=$props();
 let address=$state<Address|null>(null),mode=$state<'ip'|'domain'>('ip'),domain=$state(''),error=$state(''),saved=$state(false),busy=$state(false);
 let platformName=$state(''),nameSaved=$state(false),nameBusy=$state(false),notif=$state<{enabled:boolean;email:string}>({enabled:false,email:''}),notifSaved=$state(false),notifBusy=$state(false),notifEmail=$state('');
 onMount(()=>{api<Address>('/api/settings/dashboard-address').then(value=>{address=value;mode=value.mode;domain=value.requestedDomain||'';}).catch(problem=>error=problem.message);});
 async function rename(event:SubmitEvent){event.preventDefault();nameBusy=true;nameSaved=false;error='';
  try{const result=await api<{name:string}>('/api/settings/platform-name','POST',{name:platformName});platformName=result.name;nameSaved=true;await refreshSession();}
  catch(problem){error=(problem as Error).message;}finally{nameBusy=false;}}
 async function saveNotifications(event:SubmitEvent){event.preventDefault();notifBusy=true;notifSaved=false;error='';
  try{notif=await api<{enabled:boolean;email:string}>('/api/settings/notifications','POST',{enabled:notif.enabled,email:notifEmail});notifSaved=true;}
  catch(problem){error=(problem as Error).message;}finally{notifBusy=false;}}
 async function save(event:SubmitEvent){event.preventDefault();busy=true;saved=false;error='';try{address=await api('/api/settings/dashboard-address','PUT',{mode,...(mode==='domain'?{domain}:{})});await refreshSession();saved=true;}catch(problem){error=(problem as Error).message;}finally{busy=false;}}
 async function activate(){busy=true;saved=false;error='';
  try{address=await api('/api/settings/dashboard-address/activate','POST',{});await refreshSession();saved=true;}
  catch(problem){error=(problem as Error).message;await api<Address>('/api/settings/dashboard-address').then(value=>{address=value;}).catch(()=>{});}
  finally{busy=false;}
 }
</script>
<div class="page-header"><div><h1>{section==='server'||section==='backups'||section==='ai'?'Server settings':section==='security'?'Security':'Server setup'}</h1><p>Connected to your VPS</p></div></div>
{#if error}<p class="field-error" role="alert">{error}</p>{/if}
{#if section==='server'}<section class="panel"><div class="settings-section"><div class="section-heading"><div><h2>Dashboard address</h2><p class="settings-supporting-copy">Keep IP access or request a custom hostname.</p></div></div><div class="review-box">Active address: <strong>{address?.activeURL||''}</strong></div><form onsubmit={save}><AddressFields ip={$serverSession?.serverIP||''} bind:mode bind:domain/><button class="button primary" type="submit" disabled={busy}>{busy?'Saving…':'Save dashboard address'}</button>{#if saved}<span class="mini-note" role="status"> Saved.</span>{/if}</form>{#if address?.requestedDomain}<div class="info-strip neutral">{address.requestedDomain} · {address.verification||''}{address.problem?' · '+address.problem:''} {#if address.verification==='pending_dns'||address.verification?.startsWith('failed')}<button class="button primary" onclick={activate} disabled={busy}>{busy?'Activating…':'Activate HTTPS on this hostname'}</button>{/if}</div>{/if}</div></section>
<section class="panel"><div class="settings-section"><div class="section-heading"><div><h2>Platform name</h2><p class="settings-supporting-copy">Shown across the console, emails and alerts. Change it any time — no restart needed.</p></div></div>
<form onsubmit={rename}><input bind:value={platformName} maxlength="40" aria-label="Platform name" placeholder="e.g. Portside"><button class="button primary" type="submit" disabled={nameBusy||!platformName.trim()}>{nameBusy?'Saving…':'Save name'}</button>{#if nameSaved}<span class="mini-note" role="status"> Saved — the whole console uses the new name.</span>{/if}</form>
</div></section>
<section class="panel"><div class="settings-section"><div class="section-heading"><div><h2>Email notifications</h2><p class="settings-supporting-copy">Send an email when a critical alert fires (disk nearly full, a service fails). Delivered through this server's own mail system to your inbox.</p></div></div>
<form onsubmit={saveNotifications}>
 <p><label><input type="checkbox" bind:checked={notif.enabled}> Enable alert emails</label></p>
 <p><input bind:value={notifEmail} type="email" placeholder="you@example.org" aria-label="Notification email address"></p>
 <button class="button primary" type="submit" disabled={notifBusy}>{notifBusy?'Saving…':'Save notifications'}</button>{#if notifSaved}<span class="mini-note" role="status"> Saved.</span>{/if}
</form>
</div></section>
{:else if section==='security'}<Security/>
{:else if section==='backups'}<Backups/>{:else if section==='ai'}<AiProviders/>
{:else}<section class="panel pad"><h2>Your server has been claimed.</h2><p>Administrator setup is complete. Claim issuance is disabled for an owned server.</p><a class="button" href="#/settings/server">Dashboard address</a></section>{/if}
