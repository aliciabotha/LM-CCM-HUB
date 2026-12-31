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
 if(nodes.length)loadHeaders();
 for(const node of nodes){const id=node.dataset.creatorPhoto;const saved=headerMap.get(id)?.photo_jpeg;if(saved&&headerOwner===user){paint(node,saved);continue}if(headerTask)continue;if(!UUID.test(id))continue;const entry=cache.get(id);if(entry&&entry.until>now){paint(node,entry.url);continue}if(entry&&entry.until<=now)paint(node,null);if(!pending.has(id))missing.add(id)}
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

import {currentRole,readProfileHeaders,patchProfileHeader} from './supabase-historical.js';
const headerMap=new Map();let headerOwner='',headerTask=null,headerError=false,headerTime=0;
function resetHeaders(){headerMap.clear();headerOwner='';headerTask=null;headerError=false;headerTime=0}
function loadHeaders(){
 const uid=currentUserId();if(!uid||!signedIn())return;if(headerOwner!==uid){resetHeaders();headerOwner=uid}
 if(headerTask||headerError||Date.now()-headerTime<120000)return;
 const task=readProfileHeaders();headerTask=task;task.then(rows=>{if(task!==headerTask||currentUserId()!==uid)return;headerMap.clear();for(const r of rows)headerMap.set(r.creator_id,r);headerTime=Date.now()}).catch(()=>{if(task===headerTask)headerError=true}).finally(()=>{if(task===headerTask){headerTask=null;redrawHeaders();schedule()}});
}
const profileFields=[['name','Account name',100],['handle','Username',100],['platform','Platform',50],['connection','Connection',55],['profile_status','Status',55],['watch_label','Watch label',40],['ccm','Profile CCM',100],['content_manager','Content manager',100],['joined_on','Joined','date'],['subscription_price','Monthly subscription (USD)','number'],['model','Team · Model',100]];
function redrawHeaders(){document.querySelectorAll('[data-hub-profile]').forEach(el=>{el.innerHTML=profileBody(el.dataset.hubProfile,el.dataset.hubName)})}
function profileBody(id,name){
 const row=headerMap.get(id);if(!row)return '<h2>'+esc(name)+'</h2><p class="muted">'+(headerError?'Header unavailable. <button data-header-refresh>Retry</button>':headerTime?'No main profile details on file.':'Loading profile…')+'</p>';
 const label=(caption,value)=>'<div style="min-width:0;overflow-wrap:anywhere"><small class="muted">'+caption+'</small><div style="font-weight:600;margin-top:3px">'+esc(value||'—')+'</div></div>';
 const joined=row.joined_on?new Date(row.joined_on+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}):'';
 const price=row.subscription_price==null?'':Number(row.subscription_price)===0?'Free':'$'+Number(row.subscription_price).toFixed(2)+' / month';
 const missing=[...headerMap.values()].filter(x=>!x.photo_jpeg).length;
 const tags=[[row.connection,'gray'],[row.profile_status,row.profile_status==='Active'?'green':'gray'],[row.watch_label,'amber']].filter(x=>x[0]).map(([v,t])=>'<span class="badge '+t+'">'+esc(v)+'</span>').join(' ');
 return '<div style="display:flex;gap:14px;align-items:flex-start;flex-wrap:wrap">'+creatorPhoto(id,row.name,68)+'<div style="flex:1 1 240px;min-width:0"><div class="inline" style="flex-wrap:wrap;gap:8px"><h1 style="font-size:21px;margin:0;overflow-wrap:anywhere">'+esc(row.name)+'</h1>'+tags+'</div><div class="muted" style="margin-top:5px">'+esc([row.handle?'@'+row.handle.replace(/^@/,''):'',row.platform==='onlyfans'?'OnlyFans':row.platform].filter(Boolean).join(' · '))+'</div></div>'+(currentRole()==='admin'?'<button type="button" class="small" data-header-edit="'+esc(id)+'">Edit header</button>':'')+'</div><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,145px),1fr));gap:14px;margin:18px 0">'+label('CCM',row.ccm)+label('Content manager',row.content_manager)+label('Joined',joined)+label('Subscription',price)+'</div><div style="border-top:1px solid var(--line);padding-top:12px;display:flex;align-items:center;flex-wrap:wrap;gap:12px"><strong class="muted" style="font-size:11px;letter-spacing:1px">TEAM</strong><span>Model &nbsp;<b>'+esc(row.model||'—')+'</b></span><small class="muted" style="margin-left:auto">'+(currentRole()==='admin'&&missing?'<button type="button" class="small" data-copy-missing>Copy missing FIN photos ('+missing+')</button> ':'')+(row.updated_at?'Hub copy · Updated '+esc(new Date(row.updated_at).toLocaleDateString('en-GB')):'Hub copy')+'</small></div>';
}
export function mainProfileHeader(c,back){if(!c||!signedIn())return back;loadHeaders();return '<div class="inline" style="justify-content:space-between;margin-bottom:10px"><strong>Creator 360 · '+esc(c.display_name)+'</strong>'+back+'</div><section class="panel" style="padding:0;overflow:hidden;margin-bottom:16px"><div style="height:52px;background:linear-gradient(108deg,#162a47,#203c62 55%,#18565e)"></div><div style="padding:16px 20px" data-hub-profile="'+esc(c.id)+'" data-hub-name="'+esc(c.display_name)+'">'+profileBody(c.id,c.display_name)+'</div></section>'}
async function thumbnail(file){if(!file||!file.type.startsWith('image/')||file.size>12000000)throw Error('Choose an image under 12 MB.');const img=await createImageBitmap(file),canvas=document.createElement('canvas');canvas.width=canvas.height=224;const side=Math.min(img.width,img.height);canvas.getContext('2d').drawImage(img,(img.width-side)/2,(img.height-side)/2,side,side,0,0,224,224);img.close();return canvas.toDataURL('image/jpeg',0.86)}
function editProfileHeader(row){
 const dlg=document.createElement('dialog');dlg.style.cssText='width:min(650px,94vw);max-height:90vh;overflow:auto;background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:16px;padding:22px';
 dlg.innerHTML='<form><h2>Edit Hub header</h2><p class="muted">These fields are for display only. Changes stay in the Hub and do not change FIN, creator assignments or billing.</p><div class="fieldgrid">'+profileFields.map(([key,title,type])=>'<label>'+title+'<input name="'+key+'" value="'+esc(row[key]??'')+'" '+(type==='date'?'type="date"':type==='number'?'type="number" step="0.01" min="0"':'maxlength="'+type+'"')+(key==='name'?' required':'')+'></label>').join('')+'</div><label>Replace Hub photo<input type="file" name="picture" accept="image/png,image/jpeg,image/webp"></label><p role="status"></p><div class="actions"><button type="button" data-dismiss>Cancel</button><button class="primary" type="submit">Save header</button></div></form>';
 document.body.append(dlg);dlg.onclose=()=>dlg.remove();dlg.querySelector('[data-dismiss]').onclick=()=>dlg.close();const f=dlg.querySelector('form');f.onsubmit=async e=>{e.preventDefault();const status=f.querySelector('[role=status]'),btn=f.querySelector('[type=submit]');btn.disabled=true;try{const patch={};for(const [key] of profileFields){const value=f.elements.namedItem(key).value.trim();patch[key]=value||null}if(!patch.name)throw Error('Enter an account name.');const photo=f.elements.picture.files[0];if(photo)patch.photo_jpeg=await thumbnail(photo);const out=await patchProfileHeader(row.creator_id,row.revision,patch);if(headerOwner===currentUserId()){headerMap.set(row.creator_id,out);redrawHeaders();schedule()}dlg.close()}catch(err){status.textContent=err.message;btn.disabled=false}};dlg.showModal();
}
if(typeof document!=='undefined'){
 document.addEventListener('ccm-signedout',resetHeaders);
 document.addEventListener('click',e=>{if(e.target.closest('[data-header-refresh]')){resetHeaders();loadHeaders();return}const b=e.target.closest('[data-header-edit]');if(b&&currentRole()==='admin'&&headerMap.has(b.dataset.headerEdit))editProfileHeader(headerMap.get(b.dataset.headerEdit))});
}

async function saveHeaderPhotos(button){
 const uid=currentUserId(),rows=[...headerMap.values()].filter(x=>!x.photo_jpeg);button.disabled=true;
 try{const response=await loadCreatorPhotos(rows.map(r=>r.creator_id));const urls=new Map((response.photos||[]).map(x=>[x.creator_id,validUrl(x.url)]));let done=0;
 const process=async()=>{while(rows.length&&uid===currentUserId()&&currentRole()==='admin'){
  const r=rows.shift(),url=urls.get(r.creator_id);if(!url)continue;
  try{const res=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal:AbortSignal.timeout(15000)});if(!res.ok)continue;const photo_jpeg=await thumbnail(await res.blob());if(uid!==currentUserId())return;
   const updated=await patchProfileHeader(r.creator_id,r.revision,{photo_jpeg});if(uid!==currentUserId())return;headerMap.set(r.creator_id,updated);done++;button.textContent='Copied '+done+' photos…';}catch{}
 }};
 await Promise.all([process(),process(),process(),process()]);redrawHeaders();schedule();
 }catch{button.disabled=false;button.textContent='Retry photo copy'}
}
if(typeof document!=='undefined')document.addEventListener('click',e=>{const b=e.target.closest('[data-copy-missing]');if(b&&currentRole()==='admin'&&!b.disabled)saveHeaderPhotos(b)});
