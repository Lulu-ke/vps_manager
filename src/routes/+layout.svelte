<script lang="ts">
 import {onMount} from 'svelte';
 import {afterNavigate,beforeNavigate} from '$app/navigation';
 import AppShell from '$lib/components/AppShell.svelte';
 import {createDemoRuntime} from '$lib/runtime/demo-adapter';
 import '$lib/styles.css';
 import ServerGate from '$lib/live/ServerGate.svelte';
 import LiveSearch from '$lib/live/Search.svelte';
 import {isServer,type Session,logout} from '$lib/live/client';
 let {children}=$props();
 let authenticated=$state(!isServer);
 function liveReady(session:Session){authenticated=true;queueMicrotask(()=>{runtime=createDemoRuntime({serverContext:{...session,signOut:()=>logout().catch(()=>window.dispatchEvent(new Event('server-session-expired')))}});document.getElementById('server-preview-note')?.remove();const banner=document.createElement('div');banner.id='server-preview-note';banner.className='info-strip neutral';banner.textContent='Server access, monitoring and Security are connected. Deployments supports static bundles. Other workspace tools remain previews.';document.querySelector('.shell')?.insertBefore(banner,document.querySelector('#main'));void (async()=>{try{const answer=await fetch('/api/databases',{credentials:'same-origin'});if(answer.status!==200)return;const tools=(await answer.json())?.webtools||{};const connected:string[]=[];if(tools.phpmyadmin)connected.push('phpMyAdmin');if(tools.adminer)connected.push('Adminer');if(tools.pgadmin)connected.push('pgAdmin');if(connected.length)banner.textContent='Server access, monitoring, Security, '+connected.join(', ')+(connected.length>1?' are':' is')+' connected. Deployments supports static bundles. Other workspace tools remain previews.';}catch{/* status fetch failed — keep the base wording */}})();document.querySelectorAll('.demo-badge').forEach(node=>node.textContent='Tools preview');const profile=document.querySelector('#profile-display-name');if(profile)profile.textContent=session.owner?.name||'Administrator';});}
 let runtime:ReturnType<typeof createDemoRuntime>|undefined;
 onMount(()=>{let stopped=false;const expired=()=>{if(isServer&&authenticated){document.querySelector<HTMLDialogElement>('#modal')?.close();document.getElementById('server-preview-note')?.remove();runtime?.dispose();runtime=undefined;authenticated=false;}};window.addEventListener('server-session-expired',expired);queueMicrotask(()=>{if(!stopped&&!isServer)runtime=createDemoRuntime();});return()=>{stopped=true;window.removeEventListener('server-session-expired',expired);runtime?.dispose();};});
 afterNavigate(()=>{queueMicrotask(()=>runtime?.routeChanged());});
 beforeNavigate(navigation=>{const session=runtime?.controller.fileEditor.session;if(session?.dirty){if(!window.confirm('Discard unsaved file changes? Save or download the file first to keep your edits.'))navigation.cancel();else session.dirty=false;}});
</script>
<AppShell>{#if authenticated}{@render children()}{:else}<ServerGate ready={liveReady}/>{/if}{#if authenticated&&isServer}<LiveSearch/>{/if}</AppShell>
