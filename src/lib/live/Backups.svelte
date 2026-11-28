<script lang="ts">
 import {onMount} from 'svelte';
 import {api} from './client';
 interface BackupFile{name:string;size:number;created:number}
 interface BackupState{files:BackupFile[];lastBackupAt:number;schedule:{enabled?:boolean;hour?:number;keep?:number;includeWorkloads?:boolean};destination:{host:string;user:string;path:string;port:number}|null}
 let backups=$state<BackupState|null>(null),error=$state(''),notice=$state(''),busy=$state(false);
 let passphrase=$state(''),verifyPassphrase=$state(''),verifyFile=$state(''),verifyResult=$state<{created:string;entries:string[]}|null>(null);
 let scheduleHour=$state(3),scheduleKeep=$state(3),schedulePassphrase=$state(''),scheduleEnabled=$state(true);
 let offHost=$state(''),offUser=$state(''),offPath=$state(''),offPort=$state(22),offKey=$state('');
 const bytes=(value:number)=>{const units=['B','KiB','MiB','GiB'];let at=0;while(value>=1024&&at<units.length-1){value/=1024;at++;}return value.toFixed(at>1?1:0)+' '+units[at];};
 async function load(){try{backups=await api<BackupState>('/api/backup');if(backups.schedule?.hour!=null){scheduleHour=backups.schedule.hour;scheduleKeep=backups.schedule.keep||3;scheduleEnabled=backups.schedule.enabled!==false;}error='';}catch(problem){error=(problem as Error).message;}}
 async function create(){
  busy=true;error='';notice='';
  try{const result=await api<{created:string;workloadEntries:string[]}>('/api/backup','POST',{passphrase,includeWorkloads:true});notice=`Backup created (${result.workloadEntries.length} workload volumes included). The passphrase is shown once — keep it; it cannot be recovered.`;passphrase='';await load();}
  catch(problem){error=(problem as Error).message;}finally{busy=false;}
 }
 async function verify(){
  busy=true;error='';verifyResult=null;
  try{const result=await api<{created:string;entries:string[]}>('/api/backup/verify','POST',{file:verifyFile,passphrase:verifyPassphrase});verifyResult={created:result.created,entries:result.entries};verifyPassphrase='';}
  catch(problem){error=(problem as Error).message;}finally{busy=false;}
 }
 async function saveSchedule(){
  busy=true;error='';notice='';
  try{await api('/api/backup/schedule','PUT',{enabled:scheduleEnabled,hour:scheduleHour,keep:scheduleKeep,passphrase:schedulePassphrase});notice='Backup schedule saved. Daily backups run unattended with the stored passphrase (encrypted with the vault key).';schedulePassphrase='';await load();}
  catch(problem){error=(problem as Error).message;}finally{busy=false;}
 }
 async function saveOffhost(){
  busy=true;error='';notice='';
  try{await api('/api/backup/offhost','PUT',{host:offHost,user:offUser,path:offPath,port:offPort,keyB64:offKey?btoa(offKey):undefined});notice='Off-host destination saved. Test it to confirm the copy works.';offKey='';await load();}
  catch(problem){error=(problem as Error).message;}finally{busy=false;}
 }
 async function testOffhost(){busy=true;error='';notice='';try{const result=await api<{file:string}>('/api/backup/offhost/test','POST',{});notice='Off-host copy verified: '+result.file+' arrived at the destination.';await load();}catch(problem){error=(problem as Error).message;}finally{busy=false;}}
 onMount(()=>{void load();});
</script>

<section class="panel" id="live-backups">
 <div class="settings-section">
  <div class="section-heading"><div><h2>Backups</h2><p class="settings-supporting-copy">Encrypted packages covering the control plane, stored files, databases, application data and mail. Restores land in an isolated directory and are activated deliberately; wrong passphrases and corrupted archives fail closed.</p></div></div>
  {#if error}<p class="field-error" role="alert">{error}</p>{/if}
  {#if notice}<div class="info-strip neutral" role="status">{notice}</div>{/if}
  <p>
   <input type="password" bind:value={passphrase} placeholder="backup passphrase (12+ chars, shown once)" aria-label="Backup passphrase">
   <button class="button primary" disabled={busy||passphrase.length<12} onclick={create}>Create backup</button>
  </p>
  <p>
   <select bind:value={verifyFile} aria-label="Backup file to verify">{#each backups?.files||[] as file}<option value={file.name}>{file.name} ({bytes(file.size)})</option>{/each}</select>
   <input type="password" bind:value={verifyPassphrase} placeholder="passphrase" aria-label="Verify passphrase">
   <button class="button small" disabled={busy||!verifyFile||verifyPassphrase.length<12} onclick={verify}>Verify</button>
  </p>
  {#if verifyResult}<div class="review-box" role="status"><p><strong>Verified:</strong> {verifyResult.entries.length} entries · created {new Date(verifyResult.created).toLocaleString()}</p><p class="mini-note">{verifyResult.entries.filter(entry=>entry.startsWith('workloads/')).join(', ')||'control-plane entries only'}</p></div>{/if}
  {#if backups}
   <p><strong class="mini-note">{backups.files.length} backup{backups.files.length===1?'':'s'} · last backup {backups.lastBackupAt?new Date(backups.lastBackupAt).toLocaleString():'never'}</strong></p>
   <div class="review-box">
    {#each backups.files.slice(0,8) as file}<p><code>{file.name}</code> <span class="mini-note">{bytes(file.size)} · {new Date(file.created).toLocaleString()}</span></p>{/each}
    {#if backups.files.length===0}<p class="mini-note">No backups yet.</p>{/if}
   </div>
   <p><strong class="mini-note">Daily schedule</strong></p>
   <p>
    <input type="number" min="0" max="23" bind:value={scheduleHour} aria-label="Backup hour">
    <input type="number" min="1" max="30" bind:value={scheduleKeep} aria-label="Keep this many backups">
    <input type="password" bind:value={schedulePassphrase} placeholder="passphrase for unattended runs" aria-label="Unattended passphrase">
    <button class="button small" disabled={busy||schedulePassphrase.length<12&&!(backups.schedule&&backups.schedule.enabled)} onclick={saveSchedule}>Save schedule</button>
   </p>
   <p class="mini-note">Hour of day {scheduleHour} · keep {scheduleKeep} · older packages are pruned automatically.</p>
   <p><strong class="mini-note">Off-host destination (your SSH server)</strong></p>
   <p>
    <input bind:value={offUser} placeholder="user" aria-label="Off-host user">
    <input bind:value={offHost} placeholder="host" aria-label="Off-host host">
    <input bind:value={offPath} placeholder="/path" aria-label="Off-host path">
    <input type="number" bind:value={offPort} aria-label="SSH port">
   </p>
   <p><textarea bind:value={offKey} rows="3" aria-label="SSH private key" placeholder="private key (stored encrypted; leave empty to keep the saved one)" class="mono" style="width:100%"></textarea></p>
   <p><button class="button small" disabled={busy||!offHost||!offUser||!offPath} onclick={saveOffhost}>Save destination</button> <button class="button small" disabled={busy} onclick={testOffhost}>Test copy</button></p>
  {/if}
 </div>
</section>
