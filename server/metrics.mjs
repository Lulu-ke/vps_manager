import {cpus,totalmem,freemem,loadavg,uptime,platform,release} from 'node:os';
import {readFileSync,statfsSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
export function createMetricReader({cpu=cpus,memory=()=>({total:totalmem(),available:availableMemory()}),disk=()=>statfsSync('/'),clock=Date.now,up=uptime}={}){
 const counts=()=>{const processors=cpu();return {count:processors.length,idle:processors.reduce((sum,item)=>sum+item.times.idle,0),total:processors.reduce((sum,item)=>sum+Object.values(item.times).reduce((a,b)=>a+b,0),0)};};
 let previous=counts();
 return ()=>{const next=counts(),elapsed=next.total-previous.total,idle=next.idle-previous.idle;const cpuUsagePercent=elapsed>0&&idle>=0&&idle<=elapsed?Math.max(0,Math.min(100,100*(elapsed-idle)/elapsed)):null;previous=next;const mem=memory(),fs=disk(),used=Math.max(0,mem.total-mem.available);return {connected:true,capabilities:['server.status'],sampledAt:new Date(clock()).toISOString(),os:platform(),release:release(),cpuCount:next.count,cpuUsagePercent,memoryTotal:mem.total,memoryAvailable:mem.available,memoryUsed:used,memoryUsagePercent:mem.total>0?100*used/mem.total:null,load:loadavg(),uptime:up(),diskTotal:fs.blocks*fs.bsize,diskAvailable:fs.bavail*fs.bsize};};
}
function availableMemory(){try{const available=readFileSync('/proc/meminfo','utf8').match(/^MemAvailable:\s+(\d+)\s+kB/m);if(available)return Number(available[1])*1024;}catch{}return freemem();}
export function createServiceReader({run=exec,clock=Date.now}={}){let cached=null,expires=0,pending=null;return async()=>{if(cached&&clock()<expires)return cached;if(pending)return pending;pending=Promise.all(['vps-manager.service','vps-manager-agent.service','nginx.service','vps-manager-renew.timer'].map(async name=>{try{const {stdout}=await run('/bin/systemctl',['show',name,'--property=ActiveState','--value'],{timeout:1000,maxBuffer:1024});const state=String(stdout).trim();return {name,state:/^(active|inactive|failed|activating|deactivating|reloading)$/.test(state)?state:'unknown'};}catch{return {name,state:'unknown'};}})).then(value=>{cached=value;expires=clock()+10000;return value;}).finally(()=>pending=null);return pending;};}
