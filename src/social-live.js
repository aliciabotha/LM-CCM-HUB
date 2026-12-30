// Phase 6B: live Social Intelligence on API observations (ccm_api_* tables, RLS-scoped).
// Deltas come from successive same-provider / same-account_version cumulative snapshots.
// Lifetime counters are never summed; missing values render as Unavailable; historical Social
// Status data is rendered side by side with API data and never merged. Read-only: no writes.
import * as t from './supabase-historical.js';

const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=v=>v?new Date(v).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}):"—";
const dayOnly=v=>v?String(v).slice(0,10):"—";
const STALE_HOURS=48;
const hooks={render:null,toast:null};
function R(){if(hooks.render)hooks.render()}

let state={
 loaded:false,loading:false,error:null,denied:false,
 accounts:[],creators:[],health:[],accountObs:[],feedObs:[],postObs:[],checks:[],
 filters:{creator:"",provider:"",platform:"",account:"",days:14},
 creatorFocus:null
};
export function invalidate(){state={...state,loaded:false,loading:false,error:null,denied:false,accountObs:[],feedObs:[],postObs:[]}}
export function reset(){invalidate();state.creatorFocus=null}
export function getState(){return state}

const isAdmin=()=>t.currentRole()==="admin";
const isManagement=()=>t.currentRole()==="management";
const creatorName=cid=>{const c=state.creators.find(c=>String(c.id)===String(cid));return c?(c.display_name||String(cid).slice(0,8)):String(cid||"—").slice(0,8)};
const UNAVAIL='<span class="muted">Unavailable</span>';
function metric(v){return v==null?UNAVAIL:esc(Number(v).toLocaleString("en-US"))}

async function run(){
 if(state.loading)return;
 if(!t.signedIn()){state.error="Sign in to read live API observations.";R();return}
 state.loading=true;state.error=null;state.denied=false;R();
 try{
  const [accounts,creators,health,accountObs,feedObs,postObs,checks]=await Promise.all([
   t.loadMappingAccounts(),t.loadMasterCreators(),t.loadAccountHealth(),
   t.loadApiAccountObservations(),t.loadApiFeedObservations(),t.loadApiPostObservations(),t.loadLinkChecks('account','')]);
  state.accounts=accounts;state.creators=creators;state.health=health;
  state.accountObs=accountObs;state.feedObs=feedObs;state.postObs=postObs;state.checks=checks;
  state.loaded=true;
 }catch(err){
  const m=String(err&&err.message||err);
  state.error=m.slice(0,200);state.denied=/administrator|denied/i.test(m);
 }
 state.loading=false;R();
}

// --- Cumulative snapshot deltas: same provider + same account_version only ---
export function accountDeltas(rows){
 // rows: one account's observations, any order. Returns per-observation delta vs the previous
 // snapshot with the SAME provider and SAME account_version; otherwise null (no baseline).
 const sorted=rows.slice().sort((a,b)=>new Date(a.observed_at)-new Date(b.observed_at));
 return sorted.map((r,i)=>{
  const prev=sorted.slice(0,i).reverse().find(p=>p.provider===r.provider&&String(p.account_version)===String(r.account_version));
  const d={};
  for(const k of ["followers","following","lifetime_posts","lifetime_views"])
   d[k]=(prev&&r[k]!=null&&prev[k]!=null)?Number(r[k])-Number(prev[k]):null;
  return {row:r,deltas:d,first:!prev};
 });
}
export function staleness(latestTs){
 if(!latestTs)return {label:"No API observations",cls:"gray",stale:true};
 const h=(Date.now()-new Date(latestTs).getTime())/3600000;
 return h>STALE_HOURS?{label:"Stale data",cls:"red",stale:true}:{label:"Current",cls:"green",stale:false};
}
function flaggedRow(o){
 // Anomaly flags: negative counter correction (a later cumulative value lower than an earlier
 // same-baseline value), plus missing baseline. Returns list of flags.
 const flags=[];
 const sorted=state.accountObs.filter(x=>x.account_id===o.account_id&&x.provider===o.provider&&String(x.account_version)===String(o.account_version)).sort((a,b)=>new Date(a.observed_at)-new Date(b.observed_at));
 for(const k of ["followers","lifetime_posts","lifetime_views"]){
  const before=sorted.filter(x=>new Date(x.observed_at)<new Date(o.observed_at)&&x[k]!=null);
  if(before.length&&o[k]!=null&&Number(o[k])<Number(before[before.length-1][k]))flags.push("Negative "+k.replace("lifetime_","")+" correction");
 }
 if(o.followers==null)flags.push("Missing follower baseline");
 if(o.lifetime_views==null)flags.push("Missing lifetime_views baseline");
 return flags;
}
function feedFlags(o){
 const f=[];
 if(o.coverage&&o.coverage!=='complete')f.push("Feed coverage: "+o.coverage);
 if(o.has_more)f.push("Incomplete feed — more items exist");
 return f;
}

function filteredAccounts(){
 const f=state.filters;
 return state.accounts.filter(a=>{
  if(f.account&&a.id!==f.account)return false;
  if(f.platform&&String(a.platform).toLowerCase()!==f.platform)return false;
  if(f.creator&&String(a.creator_id)!==f.creator)return false;
  return true;
 });
}
function obsFor(a){return state.accountObs.filter(o=>o.account_id===a.id)}
function providerSplit(rows){
 const map=new Map();
 for(const r of rows){if(!map.has(r.provider))map.set(r.provider,[]);map.get(r.provider).push(r)}
 return map;
}

export function panelView(){
 if(!t.signedIn())return '<div class="panel"><p class="muted">Sign in to see API-backed social intelligence.</p></div>';
 if(state.loading&&!state.loaded)return '<div class="panel"><p class="muted">Loading live API observations…</p></div>';
 if(state.denied)return '<div class="panel"><div class="note warning"><strong>Access denied.</strong><p>Your role does not permit reading these records. CCMs see only their assigned portfolios.</p>'+btn("Reload",'data-lsi-retry',"small")+'</div></div>';
 if(state.error&&!state.loaded)return '<div class="panel"><div class="note warning"><strong>Live API observations could not be loaded.</strong><p>'+esc(state.error)+'</p></div>'+btn("Reload",'data-lsi-retry',"small")+'</div>';
 if(!state.loaded)return '<div class="panel">'+btn("Load",'data-lsi-retry',"small")+'</div>';
 const f=state.filters,cutoff=new Date(Date.now()-(Number(f.days)||14)*86400000).toISOString();
 const rows=filteredAccounts().filter(a=>obsFor(a).length||!f.creator);
 const withObs=rows.filter(a=>obsFor(a).length);
 return filterBar()+
 (state.creatorFocus?creatorFocusView():"")+
 '<div class="split"><section class="panel"><h2>Monitored accounts · API observations</h2><p class="muted">Followers and counters come from provider API observations. Missing metrics show Unavailable, never zero. Publication and observation dates are kept separate.</p>'+
 tableWrap(["Account","Creator","Platform","Latest followers","Daily Δ followers","Last observation","Freshness","Flags",""],withObs.map(a=>{
  const obs=obsFor(a),latest=obs[0],deltas=accountDeltas(obs),last=deltas[deltas.length-1];
  const st=staleness(latest&&latest.observed_at);
  const flags=[...flaggedRow(latest||{}),...state.feedObs.filter(x=>x.account_id===a.id).flatMap(feedFlags)];
  return '<tr><td><small>'+esc(a.id)+'</small><br>'+esc(a.handle||"")+'</td><td>'+esc(creatorName(a.creator_id))+'</td><td>'+esc(a.platform)+'</td><td>'+metric(latest&&latest.followers)+'</td><td>'+(last&&last.deltas.followers!=null?metric(last.deltas.followers):UNAVAIL)+'</td><td>'+esc(fmt(latest&&latest.observed_at))+'</td><td><span class="badge '+st.cls+'">'+st.label+'</span></td><td>'+(flags.length?'<span class="badge amber">'+esc(flags[0])+(flags.length>1?' +'+(flags.length-1):"")+'</span>':'<span class="muted">—</span>')+'</td><td class="si-actions">'+btn("Details",'data-lsi-account="'+esc(a.id)+'"',"small")+'</td></tr>';
 }))+(withObs.length?"":'<div class="empty">No accounts have API observations yet. Collection has not run.</div>')+'</section>'+
 '<section class="panel"><h2>Sync and staleness by creator</h2>'+creatorSyncRows()+'</section></div>'+
 '<div class="split"><section class="panel"><h2>Historical Social Status vs API observations</h2><p class="muted">Two clearly labelled sources rendered side by side. They are never merged, summed or double-counted; the historical column is the imported Social Status record, the API column is provider observation data.</p>'+
 comparisonTable()+'</section>'+
 '<section class="panel"><h2>Provider comparison</h2><p class="muted">Equivalent accounts observed by more than one provider. Differences, missing data and feed coverage are shown per provider and never summed across providers.</p>'+
 providerComparison()+'</section></div>'+
 '<div class="inline">'+btn("Export social performance CSV",'data-lsi-export="performance"',"small")+btn("Export provider comparison CSV",'data-lsi-export="providers"',"small")+'</div>';
}
function filterBar(){
 const f=state.filters;
 return '<div class="panel si-filter"><label>Creator<select data-lsi-filter="creator"><option value="">All creators</option>'+state.creators.map(c=>'<option value="'+esc(c.id)+'" '+(String(c.id)===f.creator?"selected":"")+'>'+esc(c.display_name||c.id)+'</option>').join("")+'</select></label>'+
 '<label>Platform<select data-lsi-filter="platform"><option value="">All platforms</option>'+["instagram","tiktok","x","youtube","facebook"].map(p=>'<option '+(p===f.platform?"selected":"")+'>'+p+'</option>').join("")+'</select></label>'+
 '<label>Provider<select data-lsi-filter="provider"><option value="">All providers</option><option value="hikerapi">HikerAPI</option><option value="scrapecreators">ScrapeCreators</option></select></label>'+
 '<label>Window<select data-lsi-filter="days">'+[7,14,30,90].map(d=>'<option value="'+d+'" '+(Number(f.days)===d?"selected":"")+'>'+d+' days</option>').join("")+'</select></label></div>';
}
function creatorSyncRows(){
 return tableWrap(["Creator","Accounts with observations","Last API observation","Freshness","Enquiries"],state.creators.map(c=>{
  const acc=state.accounts.filter(a=>String(a.creator_id)===String(c.id));
  const obs=state.accountObs.filter(o=>acc.some(a=>a.id===o.account_id));
  const latest=obs[0],st=staleness(latest&&latest.observed_at);
  return '<tr><td>'+esc(c.display_name||c.id)+'</td><td>'+acc.filter(a=>obsFor(a).length).length+'/'+acc.length+'</td><td>'+esc(fmt(latest&&latest.observed_at))+'</td><td><span class="badge '+st.cls+'">'+st.label+'</span></td><td>'+(isAdmin()||isManagement()?'<button class="small" data-lsi-creator="'+esc(c.id)+'">Detail</button>':"")+'</td></tr>';
 }));
}
function comparisonTable(){
 const f=state.filters,rows=filteredAccounts().filter(a=>obsFor(a).length);
 return tableWrap(["Account","Source","Followers","Posts (lifetime)","Views (lifetime)","As of","Health result"],rows.flatMap(a=>{
  const obs=obsFor(a),latest=obs[0];
  const hist=state.health.find(h=>h.id===a.id||h.account_id===a.id);
  const apiRow=['<tr><td rowspan="2"><small>'+esc(a.id)+'</small><br>'+esc(a.handle||"")+'</td><td><span class="badge gray">API observation</span></td><td>'+metric(latest&&latest.followers)+'</td><td>'+metric(latest&&latest.lifetime_posts)+'</td><td>'+metric(latest&&latest.lifetime_views)+'</td><td>'+esc(fmt(latest&&latest.observed_at))+'</td><td>'+esc(latest&&latest.health_result||"—")+'</td></tr>'];
  const histRow=['<tr><td><span class="badge amber">Historical Social Status</span></td><td>'+metric(hist&&hist.followers)+'</td><td>'+metric(hist&&hist.posts)+'</td><td>'+UNAVAIL+'<br><small>Not recorded by historical imports</small></td><td>'+esc(fmt(hist&&hist.checked_at))+'</td><td>'+esc(hist&&hist.result||"—")+'</td></tr>'];
  return [...apiRow,...histRow];
 }));
}
function providerComparison(){
 const f=state.filters,rows=filteredAccounts().filter(a=>providerSplit(obsFor(a)).size>1);
 if(!rows.length)return '<p class="muted">No equivalent accounts with observations from more than one provider yet. Once pilot and primary providers both observe an account, metric differences and coverage appear here.</p>';
 return tableWrap(["Account","Metric","Per-provider values","Coverage notes"],rows.flatMap(a=>{
  const obs=obsFor(a),byP=providerSplit(obs);
  const latestBy=[...byP.entries()].map(([p,rs])=>[p,rs[0]]);
  return ["followers","lifetime_views"].map(k=>'<tr><td rowspan="2"><small>'+esc(a.id)+'</small><br>'+esc(a.handle||"")+'</td><td>'+esc(k.replace("lifetime_",""))+'</td><td>'+latestBy.map(([p,r])=>esc(p)+': '+(r[k]==null?"Unavailable":Number(r[k]).toLocaleString("en-US"))).join(" · ")+'</td><td>'+latestBy.map(([p])=>{
   const feed=state.feedObs.find(x=>x.account_id===a.id&&x.provider===p);
   return esc(p)+': '+(feed?(feed.coverage==='complete'&&!feed.has_more?"complete":("coverage "+feed.coverage+(feed.has_more?" + more":""))):"no feed record");
  }).join(" · ")+'</td></tr>').join("");
 }));
}
function creatorFocusView(){
 const cid=state.creatorFocus,c=state.creators.find(x=>String(x.id)===String(cid));
 if(!c)return "";
 const acc=state.accounts.filter(a=>String(a.creator_id)===String(cid));
 const obs=state.accountObs.filter(o=>acc.some(a=>a.id===o.account_id));
 const posts=state.postObs.filter(p=>acc.some(a=>a.id===p.account_id));
 const days=Number(state.filters.days)||14,cutoff=new Date(Date.now()-days*86400000).toISOString();
 const daily=new Map();
 for(const o of obs){if(o.observed_at<cutoff)continue;const k=dayOnly(o.observed_on);const g=daily.get(k)||{d:0};if(o.followers!=null)g.d=o.followers;daily.set(k,g)}
 const latest=obs[0];
 const st=staleness(latest&&latest.observed_at);
 return '<section class="panel"><div class="inline"><h2 style="margin:0">Creator detail · '+esc(c.display_name||c.id)+'</h2>'+btn("Close detail",'data-lsi-closecreator',"small")+'</div>'+
 '<div class="kpis">'+kpiS("API accounts",acc.filter(a=>obsFor(a).length).length+"/"+acc.length)+kpiS("Latest followers",latest&&latest.followers!=null?Number(latest.followers).toLocaleString("en-US"):"Unavailable")+kpiS("Freshness",st.label)+kpiS("API post observations",String(posts.length))+'</div>'+
 '<h3>Follower snapshots (per provider, cumulative — never summed across providers)</h3>'+tableWrap(["UTC day","Provider","Followers","Source note"],[...daily.entries()].sort((a,b)=>b[0].localeCompare(a[0])).slice(0,14).flatMap(([k,g])=>{
  const dayRows=obs.filter(o=>dayOnly(o.observed_on)===k);
  return dayRows.map(o=>'<tr><td>'+esc(k)+'</td><td>'+esc(o.provider)+'</td><td>'+metric(o.followers)+'</td><td><small>account_version '+esc(o.account_version)+'</small></td></tr>');
 }))+
 '<h3>Top posts (publication vs observation dates)</h3>'+tableWrap(["Post","Published (UTC)","Observed at","Views","Likes","Comments","Shares"],posts.slice().sort((a,b)=>Number(b.lifetime_views||0)-Number(a.lifetime_views||0)).slice(0,10).map(p=>'<tr><td><small>'+esc(p.provider_post_id||p.platform_post_id||p.attempt_id.slice(0,8))+'</small><br>'+esc(p.content_type||"")+'</td><td>'+esc(fmt(p.published_at))+'</td><td>'+esc(fmt(p.observed_at))+'</td><td>'+metric(p.lifetime_views)+'</td><td>'+metric(p.lifetime_likes)+'</td><td>'+metric(p.lifetime_comments)+'</td><td>'+metric(p.lifetime_shares)+'</td></tr>'))+
 (!posts.length?'<p class="muted">No post-level observations yet.</p>':"")+
 '<h3>Link health cross-reference</h3>'+healthCross(acc)+'</section>';
}
function healthCross(acc){
 const rows=acc.map(a=>{
  const h=state.health.find(x=>x.account_id===a.id||x.id===a.id);
  const check=state.checks.filter(x=>(x.account_id===a.id)).sort((x,y)=>new Date(y.checked_at)-new Date(x.checked_at))[0];
  const apiFail=obsFor(a).some(o=>o.health_result&&o.health_result!=='active');
  return '<tr><td>'+esc(a.handle||a.id)+'</td><td>'+esc(h?h.result||"—":"No health record")+'</td><td>'+esc(fmt(h&&(h.checked_at||h.last_checked_at)))+'</td><td>'+esc(fmt(check&&check.checked_at))+'</td><td>'+esc(check?(check.source||"—"):(h&&(h.source||"—")||"—"))+'</td><td>'+(apiFail?'<span class="badge amber">API flag</span>':'')+'</td><td>'+esc(a.mapping_verified_at?"Mapped + verified":"Mapping unverified")+'</td></tr>';
 });
 return tableWrap(["Account","Latest health result","Checked at","Last check","Check source","API flag","Mapping"],rows)+
 '<p class="muted">A provider failure or API flag is never presented as a confirmed deletion; only an administrator-confirmed check result can say that.</p>';
}
function kpiS(label,value){return '<div class="kpi"><div class="cap">'+esc(label)+'</div><div class="value">'+esc(String(value))+'</div></div>'}
function tableWrap(headers,rows){return '<div class="tablewrap"><table><thead><tr>'+headers.map(h=>'<th>'+h+'</th>').join("")+'</tr></thead><tbody>'+rows.join("")+'</tbody></table>'+(!rows.length?'<div class="empty">No matching records.</div>':"")+'</div>'}
function btn(txt,attr,cls){return '<button class="'+(cls||"")+'" '+attr+'>'+txt+'</button>'}

function exportCsv(kind){
 const rows=kind==='performance'
  ?[["account_id","creator","platform","provider","observed_at","followers","followers_delta","lifetime_posts","lifetime_views","health_result","flags"],
    ...state.accounts.flatMap(a=>accountDeltas(obsFor(a)).map(({row,deltas})=>[a.id,creatorName(a.creator_id),a.platform,row.provider,row.observed_at,row.followers,deltas.followers,row.lifetime_posts,row.lifetime_views,row.health_result,flaggedRow(row).join("; ")]))]
  :[["account_id","provider","metric","value","coverage"],
    ...state.accounts.flatMap(a=>{const obs=obsFor(a),byP=providerSplit(obs);return [...byP.entries()].flatMap(([p,rs])=>{const r=rs[0];const feed=state.feedObs.find(x=>x.account_id===a.id&&x.provider===p);return ["followers","lifetime_views"].map(k=>[a.id,p,k,r[k],feed?(feed.coverage+(feed.has_more?"+more":"")):"no-feed-record"])})})];
 if(hooks.download)hooks.download("social-"+kind+".csv",rows.map(r=>r.map(x=>'"'+String(x??'').replace(/"/g,'""')+'"').join(",")).join("\n"),"text/csv");
}

document.addEventListener("change",e=>{
 const k=e.target.dataset.lsiFilter;
 if(!k)return;
 state.filters[k]=e.target.value;
 R();
});
document.addEventListener("click",e=>{
 let el=e.target.closest("[data-lsi-retry],[data-lsi-account],[data-lsi-creator],[data-lsi-closecreator],[data-lsi-export]");
 if(!el)return;
 const d=el.dataset;
 if(d.lsiRetry!==undefined){invalidate();run();return}
 if(d.lsiAccount!==undefined){state.creatorFocus=null;state.filters.account=d.lsiAccount;R();return}
 if(d.lsiCreator!==undefined){state.creatorFocus=d.lsiCreator;state.filters.account="";R();return}
 if(d.lsiClosecreator!==undefined){state.creatorFocus=null;R();return}
 if(d.lsiExport!==undefined){exportCsv(d.lsiExport);return}
});

export function createSocialLive(ctx){
 hooks.render=ctx.render||null;hooks.toast=ctx.toast||null;hooks.download=ctx.download||null;
 return {run,panelView,invalidate,reset,getState};
}
export const __test={accountDeltas,staleness,flaggedRow,feedFlags,providerSplit,state:()=>state};
