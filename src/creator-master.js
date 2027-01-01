import {profileCalendar,creatorDaySummary} from './model-calendar-live.js';
import {revenuePanel,ppvMonthly} from './revenue-performance.js';
import {creatorPhoto,mainProfileHeader} from './creator-photos.js';
import {configured,signedIn,currentRole,currentUserId,login,logout,disconnect,acceptInvite,inviteRefFromHash,clearInviteRef,setPassword,staffAdmin,loadStaffDirectory,loadMasterCreators,loadMembershipRecords,loadMappingAccounts,loadMappingRejections,loadAuditEvents,restInsert,restUpdate,rpc,socialMappingCommand,reassignAccount,insertMappingRejection,restoreMappingRejection,loadInflowwAccounts,inflowwAccountCommand,loadAccountObservations,loadImportReports,loadCcmNameRoster,ccmNameCommand,loadPpvTech,ppvTechWrite} from './supabase-historical.js';
import {createCreatorProfilePpv} from './creator-profile-ppv.js';
import {config} from './supabase-config.js';
import {buildQueues,suggestForAccount,accountSignals} from './mapping-suggestions.js';
/* Live Creator Master Database module. Fictional demo data lives only in the existing prototype screens and never mixes with these records. */
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=v=>v==null||v===""?"—":new Date(v).toLocaleString("en-GB",{day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"});
const dayOnly=v=>v==null||v===""?"—":new Date(v).toLocaleDateString("en-GB",{day:"2-digit",month:"short",year:"numeric"});
const safe=v=>{try{let u=new URL(v);return /^https?:$/.test(u.protocol)&&!u.username&&!u.password?u.href:""}catch{return ""}};
const creatorStatuses=["active","inactive","departed"];
const accountStatuses=["unverified","active","restricted","not_working","deleted"];
const accountStatusLabels={unverified:"Unverified",active:"Active",restricted:"Restricted",not_working:"Not working",deleted:"Deleted"};
const mappingKey=v=>String(v||"").toLowerCase().replace(/@/g," ").replace(/[^a-z0-9]+/g," ").trim();
const mappingActionValue=(...parts)=>parts.map(v=>encodeURIComponent(String(v??""))).join("|");
const parseMappingAction=value=>value.split("|").map(v=>decodeURIComponent(v));
export function createCreatorMaster({directoryHealth=()=>({options:[],badge:()=>'',profile:()=>'',level:()=>''}),refreshHealth=()=>{},archiveRole=()=>currentRole(),onArchiveChange=()=>{},weekPanel=()=>'',contentPanel=()=>'',ticketPanel=()=>'',rosterActive=()=>true,teamPanel=()=>'',resetTeamPanel=()=>{},render:hostRender,head,button,kpi,table,toast,showModal,modal,label,input,area,select,btn}){
 let booted=false,mode=null,staff=[],creators=[],memberships=[],accounts=[],audit=[],directoryError="",loading=false,refreshing=false;
 let iwAccounts=[],iwAccountsError="";
 let tab="Creators",creatorFilter={q:"",status:"",archive:"active"},mappingFilter={q:"",platform:"",status:"",queue:"suggested"},selected=new Set(),confirmState=null,results=null,expandedCreator=null,histAccountId=null;
 let rejections=[],rejectionsError="";
 let accountObservations=[],importReports=[];
 let mappingPage=0;const MAPPING_PAGE_SIZE=100;
 let invite=null,staffDir=[],staffError="",staffBusy=false;
 let nameRoster=[],rosterError="";
 const production=Boolean(config.production);
 let inviteToken=inviteRefFromHash();
 const profilePpv=createCreatorProfilePpv({render,toast,showModal,openForm,label,input,area,btn});
 profilePpv.setHelpers({kpi,table});
 // The creator profile lives inside the Creators tab of the central render. Every
 // internal render() re-renders it (keeping the profile stable across background
 // refreshes) and repaints the Scripts/PPV bodies without refetching.
 function render(){hostRender();if(expandedCreator&&tab==="Creators")profilePpv.renderAll()}
 if(inviteToken){clearInviteRef();invite={status:"ready"}}
 const isAdmin=()=>currentRole()==="admin";
 const roleLabel=()=>({admin:"Administrator",management:"Management",ccm:"CCM",department:"Department"})[currentRole()]||"Staff";
 const creator=id=>creators.find(c=>c.id===id);
 const cname=id=>creator(id)?.display_name||"—";
 const membershipsFor=id=>memberships.filter(m=>m.creator_id===id);
 const activeMembershipsFor=id=>membershipsFor(id).filter(m=>!m.ended_at);
 const accountsFor=id=>accounts.filter(a=>a.creator_id===id);
 const iwFor=id=>iwAccounts.filter(a=>a.creator_id===id);
 const IW_TYPES=[['main','Main'],['free','Free'],['oftv','OFTV'],['vip','VIP'],['other','Other'],['unclassified','Unclassified']];
 const unmapped=()=>accounts.filter(a=>!a.archived_at&&!a.creator_id);
 const duplicateAccountsFor=a=>accounts.filter(x=>!x.archived_at&&x.id!==a.id&&x.platform===a.platform&&mappingKey(x.handle)===mappingKey(a.handle));
 const staffName=uid=>staff.find(s=>s.user_id===uid)?.display_name||"Staff member";
 const rosterName=id=>nameRoster.find(n=>n.id===id)?.name||"Former roster name";
 const currentNamedCcm=id=>creator(id)?.ccm_name_id?rosterName(creator(id).ccm_name_id):"";
 // Display cell for a creator's CCM: the roster name is always shown first; once the
 // name is linked to a staff login, the linked person's name/email replaces the
 // "no account yet" placeholder.
 const rosterLinked=id=>{const n=nameRoster.find(x=>x.id===id);return n&&n.user_id?{displayName:n.linked_display_name||"",email:n.linked_email||""}:null};
 const ccmCell=c=>{
  const namedId=c?.ccm_name_id;
  if(!namedId){
   const ms=activeMembershipsFor(c.id);
   return esc(ms.map(m=>staffName(m.user_id)+(m.is_primary?" (primary)":"")).join(", ")||"—");
  }
  const linked=rosterLinked(namedId);
  let namePart=esc(currentNamedCcm(c.id))+' <span class="badge '+(linked?"green":"amber")+'">'+(linked?"linked":"no account yet")+"</span>";
  const ms=activeMembershipsFor(c.id);
  const linkedLogins=ms.map(m=>staffName(m.user_id)+(m.is_primary?" (primary)":""));
  if(linked)namePart+='<br><small class="muted">'+esc(linked.email||linked.displayName||"Linked staff account")+'</small>';
  else if(linkedLogins.length)namePart+='<br><small class="muted">Linked: '+esc(linkedLogins.join(", "))+'</small>';
  return namePart;
 };
 function filterCreators(health){
  const q=creatorFilter.q.trim().toLowerCase();
  return creators.filter(c=>{
   if(creatorFilter.status&&c.status!==creatorFilter.status)return false;
   if(c.archived_at)return false;
   if(creatorFilter.health&&health.level(c)!==creatorFilter.health)return false;
   return !q||[c.display_name,c.fin_creator_id,c.infloww_creator_id].join(" ").toLowerCase().includes(q);
  });
 }
 function statusPill(s){const cls={active:"green",inactive:"amber",departed:"gray"}[s]||"";return '<span class="badge '+cls+'">'+esc(s)+'</span>'}
 function accPill(s){const cls={active:"green",unverified:"amber",restricted:"amber",not_working:"red",deleted:"gray"}[s]||"gray";return '<span class="badge '+cls+'">'+esc(accountStatusLabels[s]||s)+'</span>'}
 function gate(){
  if(invite?.status==="working")return '<div class="gate"><div class="gate-card"><div class="logo">LM</div><h1>Staff invitation</h1><p class="muted">Validating your invitation link…</p></div></div>';
  if(invite?.status==="ready")return '<div class="gate"><div class="gate-card"><div class="logo">LM</div><h1>Set your password</h1><p class="muted">Choose a new personal password of at least 12 characters. You must save it before entering the Hub.</p><form id="gate-invite"><label>New password<input type="password" name="password" required minlength="12" maxlength="128" autocomplete="new-password"></label><label>Confirm password<input type="password" name="confirm" required minlength="12" maxlength="128" autocomplete="new-password"></label><div class="actions"><button class="primary" type="submit">Save and continue</button></div><p class="gate-error" data-gate-error></p></form></div></div>';
  const notice=invite?.status==="error"?invite.message:directoryError;
  return '<div class="gate"><div class="gate-card"><div class="logo">LM</div><h1>CCM Operations Hub</h1><p class="muted">Sign in with your staff email and password. On your first visit, use the temporary password from your administrator.</p>'+(notice?'<div class="note warning">'+esc(notice)+'</div>':"")+'<details style="margin:12px 0"><summary style="cursor:pointer">Already have a setup link?</summary><form id="paste-setup"><label>Private setup link<input type="password" autocomplete="off" name="link" required></label><button type="submit" class="primary">Set up account</button><p role="alert"></p></form></details><form id="gate-login"><label>Email<input type="email" name="email" required autocomplete="username"></label><label>Password<input type="password" name="password" required autocomplete="current-password"></label><div class="actions"><button class="primary" type="submit">Sign in</button></div><p class="gate-error" data-gate-error></p></form>'+(production?"":'<button class="ghost" data-gate-demo>Continue in Demo Mode (fictional data)</button>')+'</div></div>';
 }
 function view(){
  if(!booted&&signedIn())boot();
  if(mode==="demo")return "";
  if(!signedIn())return gate();
  return viewLive();
 }
 function viewLive(){
  const hasData=Boolean(creators.length||accounts.length||memberships.length);
  if(loading&&!hasData)return head("Creator Master Database","Loading live records…")+'<div class="pane">Loading…</div>';
  if(directoryError&&!hasData)return head("Creator Master Database","Live data unavailable")+'<div class="note warning"><strong>Live data could not be loaded.</strong><p>'+esc(directoryError)+'</p></div><button data-cm-action="reload">Retry</button>';
  const tabs=(isAdmin()?["Creators","Account mapping","My portfolio","Audit history"]:["Creators","My portfolio"]).filter(t=>t!=="My portfolio"||currentRole()==="ccm");
  if(mayArchive())tabs.splice(1,0,'Archive');
  if(isAdmin())tabs.push("Staff");
  if(!tabs.includes(tab))tab=tabs[0];
  let h=head("Creator Master Database","Live Supabase records · "+roleLabel()+" view",button("Sign out",'data-cm-action="signout"'));
  h+='<div class="tabs">'+tabs.map(t=>button(t,'data-cm-tab="'+t+'" aria-pressed="'+(tab===t)+'"',tab===t?"active":"")).join("")+'</div>';
  if(tab==='Creators'&&expandedCreator&&creator(expandedCreator))h='';
  if(refreshing)h+='<div class="cm-updating">Updating live records…</div>';
  if(directoryError&&hasData)h+='<div class="note warning"><strong>Could not refresh — showing the last successful data.</strong><p>'+esc(directoryError)+'</p></div><button data-cm-action="reload">Retry</button>';
  if(tab==="Creators"){if(expandedCreator&&creator(expandedCreator))return h+creatorProfile(expandedCreator);return h+creatorsView()}
  if(tab==='Archive')return h+archiveView();
  if(tab==="Account mapping")return h+mappingView();
  if(tab==="My portfolio")return h+portfolioView();
  if(tab==="Staff")return h+staffView();
  return h+auditView();
 }
 let viewOwner=null,layout='grid';
 function creatorLayout(){
  const user=currentUserId();if(user!==viewOwner){viewOwner=user;layout='grid';try{if(localStorage.getItem('ccm.creatorLayout.'+user)==='list')layout='list'}catch{}}
  return layout;
 }
 function directorySwitch(){
  return '<div class="cr-switch" role="group" aria-label="Creator view">'+['grid','list'].map(v=>'<button type="button" data-cm-action="layout" data-layout="'+v+'" aria-pressed="'+(creatorLayout()===v)+'"><svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor"><path d="'+(v==='grid'?'M1 1h6v6H1zM9 1h6v6H9zM1 9h6v6H1zM9 9h6v6H9z':'M1 2h2v2H1zM5 2h10v2H5zM1 7h2v2H1zM5 7h10v2H5zM1 12h2v2H1zM5 12h10v2H5z')+'"/></svg>'+(v==='grid'?'Grid':'List')+'</button>').join('')+'</div>';
 }
 function creatorCards(rows,health){
  return '<div class="cr-cards">'+rows.map(c=>{
   const id=esc(c.id),manager=nameRoster.find(n=>n.id===c.ccm_name_id)?.name||activeMembershipsFor(c.id).map(m=>staffName(m.user_id)).join(', ')||(c.ccm_name_id?(loading?'Loading…':'Assigned'):'Unassigned');
   const count=(v,txt)=>'<div><b>'+esc(v)+'</b><span class="cr-sub">'+txt+'</span></div>';
   return '<article class="cr-card" data-cm-expand="'+id+'" aria-label="'+esc(c.display_name)+'"><div class="cr-top">'+creatorPhoto(c.id,c.display_name,68)+'<div><h3>'+esc(c.display_name)+'</h3><div class="cr-sub">CCM · '+esc(manager)+'</div>'+(c.archived_at?'<span class="badge gray">Archived</span>':statusPill(c.status))+' '+health.badge(c)+'</div></div><div class="cr-counts">'+count(loading&&!iwAccounts.length?'…':iwAccountsError?'—':iwFor(c.id).filter(a=>!a.archived_at).length,'Active Infloww')+count(accountsFor(c.id).filter(a=>!a.archived_at).length,'Active social')+'</div>'+creatorDaySummary(c.display_name)+'<button class="cr-open" type="button" data-cm-open="'+id+'" aria-label="Open profile for '+esc(c.display_name)+'">Open profile</button></article>';
  }).join('')+'</div>';
 }
 function creatorsView(){
  const health=directoryHealth(),rows=filterCreators(health),available=creators.filter(c=>!c.archived_at),ids=new Set(available.map(c=>c.id)),visibleAccounts=accounts.filter(a=>!a.archived_at&&(!a.creator_id||ids.has(a.creator_id)));
  let h='<div class="pane"><div class="cr-toolbar"><label>Find<input data-cm-cfilter="q" value="'+esc(creatorFilter.q)+'" placeholder="Name or ID"></label><label>Status<select data-cm-cfilter="status">'+["","active","inactive","departed"].map(s=>'<option value="'+esc(s)+'" '+(creatorFilter.status===s?"selected":"")+'>'+esc(s||"All statuses")+'</option>').join("")+'</select></label><label>Health<select data-cm-cfilter="health">'+[['','All health levels'],...health.options].map(([key,label])=>'<option value="'+key+'" '+(key===creatorFilter.health?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select></label>'+directorySwitch()+button('Refresh','data-cm-action="reload"','small')+(isAdmin()?button("＋ New creator",'data-cm-action="newcreator"',"primary"):"")+'</div></div>';
  if(isAdmin()&&unmapped().length)h+='<div class="pane"><div class="actions"><strong>'+unmapped().length+' source accounts still need a creator</strong>'+button("Review account mapping",'data-cm-tab="Account mapping"',"primary")+'</div><p class="muted">Open the mapping review to approve safe name-based suggestions. Accounts without a reliable match stay unmapped for manual review.</p></div>';
  h+='<div class="kpis">'+kpi("Creators shown",rows.length,available.length+" available to you")+kpi("Mapped accounts",visibleAccounts.filter(a=>a.creator_id).length,"of "+visibleAccounts.length+" active source accounts")+kpi("Unmapped",unmapped().length,"Awaiting review")+'</div>';
  if(creatorFilter.health&&health.pending)return h+'<div class="pane" role="status">Checking creator health…</div>';
  if(!rows.length)return h+'<div class="pane">No creators match. '+(creators.length?"Adjust the filters.":"No records available for this account.")+'</div>';
  if(creatorLayout()==="grid")return h+creatorCards(rows,health);
  return h+table(["Creator","Status","Health","FIN ID","Infloww ID","Infloww accounts","Social accounts","CCMs",""],rows.map(c=>{
   return '<tr data-cm-expand="'+c.id+'"><td><span class="inline">'+creatorPhoto(c.id,c.display_name)+'<strong>'+esc(c.display_name)+'</strong></span>'+(c.archived_at?' <span class="badge gray">Archived '+dayOnly(c.archived_at)+'</span>':"")+'</td><td>'+statusPill(c.status)+'</td><td>'+health.badge(c)+'</td><td>'+esc(c.fin_creator_id||"—")+'</td><td>'+esc(c.infloww_creator_id||"—")+'</td><td>'+iwFor(c.id).length+'</td><td>'+accountsFor(c.id).length+'</td><td>'+ccmCell(c)+'</td><td class="si-actions">'+button("Open profile",'data-cm-open="'+c.id+'"',"small")+'</td></tr>';
  }));
 }
 function ticketView(id){
  if(!signedIn())return '';
  if(!booted)boot();
  if(loading&&!creators.length)return '<div role="status">Loading profile…</div>';
  return creator(id)?creatorProfile(id,true):'';
 }
 function creatorProfile(id,fromTicket=false){
  const c=creator(id);if(!c)return creatorsView();
  if(c.archived_at)return '<div class="pane">Archived creator. History retained. '+(fromTicket?button('Back to tickets','data-tk-back'):button('Back to creators','data-cm-action="back"'))+'</div>';
  const ms=membershipsFor(id),acs=accountsFor(id),iws=iwFor(id),events=audit.filter(e=>e.entity_type==='creator'&&e.entity_id===id||e.entity_type==='membership'&&JSON.stringify(e.detail||{}).creator_id===id||e.entity_type==='account'&&acs.some(a=>a.id===e.entity_id));
  if(!fromTicket)expandedCreator=id;
  if(profilePpv.state.creatorId!==id)profilePpv.resetFor(id);
  profilePpv.state.accounts=iws.filter(a=>!a.archived_at&&a.external_account_id).map(a=>({external_account_id:a.external_account_id,account_type:a.account_type,source_name:a.source_name}));
  const ccmsActive=ms.filter(m=>!m.ended_at);
  const primaryPrimary=ccmsActive.filter(m=>m.is_primary).length;
  const back=fromTicket?button("Back to tickets",'data-tk-back'):button("Back to creators",'data-cm-action="back"')+button("Sign out",'data-cm-action="signout"');
  let h='<div class="kpis">'+kpi("Infloww accounts",iws.length,iws.filter(a=>!a.archived_at).length+" active · "+iws.filter(a=>a.archived_at).length+" archived")+kpi("Social accounts",acs.length,acs.filter(a=>a.mapping_role==="primary").length+" primary · "+acs.filter(a=>a.mapping_role==="secondary").length+" secondary")+kpi("Assigned CCMs",ccmsActive.length,currentNamedCcm(id)?currentNamedCcm(id)+(rosterLinked(creator(id).ccm_name_id)?" · linked":" · awaiting login"):primaryPrimary+" primary")+'</div>';

  h+='<details class="admin360"><summary>Creator settings, CCM assignments &amp; linked accounts</summary><p class="muted" style="overflow-wrap:anywhere">FIN '+esc(c.fin_creator_id||'—')+' · Infloww '+esc(c.infloww_creator_id||'—')+'</p>';
  if(isAdmin())h+='<div class="actions">'+button("Edit creator",'data-cm-edit="'+c.id+'"')+(c.archived_at?"":button("Assign CCM",'data-cm-assign="'+c.id+'"')+button("Assign named CCM",'data-cm-nameassign="'+c.id+'"',"primary")+button("Transfer primary",'data-cm-transfer="'+c.id+'"')+button("Map accounts",'data-cm-map="'+c.id+'"'))+'</div>';
  if(currentNamedCcm(id))h+='<div class="note">Named CCM: <strong>'+esc(currentNamedCcm(id))+'</strong>'+(rosterLinked(creator(id).ccm_name_id)?' <span class="badge green">linked to '+esc(rosterLinked(creator(id).ccm_name_id).email||rosterLinked(creator(id).ccm_name_id).displayName||"a staff login")+'</span>':' <span class="badge amber">no account yet</span>')+(creator(id).ccm_name_assigned_at?' · assigned '+dayOnly(creator(id).ccm_name_assigned_at):"")+'. When this person sets their password, link their account from the Staff tab and every model assigned to them converts to a real login automatically.</div>';
  const namedRow=currentNamedCcm(id)?'<tr><td><strong>'+esc(currentNamedCcm(id))+'</strong>'+(rosterLinked(creator(id).ccm_name_id)?'<br><small class="muted">'+esc(rosterLinked(creator(id).ccm_name_id).email||rosterLinked(creator(id).ccm_name_id).displayName||"Linked staff account")+'</small>':' <span class="badge amber">no account yet</span>')+'</td><td>named</td><td>—</td><td>'+dayOnly(creator(id).ccm_name_assigned_at||creator(id).created_at)+'</td><td>—</td><td>Active</td><td>'+esc("Assigned as the named CCM for this model")+'</td><td></td></tr>':'';
  h+='<div class="split"><section class="panel"><h2>CCM assignments</h2>'+(ms.length||namedRow?table(["CCM","Role","Primary","Assigned","Coverage","Ended","Reason",""],[namedRow,...ms.map(m=>'<tr><td>'+esc(staffName(m.user_id))+'</td><td>'+esc(m.role)+'</td><td>'+(m.is_primary?"Yes":"")+'</td><td>'+dayOnly(m.assigned_at)+'</td><td>'+(m.role==='covering'?dayOnly(m.coverage_start)+" – "+dayOnly(m.coverage_until):"—")+'</td><td>'+(m.ended_at?dayOnly(m.ended_at):"Active")+'</td><td>'+esc(m.ended_reason||(m.handover_note?"Note: "+m.handover_note:"—"))+'</td><td class="si-actions">'+(isAdmin()&&!m.ended_at?button("End",'data-cm-end="'+m.id+'" data-cm-creator="'+c.id+'"',"small"):"")+'</td></tr>')]):'<p class="muted">No CCM assignments.</p>')+'</section>';
  h+='<section class="panel"><h2>Mapped social accounts</h2>'+(acs.length?table(["Platform","Handle (current)","Class","Status","Verified","History",""],acs.map(a=>{const u=safe(a.profile_url);return '<tr><td>'+esc(a.platform)+'</td><td>'+(u?'<a href="'+esc(u)+'" target="_blank" rel="noopener noreferrer">'+esc(a.current_handle||a.handle)+'</a>':esc(a.current_handle||a.handle))+'</td><td>'+(a.mapping_role?'<span class="badge '+(a.mapping_role==="primary"?"green":"gray")+'">'+esc(a.mapping_role)+'</span>':'—')+'</td><td>'+accPill(a.account_status)+'</td><td>'+dayOnly(a.mapping_verified_at)+'</td><td>'+histSummary(a.id)+'</td><td class="si-actions">'+(isAdmin()?button("History",'data-cm-hist="'+a.id+'"',"small"):"")+'</td></tr>'})):'<p class="muted">No accounts mapped.</p>')+'</section></div>';
  h+=iwPanel(id);
  h+='</details><details class="admin360"><summary>Audit history</summary>';
  h+='<section class="panel"><h2>Audit history (recorded by the database)</h2>'+(events.length?table(["When","Event","Detail"],events.slice(0,50).map(e=>'<tr><td>'+fmt(e.occurred_at)+'</td><td>'+esc(e.event_type)+'</td><td class="audit-detail">'+esc(JSON.stringify(e.detail||{}).slice(0,180))+'</td></tr>')):'<p class="muted">No recorded changes yet.</p>')+'</section>';
  const history=histAccountId&&acs.some(a=>a.id===histAccountId)?histPanel(histAccountId):'';
  return profilePpv.dashboard(id,profilePpv.state.accounts,{
   header:mainProfileHeader(c,back+(!fromTicket&&mayArchive()?button('Archive creator','type="button" data-cm-archive="'+esc(c.id)+'"','small'):''))+directoryHealth().profile(c),calendar:profileCalendar(c),weekly:weekPanel(c),
   requests:contentPanel(id),tickets:ticketPanel(id),revenue:revenuePanel(id),team:h+'</details>'+history
  });
 }
 function obsFor(accountId){return accountObservations.filter(o=>o.account_id===accountId)}
 function histSummary(accountId){
  const rows=obsFor(accountId);
  if(!rows.length)return '<span class="muted">Unavailable</span>';
  const latest=rows[0],rep=importReports.find(r=>r.id===latest.report_id);
  return '<small>Followers '+(latest.followers==null?"Unavailable":latest.followers.toLocaleString())+' · '+(rep?dayOnly(rep.report_date):"unknown date")+'</small>';
 }
 function histPanel(accountId){
  const rows=obsFor(accountId);
  let h='<section class="panel"><h2>Historical performance · '+esc((accounts.find(a=>a.id===accountId)||{}).handle||accountId)+'</h2>';
  if(!rows.length)return h+'<p class="muted">Unavailable. No historical report covers this account yet.</p></section>';
  h+=table(["Report","Observation date","Source","Followers","Posts","Reported views","Engagements"],rows.slice(0,24).map(o=>{
   const rep=importReports.find(r=>r.id===o.report_id);
   const num=v=>v==null?"Unavailable":v.toLocaleString();
   return '<tr><td>'+esc(rep?rep.filename:o.report_id)+'</td><td>'+(rep?dayOnly(rep.report_date):"Unavailable")+'</td><td>'+esc(rep?rep.scope||"historical report":"historical report")+'</td><td>'+num(o.followers)+'</td><td>'+num(o.posts)+'</td><td>'+num(o.reported_views)+'</td><td>'+num(o.engagements)+'</td></tr>';
  }));
  return h+'</section>';
 }
 const QUEUE_LABELS={suggested:"Suggested",ambiguous:"Ambiguous",unmatched:"Unmatched",pending:"Pending verification",conflicting:"Conflicting",verified:"Verified",rejected:"Rejected"};
 const CONF_BADGE={high:"green",medium:"amber",low:"red"};
 function queuesFor(){return buildQueues(accounts,creators,rejections)}
 function mappingView(){
  const queues=queuesFor();
  const queue=QUEUE_LABELS[mappingFilter.queue]?mappingFilter.queue:"suggested";
  const entries=queues[queue];
  const qFiltered=entries.filter(e=>{
   const a=e.account;
   if(mappingFilter.platform&&a.platform!==mappingFilter.platform)return false;
   if(mappingFilter.status&&a.account_status!==mappingFilter.status)return false;
   const q=mappingFilter.q.toLowerCase();
   return !q||[a.handle,a.current_handle,a.external_id,a.source_profile_name,a.creator_id?cname(a.creator_id):"",e.suggestion?e.suggestion.creatorName:"",e.signals.map(s=>s.detail).join(" ")].join(" ").toLowerCase().includes(q);
  });
  const totalPages=Math.max(1,Math.ceil(qFiltered.length/MAPPING_PAGE_SIZE));
  if(mappingPage>=totalPages)mappingPage=totalPages-1;
  const pageRows=qFiltered.slice(mappingPage*MAPPING_PAGE_SIZE,(mappingPage+1)*MAPPING_PAGE_SIZE);
  const platforms=[...new Set(accounts.map(a=>a.platform))].sort();
  const tabBtns=Object.keys(QUEUE_LABELS).map(k=>button(QUEUE_LABELS[k]+" ("+queues[k].length+')','data-cm-queue="'+k+'"',queue===k?"active":"")).join("");
  let h='<div class="tabs queue-tabs">'+tabBtns+'</div>';
  h+='<div class="pane"><div class="filters"><label>Find<input data-cm-mfilter="q" value="'+esc(mappingFilter.q)+'" placeholder="Handle, ID or creator"></label><label>Platform<select data-cm-mfilter="platform">'+['',...platforms].map(p=>'<option value="'+esc(p)+'" '+(mappingFilter.platform===p?"selected":"")+'>'+esc(p||"All platforms")+'</option>').join("")+'</select></label><label>Status<select data-cm-mfilter="status">'+['',...accountStatuses].map(s=>'<option value="'+esc(s)+'" '+(mappingFilter.status===s?"selected":"")+'>'+esc(s?accountStatusLabels[s]:"All statuses")+'</option>').join("")+'</select></label></div></div>';
  if(queue==="suggested"&&isAdmin())h+='<div class="pane"><div class="actions"><span>'+selected.size+' selected · '+qFiltered.length+' in queue · page '+(mappingPage+1)+' of '+totalPages+'</span>'+button("‹ Prev",'data-cm-action="prevpage" '+(mappingPage===0?"disabled":""),"small")+button("Next ›",'data-cm-action="nextpage" '+(mappingPage>=totalPages-1?"disabled":""),"small")+button("Select all suggested",'data-cm-action="selectall"',"small")+button("Select page",'data-cm-action="selectpage"',"small")+button("Clear selection",'data-cm-action="clearsel"',"small")+button("Approve selected suggestions",'data-cm-action="approve-suggestions"',"primary")+'</div><p class="muted">Suggestions use the imported account name and handle. Each approved account is assigned to its own suggested creator; ambiguous and unmatched accounts remain for review.</p></div>';
  else h+='<div class="pane"><div class="actions"><span>'+qFiltered.length+' in queue · page '+(mappingPage+1)+' of '+totalPages+'</span>'+button("‹ Prev",'data-cm-action="prevpage" '+(mappingPage===0?"disabled":""),"small")+button("Next ›",'data-cm-action="nextpage" '+(mappingPage>=totalPages-1?"disabled":""),"small")+'</div></div>';
  if(!qFiltered.length)return h+'<div class="pane">The '+esc(QUEUE_LABELS[queue])+' queue is empty.</div>';
  const [headers,rows]=queueRows(queue,pageRows);
  return h+table(headers,rows);
 }
 function queueRows(queue,pageRows){
  if(queue==="rejected"){
   if(!pageRows.length)return [];
   return [["Account","Platform","Proposed creator","Rejected by","When","Reason",""],pageRows.map(e=>{
    const r=e.rejection;
    return '<tr><td><code>'+esc(e.account.handle)+'</code></td><td>'+esc(e.account.platform)+'</td><td>'+esc(cname(r.proposed_creator_id))+'</td><td>'+esc(staffName(r.rejected_by))+'</td><td>'+fmt(r.rejected_at)+'</td><td>'+esc(r.reason)+'</td><td class="si-actions">'+(isAdmin()&&!r.restored_at?button("Restore",'data-cm-restore="'+r.id+"|"+e.account.id+'"',"small"):r.restored_at?'<span class="badge gray">Restored</span>':"")+'</td></tr>';
   })];
  }
  return [["","Platform","Original handle","Current handle","Match","Assigned creator","Signals","Profile",""],pageRows.map(e=>mappingRow(queue,e))];
 }
 function mappingRow(queue,e){
  const a=e.account,u=safe(a.profile_url);
  const match=queue==="suggested"||queue==="ambiguous"?'<span class="badge '+CONF_BADGE[e.suggestion.confidence]+'">'+esc(cname(e.suggestion.creator))+' · '+e.suggestion.confidence+'</span><br><small class="muted">'+esc(e.suggestion.explanation)+'</small>':a.creator_id?esc(cname(a.creator_id)):'—';
  const sig=e.signals.map(s=>'<span class="badge '+(s.kind==="conflict"?"red":"amber")+'">'+esc(s.detail)+'</span>').join(" ")||"—";
  return '<tr><td>'+(queue==="suggested"?'<input type="checkbox" data-cm-select="'+a.id+'" '+(selected.has(a.id)?"checked":"")+' aria-label="Select '+esc(a.handle)+'">':"")+'</td><td>'+esc(a.platform)+'</td><td><code>'+esc(a.handle)+'</code><br><small>Imported: '+esc(a.source_profile_name||"—")+'</small></td><td>'+esc(a.current_handle||"—")+'</td><td>'+match+'</td><td>'+(a.creator_id?esc(cname(a.creator_id)):'<span class="badge gray">Unmapped</span>')+'</td><td>'+sig+'</td><td>'+(u?'<a href="'+esc(u)+'" target="_blank" rel="noopener noreferrer">Open</a>':"—")+'</td><td class="si-actions">'+(isAdmin()?mappingActions(queue,e):"")+'</td></tr>';
 }
 function mappingActions(queue,e){
  const a=e.account,v=a.health_version;
  if(queue==="suggested")return button("Assign",'data-cm-mapact="'+mappingActionValue("assign",a.id,v,e.suggestion.creator)+'"',"small")+button("Reject",'data-cm-mapact="'+mappingActionValue("reject",a.id,v,e.suggestion.creator)+'"',"small");
  if(queue==="ambiguous")return button("Review",'data-cm-mapact="'+mappingActionValue("manual",a.id,v,e.suggestion?e.suggestion.creator:"")+'"',"small")+button("Reject",'data-cm-mapact="'+mappingActionValue("reject",a.id,v,e.suggestion?e.suggestion.creator:"")+'"',"small");
  if(queue==="conflicting")return button("Review",'data-cm-mapact="'+mappingActionValue("manual",a.id,v,e.suggestion?e.suggestion.creator:"")+'"',"small")+(a.creator_id?"":button("Archive duplicate",'data-cm-mapact="'+mappingActionValue("archive",a.id,v)+'"',"small"));
  if(queue==="rejected"||queue==="pending"||queue==="verified")return button("Review",'data-cm-mapact="'+mappingActionValue("manual",a.id,v)+'"',"small");
  return button("Review",'data-cm-mapact="'+mappingActionValue("manual",a.id,v)+'"',"small");
 }
 function portfolioView(){
  const mine=memberships.filter(m=>!m.ended_at&&(m.role==='ccm'||m.role==='covering')&&(m.role!=='covering'||(m.coverage_start&&m.coverage_until&&new Date(m.coverage_start)<=new Date()&&new Date(m.coverage_until)>new Date()))).map(m=>m.creator_id).filter((v,i,arr)=>arr.indexOf(v)===i);
  const rows=creators.filter(c=>!c.archived_at&&mine.includes(c.id));
  return head("My portfolio","Creators assigned to you · read-only")+'<div class="kpis">'+kpi("Assigned creators",rows.length,"Live assignments")+kpi("Linked accounts",accounts.filter(a=>a.creator_id&&rows.some(c=>c.id===a.creator_id)).length,"Mapped source accounts")+'</div>'+(rows.length?table(["Creator","Status","Accounts"],rows.map(c=>'<tr data-cm-expand="'+c.id+'"><td><span class="inline">'+creatorPhoto(c.id,c.display_name)+'<strong>'+esc(c.display_name)+'</strong></span></td><td>'+statusPill(c.status)+'</td><td>'+accountsFor(c.id).length+'</td></tr>')):'<div class="pane">No active assignments yet. An administrator assigns creators to your account.</div>');
 }
 function auditView(){
  return head("Audit history","Database-recorded changes with actor and timestamp")+table(["When","Entity","Event","Detail"],audit.slice(0,200).map(e=>'<tr><td>'+fmt(e.occurred_at)+'</td><td>'+esc(e.entity_type||"")+'</td><td>'+esc(e.event_type)+'</td><td class="audit-detail">'+esc(JSON.stringify(e.detail||{}).slice(0,180))+'</td></tr>'));
 }
 async function loadStaffDir(){
  staffBusy=true;render();
  try{const d=await staffAdmin({action:'list',app_url:location.origin});staffDir=(d&&d.staff)||[];staffError=""}
  catch(e){staffError=e.message||"Staff directory could not be loaded."}
  staffBusy=false;render();
 }
 function staffView(){
  if(!staffDir.length&&!staffError&&!staffBusy)loadStaffDir();
  if(!nameRoster.length&&!rosterError)loadRoster();
  let h='<div class="pane"><div class="actions">'+button("Add staff member",'data-cm-action="invite"',"primary")+button("Departments",'data-page="departments"')+button("Add CCM name",'data-cm-action="rosteradd"')+button("Refresh",'data-cm-action="staffreload"')+'</div></div>';
  h+='<div class="kpis">'+kpi("Staff members",staffDir.length,staffDir.filter(s=>s.enabled).length+" enabled")+kpi("Pending setup",staffDir.filter(s=>s.enabled&&["temporary","pending"].includes(s.invite_status)).length,"Awaiting password setup")+kpi("Revoked access",staffDir.filter(s=>!s.enabled).length,"Disabled accounts")+kpi("CCM names",nameRoster.length,nameRoster.filter(n=>n.user_id).length+" linked to a login")+'</div>';
  h+=teamPanel()+rosterPanel();
  if(staffBusy&&!staffDir.length)return h+'<div class="pane">Loading staff directory…</div>';
  if(staffError)return h+'<div class="note warning"><strong>Staff directory could not be loaded.</strong><p>'+esc(staffError)+'</p></div><button data-cm-action="staffreload">Retry</button>';
  if(!staffDir.length)return h+'<div class="pane">No staff members yet. Invite the first team member.</div>';
  return h+table(["Name","Email","Role","Status",""],staffDir.map(s=>{
   const status=s.enabled?(s.invite_status==="temporary"?'<span class="badge amber">Password change required</span>':s.invite_status==="pending"?'<span class="badge amber">Setup pending</span>':'<span class="badge green">Active</span>'):'<span class="badge gray">Revoked</span>';
   const actions=s.enabled
    ?button("Change role",'data-cm-staffrole="'+s.user_id+'"',"small")+(s.invite_status==="pending"?button("New setup link",'data-cm-staffresend="'+esc(s.email||"")+'"',"small"):"")+(s.user_id!==currentUserId()?button("Revoke",'data-cm-staffrevoke="'+s.user_id+'"',"small"):"")
    :button("Reinstate",'data-cm-staffreinstate="'+s.user_id+'"',"small");
   return '<tr><td><strong>'+esc(s.display_name||"—")+'</strong></td><td>'+esc(s.email||"—")+'</td><td>'+esc(s.role)+'</td><td>'+status+'</td><td class="si-actions">'+actions+'</td></tr>';
  }));
 }
 function rosterPanel(){
  let h='<section class="panel"><h2>CCM names</h2><p class="muted">Link only a confirmed CCM account. Linking grants access to the models assigned to this name.</p>';
  if(rosterError)h+='<div class="note warning"><strong>CCM name list could not be loaded.</strong><p>'+esc(rosterError)+'</p></div><button data-cm-action="rosterreload">Retry</button>';
  else if(!nameRoster.length)h+='<p class="muted">No CCM names yet. Add the first name.</p>';
  else h+=table(["Name","Assigned models","Login",""],nameRoster.filter(n=>rosterActive(n.id)).map(n=>{
   const loginCell=n.user_id
    ?'<span class="badge green">Linked</span><br><small>'+esc(n.linked_display_name||n.linked_email||n.user_id.slice(0,8))+'</small>'
    :'<span class="badge amber">No account yet</span>';
   const actions=(n.user_id?button("Unlink",'data-cm-roster="unlink|'+n.id+'"',"small"):(staffDir.some(s=>s.enabled&&s.role==='ccm'&&!nameRoster.some(x=>x.user_id===s.user_id))?button("Link account",'data-cm-roster="link|'+n.id+'"',"small"):""));
   return '<tr><td><strong>'+esc(n.name)+'</strong></td><td>'+(n.assigned_creators||0)+'</td><td>'+loginCell+'</td><td class="si-actions">'+actions+'</td></tr>';
  }));
  return h+'</section>';
 }
 async function loadRoster(){
  rosterError="";
  try{nameRoster=await loadCcmNameRoster()}
  catch(e){rosterError=e.message||"CCM name list could not be loaded."}
  render();
 }
 function rosterAddForm(){
  openForm("Add CCM name",label("Name *",input("name","","text","required maxlength='80'"))+label("Reason *",area("reason","","required"),"full"),async d=>{
   if(!d.name.trim())return toast("A name is required.");
   if(!d.reason.trim())return toast("A reason is required.");
   try{await ccmNameCommand('add',{name:d.name.trim(),reason:d.reason.trim()});resetTeamPanel();await loadRoster();toast("Name added to the roster.")}
   catch(e){toast(friendlyError(e))}
  });
 }
 function rosterActionForm(action,nameId){
  const n=nameRoster.find(x=>x.id===nameId);if(!n)return toast("This roster name could not be found. Refresh the page.");
  if(action==="remove"){
   openForm("Remove CCM name · "+n.name,'<div class="note warning">'+(n.assigned_creators?'<strong>'+n.assigned_creators+' model(s) still use this name.</strong> Reassign those models first — nothing is removed while the name is in use.':"The name leaves the dropdown but stays in the history. No data is deleted.")+'</div>'+label("Reason *",area("reason","","required"),"full"),async d=>{
    if(!d.reason.trim())return toast("A reason is required.");
    try{await ccmNameCommand('remove',{name_id:nameId,reason:d.reason.trim()});resetTeamPanel();await loadRoster();toast("Name removed from the dropdown.")}
    catch(e){toast(friendlyError(e))}
   });
   return;
  }
  if(action==="link"){
   const candidates=staffDir.filter(s=>s.enabled&&s.role==='ccm'&&!nameRoster.some(x=>x.user_id===s.user_id));
   if(!candidates.length)return toast("No unlinked staff account is available. Invite the team member first.");
   openForm("Link account · "+n.name,
    '<div class="note"><strong>'+(n.assigned_creators||0)+'</strong> model(s) currently assigned to '+esc(n.name)+' will become live portfolio assignments for the linked account immediately.</div>'+
    label("Staff account",'<select name="user_id" required>'+candidates.map(s=>'<option value="'+s.user_id+'">'+esc(s.display_name||s.email||s.user_id.slice(0,8))+' · '+esc(s.role)+'</option>').join("")+'</select>')+
    label("Confirm",'<input type="checkbox" name="confirm_link" required> I confirm linking this account and converting the assignments.','full')+
    label("Reason *",area("reason","","required"),"full"),async d=>{
     if(!d.confirm_link)return toast("Explicit confirmation is required.");
     if(!d.reason.trim())return toast("A reason is required.");
     try{const r=await ccmNameCommand('link',{name_id:nameId,user_id:d.user_id,reason:d.reason.trim()});resetTeamPanel();await Promise.all([loadRoster(),refreshCore()]);toast(r&&r.converted!=null?"Account linked. "+r.converted+" model(s) converted.":"Account linked.")}
     catch(e){toast(friendlyError(e))}
    });
   return;
  }
  if(action==="unlink"){
   openForm("Unlink account · "+n.name,'<div class="note warning">The login detaches from the name. Portfolio assignments already converted stay in place.</div>'+label("Reason *",area("reason","","required"),"full"),async d=>{
    if(!d.reason.trim())return toast("A reason is required.");
    try{await ccmNameCommand('unlink',{name_id:nameId,reason:d.reason.trim()});resetTeamPanel();await Promise.all([loadRoster(),refreshCore()]);toast("Account unlinked.")}
    catch(e){toast(friendlyError(e))}
   });
   return;
  }
 }
 function nameAssignForm(creatorId){
  const c=creator(creatorId);
  if(!nameRoster.length&&!rosterError)loadRoster();
  const current=c?.ccm_name_id||"";
  const body=(nameRoster.length?'':'<div class="note warning">No CCM names available yet. Add names in the Staff tab.</div>')+
   label("Named CCM",'<select name="name_id" required><option value="">— None —</option>'+nameRoster.filter(n=>rosterActive(n.id)).map(n=>'<option value="'+n.id+'" '+(current===n.id?"selected":"")+'>'+esc(n.name)+(n.user_id?" (linked)":" (no account yet)")+'</option>').join("")+'</select>')+
   label("Reason * (recorded in the audit trail)",area("reason","","required"),"full");
  openForm("Assign named CCM · "+c.display_name,body,async d=>{
   if(!d.reason.trim())return toast("A reason is required.");
   try{await ccmNameCommand('assign',{name_id:d.name_id||null,creator_id:creatorId,reason:d.reason.trim()});await refreshCore();toast(d.name_id?"Named CCM assigned.":"Named CCM cleared.")}
   catch(e){toast(friendlyError(e))}
  });
 }
 function displaySetup(data,email){
  if(!data?.setup_hash)throw Error('No setup link returned. Refresh Staff.');
  const link=new URL(location.pathname,location.origin);link.hash='staff_setup='+encodeURIComponent(data.setup_hash);
  showModal('Private setup link','<p>Send this once to <strong>'+esc(email)+'</strong> through a private channel. Anyone with this link can set the password. No email was sent.</p><label>One-time setup link<input id="staff-link" type="text" readonly autocomplete="off" style="width:100%"></label><p class="muted">In the unpublished sandbox, open the Hub preview and choose “Use setup link” on the sign-in screen. Paste the entire link there. The preview address may only work in the original browser.</p><p role="status" id="link-status"></p>',button('Done','data-act="close"')+button('Copy setup link','id="copy-setup"','primary'));
  const field=document.querySelector('#staff-link'),status=document.querySelector('#link-status');field.value=link.href;
  field.closest('dialog')?.addEventListener('close',()=>{field.value=''}, {once:true});
  document.querySelector('#copy-setup').onclick=async()=>{field.focus();field.select();try{await navigator.clipboard.writeText(field.value);status.textContent='Copied. Send it privately to the intended staff member.'}catch{status.textContent='Link selected. Use Copy on your device.'}};
 }
 async function issueSetup(payload){
  const b=document.querySelector('button[form="cm-form"]');if(b?.disabled)return;if(b)b.disabled=true;
  try{const data=await staffAdmin(payload);displaySetup(data,payload.email);await loadStaffDir()}finally{if(b)b.disabled=false}
 }
 function inviteForm(){
  openForm('Add staff member',label('Full name *',input('display_name','','text','required maxlength="80"'))+label('Email *',input('email','','email','required maxlength="254"'))+label('Role',select('role',['ccm','department','management','admin'],'ccm'))+label('Temporary password *','<input type="password" name="password" required minlength="12" maxlength="128" autocomplete="new-password">')+'<div style="grid-column:1/-1"><p>Choose the department role for ticket owners. After their first sign-in, add them to a team in Departments.</p><p>Use 12–128 characters with uppercase, lowercase, a number and a symbol. Avoid the email name. Share the temporary password privately. The user must change it before entering the Hub.</p><p role="alert" id="add-staff-status"></p></div>',async d=>{
   const form=document.querySelector('#cm-form'),help=form.querySelector('#add-staff-status'),submit=document.querySelector('button[form="cm-form"]');
   if(submit.disabled)return;submit.disabled=true;help.textContent='Creating account…';
   try{
    await staffAdmin({action:'add_staff',email:d.email.trim(),display_name:d.display_name.trim(),role:d.role,password:d.password});
    form.reset();if(form.isConnected)showModal('Staff member added','<p><strong>'+esc(d.display_name.trim())+'</strong> can sign in with '+esc(d.email.trim())+' and the temporary password. No email was sent.</p><p>Share the Hub sign-in instructions separately from the password. In the unpublished sandbox, staff need their own access to the preview.</p>',button('Done','data-act="close"','primary'));
    await loadStaffDir();
   }catch(e){help.textContent=e.message||'Staff member could not be added.'}finally{submit.disabled=false}
  });
  const field=document.querySelector('#cm-form [name=password]');field.closest('dialog')?.addEventListener('close',()=>{field.value=''}, {once:true});
 }
 function staffRoleForm(userId){
  const s=staffDir.find(x=>x.user_id===userId);if(!s)return;
  openForm("Change role · "+(s.display_name||s.email||"staff member"),label("Role",select("role",["admin","management","ccm","department"],s.role)),async d=>{
   await staffAdmin({action:'update',user_id:userId,role:d.role});
   await loadStaffDir();toast("Role updated.");
  });
 }
 function boot(){booted=true;loading=true;render();refreshData(true)}
 async function refreshData(showErrors){
  const hasData=Boolean(creators.length||accounts.length||memberships.length);
  if(hasData){refreshing=true}else{loading=true}
  render();
  try{
   if(!staff.length)staff=await loadStaffDirectory();
   const [cs,ms,acs]=await Promise.all([loadMasterCreators(),loadMembershipRecords(),loadMappingAccounts()]);
   creators=cs;memberships=ms;accounts=acs;
   try{rejections=await loadMappingRejections();rejectionsError=""}catch(e){rejections=[];rejectionsError=e.message||"Rejected suggestions could not be loaded."}
   try{importReports=await loadImportReports();accountObservations=await loadAccountObservations(accounts.map(a=>a.id).slice(0,500))}catch{importReports=[];accountObservations=[]}
   try{audit=await loadAuditEvents()}catch{audit=[]}
   try{nameRoster=await loadCcmNameRoster();rosterError=""}catch(e){rosterError=e.message||"";nameRoster=nameRoster||[]}
   try{iwAccounts=await loadInflowwAccounts();iwAccountsError=""}catch(e){iwAccounts=[];iwAccountsError=e.message||"Infloww accounts could not be read."}
   directoryError="";
  }catch(e){
   const msg=e.message||"";
   directoryError=/42501|permission denied|row-level security/i.test(msg)
    ?"Your role does not have access to these live records. Ask an administrator to review the staff allow-list. ("+msg.slice(0,120)+")"
    :(msg||"Live data could not be loaded.");
  }
  loading=false;refreshing=false;render();
 }
 // Post-save refresh: re-reads only the data a change can affect (creators, memberships,
 // accounts, rejections, audit). Heavy read-only views (import reports, observations,
 // Infloww accounts) keep their last values and catch up on the next full refresh.
 async function refreshCore(){
  refreshing=true;render();
  try{
   const [cs,ms,acs]=await Promise.all([loadMasterCreators(),loadMembershipRecords(),loadMappingAccounts()]);
   creators=cs;memberships=ms;accounts=acs;
   try{rejections=await loadMappingRejections();rejectionsError=""}catch{rejections=rejections||[]}
   try{audit=await loadAuditEvents()}catch{audit=audit||[]}
   try{nameRoster=await loadCcmNameRoster();rosterError=""}catch{nameRoster=nameRoster||[]}
   directoryError="";
  }catch(e){
   const msg=e.message||"";
   directoryError=/42501|permission denied|row-level security/i.test(msg)
    ?"Could not refresh — showing the last successful data. Ask an administrator to review the staff allow-list."
    :"Could not refresh — showing the last successful data.";
  }
  refreshing=false;render();
 }
 function creatorForm(id){
  const c=id?creator(id):{display_name:"",fin_creator_id:"",infloww_creator_id:"",status:"active"};
  openForm(id?"Edit creator":"New creator",label("Display name *",input("display_name",c.display_name,"text","required"))+label("Status",select("status",creatorStatuses,c.status))+label("FIN creator ID",input("fin_creator_id",c.fin_creator_id||""))+label("Infloww creator ID",input("infloww_creator_id",c.infloww_creator_id||"")),async d=>{
   if(!d.display_name.trim())return toast("Display name is required.");
   const patch={display_name:d.display_name.trim(),status:d.status,fin_creator_id:d.fin_creator_id.trim()||null,infloww_creator_id:d.infloww_creator_id.trim()||null};
   if(id)await restUpdate('ccm_creators',id,patch);else await restInsert('ccm_creators',patch);
   await refreshCore();toast(id?"Creator updated.":"Creator created.");
  });
 }
 
 function mayArchive(){return signedIn()&&(isAdmin()||archiveRole()==='management')}
 let archiveState=null;
 function clearCreatorArchive(){archiveState=null;if(tab==='Archive')tab='Creators'}
 document.addEventListener('ccm-signedout',()=>{creatorFilter={q:'',status:'',archive:'active'};clearCreatorArchive()});
 async function loadCreatorArchive(){
  if(!mayArchive())return;
  const state={owner:currentUserId(),busy:true,rows:[],query:archiveState?.owner===currentUserId()?archiveState.query:''};
  archiveState=state;render();
  try{
   const rows=await rpc('ccm_creator_archive',{p_action:'list'});
   if(!Array.isArray(rows))throw Error();
   state.rows=rows;
  }catch{state.error=true}
  state.busy=false;
  if(archiveState===state&&state.owner===currentUserId()&&tab==='Archive')render();
 }
 function archivedCards(state){
  const q=state.query.trim().toLowerCase();
  const rows=state.rows.filter(c=>[c.display_name,c.by,c.reason].join(' ').toLowerCase().includes(q));
  if(!rows.length)return '<div class="pane" role="status">'+(q?'No archived creators match your search.':'No archived creators yet. Open a creator profile and choose Archive creator to move it here.')+'</div>';
  return '<div class="cr-cards">'+rows.map(c=>{
   const stats=[['Infloww accounts',c.infloww],['Social accounts',c.socials],['Tracking links',c.links],['Social post records',c.posts],['Tracker requests',c.requests],['Hub tickets',c.tickets]];
   return `<article class="ca-entry"><div class="cr-top">${creatorPhoto(c.id,c.display_name,68)}<div><h3>${esc(c.display_name)}</h3><span class="badge gray">Archived</span></div></div>
    <div><strong>${esc(dayOnly(c.archived_at))}</strong><div class="cr-sub">Archived by ${esc(c.by||'Staff')}</div></div>
    <div class="ca-reason">${esc(c.reason||'No reason recorded.')}</div>
    <details><summary>Saved records</summary><dl>${stats.map(([key,n])=>'<div><dt>'+key+'</dt><dd>'+esc(Number(n).toLocaleString('en-GB'))+'</dd></div>').join('')}</dl></details>
    ${isAdmin()?button('Restore creator','type="button" data-cm-archive="'+esc(c.id)+'"','small'):''}</article>`;
  }).join('')+'</div>';
 }
 function archiveView(){
  if(!mayArchive())return '';
  const state=archiveState;
  if(!state||state.owner!==currentUserId()||state.busy)return '<div class="pane" role="status">Loading archived creators…</div>';
  if(state.error)return '<div class="pane" role="alert">Unable to load the archive. Check your access. '+button('Retry','data-cm-action="archive-reload"')+'</div>';
  return `<section aria-label="Creator archive"><div class="pane"><div class="cr-toolbar"><div style="flex:2 1 280px"><h2 style="margin:0 0 5px">Archive (${state.rows.length})</h2><small class="muted">Profiles and history are kept. Only a Super User can restore a creator.</small></div><label>Search archive<input type="search" data-ca-search value="${esc(state.query)}" placeholder="Creator, archived by or reason"></label>${button('Refresh','data-cm-action="archive-reload"','small')}</div></div><div data-ca-results>${archivedCards(state)}</div></section>`;
 }
 document.addEventListener('input',e=>{
  if(!e.target.matches?.('[data-ca-search]')||tab!=='Archive'||!mayArchive()||archiveState?.owner!==currentUserId())return;
  archiveState.query=e.target.value;const results=document.querySelector('[data-ca-results]');if(results)results.innerHTML=archivedCards(archiveState);
 });
 function archiveCreator(id){
  if(!mayArchive())return;
  const restoring=tab==='Archive',owner=currentUserId();
  const c=restoring?archiveState?.rows.find(row=>row.id===id):creator(id);
  if(!c||!c.updated_at||restoring!==Boolean(c.archived_at)||(restoring&&(!isAdmin()||archiveState.owner!==owner)))return;
  const verb=restoring?'Restore':'Archive';
  const message=restoring?'This returns the same profile and linked history to the directory. Eligible accounts can sync again.':'This removes the creator from active lists, quotas, scoring and future scheduled revenue and script imports. The profile, photo, account links and history stay saved. Existing tickets are kept.';
  showModal(verb+' creator',`<form id="ca-form"><p class="inline">${creatorPhoto(c.id,c.display_name)}<strong>${esc(c.display_name)}</strong></p><p>${message}</p><label>Reason for ${restoring?'restoring':'archiving'}<textarea name="reason" rows="3" maxlength="500" required placeholder="Enter a short reason for the record"></textarea></label><p class="muted">The Hub records your name, date and reason.</p><div role="alert"></div></form>`,button('Cancel','data-act="close"')+'<button class="primary" type="submit" form="ca-form">'+verb+' creator</button>');
  const f=modal.querySelector('#ca-form'),submit=modal.querySelector('[form="ca-form"]'),alert=f.querySelector('[role="alert"]');
  f.onsubmit=async e=>{
   e.preventDefault();if(submit.disabled||owner!==currentUserId()||!mayArchive()||(restoring&&!isAdmin()))return;
   const reason=f.elements.reason.value.trim();if(!reason){alert.textContent='Enter a reason to continue.';return}
   submit.disabled=true;alert.textContent='Saving…';
   try{
    const result=await rpc('ccm_creator_archive',{p_action:restoring?'restore':'archive',p_creator:id,p_version:c.updated_at,p_reason:reason});
    if(result?.id!==id||Boolean(result.archived_at)===restoring)throw Error('Invalid response');
    if(!signedIn()||owner!==currentUserId())return;
    const local=creator(id);if(local)Object.assign(local,result);
    if(f.isConnected&&modal.open)modal.close();
    expandedCreator=null;histAccountId=null;profilePpv.resetFor(null);archiveState=null;
    creatorFilter={q:'',status:'',archive:'active'};tab=restoring?'Creators':'Archive';onArchiveChange();
    toast(c.display_name+(restoring?' restored.':' archived. History kept.'));
    if(!restoring)loadCreatorArchive();
    await refreshCore();
   }catch(err){
    if(owner!==currentUserId())return;
    alert.textContent=/ARCHIVE_STALE/.test(err.message)?'This profile changed. Close and refresh before trying again.':/ARCHIVE_DENIED|42501/.test(err.message)?'Your role cannot make this change.':'Unable to confirm the change. Refresh the directory before retrying.';
    submit.disabled=false;
   }
  };
 }
 function assignForm(creatorId){
  const c=creator(creatorId);
  const available=staff.filter(s=>s.enabled&&!activeMembershipsFor(creatorId).some(m=>m.user_id===s.user_id));
  if(!available.length)return toast("No enabled staff member is available to assign.");
  const currentPrimary=activeMembershipsFor(creatorId).find(m=>m.is_primary)?.user_id||null;
  const roleOptions='<select name="mrole"><option value="ccm">Permanent CCM</option><option value="covering">Temporary coverage</option></select>';
  const coverageFields='<div data-cm-coverage hidden>'+label("Coverage start *",input("coverage_start","","date"))+label("Coverage expiry * (must be after start)",input("coverage_until","","date"))+'</div>';
  const fields=label("Staff member",'<select name="user_id" required>'+available.map(s=>'<option value="'+s.user_id+'">'+esc(s.display_name||s.user_id.slice(0,8))+' · '+esc(s.role)+'</option>').join("")+'</select>')+label("Assignment type",roleOptions)+coverageFields+label("Handover note",area("handover_note",""),"full")+label("Make primary CCM",'<select name="is_primary"><option value="">No</option><option value="1">Yes'+(currentPrimary?" (transfers primary away from "+esc(staffName(currentPrimary))+")":" (first primary)")+'</option></select>');
  openForm("Assign CCM to "+c.display_name,fields,async d=>{
   if(d.mrole==="covering"){
    if(!d.coverage_start||!d.coverage_until)return toast("Coverage start and expiry dates are required for temporary coverage.");
    if(new Date(d.coverage_until)<=new Date(d.coverage_start))return toast("Coverage expiry must be strictly after the coverage start.");
   }
   const note=d.handover_note.trim()||null;
   if(d.is_primary==="1"){
    await rpc('transfer_primary_ccm',{p_creator_id:creatorId,p_new_user_id:d.user_id,p_end_previous:false,p_expected_current_primary:currentPrimary});
    if(d.mrole==="covering"||note){
     const m=activeMembershipsFor(creatorId).find(x=>x.user_id===d.user_id);
     if(m)await restUpdate('ccm_creator_memberships',m.id,{...(d.mrole==="covering"?{role:'covering',coverage_start:d.coverage_start,coverage_until:d.coverage_until}:{}),...(note?{handover_note:note}:{})});
    }
   }else{
    await restInsert('ccm_creator_memberships',{creator_id:creatorId,user_id:d.user_id,role:d.mrole,handover_note:note,...(d.mrole==="covering"?{coverage_start:d.coverage_start,coverage_until:d.coverage_until}:{})});
   }
   await refreshCore();toast(d.is_primary==="1"?"Primary CCM transferred.":"CCM assigned.");
  });
  const roleSel=document.querySelector('#cm-form select[name="mrole"]');
  if(roleSel)roleSel.addEventListener("change",()=>{const box=document.querySelector('[data-cm-coverage]');if(box)box.hidden=roleSel.value!=="covering"});
 }
 function endForm(creatorId,membershipId){
  const m=memberships.find(x=>x.id===membershipId);if(!m||m.ended_at)return toast("This assignment has already ended.");
  openForm("End assignment · "+staffName(m.user_id),label("Reason for ending *",area("ended_reason","","required"),"full"),async d=>{
   if(!d.ended_reason.trim())return toast("An ending reason is required.");
   await restUpdate('ccm_creator_memberships',membershipId,{ended_at:new Date().toISOString(),ended_reason:d.ended_reason.trim()});
   await refreshCore();toast("Assignment ended and recorded in history.");
  });
 }
 function transferForm(creatorId){
  const c=creator(creatorId);
  const currentPrimary=activeMembershipsFor(creatorId).find(m=>m.is_primary);
  const candidates=staff.filter(s=>s.enabled&&s.user_id!==currentPrimary?.user_id&&!activeMembershipsFor(creatorId).some(m=>m.user_id===s.user_id));
  if(!candidates.length)return toast("No other enabled staff member can receive the primary role.");
  openForm("Transfer primary CCM · "+c.display_name,
   (currentPrimary?'<div class="note">Current primary: <strong>'+esc(staffName(currentPrimary.user_id))+'</strong>. They keep a secondary assignment unless you choose to end it.</div>':"")+
   label("New primary CCM",'<select name="user_id" required>'+candidates.map(s=>'<option value="'+s.user_id+'">'+esc(s.display_name||s.user_id.slice(0,8))+' · '+esc(s.role)+'</option>').join("")+'</select>')+label("Previous primary",'<select name="end_previous"><option value="">Keep as secondary</option><option value="1">End their assignment</option></select>')+(currentPrimary?label("Confirm transfer",' <input type="checkbox" name="confirm" required> I confirm the primary CCM change.','full'):""),
  async d=>{
   if(!currentPrimary&&!confirm("Appoint "+staffName(d.user_id)+" as the first primary CCM for "+c.display_name+"?"))return;
   await rpc('transfer_primary_ccm',{p_creator_id:creatorId,p_new_user_id:d.user_id,p_end_previous:d.end_previous==="1",p_expected_current_primary:currentPrimary?.user_id||null});
   await refreshCore();toast("Primary CCM transferred.");
  });
 }
 function editMapping(accountId,correctMode){
  const a=accounts.find(x=>x.id===accountId);
  if(!a)return toast("This account could not be found. Refresh the page.");
  const activeCreators=creators.filter(c=>!c.archived_at&&c.status==="active");
  const reassign=Boolean(a.creator_id);
  const primaryElsewhere=activeCreators.filter(c=>c.id!==a.creator_id);
  const body=
   (reassign?'<div class="note warning">This account is currently assigned to <strong>'+esc(cname(a.creator_id))+'</strong>.'+(a.mapping_role?' Classification: <strong>'+esc(a.mapping_role)+'</strong>.':"")+' Any change requires your explicit confirmation and a reason, and is recorded in the audit trail.</div>':"")+
   label("Assigned creator",select("creator_id",[{value:"",label:"— Unassigned —"},...activeCreators.map(c=>({value:c.id,label:c.display_name}))],a.creator_id||""))+
   label("Classification",select("mapping_role",[{value:"",label:"No classification"},{value:"primary",label:"Primary account for this platform"},{value:"secondary",label:"Secondary account"}],a.mapping_role||""))+
   label("Current handle (correction)",input("current_handle",a.current_handle||""))+
   label("Profile URL",input("profile_url",a.profile_url||"","url"))+
   label("Account status",select("account_status",accountStatuses,a.account_status))+
   label("Reason for this mapping decision *",area("reason","","required"),"full")+
   label("Confirm",'<input type="checkbox" name="confirm_mapping" required> I confirm the mapping decision above.','full');
  openForm(reassign?"Correct assignment · "+a.handle:"Edit mapping · "+a.handle,body,async d=>{
   if(!d.reason.trim())return toast("A reason is required for every mapping decision.");
   if(!d.confirm_mapping)return toast("Explicit confirmation is required for every mapping decision.");
   if(d.profile_url&&!safe(d.profile_url))return toast("Profile URL must be a valid http(s) address.");
   const target=d.creator_id||null,role=d.mapping_role||null;
   if(role==="primary"&&!target)return toast("Choose a creator before marking an account primary.");
   try{
    if(target!==(a.creator_id||null)){
     if(target&&a.creator_id)await socialMappingCommand(a.id,a.health_version,"reassign",target,true,d.reason.trim());
     else if(target)await socialMappingCommand(a.id,a.health_version,"assign",target,true,d.reason.trim());
     else await socialMappingCommand(a.id,a.health_version,"unassign",null,true,d.reason.trim());
    }
    const after=accounts.find(x=>x.id===accountId)||a;
    const fresh=after.health_version;
    if(role!==(a.mapping_role||null)){
     if(role==="primary")await socialMappingCommand(a.id,fresh,"set_primary",null,true,d.reason.trim());
     else if(role==="secondary"&&a.mapping_role==="primary")await socialMappingCommand(a.id,fresh,"unset_primary",null,true,d.reason.trim());
     // plain 'secondary' with no prior primary does not need the guard: direct column write is blocked,
     // so a secondary selection on an unmapped account travels with the assign/reassign above.
    }
   }catch(e){return toast(friendlyError(e))}
   const patch={current_handle:d.current_handle.trim()||null,profile_url:d.profile_url.trim()||null,account_status:d.account_status};
   try{await restUpdate('ccm_social_accounts',accountId,patch)}catch(e){return toast(friendlyError(e))}
   await refreshCore();toast("Mapping saved.");
  });
 }
 function iwPanel(id){
  const rows=iwFor(id);
  let h='<section class="panel"><h2>Linked Infloww accounts</h2>';
  if(iwAccountsError)h+='<div class="note warning"><strong>Infloww accounts could not be read.</strong><p>'+esc(iwAccountsError)+'</p></div>';
  else if(!rows.length)h+='<p class="muted">No Infloww accounts are linked to this creator yet. Administrators link accounts through the reviewed Infloww Creator Import.</p>';
  else{
   h+=table(["Type","Name","Username","External ID","Status","Last verified",""],rows.map(a=>'<tr><td>'+esc(a.account_type)+'</td><td>'+esc(a.source_name||"—")+'</td><td>'+esc(a.source_username||"—")+'</td><td><code>'+esc(a.external_account_id)+'</code></td><td>'+(a.archived_at?'<span class="badge gray">Archived '+dayOnly(a.archived_at)+'</span>':'<span class="badge green">Active</span>')+'</td><td>'+dayOnly(a.last_verified_at)+'</td><td class="si-actions">'+(isAdmin()?iwActions(a):"")+'</td></tr>'));
  }
  return h+'</section>';
 }
 function iwActions(a){
  return button('Classify','data-cm-iw="classify|'+a.id+'|'+a.version+'|'+a.creator_id+'"',"small")+
   (a.archived_at?button("Restore",'data-cm-iw="restore|'+a.id+'|'+a.version+'|'+a.creator_id+'"',"small"):button("Archive",'data-cm-iw="archive|'+a.id+'|'+a.version+'|'+a.creator_id+'"',"small"))+
   button("Reassign",'data-cm-iw="reassign|'+a.id+'|'+a.version+'|'+a.creator_id+'"',"small");
 }
 function iwCommandForm(action,accountId,expectedVersion,expectedCreator){
  const a=iwAccounts.find(x=>x.id===accountId);if(!a)return toast("This Infloww account could not be found. Refresh the page.");
  if(action==="classify"){
   const current=IW_TYPES.find(x=>x[0]===a.account_type)?.[1]||a.account_type;
   openForm("Change classification · "+a.external_account_id,
    label("Current classification",'<div class="note">'+esc(current)+'</div>')+label("New classification",'<select name="account_type">'+IW_TYPES.filter(x=>x[0]!==a.account_type).map(x=>'<option value="'+x[0]+'">'+x[1]+'</option>').join("")+'</select>')+label("Reason *",area("reason","","required"),"full"),
    async d=>{if(!d.reason.trim())return toast("A reason is required.");await inflowwAccountCommand(a.id,a.version,a.creator_id,"classify",{account_type:d.account_type,reason:d.reason.trim()});await refreshData();toast("Classification updated.")});
   return;
  }
  if(action==="reassign"){
   const candidates=creators.filter(c=>c.id!==a.creator_id&&!c.archived_at&&c.status==="active");
   if(!candidates.length)return toast("No other active creator can receive this account.");
   openForm("Reassign Infloww account · "+a.external_account_id,
    '<div class="note warning">This account is linked to <strong>'+esc(cname(a.creator_id))+'</strong>. Reassignment moves it to another creator and is recorded in the audit trail.</div>'+
    label("New creator",'<select name="creator_id" required>'+candidates.map(c=>'<option value="'+c.id+'">'+esc(c.display_name)+'</option>').join("")+'</select>')+
    label("Type the destination creator's name to confirm *",input("confirm_name","","text","required placeholder='Type the creator name exactly'"),"full")+
    label("Reason *",area("reason","","required"),"full"),
    async d=>{
     const dest=creator(d.creator_id);
     if(!dest||d.confirm_name.trim().toLowerCase()!==dest.display_name.trim().toLowerCase())return toast("Type the destination creator's name exactly to confirm.");
     if(!d.reason.trim())return toast("A reason is required.");
     await inflowwAccountCommand(a.id,a.version,a.creator_id,"reassign",{creator_id:d.creator_id,confirmed:true,reason:d.reason.trim()});
     await refreshData();toast("Account reassigned.");
    });
   return;
  }
  const archiving=action==="archive";
  openForm(archiving?"Archive Infloww account":"Restore Infloww account",label("Reason *",area("reason","","required"),"full"),async d=>{
   if(!d.reason.trim())return toast("A reason is required.");
   await inflowwAccountCommand(a.id,a.version,a.creator_id,action,{reason:d.reason.trim()});
   await refreshData();toast(archiving?"Account archived.":"Account restored.");
  });
 }
 function pageRowsIds(){
  const queues=queuesFor();
  const queue=QUEUE_LABELS[mappingFilter.queue]?mappingFilter.queue:"suggested";
  const entries=queues[queue].filter(e=>{
   const a=e.account;
   if(mappingFilter.platform&&a.platform!==mappingFilter.platform)return false;
   if(mappingFilter.status&&a.account_status!==mappingFilter.status)return false;
   const q=mappingFilter.q.toLowerCase();
   return !q||[a.handle,a.current_handle,a.external_id,a.source_profile_name,a.creator_id?cname(a.creator_id):"",e.suggestion?e.suggestion.creatorName:""].join(" ").toLowerCase().includes(q);
  });
  const totalPages=Math.max(1,Math.ceil(entries.length/MAPPING_PAGE_SIZE));
  const page=Math.min(mappingPage,totalPages-1);
  return entries.slice(page*MAPPING_PAGE_SIZE,(page+1)*MAPPING_PAGE_SIZE).map(e=>e.account.id);
 }
 function approveSuggestions(){
  if(!selected.size)return toast("Select at least one account first.");
  const ids=[...selected].map(id=>accounts.find(a=>a.id===id)).filter(Boolean);
  const eligible=ids.filter(a=>{const s=suggestForAccount(a,creators,rejections);return !a.creator_id&&s&&s.confidence!=="low"});
  if(!eligible.length)return toast("None of the selected accounts has a high or medium confidence suggestion. Review ambiguous matches individually.");
  confirmState={ids:eligible.map(a=>a.id)};
  const body='<p><strong>'+eligible.length+'</strong> account(s) will be assigned to the creator suggested for that individual account.</p>'+
   '<label class="check full"><input type="checkbox" name="confirm_assign" required> I confirm these suggested creator mappings.</label>'+
   '<label class="full">Reason for these mapping decisions *<textarea name="reason" required maxlength="4000" placeholder="Recorded with the audit trail"></textarea></label>'+
   '<div class="bulk-review"><table><thead><tr><th>Account</th><th>Platform</th><th>Suggested creator</th><th>Match</th></tr></thead><tbody>'+eligible.map(a=>{const s=suggestForAccount(a,creators,rejections);return '<tr><td>'+esc(a.handle)+'</td><td>'+esc(a.platform)+'</td><td>'+esc(cname(s.creator))+'</td><td>'+esc(s.confidence)+'</td></tr>'}).join("")+'</tbody></table></div>';
  showModal("Approve suggested mappings",body,button("Cancel",'data-act="close"')+'<button class="primary" data-cm-action="confirm-suggestions">Confirm mappings</button>');
 }
 async function applySuggested(){
  const reason=(document.querySelector('#modal textarea[name="reason"]')||{}).value||"";
  if(!reason.trim())return toast("A reason is required for every mapping decision.");
  const confirmBox=document.querySelector('#modal input[name="confirm_assign"]');
  if(!confirmBox||!confirmBox.checked)return toast("Explicit confirmation is required for every mapping decision.");
  modal.close();
  const outcomes=[];
  for(const id of confirmState.ids){
   const a=accounts.find(x=>x.id===id),s=a&&suggestForAccount(a,creators,rejections);
   if(!a||a.creator_id||!s||s.confidence==="low"){outcomes.push({id,handle:a?.handle||id,ok:false,error:"Suggestion changed — review individually."});continue}
   try{const r=await socialMappingCommand(a.id,a.health_version,"assign",s.creator,true,reason.trim());outcomes.push({id:a.id,handle:a.handle,creator:cname(s.creator),ok:true,result:r})}
   catch(e){outcomes.push({id:a.id,handle:a.handle,ok:false,error:friendlyError(e)})}
  }
  selected.clear();confirmState=null;
  await refreshCore();
  results=outcomes;tab="Account mapping";render();
  const fail=outcomes.filter(o=>!o.ok).length;
  showModal("Mapping results",(fail?'<p class="muted">Failed rows were not changed. They may have been updated while you were reviewing them.</p>':"")+'<p><strong>'+(outcomes.length-fail)+'</strong> succeeded, <strong>'+fail+'</strong> failed.</p><table><thead><tr><th>Account</th><th>Creator</th><th>Outcome</th></tr></thead><tbody>'+outcomes.map(o=>'<tr><td>'+esc(o.handle)+'</td><td>'+esc(o.creator||"—")+'</td><td>'+(o.ok?'<span class="badge green">Assigned</span>':'<span class="badge red">Failed: '+esc(o.error||"")+'</span>')+'</td></tr>').join("")+'</tbody></table>',button("Close",'data-act="close"'));
 }
 function friendlyError(e){
  const msg=e.message||"Operation failed.";
  if(/42501|permission denied|row-level security/i.test(msg))return "Not permitted for your role.";
  if(/Conflict|conflict|changed since it was loaded/i.test(msg))return "Conflict: the account changed meanwhile. Reload and retry — nothing was modified.";
  if(/already mapped|use reassign/i.test(msg))return "This account was assigned by someone else meanwhile. Reload and review it again.";
  if(/inactive or archived/i.test(msg))return "That creator is inactive or archived. Choose an active creator.";
  return msg.slice(0,160);
 }
 function archiveDuplicateForm(a,expectedVersion){
  const siblings=duplicateAccountsFor(a);
  if(a.creator_id)return toast("This account is already mapped. Review the unmapped duplicate instead.");
  if(!siblings.length)return toast("No active duplicate remains for this account. Refresh and retry.");
  const body='<div class="note warning">This archives only the duplicate source row. Historical posts, observations and audit records are kept. The other active rows with the same normalized handle remain available for review.</div>'+table(["Platform","Handle","Imported name","Assigned creator"],siblings.map(x=>'<tr><td>'+esc(x.platform)+'</td><td><code>'+esc(x.handle)+'</code></td><td>'+esc(x.source_profile_name||"—")+'</td><td>'+esc(x.creator_id?cname(x.creator_id):"Unmapped")+'</td></tr>'))+label("Reason for archiving this duplicate *",area("reason","","required maxlength=4000"),"full")+label("Confirm",'<input type="checkbox" name="confirm_archive" required> I confirm this is a duplicate source account and should be archived.',"full");
  openForm("Archive duplicate · "+a.handle,body,async d=>{
   if(!d.reason.trim())return toast("A reason is required.");
   if(!d.confirm_archive)return toast("Explicit confirmation is required.");
   try{await socialMappingCommand(a.id,expectedVersion,"archive_duplicate",null,true,d.reason.trim());await refreshCore();toast("Duplicate archived. Historical records were kept.")}
   catch(e){toast(friendlyError(e))}
  });
 }
 function mappingActionForm(action,accountId,expectedVersion,proposedCreator){
  const a=accounts.find(x=>x.id===accountId);
  if(!a)return toast("This account could not be found. Refresh the page.");
  if(action==="reject")return rejectForm(a,proposedCreator);
  if(action==="archive")return archiveDuplicateForm(a,expectedVersion);
  const activeCreators=creators.filter(c=>!c.archived_at&&c.status==="active");
  const proposed=proposedCreator&&creator(proposedCreator)?creator(proposedCreator):null;
  const needsCreator=["assign","reassign","manual"].includes(action);
  const body=
   '<div class="note">Account <strong>'+esc(a.handle)+'</strong> on '+esc(a.platform)+'.'+(proposed?' Suggested for <strong>'+esc(proposed.display_name)+'</strong>.':"")+'</div>'+
   (needsCreator?label((action==="assign"?"Assign to":"Reassign to")+" *",'<select name="creator_id" required>'+activeCreators.map(c=>'<option value="'+c.id+'" '+(proposedCreator===c.id?"selected":"")+'>'+esc(c.display_name)+'</option>').join("")+'</select>'):"")+
   '<div class="note warning">Mapping a verified account enrols it for API collection eligibility. This decision is recorded with your name and reason.</div>'+
   label("Reason * (required, max 4000 characters)",area("reason","","required maxlength=\"4000\""),"full")+
   label("Confirm",'<input type="checkbox" name="confirm_mapping" required> I confirm this mapping decision.','full');
  openForm({assign:"Assign account",reassign:"Reassign account",unassign:"Unassign account",set_primary:"Mark as primary",unset_primary:"Remove primary",manual:"Review mapping"}[action]||"Mapping decision",body,async d=>{
   if(!d.reason.trim())return toast("A reason is required for every mapping decision.");
   if(!d.confirm_mapping)return toast("Explicit confirmation is required for every mapping decision.");
   try{
    const commandAction=action==="manual"?(a.creator_id?"reassign":"assign"):action;
    await socialMappingCommand(a.id,expectedVersion,commandAction,d.creator_id||proposedCreator||null,true,d.reason.trim());
    await refreshCore();toast("Mapping decision saved.");
   }catch(e){toast(friendlyError(e))}
  });
 }
 function rejectForm(a,proposedCreator){
  openForm("Reject mapping suggestion",
   '<div class="note warning">Rejecting hides the suggestion for account <strong>'+esc(a.handle)+'</strong>'+(proposedCreator&&creator(proposedCreator)?' toward <strong>'+esc(creator(proposedCreator).display_name)+'</strong>':"")+'. The account is never deleted or archived, and you can restore the suggestion later.</div>'+
   label("Proposed creator",'<div class="note">'+esc(proposedCreator&&creator(proposedCreator)?creator(proposedCreator).display_name:"No specific suggestion")+'</div>')+
   label("Rejection reason *",area("reason","","required"),"full"),
  async d=>{
   if(!d.reason.trim())return toast("A rejection reason is required.");
   try{await insertMappingRejection(a.id,proposedCreator||null,d.reason.trim());await refreshCore();toast("Suggestion rejected. It stays hidden after refresh.")}
   catch(e){toast(friendlyError(e))}
  });
 }
 function restoreForm(rejectionId){
  const r=rejections.find(x=>x.id===rejectionId);
  if(!r)return toast("This rejection record could not be found. Refresh the page.");
  openForm("Restore rejected suggestion",
   '<div class="note">Restore the suggestion for account <strong>'+esc(r.account_id)+'</strong>? It returns to the suggestion queues with its original match.</div>'+
   label("Restoration reason *",area("reason","","required"),"full"),
  async d=>{
   if(!d.reason.trim())return toast("A restoration reason is required.");
   try{await restoreMappingRejection(rejectionId);await refreshCore();toast("Suggestion restored.")}
   catch(e){toast(friendlyError(e))}
  });
 }
 function openForm(title,body,onSave){
  showModal(title,'<form id="cm-form" class="fieldgrid">'+body+'</form>',button("Cancel",'data-act="close"')+'<button class="primary" type="submit" form="cm-form">Save</button>');
  document.querySelector("#cm-form").onsubmit=e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));Promise.resolve(onSave(d)).catch(err=>toast(err.message||"Save failed."))};
 }
 document.addEventListener("submit",e=>{
  if(e.target.id==='paste-setup'){e.preventDefault();const f=e.target;inviteToken=inviteRefFromHash(f.elements.link.value);if(!inviteToken){f.querySelector('p').textContent='Paste the complete setup link from your administrator.';return}f.reset();invite={status:'ready'};render();return}
  if(e.target.id==="gate-invite"){e.preventDefault();const f=e.target,d=Object.fromEntries(new FormData(f)),err=f.querySelector("[data-gate-error]");if(d.password!==d.confirm){err.textContent="Passwords do not match.";return}err.textContent="Saving password…";if(f.querySelector('button').disabled)return;f.querySelector('button').disabled=true;acceptInvite(inviteToken).then(()=>setPassword(d.password)).then(async()=>{inviteToken=null;invite={status:"done"};await refreshData();render()}).catch(ex=>{f.querySelector("button").disabled=false;err.textContent=ex.message||"Password could not be saved."});return}
  if(e.target.id!=="gate-login"||mode==="demo")return;
  e.preventDefault();
  const d=new FormData(e.target),err=e.target.querySelector("[data-gate-error]");
  err.textContent="Signing in…";
  login(d.get("email"),d.get("password")).then(async result=>{if(result==="change-password"){invite={status:"ready",temporary:true};render();return}await refreshData();render()}).catch(ex=>{err.textContent=ex.message});
 });
 document.addEventListener("click",e=>{
  const demo=e.target.closest("[data-gate-demo]");
  if(demo){mode="demo";render();return}
  if(e.target.closest("[data-cm-exitdemo]")){mode=null;render();return}
  const el=e.target.closest("[data-cm-tab],[data-cm-action],[data-cm-cfilter],[data-cm-mfilter],[data-cm-select],[data-cm-open],[data-cm-edit],[data-cm-archive],[data-cm-assign],[data-cm-nameassign],[data-cm-roster],[data-cm-editmap],[data-cm-expand],[data-cm-map],[data-cm-end],[data-cm-transfer],[data-cm-staffresend],[data-cm-staffrevoke],[data-cm-staffreinstate],[data-cm-staffrole],[data-cm-iw],[data-cm-queue],[data-cm-mapact],[data-cm-restore],[data-cm-hist]");
  if(!el)return;
  const d=el.dataset;
  if(d.cmAction==='layout'){layout=d.layout==='list'?'list':'grid';try{localStorage.setItem('ccm.creatorLayout.'+currentUserId(),layout)}catch{}render();document.querySelector('.cr-switch [aria-pressed="true"]')?.focus({preventScroll:true});return}
  if(d.cmQueue){mappingFilter.queue=d.cmQueue;mappingPage=0;selected.clear();render();return}
  if(d.cmMapact){const [action,id,ver,proposed]=parseMappingAction(d.cmMapact);mappingActionForm(action,id,Number(ver),proposed||null);return}
  if(d.cmRestore){const [rejectionId]=d.cmRestore.split("|");restoreForm(rejectionId);return}
  if(d.cmHist){histAccountId=d.cmHist;render();profilePpv.mount(expandedCreator);return}
  if(d.cmTab){if(d.cmTab==='Archive'&&!mayArchive())return;tab=d.cmTab;expandedCreator=null;histAccountId=null;profilePpv.resetFor(null);if(tab==='Archive')loadCreatorArchive();else render();return}
  if(d.cmAction==='archive-reload'&&tab==='Archive'){loadCreatorArchive();return}
  if(d.cmSelect!==undefined){d.cmSelect?selected.add(d.cmSelect):selected.delete(d.cmSelect);const counter=document.querySelector(".actions span");if(counter&&document.querySelector("[data-cm-select]")){const q=queuesFor()[mappingFilter.queue]||[];counter.textContent=selected.size+" selected · "+q.length+" in queue · page "+(mappingPage+1)}return}
  if(d.cmOpen||d.cmExpand){const id=d.cmOpen||d.cmExpand;if(creator(id)?.archived_at)return;tab="Creators";histAccountId=null;if(expandedCreator!==id||String(profilePpv.state.creatorId)!==String(id))profilePpv.resetFor(id);expandedCreator=id;render();profilePpv.mount(id);return}
  if(d.cmCfilter!==undefined)return;
  if(d.cmMfilter!==undefined){mappingFilter[d.cmMfilter]=el.value;render();return}
  if(d.cmAction==="signout"){const b=el;b.disabled=true;logout().finally(()=>{disconnect();mode=null;booted=false;loading=false;refreshing=false;creators=[];accounts=[];memberships=[];staff=[];audit=[];iwAccounts=[];iwAccountsError="";nameRoster=[];rosterError="";rejections=[];rejectionsError="";selected.clear();mappingPage=0;expandedCreator=null;profilePpv.resetFor(null);results=null;confirmState=null;staffDir=[];staffError="";document.dispatchEvent(new Event("ccm-signedout"));render()});return}
  if(d.cmAction==="reload"){if(tab==='Creators')refreshHealth();refreshData();return}
  if(d.cmAction==="back"){expandedCreator=null;histAccountId=null;profilePpv.resetFor(null);render();return}
  if(!signedIn())return;
  if(d.cmAction==="staffreload"){resetTeamPanel();loadStaffDir();loadRoster();return}
  if(d.cmAction==="rosterreload"){loadRoster();return}
  if(d.cmAction==="rosteradd"){rosterAddForm();return}
  if(d.cmAction==="invite"){inviteForm();return}
  if(d.cmStaffRole){staffRoleForm(d.cmStaffRole);return}
  if(d.cmStaffResend){const u=staffDir.find(s=>s.email===d.cmStaffResend);if(!u)return;openForm('New setup link','<p>Replace the previous setup link for '+esc(u.email)+'? Send the new link privately.</p>',()=>issueSetup({action:'replace_link',email:u.email,user_id:u.user_id}));return}
  if(d.cmStaffRevoke){const s=staffDir.find(x=>x.user_id===d.cmStaffRevoke);openForm("Revoke access",'<div class="note warning">Revoke access for <strong>'+esc(s?.display_name||s?.email||"this member")+'</strong>? They will immediately lose access to live data.</div>',async()=>{await staffAdmin({action:'revoke',user_id:d.cmStaffRevoke});await loadStaffDir();toast("Access revoked.")});return}
  if(d.cmStaffReinstate){openForm("Reinstate staff member",label("Role",select("role",["admin","management","ccm","department"],(staffDir.find(x=>x.user_id===d.cmStaffReinstate)?.role)||"ccm")),async d2=>{await staffAdmin({action:'update',user_id:d.cmStaffReinstate,role:d2.role,});await staffAdmin({action:'reinstate',user_id:d.cmStaffReinstate});await loadStaffDir();toast("Access reinstated.")});return}
  if(d.cmAction==="newcreator"){creatorForm();return}
  if(d.cmEdit){creatorForm(d.cmEdit);return}
  if(d.cmArchive){archiveCreator(d.cmArchive);return}
  if(d.cmAssign){assignForm(d.cmAssign);return}
  if(d.cmNameassign){nameAssignForm(d.cmNameassign);return}
  if(d.cmRoster){const [action,nameId]=d.cmRoster.split("|");rosterActionForm(action,nameId);return}
  if(d.cmEnd){endForm(d.cmCreator,d.cmEnd);return}
  if(d.cmTransfer){transferForm(d.cmTransfer);return}
  if(d.cmEditmap){editMapping(d.cmEditmap,Boolean(d.cmCorrect));return}
  if(d.cmIw){const [action,id,ver,cr]=d.cmIw.split("|");iwCommandForm(action,id,Number(ver),cr);return}
  if(d.cmMap){tab="Account mapping";mappingFilter.q=creator(d.cmMap)?.display_name||"";render();return}
  if(d.cmAction==="prevpage"){if(mappingPage>0){mappingPage--;render()}return}
  if(d.cmAction==="nextpage"){const queues=queuesFor();const queue=QUEUE_LABELS[mappingFilter.queue]?mappingFilter.queue:"suggested";const n=queues[queue].length;if((mappingPage+1)*MAPPING_PAGE_SIZE<n){mappingPage++;render()}return}
  if(d.cmAction==="selectall"){queuesFor().suggested.forEach(e=>selected.add(e.account.id));render();return}
  if(d.cmAction==="selectpage"){pageRowsIds().forEach(id=>selected.add(id));render();return}
  if(d.cmAction==="clearsel"){selected.clear();render();return}
  if(d.cmAction==="approve-suggestions"){approveSuggestions();return}
  if(d.cmAction==="confirm-suggestions"){applySuggested();return}
 });
 document.addEventListener('input',e=>{
  const field=e.target;if(field.dataset.cmCfilter!=='q'||e.isComposing)return;
  const start=field.selectionStart,end=field.selectionEnd;creatorFilter.q=field.value;render();
  const replacement=document.querySelector('[data-cm-cfilter="q"]');if(replacement){replacement.focus({preventScroll:true});replacement.setSelectionRange(start,end)}
 });
 document.addEventListener('change',e=>{
  const key=e.target.dataset.cmCfilter;if(!['q','status','archive','health'].includes(key)||creatorFilter[key]===e.target.value)return;
  creatorFilter[key]=e.target.value;render();
 });
 document.addEventListener('ccm-team-updated',()=>{if(!signedIn()||!isAdmin()||!booted)return;profilePpv.resetFor(null);refreshCore()});
 return {view,ticketView,healthReady(){
  const input=document.querySelector('[data-cm-cfilter="q"]'),focused=input&&input===document.activeElement;
  const caret=focused?[input.selectionStart,input.selectionEnd]:null;
  render();
  if(focused){const replacement=document.querySelector('[data-cm-cfilter="q"]');if(replacement){replacement.focus({preventScroll:true});replacement.setSelectionRange(...caret)}}
 },isDemo:()=>mode==="demo",exitDemo(){mode=null;render()},profilePpv};
}
