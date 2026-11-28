<script lang="ts">
 import {onMount} from 'svelte';
 import {api,serverSession,refreshSession,logout,type Address} from './client';
 import AddressFields from './AddressFields.svelte';
 let {section}:{section:string}=$props();
 let address=$state<Address|null>(null),mode=$state<'ip'|'domain'>('ip'),domain=$state(''),error=$state(''),saved=$state(false),busy=$state(false);
 onMount(()=>{api<Address>('/api/settings/dashboard-address').then(value=>{address=value;mode=value.mode;domain=value.requestedDomain||'';}).catch(problem=>error=problem.message);});
 async function save(event:SubmitEvent){event.preventDefault();busy=true;saved=false;error='';try{address=await api('/api/settings/dashboard-address','PUT',{mode,...(mode==='domain'?{domain}:{})});await refreshSession();saved=true;}catch(problem){error=(problem as Error).message;}finally{busy=false;}}
</script>
<div class="page-header"><div><h1>{section==='server'?'Server settings':section==='security'?'Security':'Server setup'}</h1><p>Connected to your VPS</p></div></div>
{#if error}<p class="field-error" role="alert">{error}</p>{/if}
{#if section==='server'}<section class="panel"><div class="settings-section"><div class="section-heading"><div><h2>Dashboard address</h2><p class="settings-supporting-copy">Keep IP access or request a custom hostname.</p></div></div><div class="review-box">Active address: <strong>{address?.activeURL||''}</strong></div><form onsubmit={save}><AddressFields ip={$serverSession?.serverIP||''} bind:mode bind:domain/><button class="button primary" type="submit" disabled={busy}>{busy?'Saving…':'Save dashboard address'}</button>{#if saved}<span class="mini-note" role="status"> Saved.</span>{/if}</form>{#if address?.requestedDomain}<div class="info-strip neutral">{address.requestedDomain} · {address.problem}</div>{/if}</div></section>
{:else if section==='security'}<section class="panel"><div class="settings-section"><h2>Administrator account</h2><p>{$serverSession?.owner?.name} · {$serverSession?.owner?.email}</p><p class="mini-note">Sign-in and sessions are enforced by the control service. Sessions expire after 30 minutes of inactivity or 8 hours.</p><button class="button" onclick={()=>logout().catch(problem=>error=problem.message)}>Sign out</button></div><div class="settings-section"><h2>Multi-factor authentication</h2><p class="settings-supporting-copy">MFA is optional. Enrollment is not available in this first server release.</p></div></section>
{:else}<section class="panel pad"><h2>Your server has been claimed.</h2><p>Administrator setup is complete. Claim issuance is disabled for an owned server.</p><a class="button" href="#/settings/server">Dashboard address</a></section>{/if}
