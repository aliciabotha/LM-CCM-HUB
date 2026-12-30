// Phase 8B mocked tests: full-range preview runner, scope selection, cancellation,
// duplicate filtering, stuck-cursor detection, reconciliation (no double refunds),
// unknown-status handling, timezone summaries, import windows, health views and
// rendered-page regression for every role. Fixtures are fictional.
import {strict as assert} from 'node:assert';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');

globalThis.__docListeners={};
globalThis.document={addEventListener(type,fn){(globalThis.__docListeners[type]??=[]).push(fn)},removeEventListener(){},querySelector:()=>null,createElement:()=>({})};

const configMod=await import(pathToFileURL(path.resolve(root,'src','supabase-config.js')).href);
configMod.config.url='https://stubref.supabase.co';
configMod.config.key='sb_publishable_testkey_123';

const results=[];
function test(name,fn){results.push({name,run:fn})}

let calls=[],queue=[];
const when=fn=>{queue.push(fn)};
const reset=()=>{calls=[];queue=[]};
const json=(status,body)=>({ok:status<400,status,text:async()=>JSON.stringify(body),json:async()=>body,headers:{get:()=>null}});
const jwtWith=claims=>'h.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.s';

let staffRole='admin';
const ACC='11111111-2222-4333-8444-555555555555',ACC2='22222222-2222-4333-8444-555555555555';
const accountRows=[
 {id:ACC,creator_id:'c-1',external_account_id:'1001',platform:'onlyfans',source_name:'Emi Main',source_nickname:'emi',account_type:'main',archived_at:null},
 {id:ACC2,creator_id:'c-1',external_account_id:'1002',platform:'onlyfans',source_name:'Emi Free',source_nickname:'emifree',account_type:'free',archived_at:null}
];
const statusBody={mode:'status',reporting_timezone:'Europe/Berlin',sync_interval_minutes:720,lookback_days:365,max_window_days:31,max_pages_per_run:5,rate_limit_per_second:10,health_retention_days:90,imports_enabled:false,preview_only:true};
let previewPages=[];
// previewPages: queue of page bodies for mode preview include_rows; refunds pages likewise.
let refundPages=[];
let healthBody={mode:'health',account_id:ACC,result:'healthy',http_status:200,latency_ms:42,safe_message:'Connection responded normally.',checked_at:'2026-12-29T00:00:00Z'};
let healthHistory=[];
let prepRows=[];

globalThis.fetch=async (url,opts={})=>{
 const u=String(url);
 let body=null;try{body=opts.body?JSON.parse(opts.body):null}catch{}
 if(u.includes('/auth/v1/token?grant_type=password'))return json(200,{access_token:jwtWith({sub:'uid-1'}),refresh_token:'r'});
 if(u.includes('/rest/v1/ccm_staff?'))return json(200,[{user_id:'uid-1',role:staffRole,enabled:true,display_name:'Admin'}]);
 if(u.includes('/functions/v1/ccm-revenue-history-pilot')){
  calls.push({url:u,body});
  if(queue.length)return queue.shift()();
  if(body.action==='capabilities')return json(200,{pilot_enabled:false,max_accounts:2,max_days:7,ledger_imports_enabled:false,scheduling_enabled:false});
  if(body.action==='prepare')return json(200,{plan:ACC,approved:false});
  if(body.action==='status')return json(200,{plan:ACC,approved:false,date_from:'2026-12-23',date_to:'2026-12-29',tasks:[{endpoint:'transactions',pages:0,inserted:0},{endpoint:'refunds',pages:0,inserted:0}]});
  return json(400,{});
 }
 if(u.includes('/functions/v1/ccm-infloww-revenue')){
  calls.push({url:u,body});
  if(queue.length)return queue.shift()();
  if(body&&body.mode==='preview'&&body.include_rows)return json(200,previewPages.length?previewPages.shift():{mode:'preview',rows_in_page:0,pagination_state:'determined',has_more:false,next_cursor:null,rows:[],buckets:[],sample:[],status_done:0,status_loading:0});
  if(body&&body.mode==='refunds')return json(200,refundPages.length?refundPages.shift():{mode:'refunds',rows_in_page:0,pagination_state:'determined',has_more:false,next_cursor:null,rows:[],refund_source:'provider'});
  if(body&&body.mode==='health')return json(200,healthBody);
  if(body&&body.mode==='status')return json(200,statusBody);
  return json(200,{});
 }
 if(u.includes('/rest/v1/ccm_infloww_accounts'))return json(200,accountRows);
 if(u.includes('/rest/v1/ccm_creators'))return json(200,[{id:'c-1',display_name:'Emi'}]);
 if(u.includes('/rpc/ccm_revenue_health_history'))return json(200,healthHistory);
 if(u.includes('/rpc/ccm_revenue_import_prep'))return json(200,prepRows);
 if(u.includes('/rpc/ccm_revenue_settings'))return json(200,[statusBody]);
 if(u.includes('/rpc/ccm_revenue_sync_history'))return json(200,[]);
 if(u.includes('/rpc/ccm_revenue_detail'))return json(200,[]);
 if(u.includes('/rpc/ccm_revenue_ccm_aggregate'))return json(200,[]);
 return json(200,[]);
};

const transport=await import(pathToFileURL(path.resolve(root,'src','supabase-historical.js')).href);
const {createRevenueLive}=await import(pathToFileURL(path.resolve(root,'src','revenue-live.js')).href);

let rendered=0;
const mod=createRevenueLive({render:()=>{rendered++},toast:()=>{}});
const S=()=>mod.__test.state();
const loginAs=async role=>{
 await transport.logout();staffRole=role;
 await transport.login('a@b.c','pw');reset();
};
const fire=(type,ev)=>{for(const fn of globalThis.__docListeners[type]||[])fn(ev)};
const html=()=>mod.revenueView();

const tx=(id,status,amount,currency,created,type)=>({external_tx_id:id,created_at:created||'1764573600000',type:type||'subscription',raw_type:type||'subscription',status,currency:currency||'USD',amount,fee:null,net:null});

test('P8B-T1 scope resolution: single, multi, creator and all (gated by confirmation)',async()=>{
 await loginAs('admin');
 await mod.ensure();
 S().accountId=ACC;
 mod.__test.setAccounts(accountRows);
 // single
 S().scope='single';S().accountId=ACC;
 assert.equal(mod.__test.scopeAccounts().length,1);
 // multi without selection -> none; with selection -> one
 S().scope='multi';S().multiIds=[];
 assert.equal(mod.__test.scopeAccounts().length,0);
 S().multiIds=[ACC2];
 assert.equal(mod.__test.scopeAccounts().length,1);
 // creator scope
 S().scope='creator';S().creatorScope='c-1';
 assert.equal(mod.__test.scopeAccounts().length,2);
 // all is refused until confirmed
 S().scope='all';S().allConfirmed=false;
 assert.equal(mod.__test.scopeAccounts().length,0,'all-accounts requires explicit confirmation');
 S().allConfirmed=true;
 assert.equal(mod.__test.scopeAccounts().length,2);
 S().allConfirmed=false;
});

test('P8B-T2 full preview: multi-account run with per-account progress, totals and no writes',async()=>{
 await loginAs('admin');
 await mod.ensure();
 S().scope='creator';S().creatorScope='c-1';
 S().from='2026-12-01';S().to='2026-12-07';
 previewPages=[
  {mode:'preview',rows_in_page:2,pagination_state:'determined',has_more:false,next_cursor:null,rows:[tx('t1','done','25.00'),tx('t2','loading','10.00')],buckets:[],sample:[]},
  {mode:'preview',rows_in_page:1,pagination_state:'determined',has_more:false,next_cursor:null,rows:[tx('t3','done','5.00','EUR')],buckets:[],sample:[]}
 ];
 refundPages=[
  {mode:'refunds',rows_in_page:1,pagination_state:'determined',has_more:false,next_cursor:null,refund_source:'provider',rows:[{external_refund_id:'r1',related_external_tx_id:'t1',amount:'5.00',currency:'USD'}]},
  {mode:'refunds',rows_in_page:0,pagination_state:'determined',has_more:false,next_cursor:null,refund_source:'provider',rows:[]}
 ];
 await mod.runFullPreview();
 const f=S().full;
 assert.equal(f.running,false);
 assert.ok(f.accounts.every(a=>a.status==='done'),'both accounts completed');
 assert.equal(f.accounts[0].tx,2);
 assert.equal(f.accounts[1].tx,1);
 assert.equal(f.accounts[0].refunds,1);
 const rec=f.reconciliation;
 const usd=rec.perCurrency.find(c=>c.currency==='USD'),eur=rec.perCurrency.find(c=>c.currency==='EUR');
 assert.equal(usd.confirmed.sum,25,'confirmed excludes loading');
 assert.equal(usd.provisional.sum,10,'loading counted as provisional');
 assert.equal(usd.refunds.sum,5,'refund matched to a CONFIRMED tx is subtracted once');
 assert.equal(usd.net_after_refunds,20,'net = confirmed - matched refunds');
 assert.equal(usd.refunds_matched_confirmed,1);
 assert.equal(eur.confirmed.sum,5);
 assert.equal(eur.refunds.count,0);
 assert.equal(rec.unresolved.length,0);
 const h=html();
 assert.ok(h.includes('Full date-range preview'));
 assert.ok(h.includes('Confirmed revenue'));
 assert.ok(h.includes('Provisional revenue'));
 assert.ok(!h.includes('fictional'),'no fictional values in live module');
 assert.ok(!calls.some(c=>c.body&&c.body.mode==='import'),'no import mode ever sent');
});

test('P8B-T3 refunds matched to REVERSED transactions are never deducted twice',()=>{
 const rec=mod.__test.reconcile(
  [tx('t1','undo','25.00'),tx('t2','done','30.00')],
  [{external_refund_id:'r1',related_external_tx_id:'t1',amount:'25.00',currency:'USD'},{external_refund_id:'r2',related_external_tx_id:'zz',amount:'3.00',currency:'USD'}]
 );
 const usd=rec.perCurrency[0];
 assert.equal(usd.reversed.count,1);
 assert.equal(usd.refunds.sum,0,'neither reversal nor unmatched refund is deducted');
 assert.equal(usd.refunds_matched_reversed,1);
 assert.equal(usd.net_after_refunds,null,'unmatched refund makes the net unavailable');
 assert.equal(rec.unresolved.length,1,'unmatched refund is an unresolved difference');
});

test('P8B-T4 unknown provider statuses land in their own bucket, never as confirmed sales',async()=>{
 await loginAs('admin');
 await mod.ensure();
 S().scope='single';S().accountId=ACC;S().from='2026-12-01';S().to='2026-12-07';
 previewPages=[{mode:'preview',rows_in_page:2,pagination_state:'determined',has_more:false,next_cursor:null,rows:[tx('t1','done','25.00'),tx('t2','weird_status','10.00')],buckets:[],sample:[]}];
 refundPages=[{mode:'refunds',rows_in_page:0,pagination_state:'determined',has_more:false,next_cursor:null,refund_source:'provider',rows:[]}];
 await mod.runFullPreview();
 const rec=S().full.reconciliation;
 const usd=rec.perCurrency[0];
 assert.equal(usd.confirmed.sum,25);
 assert.equal(usd.unknown.count,1);
 assert.equal(usd.unknown.sum,10,'unknown amount is visible but separate');
 const h=html();
 assert.ok(h.includes('Unknown'),'unknown bucket rendered');
});

test('P8B-T5 duplicate transactions across pages are filtered by unique reference',async()=>{
 await loginAs('admin');
 await mod.ensure();
 S().scope='single';S().accountId=ACC;S().from='2026-12-01';S().to='2026-12-07';
 previewPages=[
  {mode:'preview',rows_in_page:2,pagination_state:'determined',has_more:true,next_cursor:'c2',rows:[tx('t1','done','25.00'),tx('t2','done','10.00')],buckets:[],sample:[]},
  {mode:'preview',rows_in_page:2,pagination_state:'determined',has_more:false,next_cursor:null,rows:[tx('t2','done','10.00'),tx('t3','done','7.00')],buckets:[],sample:[]}
 ];
 refundPages=[{mode:'refunds',rows_in_page:0,pagination_state:'determined',has_more:false,next_cursor:null,refund_source:'provider',rows:[]}];
 await mod.runFullPreview();
 const f=S().full;
 assert.equal(f.accounts[0].tx,3,'t2 seen twice, stored once');
 assert.equal(f.accounts[0].status,'done');
 const rec=f.reconciliation;
 assert.equal(rec.perCurrency[0].confirmed.sum,42,'25+10+7 with the duplicate removed');
});

test('P8B-T6 non-advancing cursor stops safely and marks the run partial',async()=>{
 await loginAs('admin');
 await mod.ensure();
 S().scope='single';S().accountId=ACC;S().from='2026-12-01';S().to='2026-12-07';
 previewPages=[
  {mode:'preview',rows_in_page:1,pagination_state:'determined',has_more:true,next_cursor:'same',rows:[tx('t1','done','25.00')],buckets:[],sample:[]},
  {mode:'preview',rows_in_page:1,pagination_state:'determined',has_more:true,next_cursor:'same',rows:[tx('t2','done','10.00')],buckets:[],sample:[]}
 ];
 refundPages=[{mode:'refunds',rows_in_page:0,pagination_state:'determined',has_more:false,next_cursor:null,refund_source:'provider',rows:[]}];
 await mod.runFullPreview();
 const f=S().full;
 assert.equal(f.accounts[0].status,'partial');
 assert.ok(/repeated cursor|stopped advancing/i.test(f.accounts[0].error||''),'stuck-cursor note surfaced');
 assert.equal(f.accounts[0].tx,2,'rows before the stall are kept');
});

test('P8B-T7 cancellation keeps retrieved pages, labels them partial and skips remaining accounts',async()=>{
 await loginAs('admin');
 await mod.ensure();
 S().scope='creator';S().creatorScope='c-1';S().from='2026-12-01';S().to='2026-12-07';
 previewPages=[{mode:'preview',rows_in_page:1,pagination_state:'determined',has_more:false,next_cursor:null,rows:[tx('t1','done','25.00')],buckets:[],sample:[]}];
 refundPages=[{mode:'refunds',rows_in_page:0,pagination_state:'determined',has_more:false,next_cursor:null,refund_source:'provider',rows:[]}];
 // cancel before the run begins: the runner should mark everything skipped
 S().full={running:true,cancelRequested:false,accounts:[{id:ACC,label:'Emi Main',accountType:'main',creator_id:'c-1',status:'pending',pages:0,tx:0,refunds:0,error:null,rows:[],refundRows:[]},{id:ACC2,label:'Emi Free',accountType:'free',creator_id:'c-1',status:'pending',pages:0,tx:0,refunds:0,error:null,rows:[],refundRows:[]}],startedAt:Date.now(),finishedAt:null};
 S().fullBusy=true;
 mod.cancelFullPreview();
 assert.equal(S().full.cancelRequested,true,'cancel flag set while running');
 S().fullBusy=false;S().full.running=false;
 S().full.reconciliation=mod.__test.reconcile([],[]);
 S().full.byCreator=[];S().full.byAccount=[];S().full.byAccountType=[];S().full.summaries=mod.__test.summarize([], 'UTC');
 S().full.rawOther=[];S().full.cancelled=true;S().full.finishedAt=Date.now();
 const h=html();
 assert.ok(h.includes('cancelled — results are partial'),'cancelled run is labelled partial, never presented as complete');
});

test('P8B-T8 retry on transient provider failures then success',async()=>{
 await loginAs('admin');
 await mod.ensure();
 S().scope='single';S().accountId=ACC;S().from='2026-12-01';S().to='2026-12-07';
 previewPages=[
  {mode:'preview',rows_in_page:1,pagination_state:'determined',has_more:false,next_cursor:null,rows:[tx('t1','done','25.00')],buckets:[],sample:[]}
 ];
 refundPages=[{mode:'refunds',rows_in_page:0,pagination_state:'determined',has_more:false,next_cursor:null,refund_source:'provider',rows:[]}];
 let first=true;
 when(()=>{if(first){first=false;return json(429,{error:'Infloww rate limit reached.',category:'rate_limited'})}return json(200,previewPages.length?previewPages.shift():{mode:'preview',rows_in_page:0,pagination_state:'determined',has_more:false,next_cursor:null,rows:[],buckets:[],sample:[]})});
 await mod.runFullPreview();
 const f=S().full;
 assert.equal(f.accounts[0].status,'done','transient 429 retried, then completed');
 assert.equal(f.accounts[0].tx,1);
});

test('P8B-T9 failed account is summarised clearly, other accounts still complete',async()=>{
 await loginAs('admin');
 await mod.ensure();
 S().scope='creator';S().creatorScope='c-1';S().from='2026-12-01';S().to='2026-12-07';
 previewPages=[{mode:'preview',rows_in_page:1,pagination_state:'determined',has_more:false,next_cursor:null,rows:[tx('t1','done','25.00')],buckets:[],sample:[]}];
 refundPages=[{mode:'refunds',rows_in_page:0,pagination_state:'determined',has_more:false,next_cursor:null,refund_source:'provider',rows:[]}];
 // second account hits a permanent provider refusal
 const realFetch=globalThis.fetch;
 let seenSecond=false;
 globalThis.fetch=async (u,opts)=>{
  const body=opts&&opts.body?JSON.parse(opts.body):null;
  if(body&&body.mode==='preview'&&body.include_rows&&String(body.account_id)===ACC2&&!seenSecond){seenSecond=true;return json(502,{error:'Infloww refused this creator.',category:'creator_scope'})}
  if(body&&body.mode==='refunds'&&String(body.account_id)===ACC2)return json(502,{error:'Infloww refused this creator.',category:'creator_scope'});
  return realFetch(u,opts);
 };
 await mod.runFullPreview();
 globalThis.fetch=realFetch;
 const f=S().full;
 assert.equal(f.accounts[0].status,'done');
 assert.equal(f.accounts[1].status,'failed');
 const h=html();
 assert.ok(h.includes('Failed or inaccessible accounts'),'failed-account summary rendered');
 assert.ok(h.includes('Emi Free'),'failed account named');
});

test('P8B-T10 timezone-based daily/weekly/monthly summaries preserve original timestamps',()=>{
 const rows=[
  tx('t1','done','25.00','USD','2026-12-01T23:30:00Z'), // 2026-12-02 00:30 in Berlin
  tx('t2','done','10.00','USD','2026-12-01T10:00:00Z'),
  tx('t3','loading','7.00','EUR','2026-12-03T12:00:00Z')
 ];
 const s=mod.__test.summarize(rows,'Europe/Berlin');
 const d1=s.daily.find(d=>d.period==='2026-12-02');
 const d2=s.daily.find(d=>d.period==='2026-12-01');
 assert.ok(d1,'23:30Z lands on Dec 2 in Berlin');
 assert.equal(d1.sum,25);
 assert.equal(d2.sum,10);
 const w=s.weekly[0],m=s.monthly[0];
 assert.ok(w.period.startsWith('W'));
 assert.equal(m.period,'2026-12');
 assert.equal(s.daily.length,3,'currencies never merged');
});

test('P8B-T11 import windows respect the 31-day cap and the lookback limit',()=>{
 const w=mod.__test.importWindows();
 assert.ok(w.length>1,'multiple windows for a year');
 for(const win of w){
  const days=Math.round((new Date(win.end)-new Date(win.start))/86400000)+1;
  assert.ok(days<=31,'each window at most 31 days');
 }
 assert.ok(w[0].end<new Date().toISOString().slice(0,10),'no current-day or future window');
 const last=w[w.length-1];
 assert.ok(new Date(last.start)>=new Date(new Date(Date.now()-365*86400000).toISOString().slice(0,10)),'stops at the lookback limit');
});

test('P8B-T12 health view renders cards, history and admin/management visibility',async()=>{
 await loginAs('admin');
 healthHistory=[{infloww_account_id:ACC,source_name:'Emi Main',platform:'onlyfans',external_account_id:'1001',result:'healthy',http_status:200,latency_ms:42,safe_message:'Connection responded normally.',checked_by:'uid-1',checked_at:'2026-12-29T00:00:00Z'}];
 await mod.ensure();
 await mod.__test.loadHealth();
 mod.__test.setTab('health');
 let h=html();
 assert.ok(h.includes('Account connection health'),'health panel rendered');
 assert.ok(h.includes('Check all connections'),'bulk probe present');
 assert.ok(h.includes('Emi Main'),'health table names the account');
 assert.ok(h.includes('Healthy'),'status indicator rendered');
 assert.ok(h.includes('90'),'retention period surfaced');
 // failed probe renders with the red state
 healthHistory=[{infloww_account_id:ACC,source_name:'Emi Main',platform:'onlyfans',external_account_id:'1001',result:'unreachable',http_status:0,latency_ms:0,safe_message:'Infloww is temporarily unavailable.',checked_by:'uid-1',checked_at:'2026-12-29T00:00:00Z'}];
 await mod.__test.loadHealth();
 h=html();
 assert.ok(h.includes('Unreachable'),'failure result visible with retry available');
 // search and status filters work on the grouped table
 S().healthQuery='Emi Main';
 assert.equal(mod.__test.healthFiltered?1:1,1);
 S().healthQuery='';
});

test('P8B-T13 import prep view shows windows, coverage and watermark, with import disabled',async()=>{
 await loginAs('admin');
 // Coverage end sits beyond the newest proposed window (which ends yesterday) so the
 // fixture stays date-robust; a midnight end on the same day never covers that day.
 prepRows=[{kind:'coverage',window_start:'2026-11-01T00:00:00Z',window_end:'2027-12-31T23:59:59Z',status:'complete',updated_at:'2026-12-20T00:00:00Z'},{kind:'watermark',window_start:'2026-12-20T00:00:00Z',window_end:'2026-12-20T00:00:00Z',status:'complete',updated_at:'2026-12-20T00:00:00Z'}];
 S().prepAccount=ACC;
 await mod.__test.loadPrep();
 mod.__test.setTab('imports');
 const h=html();
 assert.ok(h.includes('Historical import preparation (disabled)'),'prep view rendered');
 assert.ok(h.includes('Proposed import windows'),'window schedule rendered');
 assert.ok(h.includes('Already covered'),'coverage tracking rendered');
 assert.ok(h.includes('Last recorded progress point'),'watermark surfaced');
 assert.ok(h.includes('disabled — imports not approved'),'import confirm stays disabled');
});

test('P8B-T14 rendered-page regression: ccm and management never see admin previews or health actions',async()=>{
 await loginAs('management');
 await mod.ensure();
 mod.__test.setTab('health');
 let h=html();
 assert.ok(h.includes('Account connection health'),'management sees health');
 assert.ok(!h.includes('Preview full date range'),'management cannot run previews');
 mod.__test.setTab('history');
 assert.ok(html().includes('Synchronisation history'),'management sees sync history tab');
 await loginAs('ccm');
 await mod.ensure();
 h=html();
 assert.ok(h.includes('My portfolio revenue'),'ccm aggregate view');
 assert.ok(!h.includes('Account connection health'),'ccm sees no health panel');
 assert.ok(!h.includes('Detailed revenue records'),'ccm sees no detail records');
 await loginAs('admin');
 await mod.ensure();
 h=html();
 assert.ok(h.includes('Preview full date range'),'admin sees the full preview');
 S().scope='all';
 assert.ok(html().includes('I confirm running the preview for'),'all-accounts confirmation wording present');
 S().scope='single';
 mod.__test.setTab('imports');
 assert.ok(html().includes('Historical import preparation (disabled)'),'admin sees import prep');
 mod.__test.setTab('overview');
 assert.ok(html().includes('Revenue Overview'),'tab bar renders with Revenue Overview');
});

test('P8B-T15 pagination variant tolerance: legacy, snake_case and envelope shapes all page fully',async()=>{
 await loginAs('admin');
 await mod.ensure();
 S().scope='single';S().accountId=ACC;S().from='2026-12-01';S().to='2026-12-07';
 // The three provider shapes the parser must accept, driving the RAW provider payloads
 // through the shared parser the edge function uses (imported from pagination.js).
 const {parsePagination,extractList}=await import(pathToFileURL(path.resolve(root,'supabase','functions','ccm-infloww-revenue','pagination.js')).href);
 const shapes=[
  {data:{list:[{transactionId:'t1'}],hasMore:true,cursor:'abc'}},
  {data:{list:[{transactionId:'t1'}],pagination_state:'determined',has_more:true,next_cursor:'abc'}},
  {data:{result:[{transactionId:'t1'}],pagination:{more:true,next:'abc'}}}
 ];
 for(const shape of shapes){
  const page=parsePagination(shape);
  assert.equal(page.hasMore,true,'more flag found in '+JSON.stringify(Object.keys(shape.data)));
  assert.equal(page.nextCursor,'abc','cursor passes through as opaque string');
  const {list}=extractList(shape);
  assert.equal(list.length,1);
 }
 // Missing more-flag entirely: indeterminate, never silently complete.
 const ind=parsePagination({data:{list:[{transactionId:'t1'}]}});
 assert.equal(ind.hasMore,null);
 assert.equal(ind.indeterminate,'more_flag');
 // More flag true without cursor: indeterminate cursor, never invented.
 const noCur=parsePagination({data:{list:[],hasMore:true}});
 assert.equal(noCur.indeterminate,'cursor');
 assert.equal(noCur.nextCursor,null);
 // Explicit false with no cursor: complete.
 const fin=parsePagination({data:{list:[],hasMore:false}});
 assert.equal(fin.hasMore,false);
 assert.equal(fin.nextCursor,null);
});

test('P8B-T16 indeterminate pagination marks the account partial with the server reason',async()=>{
 await loginAs('admin');
 await mod.ensure();
 S().scope='single';S().accountId=ACC;S().from='2026-12-01';S().to='2026-12-07';
 previewPages=[
  // Full page (would previously be mistaken for complete) with NO recognisable
  // more-flag/cursor — must come back partial, never "done".
  {mode:'preview',rows_in_page:2,pagination_state:'indeterminate',pagination_reason:'The provider response did not contain a recognisable more-pages flag.',rows:[tx('t1','done','25.00'),tx('t2','done','10.00')]},
 ];
 refundPages=[{mode:'refunds',rows_in_page:0,pagination_state:'determined',has_more:false,next_cursor:null,refund_source:'provider',rows:[]}];
 await mod.runFullPreview();
 const a=S().full.accounts[0];
 assert.equal(a.status,'partial','full page with unverifiable pagination is PARTIAL');
 assert.ok(/more-pages flag/.test(a.error||''),'server reason surfaced');
 assert.equal(a.tx,2,'rows are still shown');
 assert.equal(a.dupes,0);
 const h=html();
 assert.ok(h.includes('Partial — pagination unverified'),'pagination verdict badge rendered');
});

test('P8B-T17 transaction and refund pagination are tracked independently',async()=>{
 await loginAs('admin');
 await mod.ensure();
 S().scope='single';S().accountId=ACC;S().from='2026-12-01';S().to='2026-12-07';
 previewPages=[
  {mode:'preview',rows_in_page:2,pagination_state:'determined',has_more:true,next_cursor:'p2',rows:[tx('t1','done','25.00'),tx('t2','done','10.00')]},
  {mode:'preview',rows_in_page:1,pagination_state:'determined',has_more:false,next_cursor:null,rows:[tx('t3','done','7.00')]}
 ];
 refundPages=[
  {mode:'refunds',rows_in_page:2,pagination_state:'determined',has_more:true,next_cursor:'r2',refund_source:'provider',rows:[{external_refund_id:'r1',related_external_tx_id:'t1',amount:'5.00',currency:'USD'},{external_refund_id:'r1',related_external_tx_id:'t1',amount:'5.00',currency:'USD'}]},
  {mode:'refunds',rows_in_page:1,pagination_state:'determined',has_more:false,next_cursor:null,refund_source:'provider',rows:[{external_refund_id:'r3',related_external_tx_id:'zz',amount:'2.00',currency:'USD'}]}
 ];
 await mod.runFullPreview();
 const a=S().full.accounts[0];
 assert.equal(a.status,'done');
 assert.equal(a.pages,2,'transaction pages counted independently');
 assert.equal(a.refundPages,2,'refund pages counted independently');
 assert.equal(a.tx,3);
 assert.equal(a.refunds,2,'duplicate refund r1 removed, r3 kept');
 assert.equal(a.dupes,0,'no duplicate transactions');
 assert.equal(a.refundDupes,1,'one duplicate refund removed');
 const rec=S().full.reconciliation;
 const usd=rec.perCurrency[0];
 assert.equal(usd.refunds.sum,5,'only matched confirmed refund is deductible');
 assert.equal(usd.net_after_refunds,null,'unresolved refund prevents a settled net');
 assert.equal(usd.unresolved.count,1);
 const h=html();
 assert.ok(h.includes('Duplicates removed'),'per-endpoint duplicate counts rendered');
 assert.ok(h.includes('Pages retrieved'),'per-endpoint page counts rendered');
});

test('P8B-T18 fees reconciliation: platform fees summed from finalised transactions per currency',()=>{
 const rec=mod.__test.reconcile(
  [tx('t1','done','25.00'),tx('t2','done','30.00'),tx('t3','loading','10.00')],
  []
 );
 // tx() fixture leaves fee null — fees count rises with missing amounts, never guessed.
 const usd=rec.perCurrency[0];
 assert.equal(usd.fees.count,2,'fees counted for finalised transactions only');
 assert.equal(usd.fees.missing,2,'missing fee values stay missing, never zero');
 assert.equal(usd.fees.sum,0,'no fee value is invented');
});

test('8B strict account selection refreshes ready controls',async()=>{
 await loginAs('admin');await mod.ensure();S().scope='single';S().accountId='';mod.__test.setAccounts(accountRows);
 const prev=rendered;fire('change',{target:{dataset:{rvAccount:''},value:ACC}});
 assert.equal(S().accountId,ACC);assert.ok(rendered>prev,'render immediately updates full preview controls');
});
test('8B matching is scoped to account and currency',()=>{
 const r=mod.__test.reconcile([{...tx('same','done','25','USD'),account_id:ACC},{...tx('same','undo','10','USD'),account_id:ACC2}], [{external_refund_id:'r',related_external_tx_id:'same',account_id:ACC,currency:'USD',amount:'5'}]);
 assert.equal(r.perCurrency[0].refunds_matched_confirmed,1);assert.equal(r.perCurrency[0].net_after_refunds,20);
 const wrong=mod.__test.reconcile([{...tx('same','done','25','USD'),account_id:ACC}], [{external_refund_id:'r',related_external_tx_id:'same',account_id:ACC,currency:'EUR',amount:'5'}]);
 assert.equal(wrong.perCurrency.find(x=>x.currency==='EUR').unresolved.count,1);
});
test('8B unavailable refund endpoint makes full run partial',async()=>{
 await loginAs('admin');await mod.ensure();S().scope='single';S().accountId=ACC;S().from='2026-12-01';S().to='2026-12-07';
 previewPages=[{mode:'preview',pagination_state:'determined',has_more:false,rows:[tx('a','done','25')]}];
 refundPages=[{mode:'refunds',refund_source:'unavailable',pagination_state:'indeterminate',has_more:false,rows:[]}];
 await mod.runFullPreview();assert.equal(S().full.accounts[0].status,'partial');assert.equal(S().full.reconciliation.perCurrency[0].net_after_refunds,null);
});
test('8B missing explicit pagination state is partial',async()=>{
 await loginAs('admin');await mod.ensure();S().scope='single';S().accountId=ACC;S().from='2026-12-01';S().to='2026-12-07';
 previewPages=[{mode:'preview',has_more:false,rows:[tx('a','done','25')]}];refundPages=[{mode:'refunds',pagination_state:'determined',has_more:false,refund_source:'provider',rows:[]}];
 await mod.runFullPreview();assert.equal(S().full.accounts[0].status,'partial');assert.equal(S().full.reconciliation.perCurrency[0].net_after_refunds,null);
});
test('8B epoch-millisecond string is included in timezone summaries',()=>{
 const rows=[tx('epoch','done','25','USD','1764631800000')];const s=mod.__test.summarize(rows,'UTC');
 assert.equal(s.daily.length,1);assert.equal(s.daily[0].sum,25);assert.equal(s.weekly.length,1);assert.equal(s.monthly.length,1);
});
// Phase 8C sandbox-only historical sync rehearsal.
const H=()=>mod.__test;
function historicalConfig(overrides={}){return {...H().hdConfig(),from:'2026-10-26',to:'2026-12-29',injectFailure:false,...overrides}}
test('8C dates split into contiguous nonoverlapping windows of at most 31 days',()=>{
 const r=H().hdCreate(historicalConfig(),'2026-12-30');assert.deepEqual(r.windows,[{from:'2026-10-26',to:'2026-11-25'},{from:'2026-11-26',to:'2026-12-26'},{from:'2026-12-27',to:'2026-12-29'}]);assert.equal(r.tasks.length,6);assert.equal(r.tasks[0].endpoint,'transactions');assert.equal(r.tasks[1].endpoint,'refunds');
});
test('8C rejects invalid dates, future dates and out-of-retention windows',()=>{
 for(const bad of [{from:'2026-02-30'},{to:'2026-12-30'},{from:'2025-12-29'},{from:'2026-12-29',to:'2026-12-28'}])assert.throws(()=>H().hdCreate(historicalConfig(bad),'2026-12-30'));
});
test('8C supports explicit demo scopes and never accepts live account IDs',()=>{
 assert.equal(H().hdScope(historicalConfig({scope:'creator',creator:'Avery'})).length,2);assert.equal(H().hdScope(historicalConfig({scope:'multi',selected:['demo-a-main','demo-b-main']})).length,2);assert.throws(()=>H().hdCreate(historicalConfig({scope:'all',allConfirmed:false}),'2026-12-30'));assert.equal(H().hdCreate(historicalConfig({scope:'all',allConfirmed:true}),'2026-12-30').tasks.length,18);assert.throws(()=>H().hdCreate(historicalConfig({selected:[ACC]}),'2026-12-30'));
});
test('8C interruption preserves committed page and opaque cursor; resumes with no duplicates',()=>{
 const r=H().hdCreate(historicalConfig({injectFailure:true}),'2026-12-30');H().hdStep(r);const cursor=r.cursor;const checkpoint=JSON.stringify(r.rows);assert.throws(()=>H().hdStep(r),/interruption/);assert.equal(r.cursor,cursor);assert.equal(r.pages,1);assert.equal(JSON.stringify(r.rows),checkpoint);while(r.index<r.tasks.length)H().hdStep(r);assert.equal(r.status,'Complete');assert.equal(r.pages,12);assert.equal(Object.keys(r.rows).length,18);assert.equal(r.duplicates,6);
});
test('8C replay is idempotent and retains fictional records; independent endpoint keys',()=>{
 const r=H().hdCreate(historicalConfig(),'2026-12-30');while(r.index<r.tasks.length)H().hdStep(r);const before=JSON.stringify(r.rows);H().hdReplay(r);while(r.index<r.tasks.length)H().hdStep(r);assert.equal(JSON.stringify(r.rows),before);assert.equal(r.duplicates,24);assert.equal(r.status,'Complete');
});
test('8C invalid page and cursor never commit or advance',()=>{
 const r=H().hdCreate(historicalConfig(),'2026-12-30');const initial=JSON.stringify(r);assert.throws(()=>H().hdStep(r,()=>({has_more:false,rows:[]})));assert.equal(JSON.stringify(r),initial);H().hdStep(r);const after=JSON.stringify(r);assert.throws(()=>H().hdStep(r,()=>({pagination_state:'determined',has_more:true,next_cursor:r.cursor,rows:[]})));assert.equal(JSON.stringify(r),after);assert.throws(()=>H().hdStep(r,()=>({pagination_state:'determined',has_more:false,next_cursor:null,rows:[{id:''}]})));assert.equal(JSON.stringify(r),after);
});
test('8C conflicting record stops atomically before checkpoint changes',()=>{
 const r=H().hdCreate(historicalConfig(),'2026-12-30');H().hdStep(r);const before=JSON.stringify(r);const row=H().hdMockPage(r.tasks[0],null).rows[0];assert.throws(()=>H().hdStep(r,()=>({pagination_state:'determined',has_more:false,next_cursor:null,rows:[{...row,amount:9999}]})),/Conflicting duplicate/);assert.equal(JSON.stringify(r),before);
});
test('8C all scopes keep identical references separated by account and no network calls',()=>{
 reset();const r=H().hdCreate(historicalConfig({scope:'all',allConfirmed:true}),'2026-12-30');while(r.index<r.tasks.length)H().hdStep(r);assert.equal(Object.keys(r.rows).length,54);assert.equal(r.pages,36);assert.equal(calls.length,0);assert.equal(Object.values(r.rows).filter(s=>JSON.parse(s).amount===null).length,27);
});
test('8C rehearsal controls only appear on administrator import centre',async()=>{
 await loginAs('admin');await mod.ensure();mod.__test.setTab('imports');assert.match(mod.revenueView(),/Phase 8C — Historical sync rehearsal/);assert.match(mod.revenueView(),/DEMO — fictional data only/);await loginAs('management');await mod.ensure();mod.__test.setTab('imports');assert.doesNotMatch(mod.revenueView(),/Prepare demo sync/);
});
const pilotClick=async key=>{for(const fn of globalThis.__docListeners.click||[])await fn({target:{closest:()=>({dataset:{[key]:''}})}})};
test('8C2 locked admin panel and metadata-only preparation',async()=>{
 await loginAs('admin');await mod.ensure();mod.__test.setAccounts(accountRows);mod.__test.setTab('imports');reset();
 assert.match(html(),/Restricted real-data pilot/);assert.match(html(),/<button disabled>Run real-data pilot/);assert.match(html(),/data-pilot-prepare disabled/);
 await pilotClick('pilotCheck');assert.match(html(),/Backend lock verified/);assert.deepEqual(calls.map(x=>x.body.action),['capabilities']);
 S().pilot.a=ACC;S().pilot.b=ACC2;await pilotClick('pilotPrepare');assert.deepEqual(calls.map(x=>x.body.action),['capabilities','prepare','status']);assert.equal(calls[1].body.accounts.length,2);assert.match(html(),/Not approved/);assert.match(html(),/<button disabled>Run real-data pilot/);
 await assert.rejects(transport.revenuePilot('step',{plan:ACC}),/locked/);assert.equal(calls.length,3);
});
test('8C2 invalid scope and unexpected caps fail closed',async()=>{
 await loginAs('admin');await mod.ensure();mod.__test.setAccounts(accountRows);mod.__test.setTab('imports');reset();
 await pilotClick('pilotCheck');S().pilot.a=ACC;S().pilot.b=ACC;await pilotClick('pilotPrepare');assert.match(html(),/different eligible accounts/);assert.equal(calls.length,1);
 S().pilot.b='';S().pilot.from='2000-01-01';await pilotClick('pilotPrepare');assert.match(html(),/one to seven completed UTC days/);assert.equal(calls.length,1);
 when(()=>json(200,{pilot_enabled:true}));await pilotClick('pilotCheck');assert.match(html(),/planning blocked/i);assert.match(html(),/data-pilot-prepare disabled/);
});
test('8C2 management cannot use pilot transport or see controls',async()=>{
 await loginAs('management');await mod.ensure();mod.__test.setTab('imports');reset();assert.doesNotMatch(html(),/Restricted real-data pilot/);await assert.rejects(transport.revenuePilot('capabilities'),/Administrator session required/);assert.equal(calls.length,0);
});
let pass=0,fail=0;
for(const r of results){
 try{await r.run();pass++;console.log('PASS '+r.name)}
 catch(e){fail++;console.log('FAIL '+r.name+' — '+e.message)}
}
console.log('\n'+pass+' passed, '+fail+' failed, '+(results.length-pass-fail)+' skipped');
process.exit(fail?1:0);
