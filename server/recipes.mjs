import {digest} from './store.mjs';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
const LIMITS={files:600,totalBytes:48*1024*1024,fileBytes:12*1024*1024};
export const FRAMEWORKS=['static','node','next','python','php','docker'];
/** Validate an uploaded source set and detect its layout without executing anything. */
export function inspectSources(files){
 if(!Array.isArray(files)||!files.length)throw new Error('The bundle has no files.');
 if(files.length>LIMITS.files)throw new Error('Bundles accept at most '+LIMITS.files+' files.');
 let total=0;
 const map={};
 for(const file of files){
  if(typeof file.path!=='string'||typeof file.content!=='string')throw new Error('Each source file needs a path and base64 content.');
  const segments=file.path.split('/').filter(part=>part!==''&&part!=='.');
  if(!segments.length||file.path.startsWith('/')||file.path.includes('\\')||file.path.includes('\0')||segments.some(part=>part==='..'||part.startsWith('.')))throw new Error('Unsafe file path: '+String(file.path).slice(0,60));
  const content=Buffer.from(file.content,'base64');
  if(content.length>LIMITS.fileBytes)throw new Error('File '+file.path+' exceeds the per-file limit.');
  total+=content.length;
  if(total>LIMITS.totalBytes)throw new Error('Sources exceed the 48 MB limit.');
  map[segments.join('/')]=content;
 }
 const root=map['package.json']?JSON.parse(safeJson(map['package.json'])):null;
 let layout='unknown';
 if(map['package.json']&&root)layout=root.dependencies?.next?'next':'node';
 else if(map['requirements.txt']||map['main.py']||map['app.py'])layout='python';
 else if(map['index.php']||Object.keys(map).some(name=>name.endsWith('.php')))layout='php';
 else if(map['Dockerfile'])layout='docker';
 else if(map['index.html'])layout='static';
 return {files:map,packageJson:root,layout,totalBytes:total,sourceDigest:digest(Buffer.from(Object.keys(map).sort().map(name=>name+':'+digest(map[name])).join('\n')))};
}
function safeJson(buffer){try{return buffer.toString('utf8');}catch{throw new Error('package.json is unreadable.');}}
/**
 * Build a fixed, argument-array recipe for the detected layout. Uploaded build
 * and start commands run later as the dedicated non-root application user, in
 * the application sandbox — never inside the control process.
 */
/** Detect a layout from an extracted directory on disk (no execution). */
export function detectFromDirectory(directory){
 const names=new Set();
 try{for(const entry of readdirSync(directory,{withFileTypes:true}))if(entry.isFile())names.add(entry.name);}catch{}
 let packageJson=null;
 if(names.has('package.json')){try{packageJson=JSON.parse(readFileSync(join(directory,'package.json'),'utf8'));}catch{packageJson=null;}}
 let layout='unknown';
 if(packageJson)layout=packageJson.dependencies&&packageJson.dependencies.next?'next':'node';
 else if(names.has('requirements.txt')||names.has('main.py')||names.has('app.py'))layout='python';
 else if(names.has('index.php')||[...names].some(name=>name.endsWith('.php')))layout='php';
 else if(names.has('Dockerfile'))layout='docker';
 else if(names.has('index.html'))layout='static';
 return {layout,packageJson,hasRequirements:names.has('requirements.txt')};
}
export function planRecipe({framework,layout,packageJson,startCmd,buildCmd,healthPath,hasRequirements=false}={}){
 const chosen=FRAMEWORKS.includes(framework)?framework:layout;
 if(!FRAMEWORKS.includes(chosen))throw new Error('Could not detect a supported framework. Add a package.json, requirements.txt, Dockerfile or index.html, or choose a framework.');
 const steps=[];
 let execStart=null,kind='static',health=healthPath&&typeof healthPath==='string'&&healthPath.startsWith('/')&&healthPath.length<200?healthPath:'/';
 if(chosen==='static'){kind='static';if(!layout||layout==='unknown')throw new Error('A static site needs an index.html.');}
 else if(chosen==='node'||chosen==='next'){
  kind='process';
  if(!packageJson)throw new Error('A '+chosen+' application needs a package.json.');
  const scripts=packageJson.scripts||{};
  if(chosen==='next'&&!(packageJson.dependencies?.next))throw new Error('The package.json does not declare next.');
  if(buildCmd&&typeof buildCmd==='string'&&buildCmd.length<500)steps.push({command:'sh',args:['-lc',buildCmd]});
  else steps.push({command:'npm',args:['install','--no-audit','--no-fund']});
  if(chosen==='next'||scripts.build)steps.push({command:'npm',args:['run','build']});
  if(typeof startCmd==='string'&&startCmd.length>0&&startCmd.length<500)execStart='/bin/sh -lc '+JSON.stringify(startCmd);
  else if(typeof scripts.start==='string'&&scripts.start.trim())execStart='/bin/sh -lc '+JSON.stringify(scripts.start.trim());
  else if(packageJson.main&&/^[\w./-]+$/.test(packageJson.main))execStart='/opt/vps-manager/node/bin/node '+packageJson.main;
  else throw new Error('Define a start command or a "start" script in package.json.');
 }
 else if(chosen==='python'){
  kind='process';
  if(hasRequirements){
   steps.push({command:'python3',args:['-m','venv','.venv']});
   steps.push({command:'.venv/bin/pip',args:['install','--disable-pip-version-check','--no-compile','-r','requirements.txt']});
  }
  if(typeof startCmd==='string'&&startCmd.length>0&&startCmd.length<500)execStart='/bin/sh -lc '+JSON.stringify(startCmd);
  else execStart='.venv/bin/python main.py';
 }
 else if(chosen==='php'){
  kind='process';
  if(typeof startCmd==='string'&&startCmd.length>0&&startCmd.length<500)execStart='/bin/sh -lc '+JSON.stringify(startCmd);
  else execStart='/bin/sh -lc '+JSON.stringify('/usr/bin/php -S 127.0.0.1:$PORT -t .');
 }
 else if(chosen==='docker'){kind='process';throw new Error('Docker deployments need the Docker engine on the host; install it and re-run the platform installer to enable this recipe.');}
 return {framework:chosen,kind,steps,execStart,healthPath:health};
}
