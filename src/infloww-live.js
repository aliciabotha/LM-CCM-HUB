// Phase 7A: Infloww connection card + creator import preview.
// Uses the deployed ccm-infloww-preview edge function through the authenticated transport.
// Administrator-only end to end: management and signed-out users never invoke the function and
// never see credential results or creator information. No import, merge, archive or automatic
// mapping happens here — Import/Merge stay disabled until the reviewed import foundation lands.
// Matching uses infloww_creator_id (the external creator ID) as the stable identity, never
// name or username. Search filters loaded pages only.
import * as t from './supabase-historical.js';

const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=v=>v?new Date(v).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}):"—";
const hooks={render:null,toast:null};
function R(){if(hooks.render)hooks.render()}
function toast(msg){if(hooks.toast)hooks.toast(msg)}

const PAGE_SIZE=25,MAX_LIMIT=100,COOLDOWN_SECONDS=60,MAX_PAGES=200;

let state={
 card:null,cardState:null,cardError:null,testBusy:false,testCooldown:0,testError:null,
 previewState:null,previewError:null,denied:false,
 creators:[],pagesLoaded:0,loadedTotal:null,allLoaded:false,nextCursor:null,
 loadingMore:false,loadAll:false,cancelRequested:false,
 search:'',matched:[],unmatched:[],ambiguous:[],masters:null
};
function resetState(){
 state={card:null,cardState:null,cardError:null,testBusy:false,testCooldown:0,testError:null,
  previewState:null,previewError:null,denied:false,
  creators:[],pagesLoaded:0,loadedTotal:null,allLoaded:false,nextCursor:null,
  loadingMore:false,loadAll:false,cancelRequested:false,
  search:'',matched:[],unmatched:[],ambiguous:[],masters:null};
}
export function invalidate(){resetState()}
export function reset(){resetState()}
export function getState(){return state}

const isAdmin=()=>t.signedIn()&&t.currentRole()==='admin';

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
 '<p class="muted" style="margin-top:8px">Creator import preview lives under Creator Management → Infloww Import Preview.</p>'+
 '</section>';
}
function retryCardBtn(){return '<div class="inline" style="margin-top:10px"><button class="small" data-iw-reload-card>Reload</button></div>'}

// --- Import preview page ---
export function previewView(){
 if(!t.signedIn())return headless("Infloww Import Preview","Sign in to view the Infloww creator import preview.")+'<div class="panel"><p class="muted">Available to administrators only.</p></div>';
 if(!isAdmin())return headless("Infloww Import Preview","Access denied")+'<div class="panel"><div class="note warning"><strong>Access denied.</strong><p>Administrator role required. Your staff role is not permitted to view Infloww creator data.</p></div></div>';
 if(state.previewState==='expired')return headless("Infloww Import Preview","Session expired")+'<div class="panel"><div class="note warning"><strong>Your session has expired.</strong><p>'+esc(state.previewError||'Sign in again to continue.')+'</p></div>'+previewRetryBtn()+'</div>';
 if(state.previewState==='denied')return headless("Infloww Import Preview","Access denied")+'<div class="panel"><div class="note warning"><strong>Access denied.</strong><p>'+esc(state.previewError||'Administrator role required.')+'</p></div></div>';
 if(state.previewState==='error')return headless("Infloww Import Preview","Preview error")+'<div class="panel"><div class="note warning"><strong>The preview could not be loaded.</strong><p>'+esc(state.previewError||'')+'</p></div>'+previewRetryBtn()+'</div>';
 return headless("Infloww Import Preview","Connected Infloww creators with normalized fields. Review only — import, merge and automatic mapping stay disabled until the reviewed database import foundation is implemented.")+
  importNotice()+
  '<div class="split"><section class="panel">'+toolbar()+tableBlock()+'</section></div>'+
  summaryView();
}
function headless(title,sub){return '<div class="header"><div><h1>'+esc(title)+'</h1><p>'+esc(sub)+'</p></div></div>'}
function importNotice(){return '<div class="note si-note"><strong>Review only · import disabled by design</strong><span>Nothing shown here creates, merges, archives or automatically maps any creator record. Import controls unlock only after the reviewed database import foundation is implemented.</span></div>'+
 '<div class="inline" style="margin-bottom:12px"><button class="small" disabled aria-disabled="true" title="Import is disabled until the reviewed database import foundation is implemented.">Import selected creators</button>'+
 '<button class="small" disabled aria-disabled="true" title="Merge is disabled until the reviewed database import foundation is implemented.">Merge duplicates</button>'+
 '<button class="small" disabled aria-disabled="true" title="Automatic mapping is disabled until the reviewed database import foundation is implemented.">Apply suggested matches</button>'+
 '<small class="muted">Import, merge and automatic mapping are locked pending the reviewed import foundation.</small></div>'}
function previewRetryBtn(){return '<div class="inline" style="margin-top:10px"><button class="small" data-iw-reload>Reload</button></div>'}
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

// --- Preview data loading ---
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
export function ensure(hint){
 if(!isAdmin())return;
 if(hint==='infloww-preview'){if(state.previewState===null)loadFirstPage();return}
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
 let el=e.target.closest("[data-iw-test],[data-iw-reload-card],[data-iw-reload],[data-iw-next],[data-iw-cancel]");
 if(!el)return;
 const d=el.dataset;
 if(d.iwTest!==undefined){testConnection();return}
 if(d.iwReloadCard!==undefined){loadCard();return}
 if(d.iwReload!==undefined){loadFirstPage();return}
 if(d.iwNext!==undefined){loadNextPage();return}
 if(d.iwCancel!==undefined){cancelLoading();toast("Loading cancelled after the current page.");return}
});
document.addEventListener("input",e=>{if(e.target.dataset.iwSearch!==undefined){setSearch(e.target.value);const el=document.querySelector("[data-iw-search]");if(el){const caret=el.selectionStart;R();const el2=document.querySelector("[data-iw-search]");if(el2){el2.focus();try{el2.setSelectionRange(caret,caret)}catch{}}}}});
document.addEventListener("change",e=>{if(e.target.dataset.iwLoadall!==undefined){if(e.target.checked)loadAllPages();else{cancelLoading();state.loadAll=false;R()}}});

export function createInflowwLive(ctx){
 hooks.render=ctx.render||null;hooks.toast=ctx.toast||null;
 return {ensure,reset,invalidate,loadCard,loadFirstPage,loadNextPage,loadAllPages,cancelLoading,testConnection,setSearch,getState,previewView,centreCard};
}
function btn(txt,attr,cls=''){return '<button class="'+cls+'" '+attr+'>'+txt+'</button>'}
export const __test={state:()=>state,applyPage,normalizeCreator,filteredCreators,recomputeMatches,cardView,previewView,resetState,PAGE_SIZE,MAX_LIMIT,COOLDOWN_SECONDS,MAX_PAGES};
