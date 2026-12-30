// Phase 6B: live API Integration Centre + collection target management.
// Reads RLS-scoped collection tables; writes only through the three authorized admin RPCs
// (ccm_collection_config / ccm_collection_target / ccm_collection_enqueue). The worker-only
// claim/finish RPCs are never referenced. Phase 6C: live provider status + admin-only balance
// checks via the deployed Edge Functions (ccm-provider-status / ccm-provider-balance) — explicit
// user action only, no polling, no direct provider calls, no keys in the browser.
import * as t from './supabase-historical.js';
import {centreCard} from './infloww-live.js';

const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=v=>v?new Date(v).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}):"—";
const num=v=>v==null||v===""?null:Number(v);
// Integer micro-USD from the database converted for display only; this is estimated, not billed.
const usd=m=>m==null?"Unavailable":"$"+(Number(m)/1e6).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:4});
const STATUS_LABEL={queued:"Queued",leased:"Leased",succeeded:"Succeeded",failed:"Failed",cancelled:"Cancelled",discarded:"Discarded"};
const STALE_HOURS=48;
const hooks={render:null,toast:null,navigate:null};
function R(){if(hooks.render)hooks.render()}
function toast(msg){if(hooks.toast)hooks.toast(msg)}

let state={
 loaded:false,loading:false,error:null,denied:false,
 providers:[],targets:[],jobs:[],attempts:[],usage:[],accounts:[],creators:[],
 tab:"Providers",configFor:null,enrollFor:null,queueLimit:25,
 conflict:null,queueResult:null,
 // Phase 6C live edge-function state
 liveStatus:null,liveStatusState:null,liveError:null,
 balances:{},balanceBusy:{},balanceError:{},balanceCooldown:{},verifiedCreds:{}
};
function resetState(){state={...state,loaded:false,loading:false,error:null,denied:false,providers:[],targets:[],jobs:[],attempts:[],usage:[],conflict:null,queueResult:null,liveStatus:null,liveStatusState:null,liveError:null,balances:{},balanceBusy:{},balanceError:{},balanceCooldown:{},verifiedCreds:{}}}
export function invalidate(){resetState()}
export function getState(){return state}
export function reset(){resetState()}

const isAdmin=()=>t.currentRole()==="admin";
const creatorName=cid=>{const c=state.creators.find(c=>String(c.id)===String(cid));return c?(c.display_name||String(cid).slice(0,8)):String(cid||"—").slice(0,8)};
const providerRow=p=>state.providers.find(x=>x.provider===p);
const activeTargets=p=>state.targets.filter(x=>(p?x.provider===p:true)&&x.enabled);
function lastSyncFor(provider){
 let times=state.attempts.filter(a=>a.provider===provider).map(a=>a.finished_at||a.reserved_at).filter(Boolean).sort();
 return times.length?times[times.length-1]:null;
}
function staleSince(v){return v?((Date.now()-new Date(v).getTime())/3600000):null}
function syncBadge(provider){return badgeForTs(lastSyncFor(provider))}
function badgeForTs(ts){
 if(!ts)return '<span class="badge gray">Never synchronised</span>';
 const h=staleSince(ts);
 return '<span class="badge '+(h>STALE_HOURS?"red":"green")+'">'+(h>STALE_HOURS?"Stale data":"Synced")+'</span><small class="muted"> Last: '+esc(fmt(ts))+'</small>';
}
function classifyError(err){
 const m=String(err&&err.message||err);
 if(/version conflict/i.test(m))return {kind:"conflict",message:"Another administrator changed this record. Reload the latest version and retry."};
 if(/administrator/i.test(m))return {kind:"denied",message:"Administrator role required. This action was refused by the database."};
 if(/worker/i.test(m))return {kind:"worker",message:"The collection worker is not installed or approved. Enablement is blocked until the server-side worker passes verification."};
 return {kind:"generic",message:m.slice(0,200)};
}

async function run(){
 if(state.loading)return;
 if(!t.signedIn()){state.error="Sign in to read live collection records.";R();return}
 state.loading=true;state.error=null;state.denied=false;R();
 try{
  const [providers,targets,jobs,attempts,usage,accounts,creators]=await Promise.all([
   t.loadCollectionProviders(),t.loadCollectionTargets(),t.loadCollectionJobs(300),
   t.loadCollectionAttempts(300),t.loadCollectionUsage(),t.loadMappingAccounts(),t.loadMasterCreators()]);
  state.providers=providers;state.targets=targets;state.jobs=jobs;state.attempts=attempts;
  state.usage=usage;state.accounts=accounts;state.creators=creators;
  state.loaded=true;
 }catch(err){
  const c=classifyError(err);
  state.error=c.message;state.denied=c.kind==="denied";
 }
 state.loading=false;
 if(canViewLiveStatus())await loadLiveStatus();else R();
}

// --- Phase 6C: live provider status via deployed Edge Function (admin + management only) ---
const RECHECK_SECONDS=60;
function canViewLiveStatus(){return t.signedIn()&&['admin','management'].includes(t.currentRole())}
export async function loadLiveStatus(){
 if(!canViewLiveStatus())return;
 state.liveStatusState='loading';state.liveError=null;R();
 try{
  const res=await t.providerStatus();
  state.liveStatus=res||{};state.liveStatusState='ok';
 }catch(err){
  const c=classifyError(err);
  state.liveStatusState='error';state.liveError=c.message;
 }
 R();
}
function credentialView(s){
 // Distinguishes missing vs configured-unverified vs verified; verified keeps its timestamp
 // visible but stays distinct from the CURRENT connection status.
 if(!s)return {label:'Unknown',cls:'gray'};
 if(s.credential_status==='verified')return {label:'Verified',cls:'green'};
 if(s.credential_status==='configured')return {label:'Configured — not verified',cls:'amber'};
 if(s.credential_status==='missing')return {label:'Missing credentials',cls:'red'};
 return {label:esc(String(s.credential_status||'Unknown')),cls:'gray'};
}
export async function checkBalance(provider){
 if(!isAdmin())return;
 const last=state.balanceCooldown[provider]||0;
 if(Date.now()-last<RECHECK_SECONDS*1000){toast('Please wait '+Math.ceil((last+RECHECK_SECONDS*1000-Date.now())/1000)+'s before checking again.');return}
 state.balanceBusy[provider]=true;delete state.balanceError[provider];R();
 try{
  const res=await t.providerBalance(provider);
  // A failed refresh never overwrites the last successful balance with zero.
  state.balances[provider]={...(res||{}),checked_at_client:new Date().toISOString()};
  state.balanceCooldown[provider]=Date.now();
  // A successful balance check verifies the real credentials against the provider; that result
  // is authoritative and a later status refresh (which only proves a key is stored) must not
  // downgrade it.
  if(res&&res.credential_status)state.verifiedCreds[provider]={credential_status:res.credential_status,checked_at:res.checked_at||res.checked_at_client||new Date().toISOString()};
  if(res&&res.pilot_release_required)state.balances[provider].release_locked=true;
 }catch(err){
  const c=classifyError(err);
  state.balanceError[provider]=c.message;
  state.balanceCooldown[provider]=Date.now();
 }
 state.balanceBusy[provider]=false;R();
}
function balanceBody(provider){
 const b=state.balances[provider];
 if(!b)return '';
 const cred=credentialView(b);
 const remaining=b.remaining_units;
 const zeroLocked=b.credential_status==='verified'&&remaining===0;
 const headline=zeroLocked?'Connected — No credits remaining':(remaining==null?'Remaining units: Unavailable':('Remaining units: '+esc(Number(remaining).toLocaleString('en-US'))));
 return '<div class="note"><strong>Balance result</strong><br><small>Provider account or team credits — not dedicated exclusively to this application.</small><br><strong>'+headline+'</strong>'+
 '<div class="listitem"><small>Credential status (current connection)</small>'+badge(cred.label,cred.cls)+'</div>'+
 '<div class="listitem"><small>Units scope</small><strong>'+esc(b.units_scope||'Unavailable')+'</strong></div>'+
 '<div class="listitem"><small>Rate per second</small><strong>'+esc(b.rate_per_second==null?'Unavailable':String(b.rate_per_second))+'</strong></div>'+
 '<div class="listitem"><small>Last successful check</small><strong>'+esc(fmt(b.checked_at||b.checked_at_client))+'</strong>'+(b.cached?' <span class="badge gray">Cached result</span>':' <span class="badge green">Live result</span>')+'</div>'+
 (b.safe_error?'<div class="note warning"><strong>Provider message</strong><p>'+esc(b.safe_error)+'</p></div>':'')+
 (b.release_locked?'<div class="note warning"><strong>Pilot release lock is active — enforced server-side.</strong><p>No collection is possible while the lock stands.</p></div>':'')+
 '</div>';
}
function badge(txt,cls){return '<span class="badge '+cls+'">'+txt+'</span>'}
function balanceHeadline(provider){
 const b=state.balances[provider];if(!b)return 'Unavailable';
 const remaining=b.remaining_units;
 if(b.credential_status==='verified'&&remaining===0)return 'Connected — No credits remaining';
 return remaining==null?'Unavailable':Number(remaining).toLocaleString('en-US')+' units';
}
function cannotStartReason(p){
 const cred=effectiveCred(p.provider)||{};
 if(cred.credential_status!=='verified')return 'Credentials are not verified through the secure backend yet.';
 if(!p.worker_ready)return 'The collection worker is not installed or approved.';
 if(!p.enabled)return 'The provider is disabled.';
 if(state.liveStatus&&state.liveStatus.collection_released===false)return 'The pilot collection release lock is active (server-side).';
 return null;
}
function liveRowFor(provider){
 if(!state.liveStatus)return null;
 const arr=Array.isArray(state.liveStatus)?state.liveStatus:(state.liveStatus.providers||[]);
 return arr.find(x=>x.provider===provider)||null;
}
// Credential view with priority: a verified balance check outranks the status snapshot.
function effectiveCred(provider){
 const v=state.verifiedCreds[provider];
 if(v)return {credential_status:v.credential_status,source:'balance',checked_at:v.checked_at};
 const live=liveRowFor(provider);
 if(live)return {credential_status:live.credential_status,source:'status'};
 return null;
}

// --- Cost estimates: enrolled active targets x collection frequency x reserved units per call ---
function costEstimate(provider){
 const row=providerRow(provider);
 const unit=Number(row&&row.unit_cost_microusd)||0;
 let dailyUnits=0;
 for(const tg of activeTargets(provider)){
  const minutes=Math.max(1,Number(tg.interval_minutes)||1440);
  dailyUnits+=(1440/minutes)*(Number(tg.max_units_per_call)||1);
 }
 const dailyCost=Math.round(dailyUnits*unit);
 return {dailyUnits:Math.round(dailyUnits),monthlyUnits:Math.round(dailyUnits*30),dailyCost,monthlyCost:dailyCost*30,
  targets:activeTargets(provider).length,configured:unit>0};
}

// --- Views ---
export function centreView(){
 if(!t.signedIn())return headless("Integration Centre","Sign in to view live provider and collection records.")+'<div class="panel"><p class="muted">Live collection records are available to authenticated staff only.</p></div>';
 if(state.loading&&!state.loaded)return headless("Integration Centre","Reading live collection records…")+'<div class="panel"><p class="muted">Loading…</p></div>';
 if(state.denied)return headless("Integration Centre","Access denied")+'<div class="panel"><div class="note warning"><strong>Access denied.</strong><p>Your staff role is not permitted to read collection records. Contact an administrator.</p>'+retryBtn()+'</div></div>';
 if(state.error&&!state.loaded)return headless("Integration Centre","Live data error")+'<div class="panel"><div class="note warning"><strong>Live records could not be loaded.</strong><p>'+esc(state.error)+'</p></div>'+retryBtn()+'</div>';
 if(!state.loaded)return headless("Integration Centre","")+'<div class="panel">'+retryBtn()+'</div>';
 return headless("Integration Centre","HikerAPI and ScrapeCreators collection status, job history, usage and budgets.")+
  '<div class="note si-note"><strong>Testing mode · collection disabled by design</strong><span>No external provider calls are made from this application. Providers stay disabled until the server-side worker is verified, credentials are confirmed through a secure backend, and budgets are approved. Queued jobs have not collected anything.</span></div>'+
  (state.conflict?'<div class="note warning"><strong>'+esc(state.conflict)+'</strong>'+retryBtn()+'</div>':"")+
  '<div class="tabs si-tabs">'+["Providers","Job history","Attempts","Usage & budgets"].map(x=>btn(x,'data-lc-tab="'+x+'" aria-pressed="'+(state.tab===x)+'"',state.tab===x?"active":"")).join("")+'</div>'+
  ({Providers:providersView,"Job history":jobsView,Attempts:attemptsView,"Usage & budgets":usageView}[state.tab]())+
  centreCard();
}
function headless(title,sub){return '<div class="header"><div><h1>'+esc(title)+'</h1><p>'+esc(sub)+'</p></div><div class="actions">'+(t.signedIn()&&isAdmin()?btn("Queue jobs now",'data-lc-queue',""):"")+'</div></div>'}
function retryBtn(){return btn("Reload",'data-lc-retry',"small")}

function liveStatusLine(p){
 const ls=state.liveStatusState;
 if(ls==='loading')return '<div class="listitem"><small>Live connection check</small><strong>Checking…</strong></div>';
 if(ls==='error')return '<div class="listitem"><small>Live connection check</small><span class="badge red">Check failed</span><br><small>'+esc(state.liveError||'Status could not be read.')+'</small></div>';
 const cred=effectiveCred(p.provider);
 if(!cred)return '<div class="listitem"><small>Live connection check</small><span class="badge gray">Status unavailable</span></div>';
 const cv=credentialView(cred);
 return '<div class="listitem"><small>Credential status (live connection check)</small>'+badge(cv.label,cv.cls)+(cred.source==='balance'?' <small class="muted">Verified by connection test · '+esc(fmt(cred.checked_at))+'</small>':'')+'</div>';
}
function balanceSection(p){
 const busy=state.balanceBusy[p.provider],err=state.balanceError[p.provider];
 const last=state.balanceCooldown[p.provider];
 const cooldown=last&&Date.now()-last<RECHECK_SECONDS*1000?'<small class="muted"> Next check available in '+Math.ceil((last+RECHECK_SECONDS*1000-Date.now())/1000)+'s.</small>':'';
 let head='';
 if(err)head='<div class="note warning"><strong>Balance check failed.</strong><p>'+esc(err)+'</p></div>';
 if(!state.balances[p.provider]&&!err)head='<p class="muted">No balance result yet. Use Check balance to verify credits through the secure backend.</p>';
 return '<div class="listitem"><small>Credits remaining</small>'+balanceBody(p.provider)+(state.balances[p.provider]?'':'<strong>Unavailable</strong><br><small>No verified balance source yet.</small>')+'</div>'+
  (isAdmin()?'<div class="inline"><button class="primary" data-lc-balance="'+esc(p.provider)+'" '+(busy?'disabled':'')+'>'+(busy?'Testing connection…':'Test connection & check balance')+'</button>'+cooldown+'</div>':'<small class="muted">Connection tests are administrator-only.</small>');
}
function providersView(){
 return '<div class="grid">'+state.providers.map(p=>{
  const est=costEstimate(p.provider);
  const gate=!p.worker_ready?"Worker not installed or approved — enablement blocked":"Worker ready";
  const reason=cannotStartReason(p);
  return '<section class="panel"><div class="inline"><h2 style="margin:0">'+esc(p.provider==='hikerapi'?'HikerAPI':'ScrapeCreators')+'</h2>'+(p.enabled?'<span class="badge green">Enabled</span>':'<span class="badge red">Disabled</span>')+(p.worker_ready?'<span class="badge green">Worker ready</span>':'<span class="badge amber">Worker not ready</span>')+'</div>'+
  '<div class="listitem"><small>Credential status</small><strong>Unverified</strong><br><small>API keys are held only in server-side secrets. Credentials stay unverified until a secure backend returns an authorised result. No keys exist in this browser.</small></div>'+
  liveStatusLine(p)+
  '<div class="listitem"><small>Worker readiness</small><strong>'+esc(gate)+'</strong><br><small>Read-only status from the database; the application can never set worker readiness.</small></div>'+
  '<div class="listitem"><small>Collection readiness</small>'+(reason?'<span class="badge amber">Cannot start</span><br><small>'+esc(reason)+'</small>':'<span class="badge green">Ready</span>')+'</div>'+
  '<div class="listitem"><small>Last successful synchronisation</small>'+syncBadge(p.provider)+'</div>'+
  '<div class="listitem"><small>Active collection targets</small><strong>'+activeTargets(p.provider).length+'</strong></div>'+
  '<div class="listitem"><small>Estimated daily / monthly cost</small><strong>'+(est.configured?usd(est.dailyCost)+" / "+usd(est.monthlyCost):"Unavailable")+'</strong><br><small>'+(est.configured?est.dailyUnits+" units/day from "+est.targets+" enrolled target(s) × interval × reserved units. Estimated from configuration, not billed.":"Set a unit cost to see estimates.")+'</small></div>'+
  '<div class="listitem"><small>Daily / monthly unit budgets</small><strong>'+(num(p.daily_units)||0)+' / '+(num(p.monthly_units)||0)+'</strong></div>'+
  '<div class="listitem"><small>Unit cost · daily cap · monthly cap</small><strong>'+usd(p.unit_cost_microusd)+' · '+usd(p.daily_cost_microusd)+' · '+usd(p.monthly_cost_microusd)+'</strong></div>'+
  balanceSection(p)+
  '<div class="listitem"><small>Config version</small><strong>v'+esc(p.version)+'</strong><br><small>Updated '+esc(fmt(p.updated_at))+'</small></div>'+  (isAdmin()?btn("Configure provider",'data-lc-config="'+esc(p.provider)+'"',"small")+' '+enableControl(p):'<small class="muted">Management view is read-only.</small>')+
  '</section>';
 })
 .join("")+'</div>'+
 '<section class="panel"><h2>Pause levels</h2><p class="muted">Collection can be paused at provider level (all targets), creator level (all of a creator\'s targets) or per account target. Pausing never deletes collected observations.</p>'+
 (isAdmin()?'<div class="inline"><label class="check">Pause all targets for creator '+creatorSelect('data-lc-pause-creator')+'</label></div>':'<small class="muted">Administrators manage pause controls.</small>')+'</section>';
}
// Worker readiness is read-only from the database: while the gate stands enablement is refused
// server-side, so the button is disabled client-side too instead of sending a doomed request.
function enableControl(p){
 if(p.enabled)return btn("Pause provider",'data-lc-toggle="'+esc(p.provider)+'"',"small");
 if(!p.worker_ready)return '<button class="small" disabled aria-disabled="true" title="Blocked: the collection worker is not installed or approved.">Enable provider</button><br><small class="muted">Enablement is blocked until the server-side worker is installed and approved. Use Check balance to test the connection in the meantime.</small>';
 return btn("Enable provider",'data-lc-toggle="'+esc(p.provider)+'"',"small");
}
function creatorSelect(attr){
 return '<select '+attr+'><option value="">Choose creator…</option>'+state.creators.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.display_name||c.id)+'</option>').join("")+'</select>';
}

function jobsView(){
 const rows=state.jobs.map(j=>{
  const queued=j.status==='queued'||j.status==='leased';
  return '<tr><td><small>'+esc(j.id.slice(0,8))+'</small></td><td>'+esc(j.provider)+'</td><td>'+esc(j.kind)+'</td><td>'+esc(creatorName(j.creator_id))+'<br><small>'+esc(j.account_id)+'</small></td><td><span class="badge '+(j.status==='succeeded'?"green":j.status==='leased'?"amber":j.status==='queued'?"gray":"red")+'">'+(STATUS_LABEL[j.status]||esc(j.status))+'</span>'+(queued?' <small class="muted">Not yet collected</small>':'')+'</td><td>'+j.attempts+'/'+j.max_attempts+'</td><td>'+esc(fmt(j.queued_at))+'</td><td>'+esc(fmt(j.completed_at))+(j.safe_error_code?'<br><small class="danger">'+esc(j.safe_error_code)+'</small>':"")+'</td></tr>';
 });
 return '<section class="panel"><h2>Job history</h2><p class="muted">Queuing is not synchronisation: queued or leased jobs have not collected data. Terminal states are succeeded, failed, cancelled and discarded.</p>'+tableWrap(["Job","Provider","Kind","Account","Status","Attempts","Queued","Completed / error"],rows)+'</section>';
}
function attemptsView(){
 return '<section class="panel"><h2>Collection attempts</h2><p class="muted">Reserved units are budgeted before the call; reported units come back from the worker. A gap means the outcome was unknown.</p>'+tableWrap(["Attempt","Job","Provider","#","Reserved units","Reported units","Outcome","HTTP","Reserved cost","Finished"],state.attempts.map(a=>'<tr><td><small>'+esc(a.id.slice(0,8))+'</small></td><td><small>'+esc((a.job_id||"").slice(0,8))+'</small></td><td>'+esc(a.provider)+'</td><td>'+a.attempt_no+'</td><td>'+(num(a.reserved_units)??"—")+'</td><td>'+(num(a.reported_units)??"<span class='muted'>Unknown</span>")+'</td><td>'+(a.outcome?'<span class="badge '+(a.outcome==='succeeded'?"green":"red")+'">'+esc(a.outcome)+'</span>':"<span class='muted'>In flight</span>")+'</td><td>'+(a.http_status??"—")+'</td><td>'+usd(a.reserved_cost_microusd)+'</td><td>'+esc(fmt(a.finished_at))+(a.safe_error_code?'<br><small class="danger">'+esc(a.safe_error_code)+'</small>':"")+'</td></tr>'))+'</section>';
}
function usageView(){
 const byDay=new Map();
 for(const u of state.usage){
  const k=u.usage_day;
  const g=byDay.get(k)||{reserved:0,budgeted:0,reported:0,unknown:0,reservedCost:0,budgetedCost:0};
  g.reserved+=num(u.reserved_units)||0;g.budgeted+=num(u.budgeted_units)||0;g.reported+=num(u.reported_units)||0;
  g.unknown+=num(u.unknown_reported_attempts)||0;g.reservedCost+=Number(u.reserved_cost_microusd)||0;g.budgetedCost+=Number(u.budgeted_cost_microusd)||0;
  byDay.set(k,g);
 }
 const days=[...byDay.entries()].sort((a,b)=>b[0].localeCompare(a[0])).slice(0,14);
 const maxU=Math.max(1,...days.map(([,g])=>g.reserved));
 return '<div class="split"><section class="panel"><h2>Daily usage (UTC)</h2><p class="muted">Reserved, budgeted and reported units are kept separate; unknown counts are attempts whose reported usage never arrived. Costs convert integer micro-USD for display and are estimates, not billing.</p>'+
 (days.length?tableWrap(["UTC day","Reserved","Budgeted","Reported","Unknown attempts","Reserved cost"],days.map(([d,g])=>'<tr><td>'+esc(d)+'</td><td>'+g.reserved+'</td><td>'+g.budgeted+'</td><td>'+g.reported+'</td><td>'+(g.unknown?'<span class="badge amber">'+g.unknown+'</span>':'0')+'</td><td>'+usd(g.reservedCost)+'</td></tr>')):'<p class="muted">No usage recorded yet.</p>')+
 '<h2 style="margin-top:18px">Reserved units, last 14 days</h2><div class="si-chart">'+days.slice().reverse().map(([,g])=>'<div><span>'+g.reserved+'</span><div class="si-col"><i style="height:'+Math.round(g.reserved/maxU*100)+'%"></i></div><small>'+esc(String(d).slice(5))+'</small></div>').join("")+'</div></section>'+
 '<section class="panel"><h2>Monthly totals (current records)</h2><p class="muted">Provider budget configuration and estimated run-rates.</p>'+state.providers.map(p=>{const est=costEstimate(p.provider);return '<div class="listitem"><span>'+esc(p.provider)+' — budgeted '+usd(p.monthly_cost_microusd)+' / '+(num(p.monthly_units)||0)+' units</span><strong>'+(est.configured?"Est. run-rate "+usd(est.monthlyCost)+"/mo":"Run-rate unavailable")+'</strong></div>'}).join("")+(isAdmin()?'<div class="inline" style="margin-top:12px">'+btn("Export usage CSV",'data-lc-export="usage"',"small")+'</div>':"")+'</section></div>';
}
function tableWrap(headers,rows){return '<div class="tablewrap"><table><thead><tr>'+headers.map(h=>'<th>'+h+'</th>').join("")+'</tr></thead><tbody>'+rows.join("")+'</tbody></table>'+(!rows.length?'<div class="empty">No matching records.</div>':"")+'</div>'}

// --- Targets management ---
export function targetsView(){
 if(!t.signedIn())return headless("Collection Targets","Sign in to manage collection enrolment.")+'<div class="panel"><p class="muted">Available to authenticated staff only.</p></div>';
 if(state.loading&&!state.loaded)return headless("Collection Targets","Reading…")+'<div class="panel"><p class="muted">Loading…</p></div>';
 if(state.error&&!state.loaded)return headless("Collection Targets","Live data error")+'<div class="panel"><div class="note warning"><strong>'+esc(state.error)+'</strong></div>'+retryBtn()+'</div>';
 const eligible=eligibilityQueue(), review=needsReview();
 return headless("Collection Targets","Enrol verified mapped accounts for profile or feed collection. Only administrators may enrol; every enrolment needs an explicit approval reason.")+
 '<div class="note si-note"><strong>No auto-enrolment</strong><span>Newly verified accounts appear in the eligibility queue automatically but stay unenrolled until an administrator approves a specific target. During testing no target is enabled for live collection.</span></div>'+
 '<div class="split"><section class="panel"><h2>Eligibility queue · '+eligible.length+'</h2><p class="muted">Mapped, verified, active accounts that satisfy the database eligibility rules for at least one provider. Approval is required before enrolment.</p>'+
 tableWrap(["Account","Platform","Creator","Providers available","Existing targets",""],eligible.slice(0,50).map(a=>'<tr><td><small>'+esc(a.id)+'</small><br>'+esc(a.handle||"")+'</td><td>'+esc(a.platform)+'</td><td>'+esc(creatorName(a.creator_id))+'</td><td>'+providersFor(a).join(", ")+'</td><td>'+state.targets.filter(tg=>tg.account_id===a.id).length+'</td><td>'+(isAdmin()?'<button class="small" data-lc-enroll="'+esc(a.id)+'">Enrol…</button>':'<small class="muted">Admin only</small>')+'</td></tr>'))+
 (!eligible.length?'<p class="muted">No eligible accounts yet. Newly verified mapped accounts appear here automatically.</p>':"")+'</section>'+
 '<section class="panel"><h2>Needs review · '+review.length+'</h2><p class="muted">Unmapped or unverified accounts cannot be enrolled. Assign and verify the mapping first; no automatic mapping is performed.</p>'+
 tableWrap(["Account","Platform","Reason"],review.slice(0,30).map(a=>'<tr><td><small>'+esc(a.id)+'</small></td><td>'+esc(a.platform)+'</td><td>'+esc(reviewReason(a))+'</td></tr>'))+
 (!review.length?'<p class="muted">Nothing waiting for review.</p>':"")+'</section></div>'+
 '<section class="panel"><h2>Enrolled targets · '+state.targets.length+'</h2>'+tableWrap(["Target","Account","Creator","Provider / kind","Purpose","Interval","Priority","State","Version",""],state.targets.map(tg=>'<tr><td><small>'+esc(tg.id.slice(0,8))+'</small></td><td><small>'+esc(tg.account_id)+'</small></td><td>'+esc(creatorName(tg.creator_id))+'</td><td>'+esc(tg.provider)+' / '+esc(tg.kind)+'</td><td>'+esc(tg.purpose)+'</td><td>'+tg.interval_minutes+'m</td><td>'+tg.priority+'</td><td>'+(tg.enabled?'<span class="badge green">Enabled</span>':'<span class="badge gray">Paused</span>')+'</td><td>v'+esc(tg.version)+'</td><td>'+(isAdmin()?btn(tg.enabled?"Pause":"Resume",'data-lc-target-toggle="'+esc(tg.id)+'"',"small"):'')+'</td></tr>'))+
 (!state.targets.length?'<p class="muted">No targets enrolled. This is expected during testing.</p>':"")+'</section>'+
 pilotView()+
 (isAdmin()?'<div class="inline">'+btn("Export targets CSV",'data-lc-export="targets"',"small")+'</div>':"")+
 (state.queueResult!==null?'<div class="note"><strong>Queue result: '+esc(String(state.queueResult))+' job(s) queued.</strong><p>Queued jobs have not collected anything; see Job history for their outcome.</p></div>':"");
}
function pilotView(){
 const pilots=state.targets.filter(tg=>tg.purpose==='pilot');
 if(!pilots.length)return "";
 return '<section class="panel"><h2>Pilot comparison</h2><p class="muted">Pilot targets compared against primary targets on the same account and kind, before wider rollout.</p>'+tableWrap(["Account / kind","Pilot provider","Primary provider","Pilot interval","Primary interval","Decision"],pilots.map(pv=>{
  const primary=state.targets.find(tg=>tg.account_id===pv.account_id&&tg.kind===pv.kind&&tg.purpose==='primary');
  return '<tr><td><small>'+esc(pv.account_id)+'</small> '+esc(pv.kind)+'</td><td>'+esc(pv.provider)+' · '+pv.interval_minutes+'m</td><td>'+(primary?esc(primary.provider)+' · '+primary.interval_minutes+'m':'<span class="muted">None enrolled</span>')+'</td><td>'+(pv.enabled?"Enabled":"Paused")+'</td><td>'+(primary?(primary.enabled?"Enabled":"Paused"):"—")+'</td><td><span class="muted">Comparison only; no automated decision</span></td></tr>';
 }))+'</section>';
}
function providersFor(a){
 return t.collectionEligiblePlatforms ? ["hikerapi","scrapecreators"].filter(p=>t.collectionPlatformAllowed(p,a.platform)) : [];
}
function accountEligible(a){
 return !a.archived_at&&a.mapping_verified_at&&a.account_status&&a.account_status!=="deleted";
}
function eligibilityQueue(){
 const cby=new Map(state.creators.map(c=>[String(c.id),c]));
 return state.accounts.filter(a=>{
  if(!accountEligible(a))return false;
  const c=cby.get(String(a.creator_id));
  return c&&c.status==="active"&&!c.archived_at&&providersFor(a).length;
 });
}
function needsReview(){
 return state.accounts.filter(a=>!accountEligible(a));
}
function reviewReason(a){
 if(a.archived_at)return "Archived account";
 if(!a.mapping_verified_at)return "Mapping not verified";
 if(a.account_status==="deleted")return "Account status is deleted";
 return "Account status: "+(a.account_status||"unknown");
}

// --- Modals ---
function conflictRtn(err){
 const c=classifyError(err);
 state.conflict=c.kind==="conflict"?c.message:null;
 toast(c.message);invalidate();run();
}
function configModal(provider){
 const p=providerRow(provider);if(!p)return;
 state.configFor=provider;
 showModalTo('Configure '+provider+' · v'+p.version,
  '<form id="lc-form" class="fieldgrid">'+
  '<div class="note full">Worker readiness is read from the database and cannot be changed here. Enabling is refused by the database while the worker is not approved.</div>'+
  labelIn("Daily unit budget",inNum("daily_units",p.daily_units,0))+
  labelIn("Monthly unit budget",inNum("monthly_units",p.monthly_units,0))+
  labelIn("Unit cost (micro-USD, integer)",inNum("unit_cost_microusd",p.unit_cost_microusd,0))+
  labelIn("Daily cost cap (micro-USD)",inNum("daily_cost_microusd",p.daily_cost_microusd,0))+
  labelIn("Monthly cost cap (micro-USD)",inNum("monthly_cost_microusd",p.monthly_cost_microusd,0))+
  '<label class="check full"><input type="checkbox" name="enabled" '+(p.enabled?"checked":"")+'>Provider enabled (requires worker readiness and approved budgets)</label>'+
  '</form>');
 document.querySelector("#lc-form").onsubmit=async e=>{
  e.preventDefault();
  const d=Object.fromEntries(new FormData(e.target));
  const payload={enabled:!!d.enabled,daily_units:Math.max(0,Math.round(Number(d.daily_units)||0)),monthly_units:Math.max(0,Math.round(Number(d.monthly_units)||0)),unit_cost_microusd:Math.max(0,Math.round(Number(d.unit_cost_microusd)||0)),daily_cost_microusd:Math.max(0,Math.round(Number(d.daily_cost_microusd)||0)),monthly_cost_microusd:Math.max(0,Math.round(Number(d.monthly_cost_microusd)||0))};
  try{
   await t.collectionConfig(provider,Number(p.version),payload);
   closeModal();toast("Provider configuration saved");invalidate();run();
  }catch(err){conflictRtn(err)}
 };
}
function enrollModal(accountId){
 const a=state.accounts.find(x=>x.id===accountId);if(!a)return;
 const ps=providersFor(a);
 if(!ps.length){toast("This account's platform is not eligible for either provider.");return}
 state.enrollFor=accountId;
 showModalTo('Enrol '+ (a.handle||a.id) +' ('+a.platform+')',
  '<form id="lc-form" class="fieldgrid">'+
  '<div class="note full">Enrolment requires an explicit approval reason and is version-checked. The database re-verifies mapping, verification and account state at save time.</div>'+
  labelIn("Provider",'<select name="provider">'+ps.map(p=>'<option value="'+p+'">'+esc(p==='hikerapi'?'HikerAPI':'ScrapeCreators')+'</option>').join("")+'</select>')+
  labelIn("Collection kind",'<select name="kind"><option value="profile">profile</option><option value="feed">feed</option></select>')+
  labelIn("Purpose",'<select name="purpose"><option value="primary">primary</option><option value="pilot">pilot</option></select>')+
  labelIn("Interval (minutes)",inNum("interval_minutes",1440,15))+
  labelIn("Priority (lower runs first)",inNum("priority",100,1))+
  labelIn("Max units per call",inNum("max_units_per_call",1,1))+
  labelIn("Max attempts",inNum("max_attempts",3,1))+
  labelIn("Approval reason (required)",'<textarea name="approval_reason" required placeholder="Why this account and provider, now?"></textarea>',"full")+
  '<label class="check full"><input type="checkbox" name="enabled">Enabled immediately (leave unticked to enrol paused during testing)</label>'+
  '</form>');
 document.querySelector("#lc-form").onsubmit=async e=>{
  e.preventDefault();
  const d=Object.fromEntries(new FormData(e.target));
  if(!String(d.approval_reason).trim()){toast("An approval reason is required.");return}
  const payload={enabled:!!d.enabled,purpose:d.purpose,interval_minutes:Math.max(15,Math.round(Number(d.interval_minutes)||1440)),priority:Math.max(1,Math.round(Number(d.priority)||100)),max_units_per_call:Math.max(1,Math.round(Number(d.max_units_per_call)||1)),max_attempts:Math.max(1,Math.round(Number(d.max_attempts)||3)),approval_reason:String(d.approval_reason).trim()};
  try{
   await t.collectionTarget(accountId,d.provider,d.kind,null,payload);
   closeModal();toast("Target saved");invalidate();run();
  }catch(err){conflictRtn(err)}
 };
}
async function targetToggle(id){
 const tg=state.targets.find(x=>x.id===id);if(!tg)return;
 const enable=!tg.enabled;
 try{
  await t.collectionTarget(tg.account_id,tg.provider,tg.kind,Number(tg.version),{enabled:enable,approval_reason:enable?"Re-enabled after review":"Paused by administrator"});
  toast(enable?"Target resumed":"Target paused; past observations kept");invalidate();run();
 }catch(err){conflictRtn(err)}
}
async function providerToggle(provider){
 const p=providerRow(provider);
 try{
  await t.collectionConfig(provider,Number(p.version),{enabled:!p.enabled,daily_units:p.daily_units||0,monthly_units:p.monthly_units||0,unit_cost_microusd:p.unit_cost_microusd||0,daily_cost_microusd:p.daily_cost_microusd||0,monthly_cost_microusd:p.monthly_cost_microusd||0});
  toast(!p.enabled?"Provider enabled":"Provider paused");invalidate();run();
 }catch(err){conflictRtn(err)}
}
async function pauseCreator(creatorId){
 const list=state.targets.filter(tg=>String(tg.creator_id)===String(creatorId)&&tg.enabled);
 if(!list.length){toast("No enabled targets for this creator.");return}
 let ok=0,fail=0;
 for(const tg of list){
  try{await t.collectionTarget(tg.account_id,tg.provider,tg.kind,Number(tg.version),{enabled:false,approval_reason:"Creator-level pause"});ok++}
  catch(err){
   const c=classifyError(err);
   if(c.kind==="conflict"){try{const fresh=(await t.loadCollectionTargets()).find(x=>x.id===tg.id);if(fresh){await t.collectionTarget(tg.account_id,tg.provider,tg.kind,Number(fresh.version),{enabled:false,approval_reason:"Creator-level pause"});ok++;continue}}catch{fail++;continue}}
   fail++;
  }
 }
 toast("Creator pause: "+ok+" paused, "+fail+" failed");invalidate();run();
}
async function queueJobs(){
 const limit=Math.max(1,Math.min(100,Math.round(Number(state.queueLimit)||25)));
 try{
  const n=await t.collectionEnqueue(limit);
  state.queueResult=n;toast(n+" job(s) queued");
 }catch(err){
  const c=classifyError(err);
  state.queueResult=null;toast(c.message);
 }
 R();
}
function exportWhich(which){
 if(which==='usage'){
  const rows=[["provider","usage_day","attempts","reserved_units","budgeted_units","reported_units","unknown_reported_attempts","reserved_cost_usd","budgeted_cost_usd"],...state.usage.map(u=>[u.provider,u.usage_day,u.attempts,u.reserved_units,u.budgeted_units,u.reported_units,u.unknown_reported_attempts,u.reserved_cost_microusd==null?"":Number(u.reserved_cost_microusd)/1e6,u.budgeted_cost_microusd==null?"":Number(u.budgeted_cost_microusd)/1e6])];
  downloadCsv("api-usage.csv",rows);
 }else if(which==='targets'){
  const rows=[["target_id","account_id","creator","provider","kind","purpose","enabled","interval_minutes","priority","version","approval_reason"],...state.targets.map(tg=>[tg.id,tg.account_id,creatorName(tg.creator_id),tg.provider,tg.kind,tg.purpose,tg.enabled,tg.interval_minutes,tg.priority,tg.version,tg.approval_reason])];
  downloadCsv("collection-targets.csv",rows);
 }
}
function downloadCsv(name,rows){
 const csv=rows.map(r=>r.map(x=>'"'+String(x??'').replace(/"/g,'""')+'"').join(",")).join("\n");
 if(hooks.download)hooks.download(name,csv,"text/csv");
}

// Shared modal helpers driven by the host app's modal element.
let hostModal=null;
export function attachModal(el){hostModal=el}
function showModalTo(title,body){
 if(hostModal){
  hostModal.innerHTML='<div class="modalhead"><h2>'+esc(title)+'</h2><button data-lc-close aria-label="Close">×</button></div><div class="modalbody">'+body+'</div><div class="modalfoot">'+btnHtml("Cancel",'data-lc-close')+'<button class="primary" type="submit" form="lc-form">Save</button></div>';
  if(!hostModal.open)hostModal.showModal();
 }
}
function btnHtml(txt,attr){return '<button class="" '+attr+'>'+txt+'</button>'}
function btn(txt,action,cls=""){return '<button class="'+cls+'" '+action+'>'+txt+'</button>'}
function closeModal(){if(hostModal&&hostModal.open)hostModal.close()}
function labelIn(s,html,cls=""){return '<label class="'+cls+'">'+s+html+'</label>'}
function inNum(name,val,min){return '<input name="'+name+'" type="number" min="'+min+'" step="1" value="'+esc(val==null?"":String(val))+'">'}

// --- Event delegation ---
document.addEventListener("click",e=>{
 let el=e.target.closest("[data-lc-tab],[data-lc-retry],[data-lc-config],[data-lc-toggle],[data-lc-enroll],[data-lc-target-toggle],[data-lc-queue],[data-lc-export],[data-lc-close],[data-lc-livestatus],[data-lc-balance]");
 if(!el)return;
 const d=el.dataset;
 if(d.lcClose!==undefined){closeModal();return}
 if(d.lcTab!==undefined){state.tab=d.lcTab;R();return}
 if(d.lcRetry!==undefined){invalidate();run();return}
 if(d.lcConfig!==undefined){configModal(d.lcConfig);return}
 if(d.lcToggle!==undefined){providerToggle(d.lcToggle);return}
 if(d.lcEnroll!==undefined){enrollModal(d.lcEnroll);return}
 if(d.lcTargetToggle!==undefined){targetToggle(d.lcTargetToggle);return}
 if(d.lcQueue!==undefined){queueJobs();return}
 if(d.lcExport!==undefined){exportWhich(d.lcExport);return}
 if(d.lcLivestatus!==undefined){loadLiveStatus();return}
 if(d.lcBalance!==undefined){checkBalance(d.lcBalance);return}
});
document.addEventListener("change",e=>{
 if(e.target.dataset.lcPauseCreator!==undefined){
  const v=e.target.value;e.target.value="";
  if(v&&isAdmin())pauseCreator(v);
 }
});

export function createCollectionLive(ctx){
 hooks.render=ctx.render||null;hooks.toast=ctx.toast||null;hooks.navigate=ctx.navigate||null;hooks.download=ctx.download||null;
 if(ctx.modal)attachModal(ctx.modal);
 return {run,centreView,targetsView,invalidate,reset,loadLiveStatus,checkBalance};
}
export {run as ensure};
export const __test={costEstimate,eligibilityQueue,needsReview,reviewReason,classifyError,usd,providersFor,accountEligible,state:()=>state,syncBadge,badgeForTs,STATUS_LABEL,collectionEligiblePlatforms:t.collectionEligiblePlatforms,collectionPlatformAllowed:t.collectionPlatformAllowed,credentialView,cannotStartReason,balanceHeadline,liveRowFor,effectiveCred,RECHECK_SECONDS,providersView,enableControl};
