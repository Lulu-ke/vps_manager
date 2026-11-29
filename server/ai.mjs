// AI provider hub: one place to manage LLM providers and API keys.
// Keys live in the secrets store and are never returned to clients —
// GET responses carry only a masked hint (last four characters).
const CATALOG=[
 {id:'deepseek',label:'DeepSeek',apiStyle:'openai',baseUrl:'https://api.deepseek.com',models:['deepseek-chat','deepseek-reasoner'],keyPattern:'sk-…'},
 {id:'openai',label:'ChatGPT / OpenAI',apiStyle:'openai',baseUrl:'https://api.openai.com/v1',models:['gpt-4o-mini','gpt-4o','gpt-4.1-mini','o4-mini'],keyPattern:'sk-…'},
 {id:'gemini',label:'Google Gemini',apiStyle:'gemini',baseUrl:'https://generativelanguage.googleapis.com/v1beta',models:['gemini-2.0-flash','gemini-2.5-flash','gemini-2.5-pro'],keyPattern:'AIza…'},
 {id:'anthropic',label:'Anthropic Claude',apiStyle:'anthropic',baseUrl:'https://api.anthropic.com/v1',models:['claude-3-5-haiku-latest','claude-sonnet-4-5'],keyPattern:'sk-ant-…'},
 {id:'custom',label:'OpenAI-compatible (custom)',apiStyle:'openai',baseUrl:'',models:[],keyPattern:'…'}
];
const SECRET_KEY='ai.providers';

export function aiCatalog(){return CATALOG.map(({id,label,apiStyle,baseUrl,models,keyPattern})=>({id,label,apiStyle,baseUrl,models,keyPattern}));}

function normalize(raw){
 const state={providers:{},active:null};
 const saved=(raw&&typeof raw==='object'&&raw.providers)||{};
 for(const entry of CATALOG){
  const value=saved[entry.id]||{};
  state.providers[entry.id]={
   enabled:value.enabled===true,
   model:typeof value.model==='string'&&value.model?value.model:(entry.models[0]||''),
   baseUrl:typeof value.baseUrl==='string'?value.baseUrl:entry.baseUrl,
   key:typeof value.key==='string'&&value.key?value.key:null
  };
 }
 const active=typeof raw?.active==='string'&&state.providers[raw.active]?raw.active:null;
 state.active=active&&state.providers[active].enabled&&state.providers[active].key?active:null;
 return state;
}

export function aiState(store){
 let raw=null;try{raw=JSON.parse(store.getSecret(SECRET_KEY)||'null');}catch{raw=null;}
 const state=normalize(raw);
 const providers={};
 for(const [id,value] of Object.entries(state.providers)){
  providers[id]={enabled:value.enabled,model:value.model,baseUrl:value.baseUrl,hasKey:!!value.key,keyHint:value.key?value.key.slice(-4):null};
 }
 return {providers,active:state.active,catalog:aiCatalog()};
}

export function aiSaveProviders(store,values){
 const current=normalize(safeParse(store));
 const saved=(values&&typeof values==='object'&&values.providers)||{};
 for(const entry of CATALOG){
  const incoming=saved[entry.id];
  if(!incoming||typeof incoming!=='object')continue;
  const target=current.providers[entry.id];
  target.enabled=incoming.enabled===true;
  if(typeof incoming.model==='string'&&incoming.model.trim())target.model=incoming.model.trim().slice(0,120);
  if(typeof incoming.baseUrl==='string')target.baseUrl=incoming.baseUrl.trim().slice(0,300)||entry.baseUrl;
  const apiKey=incoming.apiKey;
  if(apiKey==='__clear__')target.key=null;
  else if(typeof apiKey==='string'&&apiKey.trim())target.key=apiKey.trim().slice(0,400);
  if(!target.enabled)target.enabled=false;
 }
 let active=typeof values?.active==='string'&&current.providers[values.active]?values.active:current.active;
 if(active&&(!current.providers[active].enabled||!current.providers[active].key))active=null;
 if(!active){
  const first=CATALOG.map(entry=>entry.id).find(id=>current.providers[id].enabled&&current.providers[id].key);
  active=first||null;
 }
 current.active=active;
 store.setSecret(SECRET_KEY,JSON.stringify(current));
 return aiState(store);
}

function safeParse(store){try{return JSON.parse(store.getSecret(SECRET_KEY)||'null');}catch{return null;}}

function activeProvider(store){
 const state=normalize(safeParse(store));
 if(!state.active)return null;
 return {id:state.active,...state.providers[state.active]};
}

async function withTimeout(fetchImpl,url,options,ms=12_000){
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),ms);
 try{return await fetchImpl(url,{...options,signal:controller.signal});}
 finally{clearTimeout(timer);}
}

export async function aiComplete(store,{messages,maxTokens=600},fetchImpl=fetch){
 const provider=activeProvider(store);
 if(!provider)throw new Error('No AI provider is active. Add an API key under Settings → AI models.');
 return completeWith(provider,messages,maxTokens,fetchImpl);
}

async function completeWith(provider,messages,maxTokens,fetchImpl){
 const model=provider.model||'';
 const system='You are the Portside assistant. You help the owner run their VPS: applications, domains, mail, databases, files, backups and security. Be concise and practical.';
 if(provider.apiStyle==='gemini'){
  const base=(provider.baseUrl||'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/,'');
  const response=await withTimeout(fetchImpl,base+'/models/'+encodeURIComponent(model)+':generateContent?key='+encodeURIComponent(provider.key),{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({systemInstruction:{parts:[{text:system}]},contents:messages.map(item=>({role:item.role==='assistant'?'model':'user',parts:[{text:item.content}]})),generationConfig:{maxOutputTokens:maxTokens,temperature:0.4}})
  });
  const payload=await response.json().catch(()=>null);
  if(!response.ok)throw new Error('The provider rejected the request ('+response.status+(payload?.error?.message?': '+payload.error.message:'')+').');
  const parts=payload?.candidates?.[0]?.content?.parts||[];
  const text=parts.map(part=>part.text||'').join('').trim();
  if(!text)throw new Error('The provider returned an empty answer.');
  return {text,model,provider:provider.id};
 }
 if(provider.apiStyle==='anthropic'){
  const base=(provider.baseUrl||'https://api.anthropic.com/v1').replace(/\/$/,'');
  const response=await withTimeout(fetchImpl,base+'/messages',{
   method:'POST',headers:{'content-type':'application/json','x-api-key':provider.key,'anthropic-version':'2023-06-01'},
   body:JSON.stringify({model,max_tokens:maxTokens,system,messages:messages.map(item=>({role:item.role,content:item.content}))})
  });
  const payload=await response.json().catch(()=>null);
  if(!response.ok)throw new Error('The provider rejected the request ('+response.status+(payload?.error?.message?': '+payload.error.message:'')+').');
  const text=(payload?.content||[]).map(block=>block.text||'').join('').trim();
  if(!text)throw new Error('The provider returned an empty answer.');
  return {text,model,provider:provider.id};
 }
 // OpenAI-compatible (DeepSeek, OpenAI, custom).
 const base=(provider.baseUrl||'https://api.deepseek.com').replace(/\/$/,'');
 const url=base.endsWith('/v1')||base.includes('/v1/')?base+'/chat/completions':base+'/v1/chat/completions';
 const response=await withTimeout(fetchImpl,url,{
  method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+provider.key},
  body:JSON.stringify({model,messages:[{role:'system',content:system},...messages.map(item=>({role:item.role,content:item.content}))],max_tokens:maxTokens,temperature:0.4})
 });
 const payload=await response.json().catch(()=>null);
 if(!response.ok)throw new Error('The provider rejected the request ('+response.status+(payload?.error?.message?': '+payload.error.message:'')+').');
 const text=(payload?.choices?.[0]?.message?.content||'').trim();
 if(!text)throw new Error('The provider returned an empty answer.');
 return {text,model,provider:provider.id};
}

export async function aiTest(store,providerId,fetchImpl=fetch){
 const started=Date.now();
 const state=normalize(safeParse(store));
 const provider=providerId&&state.providers[providerId]?{id:providerId,...state.providers[providerId]}:null;
 if(!provider)throw new Error('Unknown provider.');
 if(!provider.enabled)throw new Error('Enable this provider first.');
 if(!provider.key)throw new Error('Add the API key first, save, then test.');
 try{
  const result=await completeWith(provider,[{role:'user',content:'Reply with the single word: OK'}],20,fetchImpl);
  return {ok:true,latencyMs:Date.now()-started,model:result.model,provider:provider.id,sample:result.text.slice(0,80)};
 }catch(error){
  return {ok:false,latencyMs:Date.now()-started,provider:provider.id,error:error.message};
 }
}
