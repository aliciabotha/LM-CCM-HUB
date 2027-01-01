import {revenuePanel,aggregate as reportAggregate,growth as reportGrowth} from './revenue-performance.js';
import {signedIn,currentRole,currentDisplayName} from './supabase-historical.js';
import {createHistorical} from './historical.js';
import {createCreatorMaster} from './creator-master.js';
import {createSocialIntelligence} from './social-intelligence.js';
import {departments,templates,statuses,priorities,priorityInfo,ccms,owners,impacts,iso,dateVal,fmt,hours,isOverdue,sla,repository} from './data.js';
import {createLinkHealth} from './link-health.js';
import {requestFields,dateKey,migrateOperations,duplicateTickets,dependencyIssues,scopeTickets,capacityFor,activeHandover,isCycle} from './operations.js';
import {createLiveTicketing} from './ticketing.js';
import {createLinkHealthLive} from './link-health-live.js';
import {createCollectionLive} from './collection-live.js';
import {createInflowwLive} from './infloww-live.js';
import {createSocialLive} from './social-live.js';
import {createRevenueLive} from './revenue-live.js';
import {createPpvLive} from './ppv-live.js';
import {createModelCalendarLive,calendarName as reportCalendarKey} from './model-calendar-live.js';
import {createPpvScripts} from './ppv-scripts.js';
let db=migrateOperations(repository.load()), page=localStorage.getItem("ccm-page")||"overview", actor=localStorage.getItem("ccm-actor")||"Sarah Morgan", role=localStorage.getItem("ccm-role")||"CCM",theme=localStorage.getItem("ccm-theme")||"light", filters={},sort={key:"due",asc:true}, marketingView="Creator",marketStart="2026-12-01",marketEnd="2026-12-31",expanded=new Set(),detailId=null,creatorId=null,detailTab="Overview",bootPage=true,explicitPage=false;
const app=document.querySelector("#app"),modal=document.querySelector("#modal"),esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])),cname=id=>db.creators.find(c=>c.id==id)?.name||"Unknown",persist=()=>{try{repository.save(db)}catch{toast("Storage limit reached. Export your data before refreshing.")}},openTickets=()=>db.tickets.filter(t=>t.status!=="Completed"),actorOptions=()=>[...ccms,...Object.values(owners),"Management","Administrator","Creator portal"],safeURL=s=>/^https?:\/\//i.test(s)?esc(s):"#";
const icons={Overview:"M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",Tickets:"M4 5h16v14H4z M8 9h8 M8 13h8",Creators:"M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21v-2a8 8 0 0 1 16 0v2",Departments:"M4 21V5h16v16 M8 9h2 M14 9h2 M8 13h2 M14 13h2 M10 21v-4h4v4",Marketing:"M4 11h5l10-5v12l-10-5H4z M8 14l2 7","Link Health":"M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-2 2 M14 11a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l2-2",Content:"M4 4h16v16H4z M4 15l5-5 4 4 3-3 4 4",Approvals:"M5 12l4 4L19 6 M4 4h16v16H4z",Handovers:"M3 8h17l-4-4 M21 16H4l4 4",Reports:"M4 20V4 M4 20h16 M8 16v-5 M13 16V7 M18 16V3",Settings:"M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M5 19l2-2 M17 7l2-2"};
const icon=(name)=>'<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+(icons[name]||icons.Tickets)+'"/></svg>';
const badge=(s)=>'<span class="badge '+(["Critical","Blocked","Overdue","Needs review"].includes(s)?"red":["Completed","Active","Approved","Published"].includes(s)?"green":["High","Ready for Review","Waiting on Creator","Waiting on Department"].includes(s)?"amber":["Low","New","Draft"].includes(s)?"gray":"")+'">'+esc(s)+'</span>';
const opt=(arr,val)=>arr.map(x=>'<option value="'+esc(typeof x==="object"?x.value:x)+'" '+(String(typeof x==="object"?x.value:x)===String(val)?"selected":"")+'>'+esc(typeof x==="object"?x.label:x)+'</option>').join("");
const select=(n,arr,val,attrs="")=>'<select name="'+n+'" '+attrs+'>'+opt(arr,val)+'</select>';
const input=(n,v="",type="text",attrs="")=>'<input name="'+n+'" type="'+type+'" value="'+esc(v)+'" '+attrs+'>';
const label=(s,html,cls="")=>'<label class="'+cls+'">'+s+html+'</label>';
const area=(n,v="",attrs="")=>'<textarea name="'+n+'" '+attrs+'>'+esc(v)+'</textarea>';
const head=(title,sub,actions="")=>'<div class="header"><div><h1>'+esc(title)+'</h1><p>'+esc(sub)+'</p></div><div class="actions">'+actions+'</div></div>';
const btn=(txt,action,cls="")=>'<button class="'+cls+'" '+action+'>'+txt+'</button>';
const kpi=(label,value,sub,i="")=>'<div class="kpi"><div class="cap">'+label+'<span>'+i+'</span></div><div class="value">'+value+'</div><small>'+sub+'</small></div>';
const table=(headers,rows=[])=>'<div class="tablewrap"><table><thead><tr>'+headers.map(x=>'<th>'+x+'</th>').join("")+'</tr></thead><tbody>'+rows.join("")+'</tbody></table>'+(!rows.length?'<div class="empty">No matching records.</div>':"")+'</div>';
const toast=msg=>{let t=document.querySelector("#toast");t.textContent=msg;t.style.display="block";clearTimeout(window.toastTimer);window.toastTimer=setTimeout(()=>t.style.display="none",3500)};
function notify(text,kind){kind??=/SLA|Escalated/.test(text)?"sla":/assigned|Assigned/.test(text)?"assignment":"status";if(db.ops.prefs[kind]===false)return;db.notifications.unshift({text,kind,at:iso(),read:false});persist()}
function audit(t,text){t.audit.unshift({at:iso(),by:actor,text});}
function update(t,changes,reason){for(let [k,v] of Object.entries(changes)){if(JSON.stringify(t[k])!==JSON.stringify(v)){audit(t,k+": "+(auditValue(k,t[k]))+" → "+(auditValue(k,v)));t[k]=v}}if(reason)audit(t,reason);persist();if(changes.status||changes.owner)notify(t.id+" · "+(changes.status||"Assigned to "+changes.owner));}
function scan(){if(signedIn()||!creatorMaster.isDemo())return;processRecurring();followupReminders();for(let t of openTickets()){let breached=sla(t,db.settings).find(x=>!x.met&&!x.done);let overdue=isOverdue(t);let level=overdue||breached?1:0;if(level){let elapsed=hours(t.due,iso());if(overdue&&elapsed>=24)level=3;else if(overdue&&elapsed>=4)level=2;if(level>t.escalation){t.escalation=level;audit(t,"SLA escalation "+["","Owner / CCM","Department HOD","Senior management"][level]);notify(t.id+" · "+["","SLA breach — owner & CCM","Escalated to HOD","Escalated to management"][level])}}}persist()}
const groups=[["Workspace",["Overview","My Day","My Tickets","All Tickets","Calendar","Model Calendar","Creators","Departments","Approvals","Handovers"]],["Creator operations",["Marketing","Social Intelligence","Historical Data","Infloww Revenue","PPV","Scripts","Content Requests","CCM Scoring","Quotas","Tracking Links","Link Health","Link Dashboard","Needs Attention","Link Import","Trial Reels"]],["Administration",["Live Tickets","Reports","Recurring Requests","Notifications","SLA Settings","Department Setup","Global Search","Settings","Integrations"]]];
// Central route registry: id = stable internal identifier (never renamed), label = sidebar
// text, render = view name, roles = live-mode access ("*" = any signed-in staff). The
// signed-out demo app reuses the same registry with role checks bypassed.

import {rpc as hubRpc,currentUserId as hubUid} from './supabase-historical.js';
const workspaceIds=new Set(['overview','my-day','my-tickets','all-tickets','calendar','model-calendar','creators','departments','approvals','handovers','live-tickets-detail']);
const sharedOps=['content-requests','ccm-scoring','quotas'];
const hubState={uid:null,access:null,busy:false,error:false,draft:null,role:'ccm',person:'',preview:false,weekly:null,week:'',serial:0};
function hubLevel(id){if(!signedIn())return 0;if(currentRole()==='admin')return 3;if(workspaceIds.has(id)||id==="workspace-profile")return 1;return hubState.uid===hubUid()?hubState.access?.levels?.[id]||0:0}
function initHub(data){rehearsal=[];resetPlans();resetManagement();clearRequestHistory();livePageCache.delete(hubUid()+'|overview');hubState.access=data;hubState.uid=hubUid();hubState.draft=data.config?structuredClone(data.config):null;hubState.error=false;hubState.weekly=null;hubState.preview=false}
async function hubLoad(){if(hubState.busy||!signedIn())return;const uid=hubUid();hubState.busy=true;try{const a=await hubRpc('ccm_hub_access',{});if(!signedIn()||hubUid()!==uid)return;if(a.base!==currentRole())throw Error('Role changed');if(hubState.uid!==uid||a.revision!==hubState.access?.revision||JSON.stringify(a.levels)!==JSON.stringify(hubState.access?.levels)||hubState.error){initHub(a);if(!routeAllowed(page))page='overview';render()}}catch{if(signedIn()&&hubUid()===uid){hubState.error=true;hubState.access=null;hubState.uid=null;hubState.weekly=null;render()}}finally{hubState.busy=false}}
document.addEventListener('ccm-signedout',()=>{Object.assign(hubState,{uid:null,access:null,draft:null,weekly:null,week:'',weekFilter:'',weekFocus:null,error:false,person:'',role:'ccm',preview:false});hubState.serial++});
setInterval(()=>{if(signedIn()&&!document.hidden)hubLoad()},60000);
const hubOpt=(v,label,now)=>'<option value="'+esc(v)+'" '+(String(v)===String(now)?'selected':'')+'>'+esc(label)+'</option>';
const hubName=k=>({ccm:'CCM',department:'Department',management:'Management',admin:'Super User'})[k]||k;
function accessView(){const a=hubState.access,c=hubState.draft;if(!c||a.base!=='admin')return '';
 const users=a.staff.filter(u=>u.role!=='admin'&&u.enabled),person=users.find(u=>u.id===hubState.person),roles=Object.keys(c.roles);
 if(!roles.includes(hubState.role))hubState.role='ccm';const role=person?(c.members[person.id]||person.role):hubState.role;
 const options=roles.map(k=>hubOpt(k,hubName(k),role)).join('');
 let h=head('Access Management','Workspace is available to all enabled staff. Creator 360 follows existing creator assignments.',btn('Save changes','data-hub="save"','primary'));
 h+='<section class="panel"><div class="inline" style="flex-wrap:wrap"><label>Manage<select data-hub-person>'+hubOpt('','Role permissions',hubState.person)+users.map(u=>hubOpt(u.id,u.name||u.id,hubState.person)).join('')+'</select></label><label>'+(person?'Assigned access role':'Role')+'<select data-hub-role>'+options+'</select></label>'+(person?'':btn('Duplicate role','data-hub="duplicate"'))+btn(hubState.preview?'Edit permissions':'Preview menu','data-hub="preview"')+btn('Discard changes','data-hub="discard"')+'</div><p class="muted">'+(person?'Overrides apply only to this user. An empty expiry stays in effect until removed.':'Role changes apply to assigned staff. Individual exceptions take priority.')+' Existing record and action permissions still apply.</p></section>';
 const supported=Object.keys(a.levels).filter(id=>ROUTES[id]&&(!ROUTES[id].roles.includes('admin')||ROUTES[id].roles.length>1));
 const base=id=>c.roles[role][id]??(sharedOps.includes(id)?1:0);
 const byGroup=[['Creator Operations',groups[1][1].map(k=>LEGACY_IDS[k]).concat(['link-history','link-metrics'])],['Administration and reporting',groups[2][1].map(k=>LEGACY_IDS[k]).concat(['revenue-performance','collection-targets'])]];
 if(hubState.preview)h+='<section class="panel"><h2>Workspace</h2>'+groups[0][1].map(x=>esc(x)).join(' · ')+'</section>';
 for(const [title,ids] of byGroup){let rows='';for(const id of ids.filter(k=>supported.includes(k))){const ex=person?c.exceptions[person.id]?.[id]:null,active=ex&&(!ex.until||ex.until>=new Date().toISOString().slice(0,10)),level=active?ex.level:base(id),label=ROUTES[id].label;
 if(hubState.preview){if(level)rows+='<tr><td>'+esc(label)+'</td><td>'+esc(level===2?'Edit':'View')+'</td></tr>';continue}
 const editable=['ccm-scoring','quotas','content-requests','tracking-links','link-health','link-import','collection-targets'].includes(id);
 const opts=[[0,'Hidden'],[1,'View'],...(editable?[[2,id==='content-requests'?'View & create':'View & edit']]:[])];
 rows+='<tr><td><strong>'+esc(label)+'</strong></td><td><select aria-label="'+esc(label)+' access" data-hub-rule="'+id+'">'+(person?hubOpt('','Inherit · '+opts.find(x=>x[0]===base(id))?.[1],ex?.level??''):'')+opts.map(([v,l])=>hubOpt(v,l,person?ex?.level??'':level)).join('')+'</select></td>'+(person?'<td><input aria-label="Expiry for '+esc(label)+'" type="date" data-hub-exp="'+id+'" value="'+esc(ex?.until||'')+'" '+(!ex?'disabled':'')+'></td>':'')+'</tr>'}
 if(rows)h+='<section class="panel" style="margin-top:14px"><h2>'+title+'</h2><div class="tablewrap"><table><thead><tr><th>Module</th><th>Access</th>'+(person&&!hubState.preview?'<th>Through (UTC)</th>':'')+'</tr></thead><tbody>'+rows+'</tbody></table></div></section>'}
 h+='<section class="panel" style="margin-top:14px"><h2>Users</h2>'+a.staff.map(u=>'<p>'+esc(u.name||u.id)+' · '+esc(u.role==='admin'?'Super User':hubName(c.members[u.id]||u.role))+' · '+(u.enabled?'Enabled':'Disabled')+'</p>').join('')+btn('Manage staff','data-page="creators"')+'</section>';
 h+='<section class="panel"><h2>Permission history</h2>'+a.history.map(r=>'<details><summary>'+esc(new Date(r.changed_at).toLocaleString())+' · '+esc(a.staff.find(u=>u.id===r.changed_by)?.name||'Super User')+' · Revision '+r.revision+'</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(JSON.stringify({before:r.before_data,after:r.after_data},null,2))+'</pre></details>').join('')+(a.history.length?'':'No permission changes yet.')+'</section>';return h;
}
document.addEventListener('change',e=>{const el=e.target,d=el.dataset,c=hubState.draft;if(!c||page!=='access-management'||currentRole()!=='admin')return;const user=hubState.person;
 if(d.hubPerson!==undefined){hubState.person=el.value;hubState.preview=false;render()}
 if(d.hubRole!==undefined){if(user)c.members[user]=el.value;else hubState.role=el.value;render()}
 if(d.hubRule){if(user){const map=c.exceptions[user]??={};if(el.value==='')delete map[d.hubRule];else map[d.hubRule]={level:+el.value,until:map[d.hubRule]?.until||''};render()}else c.roles[hubState.role][d.hubRule]=+el.value}
 if(d.hubExp&&user)c.exceptions[user][d.hubExp].until=el.value;
});

 function mondayHub(value){const dt=value?new Date(value+'T00:00:00Z'):new Date();dt.setUTCDate(dt.getUTCDate()-(dt.getUTCDay()+6)%7);return dt.toISOString().slice(0,10)}
 function wkShift(week,n){const d=new Date(week+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)}
 function wkDate(d){return new Date(d+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})}
 const wkType=s=>String(s||'').trim().toLowerCase().replace(/\s+/g,' ');
 const wkLabel=a=>a.platform+' · '+a.handle;
 const wkMean=rows=>rows.length?(rows.reduce((n,r)=>n+Number(r.score),0)/rows.length).toFixed(1):'—';
 function wkObserved(res,accounts){
  if(!accounts?.length)return 'Needs mapping';
  const ids=new Set(accounts.map(a=>a.id));
  const n=(res.counts||[]).reduce((sum,r)=>ids.has(r.account)?sum+Number(r.n):sum,0);
  return n>0?n+(n===1?' observed post':' observed posts'):'No verified posts reported';
 }
 function wkProgress(r){
  const n=r.observed;
  if(!n)return '<span class="muted">Unavailable</span>';
  return esc(n)+' observed'+(r.target>0?' · '+Math.round(100*n/r.target)+'%':'');
 }
 async function hubWeekLoad(id,data=null,form=null){
  const week=hubState.week,uid=hubUid(),serial=++hubState.serial;
  const current=()=>signedIn()&&uid===hubUid()&&serial===hubState.serial&&week===hubState.week&&hubLevel(id)>0;
  try{
   const res=await hubRpc('ccm_hub_week',{p_module:id,p_week:week,p_data:data});
   if(!current())return;
   if(!Array.isArray(res?.creators)||!Array.isArray(res.rows)||(id==='quotas'&&!Array.isArray(res.accounts)))throw Error('Invalid weekly response');
   const previous=hubState.weekly;
   const entry={id,week,res,focus:previous?.focus,filter:previous?.filter||'',status:previous?.status||'',report:res.through?{through:res.through}:null};
   hubState.weekly=entry;
   if(data){if(form&&modal.contains(form))modal.close();toast(id==='quotas'?'Weekly quota saved.':'Weekly score saved.');entry.status=''}
   if(page===id)render();
  }catch(err){
   if(!current())return;
   if(data&&form&&modal.contains(form)){
    const alert=form.querySelector('[role="alert"]');alert.textContent=/STALE_QUOTA/.test(err.message)?'This target changed. Close this window and refresh the list before editing.':/DENIED|permission/i.test(err.message)?'You no longer have access to edit this record. Ask a Super User to review your permissions.':'Save could not be confirmed. Check the weekly list before trying again.';
    form.querySelector('button[type="submit"]').disabled=false;delete form.dataset.saving;return;
   }
   hubState.weekly={id,week,error:true};if(page===id)render();
  }
 }
 function wkFilter(){
  const root=document.querySelector('#wk-live'),entry=hubState.weekly;if(!root||!entry)return;
  const q=root.querySelector('[data-wk-search]').value,stage=root.querySelector('[data-wk-status]').value;
  if(q!==entry.filter)entry.focus=null;entry.filter=q;entry.status=stage;let shown=0;
  for(const row of root.querySelectorAll('[data-wk-row]')){row.hidden=Boolean((entry.focus&&entry.focus!==row.dataset.wkCreator)||(stage&&stage!==row.dataset.wkRow)||!row.dataset.find.includes(q.trim().toLowerCase()));if(!row.hidden)shown++}
  root.querySelector('[data-wk-empty]').hidden=shown>0;
 }
 function hubWeekly(id){
  if(!hubState.week)hubState.week=mondayHub();const week=hubState.week,entry=hubState.weekly,score=id==='ccm-scoring',edit=hubLevel(id)>1;
  const nav=btn('←','data-wk-step="-7" aria-label="Previous week"')+'<label>Week of <input type="date" data-wk-date value="'+week+'"></label>'+btn('→','data-wk-step="7" aria-label="Next week"')+btn('This week','data-wk-step="0"')+btn('Refresh','data-wk-step="refresh"');
  let h=head(score?'CCM Scoring':'Quotas',wkDate(week)+' – '+wkDate(wkShift(week,6))+' · '+(edit?'View and edit':'View only'),nav);
  if(entry?.id!==id||entry.week!==week){const pending={id,week,filter:hubState.weekFilter||'',focus:hubState.weekFocus};hubState.weekFilter='';hubState.weekFocus=null;hubState.weekly=pending;queueMicrotask(()=>{if(hubState.weekly===pending&&signedIn())hubWeekLoad(id)});return h+'<div role="status">Loading weekly records…</div>'}
  if(entry.error)return h+'<div class="panel" role="alert">Unable to load weekly records. '+btn('Retry','data-hub="retry-week"')+'</div>';
  if(!entry.res)return h+'<div role="status">Loading weekly records…</div>';
  const {creators,accounts=[],rows}=entry.res;
  if(!creators.length)return h+'<div class="panel">No creators are available in your current access. Ask a Super User to check your creator assignments and role.</div>';
  const covered=new Set(rows.map(r=>r.creator_id)),mapped=new Set((accounts||[]).map(a=>a.creator_id)),pending=creators.filter(c=>!covered.has(c.id)&&(score||mapped.has(c.id))).length;
  const stats=score?[kpi('Reviewed',covered.size+' / '+creators.length,'Creators with a score'),kpi('Awaiting review',pending,'No review this week'),kpi('Average score',wkMean(rows),'Out of 10 · recorded reviews'),kpi('My reviews',rows.filter(r=>r.ccm_user_id===hubUid()).length,'This week')]:[kpi('Creators with targets',covered.size+' / '+creators.length,'At least one quota'),kpi('Mapped accounts',accounts.length,mapped.size+' creators · '+wkObserved(entry.res,accounts)),kpi('Weekly target',rows.reduce((n,r)=>n+Number(r.target),0),'Across all quotas'),kpi('Needs mapping',creators.length-mapped.size,'Creators without a social account')];
  h+='<div class="kpis">'+stats.join('')+'</div>';
  const hint=score?'Each reviewer saves one score per creator per week. You can edit your own reviews.':'Set targets by social account and content type. '+(entry.report?'Post reports through '+wkDate(entry.report.through)+'. Counts cover verified accounts only and may be partial. A missing report does not imply zero posts.':'Post counts are unavailable in this view.');
  const opts=[['','All creators'],['done',score?'Reviewed':'Has quotas'],['pending',score?'Awaiting review':'No quotas'],...(!score?[['mapping','Needs mapping']]:[])];
  h+='<section id="wk-live" class="panel"><div class="inline" style="flex-wrap:wrap"><label>Search <input type="search" data-wk-search placeholder="'+(score?'Creator or reviewer':'Creator, platform or handle')+'" value="'+esc(entry.filter||'')+'"></label><label>Status <select data-wk-status>'+opts.map(o=>hubOpt(o[0],o[1],entry.status||'')).join('')+'</select></label></div><p class="muted">'+esc(hint)+'</p>';
  const body=creators.map(c=>{
   const records=rows.filter(r=>r.creator_id===c.id),socials=(accounts||[]).filter(a=>a.creator_id===c.id),mine=records.find(r=>r.ccm_user_id===hubUid());
   const stage=records.length?'done':score||socials.length?'pending':'mapping';
   const find=[c.display_name,...socials.map(wkLabel),...records.map(r=>r.author||r.content_type)].join(' ').toLowerCase();
   const manage=(label,ix='')=>btn(label,'data-wk-edit="'+esc(c.id)+'" data-wk-index="'+ix+'"','small');
   const summary=score?(records.length?'<strong>'+wkMean(records)+' / 10</strong>':'Awaiting review'):(stage==='mapping'?'Needs mapping':socials.length+' account'+(socials.length===1?'':'s')+'<br><small class="muted">'+esc(wkObserved(entry.res,socials))+'</small>');
   const details=records.map(r=>score?'<div><strong>'+esc(r.author||'Staff')+' · '+esc(r.score)+'/10</strong>'+(r.notes?'<details><summary>Notes</summary><p style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(r.notes)+'</p></details>':'')+'</div>':'<div style="padding:4px 0"><strong>'+esc(wkLabel(r))+'</strong> · '+esc(r.content_type)+' · Target '+esc(r.target)+' · '+wkProgress(r)+' '+(edit?manage('Edit',rows.indexOf(r)):'')+'</div>').join('');
   const hidden=(entry.focus&&entry.focus!==c.id)||(entry.status&&entry.status!==stage)||!find.includes((entry.filter||'').trim().toLowerCase());
   return '<tr data-wk-creator="'+esc(c.id)+'" data-wk-row="'+stage+'" data-find="'+esc(find)+'"'+(hidden?' hidden':'')+'><td><strong>'+esc(c.display_name)+'</strong></td><td>'+summary+'</td><td>'+(details||(score?'No score recorded':stage==='mapping'?'Link a social account in Creators.':'No targets set'))+'</td><td>'+(edit&&stage!=='mapping'?manage(score?(mine?'Edit my score':'Add score'):'Add quota'):'')+'</td></tr>';
  });
  return h+table(['Creator',score?'Average':'Social accounts',score?'Reviews':'Targets and observed posts',''],body)+'<p role="status" data-wk-empty '+(body.every(s=>s.includes(' hidden><td>'))?'':'hidden')+'>No creators match your filters.</p></section>';
 }

 function wkEdit(el){
  const entry=hubState.weekly,cid=el.dataset.wkEdit,ix=el.dataset.wkIndex;
  if(!entry?.res||entry.id!==page||hubLevel(entry.id)<2||!signedIn())return;
  const {id,week,res}=entry,score=id==='ccm-scoring',creator=res.creators.find(c=>c.id===cid);if(!creator)return;
  const choices=(res.accounts||[]).filter(a=>a.creator_id===cid).sort((a,b)=>wkLabel(a).localeCompare(wkLabel(b)));
  const existing=score?res.rows.find(r=>r.creator_id===cid&&r.ccm_user_id===hubUid()):ix!==''?res.rows[Number(ix)]:null;
  if(existing&&existing.creator_id!==cid||!score&&!choices.length)return;
  const types=['reel','video','image','carousel_album','shorts','text','link','photo','album','story'];
  const inputs=score?'<label class="full">Your score out of 10<input name="score" type="number" step="0.1" min="0" max="10" required value="'+esc(existing?.score??'')+'"></label><label class="full">Review notes<textarea name="notes" maxlength="2000" rows="4">'+esc(existing?.notes||'')+'</textarea></label><small class="full">Staff with scoring access can read your notes.</small>':
   (existing?'<p class="full">'+esc(wkLabel(existing))+' · '+esc(existing.content_type)+'</p>':'<label class="full">Social account<select required name="account">'+hubOpt('','Choose an account','')+choices.map(a=>hubOpt(a.id,wkLabel(a),'')).join('')+'</select></label><label class="full">Content type<input name="kind" list="wk-types" required maxlength="80" placeholder="Choose or enter a type"><datalist id="wk-types">'+types.map(x=>'<option value="'+x+'"></option>').join('')+'</datalist></label>')+
   '<label class="full">Weekly target<input name="target" required type="number" min="0" max="999999999" step="1" value="'+esc(existing?.target??'')+'"></label><small class="full">Use the exact report type to match observed posts. Everyone with quota access sees this target.</small>';
  const title=(existing?'Edit ':'Add ')+(score?'score':'quota');
  showModal(title,'<form id="wk-editor" class="fieldgrid"><p class="full"><strong>'+esc(creator.display_name)+'</strong> · Week of '+wkDate(week)+'</p>'+inputs+'<div class="full" role="alert" style="color:var(--danger)"></div><div class="full actions"><button type="button" data-act="close">Cancel</button><button type="submit" class="primary">Save '+(score?'score':'quota')+'</button></div></form>');
  const f=modal.querySelector('#wk-editor');
  f.onsubmit=e=>{
   e.preventDefault();if(f.dataset.saving)return;
   const alert=f.querySelector('[role="alert"]');
   if(!signedIn()||entry!==hubState.weekly||page!==id||hubLevel(id)<2){alert.textContent='The selected week or access has changed. Close this window and refresh.';return}
   const values=Object.fromEntries(new FormData(f));const payload={creator:cid};
   if(score){payload.score=values.score;payload.notes=values.notes.trim()}
   else{
    payload.account=existing?.account_id||values.account;payload.kind=existing?.content_type||wkType(values.kind);payload.target=values.target;payload.previous=existing?.target??null;
    if(!payload.kind||!choices.some(a=>a.id===payload.account)){alert.textContent='Choose an account and enter the content type.';return}
    if(!existing&&res.rows.some(r=>r.account_id===payload.account&&wkType(r.content_type)===payload.kind)){alert.textContent='This account already has that quota. Use Edit on the existing target.';return}
   }
   f.dataset.saving='1';f.querySelector('button[type="submit"]').disabled=true;hubWeekLoad(id,payload,f);
  };
 }
 function wkChange(week){
  if(!['ccm-scoring','quotas'].includes(page)||!signedIn())return;
  hubState.serial++;hubState.weekFocus=hubState.weekly?.focus;hubState.weekFilter=hubState.weekly?.filter||'';hubState.week=week;hubState.weekly=null;render();
 }
 document.addEventListener('input',e=>{if(e.target.matches?.('[data-wk-search]'))wkFilter()});
 document.addEventListener('change',e=>{
  if(e.target.matches?.('[data-wk-status]'))wkFilter();
  if(e.target.matches?.('[data-wk-date]')&&e.target.value&&e.target.validity.valid)wkChange(mondayHub(e.target.value));
 });
 document.addEventListener('click',e=>{
  const el=e.target.closest('[data-wk-step],[data-wk-edit],[data-wk-profile]');if(!el||!signedIn())return;
  if(el.hasAttribute('data-wk-profile')){
   const id=el.dataset.wkProfile;if(!['ccm-scoring','quotas'].includes(id)||hubLevel(id)<1)return;
   hubState.serial++;hubState.week=mondayHub();hubState.weekly=null;hubState.weekFilter=el.dataset.wkName;hubState.weekFocus=el.dataset.wkId;go(id);return;
  }
  if(el.hasAttribute('data-wk-edit')){wkEdit(el);return}
  const step=el.dataset.wkStep;wkChange(step==='refresh'?hubState.week:step==='0'?mondayHub():wkShift(hubState.week,Number(step)));
 });

 const pendingProfileWeeks=new Map();
 function wkProfile(c){
  if(!signedIn())return '';
  const modules=[['ccm-scoring','CCM score'],['quotas','Quotas']].filter(([id])=>hubLevel(id)>0);
  if(!modules.length)return '';
  const uid=hubUid(),week=mondayHub();
  queueMicrotask(()=>{
   const root=document.querySelector('[data-v360]');if(!root||root.dataset.v360!==String(c.id))return;
   modules.forEach(async([id])=>{
    const slot=root.querySelector('[data-v360-week="'+id+'"]');
    const valid=()=>slot?.isConnected&&signedIn()&&hubUid()===uid&&hubLevel(id)>0;
    if(!valid())return;
    try{
     const key=[uid,week,id].join('/');
     if(!pendingProfileWeeks.has(key))pendingProfileWeeks.set(key,hubRpc('ccm_hub_week',{p_module:id,p_week:week,p_data:null}).finally(()=>pendingProfileWeeks.delete(key)));
     const res=await pendingProfileWeeks.get(key);if(!valid())return;
     const rows=res.rows.filter(r=>r.creator_id===c.id);
     if(!res.creators.some(a=>a.id===c.id)){slot.textContent='Unavailable';return}
     if(id==='ccm-scoring')slot.textContent=rows.length?wkMean(rows)+' / 10':'Awaiting review';
     else{
      const tracked=rows.filter(r=>r.target>0&&r.observed!=null&&Number(r.observed)>0);
      const observed=wkObserved(res,(res.accounts||[]).filter(a=>a.creator_id===c.id));
      slot.textContent=observed+' · '+(!rows.length?'No targets set':rows.length+(rows.length===1?' target':' targets')+(tracked.length?' · '+tracked.filter(r=>Number(r.observed)>=Number(r.target)).length+' of '+tracked.length+' tracked met':' · Awaiting results'));
      slot.title=res.through?'Post reports through '+wkDate(res.through):'Post reports unavailable';
     }
    }catch{if(valid())slot.textContent='Unable to load'}
   });
  });
  const rows=modules.map(([id,label])=>'<div class="v360-row">'+btn(label+' →','data-wk-profile="'+id+'" data-wk-id="'+esc(c.id)+'" data-wk-name="'+esc(c.display_name)+'"','v360-link')+'<strong data-v360-week="'+id+'">Loading…</strong></div>').join('');
  return '<section class="panel v360-card"><div class="v360-title"><h2>This week</h2></div><p class="muted">Week of '+wkDate(week)+'</p>'+rows+'</section>';
 }
function canCreateContent(){return signedIn()&&['ccm','admin'].includes(currentRole())&&hubLevel('content-requests')>1}
function hubContent(creatorId='',embedded=false){
 const s=liveTicketing.getState(),tpl=s.templates.find(t=>t.code==='content_request'&&t.enabled);
 const profile=!!creatorId,allow=canCreateContent()&&!!tpl&&s.loaded&&!s.error&&!s.loading&&(!profile||s.creators.some(c=>c.id===creatorId&&c.status==='active'&&!c.archived_at));
 const action=(allow?btn('New content request','data-hub="content" data-for-creator="'+esc(creatorId)+'"','primary'):'')+(!s.loading&&s.loaded&&!s.error?btn('Refresh','data-tk-retry="1"'):'');
 const title=profile?'<div class="header"><h2>Content Requests</h2><div class="actions">'+action+'</div></div>':head('Content Requests','Track briefs, deadlines and creator approvals.',action);
 const wrap=body=>embedded?'<div class="cr-live">'+body+'</div>':profile?'<section class="panel">'+title+body+'</section>':title+body;
 if(s.error||!s.loaded)return wrap(ticketReady());
 const rows=s.tickets.filter(r=>(!profile||r.creator_id===creatorId)&&((tpl&&r.template_id===tpl.id)||r.request_type?.toLowerCase()==='content request')).sort((a,b)=>Date.parse(b.submitted_at)-Date.parse(a.submitted_at));
 const open=rows.filter(r=>r.status!=='Completed'),late=r=>r.status!=='Completed'&&r.due_at&&Date.parse(r.due_at)<Date.now();
 if(!rows.length){const msg=allow?(profile?'Create a request here to preselect this creator.':'Select New content request to choose a creator and add the brief, deadline and follow-up.'):canCreateContent()&&!tpl?'The content request template is unavailable. Ask a Super User to check its configuration.':'Requests you have permission to view will appear here.';
 return wrap('<div class="'+(profile?'':'panel')+'"><strong>No content requests yet</strong><p class="muted">'+msg+'</p></div>')}
 const stats=profile?'':`<div class="kpis">${kpi('Open',open.length,'Includes overdue requests')}${kpi('Overdue',open.filter(late).length,'Past the deadline')}${kpi('Ready for review',rows.filter(r=>r.status==='Ready for Review').length,'Awaiting verification')}${kpi('Completed',rows.length-open.length,'Verified requests')}</div>`;
 const renderRow=r=>'<tr data-request-status="'+esc(r.status)+'">'+(profile?'':'<td>'+esc(r.creator_name)+'</td>')+'<td>'+ticketJump(r)+'</td><td>'+esc(r.priority)+'</td><td>'+esc(r.status)+'</td><td>'+(r.due_at?esc(new Date(r.due_at).toLocaleString('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'})):'—')+(late(r)?' <strong style="color:var(--danger)">Overdue</strong>':'')+'</td></tr>';
 const grid=items=>table([...(profile?[]:['Creator']),'Request','Priority','Status','Due'],items.map(renderRow));
 if(profile)return wrap(grid(rows.slice(0,3))+(rows.length>3?'<details><summary>Show '+(rows.length-3)+' earlier requests</summary>'+grid(rows.slice(3))+'</details>':''));
 return wrap(stats+'<section class="panel" id="hub-requests"><div class="inline" style="flex-wrap:wrap;margin-bottom:12px"><label>Find <input type="search" placeholder="Creator, request or number" data-request-query></label><label>Status <select data-request-filter><option value="">All statuses</option>'+[...new Set(rows.map(r=>r.status))].sort().map(v=>'<option>'+esc(v)+'</option>').join('')+'</select></label></div>'+grid(rows)+'<p hidden role="status">No requests match these filters.</p></section>');
}
function filterContentRequests(e){
 if(!e.target.matches?.('[data-request-query],[data-request-filter]'))return;
 const box=e.target.closest('#hub-requests');if(!box)return;
 const q=box.querySelector('[data-request-query]').value.trim().toLowerCase(),status=box.querySelector('[data-request-filter]').value;
 let count=0;for(const tr of box.querySelectorAll('tr[data-request-status]')){tr.hidden=!!((status&&status!==tr.dataset.requestStatus)||!tr.textContent.toLowerCase().includes(q));if(!tr.hidden)count++}
 box.querySelector('[role="status"]').hidden=!!count;
}
document.addEventListener('input',filterContentRequests);
document.addEventListener('change',filterContentRequests);

const requestHeaders={
 of:['Request Date','Month','Week','CCM','Creator','Event / Campaign','Platform','OF Content Requested','Qty Requested','Due Date','Delivered Date','Qty Delivered','Delivery Status','On Time?','Delivery Proof','Date Used / Event','How Used','Use / Result Proof','Revenue Generated','Sales / Unlocks','Views / Reach','Impact Notes','Impact Status'],
 social:['Request Date','Month','Week','CCM','Creator','Request Type','Platform','Account','Requested Content / Brief','Qty Requested','Due Date','Delivered Date','Qty Delivered','Delivery Status','On Time?','Delivery Proof','Date Used / Posted','Use / Post Proof','Reach / Views','Impact Data Source','Impact Notes','Impact Status']
};
const archiveColumns=kind=>['Tracker',...new Set(kind==='all'?[...requestHeaders.of,...requestHeaders.social]:requestHeaders[kind])];
const requestValue=(r,k)=>k==='Tracker'?(r.source_tab==='of'?'OF':'Social'):String(r.fields[k]??'').trim();
const requestKey=r=>r.source_tab+'-'+r.source_row;
const requestNorm=s=>String(s??'').toLowerCase().replace(/\s+/g,' ').trim();
const requestIso=s=>{const m=/^(\d{1,2})-([a-z]{3})-(\d{4})$/i.exec(s);if(!m)return '';const i='jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(m[2].toLowerCase());return i<0?'':m[3]+'-'+String(i+1).padStart(2,'0')+'-'+m[1].padStart(2,'0')};
function requestOrder(a,b,key,dir){
 let x=requestValue(a,key),y=requestValue(b,key);
 if(!x||!y)return !x&&!y?0:!x?1:-1;
 const sign=dir==='desc'?-1:1;
 if(/Date/.test(key)){x=requestIso(x)||x;y=requestIso(y)||y}
 if(key==='Month'){const months='january february march april may june july august september october november december'.split(' ');const ix=v=>months.findIndex(m=>m.slice(0,3)===v.toLowerCase().slice(0,3));if(ix(x)>=0&&ix(y)>=0)return sign*(ix(x)-ix(y))}
 if(/Qty|Revenue|Sales|Reach/.test(key)){const num=v=>Number(v.replace(/[$,\s]/g,''));if(Number.isFinite(num(x))&&Number.isFinite(num(y)))return sign*(num(x)-num(y))}
 return sign*x.localeCompare(y,'en',{numeric:true,sensitivity:'base'});
}
function archiveDefaults(profile=''){return {profile,tab:'all',scope:'all',query:'',filters:{},column:'Creator',sort:'Request Date',direction:'asc',date:'Request Date',from:'',to:'',page:0,mode:'history',expanded:false}}
function requestSubset(all,v){
 const terms=requestNorm(v.query).split(' ').filter(Boolean),criteria=Object.entries(v.filters);
 return all.filter(r=>{
  if(v.profile&&v.profile!==r.creator_id||v.tab!=='all'&&v.tab!==r.source_tab)return false;
  if(v.scope==='sheet'&&!r.sheet_visible||v.scope==='unmatched'&&r.creator_id||v.scope==='linked'&&!r.creator_id)return false;
  if(v.from||v.to){const d=v.date==='Request Date'?r.request_date:requestIso(requestValue(r,v.date));if(!d||v.from&&d<v.from||v.to&&d>v.to)return false}
  if(!criteria.every(([key,values])=>!values.length||values.includes(requestValue(r,key))))return false;
  if(terms.length){const content=requestNorm([requestValue(r,'Tracker'),r.source_row,...Object.values(r.fields),...Object.values(r.proof_links||{}).flat()].join(' '));if(!terms.every(term=>content.includes(term)))return false}
  return true;
 }).sort((a,b)=>requestOrder(a,b,v.sort,v.direction)||a.source_tab.localeCompare(b.source_tab)||a.source_row-b.source_row);
}

let archiveCache=null,archiveView=archiveDefaults();
const canReadArchive=()=>signedIn()&&['admin','ccm'].includes(currentRole())&&hubLevel('content-requests')>0;
function clearRequestHistory(){archiveCache=null;archiveView=archiveDefaults();if(modal.querySelector?.('[data-history-detail]')&&modal.open)modal.close()}
document.addEventListener('ccm-signedout',clearRequestHistory);
function ensureArchive(){
 const user=hubUid();if(archiveCache?.user===user)return archiveCache;
 const item={user,loading:true};archiveCache=item;
 readHubRows('ccm_request_history','source_tab,source_row,creator_id,request_date,fields,proof_links,sheet_visible','source_tab,source_row').then(rows=>{if(!Array.isArray(rows))throw Error();item.rows=rows}).catch(()=>{item.error=true}).finally(()=>{
  item.loading=false;if(archiveCache===item&&user===hubUid()&&canReadArchive()&&document.getElementById('request-archive'))render();
 });return item;
}
function historyOption(value,label,selected){return '<option value="'+esc(value)+'"'+(value===selected?' selected':'')+'>'+esc(label)+'</option>'}
function historySelect(label,k,choices,v){return '<label>'+label+'<select data-archive-field="'+k+'" style="max-width:210px">'+choices.map(o=>Array.isArray(o)?historyOption(o[0],o[1],v[k]):historyOption(o,o,v[k])).join('')+'</select></label>'}
function historyButton(text,action,value='',selected=false){return btn(esc(text),'data-archive-act="'+action+'" data-val="'+esc(value)+'"'+(selected?' aria-pressed="true"':''),selected?'small primary':'small')}

function crIcon(name){
 const paths={filter:'M3 6h5m4 0h9M3 18h9m4 0h5M8 4v4h4V4zM12 16v4h4v-4z',sort:'M7 20V4m-4 4 4-4 4 4M17 4v16m-4-4 4 4 4-4',search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',refresh:'M20 10a8 8 0 1 0-1 6M20 4v6h-6',plus:'M12 5v14M5 12h14',next:'m9 6 6 6-6 6',prev:'m15 6-6 6 6 6',close:'M6 6l12 12M6 18 18 6',up:'M12 20V4m-6 6 6-6 6 6',down:'M12 4v16m-6-6 6 6 6-6'};
 return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[name]+'"/></svg>';
}
function crCmd(act,val,label,html,cls='',attrs=''){
 return '<button type="button" class="cr-btn '+cls+'" data-archive-act="'+act+'" data-val="'+esc(val)+'" aria-label="'+esc(label)+'" '+attrs+'>'+html+'</button>';
}
function crValues(rows,v,key){return [...new Set(rows.filter(r=>(v.tab==='all'||v.tab===r.source_tab)&&(!v.profile||v.profile===r.creator_id)).map(r=>requestValue(r,key)))].sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))}
function historyControls(rows,v){
 const cols=archiveColumns(v.tab),select=(l,k,arr)=>historySelect(l,k,arr,v);
 const quick=['Creator','CCM','Platform',...(v.tab==='of'?['Event / Campaign']:v.tab==='social'?['Request Type']:[]),'Delivery Status','On Time?','Impact Status'];
 const picker=key=>'<label>'+esc(key)+'<select data-archive-quick="'+esc(key)+'">'+historyOption('','All',v.filters[key]?'_':'')+(v.filters[key]?.length>1?'<option selected disabled>'+v.filters[key].length+' selected</option>':'')+crValues(rows,v,key).filter(Boolean).map(s=>historyOption(s,s,v.filters[key]?.length===1?v.filters[key][0]:null)).join('')+'</select></label>';
 const scopes=[['all','All requests'],['sheet','As filtered in Sheets'],['linked','Linked to profiles'],['unmatched','Needs matching']];
 const tags=Object.entries(v.filters).map(([key,vals])=>[key,key+' · '+(vals.length===1?(vals[0]||'Blank').slice(0,38):vals.length+' selected')]);
 if(v.scope!=='all')tags.unshift(['_scope',scopes.find(o=>o[0]===v.scope)[1]]);
 if(v.from||v.to)tags.push(['_date',v.date+' · '+(v.from||'Start')+' – '+(v.to||'…')]);
 const dateInput=(l,k)=>'<label>'+l+'<input type="date" data-archive-field="'+k+'" value="'+esc(v[k])+'"></label>';
 const panes=(k,l,icon,n='')=>crCmd('pane',k,l,crIcon(icon)+'<span>'+l+'</span>'+n,'cr-toggle','aria-expanded="'+(v.pane===k)+'" aria-controls="cr-'+k+'"');
 const sources=[['all','All'],['of','OF'],['social','Social']].map(([val,l])=>{const n=rows.filter(r=>(!v.profile||r.creator_id===v.profile)&&(val==='all'||r.source_tab===val)).length;return crCmd('tracker',val,l+' requests',l+' <span>'+n+'</span>','cr-source','aria-pressed="'+(val===v.tab)+'"')}).join('');
 const toolbar='<div class="cr-toolbar"><div class="cr-sources" role="group" aria-label="Tracker">'+sources+'</div><div class="cr-find">'+crIcon('search')+'<input type="search" aria-label="Search requests" data-archive-field="query" placeholder="Search creators, briefs or notes" value="'+esc(v.query)+'"></div>'+panes('filters','Filters','filter',tags.length?'<b>'+tags.length+'</b>':'')+panes('sort','Sort','sort')+'</div>';
 const chips=tags.length?'<div class="cr-chips">'+tags.map(([k,l])=>crCmd('remove',k,'Remove '+l,esc(l)+crIcon('close'),'cr-chip')).join('')+historyButton('Clear all','reset')+'</div>':'';
 const done=crCmd('pane','','Done','Done','cr-done');
 const sort='<div id="cr-sort" class="cr-drawer" '+(v.pane==='sort'?'':'hidden')+'><div class="cr-fields cr-sort">'+select('Sort by','sort',cols)+select('Order','direction',[['asc','Ascending'],['desc','Descending']])+done+'</div></div>';
 const advanced='<details data-history-filters><summary>Filter by any column</summary><div class="cr-fields">'+select('Column','column',cols)+'<label>Find a value<input type="search" data-history-find placeholder="Search values"></label>'+historyButton('Clear column','remove',v.column)+'</div><div class="cr-values">'+crValues(rows,v,v.column).map((val,i)=>'<label data-history-value><input type="checkbox" data-history-check="'+i+'" '+(v.filters[v.column]?.includes(val)?'checked':'')+'>'+esc(val||'(Blank)')+'</label>').join('')+'</div>'+historyButton('Apply column filter','apply')+'</details>';
 const filters='<div id="cr-filters" class="cr-drawer" '+(v.pane==='filters'?'':'hidden')+'><div class="cr-fields">'+select('View','scope',scopes)+quick.filter(k=>!v.profile||k!=='Creator').map(picker).join('')+'</div><div class="cr-fields cr-dates">'+select('Date field','date',cols.filter(k=>k.includes('Date')))+dateInput('From','from')+dateInput('To','to')+'</div>'+advanced+'<div class="cr-footer">'+historyButton('Clear filters','reset')+done+'</div></div>';
 return toolbar+sort+filters+chips;
}
function crDate(value){const d=requestIso(value||'');return d?new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}):value||'—'}
function crBadge(value){const shade=({'Delivered':'ok','Partially Delivered':'partial','Overdue':'late','Pending':'wait'})[value]||'neutral';return '<span class="cr-badge cr-'+shade+'">'+esc(value==='Partially Delivered'?'Partial':value||'Not recorded')+'</span>'}

function historyResults(rows,v,compact=false){
 const found=requestSubset(rows,v),size=compact?3:v.profile?8:25,pages=Math.ceil(found.length/size),start=Math.max(0,Math.min(v.page,pages-1))*size;
 if(!found.length)return '<div class="cr-empty" role="status"><strong>No requests match</strong><p>'+(v.from&&v.to&&v.from>v.to?'Choose an end date after the start date.':'Try a different search or clear the filters.')+'</p>'+historyButton('Clear filters','reset')+'</div>';
 const count=key=>found.filter(x=>x.fields['Delivery Status']===key).length,unmatched=found.filter(x=>!x.creator_id).length;
 const stats=compact?'':'<div class="cr-meta"><div class="cr-totals"><span class="cr-ok"><i></i><b>'+count('Delivered')+'</b> delivered</span><span class="cr-late"><i></i><b>'+count('Overdue')+'</b> overdue</span>'+(unmatched&&!v.profile&&v.scope!=='unmatched'?crCmd('unmatched','','Show unmatched creators',unmatched+' need matching'+crIcon('next'),'cr-link'):'')+'</div><div class="cr-pages"><span role="status">'+(start+1)+'–'+Math.min(found.length,start+size)+' of '+found.length+'</span>'+crCmd('page',String(start/size-1),'Previous page',crIcon('prev'),'cr-arrow',start?'':'disabled')+crCmd('page',String(start/size+1),'Next page',crIcon('next'),'cr-arrow',start+size<found.length?'':'disabled')+'</div></div>';
 const header=(key,label,cls)=>'<th class="cr-'+cls+'" scope="col"'+(v.sort===key?' aria-sort="'+(v.direction==='asc'?'ascending':'descending')+'"':'')+'>'+(compact||!key?label:crCmd('order',key,'Sort by '+key,label+(v.sort===key?crIcon(v.direction==='asc'?'up':'down'):''),'cr-order'))+'</th>';
 const columns=(v.profile?'':header('Creator','Creator','creator'))+header(v.tab==='social'?'Request Type':v.tab==='of'?'Event / Campaign':'','Request','brief')+header('CCM','CCM','manager')+header('Request Date','Requested','requested')+header('Due Date','Due','deadline')+header('Delivery Status','Delivery','delivery')+header('Impact Status','Impact','impact')+'<th class="cr-more" aria-label="Details"></th>';
 const grid=found.slice(start,start+size).map(r=>{
  const f=r.fields,title=f['Event / Campaign']||f['Request Type']||'View request',brief=f['OF Content Requested']||f['Requested Content / Brief']||'';
  const platform=f.Platform||requestValue(r,'Tracker'),desc=platform+(brief?' · '+brief:''),name=f.Creator||'Unknown',initials=name.trim().split(/\s+/).slice(0,2).map(p=>p[0]).join('').toUpperCase();
  const qty=[f['Qty Delivered']||'—',f['Qty Requested']||'—'].join(' / ');
  const creator=v.profile?'':'<td class="cr-creator"><div class="cr-person"><span class="cr-avatar" aria-hidden="true">'+esc(initials)+'</span><div><b>'+esc(name)+'</b>'+(!r.creator_id?'<small>Needs matching</small>':'')+'</div></div></td>';
  return '<tr data-archive-act="detail" data-val="'+esc(requestKey(r))+'">'+creator+'<td class="cr-brief">'+crCmd('detail',requestKey(r),'View '+name+' · '+title,esc(title),'cr-title')+'<small title="'+esc(desc)+'">'+esc(desc)+'</small></td><td class="cr-manager">'+esc(f.CCM||'—')+'</td><td class="cr-requested" title="'+esc(requestValue(r,'Tracker')+' · '+f.Week)+'">'+esc(crDate(f['Request Date']))+'</td><td class="cr-deadline">'+esc(crDate(f['Due Date']))+'</td><td class="cr-delivery" title="'+esc(qty)+' units">'+crBadge(f['Delivery Status'])+'</td><td class="cr-impact">'+esc(f['Impact Status']||'—')+'</td><td class="cr-more">'+crIcon('next')+'</td></tr>';
 }).join('');
 return stats+'<div class="cr-table"><table aria-label="Tracker requests"><thead><tr>'+columns+'</tr></thead><tbody>'+grid+'</tbody></table></div>';
}
function requestDetail(r){
 if(!r||!canReadArchive())return;
 const fields=requestHeaders[r.source_tab],groups=['Owner and timing','The request','Model delivery','Content used','Measured impact'];
 const edges=r.source_tab==='of'?[0,5,10,15,18,23]:[0,5,11,16,18,22];
 let h='<div data-history-detail><p>'+esc(requestValue(r,'Tracker'))+' Requests · Row '+r.source_row+' · '+esc(r.fields['Request Date'])+(r.creator_id?'':' · Needs matching')+'</p>';
 for(let i=0;i<groups.length;i++){
  h+='<h3>'+groups[i]+'</h3><dl style="display:grid;grid-template-columns:minmax(100px,1fr) minmax(0,2fr);gap:8px">';
  for(const key of fields.slice(edges[i],edges[i+1])){
   const value=r.fields[key]||'',urls=new Set([...(r.proof_links?.[key]||[]),...value.split(/\s+/).filter(v=>/^https?:\/\//i.test(v))]);
   h+='<dt class="muted">'+esc(key)+'</dt><dd style="margin:0;overflow-wrap:anywhere;white-space:pre-wrap">'+esc(value||'—');
   for(const raw of urls){try{const link=new URL(raw);if(['https:','http:'].includes(link.protocol)&&!link.username&&!link.password)h+='<br><a href="'+esc(link.href)+'" rel="noopener noreferrer" target="_blank">Open link · '+esc(link.hostname)+'</a>'}catch{}}
   h+='</dd>';
  }h+='</dl>';
 }
 showModal(esc(r.fields.Creator)+' · Request history',h+'</div>',btn('Close','data-act="close"'));
}
function combinedContent(id=''){
 if(!canReadArchive())return hubContent(id);
 if(archiveView.profile!==id)archiveView=archiveDefaults(id);
 const v=archiveView,cache=ensureArchive(),s=liveTicketing.getState(),tpl=s.templates.find(x=>x.code==='content_request'&&x.enabled);
 const live=s.tickets.filter(r=>(!id||r.creator_id===id)&&((tpl&&r.template_id===tpl.id)||r.request_type?.toLowerCase()==='content request')).length;
 const rows=(cache.rows||[]).filter(r=>!id||r.creator_id===id);
 const tab=(key,label,n)=>crCmd('mode',key,label,label+(n===null?'':' <span>'+n+'</span>'),'cr-tab','aria-pressed="'+(v.mode===key)+'"');
 const mode='<div class="cr-tabs" role="group" aria-label="Request source">'+tab('history','Tracker history',cache.rows?rows.length:null)+tab('live','Hub requests',s.loaded&&!s.error?live:null)+'</div>';
 const add=canCreateContent()&&tpl&&s.loaded&&!s.loading&&!s.error&&(!id||s.creators.some(c=>c.id===id&&c.status==='active'&&!c.archived_at))?btn(crIcon('plus')+'New request','data-hub="content" data-for-creator="'+esc(id)+'" aria-label="New content request"','primary cr-add'):'';
 const title='<div class="cr-heading">'+(id?'<h2>Content Requests</h2>':'<h1>Content Requests</h1>')+'<div class="actions">'+crCmd('reload','','Refresh requests',crIcon('refresh'),'cr-refresh','title="Refresh requests"')+add+'</div></div>';
 let body=title+mode;
 if(v.mode==='live')body+=hubContent(id,true);
 else if(cache.error)body+='<div role="alert">Request history could not be loaded. '+historyButton('Retry','reload')+'</div>';
 else if(cache.loading)body+='<p role="status">Loading request history…</p>';
 else if(!rows.length)body+='<p class="muted">No tracker entries are linked here.</p>';
 else if(id&&!v.expanded)body+=historyResults(rows,{...archiveDefaults(id),direction:'desc'},true)+historyButton('Search and filter history','expand');
 else body+='<section class="cr-surface"><div data-history-controls>'+historyControls(rows,v)+'</div><div data-history-results>'+historyResults(rows,v)+'</div></section>';
 return '<div id="request-archive" class="'+(id?'panel cr-profile':'cr-index')+'">'+body+'</div>';
}
function historyEvent(e){
 const root=e.target.closest?.('#request-archive');if(!root||!canReadArchive()||archiveCache?.user!==hubUid())return;
 const v=archiveView,rows=archiveCache.rows||[],el=e.target.closest('[data-archive-act]'),input=e.target;
 const redraw=()=>{const region=root.querySelector('[data-history-results]');if(region)region.innerHTML=historyResults(rows,v);else render()};
 const all=()=>{const region=root.querySelector('[data-history-controls]');if(region){region.innerHTML=historyControls(rows,v);redraw()}else render()};
 if(e.type==='input'){
  if(input.hasAttribute('data-history-find')){for(const label of root.querySelectorAll('[data-history-value]'))label.style.display=requestNorm(label.textContent).includes(requestNorm(input.value))?'flex':'none';return}
  if(input.dataset.archiveField==='query'){v.query=input.value;v.page=0;redraw()}return;
 }
 if(e.type==='change'){
  if(input.hasAttribute('data-archive-quick')){const k=input.dataset.archiveQuick;if(input.value)v.filters[k]=[input.value];else delete v.filters[k];v.page=0;all();return}
  const k=input.dataset.archiveField;if(!['tab','scope','date','from','to','sort','direction','column'].includes(k))return;
  v[k]=input.value;v.page=0;
  if(k==='tab'){
   const cols=archiveColumns(v.tab);for(const name of Object.keys(v.filters))if(!cols.includes(name))delete v.filters[name];
   if(!cols.includes(v.column))v.column='Creator';if(!cols.includes(v.date))v.date='Request Date';if(!cols.includes(v.sort))v.sort='Request Date';all();
  }else if(k==='column'){all();root.querySelector('[data-history-filters]').open=true}
  else if(['from','to','scope','date'].includes(k))all();else redraw();return;
 }
 if(!el||el.disabled)return;const act=el.dataset.archiveAct,value=el.dataset.val;
 if(act==='pane'){const focus=value||v.pane||'filters';v.pane=v.pane===value?'':value;all();root.querySelector('[data-archive-act="pane"][data-val="'+focus+'"]')?.focus({preventScroll:true});return}
 if(act==='tracker'){v.tab=value;v.page=0;const cols=archiveColumns(value);for(const key of Object.keys(v.filters))if(!cols.includes(key))delete v.filters[key];if(!cols.includes(v.sort))v.sort='Request Date';if(!cols.includes(v.column))v.column='Creator';if(!cols.includes(v.date))v.date='Request Date';all();return}
 if(act==='unmatched'){v.scope='unmatched';v.page=0;all();return}
 if(act==='mode'){v.mode=value;render();return}
 if(act==='reload'){archiveCache=null;render();liveTicketing.retry();return}
 if(act==='detail'){requestDetail(rows.find(r=>requestKey(r)===value&&(!v.profile||v.profile===r.creator_id)));return}
 if(act==='reset'){archiveView=archiveDefaults(v.profile);archiveView.expanded=true;render();return}
 if(act==='expand'){v.expanded=true;render();return}
 if(act==='page'){v.page=Number(value);redraw();root.querySelector('[data-history-results]')?.scrollIntoView({block:'start'});return}
 v.page=0;
 if(act==='order'){v.direction=v.sort===value&&v.direction==='asc'?'desc':'asc';v.sort=value;v.expanded=true}
 if(act==='remove'){if(value==='_date'){v.from='';v.to=''}else if(value==='_scope')v.scope='all';else delete v.filters[value]}
 if(act==='apply'){
  v.pane='';
  const vals=[...new Set(rows.filter(r=>(v.tab==='all'||r.source_tab===v.tab)&&(!v.profile||v.profile===r.creator_id)).map(r=>requestValue(r,v.column)))].sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
  const picked=[...root.querySelectorAll('[data-history-check]:checked')].map(el=>vals[Number(el.dataset.historyCheck)]);
  if(picked.length)v.filters[v.column]=picked;else delete v.filters[v.column];
 }
 all();
}
for(const type of ['click','input','change'])document.addEventListener(type,historyEvent);
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&archiveView.pane&&e.target.closest?.('#request-archive')&&!modal.open){e.preventDefault();document.querySelector('#request-archive [data-archive-act="pane"][aria-expanded="true"]')?.click()}});

document.addEventListener('click',async e=>{const el=e.target.closest('[data-hub]');if(!el)return;const act=el.dataset.hub;
 if(act==='retry'){hubLoad();return}if(act==='retry-week'){hubWeekLoad(page);return}
 if(act==='content'&&canCreateContent()){const tpl=liveTicketing.getState().templates.find(t=>t.code==='content_request'&&t.enabled);if(tpl)liveTicketing.newTicketForm({template_id:tpl.id,creator_id:el.dataset.forCreator||''});return}
 if(currentRole()!=='admin'||page!=='access-management')return;const s=hubState;
 if(act==='preview')s.preview=!s.preview;
 if(act==='discard')initHub(s.access);
 if(act==='duplicate'){const name=prompt('Name for the new access role')?.trim();if(!name)return;if(!/^[A-Za-z][A-Za-z0-9 _-]{0,39}$/.test(name)||Object.keys(s.draft.roles).some(x=>x.toLowerCase()===name.toLowerCase())||['admin','administrator','super user','constructor','prototype'].includes(name.toLowerCase()))return toast('Choose a unique role name.');s.draft.roles[name]=structuredClone(s.draft.roles[s.role]);s.role=name;s.preview=false}
 if(act==='save'){el.disabled=true;try{const next=await hubRpc('ccm_hub_access',{p_config:s.draft,p_revision:s.access.revision});if(!signedIn()||currentRole()!=='admin')return;initHub(next);toast('Permissions saved')}catch(err){toast(String(err).includes('STALE')?'Permissions changed. Reload before saving.':'Could not save permissions.');el.disabled=false;return}}
 render();
});

const ROUTES={
 "access-management":{label:"Access Management",render:"hubAccess",roles:["admin"]},
 "workspace-profile":{label:"Creator 360",render:"workspaceProfile",roles:["*"]},
 "overview":{label:"Overview",render:"overview",roles:["*"]},
 "my-day":{label:"My Day",render:"myDay",roles:["*"]},
 "my-tickets":{label:"My Tickets",render:"myTickets",roles:["*"]},
 "all-tickets":{label:"All Tickets",render:"allTickets",roles:["*"]},
 "calendar":{label:"Calendar",render:"calendarView",roles:["*"]},
 "model-calendar":{label:"Model Calendar",render:"modelCalendar",roles:["*"]},
 "creators":{label:"Creators",render:"creators",roles:["*"]},
 "departments":{label:"Departments",render:"departmentsView",roles:["*"]},
 "approvals":{label:"Approvals",render:"approvals",roles:["*"]},
 "handovers":{label:"Handovers",render:"handovers",roles:["*"]},
 "marketing":{label:"Marketing",render:"marketing",roles:["*"]},
 "social-intelligence":{label:"Social Intelligence",render:"socialIntelligence",roles:["*"]},
 "historical-data":{label:"Historical Data",render:"historicalData",roles:["*"]},
 "content-requests":{label:"Content Requests",render:"contentRequests",roles:["*"]},
 "ccm-scoring":{label:"CCM Scoring",render:"scores",roles:["*"]},
 "quotas":{label:"Quotas",render:"quotas",roles:["*"]},
 "tracking-links":{label:"Tracking Links",render:"trackingLinks",roles:["*"]},
 "link-health":{label:"Link Health",render:"linkHealth",roles:["*"]},
 "link-dashboard":{label:"Link Dashboard",render:"linkDashboard",roles:["*"]},
 "needs-attention":{label:"Needs Attention",render:"needsAttention",roles:["*"]},
 "link-import":{label:"Link Import",render:"linkImport",roles:["*"]},
 "link-history":{label:"Link History",render:"linkHistory",roles:["*"]},
 "link-metrics":{label:"Link Metrics",render:"linkMetrics",roles:["*"]},
 "trial-reels":{label:"Trial Reels",render:"reels",roles:["*"]},
 "live-tickets":{label:"Live Tickets",render:"liveTickets",roles:["*"]},
 "live-tickets-detail":{label:"Live Tickets",render:"liveTicketsDetail",roles:["*"]},
 "reports":{label:"Reports",render:"reports",roles:["*"]},
 "recurring-requests":{label:"Recurring Requests",render:"recurringView",roles:["*"]},
 "notifications":{label:"Notifications",render:"notifications",roles:["*"]},
 "sla-settings":{label:"SLA Settings",render:"slaSettings",roles:["*"]},
 "department-setup":{label:"Department Setup",render:"departmentSetup",roles:["*"]},
 "global-search":{label:"Global Search",render:"globalSearch",roles:["*"]},
 "settings":{label:"Settings",render:"settings",roles:["*"]},
 "integrations":{label:"Integrations",render:"integrations",roles:["*"]},
 "integration-centre":{label:"Integration Centre",render:"integrationCentre",roles:["admin","management"]},
 "collection-targets":{label:"Collection Targets",render:"collectionTargets",roles:["admin","management","ccm"]},
 "infloww-preview":{label:"Infloww Creator Import",render:"inflowwPreview",roles:["admin"]},
 "revenue-performance":{label:"Revenue & Performance",render:"revenuePerformance",roles:["admin","management","ccm"]},
 "infloww-revenue":{label:"Infloww Revenue",render:"inflowwRevenue",roles:["admin","management","ccm"]},
 "ppv":{label:"PPV",render:"ppv",roles:["*"]},
 "scripts":{label:"Scripts",render:"scripts",roles:["*"]},
 "not-found":{label:"Page not found",render:"notFound",roles:["*"]}
};
// Display-name identifiers from modules and older links map onto stable ids.
const LEGACY_IDS={"Overview":"overview","My Day":"my-day","My Tickets":"my-tickets","All Tickets":"all-tickets","Calendar":"calendar","Model Calendar":"model-calendar","Creators":"creators","Departments":"departments","Approvals":"approvals","Handovers":"handovers","Marketing":"marketing","Social Intelligence":"social-intelligence","Historical Data":"historical-data","Content Requests":"content-requests","CCM Scoring":"ccm-scoring","Quotas":"quotas","Tracking Links":"tracking-links","Link Health":"link-health","Link Dashboard":"link-dashboard","Needs Attention":"needs-attention","Link Import":"link-import","Link History":"link-history","Link Metrics":"link-metrics","Trial Reels":"trial-reels","Live Tickets":"live-tickets","Ticket detail":"live-tickets-detail","Reports":"reports","Recurring Requests":"recurring-requests","Notifications":"notifications","SLA Settings":"sla-settings","Department Setup":"department-setup","Global Search":"global-search","Settings":"settings","Integrations":"integrations","Integration Centre":"integration-centre","Collection Targets":"collection-targets","Infloww Import Preview":"infloww-preview","Infloww Creator Import":"infloww-preview","Infloww Revenue":"infloww-revenue","PPV":"ppv","Scripts":"scripts"};
function routeAllowed(id){
 const r=ROUTES[id];
 if(!r)return false;
 if(!signedIn())return r.roles.includes('*')&&id!=='workspace-profile';
 if(currentRole()==='admin')return true;
 return hubLevel(id)>0&&(r.roles.includes('*')||r.roles.includes(currentRole()));
}
function navGroups(){
 const seen=new Set(),out=[];
 for(const [g,pages] of groups){
  const items=[];
  for(const legacy of pages){
   let id=LEGACY_IDS[legacy];
   if(signedIn()&&id==="integrations"&&routeAllowed("integration-centre"))id="integration-centre";
   if(seen.has(id))continue;
   const r=ROUTES[id];
   if(!routeAllowed(id))continue;
   seen.add(id);
   items.push([id,r.label]);
  }
  if(items.length)out.push([g,items]);
 }
 if(routeAllowed("revenue-performance"))out.push(["Performance",[["revenue-performance",ROUTES["revenue-performance"].label]]]);
 if(routeAllowed('access-management'))out.push(['Security',[['access-management','Access Management']]]);
 if(routeAllowed("collection-targets"))out.push(["Collection",[["collection-targets",ROUTES["collection-targets"].label]]]);
 if(routeAllowed("infloww-preview"))out.push(["Creator Management",[["infloww-preview",ROUTES["infloww-preview"].label]]]);
 return out;
}
const LIVE_PAGES=["content-requests","live-tickets","sla-settings","department-setup","global-search","live-tickets-detail","integration-centre","collection-targets"];
const liveTicketing=createLiveTicketing({canReadHistory:()=>canReadArchive(),canContent:canCreateContent,render,toast,navigate:p=>{go(p)}});
function go(p){
 planSearch='';planScope='open';
 if(signedIn())explicitPage=true;
 let id=LEGACY_IDS[p]||p;
 if(!ROUTES[id]){id="not-found"}
 else if(!routeAllowed(id))id="overview";
 page=id;
 if(signedIn())livePageCache.delete(hubUid()+"|"+id);
 if(signedIn()&&id==='overview'){mg.tab='summary';clearManagementData()}
 if(signedIn()&&['ccm-scoring','quotas'].includes(id)){hubState.serial++;hubState.weekly=null}
 try{localStorage.setItem("ccm-page",id)}catch{}
 try{if(history.state===null||history.state?.route!==id)history.replaceState({route:id},"","#"+id)}catch{}
 filters={};creatorId=null;detailId=null;
 if(signedIn()&&["link-health","tracking-links","needs-attention","link-dashboard","link-import"].includes(id))linkHealthLive.run();
 if(signedIn()&&["integration-centre","collection-targets"].includes(id))collectionLive.run();
 if(signedIn()&&(id==="integration-centre"||id==="infloww-preview"))inflowwLive.ensure(id);
 if(signedIn()&&id==="infloww-revenue")revenueLive.ensure().then(()=>{if(page===id)render()});
 if(signedIn()&&id==="ppv")ppvLive.ensure().then(()=>{if(page===id)render()});
 if(signedIn()&&id==="scripts")ppvScripts.ensure().then(()=>{if(page===id)render()});
 if(signedIn()&&id==="model-calendar")modelCalendarLive.run().then(()=>{if(page===id)render()});
 if(signedIn()&&id==="social-intelligence")socialLive.run();
 if(signedIn()&&['departments','department-setup'].includes(id)&&liveTicketing.getState().loaded)liveTicketing.retry();
 else if(signedIn()&&['overview','my-day','all-tickets','my-tickets','approvals','handovers','content-requests'].includes(id))liveTicketing.updateQueue();
 if(signedIn()&&LIVE_PAGES.includes(id))liveTicketing.ensure().then(()=>{if(page===id)render()});
 if(signedIn())liveTicketing.refreshNotifications().then(ch=>{if(ch&&page===id)render()});
 render()}

// Read-only admin report. Access is also enforced by the database.

document.addEventListener('click',e=>{const el=e.target.closest?.('[data-team-op]');if(!el||!signedIn()||currentRole()!=='admin')return;liveTicketing.teamAction(el.dataset.teamOp,el.dataset.teamId,el.dataset.teamKey)});
document.addEventListener('input',e=>{if(e.target.matches?.('[data-team-find]'))liveTicketing.filterRoster()});
document.addEventListener('change',e=>{if(e.target.matches?.('[data-team-scope]'))liveTicketing.filterRoster()});
function filterDepartments(){
 const root=document.querySelector('.dept-hub');if(!root||!signedIn())return;
 const s=liveTicketing.getState();s.deptQuery=root.querySelector('[data-dept-search-input]').value;s.deptScope=root.querySelector('[data-dept-scope]').value;
 const q=s.deptQuery.toLowerCase().trim();let count=0;
 for(const row of root.querySelectorAll('[data-dept-row]')){
  row.hidden=!row.dataset.deptSearch.includes(q)||Boolean(s.deptScope&&!row.dataset.deptFlags.split(' ').includes(s.deptScope));if(!row.hidden)count++;
 }
 root.querySelector('[data-dept-none]').hidden=count>0;
}
document.addEventListener('input',e=>{if(e.target.matches?.('[data-dept-search-input]'))filterDepartments()});
document.addEventListener('change',e=>{if(e.target.matches?.('[data-dept-scope]'))filterDepartments()});
document.addEventListener('toggle',e=>{
 const row=e.target;if(!row.dataset?.deptRow||!row.isConnected||!signedIn())return;
 const expanded=liveTicketing.getState().expandedDepartments;
 if(row.open)expanded.add(row.dataset.deptRow);else expanded.delete(row.dataset.deptRow);
},true);
function departmentScreen(){queueMicrotask(filterDepartments);return liveTicketing.departmentsView()}

function qualityAllowed(){return signedIn()&&currentRole()==='admin'&&!!hubUid()}
function qualityTime(value){
 if(!value)return 'Unavailable';
 const d=new Date(value);if(!Number.isFinite(d.getTime()))return 'Unavailable';
 const stamp=String(value).includes('T')||String(value).includes(' ');
 return d.toLocaleString('en-GB',{timeZone:'Africa/Johannesburg',day:'numeric',month:'short',year:'numeric',...(stamp?{hour:'2-digit',minute:'2-digit'}:{})});
}
function qualityTable(headers,rows){
 if(!rows.length)return '<p class="muted">No records to review.</p>';
 return '<div class="hq-table"><table><thead><tr>'+headers.map(h=>'<th scope="col">'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(x=>'<td>'+esc(x??'—')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
}
function qualityMatches(rows,query='',reason=''){
 const term=query.trim().toLowerCase().replace(/^@/,'');
 const found=rows.filter(x=>(!reason||x.reason===reason)&&[x.creator,x.platform,x.handle].join(' ').toLowerCase().includes(term));
 return '<p role="status">'+found.length+' of '+rows.length+' accounts</p>'+qualityTable(['Creator','Platform','Handle','Posts','Last post','Review'],found.map(x=>[x.creator,x.platform,x.handle,x.posts,qualityTime(x.last),x.reason]));
}
function qualityReport(r){
 const {failures=[],matches=[],gaps=[],request_review=[],review=[]}=r,cal=r.calendar||{};
 const section=(name,n,html)=>`<details><summary>${esc(name)} <span>(${esc(n)})</span></summary>${html}</details>`;
 const sources=[['Social posts',r.social,r.social_import,r.verified+' verified matches'],['Tracking links',r.link_day,r.link_import,r.links+' links'],['Content requests',r.request_day,r.request_import,r.requests+' archived'],['Revenue',r.revenue,r.revenue_updated,r.revenue_ok+' / '+r.infloww+' accounts'],['Scripts',r.scripts,r.scripts_updated,r.scripts_ok+' / '+r.infloww+' accounts'],['Model calendar',cal.source_last_sync,cal.finished_at,cal.status]];
 const metrics=[['Creators with mapped accounts',r.mapped+' / '+r.creators],['Accounts to review',matches.length],['Accounts with sync errors',failures.length]];
 return `<p class="muted">Checked ${esc(qualityTime(r.checked))} SAST · Read only</p>
 <div class="hq-metrics">${metrics.map(([label,n])=>`<div><strong>${esc(n)}</strong>${esc(label)}</div>`).join('')}</div>
 ${failures.length?'<h3>Sync errors</h3>'+qualityTable(['Account','Type','Revenue error','Scripts error','Last day'],failures.map(x=>[x.display_name,x.account_type,x.revenue,x.scripts,qualityTime(x.last_day)])):''}
 <h3>Latest data</h3>${qualityTable(['Source','Latest record','Last update (SAST)','Coverage'],sources.map(([source,day,stamp,n])=>[source,qualityTime(day),qualityTime(stamp),n]))}
 <p class="muted">Dates show the latest available records. Individual accounts may have gaps. The original quota feed runs through ${esc(qualityTime(r.legacy))}.</p>
 <h3>Review queue</h3>
 ${section('Social accounts',matches.length,`<p>These accounts are excluded from quota totals. Check the creator and handle in Creators → Account mapping before linking.</p><div class="hq-filters"><input type="search" aria-label="Search social accounts" placeholder="Creator, handle or platform"><select aria-label="Review reason"><option value="">All reasons</option>${[...new Set(matches.map(x=>x.reason))].map(reason=>'<option>'+esc(reason)+'</option>').join('')}</select></div><div data-hq-results>${qualityMatches(matches)}</div>`)}
 ${section('Creator coverage gaps',gaps.length,qualityTable(['Creator','Mapped','Social data','Links'],gaps.map(x=>[x.display_name,...[x.mapped,x.social,x.linked].map(v=>v?'Yes':'No')])))}
 ${section('Unmatched content requests',r.unmatched_requests,qualityTable(['Tracker','Source row','Request date'],request_review.map(x=>[String(x.tab).toUpperCase(),x.row,qualityTime(x.date)])))}
 ${section('Tracking link flags',review.reduce((n,x)=>n+Number(x.n),0),qualityTable(['Reason','Open flags'],review.map(x=>[x.reason,x.n])))}`;
}
function showQuality(){
 if(!qualityAllowed()||document.querySelector('dialog.hq'))return;
 const uid=hubUid(),dlg=document.createElement('dialog');dlg.className='hq';dlg.setAttribute('aria-labelledby','hq-heading');
 dlg.innerHTML='<div class="hq-bar"><h2 id="hq-heading">Data quality</h2><button class="small" data-hq-refresh>Refresh</button><button class="small" data-hq-close>Close</button></div><div class="hq-body"></div>';
 const box=dlg.querySelector('.hq-body'),refresh=dlg.querySelector('[data-hq-refresh]');
 const dismiss=()=>{dlg.close();dlg.remove();document.removeEventListener('ccm-signedout',dismiss)};
 dlg.onclose=()=>{dlg.remove();document.removeEventListener('ccm-signedout',dismiss)};
 document.addEventListener('ccm-signedout',dismiss);dlg.querySelector('[data-hq-close]').onclick=dismiss;
 const valid=()=>dlg.open&&qualityAllowed()&&hubUid()===uid;
 async function loadReport(){
  if(!valid())return dismiss();
  refresh.disabled=true;box.innerHTML='<p role="status">Checking the Hub’s latest imports…</p>';
  try{
   const r=await hubRpc('ccm_hub_data_quality',{});
   if(!valid())return dismiss();
   if(!r?.checked)throw Error('Report unavailable');
   box.innerHTML=qualityReport(r);
   const input=box.querySelector('input'),filter=box.querySelector('select'),results=box.querySelector('[data-hq-results]');
   input.oninput=filter.onchange=()=>{if(!valid())return dismiss();results.innerHTML=qualityMatches(r.matches||[],input.value,filter.value)};
  }catch{if(valid())box.innerHTML='<p role="alert">Unable to load the admin report. Check access and select Refresh to retry.</p>';else dismiss()}
  finally{refresh.disabled=false}
 }
 refresh.onclick=loadReport;document.body.append(dlg);dlg.showModal();loadReport();
}
document.addEventListener('click',e=>{if(e.target.closest?.('[data-hq-open]'))showQuality()});
function render(){document.body.className=theme==="dark"?"dark":"";if(!creatorMaster.isDemo()&&!signedIn()){app.innerHTML=creatorMaster.view();return}if(signedIn()&&(hubState.uid!==hubUid()||!hubState.access)){
 app.innerHTML=hubState.error?'<div class="panel"><h2>Access could not be verified</h2><button data-hub="retry">Retry</button> <button data-cm-action="signout">Sign out</button></div>':'<div class="panel">Checking workspace access…</div>';if(!hubState.error)hubLoad();return}
 if(signedIn()&&!routeAllowed(page))page='overview';if(signedIn()&&bootPage){bootPage=false;if(!explicitPage&&!location.hash&&managementAllowed())page='overview';liveTicketing.boot();if(page==="social-intelligence")socialLive.run();if(page==="model-calendar")modelCalendarLive.run()}let unread=signedIn()?0:db.notifications.filter(n=>!n.read).length;const route=ROUTES[page]||ROUTES["not-found"];app.innerHTML='<div class="shell"><aside class="side" id="side"><div class="brand"><div class="logo">LM</div><div><strong>CCM Operations</strong><small>Creator management hub</small></div><button class="ghost navclose" data-act="menu">×</button></div>'+navGroups().map(([g,pages])=>'<div class="navgroup"><small>'+g+'</small>'+pages.map(([id,label])=>'<button class="navitem '+(page===id?"active":"")+'" data-page="'+id+'">'+icon(label.includes("Tickets")?"Tickets":label==='Content Requests'?"Content":label)+'<span>'+label+'</span>'+(id==="approvals"&&(!signedIn()||liveTicketing.getState().loaded&&!liveTicketing.getState().error)?'<span class="pillcount">'+(signedIn()?liveTicketing.getState().tickets:db.tickets).filter(t=>t.status==="Ready for Review").length+'</span>':"")+'</button>').join("")+'</div>').join("")+(qualityAllowed()?'<div class="navgroup"><small>Administration</small><button class="navitem" type="button" data-hq-open aria-haspopup="dialog">'+icon('Overview')+'<span>Data quality</span></button></div>':'')+'<div class="sidefoot">'+(signedIn()?"STAFF SESSION<br>Authenticated · Live Supabase records":"DEMO WORKSPACE<br>Browser-only data · No live integrations")+'</div></aside><main class="main"><header class="top"><div class="inline"><button class="hamburger" data-act="menu">☰</button><strong>'+esc(route.label)+'</strong></div><div class="topright"><button class="small" data-ops="search" title="Global search" aria-label="Global search">⌕ Search</button>'+'<span class="rolelabel muted">'+(signedIn()?'Signed in as '+esc(currentDisplayName()||'staff')+' · '+esc(currentRole()):'View as')+'</span>'+(signedIn()?'':'<select name="actor" id="actor" aria-label="Demo user">'+opt(actorOptions(),actor)+'</select>')+'<button class="small" data-act="theme" title="Toggle theme">'+(theme==="dark"?"☀":"☾")+'</button>'+(!signedIn()||routeAllowed('notifications')?'<button class="small" data-page="notifications" title="Notifications">🔔 '+(signedIn()?liveTicketing.unreadCount():unread)+'</button>':'')+'<div class="avatar">'+esc((signedIn()?(currentDisplayName()||currentRole()||'staff'):actor).split(" ").map(x=>x[0]).slice(0,2).join(""))+'</div></div></header>'+'<div class="content"><div class="demo"><span class="dot"></span> '+(creatorMaster.isDemo()?"Demo Mode · Fictional sample data · Changes stay in this browser · No live systems connected &nbsp;"+btn("Exit demo",'data-cm-exitdemo',"small"):signedIn()?"Live data · Authenticated staff session · "+esc(currentDisplayName()||"Staff")+" · "+esc(currentRole())+" · Staff workspace":page==="historical-data"?"Historical data · Demo or authenticated staging read":page==="link-health"?"Fictional link sample · Review changes stay in this browser · No live verification":"Fictional sample data · Changes stay in this browser · No live systems connected")+'</div>'+view()+'</div></main></div>';if(signedIn()){for(const el of app.querySelectorAll('[data-page]')){const id=LEGACY_IDS[el.dataset.page]||el.dataset.page;if(ROUTES[id]&&!routeAllowed(id))el.remove()}if(!routeAllowed('global-search'))app.querySelector('[data-ops="search"]')?.remove();if(!routeAllowed('sla-settings'))app.querySelectorAll('[data-tk-scan],[data-tk-sla-edit],[data-tk-sla-approve]').forEach(el=>el.remove());if(!routeAllowed('department-setup'))app.querySelectorAll('[data-tk-dept-edit],[data-tk-dept-add],[data-tk-member-toggle]').forEach(el=>el.remove());}}
let overviewMode=localStorage.getItem("ccm-overview-mode")==="kanban"?"kanban":"dashboard";
let boardFilters={scope:"All tickets",q:"",department:"",priority:"",creator:"",overdue:false};
const lanesMeta={"New":["#75849e","Incoming requests"],"Acknowledged":["#5488ce","Ownership accepted"],"In Progress":["#7663dd","Work underway"],"Waiting on Creator":["#bd8c2b","Creator response"],"Waiting on Department":["#bd8c2b","Team response"],"Blocked":["#d35467","Action required"],"Ready for Review":["#2f9caa","Awaiting verification"],"Completed":["#1b9a77","Verified outcomes"]};
function overviewSwitch(){return '<div class="overview-switch" role="group" aria-label="Overview layout"><button data-overview="dashboard" aria-pressed="'+(overviewMode==="dashboard")+'" class="'+(overviewMode==="dashboard"?"selected":"")+'">'+icon("Overview")+' Dashboard</button><button data-overview="kanban" aria-pressed="'+(overviewMode==="kanban")+'" class="'+(overviewMode==="kanban"?"selected":"")+'"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="4" width="5" height="16" rx="1"/><rect x="10" y="4" width="5" height="11" rx="1"/><rect x="17" y="4" width="4" height="14" rx="1"/></svg> Kanban</button></div>'}
function overview(){return overviewMode==="kanban"?kanbanOverview():dashboardOverview()}
function boardRows(){let q=boardFilters.q.toLowerCase().trim();return db.tickets.filter(t=>{if(boardFilters.scope==="My portfolio"&&t.ccm!==actor)return false;if(boardFilters.scope==="Assigned to me"&&t.owner!==actor)return false;if(boardFilters.department&&t.department!==boardFilters.department)return false;if(boardFilters.priority&&t.priority!==boardFilters.priority)return false;if(boardFilters.creator&&String(t.creator)!==boardFilters.creator)return false;if(boardFilters.overdue&&!isOverdue(t))return false;return !q||[t.id,t.title,cname(t.creator),t.ccm,t.owner,t.type,t.department].join(" ").toLowerCase().includes(q)}).sort((a,b)=>Number(isOverdue(b))-Number(isOverdue(a))||priorities.indexOf(a.priority)-priorities.indexOf(b.priority)||new Date(a.due)-new Date(b.due))}
function boardCanMove(t){return t.status!=="Completed"&&actor!=="Creator portal"&&([t.ccm,t.owner,"Management","Administrator"].includes(actor)||activeHandover(db,actor,t.id))}
function boardCard(t){let late=isOverdue(t),move=boardCanMove(t),canVerify=t.status==="Ready for Review"&&actor===t.ccm;return '<article class="kanban-card '+(late?"late":"")+'" data-card="'+esc(t.id)+'" draggable="'+move+'"><div class="kan-card-top"><small>'+esc(t.id)+'</small>'+badge(t.priority)+(late?badge("Overdue"):"")+'</div><button class="kan-title" data-ticket="'+esc(t.id)+'">'+esc(t.title)+'</button><div class="kan-creator"><span class="kan-avatar">'+esc(cname(t.creator).split(" ").map(n=>n[0]).slice(0,2).join(""))+'</span><strong>'+esc(cname(t.creator))+'</strong></div><div class="kan-team">'+esc(t.department)+' · '+esc(t.type)+'</div><div class="kan-owners"><div><span>CCM</span><b>'+esc(t.ccm)+'</b></div><div><span>Owner</span><b>'+esc(t.owner)+'</b></div></div><div class="kan-dates"><div><span>Due</span><b class="'+(late?"danger":"")+'">'+fmt(t.due)+'</b></div><div><span>Follow-up</span><b>'+fmt(t.follow)+'</b></div></div>'+(t.reason&&["Blocked","Waiting on Creator","Waiting on Department"].includes(t.status)?'<div class="kan-reason">'+esc(t.reason)+'</div>':"")+'<div class="kan-card-actions">'+(canVerify?btn("Review & verify",'data-ticket="'+esc(t.id)+'"',"small primary"):btn("Open ticket",'data-ticket="'+esc(t.id)+'"',"small"))+(move?select("move",[{value:"",label:"Move to…"},...statuses.filter(x=>x!==t.status)],"",'aria-label="Move '+esc(t.id)+'" data-board-move="'+esc(t.id)+'"'):"")+'</div></article>'}
function boardLanes(){let rows=boardRows();return '<div class="kanban-scroll" tabindex="0" role="region" aria-label="Kanban board, scroll horizontally to view all ticket stages"><div class="kanban-lanes">'+statuses.map(status=>{let list=rows.filter(t=>t.status===status),[color,desc]=lanesMeta[status];return '<section class="kanban-lane" data-lane="'+esc(status)+'" style="--lane-color:'+color+'"><div class="kan-lane-head"><div><span class="lane-dot"></span><h2>'+esc(status)+'</h2><span class="lane-count">'+list.length+'</span></div><small>'+desc+'</small></div><div class="kan-lane-cards">'+(list.length?list.map(boardCard).join(""):'<div class="kan-empty">No tickets in this stage</div>')+'</div></section>'}).join("")+'</div></div>'}
function kanbanOverview(){let rows=boardRows(),open=rows.filter(t=>t.status!=="Completed");return head("Operations overview","Manage requests by stage or switch back to your reporting dashboard.",overviewSwitch()+btn("＋ New request",'data-act="new"',"primary"))+'<div class="kan-summary"><div><span>Matching tickets</span><strong id="kan-total">'+rows.length+'</strong></div><div><span>Open</span><strong id="kan-open">'+open.length+'</strong></div><div><span>Overdue</span><strong class="danger" id="kan-over">'+open.filter(isOverdue).length+'</strong></div><div><span>Ready for review</span><strong class="good" id="kan-review">'+rows.filter(t=>t.status==="Ready for Review").length+'</strong></div></div><section class="panel kan-toolbar"><div class="kan-scope" role="group" aria-label="Ticket scope">'+["All tickets","My portfolio","Assigned to me"].map(sc=>btn(sc,'data-board-scope="'+sc+'" aria-pressed="'+(boardFilters.scope===sc)+'"',boardFilters.scope===sc?"selected":"")).join("")+'</div><div class="kan-filters"><input type="search" placeholder="Search tickets or creators…" aria-label="Search board" data-board-filter="q" value="'+esc(boardFilters.q)+'">'+select("creator",[{value:"",label:"All creators"},...db.creators.map(c=>({value:c.id,label:c.name}))],boardFilters.creator,'aria-label="Filter by creator" data-board-filter="creator"')+select("department",[{value:"",label:"All departments"},...Object.keys(departments)],boardFilters.department,'aria-label="Filter by department" data-board-filter="department"')+select("priority",[{value:"",label:"All priorities"},...priorities],boardFilters.priority,'aria-label="Filter by priority" data-board-filter="priority"')+'<label class="check"><input type="checkbox" data-board-filter="overdue" '+(boardFilters.overdue?"checked":"")+'>Overdue only</label><button class="small" data-board-clear>Clear</button></div></section><div class="kan-board-caption"><span>Drag cards between stages or use Move to…</span><span>Completed requires CCM verification</span><label class="kan-jump">Jump to stage '+select("jump",[{value:"",label:"Choose stage…"},...statuses],"",'aria-label="Jump to stage" data-board-jump')+'</label></div><div id="kan-board">'+boardLanes()+'</div>'}
function refreshBoard(){let board=document.getElementById("kan-board");if(!board)return;let scroll=board.querySelector(".kanban-scroll")?.scrollLeft||0;board.innerHTML=boardLanes();board.querySelector(".kanban-scroll").scrollLeft=scroll;let rows=boardRows(),open=rows.filter(t=>t.status!=="Completed");for(let [id,n] of [["kan-total",rows.length],["kan-open",open.length],["kan-over",open.filter(isOverdue).length],["kan-review",rows.filter(t=>t.status==="Ready for Review").length]])document.getElementById(id).textContent=n}
function moveBoardTicket(id,status){let t=db.tickets.find(t=>t.id===id);if(!t||!statuses.includes(status)||status===t.status)return;if(!boardCanMove(t)){toast("Only the request CCM, assigned owner or management can move this ticket.");return}if(status==="Completed"){showTicket(id);toast(t.status!=="Ready for Review"?"Submit an outcome for review before CCM verification.":actor!==t.ccm?"The requesting CCM must verify this outcome.":"Use Verify & close to confirm the outcome.");return}let requiresReason=["Blocked","Waiting on Creator","Waiting on Department"].includes(status), requiresOutcome=status==="Ready for Review";if(requiresOutcome&&!readyChecks(t)){toast("Complete all subtasks and ticket dependencies before requesting review.");return}if(requiresReason||requiresOutcome){let field=requiresReason?label("Reason for waiting or blocked status",area("reason",t.reason||"","required"),"full")+label("Next follow-up",input("follow",dateVal(t.follow||iso(4)),"datetime-local","required"),"full"):label("Resolution / delivered outcome",area("resolution",t.resolution||"","required"),"full")+label("Measured result / impact",area("result",t.result||""),"full");simpleForm("Move "+id+" to "+status,field,v=>{if(requiresReason&&!v.reason.trim()||requiresOutcome&&!v.resolution.trim()){toast("Please enter the required details.");return false}let changes={status};if(requiresReason){changes.reason=v.reason.trim();changes.follow=new Date(v.follow).toISOString()}if(requiresOutcome){changes.resolution=v.resolution.trim();changes.result=v.result;changes.reason=""}boardApply(t,changes)});return}boardApply(t,{status,reason:""});refreshBoard();toast(id+" moved to "+status)}
function boardApply(t,changes){if(t.status==="Ready for Review"&&changes.status!=="Ready for Review")changes.creatorApproved=false;if(changes.status!=="New"&&!t.ack)changes.ack=iso();if(!["New","Acknowledged"].includes(changes.status)&&!t.action)changes.action=iso();update(t,changes,"Moved on Kanban board");scan()}
document.addEventListener("click",e=>{let el=e.target.closest("[data-overview],[data-board-scope],[data-board-clear]");if(!el)return;if(el.dataset.overview){overviewMode=el.dataset.overview;localStorage.setItem("ccm-overview-mode",overviewMode);render()}else if(el.dataset.boardScope){boardFilters.scope=el.dataset.boardScope;render()}else{boardFilters={scope:"All tickets",q:"",department:"",priority:"",creator:"",overdue:false};render()}});
document.addEventListener("input",e=>{if(e.target.dataset.boardFilter==="q"){boardFilters.q=e.target.value;refreshBoard()}});
document.addEventListener("change",e=>{if(e.target.hasAttribute("data-board-jump")&&e.target.value){let lane=[...document.querySelectorAll("[data-lane]")].find(l=>l.dataset.lane===e.target.value);let scroller=document.querySelector(".kanban-scroll");if(lane&&scroller)scroller.scrollTo({left:lane.offsetLeft-scroller.querySelector(".kanban-lanes").offsetLeft,behavior:"smooth"});e.target.value="";return}let f=e.target.dataset.boardFilter;if(f&&f!=="q"){boardFilters[f]=e.target.type==="checkbox"?e.target.checked:e.target.value;refreshBoard()}if(e.target.dataset.boardMove&&e.target.value){let status=e.target.value;e.target.value="";moveBoardTicket(e.target.dataset.boardMove,status)}});
let draggingTicket=null;
document.addEventListener("dragstart",e=>{let card=e.target.closest("[data-card]");if(!card||card.draggable!==true)return;draggingTicket=card.dataset.card;e.dataTransfer.setData("text/plain",draggingTicket);e.dataTransfer.effectAllowed="move";card.classList.add("dragging")});
document.addEventListener("dragover",e=>{let lane=e.target.closest("[data-lane]");if(!draggingTicket||!lane)return;e.preventDefault();e.dataTransfer.dropEffect="move";document.querySelectorAll(".kanban-lane.drop-target").forEach(x=>{if(x!==lane)x.classList.remove("drop-target")});lane.classList.add("drop-target")});
document.addEventListener("dragleave",e=>{let lane=e.target.closest("[data-lane]");if(lane&&!lane.contains(e.relatedTarget))lane.classList.remove("drop-target")});
document.addEventListener("drop",e=>{let lane=e.target.closest("[data-lane]");if(!lane||!draggingTicket)return;e.preventDefault();let id=draggingTicket;draggingTicket=null;document.querySelectorAll(".dragging,.drop-target").forEach(x=>x.classList.remove("dragging","drop-target"));moveBoardTicket(id,lane.dataset.lane)});
document.addEventListener("dragend",()=>{draggingTicket=null;document.querySelectorAll(".dragging,.drop-target").forEach(x=>x.classList.remove("dragging","drop-target"))});
function dashboardOverview(){let active=openTickets(),mine=active.filter(t=>t.ccm===actor),over=active.filter(isOverdue),reviews=active.filter(t=>t.status==="Ready for Review"),completed=db.tickets.filter(t=>t.status==="Completed"),compliance=db.tickets.filter(t=>sla(t,db.settings).every(v=>v.met)).length;return head("Operations overview","Your central view of creator requests, workload and deadlines.",overviewSwitch()+btn("＋ New request",'data-act="new"',"primary"))+'<div class="kpis">'+kpi("Open tickets",active.length,mine.length+" in your portfolio","▤")+kpi("Overdue",'<span class="danger">'+over.length+'</span>',"Requires follow-up","◷")+kpi("Awaiting verification",reviews.length,"CCM action required","✓")+kpi("SLA within target",Math.round(compliance/Math.max(1,db.tickets.length)*100)+"%","Across demonstration tickets","◉")+'</div><div class="split"><section class="panel"><h2>Department workload</h2>'+Object.keys(departments).map(d=>{let n=active.filter(t=>t.department===d).length;return '<div class="barrow"><span>'+d+'</span><div class="bar"><i style="width:'+n/Math.max(1,...Object.keys(departments).map(x=>active.filter(t=>t.department===x).length))*100+'%"></i></div><strong>'+n+'</strong></div>'}).join("")+'</section><section class="panel"><h2>Needs your attention</h2>'+[...active].sort((a,b)=>new Date(a.due)-new Date(b.due)).slice(0,5).map(t=>'<div class="listitem"><div><button class="ticket-title" data-ticket="'+t.id+'">'+esc(t.title)+'</button><br><small>'+cname(t.creator)+' · '+fmt(t.due)+'</small></div>'+badge(isOverdue(t)?"Overdue":t.status)+'</div>').join("")+'<button data-page="My Tickets" class="small" style="margin-top:12px">View my tickets</button></section></div>'+ticketTable(active.slice(0,7),"Recent requests")+ '<div class="split"><section class="panel"><h2>My upcoming follow-ups</h2>'+mine.sort((a,b)=>new Date(a.follow)-new Date(b.follow)).slice(0,4).map(t=>'<div class="listitem"><button class="ticket-title" data-ticket="'+t.id+'">'+esc(t.title)+'</button><small>'+fmt(t.follow)+'</small></div>').join("")+'</section><section class="panel"><h2>Verified outcomes</h2><div class="metric">'+completed.length+'</div><p class="muted">CCM confirmed completed requests.</p><button data-page="Reports">View reports</button></section></div>'}
function ticketTable(ts,title="Tickets"){let heads=[["id","Ticket / request"],["creator","Creator"],["ccm","Requesting CCM"],["department","Department / owner"],["priority","Priority"],["status","Status"],["due","Due / follow-up"]];return '<div class="panel" style="padding:0;overflow:hidden"><div class="tablehead"><h2>'+title+'</h2><span class="muted">'+ts.length+' records</span></div>'+table(heads.map(([k,v])=>'<span data-sort="'+k+'">'+v+(sort.key===k?(sort.asc?" ↑":" ↓"):"")+'</span>'),ts.map(t=>'<tr data-ticket="'+t.id+'"><td><strong>'+esc(t.title)+'</strong><small>'+t.id+' · '+esc(t.type)+'</small></td><td>'+cname(t.creator)+'</td><td>'+esc(t.ccm)+'</td><td>'+esc(t.department)+'<br><small>'+esc(t.owner)+'</small></td><td>'+badge(t.priority)+'</td><td>'+badge(t.status)+(isOverdue(t)?' '+badge("Overdue"):"")+'</td><td class="'+(isOverdue(t)?"danger":"")+'">'+fmt(t.due)+'<br><small>Follow-up '+fmt(t.follow)+'</small></td></tr>'))+'</div>'}
function filtered(){let a=db.tickets.filter(t=>page==="my-tickets"?t.ccm===actor||t.owner===actor:page==="approvals"?t.status==="Ready for Review":page==="content-requests"?["Content","Production / Editing"].includes(t.department):true);let q=(filters.q||"").toLowerCase();a=a.filter(t=>!q||[t.id,t.title,t.description,cname(t.creator),t.ccm,t.department,t.owner,t.type].join(" ").toLowerCase().includes(q));for(let k of ["creator","ccm","department","owner","status","priority"])if(filters[k])a=a.filter(t=>String(t[k])===filters[k]);if(filters.overdue)a=a.filter(isOverdue);if(filters.due)a=a.filter(t=>new Date(t.due).toISOString().slice(0,10)<=filters.due);return a.sort((a,b)=>String(a[sort.key]).localeCompare(String(b[sort.key]))*(sort.asc?1:-1))}
function tickets(){let f=(k,arr)=>select(k,[{value:"",label:"All "+k+"s"},...arr],filters[k]||"",'data-filter="'+k+'"');return head((ROUTES[page]||{}).label||page,page==="approvals"?"Review department outcomes and verify before closing.":"Search, filter and manage requests across your portfolio.",btn("Paste WhatsApp",'data-act="whatsapp"')+btn("＋ New request",'data-act="new"',"primary"))+'<div class="filters"><input class="search" placeholder="Search ticket, creator, request…" data-filter="q" value="'+esc(filters.q||"")+'">'+f("creator",db.creators.map(c=>({value:c.id,label:c.name})))+f("ccm",ccms)+f("department",Object.keys(departments))+f("owner",[...Object.values(owners),...ccms])+f("status",statuses)+f("priority",priorities)+'<label>Due by'+input("due",filters.due||"","date",'data-filter="due"')+'</label><label class="check"><input type="checkbox" data-filter="overdue" '+(filters.overdue?"checked":"")+'>Overdue only</label><button data-act="clear">Clear filters</button></div>'+savedViewsBar()+ticketTable(filtered(),page)}
function showModal(title,body,footer="",formId=""){modal.innerHTML='<div class="modalhead"><h2>'+title+'</h2><button data-act="close" aria-label="Close">×</button></div><div class="modalbody">'+body+'</div>'+(footer?'<div class="modalfoot">'+footer+'</div>':"");if(!modal.open)modal.showModal()}
function newForm(pref={},edit=null){let t=edit||pref,d=t.department||"Marketing";showModal(edit?"Edit "+t.id:"New CCM request",'<form id="ticketform" class="fieldgrid">'+label("Creator / model *",select("creator",db.creators.map(c=>({value:c.id,label:c.name})),t.creator||db.creators[0].id,"required"))+label("Requesting CCM",select("ccm",ccms,t.ccm|| (ccms.includes(actor)?actor:ccms[0]),edit&&!["Management","Administrator"].includes(actor)?'disabled':"required"))+label("Department *",select("department",Object.keys(departments),d,'id="dept"'))+label("Request type *",select("type",departments[d],t.type||departments[d][0],'id="requesttype"'))+label("Priority *",select("priority",priorities,t.priority||"Normal",'id="priority"')+'<small id="priorityhelp">'+priorityInfo[t.priority||"Normal"]+'</small>')+label("Priority justification (required for High / Critical)",input("priorityReason",t.priorityReason||"","text","placeholder='What makes this time-sensitive?'"),"full")+label("Impact / risk",select("impact",impacts,t.impact||impacts[0]))+label("Title *",input("title",t.title,"text","required maxlength=150"),"full")+label("Request description *",area("description",t.description,"required placeholder='Context, expected outcome and evidence'"),"full")+'<div id="templatefields" class="full fieldgrid">'+templateFields(d,t.fields||{},t.type||departments[d][0])+'</div>'+label("Assigned action owner *",select("owner",[...Object.values(owners),...ccms],t.owner||owners[d],'id="owner"'))+label("Required deadline *",input("due",dateVal(t.due||iso(24)),"datetime-local","required"))+label("Next follow-up *",input("follow",dateVal(t.follow||iso(4)),"datetime-local","required"))+label("Evidence / resource links (one per line)",area("evidence",(t.evidence||[]).join("\n"),"placeholder='https://… or reference'"))+label("Attach supporting files (browser-local, max 2 MB each)",'<input type="file" name="files" multiple accept="image/*,video/*,.pdf,.txt,.csv,.docx">',"full")+'<label class="check full"><input type="checkbox" name="creatorApproval" '+(t.creatorApproval?"checked":"")+'>Creator approval required before CCM verification</label><div id="duplicate-warning" class="full"></div><label class="check full" id="duplicate-confirm" style="display:none"><input type="checkbox" name="confirmDuplicate">This is a separate issue, not an existing open ticket</label><div class="note full">CCM verification is mandatory. The request owner remains visible throughout the workflow.</div></form>',btn("Cancel",'data-act="close"')+'<button class="primary" type="submit" form="ticketform">'+(edit?"Save changes":"Submit request")+'</button>');let f=document.querySelector("#ticketform");f.dataset.edit=edit?.id||"";f.addEventListener("submit",saveTicket);refreshDuplicate()}
function templateFields(d,values,type){return (requestFields[type]||templates[d]).map(s=>label(s+" *",input("field_"+s,values[s]||"","text","required placeholder='Add "+esc(s.toLowerCase())+"'"))).join("")}
async function saveTicket(e){e.preventDefault();let f=e.target,fd=new FormData(f),d=Object.fromEntries(fd);let files=[...f.elements.files.files];if(files.some(x=>x.size>2*1024*1024)){toast("Each attachment must be 2 MB or less.");return}let attachments=await Promise.all(files.map(file=>new Promise(resolve=>{let r=new FileReader();r.onload=()=>resolve({name:file.name,url:r.result});r.readAsDataURL(file)})));let existing=db.tickets.find(t=>t.id===f.dataset.edit),values={creator:+d.creator,ccm:existing&&!["Management","Administrator"].includes(actor)?existing.ccm:d.ccm,department:d.department,type:d.type,priority:d.priority,impact:d.impact,title:d.title.trim(),description:d.description.trim(),owner:d.owner,due:new Date(d.due).toISOString(),follow:new Date(d.follow).toISOString(),evidence:d.evidence.split("\n").filter(Boolean),attachments:[...(existing?.attachments||[]),...attachments],fields:Object.fromEntries(Object.entries(d).filter(([k])=>k.startsWith("field_")).map(([k,v])=>[k.slice(6),v])),creatorApproval:!!d.creatorApproval,priorityReason:d.priorityReason?.trim()||"",subtasks:existing?.subtasks||[],dependencies:existing?.dependencies||[]};if(values.ccm===values.owner){toast("Requesting CCM and action owner must be different people.");return}if(!values.title||!values.description){toast("Title and description are required.");return}if(["Critical","High"].includes(values.priority)&&!values.priorityReason){toast("Add a justification for Critical or High priority.");return}let missing=Object.entries(values.fields).filter(([k,v])=>!String(v).trim());if(missing.length){toast("Complete the request template: "+missing[0][0]);return}let dup=duplicateTickets(db,{...values,id:existing?.id});if(!existing&&dup.length&&!f.elements.confirmDuplicate.checked){toast("Review the similar open requests or confirm this is a separate issue.");return}if(existing){if(existing.status==="Completed"){toast("Completed records are read-only; reopen to edit.");return}if(!canEditTicket(existing)){toast("Only the requesting CCM or management can edit request details.");return}if(existing.ccm!==values.ccm&&!["Management","Administrator"].includes(actor)){toast("Only management may change the requesting CCM.");return}if(existing.ccm!==values.ccm){existing.ownershipHistory??=[];existing.ownershipHistory.push({from:existing.ccm,to:values.ccm,at:iso(),by:actor})}if(existing.creatorApproval!==values.creatorApproval||existing.creator!==values.creator){values.creatorApproved=false}update(existing,values,"Request details updated");toast("Ticket updated")}else{let t={...values,id:"CCM-"+db.next++,status:"New",created:iso(),reason:"",resolution:"",result:"",verified:false,creatorApproved:false,ack:null,action:null,closed:null,comments:[],audit:[],escalation:0};audit(t,"Created by "+actor+"; assigned to "+t.owner);db.tickets.unshift(t);notify(t.id+" assigned to "+t.owner);toast("Request created · "+t.id)}persist();modal.close();render()}
function whatsapp(){showModal("Paste WhatsApp message",'<p class="muted">Paste a message to prefill a draft. This demo uses local keyword matching, not a live WhatsApp or AI connection.</p><form id="waform">'+label("Message",area("message","Hey, Avery Brooks’s Instagram tracking link isn’t working again. Can marketing fix it before tomorrow’s campaign?","required"))+'</form>',btn("Cancel",'data-act="close"')+'<button class="primary" form="waform">Extract draft</button>');document.querySelector("#waform").onsubmit=e=>{e.preventDefault();let s=e.target.elements.message.value,l=s.toLowerCase(),c=db.creators.find(c=>l.includes(c.name.toLowerCase())),d=/track|social|campaign|instagram/.test(l)?"Marketing":/edit|revision/.test(l)?"Production / Editing":/content|shoot/.test(l)?"Content":/chatter|chat/.test(l)?"Chat":/report|metric/.test(l)?"Data":"Tech / Account Access";let type=departments[d].find(x=>l.includes(x.toLowerCase()))||departments[d][0];let platform=["Instagram","TikTok","X","Reddit"].find(p=>p==="X"?/\btwitter\b/.test(l):l.includes(p.toLowerCase())),url=s.match(/https?:\/\/[^\s]+/)?.[0],urgent=/urgent|tomorrow|asap/.test(l),fields={};if(type==="Broken tracking link"){if(platform)fields.Platform=platform;if(url)fields["Broken tracking URL"]=url}newForm({creator:c?.id,department:d,type,title:type,description:s,priority:urgent?"High":"Normal",priorityReason:urgent?"Message mentions a time-sensitive request; confirm priority.":"",fields,evidence:url?[url]:[],due:iso(24)});toast("Draft extracted — review all fields before submitting")}}
function showTicket(id){let t=db.tickets.find(x=>x.id===id);if(!t)return;detailId=id;let repeats=db.tickets.filter(x=>x.id!==id&&x.creator===t.creator&&x.department===t.department&&x.type===t.type);let canVerify=actor===t.ccm&&actor!==t.owner, creatorMode=actor==="Creator portal",canAction=!creatorMode&&(actor===t.owner||actor===t.ccm||activeHandover(db,actor,t.id)||actor==="Management"||actor==="Administrator");let statusesAllowed=t.status==="Completed"?[]:statuses.filter(s=>s!=="Completed");let notes=t.comments.filter(c=>!creatorMode||c.visibility==="Creator-facing");let attachments=(t.attachments||[]).map(a=>'<a download="'+esc(a.name)+'" href="'+esc(a.url)+'">'+esc(a.name)+'</a>').join(" · ");let body='<div class="detailtop"><div><div class="inline">'+badge(t.status)+badge(t.priority)+(isOverdue(t)?badge("Overdue"):"")+'</div><h2>'+esc(t.title)+'</h2><small>'+t.id+' · '+cname(t.creator)+' · '+esc(t.type)+'</small></div>'+(canEditTicket(t)&&t.status!=="Completed"?btn("Edit request",'data-edit="'+id+'"'):"")+'</div><div class="grid" style="margin-top:16px"><div class="note"><small>Requesting CCM</small><br><strong>'+esc(t.ccm)+'</strong><br><small>Creator outcome owner</small></div><div class="note"><small>Action owner · '+esc(t.department)+'</small><br><strong>'+esc(t.owner)+'</strong></div><div class="note"><small>Submitted · Required deadline</small><br>'+fmt(t.created)+' · <strong>'+fmt(t.due)+'</strong></div><div class="note"><small>Next follow-up</small><br><strong>'+fmt(t.follow)+'</strong><br><small>'+esc(t.impact)+'</small></div></div><h3>Request context</h3><p style="white-space:pre-wrap">'+esc(t.description)+'</p>'+(t.priorityReason?'<div class="note"><strong>Priority justification</strong><p>'+esc(t.priorityReason)+'</p></div>':"")+''+Object.entries(t.fields||{}).map(([k,v])=>v?'<div class="listitem"><small>'+esc(k)+'</small><span>'+esc(v)+'</span></div>':"").join("")+'<h3>Evidence / resources</h3><div class="taglinks">'+t.evidence.map(s=>/^https?:/.test(s)?'<a target="_blank" rel="noreferrer" href="'+safeURL(s)+'">'+esc(s)+'</a>':'<span>'+esc(s)+'</span>').join(" · ")+attachments+'</div>'+(t.reason?'<div class="note warning">Waiting / blocked reason: '+esc(t.reason)+'</div>':"")+(repeats.length?'<div class="note warning">Recurring request: '+repeats.length+' similar ticket(s) · '+repeats.map(x=>'<button class="small" data-ticket="'+x.id+'">'+x.id+'</button>').join(" ")+'</div>':"")+'<h3>SLA tracking</h3><div class="grid3">'+sla(t,db.settings).map(x=>'<div class="note"><small>'+x.label+'</small><br><strong class="'+(x.met?"good":"danger")+'">'+x.elapsed.toFixed(1)+'h / '+x.limit+'h</strong><br><small>'+(x.done?"Recorded":x.met?"Within target":"Breached")+'</small></div>').join("")+'</div><small>Escalation: '+["None","Owner / CCM","Department HOD","Senior management"][t.escalation]+'</small><h3>Resolution & verification</h3><p>'+esc(t.resolution||"No resolution submitted.")+'</p><p class="muted">Measured result: '+esc(t.result||"Not recorded")+'</p><div class="inline">'+badge(t.verified?"Completed":"CCM verification pending")+(t.creatorApproval?badge(t.creatorApproved?"Approved":"Creator approval required"):"")+'</div>';
if(!creatorMode)body+=ticketExtras(t,canAction);if(canAction&&statusesAllowed.length)body+='<form id="statusform" class="fieldgrid note">'+label("Update status",select("status",statusesAllowed,t.status,'id="statuspick"'))+label("Next follow-up",input("follow",dateVal(t.follow),"datetime-local","required"))+label("Waiting / blocked reason",area("reason",t.reason),"full")+label("Resolution / delivered outcome",area("resolution",t.resolution),"full")+label("Measured result / impact",area("result",t.result),"full")+'<div class="actions full"><button class="primary">Save update</button></div></form>';
if(t.status==="Ready for Review"){body+='<div class="actions" style="margin:12px 0">'+(t.creatorApproval&&!t.creatorApproved&&(creatorMode||canVerify)?btn("Record creator approval",'data-act="creatorapprove"',"primary"):"")+(canVerify?btn("Verify & close",'data-act="verify" '+(t.creatorApproval&&!t.creatorApproved||!readyChecks(t)?"disabled":""),"primary")+btn("Return for changes",'data-act="return"'):"<small>Switch to "+esc(t.ccm)+" to verify.</small>")+'</div>'}if(t.status==="Completed"&&canVerify)body+=btn("Reopen request",'data-act="return"');
body+='<h3>Comments / updates</h3>'+notes.map(c=>'<div class="note"><div class="inline"><strong>'+esc(c.author)+'</strong>'+badge(c.visibility)+'<small>'+fmt(c.at)+'</small></div><div style="white-space:pre-wrap">'+esc(c.text)+'</div></div>').join("")+'<form id="commentform">'+label("Add update",area("text","","required"))+'<div class="actions" style="margin-top:8px">'+select("visibility",creatorMode?["Creator-facing"]:["Internal","Creator-facing"],creatorMode?"Creator-facing":"Internal")+'<button class="primary">Post update</button></div></form>';
if(!creatorMode)body+='<h3>Audit trail</h3><div class="timeline">'+t.audit.map(a=>'<div><strong>'+esc(a.by)+'</strong> <small>'+fmt(a.at)+'</small><br>'+esc(a.text)+'</div>').join("")+'</div>';showModal(t.id,body,btn("Close",'data-act="close"'));let sf=document.querySelector("#statusform");if(sf)sf.onsubmit=e=>{e.preventDefault();let d=Object.fromEntries(new FormData(sf));if(["Blocked","Waiting on Creator","Waiting on Department"].includes(d.status)&&!d.reason.trim()){toast("A reason is required for waiting or blocked tickets.");return}if(d.status==="Ready for Review"&&(!d.resolution.trim()||!readyChecks(t))){toast("Enter a resolution and complete all subtasks and dependencies before requesting review.");return}let changes={status:d.status,follow:new Date(d.follow).toISOString(),reason:d.reason,resolution:d.resolution,result:d.result};if(t.status==="Ready for Review"&&(d.status!==t.status||d.resolution!==t.resolution))changes.creatorApproved=false;if(d.status!=="New"&&!t.ack)changes.ack=iso();if(!["New","Acknowledged"].includes(d.status)&&!t.action)changes.action=iso();update(t,changes);render();showTicket(id);toast("Status and details updated")};document.querySelector("#commentform").onsubmit=e=>{e.preventDefault();let d=Object.fromEntries(new FormData(e.target));if(!d.text.trim())return;t.comments.push({author:actor,at:iso(),text:d.text,visibility:d.visibility});audit(t,"Added "+d.visibility+" comment");notify(t.id+" · New "+d.visibility.toLowerCase()+" update","comment");persist();showTicket(id);toast("Update posted")}}
function creators(){if(creatorId){let c=db.creators.find(c=>c.id===creatorId),ts=db.tickets.filter(t=>t.creator===c.id);return head(c.name,c.niche+" · Assigned CCM: "+c.ccm,btn("Back to creators",'data-act="backcreators"')+btn("Social intelligence",'data-si-creator="'+c.id+'"')+btn("New request",'data-newcreator="'+c.id+'"',"primary"))+'<div class="kpis">'+kpi("Open requests",ts.filter(t=>t.status!=="Completed").length,"Portfolio")+kpi("Overdue",ts.filter(isOverdue).length,"Requires attention")+kpi("Weekly score",c.score+"/10","CCM review")+kpi("Quota progress",c.posts+"/"+c.quota,"Posts delivered")+'</div><div class="split"><div class="panel"><h2>Creator resources</h2>'+Object.entries(c.resources).map(([k,v])=>'<div class="listitem"><span>'+esc(k)+'</span><a href="'+safeURL(v)+'" target="_blank" rel="noreferrer">Open demo link</a></div>').join("")+btn("Edit resources",'data-resources="'+c.id+'"')+'</div><div class="panel"><h2>Marketing snapshot</h2>'+["views","posts","clicks","revenue","visits"].map(k=>'<div class="listitem"><span>'+k+'</span><strong>'+db.marketing.filter(x=>x.creator===c.id).reduce((s,x)=>s+x[k],0).toLocaleString()+'</strong></div>').join("")+'</div></div>'+ticketTable(ts,"Creator request history")}return head("Creator 360","Creator portfolios, operational history, performance and resources.")+'<div class="grid3">'+db.creators.map(c=>'<div class="panel"><div class="inline"><div class="avatar">'+c.name.split(" ").map(x=>x[0]).join("")+'</div><div><h3 style="margin:0">'+esc(c.name)+'</h3><small>'+esc(c.niche)+'</small></div></div><div class="listitem"><small>Assigned CCM</small><strong>'+esc(c.ccm)+'</strong></div><div class="listitem"><small>Open requests</small><strong>'+openTickets().filter(t=>t.creator===c.id).length+'</strong></div><div class="listitem"><small>Weekly score</small><strong>'+c.score+'/10</strong></div><button data-creator="'+c.id+'" style="width:100%;margin-top:12px">View creator profile</button></div>').join("")+'</div>'}
function departmentsView(){let a=openTickets();return head("Department workload","See what each department owes the CCM team and who is responsible.",btn("Manage capacity",'data-ops="capacity"'))+capacitySummary()+'<div class="grid3">'+Object.keys(departments).map(d=>{let rows=a.filter(t=>t.department===d);return '<div class="panel"><h2>'+esc(d)+'</h2><small>Lead action owner: '+esc(owners[d])+'</small><div class="listitem"><span>Open tickets</span><strong>'+rows.length+'</strong></div><div class="listitem"><span>Overdue</span><strong class="danger">'+rows.filter(isOverdue).length+'</strong></div><div class="listitem"><span>Awaiting review</span><strong>'+rows.filter(t=>t.status==="Ready for Review").length+'</strong></div><div class="bar"><i style="width:'+Math.min(rows.length/Math.max(1,capacityFor(db,owners[d]))*100,100)+'%"></i></div><small>Capacity: '+rows.length+'/'+capacityFor(db,owners[d])+' open tickets</small><button data-department="'+esc(d)+'" style="width:100%;margin-top:12px">Open department queue</button></div>'}).join("")+'</div>'}
function handovers(){let a=openTickets().filter(t=>t.ccm===actor||activeHandover(db,actor,t.id));return head("Handovers","Prepare a coverage summary with live ticket links.",btn("Create handover",'data-act="handover"',"primary"))+'<div class="panel"><h2>Outstanding issues · '+esc(actor)+'</h2>'+a.map(t=>'<div class="listitem"><div><button class="ticket-title" data-ticket="'+t.id+'">'+esc(t.title)+'</button><br><small>'+cname(t.creator)+' · '+t.owner+' · Follow-up '+fmt(t.follow)+'</small></div>'+badge(t.status)+'</div>').join("")+(!a.length?'<p class="muted">No outstanding items for this demo user.</p>':"")+'</div><div class="panel" style="margin-top:16px"><h2>Saved handovers</h2>'+db.handover.map(h=>'<div class="listitem"><div><strong>'+esc(h.from)+' → '+esc(h.to)+'</strong><p>'+esc(h.note)+'</p><small>'+fmt(h.at)+(h.endsAt?" · Coverage ends "+fmt(h.endsAt):" · Historical handover")+'</small></div><div>'+h.ids.map(id=>btn(id,'data-ticket="'+id+'"',"small")).join(" ")+'</div></div>').join("")+(!db.handover.length?'<p class="muted">No saved handovers yet.</p>':"")+'</div>'}
function reports(){let a=db.tickets,done=a.filter(t=>t.verified),avg=(k)=>{let rows=a.filter(t=>t[k]);return rows.length?(rows.reduce((s,t)=>s+hours(t.created,t[k]),0)/rows.length).toFixed(1)+"h":"—"},within=a.filter(t=>sla(t,db.settings).every(s=>s.met)).length;let recurrence={};a.forEach(t=>{let k=cname(t.creator)+" · "+t.department+" · "+t.type;recurrence[k]=(recurrence[k]||0)+1});return head("Management reporting","Live calculations from the fictional ticket database.",btn("Export tickets CSV",'data-act="export"'))+'<div class="kpis">'+kpi("Ticket volume",a.length,"All requests")+kpi("Avg. acknowledgement",avg("ack"),"Recorded responses")+kpi("Avg. action start",avg("action"),"Recorded action timestamps")+kpi("Avg. resolution",avg("closed"),"Verified closed tickets")+'</div><div class="kpis">'+kpi("SLA compliance",Math.round(within/Math.max(a.length,1)*100)+"%","Current elapsed-time targets")+kpi("Verified completion",done.length,"CCM verified")+kpi("Overdue",a.filter(isOverdue).length,"Open requests")+kpi("Escalated",a.filter(t=>t.escalation).length,"Any escalation level")+'</div><div class="split"><div class="panel"><h2>Department bottlenecks</h2>'+Object.keys(departments).map(d=>{let rows=a.filter(t=>t.department===d),n=rows.filter(isOverdue).length;return '<div class="barrow"><span>'+d+'</span><div class="bar"><i class="red" style="width:'+n/Math.max(rows.length,1)*100+'%"></i></div><strong>'+n+'/'+rows.length+'</strong></div>'}).join("")+'</div><div class="panel"><h2>Recurring issues</h2>'+Object.entries(recurrence).filter(([k,n])=>n>1).map(([k,n])=>'<div class="listitem"><span>'+esc(k)+'</span>'+badge(n+" repeats")+'</div>').join("")+'<h2 style="margin-top:22px">Owner workload</h2>'+Object.values(owners).map(o=>'<div class="listitem"><span>'+o+'</span><strong>'+openTickets().filter(t=>t.owner===o).length+'</strong></div>').join("")+'</div></div>'}
const marketingKeys=["views","posts","clicks","revenue","visits"],marketLabels=["Social views","Posts published","Tracked clicks","Tracked revenue","Profile visits"];
function marketing(){let rows=db.marketing.filter(r=>r.day>=marketStart&&r.day<=marketEnd),key={Creator:"creator",Platform:"platform","Service type":"service",Manager:"manager",Day:"day"}[marketingView],groups={};for(let r of rows){let group=r[key];(groups[group]??=[]).push(r)}let sums=rs=>marketingKeys.map(k=>rs.reduce((n,r)=>n+Number(r[k]||0),0)),print=(n,i)=>i===3?"$"+n.toLocaleString():n.toLocaleString();let pairs=Object.entries(groups);pairs.sort((a,b)=>{let ai=marketingKeys.indexOf(sort.key);return (ai>=0?sums(a[1])[ai]-sums(b[1])[ai]:a[0].localeCompare(b[0]))*(sort.asc?1:-1)});return head("Marketing performance","All five reporting views use the same sample performance dataset.",btn("Import sample CSV",'data-act="import"'))+'<div class="panel" style="margin-bottom:16px"><div class="tabs">'+["Creator","Platform","Service type","Manager","Day"].map(x=>btn(x,'data-market="'+x+'"',x===marketingView?"active":"")).join("")+'</div><div class="inline">'+label("From",input("start",marketStart,"date",'id="marketstart"'))+label("To",input("end",marketEnd,"date",'id="marketend"'))+'</div></div><div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(145px,1fr))">'+sums(rows).map((n,i)=>kpi(marketLabels[i],print(n,i),"Selected period")).join("")+'</div>'+table([marketingView,...marketingKeys.map((k,i)=>'<span data-sort="'+k+'">'+marketLabels[i]+'</span>')],pairs.flatMap(([g,rs])=>['<tr data-expand="'+esc(g)+'"><td><strong>'+(expanded.has(g)?"− ":"＋ ")+esc(key==="creator"?cname(g):g)+'</strong><small>'+rs.length+' records</small></td>'+sums(rs).map((n,i)=>'<td>'+print(n,i)+'</td>').join("")+'</tr>',...(expanded.has(g)?rs.map(r=>'<tr><td style="padding-left:32px"><small>'+esc(cname(r.creator)+" · "+r.platform+" · "+r.day)+'</small></td>'+marketingKeys.map((k,i)=>'<td>'+print(r[k],i)+'</td>').join("")+'</tr>'):[])]))}
function scores(){return head("CCM weekly scoring","Review creator performance and record a score out of 10.")+table(["Creator","CCM","Weekly score","Review notes",""],db.creators.map(c=>'<tr><td><strong>'+esc(c.name)+'</strong></td><td>'+esc(c.ccm)+'</td><td><div class="inline"><div class="bar" style="width:100px"><i class="green" style="width:'+c.score*10+'%"></i></div><strong>'+c.score+'/10</strong></div></td><td>'+esc(c.scoreNote||"Sample weekly assessment")+'</td><td>'+btn("Edit score",'data-score="'+c.id+'"',"small")+'</td></tr>'))}
function quotas(){return head("Creator quotas","Monitor content delivery against weekly creator targets.")+table(["Creator","Target","Delivered","Progress",""],db.creators.map(c=>'<tr><td><strong>'+esc(c.name)+'</strong></td><td>'+c.quota+'</td><td>'+c.posts+'</td><td><div class="inline"><div class="bar" style="width:120px"><i style="width:'+Math.min(100,c.posts/Math.max(c.quota,1)*100)+'%"></i></div>'+Math.round(c.posts/Math.max(c.quota,1)*100)+'%</div></td><td>'+btn("Edit quota",'data-quota="'+c.id+'"',"small")+'</td></tr>'))}
function links(){return head("Tracking links","Manage fictional tracking URLs and monitor link issues.",btn("Link Health",'data-page="Link Health"')+btn("＋ Add link",'data-act="addlink"',"primary"))+table(["Creator","Platform","Tracking URL","Clicks","Status",""],db.links.map((l,i)=>'<tr><td>'+esc(cname(l.creator))+'</td><td>'+esc(l.platform)+'</td><td><a href="'+safeURL(l.url)+'" target="_blank" rel="noreferrer">'+esc(l.url)+'</a></td><td>'+l.clicks+'</td><td>'+badge(l.status)+'</td><td>'+btn("Edit",'data-link="'+i+'"',"small")+' '+btn("Raise ticket",'data-linkticket="'+i+'"',"small")+'</td></tr>'))}
function reels(){return head("Trial reels","Track planned tests, performance and publication status.",btn("＋ Add reel",'data-act="addreel"',"primary"))+table(["Creator","Reel","Platform","Status","Views",""],db.reels.map((r,i)=>'<tr><td>'+esc(cname(r.creator))+'</td><td><strong>'+esc(r.title)+'</strong></td><td>'+esc(r.platform)+'</td><td>'+badge(r.status)+'</td><td>'+r.views.toLocaleString()+'</td><td>'+btn("Edit",'data-reel="'+i+'"',"small")+'</td></tr>'))}
function notifications(){return head("Notifications","Local demo notifications generated by assignments, status changes and SLA checks.",btn("Check SLAs now",'data-act="scan"')+btn("Mark all read",'data-act="read"'))+'<div class="panel">'+db.notifications.map(n=>'<div class="listitem"><div>'+(!n.read?'<span class="dot"></span> ':"")+'<strong>'+esc(n.text)+'</strong><br><small>'+fmt(n.at)+'</small></div>'+btn("Open",'data-ticket="'+esc(n.text.match(/CCM-\d+/)?.[0]||"")+'"',"small")+'</div>').join("")+(!db.notifications.length?'<p class="muted">No notifications. Create or update a ticket to see the workflow.</p>':"")+'</div>'}
function settings(){return head("Settings & permissions","Manage prototype workflows. Permissions are simulated, not production security.")+'<div class="split"><section class="panel"><h2>SLA configuration</h2><p class="muted">Targets in elapsed hours; editable for the requirements workshop.</p><form id="slaform">'+table(["Priority","Acknowledge","Action","Resolve"],priorities.map(p=>'<tr><td>'+badge(p)+'</td>'+db.settings.sla[p].map((n,i)=>'<td>'+input(p+i,n,"number","min=0.01 step=0.01 required")+'</td>').join("")+'</tr>'))+'<button class="primary" style="margin-top:12px">Save SLA targets</button></form><div class="note">Escalation: owner/CCM on breach, HOD after 4 hours overdue, senior management after 24 hours. Demo checks run while the app is open.</div></section><section class="panel"><h2>Role permissions</h2><p class="muted">Preview role access with the user switcher; configure the proposed permissions below.</p>'+Object.entries(db.settings.permissions).map(([r,p])=>'<div class="listitem"><div><strong>'+r+'</strong><br><small>'+p.join(" · ")+'</small></div>'+btn("Edit",'data-permission="'+r+'"',"small")+'</div>').join("")+'</section></div>'+operationsSettings()+'<div class="panel"><h2>Request templates</h2>'+Object.entries(templates).map(([d,fields])=>'<div class="listitem"><div><strong>'+d+'</strong><br><small>'+fields.join(" · ")+'</small></div>'+badge(departments[d].length+" types")+'</div>').join("")+'</div><div class="panel" style="margin-top:16px"><h2>Demo data</h2><div class="actions">'+btn("Export JSON",'data-act="exportjson"')+btn("Reset sample data",'data-act="reset"')+'</div></div>'}
function integrations(){return head("Integrations & data import","Future connection points. No external accounts or live data are connected.")+'<div class="grid3">'+[["Supabase","Shared relational data, auth, storage and realtime."],["FIN app","Shared creator IDs, approved financial summaries and CCM reporting."],["Google Sheets","Import and export selected tracker data."],["Google Drive / CMS","Creator folders, content briefs and resources."],["WhatsApp","Paste-to-ticket demo; future official API review."],["Social Status / Infloww","Reporting source mapping and evidence links."]].map(([n,d])=>'<div class="panel"><h2>'+n+'</h2>'+badge("Not connected")+'<p class="muted">'+d+'</p>'+btn(n==="WhatsApp"?"Try paste demo":"View integration plan",n==="WhatsApp"?'data-act="whatsapp"':'data-integration="'+n+'"')+'</div>').join("")+'</div><div class="panel" style="margin-top:16px"><h2>Import / export</h2><p class="muted">Import fictional marketing records from CSV. Never upload live creator information to the prototype.</p><div class="actions">'+btn("Import sample CSV",'data-act="import"',"primary")+btn("Export marketing CSV",'data-act="marketexport"')+btn("Export tickets CSV",'data-act="export"')+'</div></div>'}
function view(){
 const r=ROUTES[page]||ROUTES["not-found"];
 if(!signedIn()&&(page==="integration-centre"||page==="collection-targets"))return integrations();
 const fn=r.render;
 if(signedIn()&&["myDay","myTickets","allTickets","departmentsView","approvals","calendarView","handovers","reports","recurringView","marketing","globalSearchPage","globalSearch"].includes(fn)&&ticketReady())return ticketReady();
 if(DISPATCH[fn])return DISPATCH[fn]();
 return notFound();
}
function notFound(){return head("Page not found","The address you opened does not match any page in the hub.",btn("Go to Overview",'data-page="overview"'))+'<div class="panel"><p class="muted">Use the sidebar to pick a page, or return to the Operations Overview.</p></div>'}

import {mcAll as readHubRows,loadMappingAccounts as readHubSocial,loadCcmNameRoster as readReportNames} from './supabase-historical.js';
const livePageCache=new Map();
function livePanel(key,request,paint,period='',pending='Loading records…',cacheKey=key){
 const user=hubUid(),slot=user+'|'+cacheKey;
 let item=livePageCache.get(slot);
 if(item&&period&&(item.period!==period||(!item.loading&&Date.now()-item.start>300000)))item=null;
 if(!item){
  item={loading:true,period,start:Date.now()};livePageCache.set(slot,item);
  Promise.resolve().then(request).then(rows=>{item.rows=rows}).catch(()=>{item.failed=true}).finally(()=>{item.loading=false;if(hubUid()===user&&livePageCache.get(slot)===item&&page===key)render()});
 }
 if(item.loading)return '<div class="panel" role="status">'+esc(pending)+'</div>';
 if(item.failed)return '<div class="panel" role="alert">Records are unavailable for this account. '+btn('Retry','data-page="'+key+'"','small')+'</div>';
 return paint(item.rows);
}
document.addEventListener('ccm-signedout',()=>livePageCache.clear());
function ticketReady(){const s=liveTicketing.getState();return s.error?'<div class="panel" role="alert">Tickets could not be refreshed. '+btn('Retry','data-tk-retry="1"')+'</div>':!s.loaded?'<div class="panel" role="status">Loading tickets…</div>':''}

function summarizeWorkWeek(res){
 if(!Array.isArray(res?.creators)||!Array.isArray(res.accounts)||!Array.isArray(res.rows))throw Error('Incomplete quota report');
 const creators=new Set(res.creators.map(c=>c.id));
 const accounts=new Map(res.accounts.filter(a=>creators.has(a.creator_id)).map(a=>[a.id,a.creator_id]));
 const rows=res.rows.filter(r=>r.target>0&&accounts.has(r.account_id)&&accounts.get(r.account_id)===r.creator_id);
 const tracked=rows.filter(r=>Number(r.observed)>0);
 return {total:rows.reduce((sum,r)=>sum+Number(r.target),0),accounts:new Set(rows.map(r=>r.account_id)).size,creators:new Set(rows.map(r=>r.creator_id)).size,met:tracked.filter(r=>Number(r.observed)>=Number(r.target)).length,tracked:tracked.length,targets:rows.length,through:res.through,posts:(res.counts||[]).reduce((sum,c)=>accounts.has(c.account)?sum+Number(c.n):sum,0)};
}
function workWeekCard(week,next,stats){
 const title=next?'Next week':'This week';
 const number=n=>n.toLocaleString('en-US');
 const range=wkDate(week)+' – '+wkDate(wkShift(week,6));
 const open=btn('View quotas','data-ops-week="'+week+'" aria-label="View quotas for '+range+'"','small');
 let label='Quota data unavailable',detail='Open quotas to try again.';
 if(stats){
  label=stats.targets?number(stats.total)+(stats.total===1?' planned post':' planned posts'):'No targets set';
  detail=stats.targets?[stats.creators+(stats.creators===1?' creator':' creators'),stats.accounts+(stats.accounts===1?' account':' accounts')].join(' · '):'';
  if(!next){
   const result=stats.tracked?stats.met+' of '+stats.tracked+' tracked targets met'+(stats.tracked<stats.targets?' · '+(stats.targets-stats.tracked)+' awaiting results':''):stats.targets?'Awaiting results':'';
   const posts=stats.posts>0?number(stats.posts)+' verified posts across all visible accounts':'No verified posts reported yet';
   detail=[detail,result,posts,stats.through?'Reports through '+wkDate(stats.through):''].filter(Boolean).join(' · ');
  }
 }
 return '<section class="panel"><div class="day-panel-title"><h2>'+title+'</h2>'+open+'</div><small class="muted">'+esc(range)+'</small><p><strong>'+esc(label)+'</strong></p>'+(detail?'<div class="muted">'+esc(detail)+'</div>':'')+'</section>';
}
function overviewQuotas(){
 if(!signedIn()||!hubLevel('quotas'))return '';
 const first=mondayHub(),weeks=[first,wkShift(first,7)],user=hubUid();
 const read=async week=>{
  if(!signedIn()||user!==hubUid()||!hubLevel('quotas'))return null;
  try{return summarizeWorkWeek(await hubRpc('ccm_hub_week',{p_module:'quotas',p_week:week,p_data:null}))}catch{return null}
 };
 return '<section aria-label="Weekly quotas" style="margin-bottom:14px"><h2>Weekly quotas</h2>'+livePanel('overview',()=>Promise.all(weeks.map(read)),results=>'<div class="grid">'+weeks.map((week,i)=>workWeekCard(week,i===1,results[i])).join('')+'</div>',first,'Loading weekly quotas…')+'</section>';
}

function hubOverview(){
 const gate=ticketReady();if(gate)return gate;
 return managementAllowed()?managementOverview():liveTicketing.overview(overviewQuotas());
}

// Management reporting. Keep data within the signed-in user's existing module grants.
const managementAllowed=()=>signedIn()&&['admin','management'].includes(currentRole())&&routeAllowed('reports');
const initialManagement=()=>({days:7,currency:'USD',scope:'all',sort:'sales',search:'',ccm:'',tab:'summary'});
let mg=initialManagement();
function clearManagementData(){healthBatch=null;livePageCache.delete(hubUid()+'|management-overview')}
function resetManagement(){mg=initialManagement();clearManagementData()}
document.addEventListener( 'ccm-signedout',()=>{healthBatch=null;mg=initialManagement()});
function managementRange(){
 const end=new Date().toISOString().slice(0,10),week=mondayHub();
 return {start:wkShift(end,-mg.days),end,week,next:wkShift(week,7),prior:wkShift(end,-2*mg.days)};
}
function mgAccess(){return {sales:routeAllowed('revenue-performance'),score:routeAllowed('ccm-scoring'),quota:routeAllowed('quotas'),requests:routeAllowed('content-requests'),calendar:routeAllowed('model-calendar')}}
// Shared, session-scoped reads. Directory access never grants report permissions.
let healthBatch=null;
function healthSources(range,access,uid){
 const key=JSON.stringify([uid,currentRole(),hubState.access?.revision,range,access]);
 if(healthBatch?.key===key&&Date.now()-healthBatch.start<300000)return healthBatch;
 const jobs={flags:()=>readHubRows('ccm_profile_headers','creator_id,watch_label','creator_id',{watch_label:'not.is.null'})};
 if(access.sales)jobs.sales=()=>hubRpc('ccm_performance_read',{p_from:range.start,p_to:range.end,p_creator:null});
 if(access.calendar)jobs.complaints=()=>readHubRows('ccm_model_calendar_complaints','id,model_name,model_matched,complaint_at','complaint_at.desc,id',{and:'(complaint_at.gte.'+range.start+'T00:00:00Z,complaint_at.lt.'+range.end+'T00:00:00Z)'});
 if(access.quota)jobs.closedWeek=()=>hubRpc('ccm_hub_week',{p_module:'quotas',p_week:wkShift(range.week,-7),p_data:null});
 const batch={key,start:Date.now()};healthBatch=batch;
 batch.ready=readDashboardSources(jobs,range).then(data=>{
  batch.data=data;
  if(healthBatch===batch&&uid===hubUid()&&signedIn()&&['creators','workspace-profile'].includes(page))creatorMaster.healthReady();
  return data;
 });
 return batch;
}
async function readDashboardSources(jobs,range){
 const output={failed:[],loaded:0};
 await Promise.all(Object.entries(jobs).map(async([key,read])=>{
  try{
   const value=await read();
   if(key==='sales'){
    if(!Array.isArray(value?.days)||!Array.isArray(value.accounts)||value.from!==range.start||value.to!==range.end||value.previous_from!==range.prior)throw Error('Invalid period');
   }else if(['quota','next','score','closedWeek'].includes(key)){
    if(!Array.isArray(value?.rows))throw Error('Invalid week');
    if(key!=='score')summarizeWorkWeek(value);
   }else if(!Array.isArray(value))throw Error('Unavailable');
   output[key]=value;
  }catch{output.failed.push(key)}
 }));
 output.loaded=Date.now();return output;
}
async function managementRead(range,access,uid){
 if(!managementAllowed()||hubUid()!==uid)throw Error('Scope changed');
 const jobs={ccms:()=>readReportNames()};
 const weekly=(p_module,p_week)=>hubRpc('ccm_hub_week',{p_module,p_week,p_data:null});
 if(access.quota){jobs.quota=()=>weekly('quotas',range.week);jobs.next=()=>weekly('quotas',range.next)}
 if(access.score)jobs.score=()=>weekly('ccm-scoring',range.week);
 const [base,extra]=await Promise.all([healthSources(range,access,uid).ready,readDashboardSources(jobs,range)]);
 if(!managementAllowed()||hubUid()!==uid)throw Error('Scope changed');
 return {...base,...extra,failed:[...base.failed,...extra.failed]};
}
const healthLevels={critical:['Critical','red'],attention:['Attention','amber'],healthy:['Healthy','green'],unknown:['Insufficient data','gray']};
function evaluateHealth({critical,overdue,lateContent,flag,recorded,rev,currency,targets,closed,failed}){
 const reasons=[],evidence=[],gaps=[];
 if(critical)reasons.push(critical+' open critical ticket'+(critical===1?'':'s'));
 if(lateContent)reasons.push(lateContent+' overdue content request'+(lateContent===1?'':'s'));
 if(overdue>lateContent)reasons.push((overdue-lateContent)+' overdue ticket'+(overdue-lateContent===1?'':'s'));
 if(flag)reasons.push('Profile flag · '+flag);
 if(recorded)reasons.push(recorded+' complaint'+(recorded===1?'':'s')+' recorded');
 const comparable=rev?.now.full&&rev?.before.full&&Number.isFinite(rev.change.percent);
 if(comparable){
  const text=currency+' sales '+rev.change.text;
  (rev.change.percent<=-10?reasons:evidence).push(text);
 }else if(rev&&(!rev.now.full||!rev.before.full))gaps.push('Incomplete sales comparison');
 else if(rev&&rev.now.full&&rev.now.gross>0&&rev.before.gross===0)evidence.push('New sales in '+currency);
 const known=closed?targets.filter(q=>Number(q.observed)>0):[];
 const missed=known.filter(q=>Number(q.observed)<Number(q.target)).length;
 if(missed)reasons.push(missed+' social target'+(missed===1?'':'s')+' below goal last week');
 if(known.length<targets.length)gaps.push('Last week’s results incomplete');
 else if(known.length&&!missed)evidence.push('All '+known.length+' social target'+(known.length===1?'':'s')+' met last week');
 if(failed)gaps.push('Some sources unavailable');
 if(!evidence.length&&!reasons.length&&!gaps.length)gaps.push('No comparable sales or verified weekly targets in your view');
 const level=critical?'critical':reasons.length?'attention':gaps.length||!evidence.length?'unknown':'healthy';
 return {level,reasons,detail:[...reasons,...evidence,...gaps].join(' · ')};
}
function healthPill(result){
 const [label,color]=healthLevels[result.level];
 return '<span class="badge '+color+' ch-pill" data-health="'+result.level+'" title="'+esc(result.detail)+'">'+label+'</span>';
}
function healthGuide(){return '<details class="ch-guide"><summary>How health is assessed</summary><p>Critical means an open critical ticket. Attention means overdue work, a profile flag, a recorded complaint, a sales decline of at least 10% or a missed social target. Complaints are events, regardless of resolution.</p><p>Healthy requires a sales comparison or verified delivery with no warnings or known gaps. Missing or zero post observations are unconfirmed. Only your accessible records are considered.</p></details>'}
function directoryHealth(){
 const state=liveTicketing.getState(),access=mgAccess(),range=managementRange();
 const batch=healthSources(range,access,hubUid());
 const options=Object.entries(healthLevels).map(([id,[label]])=>[id,label]);
 const stats=batch.data&&state.loaded&&!state.error?managementStats(batch.data,range,access):null;
 const byId=new Map((stats?.rows||[]).map(row=>[row.id,row.health]));
 const get=c=>c.status!=='active'||c.archived_at?null:byId.get(c.id)||{level:'unknown',detail:'Health data unavailable for this creator'};
 const pending=!state.error&&(!state.loaded||!batch.data);
 const badge=c=>c.status!=='active'||c.archived_at?'':pending?'<small role="status">Checking…</small>':healthPill(get(c));
 const profile=c=>{
  const status=get(c);if(!status)return '';
  if(pending)return '<div class="ch-profile" role="status">Checking creator health…</div>';
  const period=(access.sales||access.calendar?'Last '+mg.days+' complete UTC days · ':'')+'Current tickets'+(access.quota?' · Last week’s social targets':'');
  return '<section class="ch-profile" aria-label="Creator health"><div class="ch-line"><strong>Creator health</strong>'+badge(c)+'<span>'+esc(status.detail)+'</span></div><div class="ch-foot"><small>'+esc(period)+'</small>'+healthGuide()+'</div></section>'+planPanel('profile',c);
 };
 return {options,badge,profile,level:c=>pending?'':get(c)?.level, pending};
}
function managementStats(data,range,access){
 const state=liveTicketing.getState(),active=state.creators.filter(c=>!c.archived_at&&c.status==='active'),ids=new Set(active.map(c=>c.id));
 const names=new Map((data.ccms||[]).map(n=>[n.id,n.name]));
 const flagged=new Map((data.flags||[]).map(f=>[f.creator_id,f.watch_label]));
 const keys=new Map();for(const c of active){const k=reportCalendarKey(c.display_name);if(k)keys.set(k,keys.has(k)?null:c.id)}
 const complaints=new Map();let unmatched=0;
 for(const c of data.complaints||[]){const id=keys.get(reportCalendarKey(c.model_name));if(!id||c.model_matched===false){unmatched++;continue}complaints.set(id,(complaints.get(id)||0)+1)}
 const contentIds=new Set(state.templates.filter(t=>t.code==='content_request').map(t=>t.id));
 const open=state.tickets.filter(t=>t.status!=='Completed'&&(access.requests||!contentIds.has(t.template_id)));
 const requests=open.filter(t=>contentIds.has(t.template_id)),late=t=>t.overdue||Date.parse(t.due_at)<Date.now();
 const sales=data.sales,accounts=(sales?.accounts||[]).filter(a=>ids.has(a.creator_id)),allIds=accounts.map(a=>a.id),allowed=new Set(allIds);
 const currencies=[...new Set((sales?.days||[]).filter(d=>allowed.has(d.account_id)).flatMap(d=>Object.keys(d.summary?.currencies||{})).filter(k=>/^[A-Z]{3}$/.test(k)))].sort();
 const currency=currencies.includes(mg.currency)?mg.currency:currencies[0]||'USD';
 function totals(accountIds){
  if(!sales||!accountIds.length)return null;
  const now=reportAggregate(sales,accountIds,currency,range.start,range.end),before=reportAggregate(sales,accountIds,currency,range.prior,range.start);
  return {now,before,change:reportGrowth(now,before)};
 }
 const total=totals(allIds),quotaRows=(data.quota?.rows||[]).filter(q=>ids.has(q.creator_id)&&Number(q.target)>0);
 const scoreRows=(data.score?.rows||[]).filter(v=>ids.has(v.creator_id)&&v.score!=null&&Number.isFinite(Number(v.score)));
 const mean=rows=>rows.length?(rows.reduce((sum,r)=>sum+Number(r.score),0)/rows.length).toFixed(1):null;
 const quotaOwner=new Map((data.quota?.accounts||[]).map(a=>[a.id,a.creator_id])),postCounts=new Map();
 for(const v of data.quota?.counts||[]){const id=quotaOwner.get(v.account);if(ids.has(id)&&Number(v.n)>0)postCounts.set(id,(postCounts.get(id)||0)+Number(v.n))}
 const closedWeek=data.closedWeek,owners=new Map((closedWeek?.accounts||[]).map(a=>[a.id,a.creator_id]));
 const through=String(closedWeek?.through||'').slice(0,10),closed=/^\d{4}-\d{2}-\d{2}$/.test(through)&&through>=wkShift(range.week,-1);
 const rows=active.map(c=>{
  const mapped=accounts.filter(a=>a.creator_id===c.id),rev=totals(mapped.map(a=>a.id));
  const work=open.filter(t=>t.creator_id===c.id),overdue=work.filter(late).length,critical=work.filter(t=>t.priority==='Critical').length;
  const recorded=complaints.get(c.id)||0,flag=flagged.get(c.id),drop=rev?.change.percent<=-10;
  const targets=(closedWeek?.rows||[]).filter(q=>q.creator_id===c.id&&owners.get(q.account_id)===c.id&&Number(q.target)>0);
  const lateContent=work.filter(t=>contentIds.has(t.template_id)&&late(t)).length;
  const health=evaluateHealth({critical,overdue,lateContent,flag,recorded,rev,currency,targets,closed,failed:data.failed.some(k=>['flags','sales','closedWeek','complaints'].includes(k))});
  const reasons=health.reasons;
  const quotas=quotaRows.filter(q=>q.creator_id===c.id),tracked=quotas.filter(q=>Number(q.observed)>0);
  return {id:c.id,name:c.display_name,ccm:names.get(c.ccm_name_id)||(c.ccm_name_id?'Name unavailable':'Unassigned'),ccmId:c.ccm_name_id||'none',mapped:mapped.length,rev,posts:postCounts.get(c.id),open:work.length,overdue,critical,recorded,flag,drop,reasons,health,score:mean(scoreRows.filter(s=>s.creator_id===c.id)),targets:quotas.length,tracked:tracked.length,met:tracked.filter(q=>Number(q.observed)>=Number(q.target)).length};
 });
 const teams=new Map();for(const r of rows){if(!teams.has(r.ccmId))teams.set(r.ccmId,{name:r.ccm,id:r.ccmId,count:0,open:0,late:0,review:0});const g=teams.get(r.ccmId);g.count++;g.open+=r.open;g.late+=r.overdue;g.review+=Number(r.reasons.length>0)}
 const trend=total?Array.from({length:mg.days},(_,i)=>{const day=wkShift(range.start,i);return {day,...reportAggregate(sales,allIds,currency,day,wkShift(day,1))}}):[];
 return {state,rows,total,trend,currency,currencies,teams:[...teams.values()].sort((a,b)=>b.open-a.open||b.count-a.count||a.name.localeCompare(b.name)),open,overdue:open.filter(late),requests,matched:[...complaints.values()].reduce((a,b)=>a+b,0),unmatched,scored:rows.filter(r=>r.score!==null).length,mean:mean(scoreRows),late};
}

function mgMoney(n,c){return new Intl.NumberFormat('en-US',{style:'currency',currency:c,currencyDisplay:'code',maximumFractionDigits:2,minimumFractionDigits:2}).format(n/100)}
function mgCompare(g){return g?'<span class="badge '+esc(g.kind)+'" title="'+esc(g.detail)+'">'+esc(g.text)+'</span>':'—'}
function mgAmount(r,c,k='gross'){return r?.tx?esc(mgMoney(r[k],c))+(!r.full?' <small>partial</small>':''):'—'}
function mgLink(id,label){return routeAllowed(id)?btn(esc(label),'data-page="'+esc(id)+'"','small'):''}
function mgHeading(label,action=''){return '<div class="mg-title"><h2>'+esc(label)+'</h2>'+action+'</div>'}
function mgSales(s,range){
 const {total,trend,currency,currencies}=s,now=total?.now;
 const select=currencies.length>1?'<select aria-label="Sales currency" data-mg-select="currency">'+currencies.map(c=>'<option '+(c===currency?'selected':'')+'>'+esc(c)+'</option>').join('')+'</select>':'';
 const top=Math.max(1,...trend.map(d=>d.gross));
 const chart=now?.tx?'<div class="mg-plot" aria-label="Daily gross sales">'+trend.map((d,i)=>{
  const desc=wkDate(d.day)+' · '+(d.tx?mgMoney(d.gross,currency)+(d.full?'':' · partial'):'Awaiting data');
  return '<div tabindex="0" aria-label="'+esc(desc)+'" title="'+esc(desc)+'" class="mg-day '+(!d.full?'incomplete':'')+'"><span class="mg-stick" style="height:'+Math.max(1,100*d.gross/top)+'%"></span><span class="mg-tooltip">'+esc(desc)+'</span></div>';
 }).join('')+'</div><div class="mg-axis"><small>'+wkDate(range.start)+'</small><small>'+wkDate(wkShift(range.end,-1))+'</small></div>':'<p class="muted">No synced sales for this period.</p>';
 return '<section class="panel mg-sales">'+mgHeading('Infloww gross sales',select+mgLink('revenue-performance','Revenue details'))+'<div class="mg-gross"><strong>'+mgAmount(now,currency)+'</strong>'+mgCompare(total?.change)+'</div><small>Previous '+mg.days+' days · '+mgAmount(total?.before,currency)+' · '+(now?now.tx+' / '+now.expected+' account-days synced':'No mapped account data')+'</small>'+chart+'<div class="mg-mix">'+[['Messages','messages'],['Tips','tips'],['Subscriptions','subscriptions']].map(([label,key])=>'<div><small>'+label+'</small><b>'+mgAmount(now,currency,key)+'</b></div>').join('')+'</div></section>';
}
function mgCreatorTable(s,access,data){
 const rows=s.rows.filter(r=>(!mg.ccm||mg.ccm===r.ccmId)&&(mg.scope==='all'||mg.scope==='health-'+r.health.level||mg.scope==='attention'&&r.reasons.length||mg.scope==='drop'&&r.drop||mg.scope==='late'&&r.overdue||mg.scope==='complaints'&&r.recorded||mg.scope==='flags'&&r.flag));
 const sales=r=>r.rev?.now.tx?r.rev.now.gross:-Infinity;
 rows.sort((a,b)=>(mg.sort==='name'?0:mg.sort==='change'?(a.rev?.change.percent??Infinity)-(b.rev?.change.percent??Infinity):mg.sort==='open'?b.open-a.open:mg.sort==='complaints'?b.recorded-a.recorded:sales(b)-sales(a))||a.name.localeCompare(b.name));
 const select=(key,label,items)=>'<select data-mg-select="'+key+'" aria-label="'+label+'">'+items.map(([k,l])=>'<option value="'+esc(k)+'" '+(mg[key]===k?'selected':'')+'>'+esc(l)+'</option>').join('')+'</select>';
 const filters=[['all','All creators'],['attention','All alerts'],...Object.entries(healthLevels).map(([id,[label]])=>['health-'+id,label]),['flags','Profile flags'],['late','Overdue tickets']],sorts=[['name','Creator A–Z'],['open','Most open tickets']];
 if(access.sales){filters.push(['drop','Sales down ≥10%']);sorts.unshift(['sales','Highest sales'],['change','Largest declines'])}
 if(data.complaints){filters.push(['complaints','With complaints']);sorts.push(['complaints','Most complaints'])}
 const chips='<div class="ch-counts" role="group" aria-label="Filter by creator health">'+Object.entries(healthLevels).map(([key,[label]])=>{
  const scope='health-'+key,n=s.rows.filter(r=>(!mg.ccm||mg.ccm===r.ccmId)&&r.health.level===key).length;
  return '<button type="button" data-mg-health="'+scope+'" aria-pressed="'+(mg.scope===scope)+'"><i aria-hidden="true" data-health="'+key+'"></i>'+label+' <b>'+n+'</b></button>';
 }).join('')+'</div>';
 const controls=chips+'<div class="mg-filters"><input type="search" aria-label="Search creators and CCMs" placeholder="Search creator or CCM" data-mg-find value="'+esc(mg.search)+'">'+select('ccm','Filter by CCM',[['','All CCMs'],...s.teams.map(g=>[g.id,g.name])])+select('scope','Filter creator activity',filters)+select('sort','Sort creators',sorts)+btn('Reset','data-mg-reset','small')+'</div>';
 const th=['Creator','Health','CCM',...(access.sales?['Gross sales','Change']:[]),'Open',...(access.calendar?['Complaints']:[]),...(access.quota?['Posts','Targets met']:[]),...(access.score?['Score / 10']:[]),'Review'];
 let visible=0;
 const body=rows.map(r=>{
  const key=(r.name+' '+r.ccm).toLowerCase(),hit=key.includes(mg.search.trim().toLowerCase());if(hit)visible++;
  const title=btn(esc(r.name),'data-tk-creator="'+esc(r.id)+'"','ticket-title')+(planManager()&&r.reasons.length?planButton('+ Action','create',r.id,'small ap-quick'):'');
  const mark=r.reasons.length?r.reasons.map(v=>'<div class="mg-reason">'+esc(v)+'</div>').join(''):'—';
  const values=[title,healthPill(r.health),esc(r.ccm),...(access.sales?[mgAmount(r.rev?.now,s.currency),mgCompare(r.rev?.change)]:[]),String(r.open),...(access.calendar?[data.complaints?String(r.recorded):'—']:[]),...(access.quota?[r.posts?.toLocaleString()||'—',r.tracked?r.met+' / '+r.tracked+(r.tracked<r.targets?' tracked':''):'—']:[]),...(access.score?[r.score??'—']:[]),mark];
  return '<tr data-mg-row="'+esc(key)+'" '+(hit?'':'hidden')+'><td>'+values.join('</td><td>')+'</td></tr>';
 }).join('');
 return '<section class="panel mg-creators" id="mg-creators">'+mgHeading('Creator performance','<span class="muted" data-mg-count aria-live="polite">'+visible+' of '+s.rows.length+'</span>')+controls+'<div class="tablewrap"><table><thead><tr>'+th.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table></div><p data-mg-empty '+(visible?'hidden':'')+'>No creators match these filters.</p><small>Open a name to view the creator profile. Sales and complaints use the selected period. Open work is current. Scores, verified posts and targets use this week. A dash means no result is available. Health uses the last completed week for social targets.</small>'+healthGuide()+'</section>';
}
function mgWork(s){
 const list=(label,n,detail,act)=>'<div class="mg-stat"><span>'+esc(label)+'<small>'+esc(detail)+'</small></span>'+btn(String(n),'data-page="'+act+'" aria-label="'+esc(label)+' · '+n+'"','mg-number')+'</div>';
 const queue=s.open.slice().sort((a,b)=>Number(b.priority==='Critical')-Number(a.priority==='Critical')||Number(s.late(b))-Number(s.late(a))||Date.parse(a.due_at)-Date.parse(b.due_at));
 const urgent=queue.filter(t=>s.late(t)||t.priority==='Critical'||!t.owner_id||t.status==='Blocked');
 return '<section class="panel">'+mgHeading('Outstanding work',mgLink('all-tickets','All tickets'))+list('Open tickets',queue.length,queue.filter(t=>!t.owner_id).length+' unassigned','all-tickets')+list('Overdue',s.overdue.length,queue.filter(t=>t.priority==='Critical').length+' critical','all-tickets')+list('Ready for review',queue.filter(t=>t.status==='Ready for Review').length,'Awaiting approval or verification','approvals')+(routeAllowed('content-requests')?list('Content requests',s.requests.length,'Open Hub requests only','content-requests'):'')+(urgent.length?'<div class="mg-urgent">'+urgent.slice(0,3).map(t=>'<div>'+ticketJump(t)+'</div>').join('')+'</div>':'<small>No urgent, blocked or unassigned work.</small>')+'</section>';
}

function managementPaint(data,range,access){
 const s=managementStats(data,range,access),stats=data.quota?summarizeWorkWeek(data.quota):null,next=data.next?summarizeWorkWeek(data.next):null;
 const modules={closedWeek:'Previous week’s social targets',ccms:'CCM names',flags:'Profile flags',quota:'This week’s quotas',next:'Next week’s quotas',sales:'Revenue',complaints:'Calendar complaints',score:'Weekly scores'};
 const warning=data.failed.length?'<div role="alert" class="note warning">Unavailable · '+data.failed.map(k=>modules[k]).join(' · ')+' '+btn('Retry','data-mg-refresh','small')+'</div>':'';
 const metric=(label,n,detail,id)=>'<button class="mg-card" '+(id==='attention'?'data-mg-focus="attention"':'data-page="'+id+'"')+'><span>'+esc(label)+'</span><b>'+esc(n)+'</b><small>'+esc(detail)+'</small></button>';
 const flagged=s.rows.filter(r=>r.reasons.length),flags=s.rows.filter(r=>r.flag),affected=s.rows.filter(r=>r.recorded).length;
 const cards=metric('Creators to review',flagged.length,'Of '+s.rows.length+' active · '+flags.length+(flags.length===1?' profile flag':' profile flags'),'attention')+
 (access.calendar?metric('Calendar complaints',data.complaints?s.matched:'—',data.complaints?affected+(affected===1?' active creator':' active creators')+(s.unmatched?' · '+s.unmatched+' excluded':''):'Calendar unavailable','model-calendar'):'')+
 (access.quota?metric('Weekly targets met',stats?.tracked?Math.round(100*stats.met/stats.tracked)+'%':'—',!stats?'Quota data unavailable':stats.tracked?stats.met+' of '+stats.tracked+' tracked · '+(stats.targets-stats.tracked)+' pending':stats.targets?'Awaiting observations':'No targets this week','quotas'):'')+
 (access.score?metric('Weekly score',s.mean===null?'—':s.mean+' / 10',data.score?s.scored+' of '+s.rows.length+' creators scored':'Scores unavailable','ccm-scoring'):'');
 const teamRows=s.teams.map(g=>'<tr><td>'+btn(esc(g.name),'data-mg-team="'+esc(g.id)+'"','ticket-title')+'</td><td>'+g.count+'</td><td>'+g.open+'</td><td>'+g.late+'</td><td>'+g.review+'</td></tr>').join('');
 const deptRows=s.state.departments.filter(d=>d.enabled).map(d=>{
  const jobs=s.open.filter(x=>x.department_id===d.id),done=s.state.tickets.filter(x=>x.department_id===d.id&&x.status==='Completed'&&x.verified_at&&x.verified_at.slice(0,10)>=range.start&&x.verified_at.slice(0,10)<range.end);
  return {d,jobs,done};
 }).sort((a,b)=>b.jobs.length-a.jobs.length||a.d.name.localeCompare(b.d.name)).map(({d,jobs,done})=>'<tr><td>'+esc(d.name)+'</td><td>'+jobs.length+'</td><td>'+jobs.filter(x=>!x.owner_id).length+'</td><td>'+jobs.filter(s.late).length+'</td><td>'+done.length+'</td></tr>').join('');
 const grid=(title,cols,body,desc)=>'<section class="panel">'+mgHeading(title)+'<small>'+esc(desc)+'</small><div class="tablewrap"><table><thead><tr>'+cols.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table></div></section>';
 const weekly=access.quota?'<section class="panel mg-week">'+mgHeading('Weekly delivery',mgLink('quotas','Quotas'))+'<div>'+[[range.week,stats,'This week'],[range.next,next,'Next week']].map(([week,a,label],i)=>'<button data-ops-week="'+week+'"><strong>'+label+' · '+wkDate(week)+'</strong><span>'+(!a?'Unavailable':a.targets?a.targets.toLocaleString()+' targets · '+a.total.toLocaleString()+' planned posts':'No targets set')+'</span><small>'+(!a?'Try again later':i?a.creators+' creators · '+a.accounts+' accounts':(a.posts?a.posts.toLocaleString()+' verified posts':'No verified posts reported')+(a.through?' · Data through '+wkDate(a.through):''))+'</small></button>').join('')+'</div></section>':'';
 return warning+'<div class="mg-cards">'+cards+'</div><div class="mg-main '+(access.sales?'':'mg-single')+'">'+(access.sales?mgSales(s,range):'')+mgWork(s)+'</div>'+weekly+mgCreatorTable(s,access,data)+'<div class="mg-split">'+grid('CCM portfolios',['CCM','Creators','Open','Late','Review'],teamRows,'Select a CCM to see their creators. Counts follow creator allocations.')+grid('Department performance',['Team','Open','Unowned','Late','Closed'],deptRows,'Open work is current. Closed counts use the selected period.')+'</div><div class="mg-foot">Updated '+esc(new Date(data.loaded).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}))+' · Review includes profile flags, critical or overdue work, complaints and sales declines of 10% or more. Comparisons require complete data.</div>';
}
// Offline rehearsal only. No database writes or cross-account storage.
let rehearsal=[];
async function planTransport(p){
 if(!managementAllowed())return {actions:[],people:[],manage:false};
 const uid=hubUid();
 if(p.op==='read'){
  if(currentRole()!=='admin')return {actions:rehearsal.filter(a=>a.user===uid),manage:true,people:[{id:uid,label:'Myself',team:'management',linked:true}]};
  const team=await hubRpc('ccm_team_roster',{p:{op:'read'}});
  if(uid!==hubUid()||!managementAllowed()||!Array.isArray(team?.people))throw Error('Roster unavailable');
  return {actions:rehearsal.filter(a=>a.user===uid),manage:true,people:team.people.filter(r=>!r.archived).map(r=>({...r,linked:!!r.staff}))};
 }
 const old=rehearsal.find(a=>a.id===p.id&&a.user===uid),existing=old||{};
 if(p.op!=='create'&&(!old||p.revision!==old.revision)||p.op==='create'&&old)throw Error('Refresh actions');
 const owner=plans.data.people.find(r=>r.id===(p.person||existing.person));
 const c=liveTicketing.getState().creators.find(r=>r.id===(p.creator||existing.creator)&&r.status==='active'&&!r.archived_at);
 if(!owner||!c)throw Error('Creator or owner unavailable');
 const status=({create:'Open',reopen:'Open',complete:'Completed',cancel:'Cancelled',progress:p.status,edit:existing.status})[p.op];
 const next={...existing,...p,status,user:uid,name:c.display_name,owner:owner.label,team:owner.team,linked:owner.linked,revision:(existing.revision||0)+1};
 next.history=[...(existing.history||[]),{at:new Date().toISOString(),by:'You',status,owner:owner.label,due:next.due,follow:next.follow,title:next.title,detail:p.detail,note:p.note}];
 rehearsal=[...rehearsal.filter(a=>a!==old),next];return {id:next.id};
}
document.addEventListener('ccm-signedout',()=>{rehearsal=[]});
// Phase 6. Staff only see actions returned for their current session.
let plans=null,planScope='open',planSearch='';
function resetPlans(){plans=null;planScope='open';planSearch=''}
document.addEventListener('ccm-signedout',resetPlans);
function planDate(){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Africa/Johannesburg',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())}
function planManager(){return !!(managementAllowed()&&plans?.data?.manage&&plans.user===hubUid())}
function planClosed(a){return ['Completed','Cancelled'].includes(a.status)}
function planUrgency(a){return planClosed(a)?'closed':a.due<planDate()?'overdue':a.follow<=planDate()?'follow':'open'}
function planState(){
 const user=hubUid();if(!signedIn()||!user||hubState.uid!==user)return null;
 if(plans?.user===user&&(plans.loading||Date.now()-plans.at<120000||modal.open))return plans;
 const entry={user,at:Date.now(),loading:true};plans=entry;
 Promise.resolve().then(()=>planTransport({op:'read'})).then(r=>{
  if(!Array.isArray(r?.actions)||!Array.isArray(r.people)||typeof r.manage!=='boolean')throw Error('Bad action response');entry.data=r;
 }).catch(()=>{entry.error=true}).finally(()=>{
  entry.loading=false;if(plans!==entry||!signedIn()||hubUid()!==user)return;
  if(['creators','workspace-profile'].includes(page))creatorMaster.healthReady();else if(['overview','my-day'].includes(page))render();
 });return entry;
}
function planButton(label,op,id='',style='small'){
 return btn(label,'type="button" data-plan-op="'+op+'" data-plan-id="'+esc(id)+'"',style);
}
function planRow(a,profile){
 const closed=planClosed(a),urgency=planUrgency(a),can=planManager();
 const flag=urgency==='overdue'?'<span class="badge red">Overdue</span>':urgency==='follow'?'<span class="badge amber">Follow-up due</span>':'';
 const tag='<span class="badge '+(a.status==='Completed'?'green':a.status==='Blocked'?'red':'gray')+'">'+esc(a.status)+'</span>';
 const history=(a.history||[]).slice().reverse().map(e=>'<li><b>'+esc(e.by||'Staff')+' · '+esc(e.status)+'</b> · '+esc(new Date(e.at).toLocaleString('en-GB',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'}))+' SAST<div>'+esc(e.owner)+' · Follow-up '+wkDate(e.follow)+' · Due '+wkDate(e.due)+'</div>'+(e.detail?'<div>'+esc(e.title)+' · '+esc(e.detail)+'</div>':'')+(e.note?'<p>'+esc(e.note)+'</p>':'')+'</li>').join('');
 const buttons=closed?(can?planButton('Reopen','reopen',a.id):''):(planButton('Update progress','progress',a.id)+(can?planButton('Edit','edit',a.id)+planButton('Complete','complete',a.id)+planButton('Cancel action','cancel',a.id):''));
 return '<details class="ap-row" data-plan-search="'+esc([a.name,a.title,a.owner,a.team,a.status].join(' ').toLowerCase())+'"><summary><span class="ap-main">'+(profile?'':'<small>'+esc(a.name)+'</small>')+'<strong>'+esc(a.title)+'</strong><small>'+esc(a.owner)+' · '+esc(a.team.toUpperCase())+(a.linked?'':' · No login')+'</small></span><span class="ap-dates">Follow-up '+wkDate(a.follow)+'<small>Due '+wkDate(a.due)+'</small></span><span class="ap-tools">'+tag+flag+'</span></summary><div class="ap-body"><p>'+esc(a.detail)+'</p><div class="ap-tools">'+buttons+'</div><details><summary>History ('+(a.history||[]).length+')</summary><ol>'+history+'</ol></details></div></details>';
}
function planPanel(mode,creator){
 const st=planState(),profile=mode==='profile',mine=mode==='mine';
 if(!st)return '';
 if(st.loading)return '<div class="ap-status" role="status">Loading action plans…</div>';
 if(st.error)return '<div class="ap-status" role="alert">Action plans unavailable. '+planButton('Retry','reload')+'</div>';
 const can=planManager();
 const rows=st.data.actions.filter(a=>profile?a.creator===creator.id:mine?a.mine||can:true);
 if(!can&&!rows.length)return '';
 const active=rows.filter(a=>!planClosed(a)),late=active.filter(a=>planUrgency(a)==='overdue'),follow=active.filter(a=>planUrgency(a)==='follow');
 const scope=profile?'open':planScope;
 const filtered=scope==='open'?active:scope==='overdue'?late:scope==='follow'?follow:scope==='review'?active.filter(a=>a.status==='For review'):scope==='closed'?rows.filter(planClosed):rows;
 const header='<div class="ap-head"><h2>'+(profile?'Action plan':can?'Creator action plans':'My creator actions')+'</h2><div class="ap-tools">'+planButton('Refresh','reload')+(can?planButton('New action','create',profile?creator.id:'','primary small'):'')+'</div></div>';
 const controls=profile?'':'<div class="ap-controls"><input type="search" data-plan-searchbox aria-label="Search actions" placeholder="Creator, action or owner" value="'+esc(planSearch)+'"><select data-plan-filter aria-label="Filter actions">'+[['open','Open · '+active.length],['follow','Follow-up due · '+follow.length],['overdue','Overdue · '+late.length],['review','For review'],['closed','Closed'],['all','All actions']].map(([k,label])=>'<option value="'+k+'" '+(scope===k?'selected':'')+'>'+label+'</option>').join('')+'</select></div>';
 const closed=rows.filter(planClosed);
 const matches=a=>profile||[a.name,a.title,a.owner,a.team,a.status].join(' ').toLowerCase().includes(planSearch.trim().toLowerCase());
 const body=filtered.map(a=>matches(a)?planRow(a,profile):planRow(a,profile).replace('<details ','<details hidden ')).join('');
 const past=profile&&closed.length?'<details class="ap-past"><summary>Closed actions ('+closed.length+')</summary>'+closed.map(a=>planRow(a,true)).join('')+'</details>':'';
 return '<section class="panel ap-panel">'+header+'<p class="note warning">Sandbox rehearsal · Actions are private to this tab and clear on reload or sign-out. No assignments are sent.</p>'+controls+'<div class="ap-items">'+body+'</div><p class="muted" data-plan-empty '+(filtered.some(matches)?'hidden':'')+'>'+(profile?'No open actions.':'No actions match this view.')+'</p>'+past+'</section>';
}
function planForm(op,id){
 const st=planState();if(!st?.data||st.user!==hubUid()){toast('Wait for action plans to load.');return}
 const can=planManager(),a=op==='create'?null:st.data.actions.find(r=>r.id===id);
 if(!can&&(op!=='progress'||!a?.mine)||op!=='create'&&!a)return;
 const creator=a?.creator||id,editing=['create','edit','reopen'].includes(op),today=planDate();
 const choices=(values,value)=>values.map(([k,v])=>'<option value="'+esc(k)+'" '+(k===value?'selected':'')+'>'+esc(v)+'</option>').join('');
 const heading={create:'New creator action',edit:'Edit action',reopen:'Reopen action',progress:'Update progress',complete:'Complete action',cancel:'Cancel action'}[op];
 if(!heading)return;
 const creators=liveTicketing.getState().creators.filter(c=>!c.archived_at&&c.status==='active');
 const people=st.data.people.map(r=>[r.id,r.label+' · '+r.team.toUpperCase()+(r.linked?'':' · No login')]);
 const start=op==='create'?'<label>Creator<select name="creator" required><option value="">Select creator</option>'+choices(creators.map(c=>[c.id,c.display_name]),creator)+'</select></label>':'<strong>'+esc(a.name)+' · '+esc(a.title)+'</strong>';
 let fields='';
 if(editing){
  const due=a?.due>=today?a.due:wkShift(today,7),follow=a?.follow>=today?a.follow:wkShift(today,Math.min(2,Math.round((Date.parse(due)-Date.parse(today))/86400000)));
  fields='<label>Action<input name="title" maxlength="140" required value="'+esc(a?.title)+'" placeholder="What needs to change?"></label><label>Expected outcome<textarea name="detail" rows="3" maxlength="1600" required placeholder="Describe what success looks like.">'+esc(a?.detail)+'</textarea></label><label>Owner<select name="person" required><option value="">Choose a roster name</option>'+choices(people,a?.person)+'</select></label><small>'+(currentRole()==='admin'?'Practice only. Roster names receive no assignments or invitations.':'Practice with yourself as owner. The staff roster is restricted to Super Users.')+'</small><div class="ap-controls"><label>Follow-up<input type="date" name="follow" required min="'+today+'" value="'+follow+'"></label><label>Deadline<input type="date" name="due" required min="'+today+'" value="'+due+'"></label></div>';
 }
 if(op==='progress')fields='<label>Progress<select name="status">'+choices(['In progress','Blocked','For review'].map(v=>[v,v]),a.status)+'</select></label>';
 if(op!=='create')fields+='<label>'+(op==='complete'?'Outcome':op==='progress'?'Progress note':'Reason for change')+'<textarea name="note" maxlength="800" rows="3" '+(op==='edit'?'':'required')+'></textarea></label>';
 showModal(heading,'<form id="creator-action-form" class="ap-form">'+start+fields+'<small>Dates use South African time. Sandbox only. This action clears when you reload or sign out.</small><div class="note warning" role="alert" hidden></div></form>',btn('Back','type="button" data-act="close"')+btn(op==='create'?'Save in this tab':heading,'form="creator-action-form" type="submit"','primary'));
 const f=modal.querySelector('#creator-action-form');if(!f)return;
 const user=hubUid(),requestId=a?.id||crypto.randomUUID();
 f.onsubmit=async e=>{
  e.preventDefault();if(f.dataset.busy||user!==hubUid()||!signedIn())return;
  const d=Object.fromEntries(new FormData(f)),warning=f.querySelector('[role=alert]'),submit=modal.querySelector('[form=creator-action-form]');
  const warn=message=>{warning.hidden=false;warning.textContent=message};
  if(editing&&(!d.title.trim()||!d.detail.trim()||d.follow>d.due||d.follow<planDate()))return warn('Enter an action and outcome. Choose a follow-up from today through the deadline.');
  if(!['create','edit'].includes(op)&&!d.note.trim())return warn('Enter a note before saving.');
  f.dataset.busy='1';submit.disabled=true;
  try{
   const result=await planTransport({...d,op,id:requestId,revision:a?.revision});
   if(!result?.id)throw Error('Invalid response');
   if(user!==hubUid()||!signedIn())return;
   if(modal.querySelector('#creator-action-form')===f)modal.close();
   plans=null;planScope=['complete','cancel'].includes(op)?'closed':'open';planSearch='';render();toast('Action added to this sandbox session.');
  }catch{warn('Save not confirmed. Refresh the action list and check for changes before trying again.');delete f.dataset.busy;submit.disabled=false}
 };
}
document.addEventListener('click',e=>{
 const b=e.target.closest?.('[data-plan-op]');if(!b||!signedIn())return;
 const {planOp:op,planId:id}=b.dataset;
 if(op==='reload'){plans=null;render();return}
 planForm(op,id);
});
document.addEventListener('change',e=>{
 if(!e.target.matches?.('[data-plan-filter]')||!signedIn())return;planScope=e.target.value;planSearch='';render();
});
document.addEventListener('input',e=>{
 if(!e.target.matches?.('[data-plan-searchbox]')||!signedIn())return;
 const root=e.target.closest('.ap-panel');planSearch=e.target.value;let n=0;
 for(const row of root.querySelectorAll('[data-plan-search]')){row.hidden=!row.dataset.planSearch.includes(planSearch.toLowerCase().trim());if(!row.hidden)n++}
 root.querySelector('[data-plan-empty]').hidden=n>0;
});

function managementOverview(){
 planState();
 const range=managementRange(),access=mgAccess(),uid=hubUid();
 const tab=(key,label)=>btn(label,'data-mg-tab="'+key+'" aria-pressed="'+(mg.tab===key)+'"',mg.tab===key?'selected':'');
 const nav='<div class="kan-scope" role="group" aria-label="Overview sections">'+tab('summary','Management')+tab('plans','Action plans')+tab('board','Ticket board')+'</div>';
 if(mg.tab==='plans')return nav+planPanel('all');
 if(mg.tab==='board')return nav+liveTicketing.overview(overviewQuotas());
 const period='<div class="mg-actions"><select aria-label="Management reporting period" data-mg-select="days">'+[7,14,30].map(n=>'<option value="'+n+'" '+(mg.days===n?'selected':'')+'>Last '+n+' days</option>').join('')+'</select>'+btn('Refresh','data-mg-refresh','small')+(currentRole()==='admin'?btn('New request','data-tk-new','primary'):'')+'</div>';
 const key=JSON.stringify([range,access,currentRole(),hubState.access?.revision]);
 return nav+'<div class="mg-dashboard"><div class="mg-title"><div><h1>Management dashboard</h1><p>'+wkDate(range.start)+' – '+wkDate(wkShift(range.end,-1))+' · Complete UTC days compared with the previous '+mg.days+' days</p></div>'+period+'</div>'+livePanel('overview',()=>managementRead(range,access,uid),d=>managementPaint(d,range,access),key,'Loading management overview…','management-overview')+'</div>';
}
function onManagement(){return page==='overview'&&managementAllowed()}
function mgFocus(){render();document.querySelector('#mg-creators')?.scrollIntoView?.({block:'start'})}
document.addEventListener('input',e=>{
 if(!e.target.matches?.('[data-mg-find]')||!onManagement())return;
 mg.search=e.target.value;const root=e.target.closest('#mg-creators'),rows=root.querySelectorAll('[data-mg-row]');let count=0;
 for(const r of rows){r.hidden=!r.dataset.mgRow.includes(mg.search.trim().toLowerCase());if(!r.hidden)count++}
 root.querySelector('[data-mg-count]').textContent=count+' shown';root.querySelector('[data-mg-empty]').hidden=count>0;
});
document.addEventListener('change',e=>{
 const key=e.target.dataset?.mgSelect;if(!key||!onManagement())return;
 if(key==='days'){const days=Number(e.target.value);if(![7,14,30].includes(days))return;mg.days=days;render();return}
 if(!['ccm','scope','sort','currency'].includes(key))return;mg[key]=e.target.value;if(key==='currency')render();else mgFocus();
});
document.addEventListener('click',e=>{
 const b=e.target.closest?.('[data-mg-tab],[data-mg-health],[data-mg-team],[data-mg-focus],[data-mg-reset],[data-mg-refresh]');if(!b||!onManagement())return;
 const d=b.dataset;
 if(d.mgHealth){mg.scope=mg.scope===d.mgHealth?'all':d.mgHealth;mgFocus();return}
 if(d.mgRefresh!==undefined){plans=null;clearManagementData();livePageCache.delete(hubUid()+'|overview');liveTicketing.retry();return}
 if(d.mgTab){if(['summary','board','plans'].includes(d.mgTab)){mg.tab=d.mgTab;render()}return}
 Object.assign(mg,{scope:d.mgFocus||'all',ccm:d.mgTeam||'',search:'',sort:'sales'});mgFocus();
});

function liveDueRows(){
 const uid=hubUid();return liveTicketing.getState().tickets.filter(x=>x.status!=='Completed'&&(calendarScope==='All tickets'||(calendarScope==='My portfolio'?x.requester_id===uid:calendarScope==='Assigned to me'?x.owner_id===uid:x.owner_id===uid||x.requester_id===uid))).map(x=>({...x,due:x.due_at||undefined,follow:x.follow_up_at||undefined}));
}
function ticketJump(t){return btn('#'+esc(t.ticket_no)+' · '+esc(t.title||t.request_type||'Request'),'data-tk="'+esc(t.id)+'"','ticket-title')}
function liveDueTask(t,msg){return '<div class="day-task"><div class="day-task-main">'+ticketJump(t)+'<div class="muted">'+esc(t.creator_name||'')+' · '+esc(t.status)+'</div></div><div>'+esc(msg)+'</div></div>'}
function staffHandovers(){
 const s=liveTicketing.getState(),byId=new Map(s.tickets.map(t=>[t.id,t])),person=id=>esc(s.staff.find(x=>x.user_id===id)?.display_name||(id===hubUid()?'You':'Staff member'));
 const active=s.tickets.filter(x=>x.status!=='Completed'&&(currentRole()==='admin'||x.requester_id===hubUid()));
 return head('Handovers','Coverage periods for tickets you can access.',btn('Refresh','data-page="handovers"','small'))+livePanel('handovers',()=>readHubRows('ccm_ticket_handovers','id,ticket_id,from_user_id,to_user_id,starts_at,ends_at,note','starts_at.desc'),raw=>{
 const rows=raw.filter(r=>byId.has(r.ticket_id)),now=Date.now();
 return (rows.length?table(['Request','From','Covering','Period','Status','Note'],rows.map(r=>'<tr><td>'+ticketJump(byId.get(r.ticket_id))+'</td><td>'+person(r.from_user_id)+'</td><td>'+person(r.to_user_id)+'</td><td>'+fmt(r.starts_at)+' – '+fmt(r.ends_at)+'</td><td>'+(Date.parse(r.starts_at)>now?'Upcoming':Date.parse(r.ends_at)<=now?'Ended':'Active')+'</td><td>'+esc(r.note||'—')+'</td></tr>')):'<div class="panel">No handovers recorded for your tickets.</div>')+'<section class="panel" style="margin-top:14px"><h2>Eligible requests</h2><p class="muted">Open an active ticket to arrange coverage. A Super User can select another CCM when your directory is restricted.</p>'+active.map(t=>'<div class="listitem">'+ticketJump(t)+'</div>').join('')+(active.length?'':'No eligible tickets right now.')+'</section>';
 });
}
function liveRecurring(){const s=liveTicketing.getState();return head('Recurring requests','Patterns in submitted requests. This view does not schedule new tickets.')+(s.recurring.length?table(['Creator','Department','Request type','Tickets','Last request'],s.recurring.map(r=>'<tr><td>'+esc(s.creators.find(c=>c.id===r.creator_id)?.display_name||'—')+'</td><td>'+esc(s.departments.find(d=>d.id===r.department_id)?.name||'—')+'</td><td>'+esc(r.request_type)+'</td><td>'+esc(r.ticket_count)+'</td><td>'+fmt(r.last_requested_at)+'</td></tr>')):'<div class="panel">No recurring request patterns in your visible tickets.</div>')}
function marketingCoverage(){
 const s=liveTicketing.getState(),creators=s.creators.filter(c=>!c.archived_at),names=new Map(creators.map(c=>[c.id,c.display_name]));
 return head('Marketing','Current social account coverage by creator and platform.',btn('Historical data','data-page="historical-data"')+btn('Refresh','data-page="marketing"','small'))+livePanel('marketing',readHubSocial,raw=>{
 const rows=raw.filter(a=>!a.archived_at&&names.has(a.creator_id)),platforms=[...new Set(rows.map(r=>r.platform||'Other'))].sort(),covered=new Set(rows.map(r=>r.creator_id));
 return '<div class="kpis">'+kpi('Linked accounts',rows.length,'Current accounts')+kpi('Creators covered',covered.size,'Of '+creators.length+' visible creators')+kpi('Platforms',platforms.length,'With linked accounts')+kpi('Without accounts',creators.length-covered.size,'Creators to review')+'</div><section class="panel"><h2>Accounts by creator</h2><p class="muted">Counts reflect linked profiles. Historical posts and performance are available separately where permitted.</p>'+table(['Creator',...platforms.map(p=>esc(p)),'Total'],creators.map(c=>{const list=rows.filter(r=>r.creator_id===c.id);return '<tr><td>'+esc(c.display_name)+'</td>'+platforms.map(p=>'<td>'+list.filter(r=>(r.platform||'Other')===p).length+'</td>').join('')+'<td><b>'+list.length+'</b></td></tr>'}))+'</section>';
 });
}

const DISPATCH={
 hubAccess:()=>accessView(),workspaceProfile:()=>liveCreatorProfile?(creatorMaster.ticketView(liveCreatorProfile)||liveTicketing.creatorProfile(liveCreatorProfile)):creatorMaster.view(),
 overview:()=>signedIn()?hubOverview():overview(),
 myDay:()=>signedIn()?liveTicketing.myDay()+planPanel('mine'):myDay(),
 myTickets:()=>signedIn()?liveTicketing.myTicketsPage():tickets(),
 allTickets:()=>signedIn()?liveTicketing.ticketsPage():tickets(),
 calendarView:()=>calendarView(),
 modelCalendar:()=>modelCalendarLive.view(),
 creators:()=>signedIn()?creatorMaster.view():creators(),
 departmentsView:()=>signedIn()?departmentScreen():departmentsView(),
 approvals:()=>signedIn()?liveTicketing.approvalsPage():tickets(),
 handovers:()=>signedIn()?staffHandovers():handovers(),
 marketing:()=>signedIn()?marketingCoverage():marketing(),
 socialIntelligence:()=>signedIn()?head('Social intelligence','Provider observations for verified accounts.')+socialLive.panelView():socialIntelligence.view(),
 historicalData:()=>historical.view(),
 contentRequests:()=>signedIn()?combinedContent():tickets(),
 scores:()=>signedIn()?hubWeekly("ccm-scoring"):scores(),
 quotas:()=>signedIn()?hubWeekly("quotas"):quotas(),
 trackingLinks:()=>signedIn()?linkHealthLive.linksPage():links(),
 linkHealth:()=>signedIn()?linkHealthLive.accountsPage():linkHealth.view(),
 linkDashboard:()=>signedIn()?linkHealthLive.dashboards():linkHealth.view(),
 needsAttention:()=>signedIn()?linkHealthLive.needsAttentionPage():linkHealth.view(),
 linkImport:()=>signedIn()?linkHealthLive.importPage():linkHealth.view(),
 linkHistory:()=>signedIn()?linkHealthLive.historyView():linkHealth.view(),
 linkMetrics:()=>signedIn()?linkHealthLive.metricsView():linkHealth.view(),
 reels:()=>signedIn()?head('Trial reels','Publication and test results')+'<section class="panel"><h2>Feed unavailable</h2><p>Staff access to the trial reel feed has not been configured.</p></section>':reels(),
 liveTickets:()=>liveTicketing.overview(),
 liveTicketsDetail:()=>liveTicketing.detail(),
 slaSettings:()=>liveTicketing.slaRulesView(),
 departmentSetup:()=>signedIn()?departmentScreen():departmentsView(),
 globalSearchPage:()=>liveTicketing.globalSearch(),
 reports:()=>signedIn()?liveTicketing.dashboards():reports(),
 recurringView:()=>signedIn()?liveRecurring():recurringView(),
 notifications:()=>signedIn()?liveTicketing.notificationsView():notifications(),
 settings:()=>signedIn()?head('Workspace settings','Manage staff access, departments and service levels.')+'<section class="panel"><div class="actions">'+btn('Access Management','data-page="access-management"')+btn('Department setup','data-page="department-setup"')+btn('SLA settings','data-page="sla-settings"')+'</div></section>':settings(),
 integrations:()=>signedIn()?collectionLive.centreView():integrations(),
 integrationCentre:()=>signedIn()?collectionLive.centreView():integrations(),
 collectionTargets:()=>signedIn()?collectionLive.targetsView():integrations(),
 inflowwPreview:()=>inflowwLive.previewView(),
 revenuePerformance:()=>revenuePanel(),
 inflowwRevenue:()=>revenueLive.revenueView(),
 ppv:()=>ppvLive.view(),
 scripts:()=>ppvScripts.view(),
 globalSearch:()=>liveTicketing.globalSearch(),
 notFound:()=>notFound()
};
function simpleForm(title,body,callback){showModal(title,'<form id="simpleform" class="fieldgrid">'+body+'</form>',btn("Cancel",'data-act="close"')+'<button class="primary" form="simpleform">Save</button>');document.querySelector("#simpleform").onsubmit=e=>{e.preventDefault();let d=Object.fromEntries(new FormData(e.target));if(callback(d)===false)return;persist();modal.close();render();toast("Saved");if((title.startsWith("Add subtask")||title==="Link ticket dependency")&&detailId)showTicket(detailId)}}
function editLink(i){let l=db.links[i]||{creator:1,platform:"Instagram",url:"https://example.com/",clicks:0,status:"Active"};simpleForm(i===-1?"New tracking link":"Edit tracking link",label("Creator",select("creator",db.creators.map(c=>({value:c.id,label:c.name})),l.creator))+label("Platform",select("platform",["Instagram","TikTok","X","Reddit","Other"],l.platform))+label("URL",input("url",l.url,"url","required"),"full")+label("Clicks",input("clicks",l.clicks,"number","min=0 required"))+label("Status",select("status",["Active","Needs review","Disabled"],l.status)),d=>{let v={...d,creator:+d.creator,clicks:+d.clicks};if(!/^https?:\/\//i.test(v.url)){toast("Use an HTTP or HTTPS URL.");return false}if(i===-1)db.links.push(v);else db.links[i]=v})}
function editReel(i){let r=db.reels[i]||{creator:1,title:"",platform:"Instagram",status:"Draft",views:0};simpleForm(i===-1?"New trial reel":"Edit trial reel",label("Creator",select("creator",db.creators.map(c=>({value:c.id,label:c.name})),r.creator))+label("Title",input("title",r.title,"text","required"))+label("Platform",select("platform",["Instagram","TikTok","X","Reddit"],r.platform))+label("Status",select("status",["Draft","Scheduled","Testing","Approved","Published"],r.status))+label("Views",input("views",r.views,"number","min=0 required")),d=>{let v={...d,creator:+d.creator,views:+d.views};if(i===-1)db.reels.push(v);else db.reels[i]=v})}
function download(name,data,type){let a=document.createElement("a");a.href=URL.createObjectURL(new Blob([data],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
function csv(rows){return rows.map(r=>r.map(x=>'"'+String(x??"").replace(/"/g,'""')+'"').join(",")).join("\n")}
function importCSV(){showModal("Import fictional marketing CSV",'<p class="muted">Required columns (in this order): creator, platform, service, manager, day, views, posts, clicks, revenue, visits. Creator must match a fictional profile name or ID. Dates use YYYY-MM-DD.</p><form id="importform">'+label("Paste CSV",area("csv","creator,platform,service,manager,day,views,posts,clicks,revenue,visits\n1,Instagram,Organic,Mia Torres,2026-12-22,12000,4,230,80,900","required"))+'</form>',btn("Cancel",'data-act="close"')+'<button class="primary" form="importform">Import</button>');document.querySelector("#importform").onsubmit=e=>{e.preventDefault();let rows=e.target.elements.csv.value.trim().split(/\r?\n/).slice(1).filter(Boolean).map(l=>l.split(",").map(s=>s.trim().replace(/^"|"$/g,"")));let mapped=rows.map(r=>({creator:db.creators.find(c=>c.id==r[0]||c.name===r[0])?.id,platform:r[1],service:r[2],manager:r[3],day:r[4],...Object.fromEntries(marketingKeys.map((k,i)=>[k,Number(r[5+i])]))}));if(!mapped.length||mapped.some(r=>!r.creator||!r.platform||!r.service||!r.manager||!/^\d{4}-\d{2}-\d{2}$/.test(r.day)||marketingKeys.some(k=>!Number.isFinite(r[k])||r[k]<0))){toast("Invalid rows. Check creator, date and numeric columns.");return}db.marketing.push(...mapped);persist();modal.close();go("Marketing");toast(mapped.length+" sample rows imported")}}
document.addEventListener("click",e=>{let x=e.target.closest("[data-page],[data-act],[data-ticket],[data-sort],[data-creator],[data-department],[data-edit],[data-newcreator],[data-market],[data-expand],[data-score],[data-quota],[data-link],[data-reel],[data-linkticket],[data-resources],[data-permission],[data-integration]");if(!x)return;let d=x.dataset;if(d.page){go(d.page);return}if(d.ticket){showTicket(d.ticket);return}if(d.sort){sort={key:d.sort,asc:sort.key===d.sort?!sort.asc:true};render();return}if(d.creator){creatorId=+d.creator;render();return}if(d.department){go("all-tickets");filters.department=d.department;render();return}if(d.edit){newForm({},db.tickets.find(t=>t.id===d.edit));return}if(d.newcreator){newForm({creator:+d.newcreator});return}if(d.market){marketingView=d.market;expanded.clear();render();return}if(d.expand!==undefined){expanded.has(d.expand)?expanded.delete(d.expand):expanded.add(d.expand);render();return}if(d.score){let c=db.creators.find(c=>c.id==d.score);simpleForm("Weekly CCM score · "+c.name,label("Score / 10",input("score",c.score,"number","min=0 max=10 step=0.1 required"))+label("Week",input("week",c.scoreWeek||new Date().toISOString().slice(0,10),"date","required"))+label("Review notes",area("note",c.scoreNote||""),"full"),v=>{c.score=+v.score;c.scoreWeek=v.week;c.scoreNote=v.note});return}if(d.quota){let c=db.creators.find(c=>c.id==d.quota);simpleForm("Edit quota · "+c.name,label("Weekly target",input("quota",c.quota,"number","min=1 required"))+label("Delivered",input("posts",c.posts,"number","min=0 required")),v=>{c.quota=+v.quota;c.posts=+v.posts});return}if(d.link!==undefined){editLink(+d.link);return}if(d.reel!==undefined){editReel(+d.reel);return}if(d.linkticket!==undefined){let l=db.links[+d.linkticket];newForm({creator:l.creator,department:"Marketing",type:"Broken tracking link",title:l.platform+" tracking link issue",evidence:[l.url]});return}if(d.resources){let c=db.creators.find(c=>c.id==d.resources);simpleForm("Creator resources",Object.entries(c.resources).map(([k,v])=>label(k,input(k,v,"url"),"full")).join(""),v=>c.resources=v);return}if(d.permission){simpleForm("Configure "+d.permission+" permissions",label("Proposed permissions (comma separated)",area("permissions",db.settings.permissions[d.permission].join(", ")),"full"),v=>db.settings.permissions[d.permission]=v.permissions.split(",").map(s=>s.trim()).filter(Boolean));return}if(d.integration){showModal(d.integration+" · future integration",'<p>Planned connection only. Confirm source ownership, shared identifiers, field mappings, authentication, access rules, sync direction and conflict resolution before implementing.</p><div class="note">No credentials or external network calls are used in this prototype.</div>',btn("Close",'data-act="close"'));return}
let t=db.tickets.find(t=>t.id===detailId);switch(d.act){case"menu":document.querySelector("#side").classList.toggle("open");break;case"theme":theme=theme==="dark"?"light":"dark";localStorage.setItem("ccm-theme",theme);render();break;case"new":newForm();break;case"whatsapp":whatsapp();break;case"close":modal.close();break;case"clear":filters={};render();break;case"backcreators":creatorId=null;render();break;case"creatorapprove":if(t&&t.status==="Ready for Review"&&(actor===t.ccm||actor==="Creator portal")){update(t,{creatorApproved:true},"Creator approval recorded");showTicket(t.id)}break;case"verify":if(t&&actor===t.ccm&&actor!==t.owner&&t.status==="Ready for Review"&&t.resolution.trim()&&readyChecks(t)&&(!t.creatorApproval||t.creatorApproved)){update(t,{status:"Completed",verified:true,closed:iso()},"CCM verified delivered outcome");render();showTicket(t.id);toast("Verified and closed")}break;case"return":if(t&&actor===t.ccm){let id=t.id;simpleForm("Return for changes",label("Reason",area("reason","","required"),"full"),v=>{update(t,{status:"In Progress",verified:false,closed:null,creatorApproved:false,reason:v.reason},"Returned for changes: "+v.reason)}); }break;case"handover":simpleForm("Create handover",label("Covering CCM",select("to",ccms.filter(c=>c!==actor),ccms.find(c=>c!==actor)))+label("Coverage ends",input("endsAt",dateVal(iso(48)),"datetime-local","required"))+label("Notes",area("note","","required"),"full"),v=>{if(new Date(v.endsAt)<=Date.now()){toast("Coverage must end in the future.");return false}db.handover.unshift({from:actor,to:v.to,note:v.note,at:iso(),endsAt:new Date(v.endsAt).toISOString(),ids:openTickets().filter(t=>t.ccm===actor).map(t=>t.id)})});break;case"scan":scan();render();toast("SLA check complete");break;case"read":db.notifications.forEach(n=>n.read=true);persist();render();break;case"addlink":editLink(-1);break;case"addreel":editReel(-1);break;case"export":download("ccm-demo-tickets.csv",csv([["ID","Title","Creator","CCM","Department","Owner","Priority","Status","Submitted","Deadline","Follow-up","Resolution","Result"],...db.tickets.map(t=>[t.id,t.title,cname(t.creator),t.ccm,t.department,t.owner,t.priority,t.status,t.created,t.due,t.follow,t.resolution,t.result])]),"text/csv");break;case"marketexport":download("ccm-demo-marketing.csv",csv([["creator","platform","service","manager","day",...marketingKeys],...db.marketing.map(r=>[r.creator,r.platform,r.service,r.manager,r.day,...marketingKeys.map(k=>r[k])])]),"text/csv");break;case"exportjson":download("ccm-demo-backup.json",JSON.stringify(db,null,2),"application/json");break;case"reset":if(confirm("Reset all browser-local prototype changes?")){db=migrateOperations(repository.reset());persist();render();toast("Sample data reset")}break;case"import":importCSV();break}});
document.addEventListener("change",e=>{let x=e.target;if(x.id==="actor"){actor=x.value;localStorage.setItem("ccm-actor",actor);render();if(modal.open&&detailId)showTicket(detailId)}else if(x.dataset.filter){filters[x.dataset.filter]=x.type==="checkbox"?x.checked:x.value;render()}else if(x.id==="dept"){document.querySelector("#requesttype").innerHTML=opt(departments[x.value],departments[x.value][0]);document.querySelector("#templatefields").innerHTML=templateFields(x.value,{},departments[x.value][0]);document.querySelector("#owner").value=owners[x.value];refreshDuplicate()}else if(x.id==="requesttype"){document.querySelector("#templatefields").innerHTML=templateFields(document.querySelector("#dept").value,{},x.value);refreshDuplicate()}else if(x.name==="creator"&&x.closest("#ticketform")){refreshDuplicate()}else if(x.id==="priority"){document.querySelector("#priorityhelp").textContent=priorityInfo[x.value]}else if(x.id==="marketstart"){marketStart=x.value;render()}else if(x.id==="marketend"){marketEnd=x.value;render()}});
document.addEventListener("input",e=>{if(e.target.dataset.filter==="q"){let x=e.target,caret=x.selectionStart;filters.q=x.value;let wrap=document.querySelector(".content > .panel");if(wrap)wrap.outerHTML=ticketTable(filtered(),page);}});
document.addEventListener("submit",e=>{if(e.target.id==="slaform"){e.preventDefault();let f=new FormData(e.target);for(let p of priorities)db.settings.sla[p]=[0,1,2].map(i=>+f.get(p+i));persist();scan();render();toast("SLA targets saved")}});
function canEditTicket(t){return actor===t.ccm||["Management","Administrator"].includes(actor)}
function auditValue(k,v){if(k==="attachments")return (v||[]).map(x=>x.name).join(", ")||"none";return typeof v==="object"&&v!==null?JSON.stringify(v):String(v??"—")}
function readyChecks(t){return !(t.subtasks||[]).some(s=>!s.done)&&dependencyIssues(db,t).length===0}
function refreshDuplicate(){let f=document.querySelector("#ticketform");if(!f)return;let a=duplicateTickets(db,{id:f.dataset.edit||undefined,creator:f.elements.creator.value,department:f.elements.department.value,type:f.elements.type.value});let warning=document.querySelector("#duplicate-warning"),confirm=document.querySelector("#duplicate-confirm");warning.innerHTML=a.length?'<div class="note warning"><strong>Possible duplicate · '+a.length+' similar open request(s)</strong><p>Review these ticket references before creating another request.</p>'+a.map(t=>'<div>'+esc(t.id+' · '+t.title+' · '+t.status)+'</div>').join("")+'</div>':"";confirm.style.display=a.length&&!f.dataset.edit?"flex":"none";if(!a.length)f.elements.confirmDuplicate.checked=false}
let dayScope="My work",calendarScope="My work",calendarMonth=new Date(new Date().getFullYear(),new Date().getMonth(),1),calendarDay=dateKey(new Date());
function dayTickets(){return scopeTickets(db,actor,dayScope).filter(t=>t.status!=="Completed")}
function scopeControl(value,attr){return '<div class="kan-scope" role="group" aria-label="Operational scope">'+["My work","My portfolio","Assigned to me","All tickets"].map(s=>btn(s,attr+'="'+s+'" aria-pressed="'+(value===s)+'"',value===s?"selected":"")).join("")+'</div>'}
function taskRow(t,message){return '<div class="day-task"><div class="day-task-main"><button class="ticket-title" data-ticket="'+t.id+'">'+esc(t.title)+'</button><div class="muted">'+t.id+' · '+esc(cname(t.creator))+' · '+esc(t.owner)+'</div><small>'+esc(message)+'</small></div><div class="day-task-end">'+badge(t.priority)+badge(t.status)+(isOverdue(t)?badge("Overdue"):"")+'</div></div>'}
function myDay(){let rows=dayTickets(),today=dateKey(new Date()),late=rows.filter(isOverdue),follow=rows.filter(t=>dateKey(t.follow)<=today&&t.follow),review=rows.filter(t=>t.status==="Ready for Review"),due=rows.filter(t=>!isOverdue(t)&&dateKey(t.due)===today),blocked=rows.filter(t=>["Blocked","Waiting on Department","Waiting on Creator"].includes(t.status));let panel=(title,list,message)=>'<section class="panel day-panel"><div class="day-panel-title"><h2>'+title+'</h2><span class="lane-count">'+list.length+'</span></div>'+list.sort((a,b)=>new Date(a.due)-new Date(b.due)).map(t=>taskRow(t,message(t))).join("")+(!list.length?'<p class="empty compact">Nothing to action here.</p>':"")+'</section>';return head("My Day","Prioritise the requests that need attention, follow-up or verification today.",btn("＋ New request",'data-act="new"',"primary"))+scopeControl(dayScope,"data-day-scope")+'<div class="kpis">'+kpi("Overdue",late.length,"Past required deadline","◷")+kpi("Follow-ups",follow.length,"Due today or missed","◉")+kpi("Due today",due.length,"Upcoming delivery","▤")+kpi("Awaiting review",review.length,"Verify the outcome","✓")+'</div><div class="grid">'+panel("Overdue requests",late,t=>"Deadline: "+fmt(t.due))+panel("Follow-ups due",follow,t=>"Follow-up: "+fmt(t.follow))+panel("Ready for verification",review,t=>"CCM: "+t.ccm)+panel("Due today",due,t=>"Deadline: "+fmt(t.due))+panel("Blocked or waiting",blocked,t=>t.reason||"Reason not recorded")+'</div>'}
function calendarView(){let y=calendarMonth.getFullYear(),m=calendarMonth.getMonth(),first=new Date(y,m,1),offset=(first.getDay()+6)%7,days=new Date(y,m+1,0).getDate(),rows=signedIn()?liveDueRows():scopeTickets(db,actor,calendarScope).filter(t=>t.status!=="Completed"),cells=[];for(let i=0;i<Math.ceil((offset+days)/7)*7;i++){let date=new Date(y,m,1+i-offset),key=dateKey(date),inMonth=date.getMonth()===m,dates=rows.filter(t=>dateKey(t.due)===key||dateKey(t.follow)===key),d=dates.filter(t=>dateKey(t.due)===key).length,f=dates.filter(t=>dateKey(t.follow)===key).length;cells.push('<button class="cal-day '+(!inMonth?"outside ":"")+(key===calendarDay?"chosen ":"")+(key===dateKey(new Date())?"today ":"")+'" data-cal-date="'+key+'"><strong>'+date.getDate()+'</strong>'+(d?'<span class="cal-event due">'+d+' due</span>':"")+(f?'<span class="cal-event follow">'+f+' follow-up</span>':"")+'</button>')}let selected=rows.filter(t=>dateKey(t.due)===calendarDay||dateKey(t.follow)===calendarDay);return head("Ticket calendar","Deadlines and follow-ups are taken from the same ticket records.",btn("Today",'data-ops="cal-today"'))+scopeControl(calendarScope,"data-cal-scope")+'<section class="panel calendar-panel"><div class="cal-header"><h2>'+calendarMonth.toLocaleDateString("en-GB",{month:"long",year:"numeric"})+'</h2><div class="inline">'+btn("‹ Previous",'data-ops="cal-prev"',"small")+btn("Next ›",'data-ops="cal-next"',"small")+'</div></div><div class="calendar-grid">'+["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(d=>'<div class="cal-weekday">'+d+'</div>').join("")+cells.join("")+'</div></section><section class="panel" style="margin-top:16px"><h2>'+new Date(calendarDay+"T12:00:00").toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long"})+' · '+selected.length+' request(s)</h2>'+selected.map(t=>(signedIn()?liveDueTask:taskRow)(t,[dateKey(t.due)===calendarDay?"Deadline "+fmt(t.due):"",dateKey(t.follow)===calendarDay?"Follow-up "+fmt(t.follow):""].filter(Boolean).join(" · "))).join("")+(!selected.length?'<p class="empty compact">No deadlines or follow-ups for this date.</p>':"")+'</section>'}
function savedViewsBar(){let views=db.ops.savedViews.filter(v=>v.owner===actor&&LEGACY_IDS[v.page]===page||v.owner===actor&&v.page===page);return '<div class="savedviews"><small>Saved views</small>'+views.map(v=>'<div class="savedview"><button data-view-load="'+esc(v.id)+'">'+esc(v.name)+'</button><button data-view-remove="'+esc(v.id)+'" aria-label="Remove '+esc(v.name)+'">×</button></div>').join("")+btn("＋ Save current filters",'data-ops="save-view"',"small")+'</div>'}
function capacitySummary(){let list=[...new Set([...Object.values(owners),...ccms])],rows=list.map(o=>({o,n:openTickets().filter(t=>t.owner===o).length,c:capacityFor(db,o)})),over=rows.filter(r=>r.n>=r.c);return '<div class="kpis">'+kpi("Assigned work",rows.reduce((s,r)=>s+r.n,0),"Open requests")+kpi("At capacity",over.length,"Owners at or above capacity")+kpi("Available slots",rows.reduce((s,r)=>s+Math.max(0,r.c-r.n),0),"Configurable demo limits")+kpi("Overloaded",rows.filter(r=>r.n>r.c).length,"Needs redistribution")+'</div><section class="panel" style="margin-bottom:16px"><h2>Individual owner capacity</h2><div class="capacity-grid">'+rows.map(r=>'<div><div class="inline" style="justify-content:space-between"><strong>'+esc(r.o)+'</strong><span class="'+(r.n>=r.c?"danger":"muted")+'">'+r.n+'/'+r.c+'</span></div><div class="bar" style="margin-top:7px"><i class="'+(r.n>=r.c?"red":"green")+'" style="width:'+Math.min(100,r.n/r.c*100)+'%"></i></div></div>').join("")+'</div></section>'}
function ticketExtras(t,canAction){let subs=t.subtasks||[],deps=t.dependencies||[],editable=canAction&&t.status!=="Completed"&&actor!=="Creator portal";return '<section class="ticket-extra"><div class="inline"><h3 style="margin:0">Subtasks & checklist</h3><small class="right">'+subs.filter(s=>s.done).length+'/'+subs.length+' complete</small></div><div class="bar" style="margin:10px 0"><i class="green" style="width:'+(subs.length?100*subs.filter(s=>s.done).length/subs.length:0)+'%"></i></div>'+subs.map((s,i)=>'<div class="listitem"><label class="check"><input type="checkbox" data-subtask-toggle="'+i+'" '+(s.done?"checked":"")+' '+(!editable?"disabled":"")+'><span '+(s.done?'style="text-decoration:line-through;color:var(--muted)"':"")+'>'+esc(s.title)+'</span></label>'+(editable?btn("Remove",'data-subtask-remove="'+i+'"',"small"):"")+'</div>').join("")+(editable?btn("＋ Add subtask",'data-ops="subtask"',"small"):"")+'<div class="inline" style="margin-top:18px"><h3 style="margin:0">Ticket dependencies</h3>'+ (dependencyIssues(db,t).length?badge("Waiting on dependency"):"")+'</div>'+deps.map(id=>{let d=db.tickets.find(x=>x.id===id);return '<div class="listitem"><button class="ticket-title" data-ticket="'+esc(id)+'">'+esc(id+' · '+(d?.title||"Unavailable"))+'</button>'+badge(d?.status||"Blocked")+(editable?btn("Remove",'data-dependency-remove="'+esc(id)+'"',"small"):"")+'</div>'}).join("")+(editable?btn("＋ Link dependency",'data-ops="dependency"',"small"):"")+'<p class="muted">All subtasks and dependencies must be complete before review or verification.</p></section>'}
function followupReminders(){let now=Date.now();for(let t of openTickets()){let due=new Date(t.follow).getTime();if(!Number.isFinite(due)||due>now)continue;let key=t.id+"|"+t.follow;if(db.ops.reminders[key])continue;db.ops.reminders[key]=iso();if(db.ops.prefs.follow)notify(t.id+" · Follow-up due — "+t.ccm+" / "+t.owner,"follow")}}
function recurringView(){return head("Recurring requests","Create browser-local daily or weekly request schedules using existing tickets as templates.",btn("＋ New schedule",'data-ops="recurring"',"primary")+btn("Run due schedules",'data-ops="run-recurring"'))+'<div class="note">Schedules are checked while the app is open. They do not run on a server or send external alerts.</div>'+table(["Schedule","Base ticket","Frequency","Next run","Status","Actions"],db.ops.recurring.map((r,i)=>'<tr><td><strong>'+esc(r.name)+'</strong></td><td>'+btn(esc(r.templateId),'data-ticket="'+esc(r.templateId)+'"',"small")+'</td><td>'+esc(r.frequency)+'</td><td>'+fmt(r.next)+'</td><td>'+badge(r.active?"Active":"Paused")+'</td><td>'+btn(r.active?"Pause":"Resume",'data-recurring-toggle="'+i+'"',"small")+' '+btn("Remove",'data-recurring-remove="'+i+'"',"small")+'</td></tr>'))}
function processRecurring(){let now=Date.now();for(let r of db.ops.recurring){if(!r.active||new Date(r.next)>now)continue;let base=db.tickets.find(t=>t.id===r.templateId);if(!base){r.active=false;continue}let dueHours=Math.max(1,Math.min(168,hours(base.created,base.due))),followHours=Math.max(1,Math.min(24,hours(base.created,base.follow)));let t={...JSON.parse(JSON.stringify(base)),id:"CCM-"+db.next++,status:"New",created:iso(),due:iso(dueHours),follow:iso(followHours),reason:"",resolution:"",result:"",verified:false,creatorApproved:false,ack:null,action:null,closed:null,comments:[],audit:[],escalation:0,subtasks:(base.subtasks||[]).map(s=>({...s,done:false})),dependencies:[],recurringId:r.id,attachments:[]};t.audit.push({at:iso(),by:"Local scheduler",text:"Generated from recurring schedule "+r.name});db.tickets.unshift(t);notify(t.id+" · Recurring request created for "+t.owner,"assignment");r.next=new Date(now+(r.frequency==="Daily"?86400000:7*86400000)).toISOString()}persist()}
function operationsSettings(){return '<section class="panel" style="margin-bottom:16px"><h2>Notification preferences</h2><p class="muted">Browser-local notifications only; organisation-wide routing will require an authenticated backend.</p><div class="grid">'+Object.entries({assignment:"New assignments",status:"Status changes",sla:"SLA breaches and escalation",follow:"Follow-up reminders",comment:"New comments"}).map(([k,n])=>'<label class="check"><input type="checkbox" data-notify-pref="'+k+'" '+(db.ops.prefs[k]?"checked":"")+'>'+n+'</label>').join("")+'</div></section>'}
function globalSearch(){showModal("Search workspace",'<input type="search" id="global-search" placeholder="Ticket ID, creator, owner, comment or description…" aria-label="Search workspace"><div id="global-results" style="margin-top:12px"><p class="muted">Enter a search term to find tickets and creator profiles.</p></div>',btn("Close",'data-act="close"'));let f=document.querySelector("#global-search");f.focus();f.oninput=()=>{let q=f.value.trim().toLowerCase();if(!q){document.querySelector("#global-results").innerHTML='<p class="muted">Enter a search term.</p>';return}let matches=db.tickets.filter(t=>[t.id,t.title,t.description,cname(t.creator),t.ccm,t.owner,t.department,...t.comments.filter(c=>actor!=="Creator portal"||c.visibility==="Creator-facing").map(c=>c.text)].join(" ").toLowerCase().includes(q)),creators=db.creators.filter(c=>[c.name,c.ccm].join(" ").toLowerCase().includes(q));document.querySelector("#global-results").innerHTML='<h3>Tickets · '+matches.length+'</h3>'+matches.slice(0,15).map(t=>taskRow(t,t.description.slice(0,100))).join("")+'<h3>Creators · '+creators.length+'</h3>'+creators.map(c=>'<div class="listitem"><strong>'+esc(c.name)+'</strong>'+btn("View profile",'data-search-creator="'+c.id+'"',"small")+'</div>').join("")+(!matches.length&&!creators.length?'<p class="muted">No results.</p>':"")}}
document.addEventListener("click",e=>{let el=e.target.closest("[data-ops],[data-day-scope],[data-cal-scope],[data-cal-date],[data-mc-date],[data-view-load],[data-view-remove],[data-subtask-remove],[data-dependency-remove],[data-recurring-toggle],[data-recurring-remove],[data-search-creator]");if(!el)return;let d=el.dataset,t=db.tickets.find(t=>t.id===detailId);if(d.dayScope){dayScope=d.dayScope;render();return}if(d.calScope){calendarScope=d.calScope;render();return}if(d.calDate){calendarDay=d.calDate;calendarMonth=new Date(calendarDay+"T12:00:00");calendarMonth.setDate(1);render();return}if(d.mcDate){modelCalendarLive.pickDate(d.mcDate);return}if(d.viewLoad){let v=db.ops.savedViews.find(v=>v.id===d.viewLoad&&v.owner===actor);if(v){filters={...v.filters};sort={...v.sort};render()}return}if(d.viewRemove){db.ops.savedViews=db.ops.savedViews.filter(v=>v.id!==d.viewRemove||v.owner!==actor);persist();render();return}if(d.searchCreator){modal.close();go("creators");creatorId=+d.searchCreator;render();return}if(d.subtaskRemove!==undefined&&t){let sub=t.subtasks.splice(+d.subtaskRemove,1)[0];audit(t,"Subtask removed: "+sub?.title);persist();showTicket(t.id);return}if(d.dependencyRemove&&t){t.dependencies=t.dependencies.filter(id=>id!==d.dependencyRemove);audit(t,"Dependency removed: "+d.dependencyRemove);persist();showTicket(t.id);return}if(d.recurringToggle!==undefined){let r=db.ops.recurring[+d.recurringToggle];r.active=!r.active;persist();render();return}if(d.recurringRemove!==undefined){db.ops.recurring.splice(+d.recurringRemove,1);persist();render();return}
switch(d.ops){case"search":if(signedIn()){if(routeAllowed('global-search'))go('global-search');else{go('all-tickets');document.querySelector('[data-tk-filter="q"]')?.focus()}}else globalSearch();break;case"cal-prev":calendarMonth=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth()-1,1);calendarDay=dateKey(calendarMonth);render();break;case"cal-next":calendarMonth=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth()+1,1);calendarDay=dateKey(calendarMonth);render();break;case"cal-today":calendarMonth=new Date(new Date().getFullYear(),new Date().getMonth(),1);calendarDay=dateKey(new Date());render();break;case"save-view":simpleForm("Save ticket filters",label("View name",input("name","","text","required maxlength=60"),"full"),v=>{db.ops.savedViews.push({id:crypto.randomUUID(),name:v.name.trim(),owner:actor,page,filters:{...filters},sort:{...sort}})});break;case"capacity":simpleForm("Configure open-ticket capacity",[...new Set([...Object.values(owners),...ccms])].map(o=>label(esc(o),input(o,capacityFor(db,o),"number","required min=1 max=100 step=1"))).join(""),v=>{for(let [k,n] of Object.entries(v))db.ops.capacity[k]=+n});break;case"subtask":if(t){simpleForm("Add subtask · "+t.id,label("Checklist item",input("title","","text","required maxlength=160"),"full"),v=>{if(!v.title.trim())return false;t.subtasks.push({title:v.title.trim(),done:false});if(t.status==="Ready for Review")update(t,{status:"In Progress",creatorApproved:false},"New subtask added");audit(t,"Added subtask: "+v.title)}); }break;case"dependency":if(t){let options=db.tickets.filter(x=>x.id!==t.id&&!t.dependencies.includes(x.id)&&!isCycle(db,t.id,x.id));if(!options.length){toast("No eligible tickets to link.");break}simpleForm("Link ticket dependency",label("Dependency",select("dependency",options.map(x=>({value:x.id,label:x.id+" · "+x.title})),options[0].id),"full"),v=>{if(isCycle(db,t.id,v.dependency)){toast("This would create a circular dependency.");return false}t.dependencies.push(v.dependency);if(t.status==="Ready for Review"&&!readyChecks(t))update(t,{status:"In Progress",creatorApproved:false},"New dependency linked");audit(t,"Linked dependency: "+v.dependency)}); }break;case"recurring":simpleForm("New recurring request",label("Schedule name",input("name","","text","required"),"full")+label("Base ticket",select("templateId",db.tickets.map(t=>({value:t.id,label:t.id+" · "+t.title})),db.tickets[0]?.id),"full")+label("Repeat",select("frequency",["Daily","Weekly"],"Weekly"))+label("First run",input("next",dateVal(iso(24)),"datetime-local","required")),v=>{if(!v.name.trim()||!db.tickets.some(t=>t.id===v.templateId))return false;db.ops.recurring.push({id:crypto.randomUUID(),name:v.name,templateId:v.templateId,frequency:v.frequency,next:new Date(v.next).toISOString(),active:true})});break;case"run-recurring":processRecurring();render();toast("Due schedules checked");break}});
document.addEventListener("change",e=>{let d=e.target.dataset;if(d.notifyPref){db.ops.prefs[d.notifyPref]=e.target.checked;persist();toast("Notification preference saved")}if(d.subtaskToggle!==undefined){let t=db.tickets.find(t=>t.id===detailId),s=t?.subtasks[+d.subtaskToggle];if(s){s.done=e.target.checked;audit(t,(s.done?"Completed":"Reopened")+" subtask: "+s.title);if(t.status==="Ready for Review"&&!s.done)update(t,{status:"In Progress",creatorApproved:false},"Checklist reopened");persist();showTicket(t.id)}}});

const historical=createHistorical({render,head,button:btn,kpi,table,getPage:()=>page,getActor:()=>actor,toast});
document.addEventListener("ccm-signedout",()=>{bootPage=true;explicitPage=false;liveCreatorProfile=null;page='overview';
 try{localStorage.setItem('ccm-page','overview');history.replaceState({route:'overview'},'','#overview')}catch{}
 if(modal.open)modal.close();historical.setSignedOut();liveTicketing.attachments().cleanup();liveTicketing.reset();linkHealthLive.reset();collectionLive.reset();inflowwLive.reset();socialLive.reset();revenueLive.reset();modelCalendarLive.reset();ppvLive.reset();ppvScripts.reset();render()});const creatorMaster=createCreatorMaster({directoryHealth,refreshHealth:()=>{clearManagementData();liveTicketing.retry()},rosterActive:id=>liveTicketing.rosterActive(id),teamPanel:()=>liveTicketing.teamPanel(true),resetTeamPanel:()=>liveTicketing.clearTeamPanel(),archiveRole:()=>hubState.access?.role||currentRole(),onArchiveChange:()=>{resetPlans();healthBatch=null;liveTicketing.retry();hubState.serial++;hubState.weekly=null;pendingProfileWeeks.clear();livePageCache.clear();liveCreatorProfile=null},weekPanel:wkProfile,ticketPanel:id=>liveTicketing.profileTickets(id),contentPanel:id=>signedIn()&&hubLevel('content-requests')>0?combinedContent(id):'',render,head,button:btn,kpi,table,toast,showModal,label,input,area,select,btn,modal});liveTicketing.setProfilePpv(creatorMaster.profilePpv);
const socialIntelligence=createSocialIntelligence({getDb:()=>db,getActor:()=>actor,getPage:()=>page,persist,render,head,btn,kpi,table,select,label,input,area,showModal,toast,modal,download,newForm,notify,ccms,owners});
const linkHealth=createLinkHealth({getDb:()=>db,getActor:()=>actor,getPage:()=>page,persist,render,head,btn,kpi,table,select,label,input,area,showModal,toast,modal,download,newForm,actorOptions,ccms});
document.addEventListener("click",e=>{let x=e.target.closest("[data-si-creator]");if(x){socialIntelligence.showCreator(x.dataset.siCreator);go("Social Intelligence")}});
const linkHealthLive=createLinkHealthLive({render,toast,navigate:go});
const collectionLive=createCollectionLive({render,toast,navigate:go,modal,download});
const inflowwLive=createInflowwLive({render,toast});
const socialLive=createSocialLive({render,toast,download});
const revenueLive=createRevenueLive({render,toast});
const ppvLive=createPpvLive({render,toast});
const ppvScripts=createPpvScripts({render,toast});
const modelCalendarLive=createModelCalendarLive({render,toast});
const LH_PAGES={accounts:"link-health",links:"tracking-links",dashboard:"link-dashboard",needs:"needs-attention",import:"link-import"};
// Model Calendar event delegation
document.addEventListener("click",e=>{
 let el=e.target.closest("[data-mc-refresh],[data-mc-retry],[data-mc-prev],[data-mc-next],[data-mc-today]");
 if(!el)return;
 let d=el.dataset;
 if(d.mcRefresh!==undefined){modelCalendarLive.refreshNow();return}
 if(d.mcRetry!==undefined){modelCalendarLive.run().then(()=>{if(page==="model-calendar")render()});return}
 if(d.mcPrev!==undefined){modelCalendarLive.prevMonth();return}
 if(d.mcNext!==undefined){modelCalendarLive.nextMonth();return}
 if(d.mcToday!==undefined){modelCalendarLive.today();return}
});
document.addEventListener("change",e=>{
 let d=e.target.dataset;
 if(d.mcToggle!==undefined){modelCalendarLive.setToggle(d.mcToggle,e.target.checked);return}
 if(d.mcFilter){modelCalendarLive.setFilter(d.mcFilter,e.target.type==="checkbox"?e.target.checked:e.target.value);return}
});
document.addEventListener("input",e=>{
 let d=e.target.dataset;
 if(d.mcFilter==="q")modelCalendarLive.setFilter("q",e.target.value);
});
document.addEventListener("click",e=>{
 let el=e.target.closest("[data-lh-page],[data-lh-drill],[data-lh-clear],[data-lh-selall],[data-lh-export],[data-lh-bulkarchive],[data-lh-retry],[data-lh-history],[data-lh-actions],[data-lh-act],[data-lh-check],[data-lh-checkopen],[data-lh-ticket],[data-lh-ticketsave],[data-lh-addlink],[data-lh-addsave],[data-lh-metrics],[data-lh-tab],[data-lh-backhistory],[data-lh-needsscope],[data-lh-review],[data-lh-reviewsave],[data-lh-stage]");
 if(!el)return;
 let d=el.dataset;
 if(d.lhPage!==undefined){go(LH_PAGES[d.lhPage]||"link-dashboard");return}
 if(d.lhDrill!==undefined){linkHealthLive.drill(d.lhDrill,d.lhValue);go("Link Health");return}
 if(d.lhClear!==undefined){linkHealthLive.clearFilter(d.lhClear);return}
 if(d.lhSelall!==undefined){linkHealthLive.selectAll(d.lhSelall,d.lhSelall==="accounts"?linkHealthLive.filteredAccounts():linkHealthLive.filteredLinks(),el.checked);return}
 if(d.lhExport!==undefined){linkHealthLive.exportCsv(d.lhExport,d.lhExport==="accounts"?linkHealthLive.filteredAccounts():linkHealthLive.filteredLinks());return}
 if(d.lhBulkarchive!==undefined){linkHealthLive.bulkArchive(d.lhBulkarchive);return}
 if(d.lhRetry!==undefined){linkHealthLive.invalidate();linkHealthLive.run();return}
 if(d.lhHistory!==undefined){page="link-history";linkHealthLive.openHistory(d.lhHistory);render();return}
 if(d.lhActions!==undefined){let [kind,id]=d.lhActions.split("|");linkHealthLive.actionsModal(kind,id);return}
 if(d.lhAct!==undefined){linkHealthLive.applyAction(d.lhAct);return}
 if(d.lhCheckopen!==undefined){let [kind,id]=d.lhCheckopen.split("|");linkHealthLive.checkModal(kind,id);return}
 if(d.lhCheck!==undefined){linkHealthLive.saveCheck(d.lhCheck);return}
 if(d.lhTicket!==undefined){let [kind,id]=d.lhTicket.split("|");linkHealthLive.ticketModal(kind,id);return}
 if(d.lhTicketsave!==undefined){let [kind,id]=d.lhTicketsave.split("|");linkHealthLive.saveTicket(kind,id);return}
 if(d.lhAddlink!==undefined){linkHealthLive.addLinkModal();return}
 if(d.lhAddsave!==undefined){linkHealthLive.saveAddLink();return}
 if(d.lhMetrics!==undefined){page="link-metrics";linkHealthLive.openMetrics(d.lhMetrics);render();return}
 if(d.lhTab!==undefined){linkHealthLive.setHistoryTab(d.lhTab);return}
 if(d.lhBackhistory!==undefined){go(linkHealthLive.getState().history.kind==="account"?"link-health":"tracking-links");return}
 if(d.lhNeedsscope!==undefined){linkHealthLive.setNeedsScope(d.lhNeedsscope);return}
 if(d.lhReview!==undefined){linkHealthLive.reviewModal(d.lhReview);return}
 if(d.lhReviewsave!==undefined){linkHealthLive.saveReview(d.lhReviewsave);return}
 if(d.lhStage!==undefined){linkHealthLive.stageBatch();return}
});
document.addEventListener("change",e=>{
 let d=e.target.dataset;
 if(d.lhFilter){linkHealthLive.setFilter(d.lhFilter,d.lhKey,e.target.type==="checkbox"?e.target.checked:e.target.value);return}
 if(d.lhSel!==undefined){linkHealthLive.selectionChange(d.lhSel,d.lhId,e.target.checked);return}
 if(d.lhQfilter!==undefined){linkHealthLive.setQueueFilter(e.target.value);return}
 if(d.lhMfrom!==undefined){linkHealthLive.setMetricFrom(e.target.value);return}
 if(d.lhMsource!==undefined){linkHealthLive.setMetricSource(e.target.value);return}
});
document.addEventListener("input",e=>{
 let d=e.target.dataset;
 if(d.lhFilter&&d.lhKey==="q"){linkHealthLive.setFilter(d.lhFilter,"q",e.target.value);return}
 if(d.lhEdit!==undefined){linkHealthLive.editImportRow(d.lhEdit,d.lhCol,e.target.value);return}
});
// Live ticketing event delegation
document.addEventListener("click",async e=>{
 let el=e.target.closest("[data-ops-week],[data-ops-history],[data-tk-owner],[data-tk],[data-tk-new],[data-tk-whatsapp],[data-tk-back],[data-tk-retry],[data-tk-clear],[data-tk-save-view],[data-tk-view-load],[data-tk-view-remove],[data-tk-creator],[data-tk-cmd],[data-tk-scan],[data-tk-sla-edit],[data-tk-sla-approve],[data-tk-dept-edit],[data-tk-dept-add],[data-tk-member-toggle],[data-tk-notify-read],[data-tk-notify-all],[data-tk-day-scope],[data-tk-overview]");
 if(!el)return;
 let d=el.dataset;
 if(d.opsHistory!==undefined){if(canReadArchive()){archiveView.mode='history';go('content-requests')}return}
 if(d.opsWeek){
  if(!signedIn()||!hubLevel('quotas')||!/^\d{4}-\d{2}-\d{2}$/.test(d.opsWeek))return;
  hubState.week=d.opsWeek;hubState.weekFilter='';hubState.weekFocus=null;go('quotas');return;
 }
 if(d.tk){e.preventDefault();page="live-tickets-detail";detailId=d.tk;await liveTicketing.openTicket(d.tk);render();return}
 if(d.tkNew!==undefined){if(signedIn())liveTicketing.ensure().then(()=>{if(signedIn()&&liveTicketing.getState().loaded)liveTicketing.newTicketForm()});return}
 if(d.tkWhatsapp!==undefined){liveTicketing.ensure().then(()=>liveTicketing.whatsappForm());return}
 if(d.tkBack!==undefined){liveTicketing.clearDetail();go("all-tickets");return}
 if(d.tkRetry!==undefined){if(page==='overview')livePageCache.delete(hubUid()+'|overview');await liveTicketing.retry();return}
 if(d.tkClear!==undefined){liveTicketing.clearFilters(page==='my-tickets');return}
 if(d.tkOverview){liveTicketing.setOverviewMode(d.tkOverview);return}
 if(d.tkDayScope){liveTicketing.setDayScope(d.tkDayScope);return}
if(d.tkCreator){modal.close();await liveTicketing.ensure();liveCreatorProfile=d.tkCreator;go("workspace-profile");return}
 if(d.tkScan!==undefined&&routeAllowed("sla-settings")){await liveTicketing.scan();return}
 if((d.tkSlaEdit||d.tkSlaApprove||d.tkScan!==undefined)&&!routeAllowed("sla-settings"))return;
 if(d.tkSlaEdit){liveTicketing.editSla(d.tkSlaEdit);return}
 if(d.tkSlaApprove){if(confirm("Approve the SLA targets for "+d.tkSlaApprove+"? They become active for new tickets."))await liveTicketing.approveSla(d.tkSlaApprove);return}
 if(d.tkOwner&&signedIn()){await liveTicketing.handleCommand('assign',d.tkOwner);return}
 if((d.tkDeptAdd!==undefined||d.tkMemberToggle||d.tkDeptEdit)&&(!signedIn()||currentRole()!=='admin'||!routeAllowed("department-setup")))return;
 if(d.tkDeptAdd!==undefined){liveTicketing.addDepartmentMemberForm(d.tkDeptAdd);return}
 if(d.tkDeptEdit){const [dept,user]=d.tkDeptEdit.split('|');liveTicketing.addDepartmentMemberForm(dept,user);return}
 if(d.tkMemberToggle){let [dept,user,enable]=d.tkMemberToggle.split("|");await liveTicketing.toggleMember(dept,user,enable);return}
 if(d.tkNotifyRead){await liveTicketing.markRead(d.tkNotifyRead);return}
 if(d.tkNotifyAll!==undefined){await liveTicketing.markAllRead();return}
 if(d.tkCmd){await liveTicketing.handleCommand(d.tkCmd);return}
});
let liveCreatorProfile=null;
document.addEventListener("click",e=>{
 let el=e.target.closest("[data-tk-save-view],[data-tk-view-load],[data-tk-view-remove]");
 if(!el)return;
 let d=el.dataset;
 if(d.tkSaveView!==undefined){let name=window.prompt("Name this saved filter");if(name&&name.trim())liveTicketing.saveCurrentView(name);return}
 if(d.tkViewLoad){liveTicketing.applySavedView(d.tkViewLoad);return}
 if(d.tkViewRemove!==undefined){liveTicketing.removeSavedView(d.tkViewRemove);return}
});
document.addEventListener("change",e=>{
 if(e.target.dataset.tkNotifFilter!==undefined){liveTicketing.setNotifFilter(e.target.value);return}
 let k=e.target.dataset.tkFilter;
 if(!k||k==="q"||k==="personalSearch")return;
 liveTicketing.setFilter(k,e.target.type==="checkbox"?e.target.checked:e.target.value);
});
document.addEventListener("input",e=>{
 let k=e.target.dataset.tkFilter;
 if(k==="q"||k==="personalSearch")liveTicketing.setFilterQuiet(k,e.target.value);
 if(e.target.id==="tk-global-search")liveTicketing.runGlobalSearch(e.target.value);
});
try{const v=localStorage.getItem("ccm-page");if(v){const pid=LEGACY_IDS[v]||v;page=ROUTES[pid]?pid:"overview"}}catch{}
try{const h=String(location.hash||"").replace(/^#/,"");if(h){const id=LEGACY_IDS[h]||h;if(ROUTES[id]&&routeAllowed(id))page=id;else if(ROUTES[id])page="overview";else page="not-found"}}catch{}
scan();render();
setInterval(async()=>{
 if(!signedIn()||document.hidden||modal.open)return;
 if(['overview','my-day','my-tickets','all-tickets','approvals','notifications','departments','department-setup','reports'].includes(page)){
  if(document.querySelector('.hub-alert-more[open],.work-person[open],.mg-dashboard :focus'))return;
  if(!document.activeElement?.closest('input,textarea,select,[contenteditable],.kanban-scroll'))await liveTicketing.updateQueue();
  return;
 }
 const changed=await liveTicketing.refreshNotifications();if(changed&&(page==='notifications'||LIVE_PAGES.includes(page)))render();
},60000);
setInterval(()=>{if(signedIn()||!creatorMaster.isDemo())return;scan();if(!modal.open&&page==="notifications")render()},60000);


// SS Data is a separate post snapshot. It must never be added to link clicks or sales.
const ssHeadings=['Creator','Platform','Handle','Profile','Service','Month','Date','Export date','Time','AM/PM','Timezone','Post ID','Media','Post count','Post text','Post URL','Impressions','Engagements','Engagement rate as supplied','Likes','Comments','Shares','Tags','KPI week','Link placement','Indicator','Manager'];
const ssDay=(iso,n=0)=>new Date(Date.parse(iso+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const ssDate=iso=>new Date(iso+'T12:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
const ssNum=n=>n==null?'—':Number(n).toLocaleString('en-US');
function ssLink(url,label){try{const u=new URL(url);if(u.protocol==='https:'&&!u.username&&!u.password)return '<a href="'+esc(u.href)+'" target="_blank" rel="noopener noreferrer">'+esc(label)+' ↗</a>'}catch{}return esc(url||'—')}
function ssDetails(r){return '<dl class="ssh-facts">'+ssHeadings.map((k,i)=>{const value=r.cells[i];return '<div><dt>'+k+'</dt><dd>'+([3,15].includes(i)?ssLink(value,value):esc(value||'—'))+'</dd></div>'}).join('')+'</dl><p class="muted">SS Data · Row '+esc(r.source_row)+'</p>'}
function ssRange(start,end){
 const a=start.slice(0,4),b=end.slice(0,4);
 return (start===end?'':ssDate(start)+(a===b?'':' '+a)+' – ')+ssDate(end)+' '+b;
}
function ssPeriod(start,o,f){
 const end=ssDay(start,6),lo=[start,o.first,f.from].filter(Boolean).sort().pop(),hi=[end,o.last,f.to].filter(Boolean).sort()[0];
 return {title:ssRange(lo,hi),partial:lo>start||hi<end};
}
function ssWeeks(data,f,all){
 const weeks=data.weeks,shown=all?weeks:weeks.slice(0,4),fields=['posts','impressions','engagements','likes','comments','shares'];
 if(!weeks.length)return '<p class="muted" role="status">'+(data.options.last?'No posts match these filters.':'No matched social posts in this import.')+'</p>';
 const header=['KPI week','Posts','Impressions','Engagements','Likes','Comments','Shares'];
 const rows=shown.map(w=>{
  const d=w.week_start,{title,partial}=ssPeriod(d,data.options,f);
  return '<tr class="'+(d===f.week?'ssh-current':'')+'"><td><button type="button" data-ssh="week" data-key="'+esc(d)+'" aria-expanded="'+(d===f.week)+'">'+esc(title)+' '+(f.week===d?'▴':'▾')+'</button><small>'+esc(w.kpi_week)+(partial?' · Partial':'')+'</small></td>'+fields.map((k,i)=>{const missing=w['missing_'+k];return '<td data-label="'+header[i+1]+'">'+ssNum(w[k])+(missing&&w[k]!=null?'<span title="'+esc(missing)+' posts missing this metric">*</span>':'')+'</td>'}).join('')+'</tr>';
 }).join('');
 return '<div class="ssh-grid"><table><thead><tr>'+header.map(t=>'<th scope="col">'+t+'</th>').join('')+'</tr></thead><tbody>'+rows+'</tbody></table></div><div class="ssh-foot"><small>'+shown.length+' of '+weeks.length+' weeks with posts · Select dates to see posts</small>'+(weeks.length>4?'<button type="button" class="small" data-ssh="more">'+(all?'Latest 4 weeks':'All '+weeks.length+' weeks')+'</button>':'')+'</div>'+(shown.some(w=>w.missing_impressions||w.missing_engagements)?'<small class="muted">* Total from reported values only. A dash means no figure was supplied.</small>':'');
}
function ssPosts(data,f){
 if(!f.week)return '';
 const first=f.page*20,count=data.count;
 const nav='<div class="ssh-foot"><b>Posts · '+ssDate(f.week)+'</b><span>'+ (count? (first+1)+'–'+Math.min(first+20,count)+' of '+ssNum(count):'No posts')+'</span><button type="button" class="small" data-ssh="back" '+(!first?'disabled':'')+'>Previous</button><button type="button" class="small" data-ssh="next" '+(first+20>=count?'disabled':'')+'>Next</button><button type="button" class="small" data-ssh="close">Close</button></div>';
 return '<div class="ssh-posts" tabindex="-1">'+nav+data.posts.map((r,i)=>{const v=r.cells;return '<article><div><b>'+esc(r.creator)+'</b> · '+esc(v[1])+' · '+ssLink(v[3],v[2])+'<small>'+esc([v[6],v[12],v[24]||'Unspecified',v[26]].filter(Boolean).join(' · '))+'</small></div><div class="ssh-summary">'+esc(v[14]||v[22]||'No caption')+'<small>'+esc(v[16]||'—')+' impressions · '+esc(v[17]||'—')+' engagements</small></div>'+ssLink(v[15],'Post')+'<button type="button" data-ssh="detail" data-key="'+i+'" class="small">Details</button></article>'}).join('')+'</div>';
}


function ssOverview(s){
 const f=s.filters,filtered=Object.keys(f).some(k=>!['week','offset'].includes(k)&&f[k]);
 const w=s.data.weeks[0];if(!w)return '<p class="muted">'+(filtered?'No posts match these filters.':'No matched posts in the import.')+'</p>';
 const {title:range,partial}=ssPeriod(w.week_start,s.data.options,f);
 return '<p class="muted">'+(filtered?'Filtered results':'Latest week with posts')+' · '+esc(range)+(partial?' · Partial week':'')+'</p><div class="v360-social">'+[['posts','Posts'],['impressions','Impressions'],['engagements','Engagements']].map(([k,label])=>'<div><small class="muted">'+label+'</small><strong>'+ssNum(w[k])+'</strong>'+(Number(w['missing_'+k])>0?'<small class="muted">Partial data</small>':'')+'</div>').join('')+'</div>';
}
function ssView(s){
 const {data,filters:f,all,open}=s,o=data.options;
 const select=(k,title)=>'<label>'+title+'<select name="'+k+'"><option value="">All</option>'+(o[k]||[]).filter(Boolean).map(value=>'<option '+(f[k]===value?'selected ':'')+'value="'+esc(value)+'">'+esc(value)+'</option>').join('')+'</select></label>';
 const date=(k,title)=>'<label>'+title+'<input type="date" name="'+k+'" value="'+esc(f[k])+'"></label>';
 const extra=['handle','media','placement','service','manager','from','to'],active=extra.filter(k=>f[k]);
 return '<div class="ssh-title"><div><h2>Weekly social history</h2><small>SS Data · '+esc(o.first&&o.last?ssRange(o.first,o.last):o.last?'Through '+o.last:'Dates unavailable')+' · Post performance by link placement</small></div><button type="button" class="small" data-ssh="reload">Refresh</button></div>'+
 '<form class="ssh-query"><div class="ssh-tools"><label>Search history<input name="q" type="search" maxlength="200" placeholder="Creator, handle, caption, tag or week" value="'+esc(f.q)+'"></label>'+select('platform','Platform')+'<button type="button" data-ssh="filters" aria-expanded="'+open+'">Filters'+(active.length?' ('+active.length+')':'')+'</button><button class="primary" type="submit">Search</button><button type="button" data-ssh="clear">Reset</button></div>'+
 '<div class="ssh-options" '+(open?'':'hidden')+'>'+select('handle','Account')+select('placement','Link placement')+select('media','Media type')+select('service','Service')+select('manager','Manager')+date('from','From')+date('to','To')+'<button class="primary" type="submit">Apply filters</button></div></form>'+
 (!open&&active.length?'<small>'+active.map(k=>esc(k+' · '+f[k])).join(' &nbsp; / &nbsp; ')+'</small>':'')+ssWeeks(data,f,all)+ssPosts(data,f);
}
if(typeof customElements!=='undefined'&&!customElements.get('ccm-social-weeks')){
 let last=null;
 document.addEventListener('ccm-signedout',()=>{last=null});
 customElements.define('ccm-social-weeks',class extends HTMLElement{
  connectedCallback(){
   const creator=this.getAttribute('data-creator'),user=hubUid();
   if(!signedIn()||!user||(creator===null?!routeAllowed('tracking-links'):!(/^[a-f\d-]{36}$/i.test(creator))))return;
   if(!last||last.creator!==creator||last.user!==user||Date.now()-last.at>120000)last={creator,user,at:Date.now(),filters:{},data:null,open:false,all:false};
   this.state=last;this.classList.add('panel');this.onclick=e=>this.act(e);this.onsubmit=e=>{e.preventDefault();e.stopPropagation();this.apply(e.target)};
   if(last.pending)this.load();else if(last.data)this.draw();else this.load();
  }
  valid(){return this.isConnected&&signedIn()&&last===this.state&&hubUid()===this.state.user&&(this.state.creator||routeAllowed('tracking-links'))}
  draw(scroll=false){if(!this.valid())return;this.innerHTML=ssView(this.state);const slot=this.closest?.('[data-v360]')?.querySelector('[data-v360-social]');if(slot)slot.innerHTML=ssOverview(this.state);if(scroll)this.querySelector('.ssh-posts')?.focus()}
  async load(scroll=false){
   const s=this.state;if(!this.valid())return;
   this.innerHTML='<h2>Weekly social history</h2><p role="status">Loading weekly results…</p>';
   const pending=s.pending||hubRpc('ccm_tracking_history',{p_creator:s.creator,p_filters:s.filters});s.pending=pending;
   try{const data=await pending;if(!this.valid()||s.pending!==pending)return;if(!data?.options||!Array.isArray(data.weeks))throw Error('Invalid history');s.data=data;s.at=Date.now();this.draw(scroll)}
   catch{if(this.valid()){s.data=null;const slot=this.closest?.('[data-v360]')?.querySelector('[data-v360-social]');if(slot)slot.textContent='History unavailable. Open View history to retry.';this.innerHTML='<h2>Weekly social history</h2><p role="alert">Unable to load weekly history. <button data-ssh="reload">Retry</button> <button data-ssh="clear">Reset filters</button></p>'}}
   finally{if(this.isConnected&&s.pending===pending)s.pending=null}
  }
  apply(form){const f=Object.fromEntries(new FormData(form));if(f.from&&f.to&&f.from>f.to){toast('Choose a valid date range');return}const s=this.state;s.filters=f;s.open=false;s.all=Object.values(f).some(Boolean);this.load()}
  act(e){const b=e.target.closest('button[data-ssh]');if(!b||b.disabled||!this.valid())return;const s=this.state,f=s.filters,k=b.dataset.ssh,val=b.dataset.key;
   if(k==='filters'){s.open=!s.open;this.querySelector('.ssh-options').hidden=!s.open;b.setAttribute('aria-expanded',String(s.open));return}
   if(k==='detail'){const r=s.data.posts[Number(val)];if(r)showModal('Social post · '+esc(r.creator),ssDetails(r));return}
   if(k==='clear'){s.open=s.all=false;s.filters={};this.load();return}
   if(k==='more'||k==='close'||(k==='week'&&f.week===val)){if(k==='more')s.all=!s.all;delete f.week;delete f.page;this.draw();if(k!=='more')this.querySelector('.ssh-grid')?.scrollIntoView({block:'nearest'});return}
   if(k==='week'){f.week=val;f.page=0}
   if(k==='back'||k==='next')f.page=Math.max(0,f.page+(k==='next'?1:-1));
   this.load(!!f.week);
  }
 });
}

