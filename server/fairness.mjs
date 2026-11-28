// Build-queue fairness: applications take turns. Jobs are grouped by slug and
// interleaved round-robin so one busy app cannot starve the others.
export function fairOrder(jobs){
 const groups=new Map();
 for(const job of jobs){
  const key=job.payload?.slug||'';
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(job);
 }
 const queues=[...groups.values()];
 const ordered=[];
 while(queues.some(queue=>queue.length)){
  for(const queue of queues){
   const job=queue.shift();
   if(job)ordered.push(job);
  }
 }
 return ordered;
}
