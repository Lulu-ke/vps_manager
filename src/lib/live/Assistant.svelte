<script lang="ts">
 import {onMount} from 'svelte';
 import {api} from './client';

 interface Status{cpuUsagePercent?:number;memoryUsagePercent?:number;memoryTotal?:number;memoryAvailable?:number;diskTotal?:number;diskAvailable?:number;load?:number[];uptime?:number;services?:{name:string;state:string}[]}
 interface Alert{rule:string;severity:string;message:string}
 interface App{id:number;slug:string;status:string}
 interface Message{role:'assistant'|'user';text:string}

 let messages=$state<Message[]>([]);
 let input=$state(''),busy=$state(false);
 let status=$state<Status|null>(null),alerts=$state<Alert[]>([]),apps=$state<App[]>([]);
 let aiReady=$state(false),aiModel=$state('');
 const transcript=$state<HTMLElement|null>(null);

 const statusLine=$derived.by(()=>{
  if(!status)return 'Connecting to your server…';
  const disk=status.diskTotal&&status.diskAvailable!==undefined?100*(1-status.diskAvailable/status.diskTotal):null;
  const failed=(status.services||[]).filter(service=>service.state&&!['active','inactive'].includes(service.state));
  return `CPU ${(status.cpuUsagePercent??0).toFixed(1)}% · memory ${(status.memoryUsagePercent??0).toFixed(0)}% · disk ${disk===null?'?':disk.toFixed(0)}% · load ${(status.load?.[0]??0).toFixed(2)}${failed.length?' · '+failed.length+' service'+(failed.length>1?'s':'')+' failing':''}`;
 });

 async function gather(){
  try{status=await api<Status>('/api/server/status');}catch{}
  try{const value=await api<{alerts:Alert[]}>('/api/server/alerts');alerts=value.alerts||[];}catch{}
  try{const value=await api<{applications:App[]}>('/api/applications');apps=value.applications||[];}catch{}
 try{
  const ai=await api<{providers:Record<string,{enabled:boolean;hasKey:boolean;model:string}>,active:string|null}>('/api/settings/ai');
  aiReady=!!ai.active&&Object.entries(ai.providers).some(([id,value])=>id===ai.active&&value.enabled&&value.hasKey);
  if(aiReady)aiModel=ai.providers[ai.active!]?.model||'';
 }catch{aiReady=false;}
 }

 function fmt(bytes?:number){if(!bytes&&bytes!==0)return 'unknown';const units=['B','KiB','MiB','GiB','TiB'];let value=bytes,index=0;while(value>=1024&&index<units.length-1){value/=1024;index++;}return value.toFixed(1)+' '+units[index];}

 function answer(question:string):string{
  const q=question.toLowerCase();
  const disk=status?.diskTotal&&status.diskAvailable!==undefined?100*(1-status.diskAvailable/status.diskTotal):null;
  const failed=(status?.services||[]).filter(service=>service.state&&!['active','inactive'].includes(service.state));
  if(/^(hi|hello|hey)\b/.test(q)||/help|what can you|capab/.test(q))
   return 'I watch your server live. Ask me about: server health ("how is the server"), disk, memory or CPU, backups ("when was the last backup"), applications ("are my apps healthy"), mail, databases, domains, storage, current alerts, or where things live ("how do I set up email?").';
  if(/disk|space|storage full|quota/.test(q))
   return disk===null?'I could not read disk usage just now — try again in a moment.':`Disk usage is ${disk.toFixed(1)}% (${fmt(status?.diskAvailable)} free of ${fmt(status?.diskTotal)}). ${disk>=90?'That is critical — free space before the next backup or deploy.':disk>=75?'Getting close; consider cleaning old releases or moving large files to Storage.':'Healthy.'}`;
  if(/memory|ram|cpu|load|performance/.test(q))
   return `CPU is ${(status?.cpuUsagePercent??0).toFixed(1)}%, memory ${(status?.memoryUsagePercent??0).toFixed(0)}% used (${fmt(status?.memoryAvailable)} free), load average ${(status?.load?.[0]??0).toFixed(2)}. Uptime: ${Math.round((status?.uptime??0)/3600)} hours.`;
  if(/service|systemd|nginx|agent|health|how is the server|server health|status/.test(q))
   return `All reported services: ${(status?.services||[]).map(service=>`${service.name}=${service.state}`).join(', ')||'unknown'}. ${failed.length?'Attention needed: '+failed.map(service=>service.name+' is '+service.state).join(', ')+' — open Monitoring for details.':'Everything that should be active is active.'}`;
  if(/backup/.test(q))
   return alerts.some(alert=>alert.rule==='backup')?'No successful backup in more than three days. Create one now in Settings → Server settings → Backups, then test a restore.':'Backups are current (last successful backup within three days). Off-host copies and restore testing are in Settings → Server settings → Backups.';
  if(/app|deploy/.test(q))
   return apps.length?`${apps.length} application(s): ${apps.map(app=>`${app.slug} (${app.status})`).join(', ')}. ${apps.some(app=>app.status!=='live')?'At least one is not live — check its logs.':'All live.'}`:'No applications yet. Deploy one from Applications (zip bundle, GitHub or files) — the walkthrough is in Documentation.';
  if(/mail|email|smtp|imap|mailbox/.test(q))
   return 'Mail status lives in Email → domains and mailboxes; the queue view shows pending deliveries. For self-hosted delivery make sure the mail bundle is installed and your provider allows outbound port 25, with PTR/rDNS and DNS records published. Walkthrough: Documentation → Email.';
  if(/database|mysql|postgres/.test(q))
   return 'Databases are managed in Databases — create MySQL/MariaDB or PostgreSQL databases with a dedicated user; remote access is opt-in per database. phpMyAdmin and Adminer links appear there when the web tools are installed.';
  if(/domain|dns|subdomain|nameserver/.test(q))
   return 'Domains are managed in Domains & DNS: connect a zone, point its nameservers or records at this server, then attach subdomains to applications. Real DNS hosting (running your own nameservers) is on the roadmap.';
  if(/storage|object|bucket/.test(q))
   return 'Storage is in Storage: upload files, share expiring links, and watch the usage bar against the server quota.';
  if(/alert|problem|wrong|issue/.test(q))
   return alerts.length?('Current alerts: '+alerts.map(alert=>`${alert.rule} (${alert.severity}) — ${alert.message}`).join(' | ')):'No active alerts. Monitoring keeps watching in the background.';
  if(/doc|guide|walkthrough|manual|how do i|setup|install/.test(q))
   return 'Open Documentation in the sidebar — it has the full user manual, step-by-step walkthroughs (first deploy, email, databases, custom domain) and the developer API reference.';
  return `I am not sure about "${question}". I can answer from live server data: health, disk, memory, CPU, backups, applications, mail, databases, domains, storage and alerts — or point you to the right page. Try "how is the server?" or open Documentation for guides.`;
 }

 async function ask(event:SubmitEvent){
  event.preventDefault();
  const question=input.trim();
  if(!question||busy)return;
  busy=true;input='';
  messages=[...messages,{role:'user',text:question}];
  if(aiReady){
   try{
    const history=messages.slice(-8).map(item=>({role:item.role,content:item.text}));
    const result=await api<{text:string;model:string;provider:string}>('/api/ai/chat','POST',{messages:history});
    messages=[...messages,{role:'assistant',text:result.text+`\n\n(${result.provider} · ${result.model})`}];
    busy=false;return;
   }catch{/* fall through to the local engine */}
  }
  await new Promise(resolve=>setTimeout(resolve,250));
  messages=[...messages,{role:'assistant',text:answer(question)+(aiReady?'\n\n(The configured model did not answer — local mode.)':'')}];
  busy=false;
 }

 onMount(async()=>{
  await gather();
  const disk=status?.diskTotal&&status.diskAvailable!==undefined?100*(1-status.diskAvailable/status.diskTotal):null;
  messages=[{role:'assistant',text:`Hello — I am your server assistant, reading live data from your VPS. ${statusLine}. ${alerts.length?'There '+(alerts.length>1?'are':'is')+' '+alerts.length+' active alert'+(alerts.length>1?'s':'')+' — ask me about them. ':''}Ask me anything about the server, or say "help".`}];
 });
</script>

<div class="page-header"><div><h1>Assistant</h1><p>{aiReady?'Powered by your configured model ('+aiModel+') with live server data.':'Grounded in live server data — no cloud calls, no keys.'}</p></div></div>
<section class="panel" id="live-assistant" aria-label="Server assistant">
 <div class="review-box" role="log" aria-live="polite">
  {#each messages as message}
   <p><strong>{message.role==='user'?'You':'Assistant'}:</strong> {message.text}</p>
  {/each}
 </div>
 <p class="mini-note">{statusLine}</p>
 <form onsubmit={ask}>
  <input bind:value={input} placeholder="Ask about disk, backups, apps, mail…" aria-label="Ask the server assistant" maxlength="300">
  <button class="button primary" disabled={busy||!input.trim()}>Ask</button>
 </form>
</section>
