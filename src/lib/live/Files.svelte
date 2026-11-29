<script lang="ts">
 import {onMount} from 'svelte';
 import {api,serverSession} from './client';
 interface Entry{name:string;dir:boolean;size:number;modified:number}
 interface Tab{path:string;content:string;dirty:boolean}
 let roots=$state<{id:string;label:string}[]>([]),root=$state('apps'),path=$state('.'),entries=$state<Entry[]|null>(null);
 let tabs=$state<Tab[]>([]),active=$state(-1),error=$state(''),notice=$state(''),busy=$state(false);
 let newName=$state(''),selected=$state('');
 const visible=$derived($serverSession?.authenticated===true&&$serverSession?.ready===true);
 const decoded=$derived(path==='.'?'':path);
 function join(base:string,name:string){return base==='.'?name:base+'/'+name;}
 async function load(){try{const listing=await api<{entries:Entry[]}>(`/api/files/list?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`);entries=listing.entries;error='';}catch(problem){error=(problem as Error).message;entries=[];}}
 async function pickRoot(){await load();}
 async function open(entry:Entry){
  if(entry.dir){path=join(path,entry.name);selected='';await load();return;}
  const existing=tabs.findIndex(tab=>tab.path===join(decoded,entry.name));
  if(existing>=0){active=existing;return;}
  try{
   const content=await api<{content:string}>(`/api/files/content?root=${encodeURIComponent(root)}&path=${encodeURIComponent(join(decoded,entry.name))}`);
   tabs=[...tabs,{path:join(decoded,entry.name),content:content.content,dirty:false}];
   active=tabs.length-1;error='';
  }catch(problem){error=(problem as Error).message;}
 }
 function edit(){if(active>=0){const tab=tabs[active];tabs=tabs.map((item,index)=>index===active?{...item,content:tab.content,dirty:true}:item);}}
 async function save(){
  if(active<0)return;
  const tab=tabs[active];
  try{await api('/api/files/op','POST',{root,action:'write',path:tab.path,content:tab.content});tabs=tabs.map((item,index)=>index===active?{...item,dirty:false}:item);notice=`Saved ${tab.path} on the server.`;await load();}
  catch(problem){error=(problem as Error).message;}
 }
 async function closeTab(index:number){tabs=tabs.filter((_,position)=>position!==index);active=Math.min(active,tabs.length-1);}
 let fileInput:HTMLInputElement|null=null;
 async function upload(){
  const files=fileInput?.files;
  if(!files||!files.length){error='Choose a file first.';return;}
  busy=true;error='';notice='';
  try{
   for(const file of Array.from(files)){
    const buffer=new Uint8Array(await file.arrayBuffer());
    let binary='';for(let index=0;index<buffer.length;index+=0x8000)binary+=String.fromCharCode(...buffer.subarray(index,index+0x8000));
    const contentB64=btoa(binary);
    await api('/api/files/upload','POST',{root,path:join(path,file.name),contentB64});
   }
   notice=`Uploaded ${files.length} file${files.length>1?'s':''} to ${path}.`;
   await load();
  }catch(problem){error=(problem as Error).message;}
  finally{busy=false;if(fileInput)fileInput.value='';}
 }
 async function act(action:string){
  if(!selected&&!newName){error='Select an entry or type a name first.';return;}
  busy=true;error='';
  try{
   const target=selected||newName;
   if(action==='mkdir'||action==='write')await api('/api/files/op','POST',{root,action,path:join(decoded,newName),content:''});
   else if(action==='delete')await api('/api/files/op','POST',{root,action,path:selected});
   else if(action==='rename'){const to=join(decoded,newName);await api('/api/files/op','POST',{root,action,path:selected,to});const index=tabs.findIndex(tab=>tab.path===selected);if(index>=0)tabs=tabs.map((tab,position)=>position===index?{...tab,path:to}:tab);}
   else if(action==='extract'){const result=await api<{extractedTo:string}>('/api/files/op','POST',{root,action,path:selected,to:join(decoded,newName||'unpacked')});notice=`Extracted to ${result.extractedTo}.`;}
   newName='';selected='';await load();
  }catch(problem){error=(problem as Error).message;}
  finally{busy=false;}
 }
 function goUp(){const parts=path.split('/').filter(Boolean);path=parts.length>1?parts.slice(0,-1).join('/'):'.';selected='';load();}
 onMount(async()=>{
  if(!visible)return;
  try{const available=await api<{roots:{id:string;label:string}[]}>('/api/files/roots');roots=available.roots;await load();}catch(problem){error=(problem as Error).message;}
 });
</script>

{#if visible}
<section class="panel" id="live-files">
 <div class="settings-section">
  <div class="section-heading"><div><h2>Server files</h2><p class="settings-supporting-copy">These are the real files on your VPS: application releases and persistent storage. Files open in editing tabs and saves write the actual bytes; every path is confined to its root.</p></div></div>
  {#if error}<p class="field-error" role="alert">{error}</p>{/if}
  {#if notice}<div class="info-strip neutral" role="status">{notice}</div>{/if}
  <p>
   <select onchange={pickRoot} bind:value={root} aria-label="File root">{#each roots as item}<option value={item.id}>{item.label}</option>{/each}</select>
   <code>/ {decoded}</code>
   <button class="button small" onclick={goUp}>Up one level</button>
  </p>
  {#if entries===null}<p class="mini-note">Loading files…</p>
  {:else}
   <div class="review-box">
    {#each entries as entry}
     <p><button class="button small" onclick={()=>open(entry)}>{entry.dir?'📂':'📄'} {entry.name}</button> {entry.dir?'':`${entry.size} bytes`} <label class="visually-hidden" for="sel-{entry.name}">Select {entry.name}</label><input id="sel-{entry.name}" type="radio" name="selected-entry" value={join(decoded,entry.name)} bind:group={selected}> <span class="mini-note">select for rename/delete/extract</span></p>
    {/each}
    {#if entries.length===0}<p class="mini-note">This folder is empty.</p>{/if}
   </div>
   <p>
    <input bind:value={newName} placeholder="name for new file/folder/extract target" aria-label="New name">
    <button class="button small" disabled={busy} onclick={()=>act('write')}>New file</button>
    <button class="button small" disabled={busy} onclick={()=>act('mkdir')}>New folder</button>
    <button class="button small" disabled={busy} onclick={()=>fileInput?.click()}>Upload files</button>
    <input type="file" multiple bind:this={fileInput} hidden onchange={upload} aria-label="Upload files to this folder">
    <button class="button small" disabled={busy||!selected} onclick={()=>act('rename')}>Rename to ↑</button>
    <button class="button small" disabled={busy||!selected} onclick={()=>{if(window.confirm('Delete '+selected+' from the server?'))act('delete');}}>Delete selected</button>
    <button class="button small" disabled={busy||!selected} onclick={()=>act('extract')}>Extract archive ↑</button>
   </p>
  {/if}
  {#if tabs.length>0}
   <p role="tablist" aria-label="Open files">
    {#each tabs as tab,index}
     <button class="button small" role="tab" aria-selected={index===active} onclick={()=>active=index}>{tab.dirty?'● ':''}{tab.path.split('/').pop()} <span aria-hidden="true" role="button" tabindex="-1" onclick={(event)=>{event.preventDefault();closeTab(index);}}>×</span></button>
    {/each}
   </p>
   {#if active>=0&&tabs[active]}
    <textarea class="review-box mono" aria-label={'Editing '+tabs[active].path} bind:value={tabs[active].content} oninput={edit} rows="14" spellcheck="false"></textarea>
    <p><button class="button primary" onclick={save}>Save to server</button> <span class="mini-note">{tabs[active].path}</span></p>
   {/if}
  {/if}
 </div>
</section>
{/if}
