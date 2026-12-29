// Phase 8A: Infloww revenue — read-only preview, sync history and portfolio aggregates.
// Administrator: settings snapshot + date-range preview through the ccm-infloww-revenue
// edge function (preview only; the import confirm action is rendered disabled because no
// import mode exists in this build). Management: sync history. CCM: aggregate revenue for
// their own assigned portfolio only (rows filtered by the database, never the browser).
// Currencies are never summed together; missing amounts render as Unavailable, not zero.
import * as t from './supabase-historical.js';

const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=v=>v?new Date(v).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}):"—";
const hooks={render:null,toast:null};
function R(){if(hooks.render)hooks.render()}
function toast(msg){if(hooks.toast)hooks.toast(msg)}

const TYPE_LABEL={subscription:'Subscription',recurring_subscription:'Recurring subscription',tips:'Tips',messages:'Messages',streams:'Streams',posts:'Posts',referrals:'Referrals',other:'Other'};
const TX_STATUS_LABEL={loading:'Loading (provider still finalising)',done:'Final',undo:'Reversed',pending_return:'Refund pending'};

let state=freshState();
function freshState(){
 return {
  role:null,loaded:false,
  statusState:null,statusError:null,settings:null,
  accounts:null,accountsError:null,accountId:'',
  from:'',to:'',previewState:null,previewError:null,preview:null,previewBusy:false,
  runsState:null,runsError:null,runs:[],
  ledgerState:null,ledgerError:null,transactions:[],refunds:[],ccmAgg:[],
  ledgerFrom:'',ledgerTo:'',ledgerCreator:''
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
 async function loadRuns(){
  state.runsState='loading';state.runsError=null;R();
  try{state.runs=await t.loadRevenueSyncRuns()||[];state.runsState='ok'}
  catch(err){state.runsState=err&&err.kind==='auth'?'expired':'error';state.runsError=err.message||'Synchronisation history could not be read.'}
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

 function previewBucketsView(){
  const p=state.preview;
  if(!p)return '';
  const buckets=p.buckets||[];
  let h='<section class="panel" style="margin-top:16px"><h2>Preview result</h2>'+
   '<p class="muted">Account platform reference '+esc(p.platform||'—')+' · window '+esc(new Date(p.window_start_ms).toISOString().slice(0,10))+' → '+esc(new Date(p.window_end_ms).toISOString().slice(0,10))+' · '+esc(String(p.rows_in_page))+' transaction(s) in this page. '+esc(p.note||'')+'</p>';
  h+='<div class="listitem"><small>Provider finalisation</small><strong>'+esc(String(p.status_done))+' final · '+esc(String(p.status_loading))+' still loading</strong><br><small>“Loading” rows are re-checked by the provider; their amounts can still change and are never imported as final.</small></div>';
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
   '<label>Linked Infloww account <select data-rv-account>'+['<option value="">— Choose an account —',...(state.accounts||[]).map(a=>'<option value="'+esc(a.id)+'" '+(state.accountId===a.id?'selected':'')+'>'+esc(a.source_name||a.source_username||a.id)+' ('+esc(a.platform||'')+')')].join('')+'</select></label>'+
   '<label>From <input type="date" data-rv-from value="'+esc(state.from)+'"></label>'+
   '<label>To <input type="date" data-rv-to value="'+esc(state.to)+'"></label>'+
   '<button class="primary" data-rv-preview '+(state.previewBusy?'disabled':'')+'>'+(state.previewBusy?'Running preview…':'Run preview')+'</button>'+
   '<button class="small" data-rv-reload>Reload settings</button>'+
  '</div>';
  if(state.accountsError)h+='<div class="note warning"><strong>Linked accounts could not be read.</strong><p>'+esc(state.accountsError)+'</p></div>';
  if(state.previewState==='error'||state.previewState==='expired')h+='<div class="note warning"><strong>The preview could not be run.</strong><p>'+esc(state.previewError||'')+'</p></div>';
  if(state.previewState==='loading')h+='<p class="muted">Contacting Infloww for the selected window…</p>';
  h+=previewBucketsView();
  h+='<div class="inline" style="margin-top:12px"><button class="primary" disabled title="Import mode is not available in this build">Confirm import (disabled — imports not approved)</button>'+
   '<span class="muted">Real imports stay disabled until the preview is verified against Infloww and separately approved.</span></div>';
  return h+'</section>';
  return h;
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
 function badgeFor(status){
  const cls=status==='completed'?'green':status==='failed'?'red':status==='running'?'amber':'gray';
  return '<span class="badge '+cls+'">'+esc(status)+'</span>';
 }
 function creatorOptions(){
  const map=new Map();
  for(const r of state.transactions)if(r.creator_id)map.set(r.creator_id,r.creator_id);
  for(const r of state.refunds)if(r.creator_id)map.set(r.creator_id,r.creator_id);
  return [...map.keys()].map(id=>({id,label:id.slice(0,8)+'…'}));
 }
 function kpi(label,value,sub){return '<div class="kpi"><div class="cap">'+label+'</div><div class="value">'+value+'</div><small>'+esc(sub)+'</small></div>'}

 function revenueView(){
  if(!t.signedIn())return headless('Infloww Revenue','Sign in to view revenue reporting.')+'<div class="panel"><p class="muted">Revenue reporting is available to administrators, management and assigned CCMs.</p></div>';
  const role=t.currentRole();
  if(!['admin','management','ccm'].includes(role))return headless('Infloww Revenue','Access denied')+'<div class="panel"><div class="note warning"><strong>Access denied.</strong><p>Your staff role is not permitted to view revenue data.</p></div></div>';
  let h=headless('Infloww Revenue','Operational revenue reporting from the Infloww connection. FIN remains the company financial system — these figures are operational indicators, not accounting records.')+
   '<div class="note"><strong>Preview stage.</strong><p class="muted">Real imports and scheduled synchronisation are disabled. Totals appear only after an approved import; the preview below reads the provider directly without writing anything.</p></div>';
  if(role==='admin')h+=adminView();
  if(canSeeSync())h+=syncHistoryView();
  h+=ledgerView();
  return h;
 }
 function headless(title,sub){return '<div class="header"><div><h1>'+esc(title)+'</h1><p>'+esc(sub)+'</p></div></div>'}

 async function ensure(){
  if(!t.signedIn())return;
  const role=t.currentRole();
  if(state.loaded&&state.role===role)return;
  state.role=role;state.loaded=true;
  const jobs=[];
  if(role==='admin'){jobs.push(loadStatus(),loadAccounts());state.from=daysAgoIso(7);state.to=daysAgoIso(0)}
  if(role==='admin'||role==='management')jobs.push(loadRuns());
  jobs.push(loadLedger());
  await Promise.all(jobs);
 }
 function reset(){state=freshState()}
 function getState(){return state}

 document.addEventListener('click',async e=>{
  const el=e.target.closest('[data-rv-preview],[data-rv-reload],[data-rv-ledger-reload]');
  if(!el)return;
  if(el.dataset.rvPreview!==undefined){await runPreview();return}
  if(el.dataset.rvReload!==undefined){await loadStatus();return}
  if(el.dataset.rvLedgerReload!==undefined){await loadLedger();return}
 });
 document.addEventListener('change',e=>{
  const d=e.target.dataset;
  if(d.rvAccount!==undefined){state.accountId=e.target.value;return}
  if(d.rvFrom!==undefined){state.from=e.target.value;return}
  if(d.rvTo!==undefined){state.to=e.target.value;return}
  if(d.rvLedgerCreator!==undefined){state.ledgerCreator=e.target.value;loadLedger();return}
  if(d.rvLedgerFrom!==undefined){state.ledgerFrom=e.target.value;return}
  if(d.rvLedgerTo!==undefined){state.ledgerTo=e.target.value;return}
 });

 return {ensure,reset,getState,revenueView,runPreview,
  __test:{aggregate,money,setAccounts:rows=>{state.accounts=rows},state:()=>state}};
}
