// Phase 5: live Social Account Health + Tracking Links on top of authenticated RPCs and RLS views.
// Every change flows through ccm_link_command / ccm_link_import_stage / ccm_link_import_review /
// ccm_link_create_ticket. No direct table writes, no service keys, no external provider calls.
// Provider seam: future ScrapeCreators / HikerAPI / Infloww collectors register here; nothing runs yet.
import * as t from './supabase-historical.js';

const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=v=>v?new Date(v).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}):"—";
const hooks={render:null,toast:null,navigate:null};
function R(){if(hooks.render)hooks.render()}
function toast(msg){if(hooks.toast)hooks.toast(msg)}

const HEALTH_BADGE={active:"green",restricted:"amber",unavailable:"amber",broken:"red",suspected_deleted:"red",confirmed_deleted:"red",check_failed:"amber",unknown:""};
const RESULT_LABEL={active:"Active",restricted:"Restricted",unavailable:"Unavailable",broken:"Broken",suspected_deleted:"Suspected deleted",confirmed_deleted:"Confirmed deleted",check_failed:"Check failed",unknown:"Unknown"};
const STALE_DAYS=14;
function staleSince(v){return v?((Date.now()-new Date(v).getTime())/86400000):null}

let state={
 loaded:false,loading:false,error:null,
 accounts:[],links:[],refs:[],queue:[],creators:[],memberships:[],
 filters:{q:"",creator:"",ccm:"",platform:"",health:"",archive:"",mapping:""},
 attFilters:{q:"",creator:"",ccm:"",platform:"",health:"",archive:""},
 linkFilters:{q:"",creator:"",ccm:"",platform:"",health:"",archive:""},
 needsScope:"All",selection:{accounts:new Set(),links:new Set()},
 bulkResults:null,history:{kind:null,id:null,tab:"checks",checks:[],changes:[],loading:false,error:null},
 metrics:{linkId:null,rows:[],from:"",source:"",loading:false,error:null},
 import:{preview:null,sourceName:"",rows:[],staging:false},
 queueFilter:"pending"
};
function nameOf(cid){const c=state.creators.find(x=>x.id===cid);return c?(c.display_name||String(cid).slice(0,8)):String(cid||"—").slice(0,8)}
function ccmOf(cid){const m=state.memberships.find(x=>x.creator_id===cid&&x.is_primary&&x.role==="ccm"&&!x.ended_at);return m?nameOf(m.user_id):"—"}
function genericError(err){
 let m=String(err&&err.message||err||"Request failed");
 if(/Conflict: reload/.test(m))return "Someone updated this record first. Reload and try again — your input is kept.";
 if(/Duplicate platform handle/.test(m))return "Another active account on this platform already uses that handle. Review the mapping first.";
 if(/performance history; archive and create replacement/.test(m))return "This link has performance history, so its URL cannot be replaced. Archive it and create a replacement link instead.";
 if(/Invalid HTTP\(S\) URL/.test(m))return "This is not a valid http(s) URL.";
 if(/Link label required/.test(m))return "A label is required for every link.";
 if(/Administrator confirmation required/.test(m))return "Only an administrator can confirm an account as deleted.";
 if(/Administrator required/.test(m))return "Only administrators can use the import queue.";
 if(/Change reason required|Review reason required|evidence required/.test(m))return "A reason or evidence note is required.";
 if(/Restore requires/.test(m))return "Restore needs an archived record and an active creator.";
 if(/Account must belong/.test(m))return "The chosen account must belong to this active creator.";
 if(/Target creator mismatch/.test(m))return "This ticket must be raised for the record's own creator.";
 if(/row-level security|permission denied|42501|access denied/i.test(m))return "Your role does not allow this action.";
 return "The request could not be completed. Please try again.";
}
function healthBadge(r){const k=HEALTH_BADGE[r]||"";return '<span class="badge '+k+'">'+esc(RESULT_LABEL[r]||r||"Unknown")+'</span>'}
function isStale(r){const d=staleSince(r.last_checked_at);return r.health_result==="unknown"||d===null||d>STALE_DAYS}
function needsAttentionAccount(a){
 return ["broken","suspected_deleted","unavailable","restricted"].includes(a.health_result)||(a.mapping_verified_at==null)||isStale(a);
}
function needsAttentionLink(l){
 return ["broken","suspected_deleted"].includes(l.health_result)||l.account_mapping_state==="mapping_review"||isStale(l);
}
function mappingBadge(v){
 if(v==="linked")return '<span class="badge green">Linked</span>';
 if(v==="mapping_review")return '<span class="badge red">Mapping review</span>';
 if(v==="account_archived")return '<span class="badge amber">Account archived</span>';
 return '<span class="badge">Unlinked</span>';
}
function safeHref(u){return t.linkValidUrl(u)?esc(u):null}

function filteredAccounts(){
 const f=state.attFilters,q=(f.q||"").toLowerCase().trim();
 return state.accounts.filter(a=>{
  if(f.creator&&a.creator_id!==f.creator)return false;
  if(f.platform&&a.platform!==f.platform)return false;
  if(f.health&&a.health_result!==f.health)return false;
  if(f.archive==="archived"&&!a.archived_at)return false;
  if(f.archive==="active"&&a.archived_at)return false;
  if(f.mapping==="unmapped"&&a.mapping_verified_at!=null)return false;
  if(state.needsScope==="My portfolio"&&!myPortfolio().has(a.creator_id))return false;
  return !q||[a.handle,a.current_handle,a.platform,a.source_profile_name,nameOf(a.creator_id),a.health_result].join(" ").toLowerCase().includes(q);
 });
}
function filteredLinks(){
 const f=state.linkFilters,q=(f.q||"").toLowerCase().trim();
 return state.links.filter(l=>{
  if(f.creator&&l.creator_id!==f.creator)return false;
  if(f.platform&&accountPlatform(l.account_id)!==f.platform)return false;
  if(f.health&&l.health_result!==f.health)return false;
  if(f.archive==="archived"&&!l.archived_at)return false;
  if(f.archive==="active"&&l.archived_at)return false;
  if(f.mapping&&l.account_mapping_state!==f.mapping)return false;
  if(state.needsScope==="My portfolio"&&!myPortfolio().has(l.creator_id))return false;
  return !q||[l.url,l.label,l.campaign,nameOf(l.creator_id),l.health_result,l.account_mapping_state].join(" ").toLowerCase().includes(q);
 });
}
function accountPlatform(accountId){const a=state.accounts.find(x=>x.id===accountId);return a?a.platform:""}
function myPortfolio(){
 const uid=t.currentUserId();
 return new Set(state.memberships.filter(m=>m.user_id===uid&&!m.ended_at).map(m=>m.creator_id));
}
function canEditCreator(cid){return t.currentRole()==="admin"||myPortfolio().has(cid)}
function isAdmin(){return t.currentRole()==="admin"}

function countsBy(list,key){const m=new Map();for(const r of list){const k=key(r)||"—";m.set(k,(m.get(k)||0)+1)}return m}
function dashboards(){
 const active=state.accounts.filter(a=>!a.archived_at);
 const byCreator=countsBy(active,a=>a.creator_id),byCcm=countsBy(active,a=>ccmOf(a.creator_id)),byPlatform=countsBy(active,a=>a.platform),byHealth=countsBy(active,a=>a.health_result);
 const cell=(label,n,filter)=>'<button class="listitem drill" data-lh-drill="'+esc(filter)+'" data-lh-value="'+esc(label)+'"><span>'+esc(label)+'</span><strong>'+n+'</strong></button>';
 const block=(title,map,filterKey)=>'<section class="panel"><h2>'+esc(title)+'</h2>'+(map.size?[...map.entries()].sort((a,b)=>b[1]-a[1]).map(([k,n])=>cell(String(k),n,filterKey)).join(""):'<p class="muted">No active accounts yet.</p>')+'</section>';
 return head("Link health dashboard","Counts cover active accounts only; archived accounts keep their history.",btn("Account health",'data-lh-page="accounts',"")+btn("Tracking links",'data-lh-page="links',"primary"))+
  '<div class="grid3">'+block("By creator",byCreator,"creator")+block("By CCM",byCcm,"ccm")+block("By platform",byPlatform,"platform")+'</div>'+
  '<section class="panel" style="margin-top:16px"><h2>Account health results (active accounts)</h2><div class="grid3">'+[...byHealth.entries()].map(([k,n])=>cell(RESULT_LABEL[k]||k,n,"health")).join("")+'</div></section>';
}

function filterBar(f,set,opts){
 return '<div class="kan-filters">'+
  '<input type="search" placeholder="Search…" aria-label="Search" data-lh-filter="'+set+'" data-lh-key="q" value="'+esc(f.q)+'">'+
  '<select data-lh-filter="'+set+'" data-lh-key="creator" aria-label="Filter by creator"><option value="">All creators</option>'+state.creators.map(c=>'<option value="'+esc(c.id)+'" '+(f.creator===c.id?"selected":"")+'>'+esc(c.display_name)+'</option>').join("")+'</select>'+
  '<select data-lh-filter="'+set+'" data-lh-key="platform" aria-label="Filter by platform"><option value="">All platforms</option>'+[...new Set(state.accounts.map(a=>a.platform).filter(Boolean))].map(p=>'<option value="'+esc(p)+'" '+(f.platform===p?"selected":"")+'>'+esc(p)+'</option>').join("")+'</select>'+
  '<select data-lh-filter="'+set+'" data-lh-key="health" aria-label="Filter by health"><option value="">All health</option>'+t.HEALTH_RESULTS.map(h=>'<option value="'+h+'" '+(f.health===h?"selected":"")+'>'+esc(RESULT_LABEL[h])+'</option>').join("")+'</select>'+
  '<select data-lh-filter="'+set+'" data-lh-key="archive" aria-label="Filter by archive state"><option value="">Active + archived</option><option value="active" '+(f.archive==="active"?"selected":"")+'>Active only</option><option value="archived" '+(f.archive==="archived"?"selected":"")+'>Archived only</option></select>'+
  (opts||'')+'<button class="small" data-lh-clear="'+set+'">Clear</button></div>';
}
function bulkBar(kind,filteredRows){
 const sel=kind==="accounts"?state.selection.accounts:state.selection.links;
 const n=sel.size;
 let html='<div class="kan-filters" style="margin-top:8px"><label class="check"><input type="checkbox" data-lh-selall="'+kind+'" '+(n&&n===filteredRows.length?"checked":"")+'><strong>Select all filtered ('+filteredRows.length+')</strong></label>'+
  '<span class="muted">'+n+' selected</span>'+
  '<button class="small" data-lh-export="'+kind+'" '+(filteredRows.length?"":"disabled")+'>Export filtered to CSV</button>'+
  '<button class="small" data-lh-bulkarchive="'+kind+'" '+(n?"":"disabled")+'>Archive selected…</button></div>';
 if(state.bulkResults&&state.bulkResults.kind===kind){
  html+='<div class="note" style="margin:8px 0"><strong>Bulk archive results</strong>'+state.bulkResults.results.map(r=>'<div><span class="badge '+(r.ok?"green":"red")+'">'+(r.ok?"Archived":"Failed")+'</span> '+esc(r.label)+(r.ok?"":" — "+esc(r.error))+'</div>').join("")+'</div>';
 }
 return html;
}
function accountRow(a){
 const sel=state.selection.accounts.has(a.id);
 const url=safeHref(a.profile_url);
 const stale=isStale(a);
 const openRefs=state.refs.filter(r=>r.account_id===a.id).length;
 const canEdit=canEditCreator(a.creator_id);
 return '<tr><td><label class="check"><input type="checkbox" data-lh-sel="accounts" data-lh-id="'+esc(a.id)+'" '+(sel?"checked":"")+'><span></span></label></td>'+
  '<td><strong>'+esc(nameOf(a.creator_id))+'</strong><small>CCM '+esc(ccmOf(a.creator_id))+'</small></td>'+
  '<td>'+esc(a.platform||"—")+'<br><small>'+esc(a.handle||a.source_profile_name||"—")+'</small></td>'+
  '<td>'+(url?'<a href="'+url+'" target="_blank" rel="noreferrer">Open profile</a>':'<span class="muted">No validated URL</span>')+(a.current_handle&&a.current_handle!==a.handle?'<br><small>Current: '+esc(a.current_handle)+'</small>':"")+'</td>'+
  '<td>'+healthBadge(a.health_result)+(stale?'<br><small class="danger">Stale or never checked</small>':'<br><small class="muted">'+fmt(a.last_checked_at)+' · manual</small>')+(a.last_success_at?'<br><small class="muted">Last ok '+fmt(a.last_success_at)+'</small>':"")+'</td>'+
  '<td>'+(a.archived_at?'<span class="badge gray">Archived '+fmt(a.archived_at)+'</span>':'<span class="badge green">Active</span>')+(a.mapping_verified_at?'<br><small class="muted">Mapping verified</small>':'<br><small class="danger">Mapping unreviewed</small>')+'</td>'+
  '<td class="inline">'+btn("History",'data-lh-history="account|'+esc(a.id)+'"',"small")+(!canEdit?"":btn("Check",'data-lh-checkopen="account|'+esc(a.id)+'"',"small"))+(!canEdit?"":btn("Actions",'data-lh-actions="account|'+esc(a.id)+'"',"small"))+((t.currentRole()==="admin"||t.currentRole()==="ccm")?btn("Create ticket",'data-lh-ticket="account|'+esc(a.id)+'"',"small"):"")+(openRefs?'<br><small class="muted">'+openRefs+' linked ticket(s)</small>':"")+'</td></tr>';
}
function linkRow(l){
 const sel=state.selection.links.has(l.id);
 const url=safeHref(l.url);
 const openRefs=state.refs.filter(r=>r.link_id===l.id).length;
 const canEdit=canEditCreator(l.creator_id);
 return '<tr><td><label class="check"><input type="checkbox" data-lh-sel="links" data-lh-id="'+esc(l.id)+'" '+(sel?"checked":"")+'><span></span></label></td>'+
  '<td><strong>'+esc(nameOf(l.creator_id))+'</strong><small>CCM '+esc(ccmOf(l.creator_id))+'</small></td>'+
  '<td>'+(url?'<a href="'+url+'" target="_blank" rel="noreferrer">'+esc(l.label||l.url)+'</a>':esc(l.label||l.url))+(l.campaign?'<br><small>Campaign: '+esc(l.campaign)+'</small>':"")+'</td>'+
  '<td>'+esc(accountPlatform(l.account_id)||"—")+'<br>'+mappingBadge(l.account_mapping_state)+'</td>'+
  '<td>'+healthBadge(l.health_result)+(isStale(l)?'<br><small class="danger">Stale or never checked</small>':'<br><small class="muted">'+fmt(l.last_checked_at)+' · manual</small>')+'</td>'+
  '<td>'+(l.archived_at?'<span class="badge gray">Archived '+fmt(l.archived_at)+'</span>':'<span class="badge green">Active</span>')+'</td>'+
  '<td class="inline">'+btn("History",'data-lh-history="link|'+esc(l.id)+'"',"small")+(!canEdit?"":btn("Check",'data-lh-checkopen="link|'+esc(l.id)+'"',"small"))+(!canEdit?"":btn("Actions",'data-lh-actions="link|'+esc(l.id)+'"',"small"))+(!canEdit?"":btn("Metrics",'data-lh-metrics="'+esc(l.id)+'"',"small"))+((t.currentRole()==="admin"||t.currentRole()==="ccm")?btn("Create ticket",'data-lh-ticket="link|'+esc(l.id)+'"',"small"):"")+(openRefs?'<br><small class="muted">'+openRefs+' linked ticket(s)</small>':"")+'</td></tr>';
}
function accountsPage(){
 if(state.loading&&!state.loaded)return head("Social account health","Loading live records.")+'<div class="empty">Loading…</div>';
 if(state.error&&!state.loaded)return head("Social account health","Live data could not be loaded.",btn("Retry",'data-lh-retry',"primary"))+'<div class="empty">'+esc(state.error)+'<br><small class="muted">No fictional data is shown instead.</small></div>';
 if(!t.signedIn())return head("Social account health","Staff sign-in required.")+'<div class="empty">Sign in to view live account health. No fictional records are shown here.</div>';
 if(!state.accounts.length)return head("Social account health","Live accounts from the reviewed mapping workflow.",btn("Refresh",'data-lh-retry',"primary"))+'<div class="empty">No accounts are visible to your role yet.</div>';
 const rows=filteredAccounts();
 return head("Social account health","Live records · health is manual-entry until provider checks are connected.")+
  '<span id="lh-counts">'+countsLine(rows.length,state.accounts.length)+'</span>'+filterBar(state.attFilters,"att")+
  bulkBar("accounts",rows)+
  '<div class="tablewrap"><table><thead><tr><th></th><th>Creator</th><th>Platform / handle</th><th>Profile</th><th>Health</th><th>Status</th><th></th></tr></thead><tbody>'+
  rows.map(accountRow).join("")+'</tbody></table>'+(rows.length?"":'<div class="empty">No matching accounts.</div>')+'</div>';
}
function linksPage(){
 if(state.loading&&!state.loaded)return head("Tracking links","Loading live records.")+'<div class="empty">Loading…</div>';
 if(state.error&&!state.loaded)return head("Tracking links","Managed links could not be loaded.",btn("Retry",'data-lh-retry',"primary"))+'<ccm-social-weeks></ccm-social-weeks>'+'<div class="empty">'+esc(state.error)+'</div>';
 if(!t.signedIn())return head("Tracking links","Staff sign-in required.")+'<div class="empty">Sign in to view live tracking links. No fictional records are shown here.</div>';
 if(!state.links.length)return head("Tracking links","Live tracking links with health and mapping state.",btn("＋ Add link",'data-lh-addlink',"primary")+btn("Refresh",'data-lh-retry',""))+'<ccm-social-weeks></ccm-social-weeks><p class="muted">No manually managed links. Imported links and attribution are available in creator profiles.</p>';
 const rows=filteredLinks();
 return head("Tracking links","Live records · replacing a link URL with performance history is refused; archive and create a replacement.",btn("＋ Add link",'data-lh-addlink',"primary"))+
  '<ccm-social-weeks></ccm-social-weeks><span id="lh-counts">'+countsLine(rows.length,state.links.length)+'</span>'+filterBar(state.linkFilters,"link",
   '<select data-lh-filter="link" data-lh-key="mapping" aria-label="Filter by mapping"><option value="">All mapping</option>'+["linked","unlinked","mapping_review","account_archived"].map(m=>'<option value="'+m+'" '+(state.linkFilters.mapping===m?"selected":"")+'>'+esc(m.replace(/_/g," "))+'</option>').join("")+'</select>')+
  bulkBar("links",rows)+
  '<div class="tablewrap"><table><thead><tr><th></th><th>Creator</th><th>Link</th><th>Platform / mapping</th><th>Health</th><th>Status</th><th></th></tr></thead><tbody>'+
  rows.map(linkRow).join("")+'</tbody></table>'+(rows.length?"":'<div class="empty">No matching links.</div>')+'</div>';
}
function countsLine(shown,total){return '<small class="muted">Showing '+shown+' of '+total+' live records. Archived excluded from workload counts by default; history preserved.</small>'}
function needsAttentionPage(){
 if(state.loading&&!state.loaded)return head("Needs attention","Loading…")+'<div class="empty">Loading…</div>';
 if(state.error&&!state.loaded)return head("Needs attention","Live data could not be loaded.",btn("Retry",'data-lh-retry',"primary"))+'<div class="empty">'+esc(state.error)+'</div>';
 const scopeCtl='<div class="kan-scope" role="group" aria-label="Scope">'+["All","My portfolio"].map(s=>btn(s==='All'?'All records':'My portfolio','data-lh-needsscope="'+s+'" aria-pressed="'+(state.needsScope===s)+'"',state.needsScope===s?"selected":"")).join("")+'</div>';
 const acc=state.accounts.filter(needsAttentionAccount).filter(a=>state.needsScope!=="My portfolio"||myPortfolio().has(a.creator_id));
 const lnk=state.links.filter(needsAttentionLink).filter(l=>state.needsScope!=="My portfolio"||myPortfolio().has(l.creator_id));
 const rowA=a=>'<div class="day-task"><div class="day-task-main"><strong>'+esc(nameOf(a.creator_id))+'</strong> · '+esc(a.platform||"—")+' '+esc(a.current_handle||a.handle||"")+'<div class="muted">'+esc(RESULT_LABEL[a.health_result]||"Unknown")+' · '+(a.last_checked_at?'last checked '+fmt(a.last_checked_at):'never checked')+(a.mapping_verified_at?"":" · mapping unreviewed")+'</div></div>'+healthBadge(a.health_result)+btn("Open",'data-lh-history="account|'+esc(a.id)+'"',"small")+'</div>';
 const rowL=l=>'<div class="day-task"><div class="day-task-main"><strong>'+esc(nameOf(l.creator_id))+'</strong> · '+esc(l.label||l.url)+'<div class="muted">'+esc(RESULT_LABEL[l.health_result]||"Unknown")+' · '+esc(l.account_mapping_state.replace(/_/g," "))+' · '+(l.last_checked_at?'last checked '+fmt(l.last_checked_at):'never checked')+'</div></div>'+healthBadge(l.health_result)+btn("Open",'data-lh-history="link|'+esc(l.id)+'"',"small")+'</div>';
 return head("Needs attention","Broken, unavailable, restricted, suspected deletion, mapping conflicts and stale or missing checks.")+
  '<div class="kpis">'+kpi("Accounts flagged",acc.length,"Health or mapping")+'</div><div class="kpis">'+kpi("Links flagged",lnk.length,"Health or mapping")+'</div>'+scopeCtl+
  '<section class="panel"><h2>Accounts ('+acc.length+')</h2>'+(acc.length?acc.map(rowA).join(""):'<p class="muted">Nothing flagged.</p>')+'</section>'+
  '<section class="panel" style="margin-top:16px"><h2>Tracking links ('+lnk.length+')</h2>'+(lnk.length?lnk.map(rowL).join(""):'<p class="muted">Nothing flagged.</p>')+'</section>';
}
const kpi=(l,v,s)=>'<div class="kpi"><div class="cap">'+esc(l)+'</div><div class="value">'+esc(String(v))+'</div><small>'+esc(s)+'</small></div>';
function head(title,sub,actions=""){return '<div class="header"><div><h1>'+esc(title)+'</h1><p>'+esc(sub)+'</p></div><div class="actions">'+actions+'</div></div>'}
function btn(txt,action,cls=""){return '<button class="'+cls+'" '+action+'>'+txt+'</button>'}

async function run(){
 state.loading=true;state.error=null;R();
 try{
  const [accounts,links,creators,memberships,refs,queue]=await Promise.all([
   t.loadAccountHealth(),t.loadLinkHealth(),t.loadMasterCreators(),t.loadMembershipRecords(),t.signedIn()?t.loadLinkTicketRefs():Promise.resolve([]),isAdmin()?t.loadImportQueue():Promise.resolve([])
  ]);
  state.accounts=accounts||[];state.links=links||[];state.creators=creators||[];state.memberships=memberships||[];state.refs=refs||[];state.queue=queue||[];
  state.loaded=true;
 }catch(err){state.error=genericError(err)}
 state.loading=false;R();
}
function invalidate(){state.loaded=false}

function csvEscape(v){return '"'+String(v??'').replace(/"/g,'""')+'"'}
function exportCsv(kind,rows){
 const head1=kind==="accounts"
  ?["creator","ccm","platform","handle","current_handle","source_profile_name","profile_url","health_result","last_checked_at","last_success_at","mapping_verified_at","archived_at"]
  :["creator","ccm","label","campaign","url","mapping_state","health_result","last_checked_at","archived_at"];
 const lines=[head1.join(",")];
 for(const r of rows){
  lines.push((kind==="accounts"
   ?[nameOf(r.creator_id),ccmOf(r.creator_id),r.platform,r.handle,r.current_handle,r.source_profile_name,r.profile_url,r.health_result,r.last_checked_at||"",r.last_success_at||"",r.mapping_verified_at||"",r.archived_at||""]
   :[nameOf(r.creator_id),ccmOf(r.creator_id),r.label,r.campaign||"",r.url,r.account_mapping_state,r.health_result,r.last_checked_at||"",r.archived_at||""]).map(csvEscape).join(","));
 }
 const a=document.createElement("a");
 a.href=URL.createObjectURL(new Blob([lines.join("\n")],{type:"text/csv"}));
 a.download=kind==="accounts"?"account-health.csv":"tracking-links.csv";
 document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}

async function bulkArchive(kind){
 const ids=[...(kind==="accounts"?state.selection.accounts:state.selection.links)];
 if(!ids.length)return;
 const reason=window.prompt("Reason for archiving "+ids.length+" record(s)? The same reason is recorded on each.");
 if(!reason||!reason.trim())return;
 if(!confirm("Archive "+ids.length+" record(s)? Each is checked against your permissions and its current version, and failures are reported individually."))return;
 const results=[];
 for(const id of ids){
  const label=kind==="accounts"
   ?(nameOf(state.accounts.find(a=>a.id===id)?.creator_id)+" · "+(state.accounts.find(a=>a.id===id)?.handle||id))
   :(state.links.find(l=>l.id===id)?.label||id);
  try{
   const v=kind==="accounts"
    ?state.accounts.find(a=>a.id===id)?.health_version
    :state.links.find(l=>l.id===id)?.version;
   await t.linkCommand(kind,id,v,"archive",{reason:reason.trim()});
   results.push({ok:true,label});
  }catch(err){
   // Reload the record's latest version and retry once on conflict before reporting failure.
   if(/Conflict: reload/.test(String(err&&err.message))){
    try{
     await run();
     const v2=kind==="accounts"
      ?state.accounts.find(a=>a.id===id)?.health_version
      :state.links.find(l=>l.id===id)?.version;
     await t.linkCommand(kind,id,v2,"archive",{reason:reason.trim()});
     results.push({ok:true,label});continue;
    }catch(err2){results.push({ok:false,label,error:genericError(err2)});continue}
   }
   results.push({ok:false,label,error:genericError(err)});
  }
 }
 state.bulkResults={kind,results};
 state.selection[kind]=new Set();
 await run();
}

function actionsModal(kind,id){
 const isAccount=kind==="account";
 const rec=isAccount?state.accounts.find(a=>a.id===id):state.links.find(l=>l.id===id);
 if(!rec)return;
 const modal=document.querySelector("#modal");
 const version=isAccount?rec.health_version:rec.version;
 const archived=Boolean(rec.archived_at);
 const canEdit=canEditCreator(rec.creator_id);
 modal.innerHTML='<div class="modalhead"><h2>'+(isAccount?"Account":"Link")+' actions · '+esc(isAccount?(rec.handle||rec.current_handle||id):(rec.label||id))+'</h2><button data-act="close" aria-label="Close">×</button></div>'+
  '<div class="modalbody"><form id="lh-act-form" class="fieldgrid">'+
  (isAccount
   ?'<label class="full">Current handle<input name="handle" value="'+esc(rec.current_handle||rec.handle||"")+'" maxlength="255"></label>'+
    '<label class="full">Profile URL (correction)<input name="url" value="'+esc(rec.profile_url||"")+'" placeholder="https://…"></label>'
   :'<label class="full">Label<input name="label" value="'+esc(rec.label||"")+'" maxlength="255"></label>'+
    '<label class="full">Campaign<input name="campaign" value="'+esc(rec.campaign||"")+'" maxlength="255"></label>'+
    (state.refs.some(r=>r.link_id===id)
     ?'<div class="note full">This link has performance history. Its URL cannot be replaced — archive it and create a replacement link instead.</div>'+
      '<label class="full" style="display:none">URL<input name="url" value="'+esc(rec.url)+'"></label>'
     :'<label class="full">URL (correction)<input name="url" value="'+esc(rec.url)+'" placeholder="https://…"></label>'+
      '<label class="check full"><input type="checkbox" name="urlChange" value="1">Replace the URL with the value above (refused automatically if performance history exists)</label>'))+
  '<label class="full">Reason for this change *<textarea name="reason" required maxlength="4000" placeholder="Why is this correction needed?"></textarea></label>'+
  '<div class="note full">Corrections are validated by the database; duplicates and invalid URLs are refused. Archive is independent of health status.</div></form></div>'+
  '<div class="modalfoot">'+(archived?btn("Restore",'data-lh-act="restore|'+kind+'|'+id+'|'+version+'"',""):'<button data-lh-act="archive|'+kind+'|'+id+'|'+version+'">Archive…</button>')+btn("Save correction",'data-lh-act="correct|'+kind+'|'+id+'|'+version+'"',"primary")+'</div>';
 if(!modal.open)modal.showModal();
}

async function applyAction(spec){
 const [action,kind,id,version]=spec.split("|");
 const modal=document.querySelector("#modal");
 let p={};
 if(action==="archive"){
  const reason=window.prompt("Reason for archiving?");if(!reason||!reason.trim())return;
  if(!confirm("Archive this record? It can be restored later; nothing is deleted."))return;
  p={reason:reason.trim()};
 }else if(action==="restore"){
  const reason=window.prompt("Reason for restoring?");if(!reason||!reason.trim())return;
  p={reason:reason.trim()};
 }else if(action==="correct"){
  const f=document.querySelector("#lh-act-form");
  if(!f)return;
  const d=Object.fromEntries(new FormData(f));
  if(!d.reason||!d.reason.trim()){toast("A change reason is required.");return}
  p={reason:d.reason.trim()};
  if(kind==="account"){
   if(d.handle!==undefined&&d.handle.trim())p.handle=d.handle.trim();
   if(d.url!==undefined&&d.url.trim())p.url=d.url.trim();
  }else{
   if(d.label!==undefined&&d.label.trim())p.label=d.label.trim();
   if(d.campaign!==undefined)p.campaign=d.campaign;
   if(d.urlChange==="1"&&d.url&&d.url.trim()&&d.url.trim()!==((state.links.find(l=>l.id===id)||{}).url))p.url=d.url.trim();
  }
 }
 try{
  await t.linkCommand(kind,action==="restore"||action==="archive"?id:id,Number(version),action,p);
  modal.close();toast(action==="archive"?"Archived.":action==="restore"?"Restored.":"Correction saved.");
  invalidate();await run();
 }catch(err){
  if(/Conflict: reload/.test(String(err&&err.message))){
   toast(genericError(err));invalidate();await run();
   const rec=kind==="account"?state.accounts.find(a=>a.id===id):state.links.find(l=>l.id===id);
   if(rec)actionsModal(kind,id);
   return;
  }
  toast(genericError(err));
 }
}
function checkModal(kind,id){
 const rec=kind==="account"?state.accounts.find(a=>a.id===id):state.links.find(l=>l.id===id);
 if(!rec)return;
 const modal=document.querySelector("#modal");
 const version=kind==="account"?rec.health_version:rec.version;
 const options=t.HEALTH_RESULTS.filter(r=>r!=="confirmed_deleted"||isAdmin());
 modal.innerHTML='<div class="modalhead"><h2>Record a manual health check</h2><button data-act="close" aria-label="Close">×</button></div>'+
  '<div class="modalbody"><form id="lh-check-form" class="fieldgrid">'+
  '<label class="full">Result *<select name="result" required>'+options.map(o=>'<option value="'+o+'">'+esc(RESULT_LABEL[o])+'</option>').join("")+'</select></label>'+
  '<label class="full">Evidence * (what you saw, where, when)<textarea name="evidence" required maxlength="4000"></textarea></label>'+
  '<div class="note full">'+(isAdmin()?"":"Administrator confirmation is required for confirmed-deleted; it stays suspected until then.")+' Manual checks are recorded as source "manual" — future API-verified results will be labelled separately.</div></form></div>'+
  '<div class="modalfoot"><button data-act="close">Cancel</button><button class="primary" data-lh-check="'+kind+'|'+id+'|'+version+'">Save check</button></div>';
 if(!modal.open)modal.showModal();
}
async function saveCheck(spec){
 const [kind,id,version]=spec.split("|");
 const f=document.querySelector("#lh-check-form");if(!f)return;
 const d=Object.fromEntries(new FormData(f));
 try{
  await t.linkCommand(kind,id,Number(version),"check",{result:d.result,evidence:d.evidence.trim()});
  document.querySelector("#modal").close();toast("Health check recorded.");
  invalidate();await run();
 }catch(err){toast(genericError(err))}
}
function addLinkModal(){
 if(!isAdmin()&&t.currentRole()!=="ccm"){toast("Your role cannot create links.");return}
 const modal=document.querySelector("#modal");
 const creators=state.creators.filter(c=>!c.archived_at&&c.status!=="archived"&&canEditCreator(c.id));
 modal.innerHTML='<div class="modalhead"><h2>Add tracking link</h2><button data-act="close" aria-label="Close">×</button></div>'+
  '<div class="modalbody"><form id="lh-add-form" class="fieldgrid">'+
  '<label class="full">Creator *<select name="creator_id" required>'+creators.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.display_name)+'</option>').join("")+'</select></label>'+
  '<label class="full">Verified account (optional)<select name="account_id"><option value="">— none —</option></select></label>'+
  '<label class="full">URL *<input name="url" required placeholder="https://…"></label>'+
  '<label class="full">Label *<input name="label" required maxlength="255"></label>'+
  '<label class="full">Campaign<input name="campaign" maxlength="255"></label>'+
  '<div class="note full">Accounts are created only through the reviewed mapping workflow — pick an existing verified account or leave empty. Duplicate URLs per creator are refused.</div></form></div>'+
  '<div class="modalfoot"><button data-act="close">Cancel</button><button class="primary" data-lh-addsave="1">Create link</button></div>';
 if(!modal.open)modal.showModal();
 const sel=modal.querySelector("[name=account_id]");
 const sync=()=>{
  const cid=modal.querySelector("[name=creator_id]").value;
  sel.innerHTML='<option value="">— none —</option>'+state.accounts.filter(a=>a.creator_id===cid&&!a.archived_at&&a.mapping_verified_at).map(a=>'<option value="'+esc(a.id)+'">'+esc(a.platform+" · "+(a.current_handle||a.handle))+'</option>').join("");
 };
 modal.querySelector("[name=creator_id]").onchange=sync;sync();
}
async function saveAddLink(){
 const f=document.querySelector("#lh-add-form");if(!f)return;
 const d=Object.fromEntries(new FormData(f));
 if(!t.linkValidUrl(d.url)){toast("Enter a valid http(s) URL.");return}
 try{
  await t.linkCommand("link",null,null,"create",{creator_id:d.creator_id,account_id:d.account_id||"",url:d.url.trim(),label:d.label.trim(),campaign:d.campaign||""});
  document.querySelector("#modal").close();toast("Tracking link created.");
  invalidate();await run();
 }catch(err){toast(genericError(err))}
}
async function ticketModal(kind,id){
 const rec=kind==="account"?state.accounts.find(a=>a.id===id):state.links.find(l=>l.id===id);
 if(!rec)return;
 if(!(t.currentRole()==="admin"||t.currentRole()==="ccm")){
  toast("Ticket creation requires an enabled CCM or administrator role.");return;
 }
 const linked=state.refs.filter(r=>kind==="account"?r.account_id===id:r.link_id===id);
 const modal=document.querySelector("#modal");
 modal.innerHTML='<div class="modalhead"><h2>Create ticket from '+(kind==="account"?"account":"link")+'</h2><button data-act="close" aria-label="Close">×</button></div>'+
  '<div class="modalbody"><p class="muted">Uses the standard live ticket workflow. Creator: <strong>'+esc(nameOf(rec.creator_id))+'</strong>. A unique reference links the ticket back to this record.</p>'+
  (linked.length?'<div class="note warning">'+linked.length+' ticket(s) are already linked to this record — check them before raising a duplicate.</div>':"")+
  '<form id="lh-ticket-form" class="fieldgrid">'+
  '<label class="full">Title *<input name="title" required maxlength="150" value="Review '+(kind==="account"?"account":"tracking link")+' health"></label>'+
  '<label class="full">Description *<textarea name="description" required>'+esc("Health issue on "+(kind==="account"?(rec.platform+" "+(rec.current_handle||rec.handle||"")):(rec.label||rec.url)))+". Evidence and follow-up are tracked from the link health dashboard.</textarea></label>"+
  '<label class="full">Impact *<input name="impact" required value="Creator reach or attribution may be affected."></label>'+
  '<label>Priority *<select name="priority">'+["Low","Normal","High","Critical"].map(p=>'<option value="'+p+'" '+(p==="Normal"?"selected":"")+'>'+p+'</option>').join("")+'</select></label>'+
  '<label>Deadline *<input name="due_at" type="datetime-local" required></label>'+
  '<label>Follow-up *<input name="follow_up_at" type="datetime-local" required></label>'+
  '<label class="full">Department template<select name="template_id" required></select></label>'+
  '</form></div><div class="modalfoot"><button data-act="close">Cancel</button><button class="primary" data-lh-ticketsave="'+kind+'|'+id+'">Create ticket</button></div>';
 if(!modal.open)modal.showModal();
}
async function saveTicket(kind,id){
 const f=document.querySelector("#lh-ticket-form");if(!f)return;
 const d=Object.fromEntries(new FormData(f));
 const rec=kind==="account"?state.accounts.find(a=>a.id===id):state.links.find(l=>l.id===id);
 if(!rec)return;
 try{
  const ref=kind+"-"+id+"-"+Date.now();
  const tid=await t.linkCreateTicket(kind,id,{
   title:d.title.trim(),description:d.description.trim(),impact:d.impact.trim(),priority:d.priority,
   due_at:d.due_at?new Date(d.due_at).toISOString():null,
   follow_up_at:d.follow_up_at?new Date(d.follow_up_at).toISOString():null,
   template_data:{},source_reference:ref
  });
  document.querySelector("#modal").close();toast("Ticket created from health record.");
  await run();
 }catch(err){toast(genericError(err))}
}
async function openHistory(spec){
 const [kind,id]=spec.split("|");
 state.history={kind,id,tab:"checks",checks:[],changes:[],loading:true,error:null};R();
 try{
  const [checks,changes]=await Promise.all([t.loadLinkChecks(kind,id),t.loadLinkChanges(kind,id)]);
  state.history.checks=checks;state.history.changes=changes;state.history.loading=false;R();
 }catch(err){state.history.loading=false;state.history.error=genericError(err);R()}
}
function historyView(){
 const h=state.history;
 if(!h.kind)return head("History","Open a record from Account Health or Tracking Links first.")+'<div class="empty">No record selected.</div>';
 const isAccount=h.kind==="account";
 const rec=isAccount?state.accounts.find(a=>a.id===h.id):state.links.find(l=>l.id===h.id);
 const tabs=btn("Health checks",'data-lh-tab="checks" aria-pressed="'+(h.tab==="checks")+'"',h.tab==="checks"?"selected":"")+" "+btn("Changes",'data-lh-tab="changes" aria-pressed="'+(h.tab==="changes")+'"',h.tab==="changes"?"selected":"");
 const checkRows=h.checks.map(c=>'<div class="listitem"><div><strong>'+esc(RESULT_LABEL[c.result]||c.result)+'</strong> <span class="badge">'+esc(c.source==="manual"?"Manual entry":"API-verified")+'</span><br><small>'+fmt(c.checked_at)+' · by '+esc(String(c.checked_by||"").slice(0,8))+' · version '+esc(String(c.target_version))+'</small>'+(c.evidence?'<br><small>Evidence: '+esc(c.evidence)+'</small>':"")+(c.url_snapshot?'<br><small>URL at check: '+esc(c.url_snapshot)+'</small>':"")+'</div></div>').join("");
 const changeRows=h.changes.map(e=>'<div class="listitem"><div><strong>'+esc(e.action)+'</strong><br><small>'+fmt(e.created_at)+' · by '+esc(String(e.actor_id||"").slice(0,8))+'</small><br><small>Reason: '+esc(e.reason)+'</small>'+(e.before_data?beforeAfter(e.before_data,e.after_data):"")+'</div></div>').join("");
 return head(isAccount?"Account history":"Link history",rec?("For "+esc(isAccount?(rec.handle||rec.current_handle):(rec.label||rec.url))):"",btn("Back",'data-lh-backhistory',""))+
  '<div class="kan-scope">'+tabs+'</div>'+
  '<section class="panel">'+(h.loading?'<p class="muted">Loading…</p>':h.error?'<p class="danger">'+esc(h.error)+'</p>':(h.tab==="checks"?checkRows:changeRows)||'<p class="muted">No records yet.</p>')+'</section>';
}
function beforeAfter(before,after){
 const keys=[...new Set([...Object.keys(before||{}),...Object.keys(after||{})])].filter(k=>["url","current_handle","handle","label","campaign","archived_at","profile_url"].includes(k));
 if(!keys.length)return "";
 return '<table class="batable"><thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead><tbody>'+keys.map(k=>'<tr><td>'+esc(k)+'</td><td>'+esc(before[k]==null?"—":String(before[k]))+'</td><td>'+esc(after[k]==null?"—":String(after[k]))+'</td></tr>').join("")+'</tbody></table>';
}
async function openMetrics(linkId){
 state.metrics={linkId,rows:[],from:"",source:"",loading:true,error:null};R();
 try{
  state.metrics.rows=await t.loadTrackingObservations(linkId)||[];state.metrics.loading=false;R();
 }catch(err){state.metrics.loading=false;state.metrics.error=genericError(err);R()}
}
function metricsView(){
 const m=state.metrics;
 if(!m.linkId)return head("Tracking metrics","Open a link from Tracking Links first.")+'<div class="empty">No link selected.</div>';
 const l=state.links.find(x=>x.id===m.linkId);
 const sources=[...new Set(m.rows.map(r=>r.source))].sort();
 const currencies=[...new Set(m.rows.map(r=>r.currency).filter(Boolean))].sort();
 const rows=m.rows.filter(r=>(!m.from||r.observed_on>=m.from)&&(!m.source||r.source===m.source));
 const groups=new Map();
 for(const r of rows){
  const cur=r.currency||"—";
  const key=r.source+"|"+cur;
  if(!groups.has(key))groups.set(key,{source:r.source,currency:cur,days:new Map(),clicks:0,conversions:0,revenue:0,hasRevenue:false});
  const g=groups.get(key);
  g.days.set(r.observed_on,(g.days.get(r.observed_on)||0)+1);
  g.clicks+=r.clicks==null?0:r.clicks;
  g.conversions+=r.conversions==null?0:r.conversions;
  if(r.attributed_revenue!=null){g.revenue+=Number(r.attributed_revenue);g.hasRevenue=true}
 }
 return head("Tracking metrics",l?esc(l.label||l.url):"",btn("Back",'data-lh-backhistory',""))+
  '<div class="kan-filters"><label>From<input type="date" data-lh-mfrom value="'+esc(m.from)+'"></label>'+
  '<select data-lh-msource aria-label="Filter by source"><option value="">All sources</option>'+sources.map(s=>'<option value="'+esc(s)+'" '+(m.source===s?"selected":"")+'>'+esc(s)+'</option>').join("")+'</select></div>'+
  '<div class="note">Overlapping providers are shown separately by source. Metrics in different currencies are never added together. Missing values show Unavailable, not zero. No provider connections yet — figures come from imported observations.</div>'+
  (m.loading?'<p class="muted">Loading…</p>':m.error?'<p class="danger">'+esc(m.error)+'</p>':
   '<div class="tablewrap"><table><thead><tr><th>Source</th><th>Currency</th><th>Days</th><th>Clicks</th><th>Conversions</th><th>Attributed revenue</th></tr></thead><tbody>'+
   [...groups.values()].map(g=>'<tr><td>'+esc(g.source)+'</td><td>'+esc(g.currency)+'</td><td>'+g.days.size+'</td><td>'+(m.rows.some(r=>r.source===g.source&&r.clicks==null)&&!g.clicks?"Unavailable":g.clicks.toLocaleString())+'</td><td>'+(m.rows.some(r=>r.source===g.source&&r.conversions==null)&&!g.conversions?"Unavailable":g.conversions.toLocaleString())+'</td><td>'+(g.hasRevenue?g.revenue.toLocaleString(undefined,{minimumFractionDigits:2})+" "+g.currency:"Unavailable")+'</td></tr>').join("")+
   '</tbody></table>'+(groups.size?"":'<div class="empty">No recorded observations yet. Nothing is invented for missing days.</div>')+'</div>');
}
// --- Admin import: parse → preview/edit → stage → review ---
function parseCsv(text){
 const rows=[];let cur=[],val="",q=false;
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(q){if(c==='"'&&text[i+1]==='"'){val+='"';i++}else if(c==='"'){q=false}else val+=c}
  else if(c==='"')q=true;
  else if(c===","){cur.push(val);val=""}
  else if(c==="\n"||c==="\r"){if(c==="\r"&&text[i+1]==="\n")i++;cur.push(val);val="";if(cur.some(v=>v!==""))rows.push(cur);cur=[]}
  else val+=c;
 }
 cur.push(val);if(cur.some(v=>v!==""))rows.push(cur);
 return rows;
}
async function parseImportFile(file){
 const name=file.name.toLowerCase();
 const text=await file.text();
 let grid;
 if(name.endsWith(".xlsx")||name.endsWith(".xls")){
  // Browser-native spreadsheet reading is unavailable for XLSX without a library; ask for CSV.
  throw Error("XLSX needs a one-time export: open the file and save it as CSV, then import the CSV. Nothing was uploaded.");
 }
 grid=parseCsv(text);
 if(!grid.length)throw Error("No rows found in the file.");
 const header=grid[0].map(h=>h.trim().toLowerCase());
 const idx=k=>header.indexOf(k);
 const iCreator=idx("creator_label")>=0?idx("creator_label"):idx("creator");
 if(iCreator<0)throw Error('A "creator_label" column is required in the header row.');
 const iPlatform=idx("platform"),iHandle=idx("handle"),iUrl=idx("url"),iLabel=idx("label"),iCampaign=idx("campaign");
 return grid.slice(1).map((r,n)=>({
  row:n+2,
  creator_label:iCreator>=0?(r[iCreator]||""):"",
  platform:iPlatform>=0?(r[iPlatform]||""):"",
  handle:iHandle>=0?(r[iHandle]||""):"",
  url:iUrl>=0?(r[iUrl]||""):"",
  label:iLabel>=0?(r[iLabel]||""):"",
  campaign:iCampaign>=0?(r[iCampaign]||""):"",
  urlOk:t.linkValidUrl(r[iUrl]||"")
 }));
}
function importPage(){
 if(!isAdmin())return head("Link import","Administrator area.")+'<div class="empty">Only administrators can use the import queue.</div>';
 const pending=state.queue.filter(r=>r.state==="pending");
 const done=state.queue.filter(r=>r.state!=="pending").slice(0,50);
 const imp=state.import;
 let html=head("Link import","Parse a CSV locally, correct rows in the preview, then stage them for review. Creator labels are never auto-mapped.")+
  '<div class="note">Staged rows cannot be edited directly. Fix rows in the preview and re-stage, use the review-time overrides on accept, or reject a row and re-stage a corrected copy. Re-staging the same batch and row numbers never updates existing rows — those keep their original staged content.</div>'+
  '<section class="panel"><h2>1 · Parse file locally</h2><input type="file" id="lh-import-file" accept=".csv,.xlsx,.xls,text/csv">'+
  '<small class="muted">XLSX support needs a library; save as CSV for now. The file never leaves this browser until you stage a batch.</small></section>';
 if(imp.rows.length){
  const tooLong=imp.rows.filter(r=>r.creator_label.length>255||(r.platform&&r.platform.length>50)||(r.handle&&r.handle.length>255)||(r.label&&r.label.length>255)||(r.campaign&&r.campaign.length>255));
  html+='<section class="panel"><h2>2 · Preview and correct ('+imp.rows.length+' rows)</h2>'+
   (tooLong.length?'<div class="note warning">'+tooLong.length+' row(s) exceed database field lengths. Shorten them here; staging is blocked until fixed — nothing is silently truncated.</div>':"")+
   '<div class="tablewrap"><table><thead><tr><th>Sheet row</th><th>Creator label *</th><th>Platform</th><th>Handle</th><th>URL *</th><th>Label</th><th>Campaign</th><th></th></tr></thead><tbody>'+
   imp.rows.map(r=>'<tr'+(r.urlOk?"":' class="danger"')+'><td>'+r.row+'</td>'+
    '<td><input data-lh-edit="'+r.row+'" data-lh-col="creator_label" value="'+esc(r.creator_label)+'" maxlength="255"></td>'+
    '<td><input data-lh-edit="'+r.row+'" data-lh-col="platform" value="'+esc(r.platform)+'" maxlength="50"></td>'+
    '<td><input data-lh-edit="'+r.row+'" data-lh-col="handle" value="'+esc(r.handle)+'" maxlength="255"></td>'+
    '<td><input data-lh-edit="'+r.row+'" data-lh-col="url" value="'+esc(r.url)+'"'+(r.urlOk?"":' style="border-color:var(--danger)"')+'></td>'+
    '<td><input data-lh-edit="'+r.row+'" data-lh-col="label" value="'+esc(r.label)+'" maxlength="255"></td>'+
    '<td><input data-lh-edit="'+r.row+'" data-lh-col="campaign" value="'+esc(r.campaign)+'" maxlength="255"></td>'+
    '<td>'+(r.urlOk?'<span class="badge green">URL ok</span>':'<span class="badge red">Invalid URL</span>')+'</td></tr>').join("")+
   '</tbody></table></div>'+
   '<div class="inline" style="margin-top:8px"><label>Source name<input id="lh-import-source" value="'+esc(imp.sourceName)+'" maxlength="255"></label>'+
   btn("Stage pending batch (1–100 valid rows)",'data-lh-stage',"primary")+'</div></section>';
 }
 html+='<section class="panel"><h2>3 · Review queue ('+pending.length+' pending)</h2>'+
  '<div class="kan-filters"><select data-lh-qfilter aria-label="Filter queue"><option value="pending">Pending</option><option value="accepted" '+(state.queueFilter==="accepted"?"selected":"")+'>Accepted</option><option value="rejected" '+(state.queueFilter==="rejected"?"selected":"")+'>Rejected</option><option value="all" '+(state.queueFilter==="all"?"selected":"")+'>All</option></select></div>'+
  '<div class="tablewrap"><table><thead><tr><th>Source</th><th>Row</th><th>Creator label</th><th>Platform / handle</th><th>URL</th><th>State</th><th></th></tr></thead><tbody>'+
  state.queue.filter(r=>state.queueFilter==="all"||r.state===state.queueFilter).map(q=>'<tr><td>'+esc(q.source_name)+'</td><td>'+q.source_row+'</td><td>'+esc(q.creator_label)+'</td><td>'+esc((q.platform||"")+" "+(q.handle||""))+'</td><td>'+esc(q.raw_url)+'</td><td><span class="badge '+(q.state==="pending"?"amber":q.state==="accepted"?"green":"gray")+'">'+esc(q.state)+'</span>'+(q.review_reason?'<br><small>'+esc(q.review_reason)+'</small>':"")+'</td>'+
   '<td>'+(q.state==="pending"?btn("Review",'data-lh-review="'+esc(q.id)+'"',"small"):(q.accepted_link_id?'<small>Link created</small>':""))+'</td></tr>').join("")+
  '</tbody></table>'+(state.queue.length?"":'<div class="empty">Queue is empty.</div>')+'</div></section>';
 return html;
}
async function stageBatch(){
 const imp=state.import;
 const valid=imp.rows.filter(r=>r.creator_label.trim()&&r.urlOk&&r.creator_label.length<=255&&r.url.length<=4096&&(!r.platform||r.platform.length<=50)&&(!r.handle||r.handle.length<=255)&&(!r.label||r.label.length<=255)&&(!r.campaign||r.campaign.length<=255));
 if(!valid.length){toast("No valid rows to stage. Fix creator labels and URLs first.");return}
 const batch=imp.batch||(imp.batch=crypto.randomUUID());
 const source=(document.querySelector("#lh-import-source")?.value||imp.sourceName||"import").trim()||"import";
 const rows=valid.slice(0,100).map(r=>({source_row:r.row,creator_label:r.creator_label.trim(),platform:r.platform.trim()||null,handle:r.handle.trim()||null,url:r.url.trim(),label:r.label.trim()||null,campaign:r.campaign.trim()||null}));
 imp.staging=true;R();
 try{
  const n=await t.linkImportStage(batch,source,rows);
  imp.staging=false;
  imp.rows=imp.rows.filter(r=>!rows.some(x=>x.source_row===r.row));
  toast(n+" row(s) staged for review. Re-staging the same batch never duplicates rows.");
  await run();
 }catch(err){imp.staging=false;toast(genericError(err))}
}
function reviewModal(rowId){
 const q=state.queue.find(x=>x.id===rowId);if(!q)return;
 const modal=document.querySelector("#modal");
 modal.innerHTML='<div class="modalhead"><h2>Review import row · '+esc(q.creator_label)+'</h2><button data-act="close" aria-label="Close">×</button></div>'+
  '<div class="modalbody"><form id="lh-review-form" class="fieldgrid">'+
  '<div class="note full">Source row '+q.source_row+' of "'+esc(q.source_name)+'". Original staged content: '+esc(q.raw_url)+'</div>'+
  '<label class="full">Creator * (explicit selection — never auto-mapped)<select name="creator_id" required><option value="">Choose creator…</option>'+state.creators.filter(c=>!c.archived_at&&c.status!=="archived").map(c=>'<option value="'+esc(c.id)+'">'+esc(c.display_name)+'</option>').join("")+'</select></label>'+
  '<label class="full">Verified account (optional)<select name="account_id"><option value="">— none —</option>'+state.accounts.filter(a=>a.mapping_verified_at&&!a.archived_at).map(a=>'<option value="'+esc(a.id)+'">'+esc(a.platform+" · "+(a.current_handle||a.handle))+'</option>').join("")+'</select></label>'+
  '<label class="full">URL override<input name="url" value="'+esc(q.raw_url)+'"></label>'+
  '<label class="full">Label override<input name="label" value="'+esc(q.label||"")+'" maxlength="255"></label>'+
  '<label class="full">Review reason *<textarea name="reason" required maxlength="4000"></textarea></label>'+
  '</form></div><div class="modalfoot"><button data-act="close">Cancel</button><button data-lh-reviewsave="reject|'+esc(q.id)+'">Reject</button><button class="primary" data-lh-reviewsave="accept|'+esc(q.id)+'">Accept as link</button></div>';
 if(!modal.open)modal.showModal();
}
async function saveReview(spec){
 const [action,rowId]=spec.split("|");
 const f=document.querySelector("#lh-review-form");if(!f)return;
 const d=Object.fromEntries(new FormData(f));
 if(!d.reason||!d.reason.trim()){toast("A review reason is required.");return}
 if(action==="accept"&&!d.creator_id){toast("Choose a creator explicitly.");return}
 if(action==="accept"&&d.url&&d.url.trim()&&!t.linkValidUrl(d.url)){toast("The URL override is not a valid http(s) URL.");return}
 try{
  await t.linkImportReview(rowId,action,d.creator_id||null,d.account_id||null,d.url&&d.url.trim()||null,d.label&&d.label.trim()||null,d.reason.trim());
  document.querySelector("#modal").close();
  toast(action==="accept"?"Row accepted as a tracking link.":"Row rejected.");
  await run();
 }catch(err){toast(genericError(err))}
}
function setFilter(set,key,value){
 (set==="att"?state.attFilters:set==="link"?state.linkFilters:state.filters)[key]=value;
 R();
}
function selectionChange(kind,id,checked){
 const sel=kind==="accounts"?state.selection.accounts:state.selection.links;
 if(checked)sel.add(id);else sel.delete(id);
 R();
}
function selectAll(kind,rows,checked){
 const sel=kind==="accounts"?state.selection.accounts:state.selection.links;
 if(checked)rows.forEach(r=>sel.add(r.id));else sel.clear();
 R();
}
function drill(filterKey,value){
 if(filterKey==="creator")state.attFilters.creator=value;
 else if(filterKey==="health")state.attFilters.health=value;
 else if(filterKey==="platform")state.attFilters.platform=value;
 else if(filterKey==="ccm"){state.attFilters.q=value}
 R();
}
function reset(){state.loaded=false;state.loading=false;state.error=null;state.accounts=[];state.links=[];state.refs=[];state.queue=[];state.selection.accounts.clear();state.selection.links.clear();state.bulkResults=null;state.history={kind:null,id:null,tab:"checks",checks:[],changes:[],loading:false,error:null};state.metrics={linkId:null,rows:[],from:"",source:"",loading:false,error:null};state.import={preview:null,sourceName:"",rows:[],staging:false};state.needsScope="All"}

// Provider seam for future integrations. No network, no keys, no schedules — registration only.
const providers=new Map();
export function registerHealthProvider(name,adapter){
 if(providers.has(name))throw Error("Provider already registered: "+name);
 providers.set(name,adapter);
}
export function listProviders(){return [...providers.keys()]}

export function createLinkHealthLive(ctx){
 hooks.render=ctx.render||null;hooks.toast=ctx.toast||null;hooks.navigate=ctx.navigate||null;
 return {
  run,invalidate,reset,
  accountsPage,linksPage,dashboards,needsAttentionPage,historyView,metricsView,importPage,
  openHistory,openMetrics,
  actionsModal,applyAction,checkModal,saveCheck,addLinkModal,saveAddLink,ticketModal,saveTicket,
  bulkArchive,exportCsv,selectAll,selectionChange,setFilter,drill,
  filteredAccounts:()=>filteredAccounts(),filteredLinks:()=>filteredLinks(),
  setHistoryTab:tab=>{state.history.tab=tab;R()},invalidate,
  parseImportFile,stageBatch,reviewModal,saveReview,
  needsAttentionAccount,needsAttentionLink,
  setQueueFilter:v=>{state.queueFilter=v;R()},
  setNeedsScope:v=>{state.needsScope=v;R()},
  setMetricFrom:v=>{state.metrics.from=v;R()},
  setMetricSource:v=>{state.metrics.source=v;R()},
  editImportRow:(row,col,val)=>{const r=state.import.rows.find(x=>x.row===Number(row));if(!r)return;r[col]=val;if(col==="url")r.urlOk=t.linkValidUrl(val)},
  clearImport:()=>{state.import={preview:null,sourceName:"",rows:[],staging:false}},
  getState:()=>state,
  clearFilter:set=>{if(set==="att")state.attFilters={q:"",creator:"",ccm:"",platform:"",health:"",archive:"",mapping:""};else state.linkFilters={q:"",creator:"",ccm:"",platform:"",health:"",archive:"",mapping:""};R()}
 };
}
export const __test={
 _esc:esc,_generic:genericError,_filteredAccounts:()=>filteredAccounts(),_filteredLinks:()=>filteredLinks(),
 _needsAccount:needsAttentionAccount,_needsLink:needsAttentionLink,_parseCsv:parseCsv,_exportRows:rows=>{const out=[];const orig=document.createElement;document.createElement=tag=>{const el=orig.call(document,tag);if(tag==="a"){el.click=()=>out.push({href:el.href,name:el.download})}return el};try{exportCsv("accounts",rows)}finally{document.createElement=orig}return out},
 _state:state,_stale:isStale,_RESULT_LABEL:RESULT_LABEL,_mappingBadge:mappingBadge
};
