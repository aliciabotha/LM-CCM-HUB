// Model Calendar — live mirror of the V2 model event calendar (events, complaints,
// notes). Read-only for staff: viewing and a manual "Refresh now"; all data flows
// through the ccm-calendar-sync edge function, never from the browser to V2.
// Complaint timestamps are stored in UTC and rendered on the viewer's LOCAL date.
import * as t from './supabase-historical.js';

const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

const hooks={render:null,toast:null};
function R(){if(hooks.render)hooks.render()}
function toast(msg){if(hooks.toast)hooks.toast(msg)}
function head(title,sub,actions=""){return '<div class="header"><div><h1>'+esc(title)+'</h1><p>'+esc(sub)+'</p></div><div class="actions">'+(actions||'')+'</div></div>'}
function btn(txt,action,cls=""){return '<button class="'+cls+'" '+action+'>'+txt+'</button>'}

function dateKey(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}

let state=freshState();
function freshState(){
 return {
  loaded:false,loadState:null,loadError:null,
  events:[],complaints:[],notes:[],sync:null,
  syncState:null,syncError:null,syncBusy:false,
  month:new Date(new Date().getFullYear(),new Date().getMonth(),1),
  selected:dateKey(new Date()),
  filters:{events:true,complaints:true,notes:true,q:'',matched:'all'}
 };
}

export function createModelCalendarLive({render,toast:toastFn}){
 hooks.render=render;hooks.toast=toastFn;

 // ---------- helpers ----------
 function dayKeyOf(item,kind){
  // Complaints carry full timestamps → the viewer's LOCAL date. Events/notes are dates.
  if(kind==='complaints'&&item.complaint_at){
   const d=new Date(item.complaint_at);
   if(!Number.isNaN(d.getTime()))return dateKey(d);
  }
  return (kind==='events'?item.event_date:kind==='complaints'?null:item.note_date)||null;
 }
 function fmtTime(v){if(!v)return '—';return new Date(v).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"})}
 function monthLabel(){return state.month.toLocaleDateString("en-GB",{month:"long",year:"numeric"})}

 function visible(kind){
  if(!state.filters[kind])return [];
  let rows=state[kind]||[];
  const q=state.filters.q.trim().toLowerCase();
  if(q)rows=rows.filter(r=>[r.model_name,r.event_name,r.complaint_text,r.note,r.complaint_type,r.category,r.personnel_name,r.chatter_name].filter(Boolean).join(' ').toLowerCase().includes(q));
  if(state.filters.matched==='matched')rows=rows.filter(r=>r.model_matched!==false);
  if(state.filters.matched==='unmatched')rows=rows.filter(r=>r.model_matched===false);
  return rows;
 }
 function monthOf(item,kind){
  const k=dayKeyOf(item,kind);
  if(!k)return false;
  const d=new Date(k+'T12:00:00');
  return d.getFullYear()===state.month.getFullYear()&&d.getMonth()===state.month.getMonth();
 }
 function visibleInMonth(kind){return visible(kind).filter(r=>monthOf(r,kind))}

 // ---------- data loading ----------
 async function run(){
  if(!t.signedIn())return;
  state.loadState='loading';state.loadError=null;R();
  try{
   const [events,complaints,notes,logRows]=await Promise.all([
    t.mcAll('ccm_model_calendar_events','id,v2_event_id,model_id,model_name,model_matched,content_manager,ppv_tech,event_name,event_date,is_confirmed,month_label,source,v2_updated_at,synced_at','event_date.asc'),
    t.mcAll('ccm_model_calendar_complaints','id,v2_complaint_id,model_id,model_name,model_matched,complaint_type,complaint_at,complaint_text,personnel_name,shift_number,chatter_name,report_date,manager_name,resolution,additional_notes,category,dock_issued,dock_amount,dock_discord_link,linked_dock_id,created_by,synced_at','complaint_at.asc'),
    t.mcAll('ccm_model_calendar_notes','id,v2_note_id,model_id,model_name,note_date,note,image_url,created_by,synced_at','note_date.asc'),
    t.mcAll('ccm_model_calendar_sync_log','id,started_at,finished_at,trigger,status,message,http_status,received,upserted,skipped,removed,window_start,window_end,unmatched_model_names,source_last_sync','started_at.desc')
   ]);
   state.events=events||[];state.complaints=complaints||[];state.notes=notes||[];
   state.sync=logRows&&logRows[0]?logRows[0]:null;
   state.loadState='ok';state.loaded=true;
  }catch(err){
   state.loadState=err&&err.kind==='auth'?'expired':'error';
   state.loadError=err&&err.kind==='denied'?'Calendar records are restricted to signed-in staff.':(err.message||'The model calendar could not be loaded.');
  }
  R();
 }

 // ---------- refresh ----------
 async function refreshNow(){
  if(!t.signedIn()||state.syncBusy)return;
  state.syncBusy=true;state.syncState=null;state.syncError=null;R();
  try{
   const res=await t.modelCalendarSync({});
   if(res&&res.result==='already_running'){
    state.syncState='busy';
    state.syncError='A refresh is already running. The calendar will update when it completes.';
   }else{
    state.syncState='ok';
    toast('Calendar refreshed'+(res&&res.counts?' · '+res.counts.upserted+' record(s) updated':'')+'.');
    await run();
   }
  }catch(err){
   state.syncState=err&&err.kind==='auth'?'expired':'error';
   state.syncError=err.message||'The refresh could not be started.';
  }
  state.syncBusy=false;R();
 }

 // ---------- state helpers ----------
 function stale(){ // last ok sync older than 80 minutes (two cycles) → warn
  const when=state.sync&&(state.sync.last_ok_sync_at||state.sync.finished_at);
  if(!when)return false;
  return Date.now()-new Date(when).getTime()>80*60000;
 }
 function lastSyncLabel(){
  const when=state.sync&&(state.sync.last_ok_sync_at||state.sync.finished_at);
  return when?fmtTime(when):'Never';
 }

 // ---------- rendering ----------
 function kpis(){
  const e=visibleInMonth('events'),c=visibleInMonth('complaints'),n=visibleInMonth('notes');
  const unmatched=visible('events').concat(visible('complaints')).filter(r=>r.model_matched===false).length;
  return '<div class="kpis">'
   +kpiCard('Events',e.length,monthLabel(),'mc-kpi events')
   +kpiCard('Complaints',c.length,monthLabel(),'mc-kpi complaints')
   +kpiCard('Notes',n.length,monthLabel(),'mc-kpi notes')
   +kpiCard('Model not matched',unmatched,'Across events and complaints','mc-kpi unmatched')
   +'</div>';
 }
 function kpiCard(label,value,sub,cls){return '<div class="kpi '+cls+'"><div class="cap">'+esc(label)+'</div><div class="value">'+value+'</div><small>'+esc(sub)+'</small></div>'}

 function syncBar(){
  const s=state.sync;
  const unmatchedNames=(s&&Array.isArray(s.unmatched_model_names)?s.unmatched_model_names:[]);
  return '<div class="mc-syncbar">'
   +'<div class="mc-syncinfo"><strong>Last synced</strong> '+esc(lastSyncLabel())
   +(s&&s.trigger?' <span class="mc-chip '+(s.trigger==='cron'?'auto':'manual')+'">'+(s.trigger==='cron'?'automatic':'manual')+'</span>':'')
   +(s&&s.source_last_sync?' <span class="muted">· source updated '+esc(fmtTime(s.source_last_sync))+'</span>':'')
   +'<div class="mc-unmatched">'+(unmatchedNames.length?'<details><summary>'+unmatchedNames.length+' model name(s) not matched — open to fix in the V2 sheet</summary><ul>'+unmatchedNames.map(n=>'<li>'+esc(n)+'</li>').join('')+'</ul></details>':'')+'</div></div>'
   +'<div class="mc-syncactions">'+btn('Refresh now','data-mc-refresh','small')+'</div></div>';
 }

 function statusBlocks(){
  let h='';
  const hasData=Boolean(state.events.length||state.complaints.length||state.notes.length);
  if(state.loadState==='loading')h+=hasData?'<div class="cm-updating">Updating the calendar…</div>':'<div class="empty">Loading the model calendar…</div>';
  else if(state.loadState==='expired')h+='<div class="note warning">Your session has expired. Sign in again to view the model calendar.</div>';
  else if(state.loadError)h+=hasData?'<div class="note warning">Could not refresh — showing the last successful calendar.</div>':'<div class="note warning">'+esc(state.loadError)+' '+btn('Retry','data-mc-retry','small')+'</div>';
  if(state.syncError)h+='<div class="note warning">'+esc(state.syncError)+'</div>';
  if(state.loadState==='ok'&&stale())h+='<div class="note">This calendar has not refreshed in over 80 minutes. Automatic refreshes run every 40 minutes, or use Refresh now.</div>';
  return h;
 }

 function filtersBar(){
  const f=state.filters;
  return '<div class="mc-filters">'
   +'<input type="search" placeholder="Search model, event, complaint…" value="'+esc(f.q)+'" data-mc-filter="q" aria-label="Search the calendar">'
   +'<label class="check"><input type="checkbox" data-mc-toggle="events" '+(f.events?'checked':'')+'>Events</label>'
   +'<label class="check"><input type="checkbox" data-mc-toggle="complaints" '+(f.complaints?'checked':'')+'>Complaints</label>'
   +'<label class="check"><input type="checkbox" data-mc-toggle="notes" '+(f.notes?'checked':'')+'>Notes</label>'
   +'<select data-mc-filter="matched" aria-label="Model match filter">'
   +[['all','All models'],['matched','Matched only'],['unmatched','Not matched only']].map(([v,l])=>'<option value="'+v+'" '+(f.matched===v?'selected':'')+'>'+l+'</option>').join('')
   +'</select></div>';
 }

 function calendarGrid(){
  const y=state.month.getFullYear(),m=state.month.getMonth();
  const first=new Date(y,m,1),offset=(first.getDay()+6)%7,days=new Date(y,m+1,0).getDate();
  const byDay=new Map();
  const push=(k,kind,row)=>{if(!byDay.has(k))byDay.set(k,[]);byDay.get(k).push(kind)};
  for(const r of visibleInMonth('events')){const k=dayKeyOf(r,'events');if(k)push(k,'events',r)}
  for(const r of visibleInMonth('complaints')){const k=dayKeyOf(r,'complaints');if(k)push(k,'complaints',r)}
  for(const r of visibleInMonth('notes')){const k=dayKeyOf(r,'notes');if(k)push(k,'notes',r)}
  const today=dateKey(new Date());
  let cells='';
  for(let i=0;i<Math.ceil((offset+days)/7)*7;i++){
   const date=new Date(y,m,1+i-offset),key=dateKey(date),inMonth=date.getMonth()===m;
   const items=byDay.get(key)||[];
   const cE=items.filter(x=>x==='events').length,cC=items.filter(x=>x==='complaints').length,cN=items.filter(x=>x==='notes').length;
   cells+='<button class="mc-day '+(!inMonth?'outside ':'')+(key===state.selected?'chosen ':'')+(key===today?'today ':'')+'" data-mc-date="'+key+'">'
    +'<strong>'+date.getDate()+'</strong>'
    +(cE?'<span class="mc-chip events">'+cE+(cE>1?' events':' event')+'</span>':'')
    +(cC?'<span class="mc-chip complaints">'+cC+'</span>':'')
    +(cN?'<span class="mc-chip notes">'+cN+'</span>':'')
    +'</button>';
  }
  return '<section class="panel mc-calendar-panel"><div class="cal-header">'
   +'<h2>'+monthLabel()+'</h2>'
   +'<div class="inline">'+btn('‹ Previous','data-mc-prev','small')+btn('Today','data-mc-today','small')+btn('Next ›','data-mc-next','small')+'</div></div>'
   +'<div class="calendar-grid">'
   +["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(d=>'<div class="cal-weekday">'+d+'</div>').join('')
   +cells+'</div></section>';
 }

 function dayDetail(){
  const ev=visibleInMonth('events').filter(r=>dayKeyOf(r,'events')===state.selected);
  const co=visibleInMonth('complaints').filter(r=>dayKeyOf(r,'complaints')===state.selected);
  const no=visibleInMonth('notes').filter(r=>dayKeyOf(r,'notes')===state.selected);
  const total=ev.length+co.length+no.length;
  const title=new Date(state.selected+'T12:00:00').toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long"});
  return '<section class="panel" style="margin-top:16px"><h2>'+esc(title)+' · '+total+' item(s)</h2>'
   +'<div class="mc-day-list">'
   +ev.map(r=>itemCard('events',r)).join('')
   +co.map(r=>itemCard('complaints',r)).join('')
   +no.map(r=>itemCard('notes',r)).join('')
   +(!total?'<p class="empty compact">Nothing scheduled for this date with the current filters.</p>':'')
   +'</div></section>';
 }

 function itemCard(kind,r){
  const unmatched=r.model_matched===false;
  let meta='',body='';
  if(kind==='events'){
   meta=[r.content_manager?('Manager '+r.content_manager):'',r.ppv_tech?('PPV tech '+r.ppv_tech):'',r.is_confirmed===true?'Confirmed':r.is_confirmed===false?'Not confirmed':'',r.source?('Source '+r.source):''].filter(Boolean).join(' · ');
   body=r.event_name||'(unnamed event)';
  }else if(kind==='complaints'){
   meta=[r.complaint_type,r.category,r.personnel_name?('Personnel '+r.personnel_name):'',r.shift_number?('Shift '+r.shift_number):'',r.chatter_name?('Chatter '+r.chatter_name):'',r.manager_name?('Manager '+r.manager_name):''].filter(Boolean).join(' · ');
   body=r.complaint_text||'(no complaint text)';
  }else{
   meta=r.created_by?('By '+r.created_by):'';
   body=r.note||'(empty note)';
  }
  if(kind==='events'||kind==='notes'){
   return '<div class="mc-item '+kind+(unmatched?' unmatched':'')+'">'
    +'<div class="mc-item-head"><strong>'+esc(body)+'</strong>'+(unmatched?'<span class="mc-chip unmatched">Model not matched</span>':'')+'</div>'
    +(r.model_name?'<small class="mc-model">Model: '+esc(r.model_name)+'</small>':'')
    +(meta?'<small class="muted">'+esc(meta)+'</small>':'')
    +(kind==='notes'&&r.image_url?'<small>Note image on file</small>':'')
    +'</div>';
  }
  return '<div class="mc-item '+kind+(unmatched?' unmatched':'')+'">'
   +'<div class="mc-item-head"><strong>'+esc(body)+'</strong>'+(unmatched?'<span class="mc-chip unmatched">Model not matched</span>':'')+'</div>'
   +(r.complaint_at?'<small class="muted">'+esc(new Date(r.complaint_at).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}))+'</small>':'')
   +(r.model_name?'<small class="mc-model">Model: '+esc(r.model_name)+'</small>':'')
   +(meta?'<small class="muted">'+esc(meta)+'</small>':'')
   +(r.resolution?'<small>Resolution: '+esc(r.resolution)+'</small>':'')
   +(r.dock_issued===true?'<small>Dock issued'+(r.dock_amount!=null?' · amount '+esc(r.dock_amount):'')+'</small>':'')
   +'</div>';
 }

 function view(){
  if(!t.signedIn())return head('Model calendar','Sign in to view the live model event calendar.')+'<section class="panel"><p class="muted">This page shows the live model event calendar once you are signed in.</p></section>';
  let h=head('Model calendar','Live mirror of the V2 model event calendar — events, complaints and notes. Refreshes automatically every 40 minutes.',btn('Refresh now','data-mc-refresh','primary'))
   +statusBlocks();
  if(state.loadState!=='loading'||state.events.length||state.complaints.length||state.notes.length)h+=syncBar()+kpis()+filtersBar()+calendarGrid()+dayDetail();
  if(state.loadState==='ok'&&!(state.events.length||state.complaints.length||state.notes.length)){
   h+='<section class="panel" style="margin-top:16px"><p class="muted">The mirror is empty. Use Refresh now to pull the calendar from the V2 feed, or wait for the next automatic refresh.</p></section>';
  }
  return h;
 }

 return {
  view,run,refreshNow,
  setFilter(k,v){state.filters[k]=v;R()},
  setToggle(k,v){state.filters[k]=v;R()},
  prevMonth(){state.month=new Date(state.month.getFullYear(),state.month.getMonth()-1,1);R()},
  nextMonth(){state.month=new Date(state.month.getFullYear(),state.month.getMonth()+1,1);R()},
  today(){state.month=new Date(new Date().getFullYear(),new Date().getMonth(),1);state.selected=dateKey(new Date());R()},
  pickDate(k){state.selected=k;const d=new Date(k+'T12:00:00');state.month=new Date(d.getFullYear(),d.getMonth(),1);R()},
  isBusy(){return state.syncBusy},
  reset(){state=freshState()}
 };
}
