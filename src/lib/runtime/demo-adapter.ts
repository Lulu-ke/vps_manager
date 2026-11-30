import { flushSync, mount, unmount } from 'svelte';
import Value from '$lib/components/Value.svelte';
import SyntaxMarkup from '$lib/components/SyntaxMarkup.svelte';
import {workspace,type ConsoleController} from './workspace';
import {attrs,routeHref} from './view.js';
import {initialize as config} from '$lib/models/config.js';
import {initialize as zip} from '$lib/models/zip-project.js';
import {initialize as sample} from '$lib/models/sample-project.js';
import {initialize as content} from '$lib/models/file-content.js';
import {initialize as files} from '$lib/models/file-manager.js';
import {initialize as database} from '$lib/models/database-model.js';
import {initialize as domains} from '$lib/models/domain-model.js';
import {initialize as platformModel} from '$lib/models/platform-model.js';
import {initialize as projects} from '$lib/models/project-readiness.js';
import {initialize as code} from '$lib/models/code-language.js';
import {initialize as editor} from '$lib/features/file-editor.js';
import {initialize as explorer} from '$lib/features/file-explorer.js';
import {initialize as credentials} from '$lib/models/key-credentials.js';
import {initialize as operations} from '$lib/models/operations-model.js';
import {initialize as installationModel} from '$lib/models/installation-model.js';
import {initialize as installationUI} from '$lib/features/installation-ui.js';
import {initialize as help} from '$lib/models/help-content.js';
import {initialize as surfaces} from '$lib/features/ui-surfaces.js';
import {initialize as ssh} from '$lib/features/ssh-manager.js';
import {initialize as workflows} from '$lib/features/operations-ui.js';
import {initialize as assistant} from '$lib/features/floating-assistant.js';
import {initialize as application} from '$lib/features/app.js';
import {initialize as serverSync} from '$lib/live/server-sync.js';

/** Browser-only reference adapter. Infrastructure integrations remain explicit mock operations. */
export function createDemoRuntime(options:{serverContext?:{owner:{name:string;email:string}|null;serverIP:string;name:string;signOut?:()=>void}}={}){
 const platform:any={},listeners=new Set<{target:EventTarget;name:string;callback:EventListener;options:any}>(),painted=new Map<Element,any>(),inserted:{anchor:Comment;component:any;parent:Element}[]=[];
 let controller:ConsoleController|null=null,disposed=false,currentView:unknown=null,claim:string|null=null;
 const initial=(globalThis as any)[Symbol.for('console.claim')];if(typeof initial==='string')claim=initial;delete (globalThis as any)[Symbol.for('console.claim')];
 function flush(fn?:()=>void){flushSync(fn);}
 function destroyWithin(node:Element){
  for(const item of [...listeners])if(item.target instanceof Node&&item.target!==node&&node.contains(item.target)){item.target.removeEventListener(item.name,item.callback,item.options);listeners.delete(item);}
  for(const item of [...inserted].reverse())if(node===item.parent||node.contains(item.anchor)){unmount(item.component);item.anchor.remove();inserted.splice(inserted.indexOf(item),1);}
  for(const [target,component] of [...painted].reverse())if(target===node||node.contains(target)){unmount(component);painted.delete(target);}
 }
 function publish(value:unknown){const main=document.querySelector('#main');if(main)destroyWithin(main);currentView=value;flush(()=>workspace.update(s=>({...s,view:value,revision:s.revision+1})));if(options.serverContext){const profile=document.querySelector('#profile-display-name');if(profile)profile.textContent=options.serverContext.owner?.name||'Administrator';}}
 function collectDetached(except:Element|null=null){for(const [target,component]of [...painted])if(target!==except&&!target.isConnected){unmount(component);painted.delete(target);}}
 function paint(node:Element|null,value:unknown){
  if(disposed||!node)return;collectDetached(node);if(node.id==='main'){publish(value);return;}
  destroyWithin(node);node.replaceChildren();const component=mount((node.id==='code-tokens'?SyntaxMarkup:Value) as any,{target:node,props:node.id==='code-tokens'?{markup:String(value??'')}:{value}} as any);painted.set(node,component);flush();
 }
 function insert(node:Element,position:InsertPosition,value:unknown){
  if(node.id==='main'){publish(position==='afterbegin'?[value,currentView]:[currentView,value]);return;}
  const parent=(position==='beforebegin'||position==='afterend'?node.parentElement:node);if(!parent)return;
  const anchor=document.createComment('svelte-region');if(position==='beforebegin')parent.insertBefore(anchor,node);else if(position==='afterend')parent.insertBefore(anchor,node.nextSibling);else if(position==='afterbegin')parent.insertBefore(anchor,parent.firstChild);else parent.append(anchor);
  const component=mount(Value,{target:parent,anchor,props:{value}});inserted.push({anchor,component,parent});flush();
 }
 const routeListeners:EventListener[]=[];
 const locationPort={
  get hash(){const raw=window.location.hash;return '#'+raw.replace(/^#\/?/,'');},
  set hash(value:string){const raw=String(value).replace(/^#/,'');const parsed=platform.PlatformInstallation?.parseFragment('#'+raw);if(parsed?.recognized){claim='#'+raw;window.location.hash='#/setup/claim';}else window.location.hash=routeHref('#'+raw);},
  get pathname(){return window.location.pathname;},get search(){return window.location.search;},get origin(){return window.location.origin;}
 };
 let webtoolsCache:Record<string,string>|null=null;
 async function refreshWebtools(){try{const answer=await fetch('/api/databases',{credentials:'same-origin'});if(answer.status===200)webtoolsCache=(await answer.json())?.webtools||{};}catch{/* offline or not signed in — engine defaults still apply */}}
 const host:any={location:locationPort,paint,insert,releaseModal(node:Element){destroyWithin(node);node.replaceChildren();},
  listen(target:EventTarget,name:string,callback:EventListener,options?:any){if(target===window&&name==='hashchange'){routeListeners.push(callback);return;}const opts=name==='submit'?{...(options||{}),capture:true}:options;target.addEventListener(name,callback,opts);listeners.add({target,name,callback,options:opts});},
  takeClaim(){if(!claim)return null;const raw=claim;claim=null;return platform.PlatformInstallation.parseFragment(raw);},
  databaseIdFrom(extra:string){return attrs(extra)['data-id']||'';},
  openDatabaseTool(id:string, engine?:string){
    const live = !!(platform as any).ServerSync?.live?.();
    if (live) {
      const ip = (platform as any).PlatformConfig?.setupServerIP || location.hostname;
      const tools = webtoolsCache || {};
      const url = engine==='PostgreSQL' ? (tools.pgadmin||tools.adminer||'https://'+ip+':8407/') : (tools.phpmyadmin||'https://'+ip+':8406/');
      window.open(url,'_blank','noopener,noreferrer');
      void refreshWebtools();
      return;
    }
    window.open(routeHref('#database-tools/'+encodeURIComponent(id)),'_blank','noopener,noreferrer');
  }
 };
 for(const initialize of [config,zip,sample,content,files,database,domains,platformModel,projects,code,editor,explorer,credentials,operations,installationModel,installationUI,help,surfaces,ssh,workflows,assistant,serverSync]){initialize(platform,{...host,serverLive:!!options.serverContext});if(initialize===config&&options.serverContext)platform.PlatformConfig=Object.freeze({...platform.PlatformConfig,name:options.serverContext.name,storageKey:'vps-manager-preview-v1@'+options.serverContext.serverIP,contentDatabase:'vps-manager-preview-content',setupServerIP:options.serverContext.serverIP,liveSession:{ownerName:options.serverContext.owner?.name||'Administrator',email:options.serverContext.owner?.email||'',serverName:options.serverContext.name,signOut:options.serverContext.signOut}});}
 controller=application(platform,host) as ConsoleController;
 (window as any).__vpsOpenDatabaseTool=(id:string, engine?:string)=>host.openDatabaseTool(id, engine);
 void refreshWebtools();
 flush(()=>workspace.update(s=>({...s,controller,ready:true})));
 return {
  controller,platform,
  routeChanged(){if(disposed)return;for(const callback of routeListeners)callback(new Event('hashchange'));},
  navigate(path:string){locationPort.hash=path;},
  dispose(){disposed=true;for(const item of listeners)item.target.removeEventListener(item.name,item.callback,item.options);listeners.clear();controller?.fileEditor.release();controller?.workflows.reset();for(const [node]of [...painted])destroyWithin(node);for(const item of inserted){unmount(item.component);item.anchor.remove();}painted.clear();inserted.length=0;workspace.set({controller:null,view:null,revision:0,ready:false});}
 };
}
