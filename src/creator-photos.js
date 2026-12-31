import {signedIn,currentUserId,loadCreatorPhotos} from './supabase-historical.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cache=new Map(),pending=new Set();let generation=0,owner=null,scheduled=false;
export function creatorPhoto(id,name,size=32){
 const label=String(name||'Creator'),initials=label.trim().split(/\s+/).slice(0,2).map(s=>s[0]||'').join('').toUpperCase()||'C';
 const n=size===68?68:32;
 return '<span '+(UUID.test(String(id))?'data-creator-photo="'+esc(id)+'" ':'')+'style="width:'+n+'px;height:'+n+'px;flex:0 0 '+n+'px;display:inline-flex;align-items:center;justify-content:center;border-radius:50%;background:#596779;color:#fff;position:relative;overflow:hidden;vertical-align:middle;margin-right:8px;font-size:'+(n===68?24:12)+'px;font-weight:600" role="img" aria-label="'+esc(label)+' profile picture"><span aria-hidden="true">'+esc(initials)+'</span></span>';
}
function validUrl(raw){try{let u=new URL(raw);return u.origin==='https://psqbkhbtajekelgscgis.supabase.co'&&u.pathname.startsWith('/storage/v1/object/sign/creator-photos/')?u.href:null}catch{return null}}
function paint(el,url){const current=el.querySelector('img');if(!url){if(current)current.remove();return}if(current?.src===url)return;if(current)current.remove();const img=document.createElement('img');img.alt='';img.referrerPolicy='no-referrer';img.loading='lazy';img.decoding='async';img.style.cssText='position:absolute;inset:0;width:100%;height:100%;object-fit:cover';img.onerror=()=>{img.remove();const id=el.dataset.creatorPhoto;const entry=cache.get(id);if(entry?.url===url)cache.set(id,{url:null,until:Date.now()+60000})};img.src=url;el.append(img)}
function clear(){generation++;cache.clear();pending.clear();owner=null;for(const el of document.querySelectorAll('[data-creator-photo]'))paint(el,null)}
async function hydrate(){
 scheduled=false;
 if(!signedIn()){if(owner!==null)clear();return}
 const user=currentUserId();if(owner!==user){clear();owner=user}
 const nodes=[...document.querySelectorAll('[data-creator-photo]')],now=Date.now(),missing=new Set();
 for(const node of nodes){const id=node.dataset.creatorPhoto;if(!UUID.test(id))continue;const entry=cache.get(id);if(entry&&entry.until>now){paint(node,entry.url);continue}if(entry&&entry.until<=now)paint(node,null);if(!pending.has(id))missing.add(id)}
 const ids=[...missing].slice(0,50);if(!ids.length)return;ids.forEach(id=>pending.add(id));const g=generation;
 try{const body=await loadCreatorPhotos(ids);if(g!==generation||!signedIn()||owner!==currentUserId())return;const urls=new Map((Array.isArray(body?.photos)?body.photos:[]).filter(x=>ids.includes(x.creator_id)).map(x=>[x.creator_id,validUrl(x.url)]));for(const id of ids){const url=urls.get(id)||null;cache.set(id,{url,until:Date.now()+(url?240000:60000)})}}
 catch{if(g===generation)for(const id of ids)cache.set(id,{url:null,until:Date.now()+30000})}
 finally{if(g===generation){ids.forEach(id=>pending.delete(id));schedule()}}
}
function schedule(){if(scheduled)return;scheduled=true;queueMicrotask(hydrate)}
if(typeof document!=='undefined'&&typeof MutationObserver!=='undefined'){
 const start=()=>{new MutationObserver(schedule).observe(document.body,{childList:true,subtree:true});schedule()};
 if(document.body)start();else document.addEventListener('DOMContentLoaded',start,{once:true});
 document.addEventListener('ccm-signedout',clear);document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule()});setInterval(()=>{if(!document.hidden)schedule()},30000);
}
