// Phase 8B: Infloww revenue — full-range read-only preview, connection health and
// historical import preparation, on the Phase 8A foundation.
// Administrator: single-page preview (unchanged), "Preview full date range" with account
// scoping (single / multi-select / by master creator / all linked accounts — the last
// requires explicit confirmation), per-account and overall progress, cancellation,
// retries, duplicate filtering across pages, stuck-cursor detection, separate refund
// pages with reconciliation (no double deductions; unresolved differences shown), KPI
// cards, daily/weekly/monthly summaries in the reporting timezone, trend/donut/bar
// charts, creator rankings, connection health cards and import planning (windows of at
// most 31 days; the Confirm-import action stays disabled). Management: sync history +
// connection health. CCM: aggregate revenue for assigned creators only (filtered by the
// database). No financial record is ever written during preview — only approved
// connection-health probes are persisted, and that happens server-side.
import * as t from './supabase-historical.js';

const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=v=>v?new Date(v).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}):"—";
const hooks={render:null,toast:null};
function R(){if(hooks.render)hooks.render()}
function toast(msg){if(hooks.toast)hooks.toast(msg)}

const TYPE_LABEL={subscription:'Subscription',recurring_subscription:'Recurring subscription',tips:'Tips',messages:'Messages',streams:'Streams',posts:'Posts',referrals:'Referrals',other:'Other'};
const TX_STATUS_LABEL={loading:'Loading (provider still finalising)',done:'Final',undo:'Reversed',pending_return:'Refund pending',unknown:'Unknown (never counted as a sale)'};
const HEALTH_LABEL={healthy:'Healthy',refused:'Refused',rate_limited:'Rate limited',unreachable:'Unreachable',missing_config:'Credentials missing'};

const ACCENT_COLORS=['#2e7d6b','#3d8fbf','#b8863d','#7a6bd6','#bf5d5d','#5d8f4a','#a2607e','#607d8b'];


// Phase 8C sandbox rehearsal: deliberately isolated from Supabase and Infloww.
// Only fictional accounts and deterministic mock pages are accepted. No network or storage.
const HISTORY_DEMO_ACCOUNTS=[{id:'demo-a-main',creator:'Avery',label:'Avery — Main'},{id:'demo-a-free',creator:'Avery',label:'Avery — Free'},{id:'demo-b-main',creator:'Jordan',label:'Jordan — Main'}];
const HDAY=86400000;
const hdIso=ms=>new Date(ms).toISOString().slice(0,10);
function hdDate(s){if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))throw Error('Enter valid calendar dates.');const n=Date.parse(s+'T00:00:00Z');if(!Number.isFinite(n)||hdIso(n)!==s)throw Error('Enter valid calendar dates.');return n}
function hdConfig(){const today=Date.now();return {scope:'single',selected:['demo-a-main'],creator:'Avery',allConfirmed:false,from:hdIso(today-65*HDAY),to:hdIso(today-HDAY),injectFailure:true,error:null,run:null,busy:false,pause:false}}
function hdScope(c){if(c.scope==='single')return HISTORY_DEMO_ACCOUNTS.filter(a=>a.id===c.selected[0]);if(c.scope==='multi')return HISTORY_DEMO_ACCOUNTS.filter(a=>c.selected.includes(a.id));if(c.scope==='creator')return HISTORY_DEMO_ACCOUNTS.filter(a=>a.creator===c.creator);if(c.scope==='all')return c.allConfirmed?HISTORY_DEMO_ACCOUNTS.slice():[];return []}
function hdAudit(run,event,detail){run.audit.push({time:new Date().toISOString(),event,detail})}
function hdCreate(c,today=hdIso(Date.now())){
 const from=hdDate(c.from),to=hdDate(c.to),now=hdDate(today),accounts=hdScope(c);
 if(!accounts.length)throw Error('Choose at least one fictional account. All accounts require confirmation.');
 if(from>to||to>=now||from<now-365*HDAY)throw Error('Choose completed UTC days within the last 365 days, with From before or equal to To.');
 const windows=[];for(let start=from;start<=to;start+=31*HDAY)windows.push({from:hdIso(start),to:hdIso(Math.min(to,start+30*HDAY))});
 const tasks=accounts.flatMap(a=>windows.flatMap(w=>['transactions','refunds'].map(endpoint=>({account:a.id,label:a.label,from:w.from,to:w.to,endpoint,status:'Queued',pages:0}))));
 const run={accounts:accounts.map(a=>a.label),windows,tasks,index:0,cursor:null,seenCursors:[],rows:{},pages:0,duplicates:0,status:'Ready',error:null,audit:[],injectFailure:!!c.injectFailure,failedOnce:false};
 hdAudit(run,'Plan created',accounts.length+' fictional account(s), '+windows.length+' date window(s); '+tasks.length+' independent endpoint tasks');return run;
}
// Simulates the same cursor envelope as the approved API preview. A cursor is passed
// through unchanged; the adapter never guesses or advances based on page length.
function hdMockPage(task,cursor){
 const base=task.from+'-'+task.endpoint;const token='opaque-demo/'+task.account+'/'+task.from+'/'+task.endpoint+'?continuation=2';
 const row=n=>({id:base+'-'+n,currency:'USD',status:task.endpoint==='transactions'?(n===3?'loading':'done'):'unresolved',amount:task.endpoint==='transactions'?n*100:null});
 if(cursor===null)return {pagination_state:'determined',has_more:true,next_cursor:token,rows:[row(1),row(2)]};
 if(cursor===token)return {pagination_state:'determined',has_more:false,next_cursor:null,rows:[row(2),row(3)]};
 throw Error('Unknown continuation cursor.');
}
// One atomic in-memory page commit. A malformed page never changes the checkpoint.
function hdStep(run,adapter=hdMockPage){
 if(run.index>=run.tasks.length)return;
 const task=run.tasks[run.index];
 if(run.injectFailure&&!run.failedOnce&&run.pages===1){run.failedOnce=true;throw Error('Simulated provider interruption before page commit. Retry resumes from the saved cursor.');}
 const body=adapter(task,run.cursor);
 if(!body||body.pagination_state!=='determined'||typeof body.has_more!=='boolean'||!Array.isArray(body.rows))throw Error('Pagination or row list could not be verified.');
 const next=body.next_cursor;
 if(body.has_more&&(typeof next!=='string'||!next.trim()||run.seenCursors.includes(next)||next===run.cursor))throw Error('Missing or repeated continuation cursor.');
 if(!body.has_more&&next!=null)throw Error('Contradictory end of pagination.');
 const staged={...run.rows};let dupes=0;
 for(const row of body.rows){
  if(!row||typeof row.id!=='string'||!row.id.trim())throw Error('Missing provider record reference.');
  const key=JSON.stringify([task.account,task.endpoint,row.id]);
  const normalized=JSON.stringify({id:row.id,currency:row.currency,status:row.status,amount:row.amount});
  if(Object.hasOwn(staged,key)){if(staged[key]!==normalized)throw Error('Conflicting duplicate record; review required.');dupes++;}else staged[key]=normalized;
 }
 run.rows=staged;run.duplicates+=dupes;run.pages++;task.pages++;
 hdAudit(run,'Page committed (demo)',task.label+' · '+task.endpoint+' · '+task.from+' → '+task.to+' · page '+task.pages+' · '+dupes+' duplicate(s) skipped');
 if(body.has_more){run.cursor=next;run.seenCursors.push(next);task.status='In progress'}else{task.status='Complete';run.index++;run.cursor=null;run.seenCursors=[]}
 if(run.index===run.tasks.length){run.status='Complete';hdAudit(run,'Rehearsal complete','All endpoint tasks completed; no live records written.');}
}
function hdReplay(run){if(run.status!=='Complete')throw Error('Complete the rehearsal before replay.');run.tasks=run.tasks.map(t=>({...t,pages:0,status:'Queued'}));run.index=0;run.cursor=null;run.seenCursors=[];run.pages=0;run.duplicates=0;run.status='Ready';run.error=null;run.injectFailure=false;hdAudit(run,'Replay prepared','Existing fictional records retained for duplicate protection.');}

let state=freshState();
function freshState(){
 return {
  role:null,loaded:false,
  statusState:null,statusError:null,settings:null,
  accounts:null,accountsError:null,accountId:'',creators:null,
  from:'',to:'',previewState:null,previewError:null,preview:null,previewBusy:false,
  runsState:null,runsError:null,runs:[],
  ledgerState:null,ledgerError:null,transactions:[],refunds:[],ccmAgg:[],
  ledgerFrom:'',ledgerTo:'',ledgerCreator:'',
  // Phase 8B full preview
  scope:'single',multiIds:[],creatorScope:'',allConfirmed:false,
  full:null,fullBusy:false,
  healthState:null,healthError:null,health:[],healthBusyId:'',
  healthQuery:'',healthStatus:'all',healthType:'all',healthCreator:'all',healthSort:'account',healthDir:1,
  tab:'overview',
  prepAccount:'',prepState:null,prepError:null,prep:null,historyDemo:hdConfig(),pilot:{a:"",b:"",from:hdIso(Date.now()-7*HDAY),to:hdIso(Date.now()-HDAY),plan:"",status:null,caps:null,busy:false,error:null}
 };
}
export function createRevenueLive({render,toast:toastFn}){
 hooks.render=render;hooks.toast=toastFn;
 const isAdmin=()=>t.signedIn()&&t.currentRole()==='admin';
 const isManagement=()=>t.signedIn()&&t.currentRole()==='management';
 const isCcm=()=>t.signedIn()&&t.currentRole()==='ccm';
 const canSeeSync=()=>isAdmin()||isManagement();

 function daysAgoIso(n){const d=new Date(Date.now()-n*86400000);return d.toISOString().slice(0,10)}
 function isoMs(dayIso,endOfDay){const d=new Date(dayIso+'T'+(endOfDay?'23:59:59.999Z':'00:00:00.000Z'));return d.getTime()}

 function sleep(ms){return new Promise(res=>setTimeout(res,ms))}

 async function loadStatus(){
  state.statusState='loading';state.statusError=null;R();
  try{state.settings=await t.revenueStatus()||{};state.statusState='ok'}
  catch(err){state.statusState=err&&err.kind==='auth'?'expired':'error';state.statusError=err.message||'Revenue settings could not be read.'}
  R();
 }
 async function loadAccounts(){
  state.accounts=null;state.accountsError=null;R();
  try{state.accounts=await t.loadInflowwAccounts()||[]}
  catch(err){state.accountsError=err.message||'Linked Infloww accounts could not be read.'}
  R();
 }
 async function loadCreators(){
  try{state.creators=await t.loadCcmCreatorsLite()||[]}
  catch{state.creators=null}
  R();
 }
 async function loadRuns(){
  state.runsState='loading';state.runsError=null;R();
  try{state.runs=await t.loadRevenueSyncRuns()||[];state.runsState='ok'}
  catch(err){state.runsState=err&&err.kind==='auth'?'expired':'error';state.runsError=err.message||'Synchronisation history could not be read.'}
  R();
 }
 async function loadHealth(){
  state.healthState='loading';state.healthError=null;R();
  try{state.health=await t.loadRevenueConnectionHealth(300)||[];state.healthState='ok'}
  catch(err){state.healthState=err&&err.kind==='denied'?'denied':'error';state.healthError=err.message||'Connection health could not be read.'}
  R();
 }
 async function loadLedger(){
  state.ledgerState='loading';state.ledgerError=null;R();
  try{
   if(isCcm()){
    // CCM path: aggregate-only RPC — never individual rows, membership re-checked per call.
    const fromIso=state.ledgerFrom?state.ledgerFrom+'T00:00:00.000Z':null;
    const toIso=state.ledgerTo?state.ledgerTo+'T23:59:59.999Z':null;
    const agg=await t.loadCcmRevenueAggregate(fromIso,toIso)||[];
    state.ccmAgg=agg;state.transactions=[];state.refunds=[];state.ledgerState='ok';
   }else{
    const f={creator_id:state.ledgerCreator||null,from:state.ledgerFrom?state.ledgerFrom+'T00:00:00.000Z':null,to:state.ledgerTo?state.ledgerTo+'T23:59:59.999Z':null};
    const [tx,rf]=await Promise.all([t.loadRevenueTransactions(f),t.loadRevenueRefunds(f)]);
    state.ccmAgg=[];state.transactions=tx||[];state.refunds=rf||[];state.ledgerState='ok';
   }
  }catch(err){state.ledgerState=err&&err.kind==='auth'?'expired':'error';state.ledgerError=err.message||'Revenue records could not be read.'}
  R();
 }
 async function runPreview(){
  if(!isAdmin()||state.previewBusy)return;
  if(!state.accountId){state.previewError='Choose an Infloww account first.';state.previewState='error';R();return}
  if(!state.from||!state.to){state.previewError='Choose a start and end date first.';state.previewState='error';R();return}
  const startMs=isoMs(state.from,false),endMs=isoMs(state.to,true);
  const maxDays=(state.settings&&state.settings.max_window_days)||31;
  if((endMs-startMs)/86400000>maxDays){state.previewError='The date range exceeds the configured window limit ('+maxDays+' days). Choose a shorter range.';state.previewState='error';R();return}
  state.previewBusy=true;state.previewState='loading';state.previewError=null;R();
  try{
   state.preview=await t.revenuePreview(state.accountId,startMs,endMs,25,null)||null;
   state.previewState='ok';
  }catch(err){
   state.previewState=err&&err.kind==='auth'?'expired':'error';
   state.previewError=err.message||'The revenue preview could not be loaded.';
  }
  state.previewBusy=false;R();
 }

 // ===================== Phase 8B: full-range preview runner =====================

 // Resolves the account list for the chosen scope. Excludes archived accounts.
 function scopeAccounts(){
  const rows=(state.accounts||[]).filter(a=>!a.archived_at);
  if(state.scope==='single')return state.accountId?rows.filter(a=>a.id===state.accountId):[];
  if(state.scope==='multi')return rows.filter(a=>state.multiIds.includes(a.id));
  if(state.scope==='creator')return state.creatorScope?rows.filter(a=>a.creator_id===state.creatorScope):[];
  if(state.scope==='all')return state.allConfirmed?rows.slice():[];
  return [];
 }

 // Pace between provider requests using the settings rate limit (shared limiter also
 // protects on the server; this keeps one user from saturating it).
 function paceMs(){const per=Number(state.settings&&state.settings.rate_limit_per_second)||10;return Math.max(150,Math.round(1000/Math.max(1,per)))}

 async function fetchAllPages(account,startMs,endMs,kind){
  // Pages one provider endpoint until exhausted or pagination becomes undeterminable.
  // Transactions and refunds are tracked INDEPENDENTLY: each returns its own pages,
  // unique rows, duplicates removed and pagination verdict. A page whose pagination
  // state is 'indeterminate' (server could not verify the provider's more-flag or
  // cursor) is ALWAYS partial with the server's reason — a full page is never silently
  // declared complete, and no cursor is ever invented. Cursors stay opaque strings.
  const out=[];const seen=new Set();const cursorsSeen=new Set();
  let cursor=null,page=0,source=kind==='refunds'?'provider':null,note=null,dupes=0,paginationState=null,moreField=null,cursorField=null;
  const maxPages=(state.settings&&state.settings.max_pages_per_run)||40;
  const stop=res=>{res.dupes=dupes;res.paginationState=paginationState;res.moreField=moreField;res.cursorField=cursorField;return res};
  while(true){
   if(state.full.cancelRequested)return stop({rows:out,complete:false,source,note:'Cancelled after '+page+' page(s).',pages:page});
   if(page>=maxPages)return stop({rows:out,complete:false,source,note:'Page guard reached ('+maxPages+' pages).',pages:page});
   let body=null,attempts=0,lastErr=null;
   while(attempts<=2){
    if(state.full.cancelRequested)return stop({rows:out,complete:false,source,note:'Cancelled after '+page+' page(s).',pages:page});
    try{
     await sleep(attempts===0?paceMs():1500*attempts);
     body=kind==='refunds'
      ?await t.revenueRefundsPage(account.id,startMs,endMs,100,cursor)
      :await t.revenuePreviewRows(account.id,startMs,endMs,100,cursor);
     lastErr=null;break;
    }catch(err){
     lastErr=err;
     const msg=String(err&&err.message||'');
     const transient=(err&&err.kind==='rate_limited')||(err&&err.kind==='unavailable')||/rate limit|temporarily unavailable/i.test(msg);
     if(!transient)break;
     attempts++;
    }
   }
   if(lastErr)throw lastErr;
   if(!body||typeof body!=='object')throw new Error('The provider response could not be read.');
   if(kind==='refunds'&&body.refund_source==='unavailable'){source='unavailable';note=body.note||'Refund listing is unavailable for this account.';paginationState='indeterminate';return stop({rows:out,complete:false,source,note,pages:page})}
   if(!Array.isArray(body.rows)){paginationState='indeterminate';return stop({rows:out,complete:false,source,note:'The provider record list was not recognised.',pages:page})}
   const rows=body.rows;
   for(const r of rows){
    const ref=String(kind==='refunds'?(r.external_refund_id||''):r.external_tx_id||'');
    if(ref){if(seen.has(ref)){dupes++;continue}seen.add(ref)}
    out.push(r);
   }
   page++;
   paginationState=body.pagination_state==='determined'?'determined':'indeterminate';
   moreField=body.more_field||null;cursorField=body.cursor_field||null;
   if(paginationState==='indeterminate'||typeof body.has_more!=='boolean'){
    return stop({rows:out,complete:false,source,note:body.pagination_reason||'Pagination could not be determined from the provider response. Rows up to this point are shown; the result is marked partial.',pages:page});
   }
   const nextCursor=body.next_cursor;
   const stuck=body.has_more===true&&typeof nextCursor==='string'&&cursorsSeen.has(nextCursor);
   if(stuck)return stop({rows:out,complete:false,source,note:'Pagination stopped advancing safely (repeated cursor). Rows up to this point are shown; the rest of the window is marked partial.',pages:page});
   if(body.has_more===true&&(typeof nextCursor!=='string'||!nextCursor.trim()))return stop({rows:out,complete:false,source,note:'The provider reported more pages without a cursor to continue. Rows up to this point are shown.',pages:page});
   if(body.has_more!==true)return stop({rows:out,complete:true,source,note,pages:page});
   cursorsSeen.add(nextCursor);cursor=nextCursor;
  }
 }

 // Reconcile refunds against transactions per currency: refunds matched to a reversed
 // (undo) transaction are NOT subtracted again; unmatched refunds are unresolved diffs.
 function reconcile(txRows,refundRows){
  const txKey=(r,id)=>JSON.stringify([String(r.account_id||''),String(r.currency||'UNKNOWN').toUpperCase(),String(id)]);
  const txById=new Map(txRows.filter(r=>r.external_tx_id).map(r=>[txKey(r,r.external_tx_id),r]));
  const perCur=new Map();
  const bucket=cur=>{
   const c=String(cur||'UNKNOWN').toUpperCase();
   if(!perCur.has(c))perCur.set(c,{confirmed:{count:0,sum:0,missing:0},provisional:{count:0,sum:0,missing:0},reversed:{count:0,sum:0},pending_return:{count:0,sum:0},unknown:{count:0,sum:0},fees:{count:0,sum:0,missing:0},refunds:{count:0,sum:0,missing:0},refunds_matched_confirmed:0,refunds_matched_reversed:0,unresolved:{count:0,sum:0,missing:0}});
   return perCur.get(c);
  };
  const add=(b,k,amount)=>{b[k].count++;if(amount===null||amount===undefined)b[k].missing++;else b[k].sum+=Number(amount)};
  for(const r of txRows){
   const b=bucket(r.currency);
   const amt=r.amount===undefined?null:r.amount;
   if(r.status==='done')add(b,'confirmed',amt);
   else if(r.status==='loading')add(b,'provisional',amt);
   else if(r.status==='undo')add(b,'reversed',amt);
   else if(r.status==='pending_return')add(b,'pending_return',amt);
   else add(b,'unknown',amt);
   // Platform fees are summed from FINALISED transactions only — loading amounts can
   // still change and are never treated as settled fees.
   if(r.status==='done'){const f=r.fee===undefined||r.fee===null?null:Number(r.fee);b.fees.count++;if(f===null)b.fees.missing++;else b.fees.sum+=f}
  }
  const unresolved=[];
  for(const r of refundRows){
   const b=bucket(r.currency);
   const amt=r.amount===undefined||r.amount===null?null:Number(r.amount);
   const related=String(r.related_external_tx_id||'');
   const tx=related?txById.get(txKey(r,related)):null;
   if(tx&&tx.status==='undo'){b.refunds_matched_reversed++;/* already excluded from sales — never subtracted again */}
   else{
    if(tx&&tx.status==='done'){add(b,'refunds',amt);b.refunds_matched_confirmed++;}
    else{b.unresolved.count++;if(amt===null)b.unresolved.missing++;else b.unresolved.sum+=amt;unresolved.push(r)}
   }
  }
  const out=[...perCur.entries()].map(([currency,b])=>{
   const net=b.confirmed.sum-b.refunds.sum;
   return {currency,confirmed:b.confirmed,provisional:b.provisional,reversed:b.reversed,pending_return:b.pending_return,unknown:b.unknown,fees:b.fees,refunds:b.refunds,refunds_matched_confirmed:b.refunds_matched_confirmed,refunds_matched_reversed:b.refunds_matched_reversed,unresolved:b.unresolved,net_after_refunds:b.refunds.missing>0||b.confirmed.missing>0||b.unresolved.count>0?null:net};
  }).sort((a,b)=>a.currency.localeCompare(b.currency));
  return {perCurrency:out,unresolved};
 }

 // Daily / weekly / monthly summaries grouped in the reporting timezone; original
 // timestamps are never altered. Deltas appear only when both periods have data.
 function tzDay(ts,tz){
  try{return new Intl.DateTimeFormat('en-CA',{timeZone:tz||'UTC'}).format(new Date(ts))}
  catch{return new Date(ts).toISOString().slice(0,10)}
 }
 function summarize(rows,tz){
  const daily=new Map(),weekly=new Map(),monthly=new Map();
  for(const r of rows){
   if(r.status!=='done'&&r.status!=='loading')continue;
   const rawTime=r.created_at;
   // Infloww sends millisecond epoch values as digit strings; do not parse these as date text.
   const ts=(typeof rawTime==='number'||(typeof rawTime==='string'&&/^\d{13}$/.test(rawTime)))&&Number(rawTime)>=1e12&&Number(rawTime)<1e13?Number(rawTime):Date.parse(rawTime);
   if(!Number.isFinite(ts))continue;
   const day=tzDay(ts,tz);
   const d=new Date(day+'T00:00:00Z');
   const jan=new Date(Date.UTC(d.getUTCFullYear(),0,1));
   const week='W'+String(Math.ceil((((d-jan)/86400000)+jan.getUTCDay()+1)/7)).padStart(2,'0')+' '+d.getUTCFullYear();
   const month=day.slice(0,7);
   const cur=String(r.currency||'UNKNOWN').toUpperCase();
   const amt=r.amount===null||r.amount===undefined?null:Number(r.amount);
   for(const [map,key] of [[daily,day],[weekly,week],[monthly,month]]){
    const k=key+'|'+cur;
    if(!map.has(k))map.set(k,{period:key,currency:cur,count:0,sum:0,missing:0});
    const g=map.get(k);g.count++;
    if(amt===null)g.missing++;else g.sum+=amt;
   }
  }
  const render=m=>[...m.values()].sort((a,b)=>a.period.localeCompare(b.period)||a.currency.localeCompare(b.currency));
  return {daily:render(daily),weekly:render(weekly),monthly:render(monthly)};
 }

 async function runFullPreview(){
  if(!isAdmin()||state.fullBusy)return;
  if(!state.from||!state.to){toast('Choose a start and end date first.');return}
  if(state.scope==='all'&&!state.allConfirmed){toast('Confirm running all linked accounts first.');return}
  const accounts=scopeAccounts();
  if(!accounts.length){toast('No accounts match the chosen scope.');return}
  const startMs=isoMs(state.from,false),endMs=isoMs(state.to,true);
  const maxDays=(state.settings&&state.settings.max_window_days)||31;
  if((endMs-startMs)/86400000>maxDays){toast('The date range exceeds the configured window limit ('+maxDays+' days).');return}
  state.fullBusy=true;
  state.full={running:true,cancelRequested:false,accounts:accounts.map(a=>({id:a.id,label:a.source_name||a.source_username||a.id,accountType:a.account_type||'',creator_id:a.creator_id,status:'pending',pages:0,dupes:0,refundPages:0,refundDupes:0,tx:0,refunds:0,error:null,rows:[],refundRows:[]})),startedAt:Date.now(),finishedAt:null};
  R();
  const tz=String(state.settings&&state.settings.reporting_timezone||'UTC');
  for(const acc of state.full.accounts){
   if(state.full.cancelRequested){acc.status='skipped';continue}
   acc.status='running';R();
   try{
    const txRes=await fetchAllPages(acc,startMs,endMs,'transactions');
    acc.rows=txRes.rows;acc.pages=txRes.pages;acc.dupes=txRes.dupes||0;
    acc.pagination={state:txRes.paginationState,moreField:txRes.moreField,cursorField:txRes.cursorField};
    if(state.full.cancelRequested&&!txRes.complete){acc.status='cancelled'}
    else if(!txRes.complete)acc.status='partial';
    else acc.status='tx_done';
    if(txRes.note)acc.error=txRes.note;
    R();
    const rfRes=await fetchAllPages(acc,startMs,endMs,'refunds');
    acc.refundRows=rfRes.rows;
    acc.refundSource=rfRes.source;
    acc.refundPages=rfRes.pages;acc.refundDupes=rfRes.dupes||0;
    acc.refundPagination={state:rfRes.paginationState,moreField:rfRes.moreField,cursorField:rfRes.cursorField};
    if(!rfRes.complete&&acc.status!=='cancelled')acc.status='partial';
    if(rfRes.note)acc.refundNote=rfRes.note;
    acc.tx=acc.rows.length;acc.refunds=acc.refundRows.length;
    if(acc.status==='tx_done')acc.status=rfRes.complete?'done':'partial';
   }catch(err){
    acc.status=err&&err.kind==='auth'?'expired':'failed';
    acc.error=err.message||'The preview could not be run for this account.';
   }
   R();
  }
  finishFullRun(tz);
 }
 function finishFullRun(tz){
  const allTx=state.full.accounts.flatMap(a=>a.rows.map(r=>({...r,account_id:a.id,account_label:a.label,account_type:a.accountType})));
  const allRf=state.full.accounts.flatMap(a=>a.refundRows.map(r=>({...r,account_id:a.id})));
  state.full.reconciliation=reconcile(allTx,allRf);
  if(state.full.accounts.some(a=>a.status!=='done'))for(const c of state.full.reconciliation.perCurrency)c.net_after_refunds=null;
  state.full.byCreator=aggregateBy(allTx,'creator_label',r=>r.creator_id||'(unlinked)');
  state.full.byAccount=aggregateBy(allTx,'account',r=>r.account_label);
  state.full.byAccountType=aggregateBy(allTx,'account_type',r=>r.account_type||'other');
  state.full.summaries=summarize(allTx,tz);
  state.full.rawOther=collectRawOther(allTx);
  state.full.cancelled=state.full.cancelRequested;
  state.full.running=false;state.full.finishedAt=Date.now();
  state.fullBusy=false;R();
 }
 function aggregateBy(rows,key,keyOf){
  const m=new Map();
  for(const r of rows){
   if(r.status!=='done'&&r.status!=='loading')continue;
   const k=String(keyOf(r));
   const cur=String(r.currency||'UNKNOWN').toUpperCase();
   const kk=k+'|'+cur;
   if(!m.has(kk))m.set(kk,{key,label:k,group:key,currency:cur,count:0,sum:0,missing:0,confirmed:0,provisional:0});
   const g=m.get(kk);g.count++;
   const amt=r.amount===null||r.amount===undefined?null:Number(r.amount);
   if(amt===null)g.missing++;else g.sum+=amt;
   if(r.status==='done')g.confirmed++;else if(r.status==='loading')g.provisional++;
  }
  return [...m.values()].sort((a,b)=>b.sum-a.sum||a.label.localeCompare(b.label));
 }
 function collectRawOther(rows){
  const m=new Map();
  for(const r of rows)if(r.type==='other'&&r.raw_type)m.set(r.raw_type,(m.get(r.raw_type)||0)+1);
  return [...m.entries()].map(([raw_type,count])=>({raw_type,count})).sort((a,b)=>b.count-a.count);
 }
 function cancelFullPreview(){
  if(state.full&&state.full.running){state.full.cancelRequested=true;toast('Cancelling after the current page…');R()}
 }
 async function healthCheck(accountId){
  if(state.healthBusyId)return;
  state.healthBusyId=accountId;R();
  try{await t.revenueHealthCheck(accountId)}
  catch(err){toast(err.message||'The health probe failed.')}
  state.healthBusyId='';
  await loadHealth();
 }
 async function healthCheckAll(){
  if(state.healthBusyId)return;
  const rows=(state.accounts||[]).filter(a=>!a.archived_at);
  for(const a of rows){
   state.healthBusyId=a.id;R();
   try{await t.revenueHealthCheck(a.id)}catch(err){toast(err.message||'A health probe failed.')}
   await sleep(paceMs());
  }
  state.healthBusyId='';
  await loadHealth();
 }
 async function loadPrep(){
  if(!state.prepAccount){state.prep=null;state.prepState=null;R();return}
  state.prepState='loading';state.prepError=null;R();
  try{
   state.prep=await t.loadRevenueImportPrep(state.prepAccount)||[];
   state.prepState='ok';
  }catch(err){state.prepState=err&&err.kind==='denied'?'denied':'error';state.prepError=err.message||'Import preparation could not be read.'}
  R();
 }
 // Import window schedule: completed days only, at most max_window_days per window,
 // backwards from yesterday to the lookback limit.
 function importWindows(){
  const maxDays=(state.settings&&state.settings.max_window_days)||31;
  const lookback=(state.settings&&state.settings.lookback_days)||365;
  const windows=[];let end=daysAgoIso(1);
  const cutoff=daysAgoIso(lookback);
  while(end>=cutoff){
   const startIdx=new Date(end).getTime()-(maxDays-1)*86400000;
   let start=new Date(startIdx).toISOString().slice(0,10);
   if(start<cutoff)start=cutoff;
   windows.push({start,end});
   end=new Date(new Date(start).getTime()-86400000).toISOString().slice(0,10);
  }
  return windows;
 }

 // Aggregation helper (also exercised by tests): groups ledger rows per currency and
 // per direction. Missing amounts are counted separately and never treated as zero.
 function aggregate(rows,moneyKey){
  const byCurrency=new Map();
  for(const r of rows){
   const cur=String(r.currency||'UNKNOWN').toUpperCase();
   const g=byCurrency.get(cur)||{count:0,sum:0,hasValue:false,missing:0};
   g.count+=1;
   const v=r[moneyKey];
   if(v===null||v===undefined)g.missing+=1;
   else{g.sum+=Number(v);g.hasValue=true}
   byCurrency.set(cur,g);
  }
  return [...byCurrency.entries()].map(([currency,g])=>({currency,count:g.count,sum:g.hasValue?g.sum.toFixed(4):null,missing:g.missing}))
   .sort((a,b)=>a.currency.localeCompare(b.currency));
 }
 function money(total,currency,missing){
  if(total===null)return missing>0?'<span class="badge amber">Unavailable — '+missing+' record(s) without amount</span>':'<span class="badge gray">No amount recorded</span>';
  return esc(Number(total).toLocaleString('en-US',{minimumFractionDigits:4}))+' '+esc(currency)+(missing?' <span class="badge amber">+'+missing+' missing</span>':'');
 }
 // Pagination verdict badge per endpoint (transactions / refunds tracked separately).
 function paginationBadge(p){
  if(!p||!p.state)return '<span class="badge gray">—</span>';
  if(p.state==='indeterminate')return '<span class="badge amber" title="Pagination could not be verified from the provider response — result marked partial">Partial — pagination unverified</span>';
  return '<span class="badge green">Verified</span>'+(p.moreField?' <small class="muted">(' + esc(p.moreField)+(p.cursorField?'/'+esc(p.cursorField):'')+')</small>':'');
 }
 function badgeFor(status){
  const cls=status==='completed'||status==='done'||status==='healthy'?'green':status==='failed'?'red':status==='running'||status==='partial'||status==='loading'?'amber':'gray';
  return '<span class="badge '+cls+'">'+esc(status)+'</span>';
 }

 function previewBucketsView(){
  const p=state.preview;
  if(!p)return '';
  const buckets=p.buckets||[];
  let h='<section class="panel" style="margin-top:16px"><h2>Preview result</h2>'+
   '<p class="muted">Account platform reference '+esc(p.platform||'—')+' · window '+esc(new Date(p.window_start_ms).toISOString().slice(0,10))+' → '+esc(new Date(p.window_end_ms).toISOString().slice(0,10))+' · '+esc(String(p.rows_in_page))+' transaction(s) in this page. '+esc(p.note||'')+'</p>';
  h+='<div class="listitem"><small>Provider finalisation</small><strong>'+esc(String(p.status_done))+' final · '+esc(String(p.status_loading))+' still loading</strong><br><small>“Loading” rows are re-checked by the provider; their amounts can still change and are never imported as final. Unknown provider statuses are counted separately and never as confirmed sales.</small></div>';
  if(!buckets.length)h+='<p class="muted">No transactions in this window. This is a genuine empty result for the selected account and dates — not missing data.</p>';
  else h+='<div class="tablewrap"><table><thead><tr><th>Type</th><th>Currency</th><th>Count</th><th>Gross</th><th>Fees</th><th>Net</th></tr></thead><tbody>'+
   buckets.map(b=>'<tr><td>'+esc(TYPE_LABEL[b.type]||b.type)+'</td><td>'+esc(b.currency)+'</td><td>'+esc(String(b.count))+'</td><td>'+money(b.amount_sum,b.currency,b.amount_missing)+'</td><td>'+money(b.fee_sum,b.currency,b.fee_missing)+'</td><td>'+money(b.net_sum,b.currency,b.net_missing)+'</td></tr>').join('')+
   '</tbody></table></div>';
  if(p.has_more)h+='<div class="note warning"><strong>More pages exist beyond this preview.</strong><p>The preview shows the first page only. A future approved import would continue through every page with cursor pagination.</p></div>';
  if((p.sample||[]).length){
   h+='<h3 style="margin-top:14px">Sample rows (first '+p.sample.length+')</h3><div class="tablewrap"><table><thead><tr><th>Provider transaction</th><th>Occurred (original timestamp)</th><th>Type</th><th>Status</th><th>Amount</th></tr></thead><tbody>'+
    p.sample.map(s=>'<tr><td>'+esc(String(s.external_tx_id||'—'))+'</td><td>'+esc(s.created_at?new Date(Number(s.created_at)||s.created_at).toISOString().replace('T',' ').slice(0,19):'—')+'</td><td>'+esc(TYPE_LABEL[s.type]||s.type)+'</td><td>'+esc(TX_STATUS_LABEL[s.status]||s.status)+'</td><td>'+money(s.amount,s.currency||'',0)+'</td></tr>').join('')+
    '</tbody></table></div><p class="muted">No fan names or messages are shown or stored — reconciliation identifiers only.</p>';
  }
  h+='<div class="inline" style="margin-top:12px"><button class="primary" disabled title="Import mode is not available in this build">Confirm import (disabled — imports not approved)</button>'+
   '<span class="muted">Real imports stay disabled until the preview is verified against Infloww and separately approved.</span></div>';
  return h+'</section>';
 }
 // ---------- Phase 8B visual components (SVG, theme-token based) ----------
 function trendChart(daily,currencyLabel){
  const pts=daily.filter(d=>d.currency===currencyLabel);
  if(!pts.length)return '';
  const max=Math.max(...pts.map(d=>d.sum),0.0001);
  const w=Math.max(320,Math.min(760,pts.length*46)),h=150,pad=26;
  const step=pts.length>1?(w-pad*2)/(pts.length-1):0;
  const xy=pts.map((d,i)=>[pad+i*step,h-pad-(d.sum/max)*(h-pad*2)]);
  const line=xy.map((p,i)=>(i?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1)).join(' ');
  const dots=pts.map((d,i)=>'<circle cx="'+xy[i][0].toFixed(1)+'" cy="'+xy[i][1].toFixed(1)+'" r="4" class="rv-dot"><title>'+esc(d.period)+': '+esc(Number(d.sum).toFixed(2))+' '+esc(d.currency)+' ('+d.count+' transaction(s))</title></circle>').join('');
  return '<div class="rv-chart"><svg viewBox="0 0 '+w+' '+h+'" role="img" aria-label="Daily revenue trend" preserveAspectRatio="xMidYMid meet">'+
   '<line x1="'+pad+'" y1="'+(h-pad)+'" x2="'+(w-pad)+'" y2="'+(h-pad)+'" class="rv-axis"/>'+
   '<path d="'+line+'" class="rv-line"/><circle/>'+dots+'</svg>'+
   '<div class="rv-chart-x">'+pts.map(d=>'<span>'+esc(d.period.slice(5))+'</span>').join('')+'</div></div>';
 }
 function donutChart(buckets){
  const rows=buckets.filter(b=>b.amount_sum!==null&&Number(b.amount_sum)>0);
  const total=rows.reduce((s,b)=>s+Number(b.amount_sum),0);
  if(!rows.length)return '<p class="muted">No revenue to chart for this range yet.</p>';
  let acc=0;const r=52,c=2*Math.PI*r;
  const segs=rows.map((b,i)=>{
   const frac=Number(b.amount_sum)/total;const dash=(frac*c).toFixed(2);
   const off=(acc*c).toFixed(2);acc+=frac;
   return '<circle r="'+r+'" cx="70" cy="70" fill="none" stroke="'+ACCENT_COLORS[i%ACCENT_COLORS.length]+'" stroke-width="20" stroke-dasharray="'+dash+' '+(c-dash).toFixed(2)+'" stroke-dashoffset="-'+off+'" transform="rotate(-90 70 70)"><title>'+esc(TYPE_LABEL[b.type]||b.type)+': '+esc(Number(b.amount_sum).toFixed(2))+' '+esc(b.currency)+'</title></circle>';
  }).join('');
  const legend=rows.map((b,i)=>'<div class="rv-legend-item"><i style="background:'+ACCENT_COLORS[i%ACCENT_COLORS.length]+'"></i><span>'+esc(TYPE_LABEL[b.type]||b.type)+'</span><small>'+esc((Number(b.amount_sum)/total*100).toFixed(1))+'% · '+esc(b.currency)+'</small></div>').join('');
  return '<div class="rv-donutwrap"><svg viewBox="0 0 140 140" role="img" aria-label="Revenue by type">'+segs+'</svg><div class="rv-legend">'+legend+'</div></div>';
 }
 function barCompare(byAccountType){
  const rows=byAccountType.filter(b=>b.currency);
  const byType=new Map();
  for(const b of rows){
   const key=JSON.stringify([b.label,b.currency]);
   if(!byType.has(key))byType.set(key,{label:b.label,total:0,missing:0,currency:b.currency});
   const g=byType.get(key);g.total+=Number(b.sum||0);g.missing+=Number(b.missing||0);
  }
  const list=[...byType.values()].sort((a,b)=>b.total-a.total);
  if(!list.length)return '<p class="muted">No account-type comparison available yet.</p>';
  const max=Math.max(...list.map(x=>x.total),0.0001);
  return '<div class="rv-bars">'+list.map(x=>{
   const currencyMax=Math.max(...list.filter(y=>y.currency===x.currency).map(y=>y.total),0.0001);
   const pct=Math.max(2,Math.round(x.total/currencyMax*100));
   const label=String(x.label||'other').toLowerCase();
   return '<div class="rv-bar-row"><span class="rv-bar-label">'+esc(label==='main'?'Main':label==='free'?'Free':label==='vip'?'VIP':label)+'</span><div class="rv-bar"><i style="width:'+pct+'%"></i></div><small>'+esc(Number(x.total).toFixed(2))+' '+esc(x.currency)+(x.missing?' · '+x.missing+' unavailable':'')+'</small></div>';
  }).join('')+'</div>';
 }
 function kpiCard(label,value,sub,cls){
  return '<div class="rv-kpi'+(cls?' '+cls:'')+'"><div class="cap">'+esc(label)+'</div><div class="value">'+value+'</div><small>'+esc(sub)+'</small></div>';
 }

 function fullPreviewKpis(rec){
  if(!rec.perCurrency.length)return '<p class="muted">No revenue amounts available for this preview.</p>';
  const complete=state.full.accounts.every(a=>a.status==='done');
  const fmtKpi=(v,cur,missing=0)=>v===null||v===undefined||missing>0?'<span class="badge amber">Unavailable</span>':esc(Number(v).toFixed(2))+' '+esc(cur);
  return rec.perCurrency.map(c=>'<h3>Summary — '+esc(c.currency)+'</h3><div class="kpis">'+
   kpiCard('Confirmed revenue',fmtKpi(c.confirmed.sum,c.currency,c.confirmed.missing),'Finalised transactions retrieved')+
   kpiCard('Platform fees',fmtKpi(c.fees.sum,c.currency,c.fees.missing),'Fees on finalised transactions')+
   kpiCard('Provisional revenue',fmtKpi(c.provisional.sum,c.currency,c.provisional.missing),'Still loading at the provider — can change','amber')+
   kpiCard('Matched refunds',fmtKpi(complete&&c.unresolved.count===0?c.refunds.sum:null,c.currency,c.refunds.missing),'Matched to confirmed transactions; unresolved refunds are separate')+
   kpiCard('Gross after refunds',fmtKpi(c.net_after_refunds,c.currency),'Confirmed gross minus verified matched refunds; before platform fees')+
   kpiCard('Transactions',esc(String(c.confirmed.count+c.provisional.count)),'Confirmed + provisional; unknown statuses excluded')+
  '</div>').join('');
 }

 function fullPreviewView(){
  if(!state.full)return '';
  const f=state.full;
  const done=f.accounts.filter(a=>['done','partial','cancelled','failed','expired'].includes(a.status)).length;
  const pct=f.accounts.length?Math.round(done/f.accounts.length*100):0;
  let h='<section class="panel" style="margin-top:16px"><h2>Full date-range preview</h2>';
  if(f.running){
   h+='<div class="rv-progress"><div class="rv-progress-bar"><i style="width:'+pct+'%"></i></div><small>'+esc(String(done))+' of '+esc(String(f.accounts.length))+' account(s) · page-by-page, paced to the shared rate limit</small></div>';
   h+='<div class="inline"><button class="small" data-rv-cancel>Cancel preview</button></div>';
  }
  h+='<div class="rv-cards">'+f.accounts.map(a=>{
   const cls=a.status==='done'?'green':a.status==='failed'||a.status==='expired'?'red':['running','partial','tx_done'].includes(a.status)?'amber':'gray';
   const statusLabel={pending:'Pending',running:'Running…',tx_done:'Transactions done',done:'Pages complete',partial:'Partial',cancelled:'Cancelled',failed:'Failed',skipped:'Skipped',expired:'Session expired'}[a.status]||a.status;
   return '<details class="rv-acc-card'+(a.status==='failed'||a.status==='expired'?' rv-acc-fail':'')+'"><summary><span class="badge '+cls+'">'+esc(statusLabel)+'</span><strong>'+esc(a.label)+'</strong><small>'+esc(String(a.tx))+' transaction(s) · '+esc(String(a.refunds))+' refund(s) · '+esc(String(a.pages+ (a.refundPages||0)))+' page(s)</small></summary>'+
    '<div>'+
    '<div class="tablewrap"><table><thead><tr><th>Endpoint</th><th>Pages retrieved</th><th>Unique records</th><th>Duplicates removed</th><th>Pagination</th></tr></thead><tbody>'+
     '<tr><td>Transactions</td><td>'+esc(String(a.pages))+'</td><td>'+esc(String(a.tx))+'</td><td>'+esc(String(a.dupes||0))+'</td><td>'+paginationBadge(a.pagination)+'</td></tr>'+
     '<tr><td>Refunds</td><td>'+esc(String(a.refundPages||0))+'</td><td>'+esc(String(a.refunds))+'</td><td>'+esc(String(a.refundDupes||0))+'</td><td>'+paginationBadge(a.refundPagination)+'</td></tr>'+
    '</tbody></table></div>'+
    (a.refundNote?'<p class="muted">'+esc(a.refundNote)+'</p>':'')+
    (a.error?'<div class="note warning"><strong>Detail:</strong><p>'+esc(a.error)+'</p></div>':'')+
    (a.rows.length?'<div class="tablewrap"><table><thead><tr><th>Reference</th><th>Occurred</th><th>Type</th><th>Provider label</th><th>Status</th><th>Amount</th></tr></thead><tbody>'+
     a.rows.slice(0,50).map(r=>'<tr><td>'+esc(String(r.external_tx_id||'—'))+'</td><td>'+esc(fmt(r.created_at?Number(r.created_at)||r.created_at:null))+'</td><td>'+esc(TYPE_LABEL[r.type]||r.type)+'</td><td>'+esc(r.raw_type||'—')+'</td><td>'+esc(TX_STATUS_LABEL[r.status]||r.status)+'</td><td>'+(r.amount===null||r.amount===undefined?'<span class="badge gray">Unavailable</span>':esc(Number(r.amount).toFixed(4))+' '+esc(r.currency||''))+'</td></tr>').join('')+
     '</tbody></table></div>'+(a.rows.length>50?'<p class="muted">Showing the first 50 of '+a.rows.length+'.</p>':''):'<p class="muted">No transactions retrieved for this account.</p>')+
    '</div></details>';
  }).join('')+'</div>';
  const failed=f.accounts.filter(a=>['failed','expired'].includes(a.status));
  if(failed.length)h+='<div class="note warning"><strong>Failed or inaccessible accounts.</strong><p>'+failed.map(a=>esc(a.label)+': '+esc(a.error||'unknown failure')).join('<br>')+'</p></div>';
  if(!f.running&&f.reconciliation){
   const rec=f.reconciliation;
   if(f.cancelled)h+='<div class="note warning"><strong>Preview cancelled — results are partial.</strong><p class="muted">Everything retrieved before cancellation is shown and labelled partial. Nothing was written.</p></div>';
   h+=fullPreviewKpis(rec);
   h+='<h3>Reconciliation by currency</h3><div class="tablewrap"><table><thead><tr><th>Currency</th><th>Confirmed</th><th>Fees</th><th>Provisional</th><th>Reversed</th><th>Refund pending</th><th>Unknown</th><th>Matched refunds</th><th>Gross after refunds (before fees)</th><th>Unresolved</th></tr></thead><tbody>'+
    rec.perCurrency.map(c=>'<tr><td>'+esc(c.currency)+'</td><td>'+money(c.confirmed.sum,c.currency,c.confirmed.missing)+' ('+c.confirmed.count+')</td><td>'+money(c.fees.sum,c.currency,c.fees.missing)+'</td><td>'+money(c.provisional.sum,c.currency,c.provisional.missing)+' ('+c.provisional.count+')</td><td>'+esc(String(c.reversed.count))+' reversal(s)</td><td>'+esc(String(c.pending_return.count))+' pending</td><td>'+esc(String(c.unknown.count))+'</td><td>'+money(c.refunds.sum,c.currency,c.refunds.missing)+' ('+c.refunds.count+')</td><td>'+money(c.net_after_refunds,c.currency,0)+'</td><td>'+(c.unresolved.count?'<span class="badge amber">'+c.unresolved.count+' difference(s): '+(c.unresolved.missing?'amount unavailable ('+c.unresolved.missing+' missing)':esc(Number(c.unresolved.sum).toFixed(4)))+'</span>':'<span class="badge green">None</span>')+'</td></tr>').join('')+
    '</tbody></table></div>'+
    '<p class="muted">Refunds matched to a reversed transaction are never subtracted again. Reversed and refund-pending transactions are excluded from sales before any refund is applied. Differences that cannot be matched are shown separately, never absorbed.</p>';
   const topCurrency=rec.perCurrency[0]?rec.perCurrency[0].currency:'USD';
   const daily=(state.full.summaries?state.full.summaries.daily:[]).filter(d=>d.currency===topCurrency);
   if(daily.length)h+='<h3>Daily trend ('+esc(topCurrency)+')</h3>'+trendChart(daily,topCurrency);
   const typeBuckets=new Map();
   for(const a of f.accounts)for(const r of a.rows){
    const cur=String(r.currency||'UNKNOWN').toUpperCase();
    const k=r.type+'|'+cur;
    if(!typeBuckets.has(k))typeBuckets.set(k,{type:r.type,currency:cur,amount_sum:0});
    const b=typeBuckets.get(k);
    if(r.amount!==null&&r.amount!==undefined&&(r.status==='done'||r.status==='loading'))b.amount_sum+=Number(r.amount);
   }
   h+='<h3>Revenue by transaction type ('+esc(topCurrency)+' shown)</h3>'+donutChart([...typeBuckets.values()].filter(b=>b.currency===topCurrency));
   h+='<h3>Accounts compared by type</h3>'+barCompare(state.full.byAccountType);
  }
  h+='<div class="inline" style="margin-top:12px"><button class="primary" disabled title="Import mode is not available in this build">Confirm import (disabled — imports not approved)</button>'+
   '<span class="muted">Real imports stay disabled until the preview is verified against Infloww and separately approved.</span></div>';
  return h+'</section>';
 }

 function adminFullControls(){
  const accs=(state.accounts||[]).filter(a=>!a.archived_at);
  const yesterday=daysAgoIso(1);
  const scopeRadio=(val,label)=>'<label class="rv-scope"><input type="radio" name="rv-scope" value="'+val+'" '+(state.scope===val?'checked':'')+' data-rv-scope> '+esc(label)+'</label>';
  let h='<h3 style="margin-top:18px">Full date-range preview</h3><p class="muted">Retrieves every page for the chosen scope with progress, cancellation, retries and duplicate protection. Refunds are fetched separately and reconciled. Nothing is stored — only connection-health probes are recorded, server-side.</p>';
  h+='<div class="filters rv-scopebar">'+
   scopeRadio('single','One account')+scopeRadio('multi','Selected accounts')+scopeRadio('creator','All accounts of one creator')+scopeRadio('all','All linked accounts')+
   '<label>From <input type="date" data-rv-from value="'+esc(state.from)+'" max="'+esc(yesterday)+'"></label>'+
   '<label>To <input type="date" data-rv-to value="'+esc(state.to)+'" max="'+esc(yesterday)+'"></label>'+
  '</div>';
  h+='<div class="filters">';
  if(state.scope==='single'){
   h+='<label>Linked Infloww account <select data-rv-account>'+['<option value="">— Choose an account —',...accs.map(a=>'<option value="'+esc(a.id)+'" '+(state.accountId===a.id?'selected':'')+'>'+esc(a.source_name||a.source_username||a.id)+' ('+esc(a.account_type||a.platform||'')+')')].join('')+'</select></label>';
  }else if(state.scope==='multi'){
   h+='<div class="rv-multiselect">'+accs.map(a=>'<label class="rv-check"><input type="checkbox" data-rv-multi value="'+esc(a.id)+'" '+(state.multiIds.includes(a.id)?'checked':'')+'> '+esc(a.source_name||a.source_username||a.id)+'</label>').join('')+'</div>';
  }else if(state.scope==='creator'){
   const creators=[...new Map(accs.map(a=>[a.creator_id,a.creator_id])).keys()];
   h+='<label>Master creator <select data-rv-creator-scope><option value="">— Choose a creator —'+creators.map(c=>{const nm=(state.creators||[]).find(x=>x.id===c);return '<option value="'+esc(c)+'" '+(state.creatorScope===c?'selected':'')+'>'+esc(nm?nm.display_name:c.slice(0,8)+'…')+'</option>'}).join('')+'</select></label>';
  }else{
   h+='<label class="rv-check"><input type="checkbox" data-rv-all-confirm '+(state.allConfirmed?'checked':'')+'> I confirm running the preview for <strong>all '+esc(String(accs.length))+' linked accounts</strong> (one page at a time, rate-limited).</label>';
  }
  const ready=state.scope==='single'?state.accountId:state.scope==='multi'?state.multiIds.length>0:state.scope==='creator'?state.creatorScope:state.allConfirmed;
  h+='<button class="primary" data-rv-full '+(state.fullBusy||!ready?'disabled':'')+'>'+(state.fullBusy?'Running full preview…':'Preview full date range')+'</button>'+
   '<button class="small" data-rv-reload>Reload settings</button>';
  h+='</div>';
  return h;
 }

 function latestHealthMap(){
  const latest=new Map();
  for(const r of state.health||[])if(!latest.has(r.infloww_account_id))latest.set(r.infloww_account_id,r);
  return latest;
 }
 function healthFiltered(){
  const latest=latestHealthMap();
  const q=state.healthQuery.trim().toLowerCase();
  let rows=(state.accounts||[]).filter(a=>!a.archived_at).map(a=>{
   const l=latest.get(a.id)||null;
   return {a,l,result:l?l.result:'unchecked',creatorName:creatorName(a.creator_id)};
  });
  if(state.healthStatus!=='all')rows=rows.filter(r=>r.result===state.healthStatus);
  if(state.healthType!=='all')rows=rows.filter(r=>String(r.a.account_type||'other')===state.healthType);
  if(state.healthCreator!=='all')rows=rows.filter(r=>String(r.a.creator_id||'')===state.healthCreator);
  if(q)rows=rows.filter(r=>(r.a.source_name||r.a.source_username||r.a.id||'').toLowerCase().includes(q)||r.creatorName.toLowerCase().includes(q)||String(r.a.external_account_id||'').includes(q)||(r.l&&r.l.safe_message||'').toLowerCase().includes(q));
  const dir=state.healthDir;
  const val=r=>{
   if(state.healthSort==='account')return String(r.a.source_name||r.a.source_username||r.a.id||'').toLowerCase();
   if(state.healthSort==='type')return String(r.a.account_type||'other').toLowerCase();
   if(state.healthSort==='status')return r.result;
   if(state.healthSort==='checked')return r.l?new Date(r.l.checked_at).getTime():0;
   if(state.healthSort==='latency')return r.l?Number(r.l.latency_ms||0):0;
   return '';
  };
  // Master creator is always the primary grouping key; the chosen column sorts within.
  rows.sort((x,y)=>{
   const cx=x.creatorName.toLowerCase(),cy=y.creatorName.toLowerCase();
   if(cx!==cy)return cx<cy?-1:1;
   if(state.healthSort==='creator')return 0;
   const a=val(x),b=val(y);return (a<b?-1:a>b?1:0)*dir;
  });
  return rows;
 }
 function healthStatusBadge(result){
  const cls=result==='healthy'?'green':result==='unchecked'?'gray':'red';
  const label=result==='unchecked'?'Not checked yet':HEALTH_LABEL[result]||result;
  return '<span class="badge '+cls+'">'+esc(label)+'</span>';
 }
 function sortableHealthHead(key,label){
  const arrow=state.healthSort===key?(state.healthDir<0?' ▼':' ▲'):'';
  return '<th><button class="ghost rv-hsort" data-rv-hsort="'+key+'">'+esc(label)+arrow+'</button></th>';
 }
 function healthView(){
  let h='<section class="panel"><h2>Account connection health</h2>';
  if(state.healthState==='loading')h+='<p class="muted">Loading health history…</p>';
  else if(state.healthState==='denied'||state.healthState==='error'||state.healthState==='expired')h+='<div class="note warning"><strong>Connection health could not be read.</strong><p>'+esc(state.healthError||'')+'</p></div>';
  const accs=(state.accounts||[]).filter(a=>!a.archived_at);
  const latest=latestHealthMap();
  const counts={healthy:0,issues:0,unchecked:0};let lastCheck=null;
  for(const a of accs){
   const l=latest.get(a.id);
   if(!l){counts.unchecked++;continue}
   if(l.result==='healthy')counts.healthy++;else counts.issues++;
   const ts=new Date(l.checked_at).getTime();
   if(Number.isFinite(ts)&&(!lastCheck||ts>lastCheck))lastCheck=ts;
  }
  h+='<div class="kpis">'+
   kpi('Linked accounts',esc(String(accs.length)),'All non-archived Infloww connections')+
   kpi('Healthy',esc(String(counts.healthy)),'Last probe responded normally')+
   kpi('With problems',esc(String(counts.issues)),'Refused, rate-limited or unreachable')+
   kpi('Not checked yet',esc(String(counts.unchecked)),lastCheck?'Run a probe to record the first check':'No probes recorded yet')+
   (lastCheck?kpi('Last check',esc(fmt(lastCheck)),'Most recent probe across all accounts'):'')+
  '</div>';
  const types=[...new Set(accs.map(a=>String(a.account_type||'other')))].sort();
  const creators=[...new Set(accs.map(a=>String(a.creator_id||'')))].filter(Boolean).sort();
  h+='<div class="filters">'+
   '<label>Search <input type="search" data-rv-health-q value="'+esc(state.healthQuery)+'" placeholder="Account, creator, reference or error…"></label>'+
   '<label>Status <select data-rv-health-status>'+
    ['all','healthy','refused','rate_limited','unreachable','missing_config','unchecked'].map(v=>'<option value="'+v+'" '+(state.healthStatus===v?'selected':'')+'>'+esc(v==='all'?'All statuses':v==='unchecked'?'Not checked yet':HEALTH_LABEL[v]||v)+'</option>').join('')+'</select></label>'+
   '<label>Type <select data-rv-health-type><option value="all">All types</option>'+types.map(v=>'<option value="'+esc(v)+'" '+(state.healthType===v?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>'+
   '<label>Creator <select data-rv-health-creator><option value="all">All creators</option>'+creators.map(v=>'<option value="'+esc(v)+'" '+(state.healthCreator===v?'selected':'')+'>'+esc(creatorName(v))+'</option>').join('')+'</select></label>'+
   (isAdmin()?'<button class="small" data-rv-health-all '+(state.healthBusyId?'disabled':'')+'>'+(state.healthBusyId?'Checking…':'Check all connections')+'</button>':'')+
  '</div>';
  h+='<p class="muted">History is kept for '+esc(String((state.settings&&state.settings.health_retention_days)||90))+' days (configurable) and is the only data a preview may record.'+(isAdmin()?'':' Recheck actions are administrator-only.')+'</p>';
  const rows=healthFiltered();
  if(!rows.length)h+='<p class="muted">No accounts match the current filters.</p>';
  else{
   h+='<div class="tablewrap"><table><thead><tr>'+
    sortableHealthHead('account','Account')+sortableHealthHead('creator','Master creator')+
    '<th>Status</th>'+sortableHealthHead('type','Type')+sortableHealthHead('checked','Last check')+sortableHealthHead('latency','Latency')+'<th>Error reason</th>'+(isAdmin()?'<th>Recheck</th>':'')+
   '</tr></thead><tbody>';
   let lastCreator=null;
   for(const r of rows){
    if(r.creatorName!==lastCreator){
     h+='<tr class="rv-group-row"><th colspan="'+(isAdmin()?8:7)+'">'+esc(r.creatorName)+'</th></tr>';
     lastCreator=r.creatorName;
    }
    h+='<tr><td>'+esc(r.a.source_name||r.a.source_username||r.a.id)+'</td><td>'+esc(r.creatorName)+'</td><td>'+healthStatusBadge(r.result)+'</td><td>'+esc(r.a.account_type||'—')+'</td><td>'+(r.l?esc(fmt(r.l.checked_at)):'—')+'</td><td>'+(r.l?esc(String(r.l.latency_ms||0))+' ms':'—')+'</td><td>'+(r.l?esc(r.l.safe_message||'—'):'—')+'</td>'+
     (isAdmin()?'<td><button class="small" data-rv-health="'+esc(r.a.id)+'" '+(state.healthBusyId?'disabled':'')+'>'+(state.healthBusyId===r.a.id?'Probing…':'Check')+'</button></td>':'')+'</tr>';
   }
   h+='</tbody></table></div>';
  }
  if((state.health||[]).length){
   h+='<h3 style="margin-top:14px">Recent checks</h3><div class="tablewrap"><table><thead><tr><th>Account</th><th>Result</th><th>Checked</th><th>Latency</th><th>Detail</th></tr></thead><tbody>'+
    state.health.slice(0,25).map(r=>'<tr><td>'+esc(r.source_name||String(r.infloww_account_id).slice(0,8)+'…')+'</td><td>'+healthStatusBadge(r.result)+'</td><td>'+esc(fmt(r.checked_at))+'</td><td>'+esc(String(r.latency_ms||0))+' ms</td><td>'+esc(r.safe_message||'')+'</td></tr>').join('')+
    '</tbody></table></div>';
  }
  return h+'</section>';
 }

 function creatorRankingView(){
  const rows=(state.full&&state.full.byCreator)?state.full.byCreator.filter(b=>b.group!=='(unlinked)'):[];
  if(!rows.length)return '';
  const perCreator=new Map();
  for(const b of rows){
   if(!perCreator.has(b.group))perCreator.set(b.group,{label:b.group,total:0,currency:b.currency,count:0});
   const g=perCreator.get(b.group);g.total+=Number(b.sum||0);g.count+=b.count;
  }
  const list=[...perCreator.values()].sort((a,b)=>b.total-a.total);
  return '<h3>Creator performance ranking</h3><p class="muted">Click a creator to filter the summary tables below to that creator; click again to clear.</p><div class="rv-ranking">'+list.map((c,i)=>
   '<button class="rv-rank-row'+(state.rankingCreator===c.label?' rv-rank-active':'')+'" data-rv-rank="'+esc(c.label)+'"><span class="rv-rank-pos">'+(i+1)+'</span><strong>'+esc(c.label.slice(0,8)===(state.creators||[]).find(x=>x.id===c.label)?'':'')+(esc(creatorName(c.label)))+'</strong><small>'+esc(Number(c.total).toFixed(2))+' '+esc(c.currency)+' · '+esc(String(c.count))+' transaction(s)</small></button>').join('')+'</div>';
 }
 function creatorName(id){const c=(state.creators||[]).find(x=>x.id===id);return c?c.display_name:id}
 function summariesView(){
  if(!state.full||!state.full.summaries)return '';
  const s=state.full.summaries;
  const filter=state.rankingCreator;
  const txRows=state.full.accounts.flatMap(a=>a.rows.map(r=>({...r,creator_id:r.creator_id||a.creator_id})));
  const s2=filter?summarize(txRows.filter(r=>r.creator_id===filter),String(state.settings&&state.settings.reporting_timezone||'UTC')):s;
  const table=(title,rows)=>'<h3>'+esc(title)+(filter?' — '+esc(creatorName(filter)):'')+'</h3><div class="tablewrap"><table><thead><tr><th>Period</th><th>Currency</th><th>Transactions</th><th>Total</th></tr></thead><tbody>'+
   (rows.length?rows.map(r=>'<tr><td>'+esc(r.period)+'</td><td>'+esc(r.currency)+'</td><td>'+esc(String(r.count))+'</td><td>'+money(r.sum,r.currency,r.missing)+'</td></tr>').join(''):'<tr><td colspan="4" class="muted">No data.</td></tr>')+'</tbody></table></div>';
  return table('Daily summary (reporting timezone)',s2.daily)+table('Weekly summary',s2.weekly)+table('Monthly summary',s2.monthly);
 }
 function otherInvestigationView(){
  if(!state.full||!state.full.rawOther||!state.full.rawOther.length)return '';
  return '<div class="note"><strong>Transactions classified as “Other”.</strong><p>The provider types below do not match a standard category and keep their original labels — they are never silently renamed.</p><div class="tablewrap"><table><thead><tr><th>Original provider type</th><th>Count</th></tr></thead><tbody>'+state.full.rawOther.map(r=>'<tr><td>'+esc(r.raw_type)+'</td><td>'+esc(String(r.count))+'</td></tr>').join('')+'</tbody></table></div></div>';
 }


 function pilotAccounts(){return (state.accounts||[]).filter(a=>!a.archived_at&&String(a.platform||'').toLowerCase()==='onlyfans'&&String(a.external_account_id||'').trim())}
 function pilotLabel(a){return (a.source_name||a.source_username||a.id)+(a.account_type?' · '+a.account_type:'')}
 function pilotLocked(c){return c.caps?.pilot_enabled===false&&c.caps?.ledger_imports_enabled===false&&c.caps?.scheduling_enabled===false&&c.caps?.max_accounts===2&&c.caps?.max_days===7}
 function pilotView(){
  const c=state.pilot,accounts=pilotAccounts(),disabled=c.busy?'disabled':'';
  const options=(selected,other)=>'<option value="">— Choose an account —</option>'+accounts.filter(a=>a.id!==other).map(a=>'<option value="'+esc(a.id)+'" '+(a.id===selected?'selected':'')+'>'+esc(pilotLabel(a))+'</option>').join('');
  let h='<section class="panel" style="margin-top:16px"><h2>Phase 8C2 — Restricted real-data pilot</h2><div class="note warning"><strong>Pilot execution locked — no live imports or scheduling</strong><p>Administrator planning only. Prepare an unapproved metadata plan for one or two linked accounts and up to seven completed UTC days. No provider requests or ledger writes occur. Execution requires separate approval and a new backend release.</p></div>';
  h+='<div class="filters"><button class="small" data-pilot-check '+disabled+'>Check backend lock</button><span role="status">'+(pilotLocked(c)?'Backend lock verified · imports and scheduling disabled':c.caps?'Unexpected backend capabilities — planning blocked':'Backend lock not yet verified')+'</span></div>';
  if(!accounts.length)h+='<p>No eligible linked OnlyFans accounts are loaded. Link accounts or refresh the Revenue Overview first.</p>';
  h+='<div class="filters"><label>First account <select data-pilot-a '+disabled+'>'+options(c.a,c.b)+'</select></label><label>Second account (optional) <select data-pilot-b '+disabled+'>'+options(c.b,c.a)+'</select></label><label>From (UTC) <input type="date" data-pilot-from value="'+esc(c.from)+'" max="'+esc(daysAgoIso(1))+'" '+disabled+'></label><label>To (UTC) <input type="date" data-pilot-to value="'+esc(c.to)+'" max="'+esc(daysAgoIso(1))+'" '+disabled+'></label></div>';
  h+='<div class="filters"><button class="primary" data-pilot-prepare '+(c.busy||!pilotLocked(c)||!c.a?'disabled':'')+'>Prepare unapproved plan (metadata only)</button><button disabled>Run real-data pilot (locked)</button></div>';
  h+='<div class="filters"><label>Plan ID <input data-pilot-plan value="'+esc(c.plan)+'" placeholder="Existing plan UUID" '+disabled+'></label><button class="small" data-pilot-status '+(c.busy||!c.plan?'disabled':'')+'>Refresh plan status</button></div>';
  if(c.error)h+='<div class="note warning" role="status">'+esc(c.error)+'</div>';
  if(c.busy)h+='<p role="status">Checking pilot metadata…</p>';
  if(c.status){const s=c.status,tasks=Array.isArray(s.tasks)?s.tasks:[];h+='<p><strong>Plan status:</strong> '+(s.approved?'Approval recorded; execution remains locked':'Not approved')+' · '+esc(s.date_from)+' → '+esc(s.date_to)+'</p><div class="kpis">'+kpi('Endpoint tasks',String(tasks.length),'Transactions and refunds separately')+kpi('Pages processed',String(tasks.reduce((n,x)=>n+(Number(x.pages)||0),0)),'Metadata checkpoint')+kpi('Staged records',String(tasks.reduce((n,x)=>n+(Number(x.inserted)||0),0)),'Never written to the live ledger')+'</div>';}
  return h+'</section>';
 }
 async function pilotAction(action){
  if(!isAdmin())return;const c=state.pilot;if(c.busy)return;c.busy=true;c.error=null;R();
  try{
   if(action==='capabilities'){c.caps=await t.revenuePilot('capabilities');if(!pilotLocked(c))throw Error('Backend lock could not be verified. Planning blocked.');}
   if(action==='prepare'){
    if(!pilotLocked(c))throw Error('Verify the backend lock first.');const accounts=[c.a,c.b].filter(Boolean),eligible=pilotAccounts();
    if(!c.a||accounts.length>2||new Set(accounts).size!==accounts.length||accounts.some(id=>!eligible.some(a=>a.id===id)))throw Error('Choose one or two different eligible accounts.');
    const from=hdDate(c.from),to=hdDate(c.to),today=hdDate(hdIso(Date.now()));if(from>to||to>=today||from<today-365*HDAY||to-from>6*HDAY)throw Error('Choose one to seven completed UTC days within the last year.');
    const prepared=await t.revenuePilot('prepare',{accounts,from:c.from,to:c.to});if(typeof prepared.plan!=='string'||prepared.approved!==false)throw Error('Unexpected preparation response.');c.plan=prepared.plan;c.status=null;
   }
   if(action==='status'||action==='prepare'){if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(c.plan))throw Error('Enter a valid plan ID.');c.status=await t.revenuePilot('status',{plan:c.plan});}
  }catch(err){c.error=err?.message||'Pilot metadata could not be read.';if(action==='capabilities')c.caps=null;}
  finally{c.busy=false;if(state.pilot===c&&isAdmin())R();}
 }

 function historicalDemoView(){
  const c=state.historyDemo,run=c.run,locked=!!run;
  const option=(value,label,selected)=>'<option value="'+esc(value)+'" '+(selected?'selected':'')+'>'+esc(label)+'</option>';
  const disabled=locked?'disabled':'';
  let h='<section class="panel" style="margin-top:16px"><h2>Phase 8C — Historical sync rehearsal</h2><div class="note"><strong>DEMO — fictional data only</strong><p>This rehearsal uses a mock API, never reads or writes live revenue, and is reset when the page is reloaded or signed out. Live import and scheduling remain disabled.</p></div>';
  h+='<div class="filters"><label>Scope <select data-hd-scope '+disabled+'>'+[['single','One account'],['multi','Selected accounts'],['creator','All accounts of one creator'],['all','All demo accounts']].map(([v,l])=>option(v,l,c.scope===v)).join('')+'</select></label>';
  if(c.scope==='single')h+='<label>Demo account <select data-hd-account '+disabled+'>'+HISTORY_DEMO_ACCOUNTS.map(a=>option(a.id,a.label,c.selected[0]===a.id)).join('')+'</select></label>';
  if(c.scope==='multi')h+='<fieldset><legend>Demo accounts</legend>'+HISTORY_DEMO_ACCOUNTS.map(a=>'<label class="rv-check"><input type="checkbox" data-hd-multi value="'+esc(a.id)+'" '+(c.selected.includes(a.id)?'checked ':'')+disabled+'> '+esc(a.label)+'</label>').join('')+'</fieldset>';
  if(c.scope==='creator')h+='<label>Demo creator <select data-hd-creator '+disabled+'>'+['Avery','Jordan'].map(v=>option(v,v,c.creator===v)).join('')+'</select></label>';
  if(c.scope==='all')h+='<label class="rv-check"><input type="checkbox" data-hd-all '+(c.allConfirmed?'checked ':'')+disabled+'> Confirm all three fictional accounts</label>';
  h+='<label>History from (UTC) <input type="date" data-hd-from value="'+esc(c.from)+'" '+disabled+'></label><label>History to (UTC) <input type="date" data-hd-to value="'+esc(c.to)+'" '+disabled+'></label></div>';
  h+='<div class="filters"><label class="rv-check"><input type="checkbox" data-hd-fail '+(c.injectFailure?'checked ':'')+disabled+'> Simulate one provider interruption</label>';
  if(!run)h+='<button class="primary" data-hd-plan>Prepare demo sync</button>';
  if(run&&!c.busy&&run.status!=='Complete')h+='<button class="primary" data-hd-run>'+(run.status==='Ready'?'Run demo sync':'Resume demo sync')+'</button>';
  if(c.busy)h+='<button class="small" data-hd-pause>Pause after current page</button>';
  if(run&&run.status==='Complete')h+='<button class="small" data-hd-replay>Replay same plan (duplicate check)</button>';
  if(run&&!c.busy)h+='<button class="small" data-hd-reset>Start new demo plan</button>';
  h+='</div>';
  if(c.error||run&&run.error)h+='<div class="note warning" role="status"><strong>'+esc(c.error||run.error)+'</strong></div>';
  if(run){
   h+='<div class="kpis">'+kpi('Demo status',esc(run.status),'Session-only checkpoint')+kpi('Endpoint tasks',run.index+' / '+run.tasks.length,'Transactions and refunds tracked separately')+kpi('Pages processed',String(run.pages),'Only successful page commits')+kpi('Unique demo records',String(Object.keys(run.rows).length),run.duplicates+' duplicate records skipped')+'</div>';
   const active=run.tasks[run.index];h+='<p role="status">'+(active?'Checkpoint: '+esc(active.label)+' · '+esc(active.endpoint)+' · '+esc(active.from)+' to '+esc(active.to)+' · '+(run.cursor?'continuation saved':'first page pending'):'All planned endpoint tasks reviewed in the mock API.')+'</p>';
   h+='<h3>Sync plan and coverage</h3><div class="tablewrap"><table><thead><tr><th>Account</th><th>From (UTC)</th><th>To (UTC)</th><th>Endpoint</th><th>Pages</th><th>Status</th></tr></thead><tbody>'+run.tasks.map(t=>'<tr><td>'+esc(t.label)+'</td><td>'+esc(t.from)+'</td><td>'+esc(t.to)+'</td><td>'+esc(t.endpoint)+'</td><td>'+t.pages+'</td><td>'+esc(t.status)+'</td></tr>').join('')+'</tbody></table></div>';
   h+='<h3>Demo audit trail</h3><div class="tablewrap"><table><thead><tr><th>UTC timestamp</th><th>Event</th><th>Detail</th></tr></thead><tbody>'+run.audit.slice().reverse().map(a=>'<tr><td>'+esc(a.time)+'</td><td>'+esc(a.event)+'</td><td>'+esc(a.detail)+'</td></tr>').join('')+'</tbody></table></div>';
  }
  return h+'</section>';
 }
 async function historicalDemoRun(){
  const c=state.historyDemo,run=c.run;if(!isAdmin()||!run||c.busy||run.status==='Complete')return;
  c.busy=true;c.pause=false;run.error=null;const action=run.status==='Ready'?'Rehearsal started':'Rehearsal resumed';run.status='Running';hdAudit(run,action,'Explicit administrator demo action');R();
  try{while(run.index<run.tasks.length){await sleep(80);if(state.historyDemo!==c||!isAdmin())return;if(c.pause){run.status='Paused';hdAudit(run,'Paused','Checkpoint retained; no partial page committed.');break}hdStep(run);R();}}
  catch(err){run.status='Interrupted';run.error=err.message;hdAudit(run,'Interrupted',err.message);}
  finally{c.busy=false;if(state.historyDemo===c)R();}
 }

 function importPrepView(){
  const accs=(state.accounts||[]).filter(a=>!a.archived_at);
  let h='<section class="panel" style="margin-top:16px"><h2>Historical import preparation (disabled)</h2><p class="muted">Prepares — but never starts — a historical import. Windows are at most '+esc(String((state.settings&&state.settings.max_window_days)||31))+' completed days, back to the '+esc(String((state.settings&&state.settings.lookback_days)||365))+'-day lookback limit. Duplicates are prevented in the database by unique references; an interrupted import resumes from the last watermark; every action is audit-logged with actor and time.</p>';
  h+='<div class="filters"><label>Account <select data-rv-prep-account><option value="">— Choose an account —'+accs.map(a=>'<option value="'+esc(a.id)+'" '+(state.prepAccount===a.id?'selected':'')+'>'+esc(a.source_name||a.source_username||a.id)+'</option>').join('')+'</select></label></div>';
  if(state.prepState==='error'||state.prepState==='denied')h+='<div class="note warning"><strong>Import preparation could not be read.</strong><p>'+esc(state.prepError||'')+'</p></div>';
  if(state.prepState==='ok'&&state.prepAccount){
   const windows=importWindows();
   const coverage=state.prep.filter(r=>r.kind==='coverage');
   const wm=state.prep.find(r=>r.kind==='watermark');
   h+='<h3>Proposed import windows ('+windows.length+')</h3><div class="tablewrap"><table><thead><tr><th>#</th><th>From</th><th>To</th><th>Days</th><th>Coverage</th></tr></thead><tbody>'+
    windows.map((w,i)=>{
     const covered=coverage.some(c=>c.window_start&&new Date(c.window_start).getTime()<=new Date(w.start+'T00:00:00Z').getTime()&&c.window_end&&new Date(c.window_end).getTime()>=new Date(w.end+'T23:59:59Z').getTime());
     return '<tr><td>'+(i+1)+'</td><td>'+esc(w.start)+'</td><td>'+esc(w.end)+'</td><td>'+esc(String(Math.round((new Date(w.end)-new Date(w.start))/86400000)+1))+'</td><td>'+(covered?'<span class="badge green">Already covered</span>':'<span class="badge gray">Not imported</span>')+'</td></tr>';
    }).join('')+'</tbody></table></div>';
   h+='<p class="muted">'+(wm?'Last recorded progress point: '+esc(fmt(wm.window_end))+'. A future import resumes from there.':'No watermark yet — a future import would start from the newest completed day backwards.')+'</p>';
  }
  h+='<div class="inline" style="margin-top:12px"><button class="primary" disabled title="Import mode is not available in this build">Confirm import (disabled — imports not approved)</button>'+
   '<span class="muted">No real import and no scheduled synchronisation will run before the preview is reconciled against Infloww and activation is separately approved.</span></div>';
  return h+'</section>';
 }
 function adminView(){
  const s=state.settings||{};
  let h='<div class="kpis">'+
   kpi('Reporting timezone',esc(s.reporting_timezone||'—'),'Original timestamps always preserved')+
   kpi('Imports',state.statusState==='ok'&&!s.imports_enabled?'Disabled':'Check','No financial record is ever written by this build')+
   kpi('Max window',esc(String(s.max_window_days||'—'))+' days','Per preview request (provider limit 31)')+
   kpi('Historical lookback',esc(String(s.lookback_days||'—'))+' days','Provider keeps 1 year of transactions')+
  '</div>';
  h+='<section class="panel"><h2>Read-only revenue preview</h2><p class="muted">Runs against the live Infloww API for one linked account and date range. Nothing is imported; totals are computed from the provider response with original currencies kept separate.</p>';
  if(state.statusState==='error'||state.statusState==='expired')h+='<div class="note warning"><strong>Revenue settings could not be read.</strong><p>'+esc(state.statusError||'')+'</p></div>';
  h+='<div class="filters">'+
   '<label>Linked Infloww account <select data-rv-account>'+['<option value="">— Choose an account —',...(state.accounts||[]).filter(a=>!a.archived_at).map(a=>'<option value="'+esc(a.id)+'" '+(state.accountId===a.id?'selected':'')+'>'+esc(a.source_name||a.source_username||a.id)+' ('+esc(a.account_type||a.platform||'')+')')].join('')+'</select></label>'+
   '<label>From <input type="date" data-rv-from value="'+esc(state.from)+'" max="'+esc(daysAgoIso(1))+'"></label>'+
   '<label>To <input type="date" data-rv-to value="'+esc(state.to)+'" max="'+esc(daysAgoIso(1))+'"></label>'+
   '<button class="primary" data-rv-preview '+(state.previewBusy?'disabled':'')+'>'+(state.previewBusy?'Running preview…':'Run preview')+'</button>'+
   '<button class="small" data-rv-reload>Reload settings</button>'+
  '</div>';
  h+='<p class="muted">The single-page preview uses completed days only: today and future dates are refused here and again on the server.</p>';
  if(state.accountsError)h+='<div class="note warning"><strong>Linked accounts could not be read.</strong><p>'+esc(state.accountsError)+'</p></div>';
  if(state.previewState==='error'||state.previewState==='expired')h+='<div class="note warning"><strong>The preview could not be run.</strong><p>'+esc(state.previewError||'')+'</p></div>';
  if(state.previewState==='loading')h+='<p class="muted">Contacting Infloww for the selected window…</p>';
  h+=previewBucketsView();
  h+='<div class="inline" style="margin-top:12px"><button class="primary" disabled title="Import mode is not available in this build">Confirm import (disabled — imports not approved)</button>'+
   '<span class="muted">Real imports stay disabled until the preview is verified against Infloww and separately approved.</span></div>';
  h+=adminFullControls();
  h+=fullPreviewView();
  h+=overviewCurrencyView();
  return h+'</section>';
 }
 // Consolidated per-currency totals with a run-level data-coverage badge.
 function overviewCurrencyView(){
  if(!state.full||!state.full.reconciliation)return '<p class="muted">Run the full date-range preview to see consolidated totals per currency with data-coverage badges.</p>';
  const rec=state.full.reconciliation;
  const statuses=state.full.accounts.map(a=>a.status);
  const complete=statuses.length&&statuses.every(s=>s==='done');
  const anyBad=statuses.some(s=>['partial','cancelled','failed','expired'].includes(s));
  const reconciled=rec.perCurrency.every(c=>c.unresolved.count===0&&c.refunds.missing===0&&c.confirmed.missing===0);
  const coverage=complete&&reconciled?'<span class="badge green">Pages complete</span>':complete?'<span class="badge amber">Pages complete — reconciliation unresolved</span>':anyBad?'<span class="badge amber">Partial</span>':'<span class="badge amber">Provisional</span>';
  return '<h3>Currency totals</h3><div class="tablewrap"><table><thead><tr><th>Currency</th><th>Confirmed</th><th>Fees</th><th>Provisional</th><th>Matched refunds</th><th>Gross after refunds (before fees)</th><th>Unresolved</th><th>Coverage</th></tr></thead><tbody>'+
   rec.perCurrency.map(c=>'<tr><td>'+esc(c.currency)+'</td><td>'+money(c.confirmed.sum,c.currency,c.confirmed.missing)+'</td><td>'+money(c.fees.sum,c.currency,c.fees.missing)+'</td><td>'+money(c.provisional.sum,c.currency,c.provisional.missing)+'</td><td>'+money(c.refunds.sum,c.currency,c.refunds.missing)+'</td><td>'+money(c.net_after_refunds,c.currency,0)+'</td><td>'+(c.unresolved.count?'<span class="badge amber">'+c.unresolved.count+' difference(s)</span>':'<span class="badge green">None</span>')+'</td><td>'+coverage+'</td></tr>').join('')+
   '</tbody></table></div>';
 }
 function syncHistoryView(){
  let h='<section class="panel" style="margin-top:16px"><h2>Synchronisation history</h2>';
  if(state.runsState==='loading')h+='<p class="muted">Loading run history…</p>';
  else if(state.runsState==='error'||state.runsState==='expired')h+='<div class="note warning"><strong>History could not be read.</strong><p>'+esc(state.runsError||'')+'</p></div>';
  else if(!state.runs.length)h+='<p class="muted">No synchronisation has run yet. Real imports and scheduled synchronisation stay disabled until separately approved — the absence of runs is expected, not an error.</p>';
  else h+='<div class="tablewrap"><table><thead><tr><th>Started</th><th>Mode</th><th>Status</th><th>Window</th><th>Inserted / updated / skipped / failed</th><th>Note</th></tr></thead><tbody>'+
   state.runs.slice(0,50).map(r=>'<tr><td>'+esc(fmt(r.started_at))+'</td><td>'+esc(r.mode)+'</td><td>'+badgeFor(r.status)+'</td><td>'+(r.window_start?esc(r.window_start.slice(0,10))+' → '+esc(r.window_end.slice(0,10)):'—')+'</td><td>'+esc([r.rows_inserted,r.rows_updated,r.rows_skipped,r.rows_failed].join(' / '))+'</td><td>'+esc(r.safe_error||'')+'</td></tr>').join('')+
   '</tbody></table></div>';
  return h+'</section>';
 }
 function ccmAggView(){
  let h='<p class="muted">Aggregated revenue for the creators currently assigned to you. The database re-checks your staff status and active assignments on every load and returns totals only — never individual transaction rows. Detailed records and synchronisation history are restricted to administrators and management.</p>';
  h+='<div class="filters"><label>From <input type="date" data-rv-ledger-from value="'+esc(state.ledgerFrom)+'"></label>'+
   '<label>To <input type="date" data-rv-ledger-to value="'+esc(state.ledgerTo)+'"></label>'+
   '<button class="small" data-rv-ledger-reload>Refresh aggregates</button></div>';
  const rows=state.ccmAgg||[];
  if(state.ledgerState==='loading')h+='<p class="muted">Loading aggregates…</p>';
  else if(state.ledgerState==='error'||state.ledgerState==='expired')h+='<div class="note warning"><strong>Aggregates could not be read.</strong><p>'+esc(state.ledgerError||'')+'</p></div>';
  else if(!rows.length)h+='<div class="note"><strong>No imported revenue for your portfolio yet.</strong><p class="muted">Revenue imports have never run (imports stay disabled by design until approved). This is “information not yet imported” — different from a verified zero-revenue period.</p></div>';
  else{
   const covered=rows.some(r=>r.coverage_label==='complete'),partial=rows.some(r=>r.coverage_label==='partial');
   h+='<div class="note '+(covered&&!partial?'':'warning')+'"><strong>Data coverage: '+(covered&&!partial?'complete for imported periods':partial?'partial — some assigned creators have no complete import coverage':'no complete import coverage yet')+'.</strong><p class="muted">“Complete” means an imported, contiguous covered window exists for a creator; “partial” means records exist but coverage is incomplete; “not imported” means nothing was imported. Absence of rows is never a verified zero.</p></div>';
   h+='<div class="tablewrap"><table><thead><tr><th>Creator</th><th>Type</th><th>Currency</th><th>Transactions</th><th>Gross</th><th>Fees</th><th>Net</th><th>Missing amounts</th><th>Refunds</th><th>Refunded total</th><th>Coverage</th></tr></thead><tbody>';
   h+=rows.map(r=>'<tr><td>'+esc(String(r.creator_id||'').slice(0,8)+'…')+'</td><td>'+esc(TYPE_LABEL[r.tx_type]||r.tx_type)+'</td><td>'+esc(r.currency||'n/a')+'</td><td>'+esc(String(r.tx_count||0))+'</td><td>'+money(r.amount_sum===null?null:r.amount_sum,r.currency||'',Number(r.amount_missing||0))+'</td><td>'+money(r.fee_sum===null?null:r.fee_sum,r.currency||'',Number(r.fee_missing||0))+'</td><td>'+money(r.net_sum===null?null:r.net_sum,r.currency||'',Number(r.net_missing||0))+'</td><td>'+esc(String(Number(r.amount_missing||0)+Number(r.fee_missing||0)+Number(r.net_missing||0)))+'</td><td>'+esc(String(r.refund_count||0))+'</td><td>'+money(r.refund_amount_sum===null?null:r.refund_amount_sum,r.currency||'',Number(r.refund_amount_missing||0))+'</td><td>'+coverageBadge(r.coverage_label)+'</td></tr>').join('');
   h+='</tbody></table></div>';
  }
  return h;
 }
 function coverageBadge(label){
  const cls=label==='complete'?'green':label==='partial'?'amber':'gray';
  const text=label==='complete'?'Complete':label==='partial'?'Partial':'Not imported';
  return '<span class="badge '+cls+'">'+esc(text)+'</span>';
 }
 function ledgerView(){
  let h='<section class="panel" style="margin-top:16px"><h2>'+(isCcm()?'My portfolio revenue':'Detailed revenue records')+'</h2>';
  if(isCcm())return h+ccmAggView()+'</section>';
  h+='<p class="muted">Detailed transaction and refund records as imported. Aggregated totals per currency below; nothing is combined across currencies. Individual financial records are restricted to administrators and management by the database.</p>';
  h+='<div class="filters"><label>Creator <select data-rv-ledger-creator><option value="">All visible</option>'+creatorOptions().map(c=>'<option value="'+esc(c.id)+'" '+(state.ledgerCreator===c.id?'selected':'')+'>'+esc(c.label)+'</option>').join('')+'</select></label>'+
   '<label>From <input type="date" data-rv-ledger-from value="'+esc(state.ledgerFrom)+'"></label>'+
   '<label>To <input type="date" data-rv-ledger-to value="'+esc(state.ledgerTo)+'"></label>'+
   '<button class="small" data-rv-ledger-reload>Refresh records</button></div>';
  if(state.ledgerState==='loading')h+='<p class="muted">Loading records…</p>';
  else if(state.ledgerState==='error'||state.ledgerState==='expired')h+='<div class="note warning"><strong>Records could not be read.</strong><p>'+esc(state.ledgerError||'')+'</p></div>';
  else{
   const noData=!state.transactions.length&&!state.refunds.length;
   if(noData)h+='<div class="note"><strong>No imported revenue records' +(isCcm()?' for your portfolio':'')+' yet.</strong><p class="muted">Revenue imports have never run (imports are disabled by design until approved). This is “information not yet imported” — it is different from a verified zero-revenue period, which can only be confirmed after a complete import.</p></div>';
   else{
    const txAgg=aggregate(state.transactions,'amount'),refAgg=aggregate(state.refunds,'amount');
    h+='<h3>Gross by currency</h3><div class="tablewrap"><table><thead><tr><th>Currency</th><th>Transactions</th><th>Gross total</th><th>Refunds</th><th>Refunded total</th></tr></thead><tbody>'+
     [...new Set([...txAgg,...refAgg].map(b=>b.currency))].sort().map(cur=>{
      const tx=txAgg.find(b=>b.currency===cur)||{count:0,sum:null,missing:0},rf=refAgg.find(b=>b.currency===cur)||{count:0,sum:null,missing:0};
      return '<tr><td>'+esc(cur)+'</td><td>'+esc(String(tx.count))+'</td><td>'+money(tx.sum,cur,tx.missing)+'</td><td>'+esc(String(rf.count))+'</td><td>'+money(rf.sum,cur,rf.missing)+'</td></tr>';
     }).join('')+'</tbody></table></div>';
    h+='<h3 style="margin-top:14px">Transactions ('+state.transactions.length+')</h3>'+ledgerTable(state.transactions.map(r=>({id:r.external_tx_id,at:r.provider_created_at,type:r.tx_type,status:r.tx_status,currency:r.currency,amount:r.amount})));
    h+='<h3 style="margin-top:14px">Refunds ('+state.refunds.length+')</h3>'+ledgerTable(state.refunds.map(r=>({id:r.external_refund_id,at:r.provider_created_at,type:'refund',status:null,currency:r.currency,amount:r.amount})));
   }
  }
  return h+'</section>';
 }
 function ledgerTable(rows){
  if(!rows.length)return '<p class="muted">None.</p>';
  return '<div class="tablewrap"><table><thead><tr><th>Reference</th><th>Occurred (original timestamp)</th><th>Type</th><th>Status</th><th>Amount</th></tr></thead><tbody>'+
   rows.slice(0,100).map(r=>'<tr><td>'+esc(String(r.id||'—'))+'</td><td>'+esc(fmt(r.at))+'</td><td>'+esc(TYPE_LABEL[r.type]||r.type)+'</td><td>'+(r.status?esc(TX_STATUS_LABEL[r.status]||r.status):'—')+'</td><td>'+(r.amount===null||r.amount===undefined?'<span class="badge gray">Unavailable</span>':esc(Number(r.amount).toFixed(4))+' '+esc(r.currency||''))+'</td></tr>').join('')+
   '</tbody></table></div>'+(rows.length>100?'<p class="muted">Showing the first 100 of '+rows.length+'.</p>':'');
 }
 function creatorOptions(){
  const map=new Map();
  for(const r of state.transactions)if(r.creator_id)map.set(r.creator_id,r.creator_id);
  for(const r of state.refunds)if(r.creator_id)map.set(r.creator_id,r.creator_id);
  return [...map.keys()].map(id=>({id,label:id.slice(0,8)+'…'}));
 }
 function kpi(label,value,sub){return '<div class="kpi"><div class="cap">'+label+'</div><div class="value">'+value+'</div><small>'+esc(sub)+'</small></div>'}

 function tabBar(){
  const canSync=canSeeSync();
  const tabs=[['overview','Revenue Overview']];
  if(!isCcm())tabs.push(['creators','Creator Performance'],['transactions','Transactions'],['refunds','Refunds']);
  if(canSync)tabs.push(['health','Account Health']);
  if(!isCcm())tabs.push(['imports','Import Centre']);
  if(canSync)tabs.push(['history','Sync History']);
  return '<div class="tabs rv-tabs" role="tablist">'+tabs.map(([id,label])=>
   '<button data-rv-tab="'+id+'" '+(state.tab===id?'class="active"':'')+' role="tab">'+esc(label)+'</button>').join('')+'</div>';
 }
 function tabPanels(){
  const role=t.currentRole();
  let h='';
  if(isCcm())return ledgerView();
  if(state.tab==='overview'){
   if(isAdmin())h+=adminView();
   h+='<section class="panel" style="margin-top:16px"><h2>Currency totals</h2>'+overviewCurrencyView()+summariesView()+'</section>';
  }
  else if(state.tab==='creators'&&!isCcm())h+='<section class="panel"><h2>Creator performance</h2><p class="muted">Ranked by preview totals; click a creator to filter the daily, weekly and monthly summaries. Currencies are never combined.</p>'+creatorRankingView()+summariesView()+'</section>';
  else if(state.tab==='transactions'&&!isCcm())h+=transactionsTabView();
  else if(state.tab==='refunds'&&!isCcm())h+=refundsTabView();
  else if(state.tab==='health'&&canSeeSync())h+=healthView();
  else if(state.tab==='imports'&&!isCcm())h+=(isAdmin()?pilotView()+historicalDemoView():'')+importPrepView()+otherInvestigationView();
  else if(state.tab==='history'&&canSeeSync())h+=syncHistoryView();
  else h='<p class="muted">Choose a tab.</p>';
  return h;
 }
 function transactionsTabView(){
  const f=state.full;
  let h='<section class="panel"><h2>Transactions</h2>';
  if(!f||!f.accounts){h+='<p class="muted">Run the full date-range preview to see retrieved transactions here. Detailed imported records remain available below.</p>'}
  else{
   const rows=f.accounts.flatMap(a=>a.rows.map(r=>({...r,account:a.label})));
   h+='<p class="muted">'+rows.length+' transaction(s) retrieved by the latest full preview. Full preview results are shown in Revenue Overview; the tables below are imported detailed records.</p>';
  }
  h+=ledgerView();
  return h+'</section>';
 }
 function refundsTabView(){
  const f=state.full;
  let h='<section class="panel"><h2>Refunds</h2>';
  if(f&&f.reconciliation){
   const rec=f.reconciliation;
   h+='<h3>Reconciliation by currency</h3><div class="tablewrap"><table><thead><tr><th>Currency</th><th>Refunds</th><th>Matched to confirmed</th><th>Matched to reversed (never re-deducted)</th><th>Unresolved differences</th></tr></thead><tbody>'+
    rec.perCurrency.map(c=>'<tr><td>'+esc(c.currency)+'</td><td>'+money(c.refunds.sum,c.currency,c.refunds.missing)+' ('+c.refunds.count+')</td><td>'+esc(String(c.refunds_matched_confirmed))+'</td><td>'+esc(String(c.refunds_matched_reversed))+'</td><td>'+(c.unresolved.count?'<span class="badge amber">'+c.unresolved.count+' difference(s): '+(c.unresolved.missing?'amount unavailable ('+c.unresolved.missing+' missing)':esc(Number(c.unresolved.sum).toFixed(4)))+'</span>':'<span class="badge green">None</span>')+'</td></tr>').join('')+
    '</tbody></table></div>';
  }else h+='<p class="muted">Run the full date-range preview to reconcile refunds here.</p>';
  h+=ledgerView();
  return h+'</section>';
 }
 function revenueView(){
  if(!t.signedIn())return headless('Infloww Revenue','Sign in to view revenue reporting.')+'<div class="panel"><p class="muted">Revenue reporting is available to administrators, management and assigned CCMs.</p></div>';
  const role=t.currentRole();
  if(!['admin','management','ccm'].includes(role))return headless('Infloww Revenue','Access denied')+'<div class="panel"><div class="note warning"><strong>Access denied.</strong><p>Your staff role is not permitted to view revenue data.</p></div></div>';
  let h=headless('Infloww Revenue','Operational revenue reporting from the Infloww connection. FIN remains the company financial system — these figures are operational indicators, not accounting records.')+
   '<div class="note"><strong>Preview stage.</strong><p class="muted">Real imports and scheduled synchronisation are disabled. Totals appear only after an approved import; the preview reads the provider directly without writing anything. Only connection-health probes are recorded.</p></div>';
  h+=tabBar();
  h+=tabPanels();
  return h;
 }
 function headless(title,sub){return '<div class="header"><div><h1>'+esc(title)+'</h1><p>'+esc(sub)+'</p></div></div>'}

 async function ensure(){
  if(!t.signedIn())return;
  const role=t.currentRole();
  if(state.loaded&&state.role===role)return;
  state.role=role;state.loaded=true;
  state.tab='overview';
  const jobs=[];
  if(role==='admin'){
   jobs.push(loadStatus(),loadAccounts(),loadCreators());
   state.from=daysAgoIso(7);state.to=daysAgoIso(1);
  }
  if(role==='admin'||role==='management'){jobs.push(loadRuns(),loadHealth())}
  jobs.push(loadLedger());
  await Promise.all(jobs);
 }
 function reset(){state=freshState()}
 function getState(){return state}

 document.addEventListener('click',async e=>{
  const el=e.target.closest('[data-pilot-check],[data-pilot-prepare],[data-pilot-status],[data-hd-plan],[data-hd-run],[data-hd-pause],[data-hd-reset],[data-hd-replay],[data-rv-preview],[data-rv-reload],[data-rv-ledger-reload],[data-rv-full],[data-rv-cancel],[data-rv-health],[data-rv-health-all],[data-rv-rank],[data-rv-tab],[data-rv-hsort]');
  if(!el)return;
  if(isAdmin()){
   if(el.dataset.pilotCheck!==undefined){await pilotAction('capabilities');return}
   if(el.dataset.pilotPrepare!==undefined){await pilotAction('prepare');return}
   if(el.dataset.pilotStatus!==undefined){await pilotAction('status');return}
   const c=state.historyDemo,d=el.dataset;
   if(d.hdPlan!==undefined){if(!c.run){try{c.run=hdCreate(c);c.error=null}catch(err){c.error=err.message}R()}return}
   if(d.hdRun!==undefined){await historicalDemoRun();return}
   if(d.hdPause!==undefined){if(c.busy)c.pause=true;return}
   if(d.hdReset!==undefined){if(!c.busy){state.historyDemo=hdConfig();R()}return}
   if(d.hdReplay!==undefined){if(!c.busy&&c.run&&c.run.status==='Complete'){hdReplay(c.run);R()}return}
  }
  if(el.dataset.rvTab!==undefined){state.tab=el.dataset.rvTab;R();return}
  if(el.dataset.rvHsort!==undefined){
   const key=el.dataset.rvHsort;
   if(state.healthSort===key)state.healthDir=-state.healthDir;else{state.healthSort=key;state.healthDir=1}
   R();return;
  }
  if(el.dataset.rvPreview!==undefined){await runPreview();return}
  if(el.dataset.rvReload!==undefined){await loadStatus();return}
  if(el.dataset.rvLedgerReload!==undefined){await loadLedger();return}
  if(el.dataset.rvFull!==undefined){await runFullPreview();return}
  if(el.dataset.rvCancel!==undefined){cancelFullPreview();return}
  if(el.dataset.rvHealthAll!==undefined){await healthCheckAll();return}
  if(el.dataset.rvHealth!==undefined){await healthCheck(el.dataset.rvHealth);return}
  if(el.dataset.rvRank!==undefined){state.rankingCreator=state.rankingCreator===el.dataset.rvRank?null:el.dataset.rvRank;R();return}
 });
 document.addEventListener('change',e=>{
  const d=e.target.dataset;
  if(isAdmin()&&!state.pilot.busy){const c=state.pilot;const key=[['pilotA','a'],['pilotB','b'],['pilotFrom','from'],['pilotTo','to'],['pilotPlan','plan']].find(([k])=>d[k]!==undefined);if(key){c[key[1]]=e.target.value.trim();if(key[1]==='plan')c.status=null;c.error=null;R();return;}}
  if(isAdmin()&&!state.historyDemo.run){const c=state.historyDemo;let changed=true;
   if(d.hdScope!==undefined){c.scope=e.target.value;c.allConfirmed=false;if(!c.selected.length)c.selected=['demo-a-main'];}
   else if(d.hdAccount!==undefined)c.selected=[e.target.value];
   else if(d.hdMulti!==undefined)c.selected=e.target.checked?[...new Set([...c.selected,e.target.value])]:c.selected.filter(x=>x!==e.target.value);
   else if(d.hdCreator!==undefined)c.creator=e.target.value;
   else if(d.hdAll!==undefined)c.allConfirmed=e.target.checked;
   else if(d.hdFrom!==undefined)c.from=e.target.value;
   else if(d.hdTo!==undefined)c.to=e.target.value;
   else if(d.hdFail!==undefined)c.injectFailure=e.target.checked;
   else changed=false;
   if(changed){c.error=null;R();return}
  }
  if(d.rvAccount!==undefined){state.accountId=e.target.value;R();return}
  if(d.rvFrom!==undefined){state.from=e.target.value;return}
  if(d.rvTo!==undefined){state.to=e.target.value;return}
  if(d.rvLedgerCreator!==undefined){state.ledgerCreator=e.target.value;loadLedger();return}
  if(d.rvLedgerFrom!==undefined){state.ledgerFrom=e.target.value;return}
  if(d.rvLedgerTo!==undefined){state.ledgerTo=e.target.value;return}
  if(d.rvHealthQ!==undefined){state.healthQuery=e.target.value;R();return}
  if(d.rvHealthStatus!==undefined){state.healthStatus=e.target.value;R();return}
  if(d.rvHealthType!==undefined){state.healthType=e.target.value;R();return}
  if(d.rvHealthCreator!==undefined){state.healthCreator=e.target.value;R();return}
  if(d.rvScope!==undefined){state.scope=e.target.value;R();return}
  if(d.rvMulti!==undefined){
   const id=e.target.value;
   if(e.target.checked){if(!state.multiIds.includes(id))state.multiIds=[...state.multiIds,id]}
   else state.multiIds=state.multiIds.filter(x=>x!==id);
   R();return;
  }
  if(d.rvCreatorScope!==undefined){state.creatorScope=e.target.value;R();return}
  if(d.rvAllConfirm!==undefined){state.allConfirmed=e.target.checked;R();return}
  if(d.rvPrepAccount!==undefined){state.prepAccount=e.target.value;loadPrep();return}
 });

 return {ensure,reset,getState,revenueView,runPreview,runFullPreview,cancelFullPreview,
  __test:{hdConfig,hdScope,hdCreate,hdMockPage,hdStep,hdReplay,aggregate,money,scopeAccounts,reconcile,summarize,importWindows,cancelFullPreview,healthCheck,loadPrep,loadHealth,setTab:id=>{state.tab=id},
   setAccounts:rows=>{state.accounts=rows},state:()=>state}};
}
