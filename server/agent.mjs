import http from 'node:http';
import {readFileSync,chmodSync,statfsSync,existsSync,unlinkSync,lstatSync} from 'node:fs';
import {cpus,totalmem,freemem,loadavg,uptime,platform,release} from 'node:os';
import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {fileURLToPath} from 'node:url';
export function signature(key,method,path,timestamp,nonce){return createHmac('sha256',key).update([method,path,timestamp,nonce].join('\n')).digest('hex');}
export function createAgent(key,{clock=Date.now}={}){
 const used=new Map();
 return http.createServer((req,res)=>{res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
  const timestamp=req.headers['x-agent-time'],nonce=req.headers['x-agent-nonce'],mac=req.headers['x-agent-mac'];
  for(const [value,expires]of used)if(expires<=clock())used.delete(value);
  const valid=typeof timestamp==='string'&&/^\d{13}$/.test(timestamp)&&Math.abs(clock()-Number(timestamp))<30_000&&typeof nonce==='string'&&/^[a-f0-9]{32}$/.test(nonce)&&typeof mac==='string'&&/^[a-f0-9]{64}$/.test(mac)&&!used.has(nonce)&&used.size<4096&&timingSafeEqual(Buffer.from(mac),Buffer.from(signature(key,req.method,req.url,timestamp,nonce)));
  if(!valid){res.writeHead(401);res.end('{"code":"unauthorized"}');return;}used.set(nonce,clock()+60_000);
  if(req.method!=='GET'||req.url!=='/v1/status'){res.writeHead(404);res.end('{"code":"unsupported_operation"}');return;}
  const disk=statfsSync('/');res.end(JSON.stringify({connected:true,capabilities:['server.status'],os:platform(),release:release(),cpuCount:cpus().length,memoryTotal:totalmem(),memoryAvailable:freemem(),load:loadavg(),uptime:uptime(),diskTotal:disk.blocks*disk.bsize,diskAvailable:disk.bavail*disk.bsize}));
 });
}
export async function agentStatus(socketPath,key,{get=http.get}={}){const timestamp=String(Date.now()),nonce=randomBytes(16).toString('hex');return new Promise((resolve,reject)=>{const request=get({socketPath,path:'/v1/status',headers:{'x-agent-time':timestamp,'x-agent-nonce':nonce,'x-agent-mac':signature(key,'GET','/v1/status',timestamp,nonce)}},response=>{let body='';response.on('data',chunk=>{body+=chunk;if(body.length>16384)request.destroy(new Error('Agent response too large.'));});response.on('end',()=>{try{if(response.statusCode!==200)throw new Error('Agent authorization failed.');resolve(JSON.parse(body));}catch(error){reject(error);}});});request.setTimeout(2500,()=>request.destroy(new Error('Agent unavailable.')));request.on('error',reject);});}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){const config=JSON.parse(readFileSync(process.env.VPS_MANAGER_CONFIG||'/etc/vps-manager/config.json','utf8'));const key=readFileSync(config.agentKey);if(existsSync(config.agentSocket)){if(!lstatSync(config.agentSocket).isSocket())throw new Error('Agent socket path is occupied.');unlinkSync(config.agentSocket);}const server=createAgent(key);server.listen(config.agentSocket,()=>chmodSync(config.agentSocket,0o660));for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>server.close(()=>process.exit(0)));}
