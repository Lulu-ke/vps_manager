import {writable} from 'svelte/store';
export const isServer=import.meta.env.VITE_CONSOLE_MODE==='server';
export interface Address{mode:'ip'|'domain';serverIP:string;activeURL:string;requestedDomain:string|null;verification:string;problem?:string|null}
export interface Session{mfaPending?:boolean;recovery?:{resetMfa:boolean;mfaRequired:boolean}|null;authenticated:boolean;setup:boolean;csrfToken:string|null;owner:{name:string;email:string}|null;ready:boolean;serverIP:string;name:string;address:Address|null}
export const serverSession=writable<Session|null>(null);
let csrf:string|null=null;
export async function api<T=any>(path:string,method='GET',values?:unknown,options:{signal?:AbortSignal}={}):Promise<T>{const response=await fetch(path,{...options,method,credentials:'same-origin',cache:'no-store',headers:{...(method==='GET'?{}:{'Content-Type':'application/json'}),...(csrf?{'X-CSRF-Token':csrf}:{})},...(values===undefined?{}:{body:JSON.stringify(values)})});const data=await response.json().catch(()=>({message:'The server returned an unexpected response.'}));if(!response.ok){if(response.status===401)window.dispatchEvent(new Event('server-session-expired'));throw new Error(data.message||'The request failed.');}if(data.csrfToken)csrf=data.csrfToken;return data;}
export async function refreshSession(){const session=await api<Session>('/api/auth/session');csrf=session.csrfToken;serverSession.set(session);return session;}
export async function logout(){await api('/api/auth/logout','POST',{});csrf=null;serverSession.set(null);location.reload();}
