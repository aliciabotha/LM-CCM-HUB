import {profileCalendar} from './model-calendar-live.js';
import {revenuePanel} from './revenue-performance.js';
import {creatorPhoto,mainProfileHeader} from './creator-photos.js';
// Live CCM ticketing on top of authenticated RPCs and RLS views.
// Never writes ticket tables directly; department memberships are deactivated (enabled=false), never deleted.
import * as t from './supabase-historical.js';
import {createAttachments} from './attachments.js';

const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=v=>v?new Date(v).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}):"—";
const dateKey=v=>v?localDay(v):'';
const STATUS_LANES=["New","Acknowledged","In Progress","Waiting on Creator","Waiting on Department","Blocked","Ready for Review","Completed"];
const PRIORITIES=["Critical","High","Normal","Low"];
const PRIORITY_INFO={Critical:"Severe creator or revenue impact; act immediately.",High:"Time-sensitive; resolve within the day.",Normal:"Standard operational request.",Low:"Convenience request; no deadline risk."};
const safeURL=s=>/^https?:\/\//i.test(s)?esc(s):"#";

const hooks={render:null,toast:null,navigate:null,profilePpv:null};
function R(){if(hooks.render)hooks.render()}
function toastMsg(msg){if(hooks.toast)hooks.toast(msg);else toastFallback(msg)}
function toastFallback(msg){let el=document.querySelector("#toast");if(el){el.textContent=msg;el.style.display="block";setTimeout(()=>el.style.display="none",3500)}}

let state={
 expandedDepartments:new Set(),memberBusy:false,deptQuery:'',deptScope:'',
 personalSearch:'',personalStage:'all',
 loaded:false,loading:false,error:null,
 tickets:[],templates:[],departments:[],slaRules:[],members:[],staff:[],creators:[],notifications:[],portfolio:[],workload:[],recurring:[],iwAccounts:[],
 filters:{q:"",creator:"",department:"",owner:"",status:"",priority:"",overdue:false,due:""},
 savedFilters:[],detailId:null,people:[],detailError:null,myDayScope:"My work",overviewMode:"kanban",busy:false,notifFilter:""
};
function perUserKey(){return "ccm-live-saved-filters-"+(t.currentUserId()||"anon")}
function loadSavedFilters(){try{state.savedFilters=JSON.parse(localStorage.getItem(perUserKey())||"[]")}catch{state.savedFilters=[]}}
function persistSavedFilters(){try{localStorage.setItem(perUserKey(),JSON.stringify(state.savedFilters))}catch{}}

function genericError(err){
 let m=String(err&&err.message||err||"Request failed");
 if(/Requesting CCM must/.test(m))return 'This ticket type needs a CCM assigned to the creator.';
 if(/Content request creation requires/.test(m))return 'Ask a Super User for View & create access to Content Requests.';
 if(/Creator must be active/.test(m))return 'Select an active creator and try again.';
 if(/Future deadline/.test(m))return 'The deadline and follow-up must both be in the future.';
 if(/Owner must be enabled/.test(m))return 'The owner is no longer eligible. Refresh the department and choose again.';
 if(/Conflict: reload/.test(m))return "Someone updated this ticket first. Reload the ticket and try again.";
 if(/row-level security|permission denied|42501/i.test(m))return "Your role does not allow this action.";
 return "The request could not be completed. Please try again.";
}
function isOverdue(tk){return Boolean(tk&&tk.status!=="Completed"&&(tk.overdue||(tk.due_at&&new Date(tk.due_at)<new Date())))}
function isFollowUpDue(tk){return Boolean(tk.follow_up_at&&tk.status!=="Completed"&&new Date(tk.follow_up_at)<=new Date())}

let attachments=null;
function att(){if(!attachments)attachments=createAttachments({toast:msg=>toastMsg(msg),onChange:()=>R(),getTicketVersion:tid=>{const tk=state.tickets.find(x=>x.id===tid);return tk?tk.version:null}});return attachments}

let loadNo=0,detailNo=0;
function localDay(v){const d=new Date(v);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}
async function calendarSummary(){
 const start=new Date();start.setHours(0,0,0,0);const end=new Date(start);end.setDate(end.getDate()+1);const day=localDay(start);
 const [events,notes,complaints]=await Promise.all([
  t.mcAll('ccm_model_calendar_events','id,model_name,event_name,event_date','id',{event_date:'eq.'+day}),
  t.mcAll('ccm_model_calendar_notes','id,note_date','id',{note_date:'eq.'+day}),
  t.mcAll('ccm_model_calendar_complaints','id,complaint_at','id',{and:`(complaint_at.gte.${start.toISOString()},complaint_at.lt.${end.toISOString()})`})]);
 return {day,events,notes:notes.length,complaints:complaints.length};
}
async function refresh(){
 const serial=++loadNo,uid=t.currentUserId(),valid=()=>serial===loadNo&&uid===t.currentUserId()&&t.signedIn();
 state.loading=true;state.error=null;
 try{
  const [tickets,templates,departments,slaRules,staff,creators,notifications,portfolio,workload,recurring,iwAccounts,members,coverage,calendar,delegates]=await Promise.all([
   t.loadTicketMetrics(),t.loadTicketTemplates(),t.loadDepartments(),t.loadSlaRules(),t.loadStaffDirectory(),t.loadMasterCreators(),t.loadTicketNotifications(),t.loadTicketPortfolio(),t.loadTicketWorkload(),t.loadTicketRecurring(),t.loadInflowwAccounts().catch(()=>null),t.loadDepartmentMembers().catch(()=>null),t.mcAll('ccm_ticket_handovers','id,ticket_id,to_user_id,starts_at,ends_at','id',{to_user_id:'eq.'+uid}).catch(()=>null),calendarSummary().catch(()=>null),t.currentRole()==='admin'?t.mcAll('ccm_creator_memberships','id,creator_id,user_id,role,coverage_start,coverage_until','id',{ended_at:'is.null'}).catch(()=>[]):[]
  ]);
  if(!valid())return;
  if(teamCache?.plan&&tickets?.some?.(x=>!x.owner_id&&x.status!=='Completed'&&planTeam(x)&&Date.parse(x.submitted_at)>teamCache.start))teamCache=null;
  if(![tickets,templates,departments,creators,staff].every(Array.isArray))throw Error('Invalid ticket response');
  Object.assign(state,{tickets,templates:templates.filter(x=>x.enabled),departments,slaRules,staff,creators,notifications,portfolio,workload,recurring,iwAccounts:iwAccounts||[],iwUnavailable:!iwAccounts,members:members||[],membersError:!members,coverage:coverage||[],coverageError:!coverage,calendar,delegates,loaded:true,refreshedAt:Date.now()});
 }catch(err){if(valid()){state.error=genericError(err);state.loaded=false;state.tickets=[]}}
 finally{if(serial===loadNo)state.loading=false}
}
async function loadDetail(id){
 const serial=++detailNo,uid=t.currentUserId();state.detailId=id;state.detailError=null;state.people=[];state.history=[];state.historyError=false;
 const read=(table,cols)=>t.mcAll(table,cols,'created_at.desc,id',{ticket_id:'eq.'+id});
 const item=state.tickets.find(x=>x.id===id);
 const needPlan=teamAdmin()&&item&&!item.owner_id&&item.status!=='Completed'&&planTeam(item)&&!currentRoster()&&typeof t.rpc==='function';
 const [people,notes,links,events,roster]=await Promise.all([t.ticketPeople(id).catch(()=>null),read('ccm_ticket_notes','id,author_id,body,created_at,visibility').catch(()=>null),read('ccm_ticket_evidence','id,author_id,label,url,created_at,visibility').catch(()=>null),read('ccm_ticket_events','id,actor_id,event_type,created_at,detail').catch(()=>null),needPlan?t.rpc('ccm_team_roster',{p:{op:'read'}}).catch(()=>null):null]);
 if(serial!==detailNo||uid!==t.currentUserId()||state.detailId!==id)return [];
 if(roster&&Array.isArray(roster.people)&&teamAdmin()&&(!currentRoster()||currentRoster().version<roster.version))teamCache={user:uid,start:Date.now(),plan:roster};
 state.people=people||[];state.historyError=![notes,links,events].every(Array.isArray);
 state.history=[...(notes||[]),...(links||[]),...(events||[]).filter(e=>!['comment','evidence'].includes(e.event_type))].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
 try{await att().load(id)}catch{if(serial===detailNo)state.detailError='Attachments could not be loaded.'}
 return state.people;
}
function staffName(id){if(!id)return 'Unassigned';if(id===t.currentUserId())return 'You';const s=state.staff.find(x=>x.user_id===id)||state.people.find(x=>x.user_id===id);return s?.display_name||'Staff member'}
function covering(tk,now=Date.now()){return (state.coverage||[]).some(h=>h.ticket_id===tk.id&&h.to_user_id===t.currentUserId()&&Date.parse(h.starts_at)<=now&&Date.parse(h.ends_at)>now)}
function mine(tk){return tk.requester_id===t.currentUserId()||tk.owner_id===t.currentUserId()||covering(tk)}
function canCreate(){return ['admin','ccm'].includes(t.currentRole())}
function isHod(id){return t.currentRole()==='department'&&state.members.some(m=>m.department_id===id&&m.role==='hod'&&m.user_id===t.currentUserId()&&m.enabled)}
function isOwnerDepartment(id){return t.currentRole()==='department'&&state.members.some(m=>m.department_id===id&&m.user_id===t.currentUserId()&&m.enabled)}
function isStaffed(d){return state.members.some(m=>m.department_id===d&&m.enabled&&state.staff.some(s=>s.enabled&&s.role==='department'&&s.user_id===m.user_id))}

function creatorName(id){const c=state.creators.find(x=>x.id===id);return c?(c.display_name||"Creator "+String(id).slice(0,8)):String(id||"").slice(0,8)}
function departmentName(id){const d=state.departments.find(x=>x.id===id);return d?d.name:(id||"—")}
function myMembership(){const uid=t.currentUserId();return state.members.find(m=>m.user_id===uid&&m.enabled)}
function canManageDepartments(){return t.currentRole()==="admin"}

function badge(s,kind){return '<span class="badge '+kind+'">'+esc(s)+'</span>'}
function statusBadge(s){const kind=s==="Completed"?"green":s==="Blocked"?"red":["Ready for Review","Waiting on Creator","Waiting on Department"].includes(s)?"amber":["New"].includes(s)?"gray":"";return badge(s,kind)}
function priorityBadge(p){return badge(p,{Critical:"red",High:"amber",Normal:"",Low:"gray"}[p]||"")}
function overdueBadge(tk){return isOverdue(tk)?badge("Overdue","red"):""}


function matchesTicket(tk,query){
 const q=String(query||'').toLowerCase().trim();
 return !q||['#'+tk.ticket_no,tk.title,tk.description,tk.creator_name,tk.request_type,tk.status,tk.priority,departmentName(tk.department_id),staffName(tk.requester_id),staffName(tk.owner_id)].join(' ').toLowerCase().includes(q);
}
function personalTickets(){
 const today=localDay(Date.now());
 return state.tickets.filter(x=>{
  if(!mine(x)||!matchesTicket(x,state.personalSearch))return false;
  if(state.personalStage==='all')return true;
  if(state.personalStage==='completed')return x.status==='Completed';
  if(x.status==='Completed')return false;
  switch(state.personalStage){
   case 'late':return isOverdue(x);
   case 'today':return dateKey(x.due_at)===today&&!isOverdue(x);
   case 'follow':return isFollowUpDue(x)||dateKey(x.follow_up_at)===today;
   case 'review':return x.status==='Ready for Review';
   case 'blocked':return x.status==='Blocked';
   default:return true;
  }
 });
}
function personalBar(){
 const options=[['all','All my tickets'],['open','Open'],['late','Overdue'],['today','Due today'],['follow','Follow-ups due'],['review','Ready for review'],['blocked','Blocked'],['completed','Completed']];
 return '<section class="panel actions" style="margin-bottom:12px;flex-wrap:wrap"><input type="search" style="flex:1 1 240px;min-width:0" placeholder="Search by ticket, creator or department" aria-label="Search my tickets" data-tk-filter="personalSearch" value="'+esc(state.personalSearch)+'"><select style="width:auto" data-tk-filter="personalStage" aria-label="My ticket status">'+options.map(([value,label])=>'<option value="'+value+'" '+(value===state.personalStage?'selected':'')+'>'+label+'</option>').join('')+'</select>'+btn('Clear','data-tk-clear','small')+'</section>';
}
function queueResult(mode){
 const personal=mode==='personal',rows=personal?personalTickets():filtered();
 if(!rows.length)return '<section class="panel" role="status">No tickets match these filters. '+btn('Clear filters','data-tk-clear','small')+'</section>';
 return mode==='board'&&state.overviewMode!=='table'?boardLanes(rows):ticketTable(rows,personal?'My requests':'Tickets');
}
function emptyQueue(personal=false){
 const title=personal?'No tickets involve you yet':'No tickets are visible yet';
 const message=personal?'Requests you submit, own or cover will appear here.':canCreate()?'Choose New request to log work for an active creator.':'Work shared with your team will appear here.';
 const history=hooks.canReadHistory?.()?btn('View request history','data-ops-history','small'):'';
 return '<section class="panel"><h2>'+title+'</h2><p class="muted">'+message+'</p><div class="actions">'+(personal?btn('All tickets','data-page="all-tickets"','small'):'')+history+'</div></section>';
}
function setQueueFilter(k,v){
 if(k==='personalSearch'||k==='personalStage')state[k]=v;
 else state.filters[k]=v;
}
function filtered(){
 let q=(state.filters.q||"").toLowerCase().trim();
 return state.tickets.filter(tk=>{
  if(state.filters.creator&&String(tk.creator_id)!==state.filters.creator)return false;
  if(state.filters.department&&tk.department_id!==state.filters.department)return false;
  if(state.filters.owner&&tk.owner_id!==state.filters.owner)return false;
  if(state.filters.status&&tk.status!==state.filters.status)return false;
  if(state.filters.priority&&tk.priority!==state.filters.priority)return false;
  if(state.filters.overdue&&!isOverdue(tk))return false;
  if(state.filters.due&&!(tk.due_at&&dateKey(tk.due_at)<=state.filters.due))return false;
  return matchesTicket(tk,q);
 });
}
function detailTicket(){return state.tickets.find(x=>x.id===state.detailId)||null}

function head(title,sub,actions=""){return '<div class="header"><div><h1>'+esc(title)+'</h1><p>'+esc(sub)+'</p></div><div class="actions">'+actions+'</div></div>'}
function btn(txt,action,cls=""){return '<button class="'+cls+'" '+action+'>'+txt+'</button>'}
const kpi=(l,v,s,i="")=>'<div class="kpi"><div class="cap">'+esc(l)+'<span>'+i+'</span></div><div class="value">'+v+'</div><small>'+esc(s)+'</small></div>';
function table(headers,rows){return '<div class="tablewrap"><table><thead><tr>'+headers.map(x=>'<th>'+x+'</th>').join("")+'</tr></thead><tbody>'+rows.join("")+'</tbody></table>'+(!rows.length?'<div class="empty">No matching records.</div>':"")+'</div>'}
function ticketTable(ts,title){
 return '<div class="panel" style="padding:0;overflow:hidden"><div class="tablehead"><h2>'+esc(title)+'</h2><span class="muted">'+ts.length+' live records</span></div>'+table(
  ["Ticket","Creator","Requested by","Department / owner","Priority","Status","Due / follow-up"],
  ts.map(tk=>'<tr data-tk="'+esc(tk.id)+'"><td>'+btn(esc(tk.title),'data-tk="'+esc(tk.id)+'"','ticket-title')+'<small>#'+esc(tk.ticket_no)+' · '+esc(tk.request_type)+'</small></td><td><span class="inline">'+creatorPhoto(tk.creator_id,tk.creator_name||creatorName(tk.creator_id))+esc(tk.creator_name||creatorName(tk.creator_id))+'</span></td><td>'+esc(staffName(tk.requester_id))+'</td><td>'+esc(departmentName(tk.department_id))+'<br><small>'+esc(staffName(tk.owner_id))+'</small></td><td>'+priorityBadge(tk.priority)+'</td><td>'+statusBadge(tk.status)+(isOverdue(tk)?" "+badge("Overdue","red"):"")+'</td><td class="'+(isOverdue(tk)?"danger":"")+'">'+fmt(tk.due_at)+'<br><small>Follow-up '+fmt(tk.follow_up_at)+'</small></td></tr>')
 )+'</div>';
}
function boardCard(tk){
 return '<article class="kanban-card '+(isOverdue(tk)?"late":"")+'"><div class="kan-card-top"><small>#'+esc(tk.ticket_no)+'</small>'+priorityBadge(tk.priority)+overdueBadge(tk)+'</div><button class="kan-title" data-tk="'+esc(tk.id)+'">'+esc(tk.title)+'</button><div class="kan-creator">'+creatorPhoto(tk.creator_id,tk.creator_name||creatorName(tk.creator_id))+'<strong>'+esc(tk.creator_name||creatorName(tk.creator_id))+'</strong></div><div class="kan-team">'+esc(departmentName(tk.department_id))+' · '+esc(tk.request_type)+'</div><div class="kan-owners"><div><span>Requested by</span><b>'+esc(staffName(tk.requester_id))+'</b></div><div><span>Owner</span><b>'+esc(staffName(tk.owner_id))+'</b></div></div><div class="kan-dates"><div><span>Due</span><b class="'+(isOverdue(tk)?"danger":"")+'">'+fmt(tk.due_at)+'</b></div><div><span>Follow-up</span><b>'+fmt(tk.follow_up_at)+'</b></div></div><div class="kan-card-actions">'+btn("Open ticket",'data-tk="'+esc(tk.id)+'"',"small")+'</div></article>';
}
function boardLanes(rows){
 return '<div class="kanban-scroll" tabindex="0" role="region" aria-label="Live kanban board"><div class="kanban-lanes">'+STATUS_LANES.map(status=>{
  let list=rows.filter(x=>x.status===status);
  return '<section class="kanban-lane" data-lane="'+esc(status)+'"><div class="kan-lane-head"><div><span class="lane-dot"></span><h2>'+esc(status)+'</h2><span class="lane-count">'+list.length+'</span></div></div><div class="kan-lane-cards">'+(list.length?list.map(boardCard).join(""):'<div class="kan-empty">No live tickets in this stage</div>')+'</div></section>';
 }).join("")+'</div></div>';
}
function boardSummary(rows){let open=rows.filter(x=>x.status!=="Completed");return '<div class="kan-summary"><div><span>Live tickets</span><strong>'+rows.length+'</strong></div><div><span>Open</span><strong>'+open.length+'</strong></div><div><span>Overdue</span><strong class="danger">'+open.filter(isOverdue).length+'</strong></div><div><span>Ready for review</span><strong class="good">'+rows.filter(x=>x.status==="Ready for Review").length+'</strong></div></div>'}
function filterBar(){
 const f=state.filters;
 const sel=(key,options,label)=>{
  let value=f[key]||"";
  return '<select data-tk-filter="'+key+'" aria-label="Filter by '+esc(label)+'"><option value="">All '+esc(label)+'s</option>'+options.map(o=>'<option value="'+esc(o.value)+'" '+(String(o.value)===String(value)?"selected":"")+'>'+esc(o.label)+'</option>').join("")+'</select>';
 };
 return '<section class="panel"><div class="kan-filters">'+
  '<input type="search" placeholder="Search live tickets…" aria-label="Search live tickets" data-tk-filter="q" value="'+esc(f.q)+'">'+
  sel("creator",state.creators.map(c=>({value:c.id,label:c.display_name})),"creator")+
  sel("department",state.departments.map(d=>({value:d.id,label:d.name})),"department")+
  sel("owner",state.staff.map(s=>({value:s.user_id,label:s.display_name||s.user_id})),"owner")+
  sel("status",STATUS_LANES.map(s=>({value:s,label:s})),"status")+
  sel("priority",PRIORITIES.map(p=>({value:p,label:p})),"priority")+
  '<label class="check"><input type="checkbox" data-tk-filter="overdue" '+(f.overdue?"checked":"")+'>Overdue only</label>'+
  '<label>Due by<input type="date" data-tk-filter="due" value="'+esc(f.due)+'"></label>'+
  '<button class="small" data-tk-clear>Clear</button></div>'+savedViewsBar()+'</section>';
}
function savedViewsBar(){
 let views=state.savedFilters;
 return '<div class="savedviews"><small>Saved filters · only visible to your account</small>'+
  views.map(v=>'<div class="savedview"><button data-tk-view-load="'+esc(v.id)+'">'+esc(v.name)+'</button><button data-tk-view-remove="'+esc(v.id)+'" aria-label="Remove '+esc(v.name)+'">×</button></div>').join("")+
  btn("＋ Save current filters",'data-tk-save-view',"small")+'</div>';
}

function topActions(paste=false){return btn('Refresh','data-tk-retry','small')+(canCreate()?(paste?btn('Paste WhatsApp','data-tk-whatsapp','small'):'')+btn('New request','data-tk-new','primary'):'')}
function teamSetup(){
 if(t.currentRole()!=='admin')return '';
 if(state.membersError)return '<div class="note warning">Department coverage could not be checked. Refresh to try again.</div>';
 const gaps=state.departments.filter(d=>d.enabled&&!isStaffed(d.id));
 if(!gaps.length)return '';
 return '<div class="note warning" style="margin-bottom:14px"><strong>'+gaps.length+' department'+(gaps.length===1?' has':'s have')+' no active owner available.</strong> Requests can be logged, but work cannot start in these queues until a department member is added. '+btn('Manage departments','data-page="departments"','small')+'</div>';
}
function todayActivity(){
 const cal=state.calendar;
 let body='<p class="muted">Calendar activity is unavailable. Refresh to try again.</p>';
 if(cal&&cal.day===localDay(Date.now()))body='<p>'+cal.events.length+' events · '+cal.complaints+' complaints · '+cal.notes+' notes</p>'+cal.events.slice(0,3).map(e=>'<div class="listitem"><strong>'+esc(e.model_name||'Creator')+'</strong><span>'+esc(e.event_name||'Event')+'</span></div>').join('');
 return '<section class="panel"><h2>Creator activity today</h2>'+body+btn('Open model calendar','data-page="model-calendar"','small')+'</section>';
}

// Phase 3F. Current tickets are authoritative. Read history never keeps a closed alert active.
const reminderNames={unassigned:'Needs an owner',critical:'Critical risk',deadline:'Deadline approaching',approval:'Creator approval needed',verify:'CCM verification needed',reviewer:'Assign an independent CCM'};
const stageNames={acknowledge:'Acknowledgement',action:'Action',resolve:'Resolution',deadline:'Deadline',follow_up:'Follow-up'};
function reminderSummary(ev){
 const d=ev?.detail||{},stages=Array.isArray(d.stages)?d.stages:[d.stage];
 const labels=Object.keys(reminderNames).filter(k=>Object.hasOwn(d.signals||{},k)).map(k=>reminderNames[k]);
 const late=stages.filter(k=>Object.hasOwn(stageNames,k)).map(k=>stageNames[k]);
 if(late.length)labels.push(late.join(', ')+' overdue');
 if(d.level>0)labels.push(['','Level 1','Level 2 · Department head','Level 3 · Management'][d.level]||'Escalated');
 return labels.join(' · ')||'Ticket reminder';
}
function ticketAttention(x,now=Date.now()){
 if(!x||x.status==='Completed')return null;
 const review=x.status==='Ready for Review',admin=t.currentRole()==='admin',lead=isHod(x.department_id),management=admin||t.currentRole()==='management';
 const interval=Math.max(1,Number(x.escalation_minutes)||Number(state.slaRules.find(s=>s.priority===x.priority)?.escalation_minutes)||60)*60000;
 const dates=[['deadline',x.due_at],['acknowledge',!x.acknowledged_at&&x.ack_due_at],['action',!x.actioned_at&&x.action_due_at],['resolve',!x.resolved_at&&x.resolution_due_at],['follow_up',x.follow_up_at]];
 const late=dates.filter(([,v])=>v&&Date.parse(v)<=now).sort((a,b)=>Date.parse(a[1])-Date.parse(b[1]));
 const level=late.length?Math.min(3,1+Math.floor((now-Date.parse(late[0][1]))/interval)):0;
 const missing=!x.owner_id||(admin&&!state.membersError&&!state.members.some(m=>m.user_id===x.owner_id&&m.department_id===x.department_id&&m.enabled&&state.staff.some(s=>s.user_id===m.user_id&&s.role==='department'&&s.enabled)));
 const soon=Date.parse(x.due_at)>now&&Date.parse(x.due_at)<=now+interval,critical=x.priority==='Critical';
 const verify=review&&t.currentRole()==='ccm'&&x.owner_id!==t.currentUserId()&&(x.requester_id===t.currentUserId()||covering(x,now));
 const reasons=[];
 if(critical)reasons.push('Critical');
 if(level>=3)reasons.push('Management escalation');else if(level===2)reasons.push('Department head escalation');
 if(missing)reasons.push(x.owner_id?'Reassign owner':'Unassigned');
 if(review)reasons.push(x.approval_required&&!x.creator_approved_at?'Creator approval needed':verify?'Verify and close':'CCM verification needed');
 if(late.length)reasons.push(stageNames[late[0][0]]+' overdue');
 if(soon)reasons.push('Deadline approaching');
 if(x.status==='Blocked')reasons.push('Blocked');
 if(!reasons.length)return null;
 const headMissing=admin&&!state.membersError&&!state.members.some(m=>m.enabled&&m.department_id===x.department_id&&m.role==='hod'&&state.staff.some(s=>s.enabled&&s.role==='department'&&s.user_id===m.user_id));
 const group=management&&(critical||level===3||(level===2&&headMissing))?'Management review':lead&&(level>=2||critical||missing)?'Department head review':verify?'Your review':review?'Awaiting review':missing?'Needs an owner':level?'Overdue':'Upcoming';
 return {x,level,critical,soon,missing,review,verify,reasons,group,rank:critical?0:level===3?1:level===2?2:level?3:missing?4:review?5:6};
}
function attentionList(rows){
 const now=Date.now();return rows.map(x=>ticketAttention(x,now)).filter(Boolean).sort((a,b)=>a.rank-b.rank||Date.parse(a.x.due_at)-Date.parse(b.x.due_at));
}
function attentionLine(a){
 const {x}=a;
 return '<div class="hub-alert-line"><div>'+btn('#'+esc(x.ticket_no)+' · '+esc(x.creator_name)+' · '+esc(x.title),'data-tk="'+esc(x.id)+'"','ticket-title')+'<small>'+esc(departmentName(x.department_id))+' · '+esc(staffName(x.owner_id))+' · Due '+fmt(x.due_at)+'</small><small>'+esc(a.reasons.join(' · '))+'</small></div>'+badge(a.group,a.critical||a.level?'red':'amber')+'</div>';
}
function alertQueue(rows,compact=false){
 const items=attentionList(rows);
 if(!items.length)return compact?'<p class="muted">No work needs attention right now.</p>':'';
 const limit=compact?4:6;
 const more=items.length>limit?'<details class="hub-alert-more"><summary>Show '+(items.length-limit)+' more</summary>'+items.slice(limit).map(attentionLine).join('')+'</details>':'';
 return '<div class="hub-alerts">'+items.slice(0,limit).map(attentionLine).join('')+more+'</div>';
}
function dailyBrief(rows){
 const alerts=attentionList(rows),critical=alerts.filter(a=>a.critical).length,unassigned=alerts.filter(a=>a.missing).length,soon=alerts.filter(a=>a.soon).length,verify=alerts.filter(a=>a.verify).length;
 return '<div class="hub-brief" role="group" aria-label="Daily work summary"><strong>'+rows.length+' open</strong><span>'+alerts.length+' need attention</span>'+(critical?badge(critical+' critical','red'):'')+(unassigned?badge(unassigned+' need an owner','amber'):'')+(soon?badge(soon+' due soon','amber'):'')+(verify?badge(verify+' for your review','amber'):'')+'</div>';
}

function overview(weekly=''){
 if(state.error)return head('Operations overview','Tickets are unavailable.',btn('Retry','data-tk-retry'));
 if(!state.loaded)return '<div role="status">Loading ticket activity…</div>';
 const open=state.tickets.filter(x=>x.status!=='Completed'),creators=state.creators.filter(c=>!c.archived_at&&c.status==='active'),ids=new Set(creators.map(c=>c.id));
 const late=open.filter(isOverdue),review=open.filter(x=>x.status==='Ready for Review'),approval=review.filter(x=>x.approval_required&&!x.creator_approved_at),unowned=open.filter(x=>!x.owner_id);
 let h=head('Operations overview','Live work visible to you · Updated '+fmt(state.refreshedAt),topActions());
 h+='<div class="kpis">'+kpi('Active creators',creators.length,state.iwUnavailable?'Infloww accounts unavailable':state.iwAccounts.filter(a=>!a.archived_at&&ids.has(a.creator_id)).length+' linked Infloww accounts')+kpi('Open tickets',open.length,unowned.length+' unassigned')+kpi('Overdue',late.length,open.filter(isFollowUpDue).length+' follow-ups due')+kpi('Ready for review',review.length,approval.length+' need creator approval')+'</div>'+teamSetup();
 h+='<div class="grid" style="margin-bottom:14px"><section class="panel"><h2>Needs attention</h2>'+alertQueue(open,true)+'<div class="actions">'+btn('My Day','data-page="my-day"','small')+btn('Approvals','data-page="approvals"','small')+btn('All tickets','data-page="all-tickets"','small')+'</div></section>'+todayActivity()+'</div>';
 h+=weekly;
 if(!state.tickets.length)return h+emptyQueue();
 return h+'<h2>Ticket board</h2>'+filterBar()+'<div class="overview-switch" role="group" aria-label="Layout">'+['kanban','table'].map(m=>btn(m==='kanban'?'Kanban':'Table','data-tk-overview="'+m+'" aria-pressed="'+(state.overviewMode===m)+'"',state.overviewMode===m?'selected':'')).join('')+'</div><div id="tk-results" data-mode="board">'+queueResult('board')+'</div>';
}
function ticketsPage(){
 if(!state.loaded||state.error)return overview();
 return head('All tickets','Search and manage requests you can access.',topActions(true))+teamSetup()+(state.tickets.length?filterBar()+'<div id="tk-results">'+queueResult('all')+'</div>':emptyQueue());
}
function myTicketsPage(){
 if(!state.loaded||state.error)return overview();
 const rows=state.tickets.filter(mine);
 return head('My tickets','Requests you submitted, own or currently cover.',topActions())+(state.coverageError?'<div class="note warning">Coverage information is unavailable.</div>':'')+(rows.length?personalBar()+'<div id="tk-results" data-mode="personal">'+queueResult('personal')+'</div>':emptyQueue(true));
}

function approvalsPage(){
 if(state.error&&!state.loaded)return overview();
 let rows=state.tickets.filter(x=>x.status==="Ready for Review");
 return head("Approvals","Department outcomes awaiting CCM verification.")+'<div id="tk-results">'+(rows.length?ticketTable(rows,"Ready for review"):'<div class="empty">No live tickets are waiting for verification.</div>')+'</div>';
}
function refreshResults(){
 const el=document.getElementById('tk-results');if(!el){R();return}
 el.innerHTML=queueResult(el.dataset.mode);
}
function myDay(){
 if(!state.loaded||state.error)return overview();
 const uid=t.currentUserId(),scope=state.myDayScope,today=localDay(Date.now());
 const rows=state.tickets.filter(x=>x.status!=='Completed'&&(scope==='All tickets'||(scope==='Requested by me'?x.requester_id===uid:scope==='Assigned to me'?x.owner_id===uid:scope==='Covering'?covering(x):mine(x))));
 const due=x=>localDay(x.due_at)===today,follow=x=>isFollowUpDue(x)||localDay(x.follow_up_at)===today;
 const flags=new Map(attentionList(rows).map(a=>[a.x.id,a]));
 const reasons=x=>Array.from(new Set([...(flags.get(x.id)?.reasons||[]),isOverdue(x)?'Overdue':due(x)?'Due today':'',isFollowUpDue(x)?'Follow-up due':follow(x)?'Follow up today':'',covering(x)?'Covering':''].filter(Boolean)));
 let h=head('My Day',new Date().toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long'})+' · Times in your local time zone',topActions());
 h+='<div class="kan-scope" role="group" aria-label="Scope">'+['My work','Requested by me','Assigned to me','Covering','All tickets'].map(s=>btn(s,'data-tk-day-scope="'+s+'" aria-pressed="'+(s===scope)+'"',s===scope?'selected':'')).join('')+'</div>';
 if(state.coverageError)h+='<div class="note warning">Handover information could not be loaded. Refresh to retry.</div>';
 if(!rows.length){
  const missing=state.coverageError&&scope==='Covering';
  return h+'<section class="panel"><h2>'+(missing?'Coverage unavailable':'No open tickets in this view')+'</h2><p class="muted">'+(missing?'Refresh to check your handovers.':'Due dates, follow-ups and verification requests will appear here.')+'</p><div class="actions">'+btn('My tickets','data-page="my-tickets"','small')+btn('All tickets','data-page="all-tickets"','small')+'</div></section>';
 }
 h+=dailyBrief(rows)+'<div class="kpis">'+kpi('Overdue',rows.filter(isOverdue).length,'Past the deadline')+kpi('Due today',rows.filter(x=>due(x)&&!isOverdue(x)).length,'Still due today')+kpi('Follow-ups',rows.filter(follow).length,'Due now or today')+kpi('Ready for review',rows.filter(x=>x.status==='Ready for Review').length,'Verification queue')+'</div>';
 const rank=x=>flags.get(x.id)?.critical?-2:flags.get(x.id)?.level>=2?-1:isOverdue(x)?0:isFollowUpDue(x)||x.status==='Blocked'||x.ack_overdue||x.action_overdue||x.resolution_overdue?1:x.status==='Ready for Review'?2:due(x)||follow(x)||flags.has(x.id)?3:4;
 rows.sort((a,b)=>rank(a)-rank(b)||PRIORITIES.indexOf(a.priority)-PRIORITIES.indexOf(b.priority)||Date.parse(a.due_at)-Date.parse(b.due_at));
 const group=(title,list)=>'<section class="panel day-panel"><div class="day-panel-title"><h2>'+title+'</h2><span class="lane-count">'+list.length+'</span></div>'+(list.map(x=>'<div class="day-task"><div class="day-task-main">'+btn('#'+esc(x.ticket_no)+' · '+esc(x.title),'data-tk="'+esc(x.id)+'"','ticket-title')+'<div>'+esc(x.creator_name)+' · '+esc(departmentName(x.department_id))+' · '+esc(staffName(x.owner_id))+'</div><small>Due '+fmt(x.due_at)+' · Follow-up '+fmt(x.follow_up_at)+'</small><div class="inline">'+reasons(x).map(s=>badge(s,'amber')).join('')+'</div></div><div class="day-task-end">'+priorityBadge(x.priority)+statusBadge(x.status)+'</div></div>').join('')||'<p class="muted">Nothing in this list.</p>')+'</section>';
 return h+'<div class="grid">'+group('Needs attention',rows.filter(x=>rank(x)<4))+group('Other open work',rows.filter(x=>rank(x)===4))+'</div>';
}
function dashboards(){
 if(state.error&&!state.loaded)return overview();
 let a=state.tickets.filter(x=>x.status!=="Completed");
 let maxOpen=Math.max(1,...state.workload.map(x=>x.open_count||0));
 let pendingApprovals=state.tickets.filter(x=>x.approval_required&&x.status==="Ready for Review"&&!x.creator_approved_at);
 return head("Dashboards","Role-based reporting drawn from the same live ticket records.")+
  '<div class="kpis">'+kpi("Open tickets",a.length,"Across all departments")+kpi("Overdue",a.filter(isOverdue).length,"Requires follow-up")+kpi("Ready for review",a.filter(x=>x.status==="Ready for Review").length,"Awaiting CCM verification")+kpi("Completed",state.tickets.filter(x=>x.status==="Completed").length,"Verified outcomes")+'</div>'+
  '<div class="split"><section class="panel"><h2>Department workload</h2>'+(state.workload.length?state.workload.map(w=>'<div class="barrow"><span>'+esc(departmentName(w.department_id))+'</span><div class="bar"><i style="width:'+Math.min(100,(w.open_count||0)/maxOpen*100)+'%"></i></div><strong>'+(w.open_count||0)+'</strong></div>').join(""):'<p class="muted">No live workload rows yet.</p>')+'</section>'+
  '<section class="panel"><h2>My portfolio (CCM)</h2>'+(state.portfolio.length?state.portfolio.map(p=>'<div class="listitem"><span>'+(p.requester_id===t.currentUserId()?"<strong>You</strong>":esc(staffName(p.requester_id)))+'</span><span>'+esc(p.open_count||0)+' open · '+esc(p.overdue_count||0)+' overdue · '+esc(p.review_count||0)+' review</span></div>').join(""):'<p class="muted">No portfolio rows are visible to you yet.</p>')+'</section></div>'+
  '<div class="split"><section class="panel"><h2>Recurring requests</h2>'+(state.recurring.length?state.recurring.map(r=>'<div class="listitem"><span>'+esc(r.creator_name||creatorName(r.creator_id))+' · '+esc(departmentName(r.department_id))+' · '+esc(r.request_type||"")+'</span>'+badge((r.ticket_count??r.times_seen??0)+'x',"amber")+'</div>').join(""):'<p class="muted">No recurring patterns detected.</p>')+'</section>'+
  '<section class="panel"><h2>Pending approvals</h2>'+(pendingApprovals.length?pendingApprovals.map(tk=>'<div class="listitem"><button class="ticket-title" data-tk="'+esc(tk.id)+'">'+esc(tk.title)+'</button>'+statusBadge(tk.status)+'</div>').join(""):'<p class="muted">No creator approvals pending.</p>')+'</section></div>';
}
function runGlobalSearch(q){
 let results=document.querySelector("#tk-global-results");if(!results)return;
 q=q.trim().toLowerCase();
 if(!q){results.innerHTML='<p class="muted">Type to search live tickets and creators.</p>';return}
 let ts=state.tickets.filter(tk=>[tk.ticket_no,tk.title,tk.description,tk.creator_name,tk.request_type,departmentName(tk.department_id),staffName(tk.requester_id),staffName(tk.owner_id)].join(" ").toLowerCase().includes(q));
 let cs=state.creators.filter(c=>(c.display_name||"").toLowerCase().includes(q));
 results.innerHTML='<h3>Live tickets · '+ts.length+'</h3>'+ts.slice(0,15).map(tk=>'<div class="day-task"><div class="day-task-main"><button class="ticket-title" data-tk="'+esc(tk.id)+'">'+esc(tk.title)+'</button><div class="muted">#'+esc(tk.ticket_no)+' · '+esc(tk.creator_name||creatorName(tk.creator_id))+' · '+esc(departmentName(tk.department_id))+'</div></div>'+statusBadge(tk.status)+'</div>').join("")+'<h3>Creators · '+cs.length+'</h3>'+cs.slice(0,10).map(c=>'<div class="listitem"><strong>'+esc(c.display_name)+'</strong>'+btn("Open creator profile",'data-tk-creator="'+esc(c.id)+'"',"small")+'</div>').join("")+(!ts.length&&!cs.length?'<p class="muted">No results.</p>':"");
}
function globalSearch(){
 return head("Global search","Search live tickets and creators across the whole workspace.")+
  '<div class="panel"><input type="search" id="tk-global-search" placeholder="Ticket, creator, owner, type…" aria-label="Global search" style="width:100%"><div id="tk-global-results" style="margin-top:12px"><p class="muted">Type to search live tickets and creators.</p></div></div>';
}
function slaRulesView(){
 return head("SLA settings","Targets in minutes. The Hub checks open tickets every five minutes.")+
  '<div class="note warning" style="margin-bottom:12px">The internal reminder scan uses provisional timings. The standard automatic SLA scan covers approved rules. Deadlines use the interval saved on each ticket. Email delivery is off.</div>'+
  '<div class="note" style="margin-bottom:12px">SLA escalation scan: '+btn("Run SLA scan now",'data-tk-scan',"small")+' <span class="muted">Creates overdue escalations for eligible tickets.</span></div>'+
  table(["Priority","Acknowledge","Action","Resolve","Escalation","Criteria","Status",""],state.slaRules.map(r=>'<tr><td>'+priorityBadge(r.priority)+'</td><td>'+esc(r.acknowledge_minutes)+'m</td><td>'+esc(r.action_minutes)+'m</td><td>'+esc(r.resolution_minutes)+'m</td><td>'+esc(r.escalation_minutes)+'m</td><td><small>'+esc(r.criteria||"—")+'</small></td><td>'+(r.provisional?badge("Provisional — awaiting approval","amber"):badge("Approved","green"))+'</td><td>'+(t.currentRole()==="admin"?btn("Edit",'data-tk-sla-edit="'+esc(r.priority)+'"',"small")+(r.provisional?" "+btn("Approve",'data-tk-sla-approve="'+esc(r.priority)+'"',"small primary"):""):"")+'</td></tr>'));
}
function editSla(priority){
 const r=state.slaRules.find(x=>x.priority===priority);if(!r)return;
 const modal=document.querySelector("#modal");
 modal.innerHTML='<div class="modalhead"><h2>Edit SLA targets · '+esc(priority)+'</h2><button data-act="close" aria-label="Close">×</button></div><div class="modalbody"><form id="tk-sla-form" class="fieldgrid">'+
  [["acknowledge_minutes","Acknowledge (minutes)"],["action_minutes","Action (minutes)"],["resolution_minutes","Resolve (minutes)"],["escalation_minutes","Escalation (minutes)"]].map(([k,l])=>'<label>'+esc(l)+'<input name="'+k+'" type="number" min="1" step="1" value="'+esc(r[k])+'" required></label>').join("")+
  '<div class="note full">Saving keeps these targets provisional. New tickets use them for internal reminders. Approve separately for the standard SLA scan. Only administrators can change SLA rules.</div></form></div><div class="modalfoot"><button data-act="close">Cancel</button><button class="primary" type="submit" form="tk-sla-form">Save as provisional</button></div>';
 if(!modal.open)modal.showModal();
 document.querySelector("#tk-sla-form").onsubmit=async e=>{
  e.preventDefault();
  const d=Object.fromEntries(new FormData(e.target));
  try{
   await t.slaRuleUpdate(priority,{acknowledge_minutes:+d.acknowledge_minutes,action_minutes:+d.action_minutes,resolution_minutes:+d.resolution_minutes,escalation_minutes:+d.escalation_minutes,provisional:true});
   modal.close();await refresh();R();toastMsg("SLA targets saved as provisional.");
  }catch(err){toastMsg(genericError(err))}
 };
}
async function approveSla(priority){
 try{
  await t.slaRuleUpdate(priority,{provisional:false});
  await refresh();R();toastMsg("SLA targets for "+priority+" approved and now active.");
 }catch(err){toastMsg(genericError(err))}
}



const teamTitles={ccm:'CCM',content:'Content',ppv:'PPV'};
let teamCache=null,teamView={tab:'people',q:'',team:''};
const teamAdmin=()=>canManageDepartments()&&t.signedIn();
function currentRoster(){return teamAdmin()&&teamCache?.user===t.currentUserId()?teamCache.plan:null}
function rosterBtn(label,op,id='',key='',cls='small'){
 return btn(esc(label),'data-team-op="'+op+'" data-team-id="'+esc(id)+'" data-team-key="'+esc(key)+'"',cls);
}
function plannedPeople(dept){return (currentRoster()?.people||[]).filter(x=>x.team===dept&&!x.archived&&!x.staff).map(x=>x.label)}

function planTeam(tk){
 if(tk.department_id==='operations'&&(tk.request_type==='Creator complaint'||state.templates.some(x=>x.id===tk.template_id&&x.code==='creator_complaint')))return 'ccm';
 return ['ppv','content'].includes(tk.department_id)?tk.department_id:null;
}
function ticketPlan(tk){
 const plan=currentRoster(),key=planTeam(tk);if(!plan||!key||tk.owner_id||tk.status==='Completed')return '';
 const person=plan.people.find(p=>p.id===plan.plans?.[tk.id]);
 return rosterBtn(person?(key==='ccm'?'CCM follow-up · ':'Planned · ')+person.label:'Plan work','plan',tk.id,key);
}
function workloadRows(plan,row){
 const now=Date.now(),day=86400000,local=new Date(now+7200000);
 const monday=Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate()-(local.getUTCDay()+6)%7)-7200000;
 const people=plan.people.filter(p=>!p.archived).map(p=>({...p,jobs:[],models:plan.creators.filter(c=>c[p.team]===p.id).map(c=>c.name)}));
 const byId=new Map(people.map(p=>[p.id,p])),owners=new Map(people.filter(p=>p.staff&&p.team!=='ccm').map(p=>[p.staff+'|'+p.team,p]));
 for(const x of state.tickets){
  const done=x.status==='Completed',end=Date.parse(x.verified_at||x.resolved_at);
  if(done&&!(end>=monday&&end<=now))continue;
  const key=x.owner_id+'|'+x.department_id;
  let person=x.owner_id?owners.get(key):!done&&byId.get(plan.plans?.[x.id]);
  if(x.owner_id&&!person){
   person={id:key,team:x.department_id,staff:x.owner_id,label:staffName(x.owner_id),jobs:[],models:[]};owners.set(key,person);people.push(person);
  }
  if(person)person.jobs.push(x);
 }
 const targets=[['acknowledged_at','ack_due_at'],['actioned_at','action_due_at'],['resolved_at','resolution_due_at']];
 const link=x=>'<div class="work-job">'+btn('#'+esc(x.ticket_no)+' · '+esc(x.title),'data-tk="'+esc(x.id)+'"','ticket-title')+'<small>'+esc(x.creator_name)+' · '+(x.status==='Completed'?'Closed '+fmt(x.verified_at||x.resolved_at):(x.owner_id?'Owned':'Planned')+' · Due '+fmt(x.due_at))+'</small></div>';
 return people.map(p=>{
  const open=p.jobs.filter(x=>x.status!=='Completed').sort((a,b)=>Date.parse(a.due_at)-Date.parse(b.due_at)),done=p.jobs.filter(x=>x.status==='Completed');
  const overdue=open.filter(isOverdue).length,soon=open.filter(x=>!isOverdue(x)&&Date.parse(x.due_at)>=now&&Date.parse(x.due_at)<=now+day*7).length;
  const times=done.map(x=>Date.parse(x.resolved_at)-Date.parse(x.submitted_at)).filter(v=>Number.isFinite(v)&&v>=0);
  const minutes=times.length?Math.round(times.reduce((a,b)=>a+b,0)/times.length/60000):null;
  const scored=done.filter(x=>targets.every(([a,b])=>Number.isFinite(Date.parse(x[a]))&&Number.isFinite(Date.parse(x[b]))));
  const met=scored.filter(x=>targets.every(([a,b])=>Date.parse(x[a])<=Date.parse(x[b]))).length;
  const planned=open.filter(x=>!x.owner_id).length;
  const team=teamTitles[p.team]||departmentName(p.team);
  const details='<details class="work-person"><summary>'+esc(p.label)+'</summary><small>'+p.models.length+' creators · '+(p.staff?'Linked':'No login')+'</small>'+(p.models.length?'<div class="team-models">'+p.models.map(esc).join(' · ')+'</div>':'')+(p.jobs.length?[...open,...done].map(link).join(''):'<small>No tickets in this period</small>')+'</details><small>'+esc(team)+'</small>';
  return {overdue,open:open.length,label:p.label,html:row([p.label,team,...p.models,...p.jobs.flatMap(x=>[x.title,x.creator_name,x.ticket_no])],[p.team,overdue?'late':'',planned?'planned':'',open.length?'busy':''],[details,'<strong>'+open.length+'</strong><small>'+planned+' planned</small>',overdue?badge(overdue+' overdue','red'):'0',String(soon),String(done.length),minutes===null?'—':Math.floor(minutes/60)+'h '+minutes%60+'m',scored.length?Math.round(100*met/scored.length)+'%<small>'+met+' of '+scored.length+'</small>':'—'])};
 }).sort((a,b)=>b.overdue-a.overdue||b.open-a.open||a.label.localeCompare(b.label)).map(x=>x.html);
}
function drawRoster(plan,staffPage=false){
 const {people,creators,history}=plan,keys=Object.keys(teamTitles),active=people.filter(p=>!p.archived);
 const byId=id=>people.find(p=>p.id===id),name=id=>byId(id)?.label||'';
 const mismatch=c=>!!c.ccm&&(c.header||'').trim().toLowerCase()!==name(c.ccm).toLowerCase();
 const gaps=c=>keys.filter(k=>!c[k]||byId(c[k])?.archived);
 const review=creators.filter(c=>mismatch(c));
 const tab=teamView.tab;
 const tabs=[['people','Roster',active.length],['creators','Allocations',creators.length],['suggestions','PPV suggestions',plan.suggestions?.length||0],['workload','Workload',null],['review','CCM review',review.length],['archived','Archived',people.length-active.length],['history','History',null]];
 const summary=keys.map(k=>teamTitles[k]+' '+creators.filter(c=>!!c[k]&&!byId(c[k])?.archived).length+'/'+creators.length).join(' · ');
 let html='<section class="panel plan-roster" data-team-panel><div class="day-panel-title"><h2>Team and allocations</h2><div class="actions">'+rosterBtn('Refresh','reload')+rosterBtn('Add name','add','','','primary')+'</div></div><p class="muted">'+esc(summary)+' · '+active.filter(p=>!p.staff).length+' names without a linked account</p>';
 html+='<div class="kan-scope" role="group" aria-label="Team views">'+tabs.map(([k,title,n])=>btn(title+(n===null?'':' · '+n),'data-team-op="tab" data-team-id="'+k+'" aria-pressed="'+(k===tab)+'"',tab===k?'selected':'')).join('')+'</div>';
 
 if(tab==='suggestions'||tab==='workload'){
  const reviewMode=tab==='suggestions';
  const scopes=reviewMode?[['','All open PPV roles'],['suggested','With suggestions'],['check','Check model name'],['manual','Choose manually']]:[['','All people'],['busy','Open work'],['late','Overdue'],['planned','Planned work'],...keys.map(k=>[k,teamTitles[k]])];
  html+='<div class="actions team-search"><input type="search" data-team-find aria-label="Search team records" placeholder="Search by name or creator" value="'+esc(teamView.q)+'"><select aria-label="Team filter" data-team-scope>'+scopes.map(([k,label])=>'<option value="'+k+'" '+(teamView.team===k?'selected':'')+'>'+label+'</option>').join('')+'</select></div>';
 }
else html+='<div class="actions team-search"><input type="search" aria-label="Search team records" placeholder="Search people, creators or history" data-team-find value="'+esc(teamView.q)+'">'+(['people','archived','creators'].includes(tab)?'<select aria-label="Team filter" data-team-scope><option value="">'+(tab==='creators'?'All creators':'All teams')+'</option>'+keys.map(k=>'<option value="'+k+'" '+(teamView.team===k?'selected':'')+'>'+(tab==='creators'?'Missing ':'')+teamTitles[k]+'</option>').join('')+'</select>':'')+'</div>';
 const row=(terms,groups,cells)=>'<tr data-team-row="'+esc(terms.filter(Boolean).join(' ').toLowerCase())+'" data-team-groups="'+groups.join(' ')+'"><td>'+cells.join('</td><td>')+'</td></tr>';
 let rows=[],cols=[];
 
 if(tab==='suggestions'){
  cols=['Creator','Suggested PPV tech','Calendar evidence','Review'];
  const pending=creators.filter(c=>!c.ppv);
  const matches=new Map((plan.suggestions||[]).map(s=>[s.creator,s]));
  const total=pending.filter(c=>matches.has(c.id)).length;
  html+='<p class="muted">'+total+' suggested · '+(pending.length-total)+' need a manual choice. Only confirmed assignments route new PPV tickets.</p>';
  rows=pending.sort((a,b)=>Number(matches.has(b.id))-Number(matches.has(a.id))||a.name.localeCompare(b.name)).map(c=>{
   const s=matches.get(c.id),tech=s&&name(s.person);
   return row([c.name,tech,s?.last_day],[s?'suggested':'manual',s&&!s.matched?'check':''],['<strong>'+esc(c.name)+'</strong>',s?esc(tech):'—',s?badge(s.matched?(s.days>1?'Repeated match':'Single day'):'Check model name',s.matched&&s.days>1?'green':'amber')+'<small>'+esc(s.events)+' events · '+esc(s.days)+' day'+(s.days===1?'':'s')+' · Latest '+esc(s.last_day)+'</small>':'No clear match',rosterBtn(s?'Review suggestion':'Choose tech',s?'suggest':'assign',c.id,'ppv')]);
  });
 }else if(tab==='workload'){
  cols=['Team member','Open','Overdue','Due in 7 days','Closed this week','Avg. turnaround','SLA met'];
  if(!state.loaded||state.error)return html+'<p class="muted" role="status">'+(state.error?'Tickets unavailable. Refresh to retry.':'Loading ticket activity…')+'</p><p data-team-empty hidden></p></section>';
  rows=workloadRows(plan,row);
  html+='<p class="muted">Expand a name for creators and tickets. Open totals include planned work. Unplanned tickets stay in department queues.</p><details class="work-guide"><summary>How performance is measured</summary>Since Monday, South African time. Closures count for the ticket owner. Turnaround runs from submission to resolution. SLA requires acknowledgement, action and resolution on time. A dash means there is no measurable result.</details>';
 }
else if(tab==='people'||tab==='archived'){
  cols=['Name','Team','Creators','Account',''];
  rows=people.filter(p=>!!p.archived===(tab==='archived')).sort((a,b)=>a.team.localeCompare(b.team)||a.label.localeCompare(b.label)).map(p=>{
   const models=creators.filter(c=>c[p.team]===p.id).map(c=>c.name);
   const actions=p.archived?rosterBtn('Restore','restore',p.id):rosterBtn('Edit','rename',p.id)+(p.team==='ccm'?'':rosterBtn(p.staff?'Account':'Link','link',p.id))+rosterBtn('Archive','archive',p.id);
   return row([p.label,p.source,p.team,...models],[p.team],['<strong>'+esc(p.label)+'</strong>'+(p.source==='Calendar'?'<small>Calendar source</small>':''),teamTitles[p.team],models.length?'<details><summary>'+models.length+' assigned</summary><div class="team-models">'+models.map(esc).join(' · ')+'</div></details>':'—',p.staff?badge('Linked','green'):badge('No login','gray'),'<div class="actions">'+actions+'</div>']);
  });
  html+='<p class="muted">Adding a name grants no access. Link CCM accounts in Creators → Staff. Calendar entries alone do not assign a creator.</p>';
 }else if(tab==='creators'){
  cols=['Creator','CCM','Content manager','PPV tech'];
  rows=creators.map(c=>row([c.name,...keys.map(k=>name(c[k]))],gaps(c),['<strong>'+esc(c.name)+'</strong>',...keys.map(k=>rosterBtn(name(c[k])||'＋ Assign','assign',c.id,k,'team-cell'+(!c[k]?' vacant':''))+(byId(c[k])?.archived?badge('Archived','amber'):''))]));
  html+='<p class="muted">Select a name to change the assignment. The filter shows creators with an open role.</p>';
 }else if(tab==='review'){
  cols=['Creator','Profile header','Assigned CCM',''];
  rows=review.map(c=>row([c.name,c.header,name(c.ccm)],[],[esc(c.name),esc(c.header||'Missing'),esc(name(c.ccm)),'<div class="actions">'+rosterBtn('Use assigned CCM','align',c.id,'ccm')+rosterBtn('Change assignment','assign',c.id,'ccm')+'</div>']));
  html+='<p class="muted">Review each difference before changing the Hub header. FIN stays unchanged.</p>';
 }else{
  cols=['When','Change','Previous','New','Reason'];
  rows=history.map(h=>row([h.author,h.subject,h.action,h.was,h.became,h.reason],[],[esc(new Date(h.happened).toLocaleDateString('en-GB'))+'<small>'+esc(h.author||'Hub')+'</small>',esc(h.subject)+'<small>'+esc(h.action)+'</small>',esc(h.was||'—'),esc(h.became||'—'),esc(h.reason||'—')]));
  html+='<p class="muted">Latest 200 changes. Older entries remain in the Hub.</p>';
 }
 return html+'<div class="team-table">'+(rows.length?table(cols,rows):'')+'</div><p class="muted" data-team-empty '+(rows.length?'hidden':'')+'>No matching records.</p></section>';
}
function filterRoster(){
 const root=document.querySelector('[data-team-panel]');if(!root||!teamAdmin())return;
 const q=root.querySelector('[data-team-find]')?.value||'',scope=root.querySelector('[data-team-scope]')?.value||'';
 teamView.q=q;teamView.team=scope;let count=0;
 for(const el of root.querySelectorAll('[data-team-row]')){el.hidden=!el.dataset.teamRow.includes(q.trim().toLowerCase())||!!scope&&!el.dataset.teamGroups.split(' ').includes(scope);if(!el.hidden)count++}
 root.querySelector('[data-team-empty]').hidden=count>0;
}
function teamPanel(staffPage=false){
 if(!teamAdmin())return '';
 const user=t.currentUserId();
 if(!teamCache||teamCache.user!==user||Date.now()-teamCache.start>300000){
  const item=teamCache={user,start:Date.now()};
  t.rpc('ccm_team_roster',{p:{op:'read'}}).then(plan=>{if(!Array.isArray(plan?.people)||!Array.isArray(plan?.creators)||!Array.isArray(plan?.history))throw Error();item.plan=plan}).catch(()=>{item.failed=true}).finally(()=>{
   if(teamCache===item&&teamAdmin()&&t.currentUserId()===user&&document.querySelector('[data-plan-pending]'))R();
  });
 }
 if(teamCache.failed)return '<p class="note warning" role="alert">Team roster unavailable. '+rosterBtn('Retry','reload')+'</p>';
 if(!teamCache.plan)return '<div class="panel" data-plan-pending role="status">Loading team roster…</div>';
 if(teamView.q||teamView.team)queueMicrotask(filterRoster);
 return drawRoster(teamCache.plan,staffPage);
}

function teamAction(op,id='',key=''){
 if(!teamAdmin())return;
 if(op==='reload'){teamCache=null;if(teamView.tab==='workload')refresh().then(R);R();return}
 const plan=currentRoster();if(!plan)return;
 if(op==='tab'){teamView={tab:id,q:'',team:''};if(id==='workload'&&(!state.loaded||Date.now()-state.refreshedAt>20000))refresh().then(R);R();return}
 const user=t.currentUserId(),person=plan.people.find(p=>p.id===id),creator=plan.creators.find(c=>c.id===id),ticket=state.tickets.find(x=>x.id===id);
 const modal=document.querySelector('#modal'),payload={op,version:plan.version};
 const option=(value,label,active=false)=>'<option value="'+esc(value)+'" '+(active?'selected':'')+'>'+esc(label)+'</option>';
 const pick=(field,label,options)=>'<label class="full">'+esc(label)+'<select name="'+field+'">'+options+'</select></label>';
 const input=label=>'<label class="full">Name<input name="label" required maxlength="80" value="'+esc(label)+'"></label>';
 const people=(team,selected)=>option('','Unassigned',!selected)+plan.people.filter(p=>p.team===team&&!p.archived).map(p=>option(p.id,p.label,p.id===selected)).join('');
 let title='',fields='',hint='';
 
 if(op==='suggest'){
  const s=plan.suggestions?.find(x=>x.creator===id),candidate=s&&plan.people.find(p=>p.id===s.person&&p.team==='ppv'&&!p.archived);
  if(!creator||creator.ppv||!candidate||key!=='ppv')return;
  Object.assign(payload,{creator:id,team:key,suggested:s.person,evidence:s});
  title='Review PPV tech · '+creator.name;
  fields=pick('person','Confirm or choose a different tech',people(key,s.person)).replace('<select ','<select required ');
  hint=(s.matched?'':'Check the model name. The calendar did not confirm this match. ')+'Calendar suggestion · '+candidate.label+' · '+s.days+' day'+(s.days===1?'':'s')+' · Latest '+s.last_day+'. Saving applies this choice to the Hub profile and future PPV requests.';
 }
else if(op==='add'){
  title='Add roster name';fields=pick('team','Team',Object.keys(teamTitles).map(k=>option(k,teamTitles[k])).join(''))+input('');hint='This saves a name only. No email, invite or account is created.';
 }else if(op==='assign'||op==='align'){
  if(!creator||!teamTitles[key])return;payload.creator=id;payload.team=key;payload.header=creator.header;
  title=creator.name+' · '+teamTitles[key];
  if(op==='align'){payload.person=creator.ccm;hint='Replace the header CCM '+(creator.header||'(blank)')+' with '+plan.people.find(p=>p.id===creator.ccm)?.label+'. The assigned CCM stays the same.'}
  else{fields=pick('person','Assigned person',people(key,creator[key]));hint=key==='ccm'?'Updates the named CCM and the Hub profile header. Current header is '+(creator.header||'blank')+'.':'Updates the Hub profile. No changes are sent to external systems.'}
 }else if(op==='plan'){
  if(!ticket||!key||planTeam(ticket)!==key||ticket.owner_id||ticket.status==='Completed')return;
  title='Plan work · #'+ticket.ticket_no;payload.ticket=id;fields=pick('person','Planned for',people(key,plan.plans[id]));hint='This records planned work only. The ticket remains unassigned until an eligible owner takes it.';
 }else{
  if(!person)return;payload.person=person.id;
  if(op==='rename'){title='Edit name · '+teamTitles[person.team];fields=input(person.label);hint='Active Hub profiles with this assignment will reflect the new name.'}
  else if(op==='link'&&person.team!=='ccm'){
   const eligible=deptStats({id:person.team}).active;title='Link account · '+person.label;
   fields=pick('staff','Enabled team member',option('','No linked account')+eligible.map(m=>option(m.user_id,staffName(m.user_id),person.staff===m.user_id)).join(''));
   hint=eligible.length?'Links an existing account to this name. Permissions and ticket ownership stay unchanged.':'Add an enabled member to this department before linking an account.';
  }else if(op==='archive'||op==='restore'){
   title=(op==='archive'?'Archive ':'Restore ')+person.label;hint=op==='archive'?'Reassign creators and planned tickets and unlink the account first. History will be kept.':'This name will be available for new allocations. No access is granted.';
  }else return;
 }
 modal.innerHTML='<div class="modalhead"><h2>'+esc(title)+'</h2><button data-act="close" aria-label="Close">×</button></div><div class="modalbody"><form class="fieldgrid" id="team-edit">'+fields+'<p class="note full">'+esc(hint)+'</p><label class="full">Reason for change<input name="reason" maxlength="350" required></label><div role="alert" class="danger full"></div><div class="actions full"><button type="button" data-act="close">Cancel</button><button type="submit" class="primary">'+(op==='suggest'?'Confirm assignment':'Save change')+'</button></div></form></div>';
 if(!modal.open)modal.showModal();const f=modal.querySelector('#team-edit');
 f.onsubmit=async e=>{
  e.preventDefault();if(f.dataset.saving)return;
  const submit=f.querySelector('button[type="submit"]'),fail=msg=>{f.querySelector('[role="alert"]').textContent=msg};
  if(user!==t.currentUserId()||currentRoster()!==plan)return fail('The roster changed. Close this form and refresh.');
  const data={...payload};for(const [k,v] of new FormData(f))if(['team','label','person','staff','reason'].includes(k))data[k]=v.trim()||null;
  if(op==='suggest'&&!data.person)return fail('Choose a PPV tech.');
  if(!data.reason||(['add','rename'].includes(op)&&!data.label))return fail('Complete the required fields.');
  submit.disabled=true;f.dataset.saving='1';let next;
  try{next=await t.rpc('ccm_team_roster',{p:data})}catch(error){
   const msg=String(error.message||'');
   fail(/STALE_PLAN|no rows/.test(msg)?'The record changed. Close and refresh before saving.':/REASSIGN_FIRST/.test(msg)?'Reassign active work and unlink the account before archiving.':/LINKED_CCM/.test(msg)?'Use the creator’s membership controls for a linked CCM.':/23505|duplicate/.test(msg)?'This name or account is already on the team.':/MISSING_HEADER/.test(msg)?'A profile header is required for this creator.':'Unable to save. Refresh and check the roster before retrying.');
   submit.disabled=false;delete f.dataset.saving;return;
  }
  if(user!==t.currentUserId()||!teamAdmin())return;
  teamCache={user,start:Date.now(),plan:next};if(modal.contains(f))modal.close();
  if(op==='add'||op==='restore')teamView={tab:'people',q:'',team:''};
  R();toastMsg('Roster change saved.');document.dispatchEvent(new CustomEvent('ccm-team-updated'));
 };
}
function deptPeople(){return state.staff.filter(s=>s.enabled&&s.role==='department')}
function deptLabel(role){return role==='hod'?'Head of department':'Member'}
function staffShortcut(){return btn('Open Staff','data-page="creators" data-cm-tab="Staff"','small')}
function deptStats(d){
 const people=deptPeople(),members=state.members.filter(m=>m.department_id===d.id);
 const active=members.filter(m=>m.enabled&&people.some(p=>p.user_id===m.user_id));
 const open=state.tickets.filter(x=>x.department_id===d.id&&x.status!=='Completed');
 const needsOwner=x=>!x.owner_id||(canManageDepartments()&&!state.membersError&&!active.some(m=>m.user_id===x.owner_id));
 const late=open.filter(isOverdue).length,waiting=open.filter(needsOwner).length;
 return {d,members,active,open,late,waiting,needsOwner,available:people.filter(p=>!members.some(m=>m.user_id===p.user_id))};
}
function deptMemberList(row){
 const {d,members,active,open,available}=row;
 if(state.membersError)return '';
 const entries=members.map(m=>{
  const person=deptPeople().find(p=>p.user_id===m.user_id),count=open.filter(x=>x.owner_id===m.user_id).length;
  const key=esc(d.id)+'|'+esc(m.user_id);
  const status=!m.enabled?badge('Inactive','gray'):!person?badge('Account unavailable','amber'):badge('Active','green');
  const edit=active.includes(m)?btn('Edit role','data-tk-dept-edit="'+key+'"','small'):'';
  const toggle=m.enabled||person?btn(m.enabled?'Deactivate':'Reinstate','data-tk-member-toggle="'+key+'|'+(m.enabled?'0':'1')+'"','small'):'';
  return '<div class="dept-line"><div><strong>'+esc(staffName(m.user_id))+'</strong> '+status+'<div class="muted">'+deptLabel(m.role)+' · '+count+' open</div></div><div class="actions">'+edit+toggle+'</div></div>';
 }).join('');
 const add=available.length?btn('Add member','data-tk-dept-add="'+esc(d.id)+'"','small'):!deptPeople().length?staffShortcut():'';
 const pending=plannedPeople(d.id);
 return '<div class="dept-line"><h3>Active team and history</h3>'+add+'</div>'+(entries||'<p class="muted">No members assigned.</p>')+(pending.length?'<h3>Roster · No login access</h3><div class="actions">'+pending.map(name=>badge(name,'gray')).join('')+'</div>':'');
}
function deptRow(row,admin){
 const {d,open,active,waiting,late,needsOwner}=row;
 const coverage=!admin||state.membersError?'':active.length?badge(active.length+(active.length===1?' member':' members'),'green')+(active.some(m=>m.role==='hod')?'':badge('No head','gray')):badge('Unstaffed','amber');
 const jobs=open.slice().sort((a,b)=>Number(needsOwner(b))-Number(needsOwner(a))||Number(isOverdue(b))-Number(isOverdue(a))||Date.parse(a.due_at)-Date.parse(b.due_at));
 const cards=jobs.map(x=>'<div class="dept-line"><div>'+btn('#'+esc(x.ticket_no)+' · '+esc(x.title),'data-tk="'+esc(x.id)+'"','ticket-title')+'<div class="muted">'+esc(x.creator_name)+' · '+esc(staffName(x.owner_id))+' · Due '+fmt(x.due_at)+'</div></div><div class="actions">'+statusBadge(x.status)+overdueBadge(x)+(needsOwner(x)?badge(x.owner_id?'Reassign':'Unassigned','amber'):'')+(admin?ticketPlan(x):'')+((admin||isHod(d.id))?btn(x.owner_id?'Reassign':'Assign','data-tk-owner="'+esc(x.id)+'"','small'):'')+'</div></div>').join('');
 return '<details class="dept-row" data-dept-row="'+esc(d.id)+'" data-dept-search="'+esc([d.name,...(admin?[...row.members.map(m=>staffName(m.user_id)),...plannedPeople(d.id)]:[]),...jobs.flatMap(x=>[x.title,x.creator_name,'#'+x.ticket_no])].join(' ').toLowerCase())+'" data-dept-flags="'+[open.length?'open':'',waiting?'owner':'',late?'late':'',!active.length?'empty':''].join(' ')+'" '+(state.expandedDepartments?.has(d.id)?'open':'')+'><summary><span class="dept-title">'+esc(d.name)+'</span><span class="actions">'+coverage+'</span><span class="dept-numbers"><span>'+open.length+' open</span>'+(waiting?badge(waiting+' need ownership','amber'):'')+(late?badge(late+' overdue','red'):'')+'</span></summary><div class="dept-body"><h3>Open tickets</h3>'+(cards||'<p class="muted">No open tickets visible here.</p>')+(admin?deptMemberList(row):'')+'</div></details>';
}
function departmentsView(){
 if(!state.loaded||state.error)return overview();
 const admin=canManageDepartments(),rows=state.departments.filter(d=>d.enabled).map(deptStats);
 const total=k=>rows.reduce((n,r)=>n+r[k],0),covered=rows.filter(r=>r.active.length).length;
 const actions=btn('Refresh','data-tk-retry','small')+(admin?(deptPeople().length?staffShortcut():'')+btn('SLA settings','data-page="sla-settings"','small')+(deptPeople().length&&!state.membersError&&rows.some(r=>r.available.length)?btn('Add member','data-tk-dept-add','primary'):''):'');
 let html=head('Departments',admin?'Manage teams and assign open tickets. Expand a department for details.':'Open tickets you can access, grouped by department.',actions);
 if(!rows.length)return html+'<section class="panel">No departments available.</section>';
 html+='<div class="kpis">'+(admin?kpi('Staffed departments',state.membersError?'—':covered+' / '+rows.length,'Enabled members'):kpi('Departments',rows.length,'Available queues'))+kpi('Open tickets',rows.reduce((n,r)=>n+r.open.length,0),'Excludes completed work')+kpi('Needs an owner',total('waiting'),'Check assignments')+kpi('Overdue',total('late'),'Past the deadline')+'</div>';
 const teamAlerts=attentionList(state.tickets).filter(a=>admin||isHod(a.x.department_id)).filter(a=>a.level>=2||a.critical||a.missing);
 if(teamAlerts.length)html+='<section class="panel hub-dept-alerts"><h2>Department follow-up · '+teamAlerts.length+'</h2>'+alertQueue(teamAlerts.map(a=>a.x),true)+'</section>';
 if(admin)html+=teamPanel();
 if(admin&&state.membersError)html+='<p class="note warning" role="alert">Unable to load membership. Refresh before changing teams.</p>';
 else if(admin&&!deptPeople().length)html+='<section class="panel dept-guide"><h2>Set up your first department</h2><p>Add a staff account with the Department role. After the person sets their password, refresh this page and add them as a member or head of department.</p>'+staffShortcut()+'</section>';
 else if(admin)html+='<p class="muted">Members can take unassigned tickets. Department heads can assign work within their team. A responsible CCM verifies completion.</p>';
 const filters=[['','All departments'],['open','With open tickets'],['owner','Needs an owner'],['late','Overdue']];
 if(admin&&!state.membersError)filters.push(['empty','Unstaffed']);
 return html+'<section class="panel dept-hub"><div class="actions"><input type="search" aria-label="Search departments" data-dept-search-input value="'+esc(state.deptQuery)+'" placeholder="Search departments, creators or tickets"><select data-dept-scope aria-label="Filter departments">'+filters.map(([v,label])=>'<option value="'+v+'" '+(state.deptScope===v?'selected':'')+'>'+label+'</option>').join('')+'</select></div>'+rows.map(r=>deptRow(r,admin)).join('')+'<p hidden data-dept-none role="status">No departments match these filters.</p></section>';
}

function addDepartmentMemberForm(dept='',user=''){
 if(!canManageDepartments()||!state.loaded||state.membersError)return;
 const uid=t.currentUserId(),modal=document.querySelector('#modal');
 const member=user&&state.members.find(m=>m.department_id===dept&&m.user_id===user&&m.enabled);
 const departments=state.departments.filter(d=>d.enabled&&(!dept||d.id===dept)&&(member||deptStats(d).available.length));
 if(!departments.length||user&&(!member||!deptPeople().some(p=>p.user_id===user))){toastMsg('No eligible members. Check Staff and refresh Departments.');return}
 const title=member?'Edit department role':'Add department member';
 const opt=(id,label,sel=false)=>'<option value="'+esc(id)+'" '+(sel?'selected':'')+'>'+esc(label)+'</option>';
 const peopleFor=id=>member?deptPeople().filter(p=>p.user_id===user):deptStats(departments.find(d=>d.id===id)).available;
 const options=id=>(member?'':opt('','Choose a member'))+peopleFor(id).map(p=>opt(p.user_id,p.display_name||p.user_id.slice(0,8))).join('');
 const fixed=member?' disabled':'';
 modal.innerHTML='<div class="modalhead"><h2>'+title+'</h2><button data-act="close" aria-label="Close">×</button></div><div class="modalbody"><form id="tk-dept-form" class="fieldgrid"><label class="full">Department<select name="department_id" required'+fixed+'>'+departments.map(d=>opt(d.id,d.name)).join('')+'</select></label><label>Staff member<select name="user_id" required'+fixed+'>'+options(departments[0].id)+'</select></label><label>Department role<select name="role" required>'+opt('agent','Member')+opt('hod','Head of department',member?.role==='hod')+'</select></label><div class="note full">Members can take unassigned work. Heads can also assign tickets and work on any ticket in this department.</div><p role="alert" class="full danger"></p><div class="actions full"><button type="button" data-act="close">Cancel</button><button type="submit" class="primary">'+(member?'Save role':'Add member')+'</button></div></form></div>';
 if(!modal.open)modal.showModal();const f=modal.querySelector('#tk-dept-form');
 f.elements.department_id.onchange=()=>{f.elements.user_id.innerHTML=options(f.elements.department_id.value)};
 f.onsubmit=async event=>{
  event.preventDefault();if(f.dataset.busy)return;
  const id=f.elements.department_id.value,person=f.elements.user_id.value,role=f.elements.role.value;
  const fail=msg=>{f.querySelector('[role="alert"]').textContent=msg};
  if(!canManageDepartments()||uid!==t.currentUserId()||!state.loaded||state.membersError||!departments.some(d=>d.id===id)||!peopleFor(id).some(p=>p.user_id===person)||!['agent','hod'].includes(role)||member&&(member.department_id!==id||member.user_id!==person||!state.members.includes(member)))return fail('Check the selected team and staff member. Refresh if membership changed.');
  if(member&&member.role===role){modal.close();return}
  const submit=f.querySelector('button[type="submit"]');submit.disabled=true;f.dataset.busy='1';
  try{
   if(member)await t.departmentMemberUpdate(id,person,{role});
   else await t.departmentMemberInsert({department_id:id,user_id:person,role,enabled:true});
  }catch(err){fail(/23505|duplicate/i.test(err.message)?'Already on this team. Refresh to edit or reinstate the member.':genericError(err));delete f.dataset.busy;submit.disabled=false;return}
  if(uid!==t.currentUserId())return;
  if(modal.contains(f))modal.close();state.expandedDepartments.add(id);await refresh();if(uid===t.currentUserId()){R();toastMsg(member?'Department role updated.':'Member added.')}
 };
}
async function toggleMember(departmentId,userId,enable){
 if(!canManageDepartments()||!state.loaded||state.membersError||state.memberBusy||!['0','1'].includes(enable))return;
 const d=state.departments.find(x=>x.enabled&&x.id===departmentId),uid=t.currentUserId();if(!d)return;
 const row=deptStats(d),member=row.members.find(m=>m.user_id===userId),on=enable==='1';
 if(!member||member.enabled===on)return;
 if(on&&!deptPeople().some(s=>s.user_id===userId)){toastMsg('This staff account needs an active Department role.');return}
 const prompt=(on?'Reinstate ':'Deactivate ')+staffName(userId)+' as '+deptLabel(member.role)+' in '+d.name+'?';
 if(!confirm(prompt+(on?'':' Ticket history will be kept.')))return;
 state.memberBusy=true;
 try{
  if(!on){
   const tickets=await t.loadTicketMetrics();
   if(tickets.some(x=>x.department_id===departmentId&&x.owner_id===userId&&x.status!=='Completed')){toastMsg('Reassign open tickets before deactivating this member.');return}
  }
  if(uid!==t.currentUserId()||!canManageDepartments())return;
  await t.departmentMemberUpdate(departmentId,userId,{enabled:on});
  if(uid!==t.currentUserId())return;state.expandedDepartments.add(departmentId);await refresh();R();toastMsg(on?'Member reinstated.':'Member deactivated. History is preserved.');
 }catch(err){toastMsg(genericError(err))}finally{state.memberBusy=false}
}
function notificationKind(n){
 // Classified from the ticket event this notification points at.
 const ev=(n.events&&(n.events[0]||n.events))||null;
 const type=ev&&ev.event_type;
 if(!type)return "Other";
 if(type==="assign"||type==="handover")return "Assignments";
 if(type==='hub_reminder')return ev.detail?.level>0?'Overdue tickets':'Reminders';
 if(type==="sla_overdue"||type==="sla")return "Overdue tickets";
 if(type==="transition"){const after=ev.detail&&ev.detail.after&&ev.detail.after.status;
  if(after==="Blocked")return "Blocked tickets";
  if(after==="Ready for Review")return "Approvals";
  if(after==="Completed")return "Completed tickets";}
 if(type==="attachment_uploaded")return "Attachments";
 if(type==="verify")return "Completed tickets";
 return "Other";
}
function loadEventFor(n){return (n.events&&(Array.isArray(n.events)?n.events[0]:n.events))||null}
function notificationItem(n){
 const kind=notificationKind(n),ev=loadEventFor(n);
 const label=ev&&ev.detail&&ev.detail.after&&ev.detail.after.status?ev.detail.after.status:kind;
 let tk=state.tickets.find(x=>x.id===n.ticket_id);
 return '<div class="listitem"><div>'+(!n.read_at?'<span class="dot"></span> ':"")+'<strong>'+esc(tk?("#"+tk.ticket_no+" · "+tk.title):"Ticket update")+'</strong> <span class="badge '+(label==="Overdue tickets"||label==="Blocked"?"red":label==="Assignments"||label==="Approvals"?"amber":"")+'">'+esc(label)+'</span><br><small>'+fmt(n.created_at)+' · '+esc(ev?.event_type==='hub_reminder'?reminderSummary(ev):kind)+'</small></div><div class="inline">'+(tk?btn("Open",'data-tk="'+esc(n.ticket_id)+'"',"small"):"")+(!n.read_at?btn("Mark read",'data-tk-notify-read="'+esc(n.id)+'"',"small"):"")+'</div></div>';
}
function notificationsView(){
 const uid=t.currentUserId();
 if(!state.notifFilter)state.notifFilter="";
 let mine=state.notifications.filter(n=>n.recipient_id===uid&&!n.read_at);
 let mineFiltered=mine.filter(n=>!state.notifFilter||notificationKind(n)===state.notifFilter);
 let read=state.notifications.filter(n=>n.recipient_id===uid&&n.read_at).slice(0,30);
 const kinds=["Assignments","Reminders","Overdue tickets","Blocked tickets","Approvals","Completed tickets","Attachments"];
 return head("Notifications","Your ticket updates and reminders. Email delivery is off.",btn("Mark all read",'data-tk-notify-all',"")+(canManageDepartments()?btn("Scan SLA escalations now",'data-tk-scan',"primary"):''))+
  (state.loaded&&!state.error&&state.tickets.some(x=>x.status!=='Completed')?'<section class="panel hub-dept-alerts"><h2>Current priorities</h2>'+alertQueue(state.tickets,true)+'</section>':'')+
  '<div class="kan-filters" style="margin-bottom:12px"><select data-tk-notif-filter aria-label="Filter notifications by type"><option value="">All types</option>'+kinds.map(k=>'<option value="'+esc(k)+'" '+(state.notifFilter===k?"selected":"")+'>'+esc(k)+'</option>').join("")+'</select></div>'+
  '<section class="panel"><h2>Unread ('+(state.notifFilter?mineFiltered.length+" of "+mine.length:mine.length)+')</h2>'+(mineFiltered.length?mineFiltered.map(notificationItem).join(""):'<p class="muted">Nothing unread'+(state.notifFilter?" in this category":"")+'.</p>')+'</section>'+
  '<section class="panel" style="margin-top:16px"><h2>Recently read</h2>'+(read.length?read.map(notificationItem).join(""):'<p class="muted">No recently read notifications.</p>')+'</section>';
}
function profileTickets(cid){
 if(state.error)return '<div class="note warning">Unable to load ticket history.</div>';
 if(!state.loaded)return '<div role="status">Loading ticket activity…</div>';
 const ts=state.tickets.filter(x=>x.creator_id===cid);
 return '<div class="kpis">'+kpi("Open requests",ts.filter(x=>x.status!=="Completed").length,"Portfolio")+kpi("Overdue",ts.filter(isOverdue).length,"Needs attention")+kpi("Completed",ts.filter(x=>x.status==="Completed").length,"Verified")+kpi("Recurring patterns",state.recurring.filter(r=>r.creator_id===cid).length,"Detected")+'</div>'+ticketTable(ts,"Creator ticket history");
}
function creatorProfile(cid){
 const c=state.creators.find(x=>x.id===cid),back=btn("Back to tickets",'data-tk-back',""),ppv=hooks.profilePpv;
 if(!c||!ppv)return back+profileTickets(cid);
 const iws=(state.iwAccounts||[]).filter(a=>a.creator_id===cid&&!a.archived_at&&a.external_account_id)
  .map(a=>({external_account_id:a.external_account_id,account_type:a.account_type,source_name:a.source_name}));
 return ppv.dashboard(cid,iws,{header:mainProfileHeader(c,back),calendar:profileCalendar(c),revenue:revenuePanel(cid),tickets:profileTickets(cid)});
}
function ticketActions(tk){
 const uid=t.currentUserId(),role=t.currentRole(),admin=role==='admin',member=isOwnerDepartment(tk.department_id),hod=isHod(tk.department_id),own=tk.owner_id===uid,reviewer=role==='ccm'&&(tk.requester_id===uid||covering(tk)),work=member&&(own||hod||!tk.owner_id),out=[];
 const add=(key,label,primary=false)=>out.push(btn(label,'data-tk-cmd="'+key+'"',primary?'primary':''));
 if(tk.status==='Completed')return '';
 if(work){
  if(tk.status==='New')add('ack','Acknowledge',true);
  if(['Acknowledged','Waiting on Creator','Waiting on Department','Blocked'].includes(tk.status))add('start',tk.actioned_at?'Resume work':'Start work',true);
  if(['Acknowledged','In Progress','Waiting on Creator','Waiting on Department','Blocked'].includes(tk.status)){
   add('waitflag','Waiting or blocked');if(tk.actioned_at)add('review','Submit for review',true);
  }
 }
 if(admin||hod)add('assign',tk.owner_id?'Reassign owner':'Assign owner');
 else if(member&&!tk.owner_id)add('claim','Assign to me');
 if(work||reviewer||admin)add('follow_up','Set follow-up');
 if(member||reviewer||admin){add('comment','Add comment');add('evidence','Add evidence link')}
 if(tk.status==='Ready for Review'&&reviewer&&!own){
  if(tk.approval_required&&!tk.creator_approved_at)add('creator_approval','Record creator approval',true);
  else add('verify','Verify and close',true);
  add('return','Return for changes');
 }
 if((admin||reviewer&&tk.requester_id===uid)&&state.staff.some(s=>s.enabled&&s.role==='ccm'&&s.user_id!==tk.requester_id))add('handover','Hand over to CCM');
 return '<div class="actions" style="margin:16px 0;flex-wrap:wrap">'+out.join(' ')+'</div>';
}
function ticketHistory(){
 const list=(state.history||[]).map(e=>{
 const who=e.event_type==='hub_reminder'?'Hub reminders':staffName(e.author_id||e.actor_id),msg=e.event_type==='hub_reminder'?esc(reminderSummary(e)):e.body?'<p style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(e.body)+'</p>':e.url?'<a target="_blank" rel="noopener noreferrer" href="'+safeURL(e.url)+'">'+esc(e.label||e.url)+'</a>':esc(String(e.event_type||'Update').replaceAll('_',' '));
 return '<div class="listitem"><div><small>'+esc(who)+(e.visibility?' · '+esc(e.visibility.replaceAll('_',' ')):'')+'</small><div>'+msg+'</div></div><small>'+fmt(e.created_at)+'</small></div>'});
 return '<h3>Activity and evidence</h3>'+(state.historyError?'<p role="alert">Some activity could not be loaded. Refresh to retry.</p>':'')+(list.join('')||'<p class="muted">No activity available.</p>');
}
function detail(){
 const tk=detailTicket();
 if(!tk)return head("Ticket","This ticket is no longer visible in your view.")+'<div class="empty">Ticket not found or not permitted for your role.</div>';
 const uid=t.currentUserId(),role=t.currentRole();
 const isRequester=tk.requester_id===uid,isOwner=tk.owner_id===uid,hod=isHod(tk.department_id),isAdmin=role==="admin";
 if(state.error||!state.loaded)return overview();
 const evidence=(tk.resource_links||[]).map(l=>typeof l==="string"?l:(l&&l.url)||"").filter(Boolean);
 let body='<div class="detailtop"><div><div class="inline">'+statusBadge(tk.status)+priorityBadge(tk.priority)+overdueBadge(tk)+(tk.ack_overdue?badge("Ack overdue","red"):"")+(tk.action_overdue?badge("Action overdue","red"):"")+(tk.resolution_overdue?badge("Resolution overdue","red"):"")+(tk.follow_up_due?badge("Follow-up due","amber"):"")+'</div><h2>'+esc(tk.title)+'</h2><small>#'+esc(tk.ticket_no)+' · '+esc(tk.creator_name||creatorName(tk.creator_id))+' · '+esc(tk.request_type)+'</small></div>'+
  btn("Open creator profile",'data-tk-creator="'+esc(tk.creator_id)+'"',"small")+'</div>';
 body+='<div class="grid" style="margin-top:16px">'+
  '<div class="note"><small>Requested by</small><br><strong>'+esc(staffName(tk.requester_id))+'</strong></div>'+
  '<div class="note"><small>Action owner · '+esc(departmentName(tk.department_id))+'</small><br><strong>'+esc(staffName(tk.owner_id))+'</strong></div>'+
  '<div class="note"><small>Submitted · Deadline</small><br>'+fmt(tk.submitted_at)+' · <strong>'+fmt(tk.due_at)+'</strong></div>'+
  '<div class="note"><small>Next follow-up</small><br><strong>'+fmt(tk.follow_up_at)+'</strong></div></div>';
 const attention=ticketAttention(tk);
 if(attention)body+='<div class="hub-brief">'+badge(attention.group,attention.level||attention.critical?'red':'amber')+'<span>'+esc(attention.reasons.join(' · '))+'</span></div>';
 body+='<h3>Request context</h3><p><strong>Impact</strong> · '+esc(tk.impact||"—")+'</p><p style="white-space:pre-wrap">'+esc(tk.description||"")+'</p>';
 if(tk.template_data&&Object.keys(tk.template_data).length)body+='<h3>Template values</h3>'+Object.entries(tk.template_data).map(([k,v])=>'<div class="listitem"><small>'+esc(k)+'</small><span>'+esc(typeof v==="object"?JSON.stringify(v):String(v))+'</span></div>').join("");
 if(evidence.length)body+='<h3>Evidence / resource links</h3><div class="taglinks">'+evidence.map(s=>/^https?:\/\//i.test(s)?'<a target="_blank" rel="noreferrer" href="'+safeURL(s)+'">'+esc(s)+'</a>':'<span>'+esc(s)+'</span>').join(" · ")+'</div>';
 if(tk.waiting_reason)body+='<div class="note warning">Waiting / blocked reason: '+esc(tk.waiting_reason)+'</div>';
 const canUpload=isRequester||isOwner||hod||isAdmin||isOwnerDepartment(tk.department_id);
 if(canUpload)body+=att().panel();
 body+='<h3>SLA tracking</h3><div class="grid3">'+
  '<div class="note"><small>Acknowledge</small><br><strong class="'+(tk.ack_overdue?"danger":"good")+'">'+(tk.acknowledged_at?fmt(tk.acknowledged_at):"pending")+'</strong><br><small>Due '+fmt(tk.ack_due_at)+'</small></div>'+
  '<div class="note"><small>Action</small><br><strong class="'+(tk.action_overdue?"danger":"good")+'">'+(tk.actioned_at?fmt(tk.actioned_at):"pending")+'</strong><br><small>Due '+fmt(tk.action_due_at)+'</small></div>'+
  '<div class="note"><small>Resolve</small><br><strong class="'+(tk.resolution_overdue?"danger":"good")+'">'+(tk.resolved_at?fmt(tk.resolved_at):"pending")+'</strong><br><small>Due '+fmt(tk.resolution_due_at)+'</small></div></div>';
 body+='<h3>Resolution & verification</h3><p>'+esc(tk.resolution||"No resolution submitted.")+'</p><p class="muted">Measured result: '+esc(tk.result_impact||"Not recorded")+'</p>';
 body+='<div class="inline">'+(tk.status==="Completed"?badge("Completed","green"):"")+(tk.approval_required?badge(tk.creator_approved_at?"Creator approval recorded":"Creator approval required",tk.creator_approved_at?"green":"amber"):"")+(tk.verified_at?badge("Verified "+fmt(tk.verified_at),"green"):"")+'</div>';
 if(isAdmin&&tk.status!=='Completed'&&!tk.owner_id&&!state.membersError&&!isStaffed(tk.department_id))body+='<div class="note warning">No active department member can take this ticket yet. '+btn('Manage departments','data-page="departments"','small')+'</div>';
 if(isAdmin&&isRequester&&tk.status!=='Completed')body+='<p class="muted">Hand this ticket over to a CCM for independent verification before closure.</p>';
 body+=ticketActions(tk)+(isAdmin?ticketPlan(tk):'')+ticketHistory();
 if(state.detailError)body+='<div class="note warning">'+esc(state.detailError)+'</div>';
 body+='<h3>People on this ticket</h3>'+(state.people.length?'<div class="taglinks">'+state.people.map(p=>'<span>'+esc(p.display_name||p.user_id)+' · '+esc(p.staff_role)+'</span>').join(" · ")+'</div>':'<p class="muted">No participant records returned.</p>');
 return head("Ticket #"+tk.ticket_no,"Live record · version "+tk.version+" · every action is validated by the database.",btn("All tickets",'data-tk-back',"")+btn("Refresh",'data-tk-retry',"small"))+'<section class="panel">'+body+'</section>';
}
function templateFieldInputs(template,values={}){
 const defs=(template&&template.field_definitions)||[];
 return defs.map(d=>'<label class="full">'+esc(d.label||d.key)+(d.required?" *":"")+'<input name="field_'+esc(d.key)+'" type="text" value="'+esc(values[d.key]||"")+'" '+(d.required?"required":"")+'></label>').join("");
}
function newTicketForm(prefill={}){
 const modal=document.querySelector("#modal");
 const isAdmin=t.currentRole()==="admin";
 const canContent=(isAdmin||t.currentRole()==='ccm') && (hooks.canContent?.()??isAdmin);
 const content=state.templates.find(x=>x.code==='content_request'&&x.enabled);
 const dedicated=!!content && prefill?.template_id===content.id;
 if(dedicated&&!canContent){toastMsg('Your role can only view content requests.');return}
 const creators=state.creators.filter(c=>!c.archived_at&&c.status==='active');
 if(!creators.length){toastMsg('No active creators are available. Refresh the workspace and try again.');return}
 const departments=state.departments.filter(d=>d.enabled);
 if(!canCreate())return;
 const deptOptions=departments.filter(d=>dedicated?d.id===content.department_id:state.templates.some(x=>x.department_id===d.id&&(x.code!=='content_request'||canContent)));
 if(!deptOptions.length){toastMsg('No request departments available. Ask a Super User to check your access.');return}
 modal.innerHTML='<div class="modalhead"><h2>'+(dedicated?'New content request':'New ticket')+'</h2><button data-act="close" aria-label="Close">×</button></div><div class="modalbody"><form id="tk-new-form" class="fieldgrid">'+
  '<label>Creator / model *<select name="creator_id" required><option value="">Choose an active creator</option>'+creators.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.display_name)+'</option>').join("")+'</select></label>'+
  (isAdmin&&!dedicated&&state.delegates?.length?'<label>On behalf of an assigned CCM (optional)<select name="requester_id"><option value="">Myself</option>'+state.staff.filter(s=>s.enabled&&s.role==="ccm").map(s=>'<option value="'+esc(s.user_id)+'">'+esc(s.display_name||s.user_id)+'</option>').join("")+'</select></label>':"")+
  '<label>Department *<select name="department_id" id="tk-new-dept" required>'+deptOptions.map(d=>'<option value="'+esc(d.id)+'">'+esc(d.name)+'</option>').join("")+'</select></label>'+
  (isAdmin?'<div class="note warning full" id="tk-team-hint" role="status" hidden></div>':'')+
  '<label>Request type *<select name="template_id" id="tk-new-template" required></select></label>'+
  '<label>Priority *<select name="priority" id="tk-new-priority" required></select><small id="tk-priority-help">'+esc(PRIORITY_INFO.Normal)+'</small></label>'+
  '<label class="full">Title *<input name="title" type="text" maxlength="150" required></label>'+
  '<label class="full">Request description *<textarea name="description" required placeholder="Context, expected outcome and evidence"></textarea></label>'+
  '<label class="full">Impact *<input required maxlength="500" name="impact" placeholder="What depends on this request or its deadline?"></label>'+
  '<div id="tk-template-fields" class="full fieldgrid"></div>'+
  '<label class="full">Evidence / resource links (one per line, http/https only)<textarea name="resource_links" placeholder="https://…"></textarea></label>'+
  '<label class="full">Files to attach after creation<input type="file" name="attachments" multiple accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,.txt,.csv,.xlsx,.docx,.mp4,.mov" ></label>'+
  '<label>Required deadline *<input name="due_at" type="datetime-local" required></label>'+
  '<label>Next follow-up *<input name="follow_up_at" type="datetime-local" required></label>'+
  '<label class="check full"><input type="checkbox" name="approval_required">Creator approval required before CCM verification</label>'+
  '<div class="note full">The Hub saves your request before it uploads any attachments. If an upload fails the ticket is preserved and only the file retries — no duplicate tickets. Attachments cannot be deleted or overwritten once finalized. All fields are re-validated by the database.</div>'+
  '</form></div><div class="modalfoot"><button data-act="close">Cancel</button><button class="primary" type="submit" form="tk-new-form">Submit live request</button></div>';
 if(!modal.open)modal.showModal();
 const f=document.querySelector("#tk-new-form");
 const syncPriority=()=>{
  document.querySelector("#tk-new-priority").innerHTML=PRIORITIES.map(p=>'<option value="'+p+'">'+p+'</option>').join("");
 };
 const syncFields=(preserve=false)=>{
  const tpl=state.templates.find(x=>x.id===f.elements.template_id.value);
  if(preserve!==true)document.querySelector("#tk-template-fields").innerHTML=templateFieldInputs(tpl);
  f.elements.approval_required.checked=!!tpl?.approval_required;
  f.elements.approval_required.disabled=!!tpl?.approval_required;
  if(f.elements.requester_id){
   const select=f.elements.requester_id,now=Date.now();
   const eligible=new Set(state.delegates.filter(m=>m.creator_id===f.elements.creator_id.value&&(m.role==='ccm'||m.role==='covering'&&Date.parse(m.coverage_start)<=now&&Date.parse(m.coverage_until)>now)).map(m=>m.user_id));
   for(const opt of select.options)if(opt.value)opt.disabled=opt.hidden=!eligible.has(opt.value);
   select.disabled=tpl?.code==='content_request'||!eligible.size;select.closest('label').hidden=select.disabled;
   if(select.disabled||!eligible.has(select.value))select.value='';
  }
 };
 const syncTemplates=()=>{
  const dept=f.elements.department_id.value;
  const hint=isAdmin&&document.querySelector('#tk-team-hint');
  if(hint){hint.hidden=!state.membersError&&isStaffed(dept);hint.textContent=state.membersError?'Staffing could not be checked.':'This department has no active member. You can save the ticket and assign it after staffing the team.'}
  const list=state.templates.filter(x=>x.department_id===dept && (x.code==='content_request'?canContent:!dedicated));
  f.elements.template_id.innerHTML=list.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name)+'</option>').join("");
  syncFields();
 };
 f.elements.creator_id.onchange=()=>syncFields(true);
 f.elements.department_id.onchange=syncTemplates;
 f.elements.template_id.onchange=syncFields;
 f.elements.priority.onchange=()=>{document.querySelector("#tk-priority-help").textContent=PRIORITY_INFO[f.elements.priority.value]||""};
 syncPriority();f.elements.priority.value='Normal';syncTemplates();
 if(prefill){
  if(prefill.creator_id){f.elements.creator_id.value=prefill.creator_id;syncFields(true)}
  if(prefill.template_id){
   const tpl=state.templates.find(x=>x.id===prefill.template_id);
   if(tpl){f.elements.department_id.value=tpl.department_id;syncTemplates();f.elements.template_id.value=tpl.id;syncFields()}
  }
  if(prefill.title)f.elements.title.value=prefill.title;
  if(prefill.description)f.elements.description.value=prefill.description;
  if(prefill.priority){f.elements.priority.value=prefill.priority;document.querySelector("#tk-priority-help").textContent=PRIORITY_INFO[prefill.priority]||""}
  if(prefill.resource_links)f.elements.resource_links.value=prefill.resource_links.join("\n");
 }
 f.onsubmit=async e=>{
  e.preventDefault();
  const d=Object.fromEntries(new FormData(e.target));
  const links=String(d.resource_links||"").split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const bad=links.find(s=>!/^https?:\/\//i.test(s));
  if(bad){toastMsg("Evidence links must start with http:// or https:// — rejected: "+bad);return}
  const tpl=state.templates.find(x=>x.id===d.template_id);
  if(!tpl||tpl.department_id!==d.department_id){toastMsg('Select an available request type.');return}
  if(!d.title.trim()||!d.description.trim()||!d.impact.trim()){toastMsg('Enter a title, description and impact.');return}
  if([d.due_at,d.follow_up_at].some(value=>!(new Date(value).getTime()>Date.now()))){toastMsg('Choose a future deadline and follow-up.');return}
  const template_data={};
  for(const def of (tpl&&tpl.field_definitions)||[]){
   const v=String(d["field_"+def.key]??"").trim();
   if(def.required&&!v){toastMsg("Complete template field: "+(def.label||def.key));return}
   template_data[def.key]=v;
  }
  const payload={
   creator_id:d.creator_id,department_id:d.department_id,template_id:d.template_id,
   impact:d.impact.trim(),priority:d.priority,title:d.title.trim(),description:d.description.trim(),
   template_data,resource_links:links,
   due_at:d.due_at?new Date(d.due_at).toISOString():null,
   follow_up_at:d.follow_up_at?new Date(d.follow_up_at).toISOString():null,
   approval_required:!!tpl.approval_required||!!d.approval_required
  };
  if(isAdmin&&d.requester_id&&tpl.code!=='content_request')payload.requester_id=d.requester_id;
  const files=[...((f.elements.attachments&&f.elements.attachments.files)||[])];
  for(const file of files){const invalid=att().validate(file);if(invalid){toastMsg(invalid+" ("+file.name+")");return}}
  if(f.dataset.saving)return;
  f.dataset.saving='true';
  const submit=modal.querySelector('[form="tk-new-form"]');if(submit)submit.disabled=true;
  let saved=false;
  try{
   const id=await t.ticketCreate(payload);saved=true;
   teamCache=null;
   modal.close();await refresh();await loadDetail(id);
   if(hooks.navigate)hooks.navigate("Ticket detail");else R();
   toastMsg("Live request submitted.");
   if(files.length){
    const created=state.tickets.find(x=>x.id===id);
    const version=created?created.version:null;
    if(version!=null)await att().uploadFiles(id,version,files,"internal");
   }
  }catch(err){toastMsg(saved?'Request saved. Refresh the list to check details and attachments.':genericError(err))}
  finally{if(!saved){delete f.dataset.saving;if(submit)submit.disabled=false}}
 };
}
function whatsappForm(){
 const modal=document.querySelector("#modal");
 modal.innerHTML='<div class="modalhead"><h2>Paste WhatsApp message</h2><button data-act="close" aria-label="Close">×</button></div><div class="modalbody"><p class="muted">Paste the message; a draft is extracted for your review. Nothing is submitted until you check and confirm every field.</p><form id="tk-wa-form"><label class="full">Message<textarea name="message" required rows="6" placeholder="Paste the WhatsApp text here"></textarea></label></form></div><div class="modalfoot"><button data-act="close">Cancel</button><button class="primary" type="submit" form="tk-wa-form">Extract draft</button></div>';
 if(!modal.open)modal.showModal();
 document.querySelector("#tk-wa-form").onsubmit=e=>{
  e.preventDefault();
  const s=e.target.elements.message.value,l=s.toLowerCase();
  const creator=state.creators.find(c=>(c.display_name||"").toLowerCase().split(" ")[0]&&l.includes((c.display_name||"").toLowerCase()));
  const tpl=state.templates.find(x=>l.includes((x.name||"").toLowerCase()))||null;
  const urgent=/urgent|asap|immediately|emergency/.test(l);
  const url=(s.match(/https?:\/\/[^\s]+/)||[])[0];
  const prefill={title:s.slice(0,80),description:s,priority:urgent?"High":"Normal",resource_links:url?[url]:[]};
  if(creator)prefill.creator_id=creator.id;
  if(tpl)prefill.template_id=tpl.id;
  newTicketForm(prefill);
  toastMsg("Draft extracted — review every field before submitting.");
 };
}
async function handleCommand(action,queueId=''){
 const current=()=>queueId?state.tickets.find(x=>x.id===queueId):detailTicket();
 const tk=current(),uid=t.currentUserId();if(!tk||!state.loaded||state.error||!ticketActions(tk).includes('data-tk-cmd="'+action+'"'))return;
 const modal=document.querySelector('#modal'),field=(key,label,kind='text',required=true)=>'<label class="full">'+label+(required?' *':'')+(kind==='area'?'<textarea rows="3" name="'+key+'"':'<input type="'+kind+'" name="'+key+'"')+(required?' required':'')+(kind==='area'?'></textarea>':'>')+'</label>',options=(key,label,values)=>'<label class="full">'+label+' *<select name="'+key+'" required><option value="">Choose…</option>'+values.map(([v,l])=>'<option value="'+esc(v)+'">'+esc(l)+'</option>').join('')+'</select></label>';
 const follow=field('follow_up_at','Next follow-up','datetime-local'),reason=field('reason','Reason','area');
 let roster=[];
 if(action==='assign'){
  try{roster=await t.ticketDepartmentRoster(tk.department_id)||[]}catch{toastMsg('Department members could not be loaded.');return}
  if(uid!==t.currentUserId()||tk!==current())return;
  roster=roster.filter(person=>person.user_id!==tk.owner_id);
  if(!roster.length){toastMsg(tk.owner_id?'No other eligible owner is available in this department.':'Add an enabled department member in Departments first.');return}
 }
 if(t.currentUserId()!==uid||tk!==current())return;
 const choices=state.staff.filter(s=>s.enabled&&s.role==='ccm'&&s.user_id!==tk.requester_id).map(s=>[s.user_id,s.display_name||'CCM']);
 const forms={
  ack:['Acknowledge ticket','Confirm receipt of this request.'],start:[tk.actioned_at?'Resume work':'Start work','Move this request into progress.'],
  review:['Submit for review',field('resolution','Delivered outcome','area')+field('result_impact','Measured result','area',false)],
  comment:['Add internal comment',field('body','Comment','area')],evidence:['Add internal evidence',field('label','Evidence label')+field('url','Link','url')],follow_up:['Set follow-up',follow],
  waitflag:['Waiting or blocked',options('status','Status',['Waiting on Creator','Waiting on Department','Blocked'].map(x=>[x,x]))+reason+follow],
  claim:['Assign to me','<p class="full">You will own this ticket in '+esc(departmentName(tk.department_id))+'.</p>'],
  assign:[tk.owner_id?'Reassign owner':'Assign owner','<p class="full">'+esc(departmentName(tk.department_id))+' · Current owner '+esc(staffName(tk.owner_id))+'</p>'+options('owner_id','Department member',roster.map(s=>[s.user_id,(s.display_name||'Staff member')+' · '+deptLabel(s.department_role)]))],
  creator_approval:['Record creator approval',field('evidence','Approval evidence or link','area')],
  verify:['Verify and close','<label class="full check"><input type="checkbox" name="confirmed" required>I have checked the delivered work and confirm this ticket is complete.</label>'],
  return:['Return for changes',reason],handover:['Hand over to CCM',options('to_user_id','Covering CCM',choices)+field('starts_at','Coverage begins','datetime-local')+field('ends_at','Coverage ends','datetime-local')+field('note','Handover note','area')]
 };
 const [title,content]=forms[action];modal.innerHTML='<div class="modalhead"><h2>'+title+'</h2><button data-act="close" aria-label="Close">×</button></div><div class="modalbody"><form id="live-ticket-action" class="fieldgrid"><p class="full">#'+esc(tk.ticket_no)+' · '+esc(tk.creator_name)+' · '+esc(tk.title)+'</p>'+content+'<div role="alert" style="color:var(--danger)" class="full"></div><div class="actions full"><button type="button" data-act="close">Cancel</button><button type="submit" class="primary">'+title+'</button></div></form></div>';
 if(!modal.open)modal.showModal();const f=modal.querySelector('#live-ticket-action');
 f.onsubmit=async e=>{
  e.preventDefault();if(f.dataset.busy)return;const problem=f.querySelector('[role="alert"]'),fail=msg=>{problem.textContent=msg};
  if(uid!==t.currentUserId()||tk!==current()||!ticketActions(tk).includes('data-tk-cmd="'+action+'"'))return fail('The ticket or your access changed. Close and refresh.');
  const p=Object.fromEntries(new FormData(f));for(const k of Object.keys(p)){p[k]=p[k].trim();if(!p[k]&&k!=='result_impact')return fail('Complete all required fields.')}
  for(const k of ['starts_at','ends_at','follow_up_at'])if(k in p){const d=new Date(p[k]);if(!Number.isFinite(d.getTime()))return fail('Enter a valid date and time.');p[k]=d.toISOString()}
  if(p.follow_up_at&&Date.parse(p.follow_up_at)<=Date.now())return fail('Choose a future follow-up.');
  if(action==='handover'&&!(Date.parse(p.ends_at)>Math.max(Date.now(),Date.parse(p.starts_at))))return fail('Coverage must end after it starts and in the future.');
  if(action==='evidence'&&!/^https?:\/\//i.test(p.url))return fail('Use an HTTP or HTTPS link.');
  if(['evidence','comment'].includes(action))p.visibility='internal';
  if(action==='assign'&&!roster.some(s=>s.user_id===p.owner_id))return fail('Select an eligible member of this department.');
  if(action==='claim')p.owner_id=uid;
  if(action==='verify'){if(!f.elements.confirmed.checked)return fail('Confirm the work has been checked.');p.confirmed=true}
  const status={ack:'Acknowledged',start:'In Progress',review:'Ready for Review'}[action];if(status)p.status=status;
  f.dataset.busy='1';const submit=f.querySelector('button[type="submit"]');submit.disabled=true;
  try{await t.ticketCommand(tk.id,tk.version,status||action==='waitflag'?'transition':action==='claim'?'assign':action,p)}catch(err){fail(genericError(err));delete f.dataset.busy;submit.disabled=false;return}
  if(uid!==t.currentUserId())return;if(modal.contains(f))modal.close();await refresh();
  if(uid!==t.currentUserId())return;if(!queueId&&!state.error&&state.detailId===tk.id)await loadDetail(tk.id);R();toastMsg(state.error?'Update saved. Refresh the ticket list.':'Ticket updated.');
 };
}
export function createLiveTicketing(ctx){
 hooks.canReadHistory=ctx.canReadHistory;hooks.canContent=ctx.canContent;hooks.render=ctx.render||null;hooks.toast=ctx.toast||null;hooks.navigate=ctx.navigate||null;
 async function boot(){
  if(state.loaded||state.loading)return;
  loadSavedFilters();
  await refresh();
  R();
 }
 return {
  boot,ensure:boot,overview,ticketsPage,myTicketsPage,approvalsPage,myDay,dashboards,globalSearch,runGlobalSearch,slaRulesView,editSla,approveSla,
  setProfilePpv:p=>{hooks.profilePpv=p},
  refreshResults,
  setFilterQuiet:(k,v)=>{setQueueFilter(k,v);refreshResults()},
  teamPanel,teamAction,filterRoster,rosterActive:id=>!currentRoster()?.people.some(p=>p.id===id&&p.archived),clearTeamPanel:()=>{teamCache=null},departmentsView,addDepartmentMemberForm,toggleMember,notificationsView,profileTickets,creatorProfile,detail,newTicketForm,whatsappForm,
  openTicket:loadDetail,clearDetail:()=>{detailNo++;state.detailId=null;state.people=[];state.history=[]},
  setFilter:(k,v)=>{setQueueFilter(k,v);R()},
  setOverviewMode:m=>{state.overviewMode=m;R()},
  setDayScope:s=>{state.myDayScope=s;R()},
  saveCurrentView(name){
   state.savedFilters.push({id:crypto.randomUUID(),name:name.trim(),filters:{...state.filters}});
   persistSavedFilters();R();
  },
  applySavedView(id){
   const v=state.savedFilters.find(x=>x.id===id);if(!v)return;
   state.filters={...state.filters,...v.filters};R();
  },
  removeSavedView(id){
   state.savedFilters=state.savedFilters.filter(x=>x.id!==id);persistSavedFilters();R();
  },
  async markRead(id){try{await t.markNotificationRead(id);await refresh();R()}catch(err){toastMsg(genericError(err))}},  async markAllRead(){
   try{
    await t.markNotificationsRead(null);
    await refresh();R();toastMsg("All accessible unread notifications marked read.");
   }catch(err){toastMsg(genericError(err))}
  },
  setNotifFilter(v){state.notifFilter=v;R()},
  unreadCount(){const uid=t.currentUserId();return state.notifications.filter(n=>n.recipient_id===uid&&!n.read_at).length},
  async refreshNotifications(){
   if(!t.signedIn()||!state.loaded)return false;
   try{
    const token=loadNo,rows=await t.loadTicketNotifications();
    const changed=JSON.stringify(rows)!==JSON.stringify(state.notifications);
    if(loadNo!==token||!t.signedIn())return false;state.notifications=rows;return changed;
   }catch{return false}
  },
  clearFilters(personal=false){if(personal){state.personalSearch='';state.personalStage='all';R();return}state.filters={q:"",creator:"",department:"",owner:"",status:"",priority:"",overdue:false,due:""};R()},
  async retry(){teamCache=null;if(state.loading)return;const id=state.detailId;await refresh();if(id&&state.detailId===id&&!state.error&&detailTicket())await loadDetail(id);R()},
  async updateQueue(){if(!state.loaded||state.loading||Date.now()-(state.refreshedAt||0)<20000)return;await refresh();R()},
  async scan(){try{const n=await t.scanSla();await refresh();R();toastMsg("SLA scan complete. Escalations created: "+(n??0))}catch(err){toastMsg(genericError(err))}},
  handleCommand,
  attachments:()=>att(),
  reset(){
   teamView={tab:'people',q:'',team:''};teamCache=null;loadNo++;detailNo++;Object.assign(state,{expandedDepartments:new Set(),memberBusy:false,deptQuery:'',deptScope:'',history:[],calendar:null,delegates:[],coverage:[],coverageError:false,membersError:false,iwAccounts:[],myDayScope:'My work',personalSearch:'',personalStage:'all',refreshedAt:0});
   state.loaded=false;state.loading=false;state.error=null;
   state.tickets=[];state.templates=[];state.departments=[];state.slaRules=[];state.members=[];state.staff=[];state.creators=[];
   state.notifications=[];state.portfolio=[];state.workload=[];state.recurring=[];
   state.filters={q:"",creator:"",department:"",owner:"",status:"",priority:"",overdue:false,due:""};
   state.savedFilters=[];state.detailId=null;state.people=[];state.detailError=null;state.notifFilter="";
  },
  getState:()=>state
 };
}
export const __test={
 _state:state,_esc:esc,_fmt:fmt,_safeURL:safeURL,_isOverdue:isOverdue,_isFollowUpDue:isFollowUpDue,
 _STATUS_LANES:STATUS_LANES,_PRIORITIES:PRIORITIES,_genericError:genericError,_perUserKey:perUserKey,
 _loadSavedFilters:loadSavedFilters,_persistSavedFilters:persistSavedFilters,_filtered:()=>filtered()
};
