import {createHash,randomBytes} from 'node:crypto';
import {existsSync,mkdirSync,readdirSync,readFileSync,readlinkSync,rmSync,symlinkSync,renameSync,chmodSync,writeFileSync,lstatSync,statSync} from 'node:fs';
import {join,resolve} from 'node:path';

const SLUG=/^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;
const LIMITS={files:400,totalBytes:8*1024*1024,fileBytes:4*1024*1024};
function digest(value){return createHash('sha256').update(value).digest('hex');}
function validateSlug(slug){
 if(typeof slug!=='string'||!SLUG.test(slug))throw new Error('Use a short name of lowercase letters, numbers and dashes, like "portfolio-site".');
 return slug;
}
/** Reject absolute paths, traversal, backslashes, NUL and hidden segments; return a safe relative path. */
function sanitizeEntry(entryPath){
 if(typeof entryPath!=='string'||entryPath.length>200||entryPath.startsWith('/')||entryPath.includes('\\')||entryPath.includes('\0'))throw new Error('Invalid file path in bundle: '+String(entryPath).slice(0,60));
 const segments=entryPath.split('/').filter(segment=>segment!=='');
 if(!segments.length)throw new Error('Invalid file path in bundle.');
 if(segments.some(segment=>segment==='.'||segment==='..'||segment.startsWith('.')))throw new Error('Relative jumps and hidden files are not allowed in bundles: '+String(entryPath).slice(0,60));
 return segments.join('/');
}
function walkSize(directory){
 let bytes=0,count=0;
 const stack=[directory];
 while(stack.length){
  const current=stack.pop();
  for(const entry of readdirSync(current,{withFileTypes:true})){
   const target=join(current,entry.name);
   if(entry.isDirectory())stack.push(target);
   else{bytes+=statSync(target).size;count+=1;}
  }
 }
 return {bytes,count};
}
/**
 * Install a static bundle. Files are validated, staged and moved into
 * releases/<id>, then the "current" symlink is swapped atomically. Existing
 * releases are kept as deployment history.
 */
export function installBundle({appsDirectory,slug,files,now=Date.now,random=id=>randomBytes(id)}={}){
 validateSlug(slug);
 const apps=resolve(appsDirectory);
 if(!existsSync(apps))throw new Error('The application directory is not prepared on this server yet.');
 if(!Array.isArray(files)||!files.length)throw new Error('The bundle has no files.');
 if(files.length>LIMITS.files)throw new Error('Bundles accept at most '+LIMITS.files+' files.');
 let total=0;const decoded=[];
 for(const file of files){
  if(!file||typeof file.path!=='string'||typeof file.content!=='string')throw new Error('Each bundle file needs a path and base64 content.');
  const relative=sanitizeEntry(file.path);
  const content=Buffer.from(file.content,'base64');
  if(content.length>LIMITS.fileBytes)throw new Error('File '+relative+' exceeds the 4 MB per-file limit.');
  total+=content.length;
  if(total>LIMITS.totalBytes)throw new Error('Bundles are limited to 8 MB of application files.');
  decoded.push([relative,content]);
 }
 if(!decoded.some(([relative])=>relative==='index.html'))throw new Error('The bundle needs an index.html at its root.');
 const staging=join(apps,'.staging-'+slug+'-'+random(4).toString('hex'));
 mkdirSync(staging,{mode:0o755});
 try{
  for(const [relative,content] of decoded){
   const target=join(staging,relative);
   mkdirSync(resolve(target,'..'),{recursive:true});
   writeFileSync(target,content,{mode:0o644});chmodSync(target,0o644);
  }
  const releaseId=new Date(now()).toISOString().replace(/\D/g,'').slice(0,14)+'-'+random(3).toString('hex');
  const releases=join(apps,slug,'releases');
  mkdirSync(releases,{recursive:true});chmodSync(releases,0o755);chmodSync(join(apps,slug),0o755);
  const releasePath=join(releases,releaseId);
  renameSync(staging,releasePath);
  const link=join(apps,slug,'.current-'+random(4).toString('hex'));
  symlinkSync(join('releases',releaseId),link);
  renameSync(link,join(apps,slug,'current'));
  return {slug,release:releaseId,url:'/apps/'+slug+'/',files:decoded.length,bytes:total};
 }catch(error){rmSync(staging,{recursive:true,force:true});throw error;}
}
/** List deployed applications with release history; reads only. */
export function listBundles({appsDirectory}={}){
 const apps=resolve(appsDirectory);
 if(!existsSync(apps))return [];
 const deployments=[];
 for(const slug of readdirSync(apps,{withFileTypes:true}).filter(entry=>entry.isDirectory()&&SLUG.test(entry.name)).map(entry=>entry.name).sort()){
  const slugDir=join(apps,slug);
  let current=null;
   try{if(lstatSync(join(slugDir,'current')).isSymbolicLink())current=readlinkSync(join(slugDir,'current'),'utf8').trim().replace(/^releases\//,'');}catch{}
  const releases=[];
  try{
   const entries=[];
   for(const id of readdirSync(join(slugDir,'releases'))){
    const stats=walkSize(join(slugDir,'releases',id));
    entries.push({id,...stats,modified:statSync(join(slugDir,'releases',id)).mtimeMs});
   }
   entries.sort((a,b)=>b.modified-a.modified||b.id.localeCompare(a.id));
   for(const entry of entries){const {modified,...rest}=entry;releases.push({...rest,active:entry.id===current});}
  }catch{}
  deployments.push({slug,url:'/apps/'+slug+'/',current,releaseCount:releases.length,...(releases[0]?{deployedBytes:releases[0].bytes}:{}),releases:releases.slice(0,10)});
 }
 return deployments;
}
export {digest as bundleDigest};
