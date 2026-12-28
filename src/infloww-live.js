// Phase 7A/7B: Infloww connection card, creator import preview and reviewed import workspace.
// Uses the deployed ccm-infloww-preview and ccm-infloww-stage edge functions through the
// authenticated transport. Administrator-only end to end: management and signed-out users
// never invoke the functions and never see credential results or creator information.
// 7B adds reviewed staging: every batch carries an app-generated UUID (even for page 1),
// only page/cursor/limit are ever sent, batches can be cancelled and resumed, review unlocks
// only when the batch reports ready, grouping is an explicit atomic confirmed action (create /
// link / reject, max 50 rows, reason required), and stale versions reload instead of retrying.
// Matching uses the external Infloww ID as the stable identity — never name or username.
import * as t from './supabase-historical.js';

const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=v=>v?new Date(v).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}):"—";
const hooks={render:null,toast:null};
function R(){if(hooks.render)hooks.render()}
function toast(msg){if(hooks.toast)hooks.toast(msg)}

const PAGE_SIZE=25,MAX_LIMIT=100,COOLDOWN_SECONDS=60,MAX_PAGES=200;
const GROUP_MAX=50;
const ACCOUNT_TYPES=['main','free','oftv','vip','other','unclassified'];

let state={
 card:null,cardState:null,cardError:null,testBusy:false,testCooldown:0,testError:null,
 previewState:null,previewError:null,denied:false,
 creators:[],pagesLoaded:0,loadedTotal:null,allLoaded:false,nextCursor:null,
 loadingMore:false,loadAll:false,cancelRequested:false,
 search:'',reviewSearch:'',matched:[],unmatched:[],ambiguous:[],masters:null,
 stage:null,batches:[],batchesState:null,batchesError:null,iwAccounts:[],
 rows:[],reviewState:null,reviewError:null,
 selection:new Set(),draft:{action:'create',name:'',creatorId:'',reason:''},
 typeChoices:new Map(),groupError:null,groupBusy:false,
 results:null,summary:null,createdCount:0,
 groups:[],gUnmatched:[],gAmbiguous:[],gLoadedBatch:null,gBusy:false,gError:null,
 gBulk:null,gConfirm:false,gExpanded:new Set(),gCombinePick:null,gTab:'groups',batchCounts:{}
};
function freshState(){
 return {card:null,cardState:null,cardError:null,testBusy:false,testCooldown:0,testError:null,
  previewState:null,previewError:null,denied:false,
  creators:[],pagesLoaded:0,loadedTotal:null,allLoaded:false,nextCursor:null,
  loadingMore:false,loadAll:false,cancelRequested:false,
  search:'',reviewSearch:'',matched:[],unmatched:[],ambiguous:[],masters:null,
  stage:null,batches:[],batchesState:null,batchesError:null,iwAccounts:[],
  rows:[],reviewState:null,reviewError:null,
  selection:new Set(),draft:{action:'create',name:'',creatorId:'',reason:''},
  typeChoices:new Map(),groupError:null,groupBusy:false,
  results:null,summary:null,createdCount:0,
  groups:[],gUnmatched:[],gAmbiguous:[],gLoadedBatch:null,gBusy:false,gError:null,
  gBulk:null,gConfirm:false,gExpanded:new Set(),gCombinePick:null,gTab:'groups',batchCounts:{}};
}
function resetState(){state=freshState()}
export function invalidate(){resetState()}
export function reset(){resetState()}
export function getState(){return state}

const isAdmin=()=>t.signedIn()&&t.currentRole()==='admin';
const uuid=()=>typeof crypto!=='undefined'&&crypto.randomUUID?crypto.randomUUID():'11111111-2222-4333-8444-555555555555';

// --- Connection card (admin only) ---
export async function loadCard(){
 if(!isAdmin()){state.cardState='denied';R();return}
 state.cardState='loading';state.cardError=null;R();
 try{
  state.card=await t.inflowwStatus()||{};state.cardState='ok';
 }catch(err){
  state.cardState=err&&err.kind==='auth'?'expired':'error';state.cardError=err.message||'Status could not be read.';
 }
 R();
}
export async function testConnection(){
 if(!isAdmin())return;
 if(Date.now()-state.testCooldown<COOLDOWN_SECONDS*1000){toast('Please wait '+Math.ceil((state.testCooldown+COOLDOWN_SECONDS*1000-Date.now())/1000)+'s before testing again.');return}
 state.testBusy=true;state.testError=null;R();
 try{
  const res=await t.inflowwTest()||{};
  state.card={...(state.card||{}),...res,verified_at:new Date().toISOString()};
  state.cardState='ok';state.testCooldown=Date.now();
 }catch(err){
  state.testError=err.message||'Connection test failed.';
  state.testCooldown=Date.now();
 }
 state.testBusy=false;R();
}
export function centreCard(){return cardView()}
function cardView(){
 if(!isAdmin())return '<section class="panel"><h2>Infloww</h2><span class="badge gray">Read-only integration</span><p class="muted">Infloww connection details and creator import preview are administrator-only. Contact an administrator to test the connection.</p></section>';
 if(state.cardState===null)return '<section class="panel"><h2>Infloww</h2><span class="badge gray">Not checked yet</span><p class="muted">Configuration has not been read yet. Use Reload to check.</p></section>';
 if(state.cardState==='loading')return '<section class="panel"><h2>Infloww</h2><span class="badge gray">Checking configuration…</span><p class="muted">Reading credential configuration…</p></section>';
 if(state.cardState==='expired')return '<section class="panel"><h2>Infloww</h2><div class="note warning"><strong>Session expired.</strong><p>'+esc(state.cardError||'Sign in again to check the Infloww connection.')+'</p></div>'+retryCardBtn()+'</section>';
 if(state.cardState==='denied')return '<section class="panel"><h2>Infloww</h2><div class="note warning"><strong>Access denied.</strong><p>Administrator role required.</p></div></section>';
 if(state.cardState==='error')return '<section class="panel"><h2>Infloww</h2><div class="note warning"><strong>Status could not be read.</strong><p>'+esc(state.cardError||'')+'</p></div>'+retryCardBtn()+'</section>';
 const c=state.card||{};
 const keyOk=!!c.api_key_configured,oidOk=!!c.agency_oid_configured;
 const cred=c.credential_status||'unknown';
 const credBadge=cred==='verified'?'<span class="badge green">Verified</span>':cred==='configured'?'<span class="badge amber">Configured — not verified</span>':'<span class="badge red">Missing credentials</span>';
 const conn=c.verification_status||(state.card.verified_at?'Connected':'Not tested');
 return '<section class="panel"><div class="inline"><h2 style="margin:0">Infloww</h2>'+credBadge+(state.card.verified_at?' <small class="muted">Last verified '+esc(fmt(state.card.verified_at))+'</small>':'')+'</div>'+
 '<div class="listitem"><small>API key configuration</small><strong>'+(keyOk?'Configured':'Not configured')+'</strong><br><small>Held only in server-side secrets. No key material exists in this browser.</small></div>'+
 '<div class="listitem"><small>Agency OID configuration</small><strong>'+(oidOk?'Configured':keyOk?'Not configured':'—')+'</strong></div>'+
 '<div class="listitem"><small>Credential status</small>'+credBadge+'</div>'+
 '<div class="listitem"><small>Connection status (read-only)</small><strong>'+esc(conn)+'</strong>'+(c.pages_fetched!=null?' <small class="muted">'+esc(Number(c.pages_fetched).toLocaleString('en-US'))+' page(s) fetched during last test</small>':'')+'</div>'+
 (state.testError?'<div class="note warning"><strong>Connection test failed.</strong><p>'+esc(state.testError)+'</p></div>':'')+
 '<div class="inline" style="margin-top:10px"><button class="primary" data-iw-test '+(state.testBusy?'disabled':'')+'>'+(state.testBusy?'Testing connection…':'Test connection')+'</button>'+
 (state.testCooldown&&Date.now()-state.testCooldown<COOLDOWN_SECONDS*1000?'<small class="muted"> Next test available in '+Math.ceil((state.testCooldown+COOLDOWN_SECONDS*1000-Date.now())/1000)+'s.</small>':'')+
 '</div>'+
 '<p class="muted" style="margin-top:8px">Reviewed creator import lives under Creator Management → Infloww Creator Import.</p>'+
 '</section>';
}
function retryCardBtn(){return '<div class="inline" style="margin-top:10px"><button class="small" data-iw-reload-card>Reload</button></div>'}

// --- Import workspace page ---
export function previewView(){
 if(!t.signedIn())return headless("Infloww Creator Import","Sign in to view the reviewed Infloww creator import.")+'<div class="panel"><p class="muted">Available to administrators only.</p></div>';
 if(!isAdmin())return headless("Infloww Creator Import","Access denied")+'<div class="panel"><div class="note warning"><strong>Access denied.</strong><p>Administrator role required. Your staff role is not permitted to view Infloww creator data.</p></div></div>';
 if(state.previewState==='expired')return headless("Infloww Creator Import","Session expired")+'<div class="panel"><div class="note warning"><strong>Your session has expired.</strong><p>'+esc(state.previewError||'Sign in again to continue.')+'</p></div>'+previewRetryBtn()+'</div>';
 if(state.previewState==='denied')return headless("Infloww Creator Import","Access denied")+'<div class="panel"><div class="note warning"><strong>Access denied.</strong><p>'+esc(state.previewError||'Administrator role required.')+'</p></div></div>';
 if(state.previewState==='error'&&!state.stage)return headless("Infloww Creator Import","Preview error")+'<div class="panel"><div class="note warning"><strong>The preview could not be loaded.</strong><p>'+esc(state.previewError||'')+'</p></div>'+previewRetryBtn()+'</div>';
 return headless("Infloww Creator Import","Stage live Infloww accounts into a reviewed batch, then group each account under a new or existing master creator. Nothing is imported without an explicit confirmed decision.")+
  batchSelectorView()+
  stageView()+
  reviewView()+
  '<div class="split"><section class="panel">'+toolbar()+tableBlock()+'</section></div>'+
  summaryView();
}
function headless(title,sub){return '<div class="header"><div><h1>'+esc(title)+'</h1><p>'+esc(sub)+'</p></div></div>'}
function previewRetryBtn(){return '<div class="inline" style="margin-top:10px"><button class="small" data-iw-reload>Reload</button></div>'}

// --- Batch selector: view-only navigation between EXISTING batches. Counts come from
// full database row reads (accurate beyond one page). Never creates a batch. ---
async function countRowsFor(batchId){
 try{
  const rows=await t.loadInflowwRows(batchId);
  const pending=rows.filter(r=>r.status==='pending').length;
  state.batchCounts[batchId]={pending,total:rows.length};
 }catch{state.batchCounts[batchId]=null}
 R();
}
function batchLabel(b){
 const c=state.batchCounts[b.id];
 const counts=c?(' · '+c.pending+' pending of '+c.total+' account(s)'):'';
 return (b.status==='ready'?'Ready for review':'Collecting')+' — '+b.id.slice(0,8)+'…'+counts;
}
function batchSelectorView(){
 if(state.batchesState!=='ok'||!state.batches.length)return '';
 let h='<section class="panel"><h2>Import batches</h2><p class="muted">Pick an existing batch to review. Batches are never created automatically — use “Start new import batch” below if you need one.</p>';
 h+='<div class="kan-filters" style="grid-template-columns:minmax(280px,1fr);align-items:end"><label>Existing import batches <select data-iw-batch-pick>'+
  ['<option value="">— Choose a batch —',...state.batches.map(b=>'<option value="'+esc(b.id)+'" '+(state.stage&&state.stage.batchId===b.id?'selected':'')+'>'+esc(batchLabel(b)))].join('')+
  '</select></label></div>';
 return h+'</section>';
}
export async function pickBatch(batchId){
 if(!isAdmin()||!batchId)return;
 const b=state.batches.find(x=>x.id===batchId);
 if(!b)return;
 countRowsFor(batchId);
 if(b.status==='collecting'){await resumeBatch(batchId);return}
 await openReviewBatch(batchId);
}
export function gTab(name){
 state.gTab=name==='manual'?'manual':'groups';
 R();
}

// --- 7B extension: suggested creator groups workspace ---
// Client-side suggestions only. Never auto-approves: every approval is an explicit
// confirmed ccm_infloww_review_group call, per group. Manual decisions (groups,
// classifications, proposed names, queues) persist in browser storage keyed by the
// administrator user ID and batch ID — no schema change, isolated per admin and batch.
const TYPE_SUFFIX_RE=/(?:[-_ .]+(?:free|vip|oftv|main|tv|onlyfans|of|page|official)|free|vip|oftv)+$/gi;
const GENERIC_TOKENS=new Set(['free','vip','oftv','main','of','onlyfans','page','official','tv','real','the','officially','content','xxx','fans','fan']);
const STOP_WORDS=new Set(['free','vip','oftv','main','onlyfans','of','page','official','tv','the','real','account','acct']);
const AMBIGUOUS_NAMES=new Set(['lauren','julia','steph','stephanie','alex','alexa','sophia','sofia','emma','kate','katie','mia','anna','maria','jess','jessica','sam','samantha','taylor','jordan','casey','riley','morgan']);
const GENERIC_USER_RE= /^(u|user|acc|account|creator|model|girl|profile|of|fan|fans)[-_]?\d+$/i;
const STORAGE_PREFIX='ccm-infloww-groups:';
function storageKey(){return STORAGE_PREFIX+(t.currentUserId()||'anon')+':'+(state.stage?state.stage.batchId:'none')}
function saveGroups(){
 if(typeof localStorage==='undefined')return;
 try{localStorage.setItem(storageKey(),JSON.stringify({groups:state.groups,gUnmatched:state.gUnmatched,gAmbiguous:state.gAmbiguous,types:[...state.typeChoices]}))}catch{ }
}
function loadGroups(){
 if(typeof localStorage==='undefined')return false;
 try{
  const raw=localStorage.getItem(storageKey());
  if(!raw)return false;
  const data=JSON.parse(raw);
  if(!Array.isArray(data.groups))return false;
  state.groups=data.groups;state.gUnmatched=Array.isArray(data.gUnmatched)?data.gUnmatched:[];
  state.gAmbiguous=Array.isArray(data.gAmbiguous)?data.gAmbiguous:[];
  state.typeChoices=new Map(Array.isArray(data.types)?data.types:[]);
  return true;
 }catch{return false}
}
// Username root: lowercase, strip type suffixes (_free, .tv, vip, -oftv, 6.2-like
// version tails) and generic filler, so adelinefrost / freefrost share one root.
function usernameRoot(u){
 let s=String(u||'').trim().toLowerCase();
 if(!s)return '';
 s=s.replace(/^[^a-z0-9]+/,'').replace(/[^a-z0-9]+$/,'');
 if(GENERIC_USER_RE.test(s))return '';
 s=s.replace(/\.\d+$|_\d+(?:\.\d+)?$/,'');
 s=s.replace(TYPE_SUFFIX_RE,'');
 s=s.replace(/^(?:the|real|official|its|im|iam)[-_]/,'');
 // Leading type words too: "freefrost" is the free page of "frost"/"adelinefrost".
 s=s.replace(/^(?:free|vip|oftv|main|official)(?=[a-z0-9]{3})/,'');
 s=s.replace(/[^a-z0-9]/g,'');
 if(GENERIC_USER_RE.test(s))return '';
 return s.length>=3?s:'';
}
// Name tokens: normalized lowercase words with filler words removed. A name with a
// single meaningful token left is a first-name-only signal — never a grouping basis.
function nameTokens(name){
 const toks=String(name||'').toLowerCase().replace(/[^a-z0-9 ]/g,' ').split(/\s+/).filter(Boolean);
 const kept=toks.filter(w=>!STOP_WORDS.has(w));
 return kept.length?kept:toks.filter(Boolean);
}
function detectType(row){
 const hay=[row.source_username||'',row.source_nickname||'',row.source_name||''].join(' ').toLowerCase();
 if(/\bmain\b/.test(hay))return 'main';
 if(/vip/.test(hay))return 'vip';
 if(/oftv|of\s*tv/.test(hay))return 'oftv';
 if(/\bfree\b/.test(hay))return 'free';
 return 'unclassified';
}
function rowRoot(row){return usernameRoot(row.source_username)||usernameRoot(row.source_nickname)||usernameRoot(row.source_name)}
function rowTokens(row){
 const toks=nameTokens(row.source_name||row.source_nickname||'');
 return toks.length?toks:nameTokens(row.source_username||'');
}
// First-name-only (single generic first name) or a generic numbered username:
// both are flagged ambiguous, never clustered by name similarity alone.
function isAmbiguousRow(row){
 const toks=rowTokens(row);
 if(AMBIGUOUS_NAMES.has(toks[0]||'')&&toks.length===1)return true;
 if(GENERIC_USER_RE.test(String(row.source_username||'').trim().toLowerCase()))return true;
 return false;
}
function rootsOverlap(a,b){return a&&b&&(a===b||a.includes(b)||b.includes(a))}
// Clustering engine. Each account ends in exactly one place: a proposed group, the
// unmatched queue or the ambiguous queue (exclusivity invariant).
function buildSuggestions(pending){
 const groups=[],unmatched=[],ambiguous=[];
 const used=new Set();
 const roots=pending.map(rowRoot);
 const AMBROWS=pending.map(row=>isAmbiguousRow(row));
 for(let i=0;i<pending.length;i++){
  if(used.has(i)||AMBROWS[i])continue;
  const members=[i];used.add(i);
  for(let j=i+1;j<pending.length;j++){
   if(used.has(j)||AMBROWS[j])continue;
   if(rootsOverlap(roots[i],roots[j])&&roots[i].length>=4){members.push(j);used.add(j)}
  }
  if(members.length>1)groups.push(members);
  else unmatched.push(i);
 }
 for(let i=0;i<pending.length;i++){
  if(AMBROWS[i]&&!used.has(i))ambiguous.push(i);
 }
 const labelFor=(idx)=>{
  const r=pending[idx];
  const nm=nameTokens(r.source_name||'');
  if(nm.length)return nm.map(w=>w[0].toUpperCase()+w.slice(1)).join(' ');
  const rt=roots[idx];
  return rt?rt[0].toUpperCase()+rt.slice(1):(rowLabel(r));
 };
 return {
  groups:groups.map(members=>{
   const rows=members.map(i=>pending[i]);
   const root=roots[members[0]];
   const sameNames=new Set(rows.map(r=>nameTokens(r.source_name||'').join(' ')));
   const multiRoots=new Set(members.map(i=>roots[i]));
   let confidence,reasons;
   if(multiRoots.size===1&&sameNames.size===1){confidence='high';reasons=['Same username root “'+root+'”','Same name across every account']}
   else if(multiRoots.size===1){confidence='medium';reasons=['Shared username root “'+root+'”','Display names differ — check the classification of each account']}
   else {confidence='low';reasons=['Related usernames (e.g. “'+root+'” and “'+[...multiRoots].slice(1).join('”, “')+'”) but different display names']}
   return {id:'grp-'+root+'-'+members[0],rows,root,label:labelFor(members[0]),confidence,reasons};
  }),
  unmatched:unmatched.map(i=>pending[i]),
  ambiguous:pending.filter((r,i)=>AMBROWS[i])
 };
}
// Regeneration: fills ONLY accounts with no manual decision yet. Existing groups,
// edited names, classifications, queues and reviewed flags are never overwritten.
function regenerateGroups(){
 const pending=pendingRows();
 const assigned=new Set();
 for(const g of state.groups)for(const rid of g.rowIds)assigned.add(rid);
 for(const rid of state.gUnmatched)assigned.add(rid);
 for(const rid of state.gAmbiguous)assigned.add(rid);
 const fresh=pending.filter(r=>!assigned.has(r.id));
 if(!fresh.length){R();return}
 const res=buildSuggestions(fresh);
 for(const g of res.groups){
  const dup=state.groups.find(x=>x.root===g.root);
  if(dup){for(const r of g.rows)if(!dup.rowIds.includes(r.id))dup.rowIds.push(r.id)}
  else state.groups.push({id:g.id,root:g.root,name:g.label,confidence:g.confidence,reasons:g.reasons,rowIds:g.rows.map(r=>r.id),reviewed:false,action:'create',creatorId:null});
 }
 for(const r of res.unmatched)if(!state.gUnmatched.includes(r.id))state.gUnmatched.push(r.id);
 for(const r of res.ambiguous)if(!state.gAmbiguous.includes(r.id))state.gAmbiguous.push(r.id);
 R();
}
// Sync stored groups with the authoritative row list: keeps manual groups whose rows
// are still pending, drops groups fully resolved, drops queued ids that resolved.
function syncGroupState(){
 const pendingIds=new Set(pendingRows().map(r=>r.id));
 state.groups=state.groups.filter(g=>g.rowIds.some(id=>pendingIds.has(id)));
 for(const g of state.groups)g.rowIds=g.rowIds.filter(id=>pendingIds.has(id));
 state.gUnmatched=state.gUnmatched.filter(id=>pendingIds.has(id));
 state.gAmbiguous=state.gAmbiguous.filter(id=>pendingIds.has(id));
}
function groupAccountTotals(){
 let accounts=0,create=0,link=0;
 for(const g of state.groups){
  accounts+=g.rowIds.length;
  if(g.action==='create')create++;else link++;
 }
 return {groups:state.groups.length,accounts,create,link};
}
function bulkPlan(){
 return state.groups.filter(g=>g.reviewed).map(g=>({id:g.id,name:g.name,action:g.action,creatorId:g.creatorId,rows:g.rowIds.map(id=>state.rows.find(r=>r.id===id)).filter(Boolean)}));
}
function groupById(id){return state.groups.find(g=>g.id===id)}
function groupRows(g){return g.rowIds.map(id=>state.rows.find(r=>r.id===id)).filter(Boolean)}
function openGroups(){
 if(!reviewVisible())return;
 if(state.gLoadedBatch===state.stage.batchId)return;
 state.gLoadedBatch=state.stage.batchId;
 if(loadGroups()){syncGroupState();saveGroups()}
 else{state.groups=[];state.gUnmatched=[];state.gAmbiguous=[];regenerateGroups();saveGroups()}
}
function groupView(){
 if(!reviewVisible()||state.reviewState!=='ok')return '';
 openGroups();
 const pending=pendingRows();
 const totals=groupAccountTotals();
 const queued=state.gUnmatched.length+state.gAmbiguous.length;
 let h='<section class="panel" style="margin-top:16px"><h2>Suggested creator groups</h2>';
 h+='<p class="muted">Suggestions come from shared username roots and names — nothing is grouped, imported or approved automatically. Every account sits in at most one group or one queue, and manual decisions are saved for this batch and administrator.</p>';
 h+='<div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">'+
  kpiBox('Pending accounts',String(pending.length))+
  kpiBox('Proposed groups',String(totals.groups))+
  kpiBox('Accounts in groups',String(totals.accounts))+
  kpiBox('Unmatched queue',String(state.gUnmatched.length))+
  kpiBox('Ambiguous queue',String(state.gAmbiguous.length))+'</div>';
 if(state.gError)h+='<div class="note warning"><strong>'+esc(state.gError)+'</strong></div>';
 h+='<div class="inline" style="margin:10px 0"><button class="small" data-iw-groups-regen>Regenerate suggestions for new accounts</button><small class="muted">Fills only accounts without a manual decision — existing groups, names and queues are kept.</small></div>';
 if(!state.groups.length&&!state.gUnmatched.length&&!state.gAmbiguous.length)h+='<p class="muted">No pending accounts to suggest from.</p>';
 h+=state.groups.map(groupCard).join('');
 h+=queueBlock('Unmatched accounts',state.gUnmatched,'These accounts share no confident username root with another account. Group them manually using the review table above.');
 h+=queueBlock('Ambiguous accounts — manual review required',state.gAmbiguous,'Flagged because grouping by a shared first name or a generic username is never enough. Decide each account explicitly.');
 h+=bulkPanel();
 return h+'</section>';
}
function groupCard(g){
 const open=state.gExpanded.has(g.id);
 const rows=groupRows(g);
 const conf=g.confidence==='high'?'<span class="badge green">High confidence</span>':g.confidence==='medium'?'<span class="badge amber">Medium confidence</span>':'<span class="badge gray">Low confidence</span>';
 let h='<div class="listitem" style="display:block"><div class="inline"><button class="small" data-iw-gexpand="'+esc(g.id)+'">'+(open?'▾':'▸')+'</button><strong>'+esc(g.name)+'</strong> '+conf+' <small class="muted">'+rows.length+' account(s)</small>'+(g.reviewed?' <span class="badge green">Reviewed</span>':'')+'</div>';
 h+='<div class="inline" style="margin-top:6px"><label class="check"><input type="checkbox" data-iw-greview="'+esc(g.id)+'" '+(g.reviewed?'checked':'')+'> Reviewed</label>'+
  '<label class="check"><input type="radio" name="iw-gact-'+esc(g.id)+'" data-iw-gact="'+esc(g.id)+'|create" '+(g.action==='create'?'checked':'')+'> New master creator</label>'+
  '<label class="check"><input type="radio" name="iw-gact-'+esc(g.id)+'" data-iw-gact="'+esc(g.id)+'|link" '+(g.action==='link'?'checked':'')+'> Existing creator</label>'+
  (g.action==='link'?'<select data-iw-gcreator="'+esc(g.id)+'">'+['<option value="">— Choose creator —',...(state.masters||[]).filter(m=>!m.archived_at&&m.status==='active').map(m=>'<option value="'+esc(m.id)+'" '+(g.creatorId===m.id?'selected':'')+'>'+esc(m.display_name))].join('')+'</select>':'')+
  '<button class="small" data-iw-gapprove="'+esc(g.id)+'" '+(state.gBusy?'disabled':'')+'>Approve this group</button>'+
  '<button class="small" data-iw-gsplit="'+esc(g.id)+'">Split into single accounts</button>'+
  '<button class="small" data-iw-gcombine="'+esc(g.id)+'">'+(state.gCombinePick===g.id?'Combine into… (picked)':'Combine')+'</button>'+
  '<button class="small" data-iw-gdrop="'+esc(g.id)+'">Move all to unmatched</button></div>';
 if(open){
  h+='<div class="tablewrap"><table><thead><tr><th>External ID</th><th>Name / username</th><th>Classification</th><th>Check</th><th></th><th></th></tr></thead><tbody>';
  for(const r of rows){
   const c=classifyRow(r);
   const check=c.kind==='already-linked'?'<span class="badge green">Already linked</span>':c.kind==='conflicting'?'<span class="badge red">Conflicting identity</span>':c.kind==='duplicate-name'?'<span class="badge amber">Possible duplicate creator</span>':'<span class="badge green">OK</span>';
   h+='<tr><td><small>'+esc(r.external_account_id)+'</small></td><td>'+esc(rowLabel(r))+'<br><small>'+esc(r.source_username||'—')+'</small></td><td>'+typeSelect(r.id,r)+'</td><td>'+check+'</td><td><small>'+esc((g.reasons||[]).join(' · '))+'</small></td><td class="si-actions"><button class="small" data-iw-gmove="'+esc(r.id)+'">Move…</button><button class="small" data-iw-gremove="'+esc(r.id)+'">Remove</button></td></tr>';
  }
  h+='</tbody></table></div>';
  h+='<div class="fieldgrid"><label>Master creator name (editable) <input type="text" data-iw-gname="'+esc(g.id)+'" value="'+esc(g.name)+'" maxlength="200"></label>';
  h+='<label>Reason for this group (required to approve) <textarea data-iw-greason="'+esc(g.id)+'" maxlength="1000" placeholder="Why these accounts belong together">'+esc(g.reason||'')+'</textarea></label></div>';
  h+='<p class="muted">Why grouped: '+esc((g.reasons||[]).join('; '))+'</p>';
 }
 return h+'</div>';
}
function typeSelect(rowId,row){
 const type=state.typeChoices.get(rowId)||detectType(row)||'unclassified';
 return '<select data-iw-gtype="'+esc(rowId)+'">'+ACCOUNT_TYPES.map(tp=>'<option value="'+tp+'" '+(type===tp?'selected':'')+'>'+tp+'</option>').join('')+'</select>';
}
function queueBlock(title,ids,note){
 if(!ids.length)return '';
 const rows=ids.map(id=>state.rows.find(r=>r.id===id)).filter(Boolean);
 return '<h3>'+esc(title)+'</h3>'+tableWrap(["External ID","Name / username","Proposed classification",""],rows.map(r=>'<tr><td><small>'+esc(r.external_account_id)+'</small></td><td>'+esc(rowLabel(r))+'<br><small>'+esc(r.source_username||'—')+'</small></td><td>'+typeSelect(r.id,r)+'</td><td><button class="small" data-iw-gqueuegroup="'+esc(r.id)+'">Group via review table</button></td></tr>'))+'<p class="muted">'+esc(note)+'</p>';
}
function bulkPanel(){
 const plan=bulkPlan();
 if(!state.groups.length)return '';
 const unreviewed=state.groups.length-plan.length;
 let h='<h3>Bulk approval of reviewed groups</h3>';
 if(unreviewed)h+='<p class="muted">'+unreviewed+' group(s) are not marked Reviewed yet and will be skipped.</p>';
 if(state.gConfirm)h+=bulkConfirmPanel(plan);
 else h+='<div class="inline" style="margin:10px 0"><button class="primary" data-iw-gbulk-open '+(plan.length?'':'disabled')+' '+(state.gBusy?'disabled':'')+'>Review bulk approval ('+plan.length+' group(s))</button></div>';
 h+=bulkResultView();
 return h;
}
function bulkConfirmPanel(plan){
 const totals=plan.reduce((a,g)=>{a.accounts+=g.rows.length;if(g.action==='create')a.create++;else a.link++;return a},{accounts:0,create:0,link:0});
 const memberList=plan.map(g=>g.name+' ('+g.rows.length+' account'+(g.rows.length===1?'':'s')+')').join(', ');
 return '<div class="note"><strong>Final confirmation.</strong> '+totals.create+' master creator(s) to create · '+totals.link+' existing creator(s) to link · '+totals.accounts+' account(s) affected. One separate confirmed database command runs per group, in order.</div>'+
 '<div class="note warning"><strong>Check before confirming: all of these groups will be imported or linked under their own single master creator — '+esc(memberList)+'.</strong> Grouping unrelated creators cannot be undone in this workspace. Verify each group on its card first.</div>'+
 '<div class="inline" style="margin:10px 0"><button class="primary" data-iw-gbulk-run '+(state.gBusy?'disabled':'')+'>'+(state.gBusy?'Approving groups…':'Confirm and approve '+plan.length+' group(s)')+'</button><button class="small" data-iw-gbulk-cancel '+(state.gBusy?'disabled':'')+'>Cancel</button></div>';
}
function bulkResultView(){
 if(!state.gBulk)return '';
 const b=state.gBulk;
 let h='<h3>Bulk approval result</h3>';
 if(b.succeeded.length)h+='<h4>Successful groups</h4>'+b.succeeded.map(g=>'<div class="listitem"><span>'+esc(g.name)+'</span><span class="badge green">Applied</span></div>').join('');
 if(b.failed)h+='<div class="note warning"><strong>Failed group: '+esc(b.failed.name)+'.</strong> '+esc(b.failed.error)+' Bulk approval stopped here. Successful groups were not retried.</div>';
 if(b.remaining.length)h+='<h4>Not yet processed</h4>'+b.remaining.map(g=>'<div class="listitem"><span>'+esc(g.name)+'</span><span class="badge gray">Pending</span></div>').join('');
 return h;
}
export function gExpand(id){const g=groupById(id);if(!g)return;if(state.gExpanded.has(id))state.gExpanded.delete(id);else state.gExpanded.add(id);R()}
export function gSetReviewed(id,on){const g=groupById(id);if(g){g.reviewed=!!on;saveGroups()}R()}
export function gSetAction(id,action){const g=groupById(id);if(g){g.action=action==='link'?'link':'create';saveGroups()}R()}
export function gSetCreator(id,creatorId){const g=groupById(id);if(g){g.creatorId=creatorId||null;saveGroups()}R()}
export function gSetName(id,name){const g=groupById(id);if(g){g.name=name;saveGroups()}}
export function gSetReason(id,reason){const g=groupById(id);if(g){g.reason=reason;saveGroups()}}
export function gSetType(rowId,v){state.typeChoices.set(rowId,v);saveGroups()}
export function gRegenerate(){syncGroupState();regenerateGroups();saveGroups()}
// Split: every member becomes its own single-account group (never merged by similarity).
export function gSplit(id){
 const g=groupById(id);if(!g)return;
 const rows=groupRows(g);
 state.groups=state.groups.filter(x=>x.id!==id);
 for(const r of rows){
  state.groups.push({id:'grp-split-'+r.id,root:rowRoot(r),name:rowLabel(r),confidence:'low',reasons:['Manual split — each account decides separately'],rowIds:[r.id],reviewed:false,action:'create',creatorId:null});
 }
 saveGroups();R();
}
export function gDrop(id){
 const g=groupById(id);if(!g)return;
 for(const rid of g.rowIds)if(!state.gUnmatched.includes(rid))state.gUnmatched.push(rid);
 state.groups=state.groups.filter(x=>x.id!==id);
 saveGroups();R();
}
export function gRemove(rowId){
 const g=state.groups.find(x=>x.rowIds.includes(rowId));
 if(g){g.rowIds=g.rowIds.filter(x=>x!==rowId);if(!g.rowIds.length)state.groups=state.groups.filter(x=>x.id!==g.id)}
 if(!state.gUnmatched.includes(rowId))state.gUnmatched.push(rowId);
 saveGroups();R();
}
// Combine: merge the source group's accounts into the target group (pick via prompt-free flow:
// first click picks source, second click on another group's combine button merges).
export function gCombine(id){
 if(state.gCombinePick&&state.gCombinePick!==id){
  const src=groupById(state.gCombinePick),dst=groupById(id);
  state.gCombinePick=null;
  if(src&&dst){
   for(const rid of src.rowIds)if(!dst.rowIds.includes(rid))dst.rowIds.push(rid);
   state.groups=state.groups.filter(x=>x.id!==src.id);
   dst.reviewed=false;
   saveGroups();R();toast('Groups combined. Review the merged group again before approval.')
  }
  return;
 }
 state.gCombinePick=id;R();toast('Now press Combine on another group to merge this one into it.');
}
// Move a single account into the group currently picked with gCombine (or unmatched otherwise).
export function gMove(rowId){
 const target=state.gCombinePick?groupById(state.gCombinePick):null;
 state.gCombinePick=null;
 const from=state.groups.find(x=>x.rowIds.includes(rowId));
 if(from)from.rowIds=from.rowIds.filter(x=>x!==rowId);
 if(target&&(!from||from.id!==target.id)){
  if(!target.rowIds.includes(rowId))target.rowIds.push(rowId);
  target.reviewed=false;
 }else if(!state.gUnmatched.includes(rowId))state.gUnmatched.push(rowId);
 if(from&&!from.rowIds.length)state.groups=state.groups.filter(x=>x.id!==from.id);
 saveGroups();R();
}
export function gQueueGroup(rowId){
 state.gUnmatched=state.gUnmatched.filter(x=>x!==rowId);
 state.gAmbiguous=state.gAmbiguous.filter(x=>x!==rowId);
 const r=state.rows.find(x=>x.id===rowId);
 state.groups.push({id:'grp-manual-'+rowId,root:rowRoot(r),name:r?rowLabel(r):'Manual group',confidence:'low',reasons:['Manually grouped from the queue'],rowIds:[rowId],reviewed:false,action:'create',creatorId:null});
 saveGroups();R();
}
// Individual approval: one explicit confirmed RPC per group, create/link/reject contract.
export async function gApprove(id){
 if(!isAdmin()||state.gBusy)return;
 const g=groupById(id);if(!g)return;
 state.gError=null;
 const rows=groupRows(g);
 if(!rows.length)return;
 if(!String(g.reason||'').trim()){state.gError='A reason is required before approving "'+g.name+'". Add one on the group card.';R();return}
 if(g.action==='create'&&!String(g.name||'').trim()){state.gError='Type a master creator name before approving.';R();return}
 if(g.action==='link'&&!g.creatorId){state.gError='Choose an existing creator before approving.';R();return}
 const blocked=rows.filter(r=>classifyRow(r).kind==='conflicting'||(classifyRow(r).kind==='already-linked'&&g.action==='create'));
 if(blocked.length){state.gError='"'+g.name+'" has '+blocked.length+' conflicting account(s). Resolve or remove them first.';R();return}
 const items=rows.map(r=>{
  const c=classifyRow(r);
  return {row_id:r.id,expected_version:r.version,account_version:c.account?c.account.version:null,account_type:state.typeChoices.get(r.id)||detectType(r)||'unclassified'};
 });
 state.gBusy=true;R();
 try{
  await t.inflowwReviewGroup(state.stage.batchId,g.action,g.action==='link'?g.creatorId:null,g.action==='create'?String(g.name).trim():null,String(g.reason||'').trim(),items);
  state.gBulk=null;
  await openReview();
  computeSummary();
  syncGroupState();saveGroups();
  toast('Group "'+g.name+'" applied. Accepted accounts left the pending queue.');
 }catch(err){
  state.gError='"'+g.name+'" was not applied — nothing changed. '+((err&&err.message)||'The command failed.');
  if(/conflict|reload|changed/i.test(state.gError||'')){await openReview();state.gError+=' — data has been reloaded; review and confirm again.'}
 }
 state.gBusy=false;R();
}
export function gBulkOpen(){state.gConfirm=true;R()}
export function gBulkCancel(){state.gConfirm=false;R()}
// Bulk approval: one separate confirmed RPC per reviewed group, sequential, stop on the
// first failure, never retrying groups that already succeeded.
export async function gBulkRun(){
 if(!isAdmin()||state.gBusy)return;
 const plan=bulkPlan();
 if(!plan.length){state.gError='Mark at least one group as Reviewed before bulk approval.';R();return}
 state.gError=null;state.gConfirm=false;state.gBusy=true;
 state.gBulk={succeeded:[],failed:null,remaining:plan.slice()};
 R();
 for(const entry of plan){
  const g=groupById(entry.id);
  if(!g){state.gBulk.remaining=state.gBulk.remaining.filter(x=>x.id!==entry.id);continue}
  try{
   const rows=groupRows(g);
   if(!rows.length){state.gBulk.remaining=state.gBulk.remaining.filter(x=>x.id!==entry.id);continue}
   const items=rows.map(r=>{
    const c=classifyRow(r);
    return {row_id:r.id,expected_version:r.version,account_version:c.account?c.account.version:null,account_type:state.typeChoices.get(r.id)||detectType(r)||'unclassified'};
   });
   await t.inflowwReviewGroup(state.stage.batchId,g.action,g.action==='link'?g.creatorId:null,g.action==='create'?String(g.name).trim():null,String(g.reason||'').trim(),items);
   state.gBulk.succeeded.push({id:g.id,name:g.name});
   state.gBulk.remaining=state.gBulk.remaining.filter(x=>x.id!==entry.id);
   await openReview();
   computeSummary();
   syncGroupState();saveGroups();
  }catch(err){
   state.gBulk.failed={id:g.id,name:g.name,error:(err&&err.message)||'The group command failed.'};
   state.gBulk.remaining=state.gBulk.remaining.filter(x=>x.id!==entry.id);
   break;
  }
 }
 state.gBusy=false;R();
}
function toolbar(){
 const shown=filteredCreators().length,loaded=state.creators.length;
 return '<div class="kan-filters" style="grid-template-columns:minmax(200px,1fr) auto auto;align-items:end">'+
 '<label>Search loaded creators <input type="search" data-iw-search value="'+esc(state.search)+'" placeholder="Name, nickname, username or external ID"></label>'+
 '<span class="muted">'+shown+' of '+loaded+' loaded creator(s) shown</span>'+
 '<label class="check"><input type="checkbox" data-iw-loadall '+(state.loadAll?'checked':'')+(state.loadingMore?' disabled':'')+'>Load all remaining pages</label>'+
 '</div>'}
function filteredCreators(){
 const q=state.search.trim().toLowerCase();
 if(!q)return state.creators;
 return state.creators.filter(c=>[c.external_creator_id,c.name,c.nickname,c.username,c.platform].join(' ').toLowerCase().includes(q));
}
function tableBlock(){
 if(state.previewState==='loading')return '<p class="muted">Loading connected creators…</p>';
 if(state.previewState==='empty')return '<p class="muted">No connected creators were returned. This is the live Infloww response, not an error.</p>';
 const rows=filteredCreators().map(c=>'<tr><td><small>'+esc(c.external_creator_id)+'</small></td><td>'+esc(c.name)+'</td><td>'+esc(c.nickname||'—')+'</td><td>'+esc(c.username||'—')+'</td><td>'+esc(c.platform||'—')+'</td><td><span class="badge gray">Infloww</span></td></tr>');
 const total=allPagesDone()?'<span class="muted">'+state.creators.length+' creators · all pages loaded</span>':'<span class="muted">'+state.creators.length+' creators loaded so far · page count is not a total until all pages are loaded</span>';
 return tableWrap(["External ID","Name","Nickname","Username","Platform","Source"],rows)+
 '<div class="inline" style="margin-top:12px">'+
 (state.loadingMore?'<strong>Loading… '+esc(progressText())+'</strong>':'')+
 (!state.allLoaded?'<button class="small" data-iw-next '+(state.loadingMore?'disabled':'')+'>Load next page</button>':'')+
 '<button class="small" data-iw-cancel '+(state.loadingMore?'':'disabled')+'>Cancel loading</button>'+
 (!state.allLoaded&&state.nextCursor?'<small class="muted">More pages available.</small>':'')+
 (state.allLoaded?'<span class="badge green">All pages loaded</span>':'')+
 '</div>'+(total?'<div style="margin-top:6px">'+total+'</div>':'');
}
function progressText(){
 return state.loadAll?('page '+state.pagesLoaded+(state.nextCursor?' · loading more':'')+' · '+state.creators.length+' creators so far'):('page '+state.pagesLoaded+' · '+state.creators.length+' creators so far');
}
function allPagesDone(){return state.allLoaded}
function tableWrap(headers,rows){return '<div class="tablewrap"><table><thead><tr>'+headers.map(h=>'<th>'+h+'</th>').join("")+'</tr></thead><tbody>'+rows.join("")+'</tbody></table>'+(rows.length?'':'<div class="empty">No loaded creators match the search.</div>')+'</div>'}
function summaryView(){
 if(!state.creators.length)return '';
 const m=state.matched,u=state.unmatched,a=state.ambiguous;
 return '<section class="panel" style="margin-top:16px"><h2>Matching summary (read-only)</h2><p class="muted">Creators are matched to existing CCM creator records by their Infloww external creator ID — never by name or username. Suggestions are display-only; nothing is imported, merged or mapped.</p>'+
 '<div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(160px,1fr))">'+
 kpiBox('Creators loaded',state.creators.length)+(allPagesDone()?kpiBox('Total (all pages loaded)',state.creators.length):'')+
 kpiBox('Matched by Infloww ID',m.length)+kpiBox('Unmatched',u.length)+kpiBox('Ambiguous',a.length)+'</div>'+
 (m.length?'<h3>Matched</h3>'+m.map(x=>'<div class="listitem"><span>'+esc(x.preview.name)+' ('+esc(x.preview.external_creator_id)+')</span><strong>CCM: '+esc(x.ccm.display_name||x.ccm.id)+'</strong></div>').join(''):'')+
 (a.length?'<h3>Ambiguous (same Infloww ID on several CCM records — review required)</h3>'+a.map(x=>'<div class="listitem"><span>'+esc(x.preview.name)+' ('+esc(x.preview.external_creator_id)+')</span><strong>'+x.candidates.length+' CCM records share this ID</strong></div>').join(''):'')+
 '</section>';
}
function kpiBox(l,v){return '<div class="note"><small>'+esc(l)+'</small><br><strong>'+esc(String(v))+'</strong></div>'}

// --- 7B: staging ---
function stageView(){
 if(state.stage)return stageActiveView();
 if(state.batchesState==='loading')return '<section class="panel"><h2>Import staging</h2><p class="muted">Checking for incomplete batches…</p></section>';
 let h='<section class="panel"><h2>Import staging</h2><p class="muted">Staging pulls provider accounts into a review batch stored in the database. The batch keeps its progress, so you can cancel and resume later. Staging never creates or links a creator by itself.</p>';
 if(state.batchesState==='error')h+='<div class="note warning"><strong>Existing batches could not be read.</strong><p>'+esc(state.batchesError||'')+'</p></div>';
 h+='<div class="inline" style="margin:10px 0"><button class="primary" data-iw-stage-start>Start new import batch</button></div>';
 if(state.batches.length){
  h+='<h3>Recent batches</h3>'+tableWrap(["Batch","Created","Status","Progress",""],state.batches.slice(0,8).map(b=>'<tr><td><small>'+esc(b.id)+'</small></td><td>'+esc(fmt(b.created_at))+'</td><td>'+(b.status==='ready'?'<span class="badge green">Ready for review</span>':'<span class="badge amber">Collecting — resumable</span>')+'</td><td>next page '+esc(String(b.next_page))+'</td><td class="si-actions">'+(b.status==='collecting'?'<button class="small" data-iw-resume="'+esc(b.id)+'">Resume</button>':'<button class="small" data-iw-review-batch="'+esc(b.id)+'">Review</button>')+'</td></tr>'));
 }else if(state.batchesState==='ok'){
  h+='<p class="muted">No import batches yet.</p>';
 }
 return h+'</section>';
}
function stageActiveView(){
 const s=state.stage;
 const nextToFetch=s.status!=='ready'?s.page:null;
 let h='<section class="panel"><h2>Import staging · batch in progress</h2>';
 h+='<div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">'+
  kpiBox('Batch',s.batchId.slice(0,8)+'…')+
  kpiBox('Status',s.status==='ready'?'Ready for review':'Collecting')+
  kpiBox('Pages staged',String(s.pagesFetched))+
  kpiBox('Accounts staged',String(s.rowsStaged))+'</div>';
 if(s.error)h+='<div class="note warning"><strong>Staging stopped with an error.</strong><p>'+esc(s.error)+'</p></div>';
 if(s.conflict)h+='<div class="note warning"><strong>Staging conflict (page_conflict).</strong> The server reports different progress for this batch. Its state has been reloaded — page '+esc(String(s.page))+' with the server cursor is next. Nothing was duplicated.</div><div class="inline" style="margin:10px 0"><button class="primary" data-iw-stage-resume>Resume staging</button></div>';
 if(s.status!=='ready'){
  h+='<div class="inline" style="margin:10px 0">'+
  (s.conflict?'':'<button class="primary" data-iw-stage-next '+(s.running?'disabled':'')+'>'+(s.running?'Staging page '+esc(String(nextToFetch))+'…':'Stage next page'+(nextToFetch?' ('+esc(String(nextToFetch))+')':''))+'</button>')+
  (s.conflict?'':'<button data-iw-stage-all '+(s.running?'disabled':'')+'>'+(s.auto?'Staging all remaining pages…':'Stage all remaining pages')+'</button>')+
  '<button class="small" data-iw-stage-cancel '+(s.running?'':'disabled')+'>Cancel staging</button>'+
  '<small class="muted">Next page to fetch: '+esc(String(nextToFetch||'—'))+' · batch is preserved if you stop now and can be resumed later.</small></div>';
 }else{
  h+='<div class="note"><strong>Batch ready.</strong> '+esc(String(s.rowsStaged))+' account(s) staged. The review section below is open — decide every account explicitly before anything is imported.</div>';
  h+='<div class="inline" style="margin:10px 0"><button class="small" data-iw-review-open>Reload review data</button></div>';
 }
 return h+'</section>';
}

// --- 7B: review ---
function reviewVisible(){return state.stage&&state.stage.status==='ready'}
function classifyRow(row){
 const acc=(state.iwAccounts||[]).find(a=>a.external_account_id===row.external_account_id);
 if(acc)return {kind:'already-linked',account:acc};
 const legacy=(state.masters||[]).filter(m=>String(m.infloww_creator_id||'').trim()===row.external_account_id);
 if(legacy.length)return {kind:'conflicting',legacy};
 const label=(row.source_name||row.source_nickname||row.source_username||'').trim().toLowerCase();
 if(label&&(state.masters||[]).some(m=>(m.display_name||'').trim().toLowerCase()===label))return {kind:'duplicate-name'};
 return {kind:'new'};
}
function pendingRows(){return state.rows.filter(r=>r.status==='pending')}
function rowLabel(r){return r.source_name||r.source_nickname||r.source_username||r.external_account_id}
function rowFilter(){
 const q=state.reviewSearch.trim().toLowerCase();
 return pendingRows().filter(r=>!q||[r.external_account_id,r.source_name,r.source_nickname,r.source_username].join(' ').toLowerCase().includes(q));
}
function suggestions(){
 const clusters=new Map();
 for(const r of pendingRows()){
  const key=(r.source_name||'').trim().toLowerCase();
  if(key.length<3)continue;
  if(!clusters.has(key))clusters.set(key,[]);
  clusters.get(key).push(r);
 }
 return [...clusters.entries()].filter(([,rs])=>rs.length>1).map(([key,rs])=>({name:rs[0].source_name.trim(),rows:rs}));
}
function reviewView(){
 if(!reviewVisible())return '';
 if(state.reviewState==='loading')return '<section class="panel"><h2>Review staged accounts</h2><p class="muted">Loading staged accounts…</p></section>';
 if(state.reviewState==='error')return '<section class="panel"><h2>Review staged accounts</h2><div class="note warning"><strong>Staged accounts could not be read.</strong><p>'+esc(state.reviewError||'')+'</p></div><button class="small" data-iw-review-open>Retry</button></section>';
 // Two-tab review area: Suggested groups (default) and Manual review table. Switching
 // tabs never changes any decision, selection or saved state.
 const tabs='<div class="inline" style="margin:10px 0">'+
  '<button class="'+(state.gTab==='groups'?'primary':'')+'" data-iw-gtab="groups">Suggested groups</button>'+
  '<button class="'+(state.gTab==='manual'?'primary':'')+'" data-iw-gtab="manual">Manual review table</button>'+
  '<small class="muted">Suggestions are a starting point — nothing is grouped, imported or approved automatically.</small></div>';
 return '<section class="panel" style="margin-top:16px"><h2>Review staged accounts</h2>'+tabs+
  (state.gTab==='groups'?groupView()+manualSummaryStrip():manualReviewBody())+
  '</section>';
}
// Manual tab keeps every existing capability; groups tab keeps its queues + bulk panel.
function manualReviewBody(){
 const pending=pendingRows();
 const buckets={already:[],conflicting:[],duplicate:[],fresh:[]};
 for(const r of pending){const c=classifyRow(r);(c.kind==='already-linked'?buckets.already:c.kind==='conflicting'?buckets.conflicting:c.kind==='duplicate-name'?buckets.duplicate:buckets.fresh).push(r)}
 let h='<div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">'+
  kpiBox('New accounts',buckets.fresh.length)+kpiBox('Already linked',buckets.already.length)+
  kpiBox('Conflicting identity',buckets.conflicting.length)+kpiBox('Potential duplicate creator',buckets.duplicate.length)+
  kpiBox('Selected',state.selection.size+' of '+GROUP_MAX)+'</div>';
 h+=suggestionsView(buckets);
 h+=pendingTable(pending);
 h+=confirmPanel();
 h+=resultsView();
 h+=summaryPanel();
 return h;
}
function manualSummaryStrip(){
 if(!state.summary&&!state.results)return '';
 return (state.summary?summaryPanel():'')+(state.results?resultsView():'');
}
function suggestionsView(){
 const sug=suggestions();
 if(!sug.length)return '';
 return '<h3>Suggested groupings (suggestions only — never confirmed automatically)</h3>'+sug.slice(0,6).map((s,i)=>'<div class="listitem"><span><strong>'+esc(s.name)+'</strong> · '+s.rows.length+' related account(s): '+s.rows.map(r=>esc(r.external_account_id)).join(', ')+'</span><button class="small" data-iw-suggest="'+i+'">Use this suggestion</button></div>').join('');
}
function pendingTable(pending){
 if(!pending.length)return '<p class="muted">No accounts are awaiting a decision in this batch.</p>';
 const filterBox='<div class="kan-filters" style="grid-template-columns:minmax(200px,1fr) auto;align-items:end"><label>Search staged accounts <input type="search" data-iw-review-search value="'+esc(state.reviewSearch)+'" placeholder="Name, nickname, username or external ID"></label><span class="muted">'+rowFilter().length+' of '+pending.length+' staged account(s) shown</span></div>';
 const rows=rowFilter().map(r=>{
  const c=classifyRow(r),selected=state.selection.has(r.id);
  const flag=c.kind==='already-linked'?'<span class="badge green">Already linked</span>':c.kind==='conflicting'?'<span class="badge red">Conflicting identity</span>':c.kind==='duplicate-name'?'<span class="badge amber">Possible duplicate creator</span>':'<span class="badge gray">New account</span>';
  const detail=c.kind==='already-linked'?'<br><small>Linked to: '+esc(creatorName(c.account.creator_id))+'</small>':c.kind==='conflicting'?'<br><small>Legacy Infloww ID on: '+c.legacy.map(m=>esc(m.display_name)).join(', ')+'</small>':'';
  return '<tr><td><input type="checkbox" data-iw-select="'+esc(r.id)+'" '+(selected?'checked':'')+(state.selection.size>=GROUP_MAX&&!selected?' disabled':'')+' aria-label="Select '+esc(r.external_account_id)+'"></td><td><small>'+esc(r.external_account_id)+'</small></td><td>'+esc(rowLabel(r))+'<br><small>'+esc(r.source_username||'—')+'</small></td><td>'+flag+detail+'</td><td><small>'+esc(fmt(r.fetched_at))+'</small>'+(c.kind==='already-linked'&&r.fetched_at>c.account.last_verified_at?'<br><button class="small" data-iw-refresh="'+esc(r.id)+'">Refresh linked account</button>':'')+'</td></tr>';
 });
 return filterBox+'<div class="inline" style="margin:10px 0"><button class="small" data-iw-selall>Select all filtered — they will be grouped under ONE creator</button><button class="small" data-iw-selclear>Clear selection</button><small class="muted">'+state.selection.size+' selected · maximum '+GROUP_MAX+' per group · approval is atomic: one failure changes nothing.</small></div>'+
  tableWrap(["","External ID","Name / username","Status","Fetched"],rows);
}
function creatorName(id){const m=(state.masters||[]).find(x=>x.id===id);return m?m.display_name||m.id:id||'—'}
function confirmPanel(){
 if(!state.selection.size)return '';
 const chosen=[...state.selection].map(id=>state.rows.find(r=>r.id===id)).filter(Boolean);
 const d=state.draft;
 let h='<h3>Group decision · '+chosen.length+' account(s)</h3>';
 if(chosen.length>=GROUP_MAX)h+='<div class="note warning">Maximum '+GROUP_MAX+' accounts per group.</div>';
 h+='<div class="fieldgrid">'+
 '<label class="check"><input type="radio" name="iw-target" value="new" data-iw-target="new" '+(d.action==='create'?'checked':'')+'> Group under a NEW master creator</label>'+
 '<label class="check"><input type="radio" name="iw-target" value="existing" data-iw-target="existing" '+(d.action==='link'?'checked':'')+'> Link to an EXISTING active creator</label>';
 if(d.action==='create'){
  h+='<label>Master creator name (editable) <input type="text" data-iw-name value="'+esc(d.name)+'" maxlength="200" placeholder="Type the master creator name"></label>';
 }else{
  h+='<label>Existing creator <select data-iw-creator>'+['<option value="">— Choose creator —',...(state.masters||[]).filter(m=>!m.archived_at&&m.status==='active').map(m=>'<option value="'+esc(m.id)+'" '+(d.creatorId===m.id?'selected':'')+'>'+esc(m.display_name))].join('')+'</select></label>';
 }
 h+='<label>Reason (required) <textarea data-iw-reason maxlength="1000" placeholder="Why this grouping decision?">'+esc(d.reason)+'</textarea></label></div>';
 h+='<div class="tablewrap"><table><thead><tr><th>Account</th><th>Current</th><th>Proposed classification</th><th>Conflict check</th><th></th></tr></thead><tbody>'+
  chosen.map(r=>{
   const c=classifyRow(r);
   const type=state.typeChoices.get(r.id)||'unclassified';
   const current=c.kind==='already-linked'?esc(creatorName(c.account.creator_id))+' (linked)':c.kind==='conflicting'?'<span class="badge red">Legacy ID: '+esc(c.legacy.map(m=>m.display_name).join(', '))+'</span>':c.kind==='duplicate-name'?'<span class="badge amber">Name matches existing creator</span>':'Not linked';
   const conflict=c.kind==='conflicting'&&!(d.action==='link'&&c.legacy.some(m=>m.id===d.creatorId))?'<span class="badge red">Blocked: choose the legacy creator or remove this row</span>':c.kind==='already-linked'&&d.action==='create'?'<span class="badge red">Blocked: already linked to '+esc(creatorName(c.account.creator_id))+'</span>':'<span class="badge green">OK</span>';
   return '<tr><td>'+esc(r.external_account_id)+'<br><small>'+esc(rowLabel(r))+'</small></td><td>'+current+'</td><td><select data-iw-type="'+esc(r.id)+'">'+ACCOUNT_TYPES.map(tp=>'<option value="'+tp+'" '+(type===tp?'selected':'')+'>'+tp+'</option>').join('')+'</select></td><td>'+conflict+'</td><td><button class="small" data-iw-remove="'+esc(r.id)+'">Remove</button></td></tr>';
  }).join('')+'</tbody></table></div>';
 if(state.groupError)h+='<div class="note warning"><strong>The group was not applied — nothing changed.</strong><p>'+esc(state.groupError)+'</p></div>';
 h+='<div class="note warning"><strong>Before you confirm: every account listed above will be imported or linked under the ONE master creator “'+esc(d.action==='create'?(d.name||'(no name typed yet)'):creatorName(d.creatorId))+'”.</strong> Grouping unrelated creators here cannot be undone in this workspace — check each name and username individually.</div>';
 h+='<div class="inline" style="margin:10px 0"><button class="primary" data-iw-group-submit '+(state.groupBusy?'disabled':'')+'>'+(state.groupBusy?'Applying group…':'Confirm group decision')+'</button><button class="small" data-iw-group-cancel>Cancel decision</button><small class="muted">Explicit confirmation required. The whole group is applied atomically.</small></div>';
 return h;
}
function resultsView(){
 if(!state.results)return '';
 return '<h3>Last group result</h3><div class="tablewrap"><table><thead><tr><th>Row</th><th>Outcome</th></tr></thead><tbody>'+state.results.map(r=>'<tr><td><small>'+esc(r.row_id)+'</small></td><td>'+(r.status==='accepted'?'<span class="badge green">Linked / imported</span>':'<span class="badge gray">Rejected</span>')+'</td></tr>').join('')+'</tbody></table></div>';
}
function summaryPanel(){
 if(!state.summary)return '';
 const s=state.summary;
 return '<h3>Import summary</h3><div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">'+
  kpiBox('Accounts staged',s.staged)+kpiBox('Master creators created',s.created)+
  kpiBox('Accounts linked',s.linked)+kpiBox('Accounts rejected',s.rejected)+
  kpiBox('Remaining unresolved',s.unresolved)+'</div>';
}

// --- 7B: staging actions ---
// The server owns the pagination: every call sends exactly the stored next page pointer
// and the opaque cursor string untouched. Progress counts come from the batch's actual
// rows in the database (read with full pagination), never from the response body — the
// staging function returns only next_page/next_cursor/status/has_more.
function newStage(batchId,page,cursor,status){
 // A new or switched batch context clears in-memory group suggestions; persisted
 // decisions for that batch reload from storage when its workspace opens.
 state.groups=[];state.gUnmatched=[];state.gAmbiguous=[];state.gLoadedBatch=null;
 state.gBulk=null;state.gConfirm=false;state.gCombinePick=null;state.gError=null;
 return {batchId,page:page??1,cursor:cursor==null?null:String(cursor),status:status||'collecting',pagesFetched:0,rowsStaged:0,running:false,auto:false,cancelRequested:false,conflict:false,error:null};
}
async function countBatchRows(batchId){
 // loadInflowwRows pages through the full result set server-side (chunks of 1000), so
 // batches larger than one standard page are counted exactly, not capped at the first page.
 try{return (await t.loadInflowwRows(batchId)).length}
 catch(err){return null}
}
export async function startBatch(){
 if(!isAdmin())return;
 if(state.stage&&state.stage.running)return;
 state.stage=newStage(uuid(),1,null,'collecting');
 R();
 await stageNextPage();
}export async function stageNextPage(){
 if(!isAdmin()||!state.stage||state.stage.running||state.stage.status==='ready'||state.stage.conflict)return;
 const s=state.stage;
 s.running=true;s.error=null;R();
 try{
  // Exact server pointers: the page is sent as stored, the cursor as the untouched string.
  const res=await t.inflowwStage(s.batchId,s.page,s.cursor,PAGE_SIZE)||{};
  applyStagePage(res);
  const counted=await countBatchRows(s.batchId);
  if(counted!=null)s.rowsStaged=counted;
 }catch(err){
  s.error=err.message||'Staging failed.';s.auto=false;
  if(/page_conflict|page conflict/i.test(s.error)){
   s.conflict=true;s.error='The server reports different progress for this batch (page_conflict). Reload the batch state and resume safely.';
   await reloadStageState();
   s.running=false;R();return;
  }
 }
 s.running=false;
 if(s.cancelRequested){s.cancelRequested=false;s.auto=false;R();return}
 if(s.status==='ready'){s.auto=false;R();await finishAndOpenReview();return}
 R();
 if(s.auto&&s.status!=='ready'&&!s.conflict&&s.pagesFetched<MAX_PAGES)await stageNextPage();
 else if(s.pagesFetched>=MAX_PAGES){s.auto=false;toast('Page safety cap reached; staging paused. Resume when ready.')}
}
function applyStagePage(res){
 const s=state.stage;
 // Trust the server pointers exactly: next_page is stored as the next page to request
 // (never incremented again client-side) and the cursor stays an opaque string.
 if(res.next_page!=null)s.page=Number(res.next_page);
 if(res.next_cursor!=null)s.cursor=String(res.next_cursor);
 else if(res.has_more===false||res.next_cursor===null)s.cursor=null;
 s.status=res.status||s.status;
 if(res.has_more===false||res.next_cursor==null)s.status='ready';
 s.pagesFetched=Math.max(0,(Number(res.next_page)||s.page+1)-1);
 return 0;
}
export async function stageAllPages(){
 if(!isAdmin()||!state.stage||state.stage.running||state.stage.status==='ready'||state.stage.conflict)return;
 state.stage.auto=true;R();
 await stageNextPage();
}
export function cancelStaging(){
 if(!state.stage)return;
 // Safe cancellation: the in-flight page request is allowed to finish; the loop checks
 // the cancel flag before every subsequent request so no further page is submitted.
 state.stage.auto=false;state.stage.cancelRequested=true;
 R();
 toast('Staging will stop after the current page. The batch is preserved and can be resumed.');
}
export async function resumeBatch(batchId){
 if(!isAdmin())return;
 try{
  // Always reload the authoritative batch from Supabase before resuming — never the cached copy.
  const b=await t.loadInflowwBatches().then(rows=>(rows||[]).find(x=>x.id===batchId));
  if(!b||b.status!=='collecting'){toast('That batch is not resumable.');return}
  state.stage=newStage(b.id,b.next_page||1,b.next_cursor||null,b.status);
  const counted=await countBatchRows(b.id);
  if(counted!=null)state.stage.rowsStaged=counted;
  R();
  await stageNextPage();
 }catch(err){toast(err.message||'The batch could not be resumed.')}
}
export async function resumeStaging(){
 if(!isAdmin()||!state.stage)return;
 state.stage.conflict=false;state.stage.error=null;
 R();
 await stageNextPage();
}
async function reloadStageState(){
 const s=state.stage;if(!s)return;
 try{
  const b=await t.loadInflowwBatches().then(rows=>(rows||[]).find(x=>x.id===s.batchId));
  if(b){
   s.page=b.next_page||1;
   s.cursor=b.next_cursor==null?null:String(b.next_cursor);
   s.status=b.status;
  }
  const counted=await countBatchRows(s.batchId);
  if(counted!=null)s.rowsStaged=counted;
 }catch{ /* keep client state; resume re-fetches anyway */ }
 R();
}
async function finishAndOpenReview(){
 const s=state.stage;
 // Refresh after completion: reload the batch record and every staged account from the
 // database (full pagination) BEFORE the review opens, so review never shows a partial set.
 try{
  const b=await t.loadInflowwBatches().then(rows=>(rows||[]).find(x=>x.id===s.batchId));
  if(b){s.status=b.status;s.page=b.next_page||s.page;s.cursor=b.next_cursor==null?null:String(b.next_cursor)}
 }catch{ }
 const counted=await countBatchRows(s.batchId);
 if(counted!=null)s.rowsStaged=counted;
 R();
 await openReview();
}
export async function loadBatches(){
 if(!isAdmin())return;
 state.batchesState='loading';R();
 try{state.batches=await t.loadInflowwBatches()||[];state.batchesState='ok'}
 catch(err){state.batchesState='error';state.batchesError=err.message||'Batches could not be read.'}
 R();
}
export async function openReviewBatch(batchId){
 if(!isAdmin())return;
 try{
  const b=(await t.loadInflowwBatches()).find(x=>x.id===batchId);
  if(!b)return;
  state.stage=newStage(b.id,b.next_page||1,b.next_cursor||null,b.status);
  const counted=await countBatchRows(b.id);
  if(counted!=null)state.stage.rowsStaged=counted;
  R();await finishAndOpenReview();
 }catch(err){toast(err.message||'That batch could not be opened.')}
}

// --- 7B: review actions ---
export async function openReview(){
 if(!isAdmin()||!state.stage)return;
 state.reviewState='loading';state.reviewError=null;R();
 try{
  state.rows=await t.loadInflowwRows(state.stage.batchId)||[];
  try{state.iwAccounts=await t.loadInflowwAccounts()||[]}catch{state.iwAccounts=[]}
  if(!state.masters){try{state.masters=await t.loadMasterCreators()||[]}catch{state.masters=[]}}
  state.reviewState='ok';
 }catch(err){
  state.reviewState='error';state.reviewError=err.message||'Staged accounts could not be read.';
 }
 R();
}
export function toggleRow(id,on){
 if(on){if(state.selection.size>=GROUP_MAX){toast('Maximum '+GROUP_MAX+' accounts per group.');return}state.selection.add(id)}
 else state.selection.delete(id);
 R();
}
export function selectAllFiltered(){
 for(const r of rowFilter()){
  if(state.selection.size>=GROUP_MAX)break;
  state.selection.add(r.id);
 }
 R();
}
export function clearSelection(){state.selection.clear();state.groupError=null;R()}
export function removeRow(id){state.selection.delete(id);R()}
export function useSuggestion(i){
 const sug=suggestions()[i];
 if(!sug)return;
 state.selection.clear();
 for(const r of sug.rows){
  if(state.selection.size>=GROUP_MAX)break;
  state.selection.add(r.id);
 }
 state.draft={action:'create',name:sug.name,creatorId:'',reason:state.draft.reason||''};
 R();
}
export function setTarget(action){
 state.draft.action=action==='existing'?'link':'create';
 if(state.draft.action==='create'&&!state.draft.name){
  const chosen=[...state.selection].map(id=>state.rows.find(r=>r.id===id)).filter(Boolean);
  const names=chosen.map(r=>(r.source_name||'').trim()).filter(Boolean);
  const counts=new Map();
  for(const n of names)counts.set(n.toLowerCase(),(counts.get(n.toLowerCase())||0)+1);
  const best=[...counts.entries()].sort((a,b)=>b[1]-a[1])[0];
  const match=best?names.find(n=>n.toLowerCase()===best[0]):'';
  state.draft.name=match||'';
 }
 R();
}
export function setName(v){state.draft.name=v;R()}
export function setCreator(v){state.draft.creatorId=v;R()}
export function setReason(v){state.draft.reason=v;R()}
export function setType(rowId,v){state.typeChoices.set(rowId,v);R()}
export async function submitGroup(){
 if(!isAdmin()||!state.selection.size)return;
 const d=state.draft,chosen=[...state.selection].map(id=>state.rows.find(r=>r.id===id)).filter(Boolean);
 state.groupError=null;
 if(!d.reason.trim()){state.groupError='A reason is required for every group decision.';R();return}
 if(d.action==='create'&&!d.name.trim()){state.groupError='Type the master creator name.';R();return}
 if(d.action==='link'&&!d.creatorId){state.groupError='Choose an existing creator.';R();return}
 const blocked=chosen.filter(r=>{
  const c=classifyRow(r);
  if(c.kind==='conflicting')return !(d.action==='link'&&c.legacy.some(m=>m.id===d.creatorId));
  if(c.kind==='already-linked')return d.action==='create';
  return false;
 });
 if(blocked.length){state.groupError=blocked.length+' selected account(s) have conflicts that block this decision. Resolve or remove them first.';R();return}
 const items=chosen.map(r=>{
  const c=classifyRow(r);
  return {row_id:r.id,expected_version:r.version,account_version:c.account?c.account.version:null,account_type:state.typeChoices.get(r.id)||'unclassified'};
 });
 state.groupBusy=true;R();
 try{
  const res=await t.inflowwReviewGroup(state.stage.batchId,d.action,d.action==='link'?d.creatorId:null,d.action==='create'?d.name.trim():null,d.reason.trim(),items)||{};
  state.results=Array.isArray(res.results)?res.results:[];
  if(d.action==='create')state.createdCount++;
  state.selection.clear();state.typeChoices.clear();
  state.draft={action:'create',name:'',creatorId:'',reason:''};
  state.groupError=null;
  await openReview();
  computeSummary();
  toast('Group applied. '+state.results.length+' account(s) processed.');
 }catch(err){
  state.groupError=err.message||'The group could not be applied.';
  if(/conflict|reload|changed/i.test(state.groupError)){
   await openReview();
   state.groupError=(state.groupError||'')+' — The batch changed on the server. Data has been reloaded; review and confirm again.';
  }
 }
 state.groupBusy=false;R();
}
function computeSummary(){
 const accepted=state.rows.filter(r=>r.status==='accepted').length;
 const rejected=state.rows.filter(r=>r.status==='rejected').length;
 state.summary={staged:state.rows.length,created:state.createdCount,linked:accepted,rejected,unresolved:state.rows.filter(r=>r.status==='pending').length};
}
export async function refreshLinkedRow(rowId){
 if(!isAdmin())return;
 const r=state.rows.find(x=>x.id===rowId);
 if(!r)return;
 const acc=(state.iwAccounts||[]).find(a=>a.external_account_id===r.external_account_id);
 if(!acc){toast('This account is not linked yet.');return}
 state.draft={action:'link',name:'',creatorId:acc.creator_id,reason:'Refresh linked account metadata from staged batch'};
 state.selection.clear();state.selection.add(r.id);
 state.typeChoices.set(r.id,acc.account_type);
 await submitGroup();
}

// --- Preview data loading (7A) ---
export async function loadFirstPage(){
 if(!isAdmin())return;
 state.previewState='loading';state.previewError=null;R();
 try{
  if(!state.masters){try{state.masters=await t.loadMasterCreators()}catch{state.masters=[]}}
  const res=await t.inflowwPreview(PAGE_SIZE,null)||{};
  applyPage(res);
  if(state.creators.length)state.previewState='ok';else state.previewState='empty';
 }catch(err){
  if(err&&err.kind==='auth'){state.previewState='expired';state.previewError=err.message}
  else{state.previewState='error';state.previewError=err.message||'The preview could not be loaded.'}
 }
 R();
}
function applyPage(res){
 const items=Array.isArray(res&&res.creators)?res.creators:[];
 const seen=new Set(state.creators.map(c=>String(c.external_creator_id)));
 let added=0;
 for(const raw of items){
  const c=normalizeCreator(raw);
  if(!c||seen.has(String(c.external_creator_id)))continue;
  seen.add(String(c.external_creator_id));state.creators.push(c);added++;
 }
 state.pagesLoaded++;
 state.nextCursor=res.next_cursor||null;
 if(!res.has_more||!res.next_cursor)state.allLoaded=true;
 recomputeMatches();
 return added;
}
function normalizeCreator(raw){
 const id=raw&&raw.external_creator_id!=null?String(raw.external_creator_id):'';
 if(!id)return null;
 return {external_creator_id:id,name:String(raw.name??''),nickname:raw.nickname==null?'':String(raw.nickname),username:raw.username==null?'':String(raw.username),platform:raw.platform==null?'':String(raw.platform)};
}
export async function loadNextPage(){
 if(!isAdmin()||state.loadingMore||state.allLoaded||!state.nextCursor)return;
 state.loadingMore=true;state.cancelRequested=false;R();
 try{
  const res=await t.inflowwPreview(PAGE_SIZE,state.nextCursor)||{};
  applyPage(res);
 }catch(err){
  state.previewError=err.message||'Loading the next page failed.';state.previewState='error';
  state.loadAll=false;state.cancelRequested=false;
 }
 state.loadingMore=false;
 if(state.cancelRequested){state.cancelRequested=false;R();return}
 R();
}
export async function loadAllPages(){
 if(!isAdmin()||state.loadingMore||state.allLoaded)return;
 state.loadAll=true;R();
 // Loop protection: the flag alone decides continuation (cancel flips it off) and the page
 // counter caps a runaway cursor that never terminates.
 while(state.loadAll&&!state.allLoaded&&state.nextCursor&&state.pagesLoaded<MAX_PAGES){
  await loadNextPage();
 }
 state.loadAll=false;R();
}
export function cancelLoading(){
 state.loadAll=false;state.cancelRequested=true;
 if(state.loadingMore)R();
}
export function setSearch(v){state.search=v;R()}
export function setReviewSearch(v){state.reviewSearch=v;R()}
export function ensure(hint){
 if(!isAdmin())return;
 if(hint==='infloww-preview'){
  if(state.previewState===null)loadFirstPage();
  if(state.batchesState===null)loadBatches();
  return;
 }
 if(state.cardState===null)loadCard();
}
function recomputeMatches(){
 const masters=(state.masters||[]).slice();
 const byId=new Map();
 for(const c of masters){
  const k=c.infloww_creator_id==null?'':String(c.infloww_creator_id).trim();
  if(!k)continue;
  if(!byId.has(k))byId.set(k,[]);
  byId.get(k).push(c);
 }
 const matched=[],unmatched=[],ambiguous=[];
 for(const p of state.creators){
  const cands=byId.get(String(p.external_creator_id))||[];
  if(cands.length===1)matched.push({preview:p,ccm:cands[0]});
  else if(cands.length>1)ambiguous.push({preview:p,candidates:cands});
  else unmatched.push(p);
 }
 state.matched=matched;state.unmatched=unmatched;state.ambiguous=ambiguous;
}

// --- Event delegation (document-level so it survives re-renders) ---
document.addEventListener("click",e=>{
 let el=e.target.closest("[data-iw-test],[data-iw-reload-card],[data-iw-reload],[data-iw-next],[data-iw-cancel],[data-iw-stage-start],[data-iw-stage-next],[data-iw-stage-all],[data-iw-stage-cancel],[data-iw-stage-resume],[data-iw-resume],[data-iw-review-batch],[data-iw-review-open],[data-iw-select],[data-iw-selall],[data-iw-selclear],[data-iw-remove],[data-iw-suggest],[data-iw-target],[data-iw-group-submit],[data-iw-group-cancel],[data-iw-refresh],[data-iw-gexpand],[data-iw-greview],[data-iw-gact],[data-iw-gapprove],[data-iw-gsplit],[data-iw-gcombine],[data-iw-gdrop],[data-iw-gmove],[data-iw-gremove],[data-iw-gqueuegroup],[data-iw-groups-regen],[data-iw-gbulk-open],[data-iw-gbulk-run],[data-iw-gbulk-cancel],[data-iw-gtab],[data-iw-batch-pick]");
 if(!el)return;
 const d=el.dataset;
 if(d.iwTest!==undefined){testConnection();return}
 if(d.iwReloadCard!==undefined){loadCard();return}
 if(d.iwReload!==undefined){loadFirstPage();return}
 if(d.iwNext!==undefined){loadNextPage();return}
 if(d.iwCancel!==undefined){cancelLoading();toast("Loading cancelled after the current page.");return}
 if(d.iwStageStart!==undefined){startBatch();return}
 if(d.iwStageNext!==undefined){stageNextPage();return}
 if(d.iwStageAll!==undefined){stageAllPages();return}
 if(d.iwStageCancel!==undefined){cancelStaging();return}
 if(d.iwStageResume!==undefined){resumeStaging();return}
 if(d.iwResume!==undefined){resumeBatch(d.iwResume);return}
 if(d.iwReviewBatch!==undefined){openReviewBatch(d.iwReviewBatch);return}
 if(d.iwReviewOpen!==undefined){openReview();return}
 if(d.iwSelect!==undefined){toggleRow(d.iwSelect,!el.checked);return}
 if(d.iwSelall!==undefined){selectAllFiltered();return}
 if(d.iwSelclear!==undefined){clearSelection();return}
 if(d.iwRemove!==undefined){removeRow(d.iwRemove);return}
 if(d.iwSuggest!==undefined){useSuggestion(Number(d.iwSuggest));return}
 if(d.iwTarget!==undefined){setTarget(d.iwTarget);return}
 if(d.iwGroupSubmit!==undefined){submitGroup();return}
 if(d.iwGroupCancel!==undefined){clearSelection();toast('Decision cancelled. Nothing was applied.');return}
 if(d.iwRefresh!==undefined){refreshLinkedRow(d.iwRefresh);return}
 if(d.iwGexpand!==undefined){gExpand(d.iwGexpand);return}
 if(d.iwGreview!==undefined){gSetReviewed(d.iwGreview,el.checked);return}
 if(d.iwGact!==undefined){const [gid,act]=d.iwGact.split('|');gSetAction(gid,act);return}
 if(d.iwGapprove!==undefined){gApprove(d.iwGapprove);return}
 if(d.iwGsplit!==undefined){gSplit(d.iwGsplit);return}
 if(d.iwGcombine!==undefined){gCombine(d.iwGcombine);return}
 if(d.iwGdrop!==undefined){gDrop(d.iwGdrop);return}
 if(d.iwGmove!==undefined){gMove(d.iwGmove);return}
 if(d.iwGremove!==undefined){gRemove(d.iwGremove);return}
 if(d.iwGqueuegroup!==undefined){gQueueGroup(d.iwGqueuegroup);return}
 if(d.iwGroupsRegen!==undefined){gRegenerate();return}
 if(d.iwGbulkOpen!==undefined){gBulkOpen();return}
 if(d.iwGbulkRun!==undefined){gBulkRun();return}
 if(d.iwGbulkCancel!==undefined){gBulkCancel();return}
 if(d.iwGtab!==undefined){gTab(d.iwGtab);return}
 if(d.iwBatchPick!==undefined){pickBatch(el.value);return}
});
document.addEventListener("input",e=>{
 if(e.target.dataset.iwSearch!==undefined){setSearch(e.target.value);const el=document.querySelector("[data-iw-search]");if(el){const caret=el.selectionStart;R();const el2=document.querySelector("[data-iw-search]");if(el2){el2.focus();try{el2.setSelectionRange(caret,caret)}catch{}}}return}
 if(e.target.dataset.iwReviewSearch!==undefined){setReviewSearch(e.target.value);return}
 if(e.target.dataset.iwName!==undefined){setName(e.target.value);return}
 if(e.target.dataset.iwReason!==undefined){setReason(e.target.value);return}
 const gName=e.target.dataset.iwGname;
 if(gName!==undefined){gSetName(gName,e.target.value);return}
 const gReason=e.target.dataset.iwGreason;
 if(gReason!==undefined){gSetReason(gReason,e.target.value);return}
});
document.addEventListener("change",e=>{
 if(e.target.dataset.iwLoadall!==undefined){if(e.target.checked)loadAllPages();else{cancelLoading();state.loadAll=false;R()}return}
 if(e.target.dataset.iwCreator!==undefined){setCreator(e.target.value);return}
 const typeRow=e.target.dataset.iwType;
 if(typeRow!==undefined){setType(typeRow,e.target.value);return}
 const gCreator=e.target.dataset.iwGcreator;
 if(gCreator!==undefined){gSetCreator(gCreator,e.target.value);return}
 const gType=e.target.dataset.iwGtype;
 if(gType!==undefined){gSetType(gType,e.target.value);return}
});

export function createInflowwLive(ctx){
 hooks.render=ctx.render||null;hooks.toast=ctx.toast||null;
 return {ensure,reset,invalidate,loadCard,loadFirstPage,loadNextPage,loadAllPages,cancelLoading,testConnection,setSearch,getState,previewView,centreCard,startBatch,stageNextPage,stageAllPages,cancelStaging,resumeStaging,resumeBatch,loadBatches,openReview,openReviewBatch,toggleRow,selectAllFiltered,clearSelection,useSuggestion,setTarget,setName,setCreator,setReason,setType,submitGroup,refreshLinkedRow,gExpand,gSetReviewed,gSetAction,gSetCreator,gSetName,gSetReason,gSetType,gRegenerate,gSplit,gDrop,gRemove,gCombine,gMove,gQueueGroup,gApprove,gBulkOpen,gBulkCancel,gBulkRun,gTab,pickBatch};
}
function btn(txt,attr,cls=''){return '<button class="'+cls+'" '+attr+'>'+txt+'</button>'}
export const __test={state:()=>state,applyPage,normalizeCreator,filteredCreators,recomputeMatches,cardView,previewView,resetState,PAGE_SIZE,MAX_LIMIT,COOLDOWN_SECONDS,MAX_PAGES,GROUP_MAX,ACCOUNT_TYPES,applyStagePage,classifyRow,rowFilter,pendingRows,suggestions,reviewView,stageView,confirmPanel,computeSummary,buildSuggestions,usernameRoot,nameTokens,detectType,isAmbiguousRow,groupView,groupCard,bulkPanel,bulkConfirmPanel,bulkResultView,openGroups,loadGroups,saveGroups,syncGroupState,bulkPlan,groupAccountTotals,gRegenerate,gExpand,gSetReviewed,gSetAction,gSetCreator,gSetName,gSetReason,gSetType,gSplit,gDrop,gRemove,gCombine,gMove,gQueueGroup,gApprove,gBulkOpen,gBulkCancel,gBulkRun,gTab,pickBatch,batchSelectorView,batchLabel,manualReviewBody};
