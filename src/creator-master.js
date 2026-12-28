import {configured,signedIn,currentRole,currentUserId,login,logout,disconnect,acceptInvite,inviteRefFromHash,clearInviteRef,setPassword,staffAdmin,loadStaffDirectory,loadMasterCreators,loadMembershipRecords,loadMappingAccounts,loadAuditEvents,restInsert,restUpdate,rpc,loadInflowwAccounts,inflowwAccountCommand} from './supabase-historical.js';
import {config} from './supabase-config.js';
/* Live Creator Master Database module. Fictional demo data lives only in the existing prototype screens and never mixes with these records. */
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=v=>v==null||v===""?"—":new Date(v).toLocaleString("en-GB",{day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"});
const dayOnly=v=>v==null||v===""?"—":new Date(v).toLocaleDateString("en-GB",{day:"2-digit",month:"short",year:"numeric"});
const safe=v=>{try{let u=new URL(v);return /^https?:$/.test(u.protocol)&&!u.username&&!u.password?u.href:""}catch{return ""}};
const creatorStatuses=["active","inactive","departed"];
const accountStatuses=["unverified","active","restricted","not_working","deleted"];
const accountStatusLabels={unverified:"Unverified",active:"Active",restricted:"Restricted",not_working:"Not working",deleted:"Deleted"};
export function createCreatorMaster({render,head,button,kpi,table,toast,showModal,modal,label,input,area,select,btn}){
 let booted=false,mode=null,staff=[],creators=[],memberships=[],accounts=[],audit=[],directoryError="",loading=false;
 let iwAccounts=[],iwAccountsError="";
 let tab="Creators",creatorFilter={q:"",status:"",archive:"active"},mappingFilter={q:"",platform:"",status:"",mapped:"unmapped",includeMapped:false},selected=new Set(),confirmState=null,results=null,expandedCreator=null;
 let mappingPage=0;const MAPPING_PAGE_SIZE=100;
 let invite=null,staffDir=[],staffError="",staffBusy=false;
 const production=Boolean(config.production);
 const inviteToken=inviteRefFromHash();
 if(inviteToken){clearInviteRef();invite={status:"working"};acceptInvite(inviteToken).then(()=>{invite={status:"ready"};render()}).catch(e=>{invite={status:"error",message:e.message};render()})}
 const isAdmin=()=>currentRole()==="admin";
 const roleLabel=()=>({admin:"Administrator",management:"Management",ccm:"CCM"})[currentRole()]||"Staff";
 const creator=id=>creators.find(c=>c.id===id);
 const cname=id=>creator(id)?.display_name||"—";
 const membershipsFor=id=>memberships.filter(m=>m.creator_id===id);
 const activeMembershipsFor=id=>membershipsFor(id).filter(m=>!m.ended_at);
 const accountsFor=id=>accounts.filter(a=>a.creator_id===id);
 const iwFor=id=>iwAccounts.filter(a=>a.creator_id===id);
 const IW_TYPES=[['main','Main'],['free','Free'],['oftv','OFTV'],['vip','VIP'],['other','Other'],['unclassified','Unclassified']];
 const unmapped=()=>accounts.filter(a=>!a.creator_id);
 const staffName=uid=>staff.find(s=>s.user_id===uid)?.display_name||"Staff member";
 function filterCreators(){
  const q=creatorFilter.q.toLowerCase();
  return creators.filter(c=>{
   if(creatorFilter.status&&c.status!==creatorFilter.status)return false;
   const archived=Boolean(c.archived_at);
   if(creatorFilter.archive==="active"&&archived)return false;
   if(creatorFilter.archive==="archived"&&!archived)return false;
   return !q||[c.display_name,c.fin_creator_id,c.infloww_creator_id].join(" ").toLowerCase().includes(q);
  });
 }
 function suggestion(account){
  if(account.creator_id)return null;
  const source=(account.source_profile_name||"").toLowerCase().trim();
  if(!source||source.length<3)return null;
  const exact=creators.find(c=>c.display_name.toLowerCase()===source);
  if(exact)return {creator:exact.id,kind:"exact"};
  const partial=creators.find(c=>c.display_name.toLowerCase().includes(source)||source.includes(c.display_name.toLowerCase()));
  return partial?{creator:partial.id,kind:"similar"}:null;
 }
 function mappedFilter(a){
  if(mappingFilter.mapped==="unmapped")return !a.creator_id;
  if(mappingFilter.mapped==="mapped")return Boolean(a.creator_id);
  return true;
 }
 function filterAccounts(){
  const q=mappingFilter.q.toLowerCase();
  return accounts.filter(a=>{
   if(!mappedFilter(a))return false;
   if(!mappingFilter.includeMapped&&a.creator_id)return false;
   if(mappingFilter.platform&&a.platform!==mappingFilter.platform)return false;
   if(mappingFilter.status&&a.account_status!==mappingFilter.status)return false;
   const archived=Boolean(a.archived_at);
   if(creatorFilter.archive==="active"&&archived)return false;
   return !q||[a.handle,a.current_handle,a.external_id,a.source_profile_name,cname(a.creator_id),a.platform].join(" ").toLowerCase().includes(q);
  });
 }
 function statusPill(s){const cls={active:"green",inactive:"amber",departed:"gray"}[s]||"";return '<span class="badge '+cls+'">'+esc(s)+'</span>'}
 function accPill(s){const cls={active:"green",unverified:"amber",restricted:"amber",not_working:"red",deleted:"gray"}[s]||"gray";return '<span class="badge '+cls+'">'+esc(accountStatusLabels[s]||s)+'</span>'}
 function gate(){
  if(invite?.status==="working")return '<div class="gate"><div class="gate-card"><div class="logo">LM</div><h1>Staff invitation</h1><p class="muted">Validating your invitation link…</p></div></div>';
  if(invite?.status==="ready")return '<div class="gate"><div class="gate-card"><div class="logo">LM</div><h1>Set your password</h1><p class="muted">Welcome to the team. Choose a password for your staff account — there is no default password.</p><form id="gate-invite"><label>New password<input type="password" name="password" required minlength="8" autocomplete="new-password"></label><label>Confirm password<input type="password" name="confirm" required minlength="8" autocomplete="new-password"></label><div class="actions"><button class="primary" type="submit">Save and continue</button></div><p class="gate-error" data-gate-error></p></form></div></div>';
  const notice=invite?.status==="error"?invite.message:directoryError;
  return '<div class="gate"><div class="gate-card"><div class="logo">LM</div><h1>CCM Operations Hub</h1><p class="muted">Sign in with your approved staff account to use the live Creator Master Database. Fictional demo data is never shown or mixed with live records.</p>'+(notice?'<div class="note warning">'+esc(notice)+'</div>':"")+'<form id="gate-login"><label>Email<input type="email" name="email" required autocomplete="username"></label><label>Password<input type="password" name="password" required autocomplete="current-password"></label><div class="actions"><button class="primary" type="submit">Sign in</button></div><p class="gate-error" data-gate-error></p></form>'+(production?"":'<button class="ghost" data-gate-demo>Continue in Demo Mode (fictional data)</button>')+'</div></div>';
 }
 function view(){
  if(!booted&&signedIn())boot();
  if(mode==="demo")return "";
  if(!signedIn())return gate();
  return viewLive();
 }
 function viewLive(){
  if(loading)return head("Creator Master Database","Loading live records…")+'<div class="pane">Loading…</div>';
  if(directoryError)return head("Creator Master Database","Live data unavailable")+'<div class="note warning"><strong>Live data could not be loaded.</strong><p>'+esc(directoryError)+'</p></div><button data-cm-action="reload">Retry</button>';
  const tabs=["Creators","Account mapping","My portfolio","Audit history"].filter(t=>t!=="My portfolio"||currentRole()==="ccm");
  if(isAdmin())tabs.push("Staff");
  if(!tabs.includes(tab))tab=tabs[0];
  let h=head("Creator Master Database","Live Supabase records · "+roleLabel()+" view",button("Sign out",'data-cm-action="signout"'));
  h+='<div class="tabs">'+tabs.map(t=>button(t,'data-cm-tab="'+t+'" aria-pressed="'+(tab===t)+'"',tab===t?"active":"")).join("")+'</div>';
  if(tab==="Creators")return h+creatorsView();
  if(tab==="Account mapping")return h+mappingView();
  if(tab==="My portfolio")return h+portfolioView();
  if(tab==="Staff")return h+staffView();
  return h+auditView();
 }
 function creatorsView(){
  const rows=filterCreators();
  let h='<div class="pane"><div class="filters"><label>Find<input data-cm-cfilter="q" value="'+esc(creatorFilter.q)+'" placeholder="Name or ID"></label><label>Status<select data-cm-cfilter="status">'+["","active","inactive","departed"].map(s=>'<option value="'+esc(s)+'" '+(creatorFilter.status===s?"selected":"")+'>'+esc(s||"All statuses")+'</option>').join("")+'</select></label><label>Archived<select data-cm-cfilter="archive"><option value="active" '+(creatorFilter.archive==="active"?"selected":"")+'>Not archived</option><option value="archived" '+(creatorFilter.archive==="archived"?"selected":"")+'>Archived only</option><option value="all" '+(creatorFilter.archive==="all"?"selected":"")+'>All</option></select></label>'+(isAdmin()?button("＋ New creator",'data-cm-action="newcreator"',"primary"):"")+'</div></div>';
  h+='<div class="kpis">'+kpi("Creators shown",rows.length,creators.length+" total in live database")+kpi("Mapped accounts",accounts.filter(a=>a.creator_id).length,"of "+accounts.length+" source accounts")+kpi("Unmapped",unmapped().length,"Awaiting review")+'</div>';
  if(!rows.length)return h+'<div class="pane">No creators match. '+(creators.length?"Adjust the filters.":"Create the first creator record.")+'</div>';
  return h+table(["Creator","Status","FIN ID","Infloww ID","CCMs","Accounts",""],rows.map(c=>{
   const ms=activeMembershipsFor(c.id);
   return '<tr data-cm-expand="'+c.id+'"><td><strong>'+esc(c.display_name)+'</strong>'+(c.archived_at?' <span class="badge gray">Archived '+dayOnly(c.archived_at)+'</span>':"")+'</td><td>'+statusPill(c.status)+'</td><td>'+esc(c.fin_creator_id||"—")+'</td><td>'+esc(c.infloww_creator_id||"—")+'</td><td>'+esc(ms.map(m=>staffName(m.user_id)+(m.is_primary?" (primary)":"")).join(", ")||"—")+'</td><td>'+accountsFor(c.id).length+'</td><td class="si-actions">'+button("Open profile",'data-cm-open="'+c.id+'"',"small")+'</td></tr>';
  }));
 }
 function creatorProfile(id){
  const c=creator(id);if(!c)return creatorsView();
  const ms=membershipsFor(id),acs=accountsFor(id),events=audit.filter(e=>e.entity_type==='creator'&&e.entity_id===id||e.entity_type==='membership'&&JSON.stringify(e.detail||{}).creator_id===id||e.entity_type==='account'&&acs.some(a=>a.id===e.entity_id));
  expandedCreator=id;
  let h=head(c.display_name,[c.status,"FIN "+(c.fin_creator_id||"—"),"Infloww "+(c.infloww_creator_id||"—")].join(" · "),button("Back to creators",'data-cm-action="back"'));
  h+='<div class="kpis">'+kpi("Status",c.status,"Archived: "+(c.archived_at?dayOnly(c.archived_at):"no"))+kpi("Assigned CCMs",ms.filter(m=>!m.ended_at).length,ms.filter(m=>m.is_primary&&!m.ended_at).length+" primary")+kpi("Mapped accounts",acs.length,acs.filter(a=>!a.archived_at).length+" not archived")+'</div>';
  if(isAdmin())h+='<div class="actions">'+button("Edit creator",'data-cm-edit="'+c.id+'"')+button(c.archived_at?"Restore":"Archive",'data-cm-archive="'+c.id+'"')+(c.archived_at?"":button("Assign CCM",'data-cm-assign="'+c.id+'"')+button("Transfer primary",'data-cm-transfer="'+c.id+'"')+button("Map accounts",'data-cm-map="'+c.id+'"'))+'</div>';
  h+='<div class="split"><section class="panel"><h2>CCM assignments</h2>'+(ms.length?table(["CCM","Role","Primary","Assigned","Coverage","Ended","Reason",""],ms.map(m=>'<tr><td>'+esc(staffName(m.user_id))+'</td><td>'+esc(m.role)+'</td><td>'+(m.is_primary?"Yes":"")+'</td><td>'+dayOnly(m.assigned_at)+'</td><td>'+(m.role==='covering'?dayOnly(m.coverage_start)+" – "+dayOnly(m.coverage_until):"—")+'</td><td>'+(m.ended_at?dayOnly(m.ended_at):"Active")+'</td><td>'+esc(m.ended_reason||(m.handover_note?"Note: "+m.handover_note:"—"))+'</td><td class="si-actions">'+(isAdmin()&&!m.ended_at?button("End",'data-cm-end="'+m.id+'" data-cm-creator="'+c.id+'"',"small"):"")+'</td></tr>')):'<p class="muted">No CCM assignments.</p>')+'</section>';
  h+='<section class="panel"><h2>Mapped social accounts</h2>'+(acs.length?table(["Platform","Handle (current)","Status","Verified"],acs.map(a=>{const u=safe(a.profile_url);return '<tr><td>'+esc(a.platform)+'</td><td>'+(u?'<a href="'+esc(u)+'" target="_blank" rel="noopener noreferrer">'+esc(a.current_handle||a.handle)+'</a>':esc(a.current_handle||a.handle))+'</td><td>'+accPill(a.account_status)+'</td><td>'+dayOnly(a.mapping_verified_at)+'</td></tr>'})):'<p class="muted">No accounts mapped.</p>')+'</section></div>';
  h+=iwPanel(id);
  h+='<section class="panel"><h2>Audit history (recorded by the database)</h2>'+(events.length?table(["When","Event","Detail"],events.slice(0,50).map(e=>'<tr><td>'+fmt(e.occurred_at)+'</td><td>'+esc(e.event_type)+'</td><td class="audit-detail">'+esc(JSON.stringify(e.detail||{}).slice(0,180))+'</td></tr>')):'<p class="muted">No recorded changes yet.</p>')+'</section>';
  return h;
 }
 function mappingView(){
  const rows=filterAccounts();
  const totalPages=Math.max(1,Math.ceil(rows.length/MAPPING_PAGE_SIZE));
  if(mappingPage>=totalPages)mappingPage=totalPages-1;
  const pageRows=rows.slice(mappingPage*MAPPING_PAGE_SIZE,(mappingPage+1)*MAPPING_PAGE_SIZE);
  const platforms=[...new Set(accounts.map(a=>a.platform))].sort();
  const creatorOpts=creators.map(c=>({value:c.id,label:c.display_name}));
  let h='<div class="pane"><div class="filters"><label>Find<input data-cm-mfilter="q" value="'+esc(mappingFilter.q)+'" placeholder="Handle, ID or creator"></label><label>Platform<select data-cm-mfilter="platform">'+['',...platforms].map(p=>'<option value="'+esc(p)+'" '+(mappingFilter.platform===p?"selected":"")+'>'+esc(p||"All platforms")+'</option>').join("")+'</select></label><label>Status<select data-cm-mfilter="status">'+['',...accountStatuses].map(s=>'<option value="'+esc(s)+'" '+(mappingFilter.status===s?"selected":"")+'>'+esc(s?accountStatusLabels[s]:"All statuses")+'</option>').join("")+'</select></label><label>Mapping<select data-cm-mfilter="mapped"><option value="unmapped" '+(mappingFilter.mapped==="unmapped"?"selected":"")+'>Unmapped only</option><option value="mapped" '+(mappingFilter.mapped==="mapped"?"selected":"")+'>Mapped only</option><option value="all" '+(mappingFilter.mapped==="all"?"selected":"")+'>All</option></select></label><label class="check"><input type="checkbox" data-cm-mapped-toggle '+(mappingFilter.includeMapped?"checked":"")+'>Include mapped accounts</label></div></div>';
  h+='<div class="pane"><div class="actions"><span>'+selected.size+' selected · '+rows.length+' matching · page '+(mappingPage+1)+' of '+totalPages+'</span>'+button("‹ Prev",'data-cm-action="prevpage" '+(mappingPage===0?"disabled":""),"small")+button("Next ›",'data-cm-action="nextpage" '+(mappingPage>=totalPages-1?"disabled":""),"small")+button("Select page",'data-cm-action="selectpage"',"small")+button("Clear selection",'data-cm-action="clearsel"',"small")+(isAdmin()?button("Assign to creator",'data-cm-action="bulkassign"',"primary"):"")+'</div></div>';
  if(!rows.length)return h+'<div class="pane">'+(accounts.length?"No accounts match these filters.":"No social accounts are visible to your role yet.")+'</div>';
  return h+table(["","Platform","Original handle","Current handle","Suggested creator","Assigned creator","Status","Profile",""],pageRows.map(a=>{
   const sug=suggestion(a),u=safe(a.profile_url);
   return '<tr><td><input type="checkbox" data-cm-select="'+a.id+'" '+(selected.has(a.id)?"checked":"")+' aria-label="Select '+esc(a.handle)+'"></td><td>'+esc(a.platform)+'</td><td><code>'+esc(a.handle)+'</code><br><small>Imported: '+esc(a.source_profile_name||"—")+'</small></td><td>'+esc(a.current_handle||"—")+'</td><td>'+(sug?'<span class="badge amber">'+esc(cname(sug.creator))+' · '+sug.kind+'</span>':"")+'</td><td>'+(a.creator_id?esc(cname(a.creator_id)):'<span class="badge gray">Unmapped</span>')+'</td><td>'+accPill(a.account_status)+'</td><td>'+(u?'<a href="'+esc(u)+'" target="_blank" rel="noopener noreferrer">Open</a>':"—")+'</td><td class="si-actions">'+(isAdmin()?button("Edit mapping",'data-cm-editmap="'+a.id+'"',"small")+(a.creator_id?button("Correct assignment",'data-cm-editmap="'+a.id+'" data-cm-correct="1"',"small"):""):"")+'</td></tr>';
  }))+(rows.length>MAPPING_PAGE_SIZE?'<div class="pane"><small class="muted">Showing '+pageRows.length+' of '+rows.length+' matching accounts. Use the pagination buttons; your selection is kept across pages.</small></div>':"");
 }
 function portfolioView(){
  const mine=memberships.filter(m=>!m.ended_at&&(m.role==='ccm'||m.role==='covering')&&(m.role!=='covering'||(m.coverage_start&&m.coverage_until&&new Date(m.coverage_start)<=new Date()&&new Date(m.coverage_until)>new Date()))).map(m=>m.creator_id).filter((v,i,arr)=>arr.indexOf(v)===i);
  const rows=creators.filter(c=>mine.includes(c.id));
  return head("My portfolio","Creators assigned to you · read-only")+'<div class="kpis">'+kpi("Assigned creators",rows.length,"Live assignments")+kpi("Linked accounts",accounts.filter(a=>a.creator_id&&mine.includes(a.creator_id)).length,"Mapped source accounts")+'</div>'+(rows.length?table(["Creator","Status","Accounts"],rows.map(c=>'<tr data-cm-expand="'+c.id+'"><td><strong>'+esc(c.display_name)+'</strong></td><td>'+statusPill(c.status)+'</td><td>'+accountsFor(c.id).length+'</td></tr>')):'<div class="pane">No active assignments yet. An administrator assigns creators to your account.</div>');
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
  let h='<div class="pane"><div class="actions">'+button("Invite staff member",'data-cm-action="invite"',"primary")+button("Refresh",'data-cm-action="staffreload"')+'</div></div>';
  h+='<div class="kpis">'+kpi("Staff members",staffDir.length,staffDir.filter(s=>s.enabled).length+" enabled")+kpi("Pending invitations",staffDir.filter(s=>s.enabled&&s.invite_status==="pending").length,"Awaiting password setup")+kpi("Revoked access",staffDir.filter(s=>!s.enabled).length,"Disabled accounts")+'</div>';
  if(staffBusy&&!staffDir.length)return h+'<div class="pane">Loading staff directory…</div>';
  if(staffError)return h+'<div class="note warning"><strong>Staff directory could not be loaded.</strong><p>'+esc(staffError)+'</p></div><button data-cm-action="staffreload">Retry</button>';
  if(!staffDir.length)return h+'<div class="pane">No staff members yet. Invite the first team member.</div>';
  return h+table(["Name","Email","Role","Status",""],staffDir.map(s=>{
   const status=s.enabled?(s.invite_status==="pending"?'<span class="badge amber">Invite pending</span>':'<span class="badge green">Active</span>'):'<span class="badge gray">Revoked</span>';
   const actions=s.enabled
    ?button("Change role",'data-cm-staffrole="'+s.user_id+'"',"small")+(s.invite_status==="pending"?button("Resend invite",'data-cm-staffresend="'+esc(s.email||"")+'"',"small"):"")+(s.user_id!==currentUserId()?button("Revoke",'data-cm-staffrevoke="'+s.user_id+'"',"small"):"")
    :button("Reinstate",'data-cm-staffreinstate="'+s.user_id+'"',"small");
   return '<tr><td><strong>'+esc(s.display_name||"—")+'</strong></td><td>'+esc(s.email||"—")+'</td><td>'+esc(s.role)+'</td><td>'+status+'</td><td class="si-actions">'+actions+'</td></tr>';
  }));
 }
 function inviteForm(){
  openForm("Invite staff member",label("Email *",input("email","","email","required"))+label("Display name",input("display_name","","text"))+label("Role",select("role",["ccm","management","admin"],"ccm")),async d=>{
   await staffAdmin({action:'invite',email:d.email.trim(),display_name:d.display_name.trim(),role:d.role,app_url:location.origin});
   await loadStaffDir();toast("Invitation sent. The team member sets their own password from the email link.");
  });
 }
 function staffRoleForm(userId){
  const s=staffDir.find(x=>x.user_id===userId);if(!s)return;
  openForm("Change role · "+(s.display_name||s.email||"staff member"),label("Role",select("role",["admin","management","ccm"],s.role)),async d=>{
   await staffAdmin({action:'update',user_id:userId,role:d.role});
   await loadStaffDir();toast("Role updated.");
  });
 }
 function boot(){booted=true;loading=true;render();refreshData(true)}
 async function refreshData(showErrors){
  loading=true;render();
  try{
   if(!staff.length)staff=await loadStaffDirectory();
   const [cs,ms,acs]=await Promise.all([loadMasterCreators(),loadMembershipRecords(),loadMappingAccounts()]);
   creators=cs;memberships=ms;accounts=acs;
   try{audit=await loadAuditEvents()}catch{audit=[]}
   try{iwAccounts=await loadInflowwAccounts();iwAccountsError=""}catch(e){iwAccounts=[];iwAccountsError=e.message||"Infloww accounts could not be read."}
   directoryError="";
  }catch(e){
   const msg=e.message||"";
   directoryError=/42501|permission denied|row-level security/i.test(msg)
    ?"Your role does not have access to these live records. Ask an administrator to review the staff allow-list. ("+msg.slice(0,120)+")"
    :(msg||"Live data could not be loaded.");
  }
  loading=false;render();
 }
 function creatorForm(id){
  const c=id?creator(id):{display_name:"",fin_creator_id:"",infloww_creator_id:"",status:"active"};
  openForm(id?"Edit creator":"New creator",label("Display name *",input("display_name",c.display_name,"text","required"))+label("Status",select("status",creatorStatuses,c.status))+label("FIN creator ID",input("fin_creator_id",c.fin_creator_id||""))+label("Infloww creator ID",input("infloww_creator_id",c.infloww_creator_id||"")),async d=>{
   if(!d.display_name.trim())return toast("Display name is required.");
   const patch={display_name:d.display_name.trim(),status:d.status,fin_creator_id:d.fin_creator_id.trim()||null,infloww_creator_id:d.infloww_creator_id.trim()||null};
   if(id)await restUpdate('ccm_creators',id,patch);else await restInsert('ccm_creators',patch);
   await refreshData();toast(id?"Creator updated.":"Creator created.");
  });
 }
 function archiveCreator(id){
  const c=creator(id);
  openForm(c.archived_at?"Restore creator":"Archive creator",label("Reason / note",area("reason","","required"),"full"),async d=>{
   if(!d.reason.trim())return toast("A reason is required.");
   if(c.archived_at)await restUpdate('ccm_creators',id,{archived_at:null});else await restUpdate('ccm_creators',id,{archived_at:new Date().toISOString()});
   await refreshData();toast(c.archived_at?"Creator restored.":"Creator archived.");
  });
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
   await refreshData();toast(d.is_primary==="1"?"Primary CCM transferred.":"CCM assigned.");
  });
  const roleSel=document.querySelector('#cm-form select[name="mrole"]');
  if(roleSel)roleSel.addEventListener("change",()=>{const box=document.querySelector('[data-cm-coverage]');if(box)box.hidden=roleSel.value!=="covering"});
 }
 function endForm(creatorId,membershipId){
  const m=memberships.find(x=>x.id===membershipId);if(!m||m.ended_at)return toast("This assignment has already ended.");
  openForm("End assignment · "+staffName(m.user_id),label("Reason for ending *",area("ended_reason","","required"),"full"),async d=>{
   if(!d.ended_reason.trim())return toast("An ending reason is required.");
   await restUpdate('ccm_creator_memberships',membershipId,{ended_at:new Date().toISOString(),ended_reason:d.ended_reason.trim()});
   await refreshData();toast("Assignment ended and recorded in history.");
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
   await refreshData();toast("Primary CCM transferred.");
  });
 }
 function editMapping(accountId,correctMode){
  const a=accounts.find(x=>x.id===accountId),creatorOpts=[{value:"",label:"— Unassigned —"},...creators.map(c=>({value:c.id,label:c.display_name}))];
  const reassign=correctMode&&a.creator_id;
  openForm(reassign?"Correct assignment · "+a.handle:"Edit mapping · "+a.handle,
   (reassign?'<div class="note warning">This account is currently assigned to <strong>'+esc(cname(a.creator_id))+'</strong>. Transferring it to another creator requires your explicit confirmation below and will be recorded in the audit trail.</div>':"")+
   label("Assigned creator",select("creator_id",creatorOpts,a.creator_id||""))+label("Current handle (correction)",input("current_handle",a.current_handle||""))+label("Profile URL",input("profile_url",a.profile_url||"","url"))+label("Account status",select("account_status",accountStatuses,a.account_status))+
   (reassign?label("Confirm transfer",' <input type="checkbox" name="confirm_transfer" required> I confirm moving this account from '+esc(cname(a.creator_id))+' to the creator chosen above.',"full"):""),
  async d=>{
   if(d.profile_url&&!safe(d.profile_url))return toast("Profile URL must be a valid http(s) address.");
   const target=d.creator_id||null;
   if(target!==(a.creator_id||null)){
    if(reassign&&!target)return toast("Correcting an assignment requires choosing a different creator. Use Edit mapping to unassign a stale mapping via the confirmation flow.");
    await rpc('reassign_account',{p_account_id:accountId,p_previous_creator_id:a.creator_id||null,p_new_creator_id:target,p_confirmed:Boolean(a.creator_id)});
   }
   const patch={current_handle:d.current_handle.trim()||null,profile_url:d.profile_url.trim()||null,account_status:d.account_status};
   await restUpdate('ccm_social_accounts',accountId,patch);
   await refreshData();toast("Mapping saved.");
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
  const rows=filterAccounts();
  const totalPages=Math.max(1,Math.ceil(rows.length/MAPPING_PAGE_SIZE));
  const page=Math.min(mappingPage,totalPages-1);
  return rows.slice(page*MAPPING_PAGE_SIZE,(page+1)*MAPPING_PAGE_SIZE).map(a=>a.id);
 }
 function bulkAssign(){
  if(!selected.size)return toast("Select at least one account first.");
  const ids=[...selected].map(id=>accounts.find(a=>a.id===id)).filter(Boolean);
  const conflicts=ids.filter(a=>a.creator_id);
  confirmState={ids,target:null,confirmed:false};
  renderConfirm(ids,conflicts);
 }
 function renderConfirm(ids,conflicts){
  const creatorOpts=creators.map(c=>({value:c.id,label:c.display_name}));
  let body='<p><strong>'+ids.length+'</strong> account(s) selected.</p><label>Proposed creator'+select("target",[{value:"",label:"— Choose creator —"},...creatorOpts],"")+'</label>';
  body+='<div class="bulk-review"><table><thead><tr><th>Account</th><th>Platform</th><th>Current creator</th><th>Proposed</th></tr></thead><tbody>'+ids.map(a=>'<tr data-confirm-row="'+a.id+'"><td>'+esc(a.handle)+'</td><td>'+esc(a.platform)+'</td><td>'+(a.creator_id?esc(cname(a.creator_id)):'<span class="badge gray">Unmapped</span>')+'</td><td class="proposed">—</td></tr>').join("")+'</tbody></table></div>';
  if(conflicts.length)body+='<div class="note warning"><strong>'+conflicts.length+' account(s) already mapped.</strong> Transferring them to a different creator requires explicit confirmation below.</div><label class="check full"><input type="checkbox" name="confirm_transfer"> I confirm reassigning the already-mapped account(s) listed above</label>';
  showModal("Bulk assignment confirmation",body,button("Cancel",'data-act="close"')+'<button class="primary" data-cm-action="confirmbulk">Confirm assignment</button>');
  const sel=document.querySelector('#modal select[name="target"]');
  sel.addEventListener("change",()=>{document.querySelectorAll("#modal [data-confirm-row]").forEach(tr=>{tr.querySelector(".proposed").textContent=sel.value?cname(sel.value):"—";tr.classList.toggle("conflict",sel.value&&conflicts.some(c=>c.id===tr.dataset.confirmRow&&cname(c.creator_id)!==cname(sel.value)))})});
 }
 async function applyBulk(target){
  if(!target)return toast("Choose a creator first.");
  const conflicts=confirmState.ids.filter(a=>a.creator_id);
  const transferBox=document.querySelector('#modal input[name="confirm_transfer"]');
  if(conflicts.length&&(!transferBox||!transferBox.checked))return toast("Explicit confirmation is required to reassign already-mapped accounts.");
  modal.close();
  const outcomes=[];
  for(const a of confirmState.ids){
   try{await rpc('reassign_account',{p_account_id:a.id,p_previous_creator_id:a.creator_id||null,p_new_creator_id:target,p_confirmed:Boolean(a.creator_id)});outcomes.push({id:a.id,handle:a.handle,ok:true})}
   catch(e){outcomes.push({id:a.id,handle:a.handle,ok:false,error:friendlyError(e)})}
  }
  selected.clear();confirmState=null;
  await refreshData();
  results=outcomes;tab="Account mapping";render();
  const fail=outcomes.filter(o=>!o.ok).length;
  showModal("Bulk assignment results",(fail?'<p class="muted">Failed rows include any account whose assignment changed while you were reviewing (stale request). Reload the mapping screen and retry the failed rows.</p>':"")+'<p><strong>'+(outcomes.length-fail)+'</strong> succeeded, <strong>'+fail+'</strong> failed.</p><table><thead><tr><th>Account</th><th>Outcome</th></tr></thead><tbody>'+outcomes.map(o=>'<tr><td>'+esc(o.handle)+'</td><td>'+(o.ok?'<span class="badge green">Assigned</span>':'<span class="badge red">Failed: '+esc(o.error||"")+'</span>')+'</td></tr>').join("")+'</tbody></table>',button("Close",'data-act="close"'));
 }
 function friendlyError(e){
  const msg=e.message||"Operation failed.";
  if(/42501|permission denied|row-level security/i.test(msg))return "Not permitted for your role.";
  if(/Conflict|conflict|does not match|changed/i.test(msg))return "Conflict: the assignment changed meanwhile. Reload and retry.";
  return msg.slice(0,160);
 }
 function openForm(title,body,onSave){
  showModal(title,'<form id="cm-form" class="fieldgrid">'+body+'</form>',button("Cancel",'data-act="close"')+'<button class="primary" type="submit" form="cm-form">Save</button>');
  document.querySelector("#cm-form").onsubmit=e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));Promise.resolve(onSave(d)).catch(err=>toast(err.message||"Save failed."))};
 }
 document.addEventListener("submit",e=>{
  if(e.target.id==="gate-invite"){e.preventDefault();const f=e.target,d=Object.fromEntries(new FormData(f)),err=f.querySelector("[data-gate-error]");if(d.password!==d.confirm){err.textContent="Passwords do not match.";return}err.textContent="Saving password…";setPassword(d.password).then(async()=>{invite={status:"done"};await refreshData();render()}).catch(ex=>{err.textContent=ex.message||"Password could not be saved."});return}
  if(e.target.id!=="gate-login"||mode==="demo")return;
  e.preventDefault();
  const d=new FormData(e.target),err=e.target.querySelector("[data-gate-error]");
  err.textContent="Signing in…";
  login(d.get("email"),d.get("password")).then(async()=>{await refreshData();render()}).catch(ex=>{err.textContent=ex.message});
 });
 document.addEventListener("click",e=>{
  const demo=e.target.closest("[data-gate-demo]");
  if(demo){mode="demo";render();return}
  if(e.target.closest("[data-cm-exitdemo]")){mode=null;render();return}
  const el=e.target.closest("[data-cm-tab],[data-cm-action],[data-cm-cfilter],[data-cm-mfilter],[data-cm-select],[data-cm-open],[data-cm-edit],[data-cm-archive],[data-cm-assign],[data-cm-editmap],[data-cm-expand],[data-cm-map],[data-cm-end],[data-cm-transfer],[data-cm-staffresend],[data-cm-staffrevoke],[data-cm-staffreinstate],[data-cm-staffrole],[data-cm-iw]");
  if(!el)return;
  const d=el.dataset;
  if(d.cmTab){tab=d.cmTab;expandedCreator=null;render();return}
  if(d.cmSelect!==undefined){d.cmSelect?selected.add(d.cmSelect):selected.delete(d.cmSelect);const counter=document.querySelector(".actions span");if(counter&&document.querySelector("[data-cm-select]"))counter.textContent=selected.size+" selected · "+filterAccounts().length+" matching · page "+(mappingPage+1);return}
  if(d.cmOpen){const h=creatorProfile(d.cmOpen);document.querySelector(".content").innerHTML=h;return}
  if(d.cmExpand){const h=creatorProfile(d.cmExpand);document.querySelector(".content").innerHTML=h;return}
  if(d.cmCfilter!==undefined){creatorFilter[d.cmCfilter]=el.value;render();return}
  if(d.cmMfilter!==undefined){mappingFilter[d.cmMfilter]=el.value;render();return}
  if(d.cmAction==="signout"){const b=el;b.disabled=true;logout().finally(()=>{disconnect();mode=null;booted=false;loading=false;creators=[];accounts=[];memberships=[];staff=[];audit=[];iwAccounts=[];iwAccountsError="";selected.clear();mappingPage=0;expandedCreator=null;results=null;confirmState=null;staffDir=[];staffError="";document.dispatchEvent(new Event("ccm-signedout"));render()});return}
  if(d.cmAction==="reload"){refreshData();return}
  if(!signedIn())return;
  if(d.cmAction==="staffreload"){loadStaffDir();return}
  if(d.cmAction==="invite"){inviteForm();return}
  if(d.cmStaffRole){staffRoleForm(d.cmStaffRole);return}
  if(d.cmStaffResend){openForm("Resend invitation",'<div class="note">A new invitation email will be sent to <strong>'+esc(d.cmStaffResend)+'</strong>. The link lets them set their own password.</div>',async()=>{await staffAdmin({action:'resend',email:d.cmStaffResend,app_url:location.origin});await loadStaffDir();toast("Invitation resent.")});return}
  if(d.cmStaffRevoke){const s=staffDir.find(x=>x.user_id===d.cmStaffRevoke);openForm("Revoke access",'<div class="note warning">Revoke access for <strong>'+esc(s?.display_name||s?.email||"this member")+'</strong>? They will immediately lose access to live data.</div>',async()=>{await staffAdmin({action:'revoke',user_id:d.cmStaffRevoke});await loadStaffDir();toast("Access revoked.")});return}
  if(d.cmStaffReinstate){openForm("Reinstate staff member",label("Role",select("role",["admin","management","ccm"],(staffDir.find(x=>x.user_id===d.cmStaffReinstate)?.role)||"ccm")),async d2=>{await staffAdmin({action:'update',user_id:d.cmStaffReinstate,role:d2.role,});await staffAdmin({action:'reinstate',user_id:d.cmStaffReinstate});await loadStaffDir();toast("Access reinstated.")});return}
  if(d.cmAction==="newcreator"){creatorForm();return}
  if(d.cmEdit){creatorForm(d.cmEdit);return}
  if(d.cmArchive){archiveCreator(d.cmArchive);return}
  if(d.cmAssign){assignForm(d.cmAssign);return}
  if(d.cmEnd){endForm(d.cmCreator,d.cmEnd);return}
  if(d.cmTransfer){transferForm(d.cmTransfer);return}
  if(d.cmEditmap){editMapping(d.cmEditmap,Boolean(d.cmCorrect));return}
  if(d.cmIw){const [action,id,ver,cr]=d.cmIw.split("|");iwCommandForm(action,id,Number(ver),cr);return}
  if(d.cmMap){tab="Account mapping";mappingFilter.q=creator(d.cmMap)?.display_name||"";render();return}
  if(d.cmAction==="prevpage"){if(mappingPage>0){mappingPage--;render()}return}
  if(d.cmAction==="nextpage"){const rows=filterAccounts();if((mappingPage+1)*MAPPING_PAGE_SIZE<rows.length){mappingPage++;render()}return}
  if(d.cmAction==="selectall"){filterAccounts().forEach(a=>selected.add(a.id));render();return}
  if(d.cmAction==="selectpage"){pageRowsIds().forEach(id=>selected.add(id));render();return}
  if(d.cmAction==="clearsel"){selected.clear();render();return}
  if(d.cmAction==="bulkassign"){bulkAssign();return}
  if(d.cmAction==="confirmbulk"){const target=document.querySelector('#modal select[name="target"]')?.value;applyBulk(target);return}
 });
 document.addEventListener("change",e=>{
  if(e.target.matches("[data-cm-mapped-toggle]")){mappingFilter.includeMapped=e.target.checked;if(!mappingFilter.includeMapped)mappingFilter.mapped="unmapped";selected.clear();render()}
 });
 return {view,isDemo:()=>mode==="demo",exitDemo(){mode=null;render()}};
}
