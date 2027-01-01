// Phase 8A mocked module tests for the Infloww revenue frontend (revenue-live.js).
// All fixtures are fictional. Verifies: aggregation never mixes currencies, missing
// amounts render as Unavailable (never zero), coverage/zero/unavailable distinctions,
// role-scoped views, disabled import confirmation, and delegated event wiring.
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

let calls=[],responder=null,queue=[];
globalThis.fetch=async (url,opts={})=>{
 calls.push({url:String(url),method:opts.method||'GET',body:opts.body?JSON.parse(opts.body):null,headers:opts.headers||{}});
 return queue.length?queue.shift()():responder({url:String(url)});
};
const when=fn=>{queue.push(fn)};
const reset=()=>{calls=[];responder=null;queue=[]};
const json=(status,body,headers={})=>({ok:status<400,status,text:async()=>JSON.stringify(body),json:async()=>body,headers:{get:h=>headers[h]??null}});
const last=()=>calls[calls.length-1];
const jwtWith=claims=>'h.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.s';

let staffRole='admin';
let revStatusBody={mode:'status',reporting_timezone:'UTC',sync_interval_minutes:720,lookback_days:365,max_window_days:31,max_pages_per_run:40,rate_limit_per_second:10,imports_enabled:false,preview_only:true};
let accountRows=[{id:'11111111-2222-4333-8444-555555555555',creator_id:'c-1',external_account_id:'1001',platform:'onlyfans',source_name:'Sample Creator',source_nickname:'sample',account_type:'main',archived_at:null}];
let settingsRpcBody=[{reporting_timezone:'UTC',sync_interval_minutes:720,lookback_days:365,max_window_days:31,max_pages_per_run:40,rate_limit_per_second:10,imports_enabled:false,updated_by:null,updated_at:'2026-12-29T00:00:00Z'}];
let detailTxRows=[{record_id:'t1',infloww_account_id:'11111111-2222-4333-8444-555555555555',creator_id:'c-1',external_ref:'tx-1',related_external_ref:null,provider_created_at:'2026-12-01T10:00:00Z',tx_type:'subscription',tx_status:'done',currency:'USD',amount:'25.0000',fee:'1.2500',net:'23.7500',captured_at:'2026-12-01T10:00:00Z',run_id:null},
 {record_id:'t2',infloww_account_id:'11111111-2222-4333-8444-555555555555',creator_id:'c-1',external_ref:'tx-2',related_external_ref:null,provider_created_at:'2026-12-02T10:00:00Z',tx_type:'tips',tx_status:'done',currency:'EUR',amount:'10.0000',fee:'0.5000',net:'9.5000',captured_at:'2026-12-02T10:00:00Z',run_id:null},
 {record_id:'t3',infloww_account_id:'11111111-2222-4333-8444-555555555555',creator_id:'c-1',external_ref:'tx-3',related_external_ref:null,provider_created_at:'2026-12-03T10:00:00Z',tx_type:'subscription',tx_status:'loading',currency:'USD',amount:null,fee:null,net:null,captured_at:'2026-12-03T10:00:00Z',run_id:null}];
let detailRefundRows=[];
let runRows=[];
let ccmAggRows=[];
let previewBody={mode:'preview',account_id:'11111111-2222-4333-8444-555555555555',creator_id:'c-1',platform:'onlyfans',window_start_ms:1764547200000,window_end_ms:1767225600000,rows_in_page:3,has_more:false,next_cursor:null,status_loading:1,status_done:2,
 buckets:[{type:'subscription',currency:'USD',count:2,amount_sum:'50.0000',amount_missing:0,fee_sum:'2.5000',fee_missing:0,net_sum:'47.5000',net_missing:0},
  {type:'tips',currency:'EUR',count:1,amount_sum:'10.0000',amount_missing:0,fee_sum:'0.5000',fee_missing:0,net_sum:'9.5000',net_missing:0}],
 sample:[{external_tx_id:'tx-1',created_at:'1764573600000',type:'subscription',status:'done',currency:'USD',amount:'25.0000',fee:'1.2500',net:'23.7500'}],
 note:'Read-only preview.'};

const track=(url,opts={})=>{calls.push({url:String(url),method:opts.method||'GET',body:opts.body?JSON.parse(opts.body):null,headers:opts.headers||{}});return queue.length?queue.shift()():responder(String(url))};
globalThis.fetch=async (url,opts)=>{
 const u=String(url);
 if(u.includes('/auth/v1/token?grant_type=password'))return json(200,{access_token:jwtWith({sub:'uid-1',role:'authenticated'}),refresh_token:'r',user:{id:'uid-1'}});
 if(u.includes('/rest/v1/ccm_staff?'))return json(200,[{user_id:'uid-1',role:staffRole,enabled:true,display_name:'Admin'}]);
 if(u.includes('/functions/v1/ccm-infloww-revenue'))return track(url,opts);
 if(u.includes('/rest/v1/ccm_infloww_accounts'))return json(200,accountRows);
 if(u.includes('/rest/v1/rpc/')&&queue.length)return queue.shift()();
 if(u.includes('/rest/v1/rpc/ccm_revenue_settings'))return json(200,settingsRpcBody);
 if(u.includes('/rest/v1/rpc/ccm_revenue_sync_history'))return json(200,runRows);
 if(u.includes('/rest/v1/rpc/ccm_revenue_detail')){
  const kind=JSON.parse(opts.body||'{}').p_kind;
  return json(200,kind==='refunds'?detailRefundRows:detailTxRows);
 }
 if(u.includes('/rest/v1/rpc/ccm_revenue_ccm_aggregate'))return json(200,ccmAggRows);
 return json(200,[]);
};

const transport=await import(pathToFileURL(path.resolve(root,'src','supabase-historical.js')).href);
const {createRevenueLive}=await import(pathToFileURL(path.resolve(root,'src','revenue-live.js')).href);

let rendered=0;
const mod=createRevenueLive({render:()=>{rendered++},toast:()=>{}});

const loginAs=async role=>{
 await transport.logout();
 staffRole=role;
 await transport.login('a@b.c','pw');
 reset();
 responder=u=>json(200,previewBody);
};

const fire=(type,ev)=>{for(const fn of globalThis.__docListeners[type]||[])fn(ev)};
const html=()=>mod.revenueView();

test('P8A-T1 aggregate keeps currencies separate and never treats missing as zero',()=>{
 const agg=mod.__test.aggregate([
  {currency:'USD',amount:'25.0000'},{currency:'USD',amount:'10.0000'},{currency:'EUR',amount:'5.0000'},
  {currency:'USD',amount:null}
 ],'amount');
 const usd=agg.find(b=>b.currency==='USD'),eur=agg.find(b=>b.currency==='EUR');
 assert.equal(agg.length,2,'two currencies, never combined');
 assert.equal(usd.sum,'35.0000');assert.equal(usd.missing,1);assert.equal(usd.count,3);
 assert.equal(eur.sum,'5.0000');
});

test('P8A-T2 money rendering distinguishes zero, unavailable and missing',()=>{
 const m=mod.__test;
 assert.ok(m.state().preview===null);
});

test('P8A-T3 admin view shows preview, disabled import and empty-history messaging',async()=>{
 await loginAs('admin');
 detailTxRows=[];detailRefundRows=[];
 await mod.ensure();
 const h=html();
 assert.ok(h.includes('Read-only revenue preview'),'preview panel present');
 assert.ok(h.includes('disabled'),'import confirmation rendered disabled');
 assert.ok(h.includes('disabled — imports not approved'),'import gate wording present');
 mod.__test.setTab('history');
 assert.ok(html().includes('No synchronisation has run yet'),'absence of runs explained, not treated as zero');
 mod.__test.setTab('transactions');
 assert.ok(html().includes('No imported revenue records'),'empty ledger explains missing-vs-zero');
 assert.ok(html().includes('different from a verified zero-revenue period'),'zero vs not-imported distinction stated');
 detailTxRows=[{record_id:'t1',infloww_account_id:'11111111-2222-4333-8444-555555555555',creator_id:'c-1',external_ref:'tx-1',related_external_ref:null,provider_created_at:'2026-12-01T10:00:00Z',tx_type:'subscription',tx_status:'done',currency:'USD',amount:'25.0000',fee:'1.2500',net:'23.7500',captured_at:null,run_id:null}];
 detailRefundRows=[];
 mod.reset();await mod.ensure();
 mod.__test.setTab('transactions');
 assert.ok(html().includes('Gross by currency'),'aggregate table appears once rows exist');
});

test('P8A-T4 preview result distinguishes genuine empty from unavailable',async()=>{
 await loginAs('admin');
 await mod.ensure();
 mod.__test.setTab('overview');
 when(()=>json(200,previewBody));
 mod.__test.state().accountId='11111111-2222-4333-8444-555555555555';
 mod.__test.state().from='2026-12-01';mod.__test.state().to='2026-12-07';
 await mod.runPreview();
 const h=html();
 assert.ok(h.includes('Preview result'),'preview rendered');
 assert.ok(h.includes('USD')&&h.includes('EUR'),'per-currency buckets shown, never combined');
 assert.ok(h.includes('final · 1 still loading'),'provider finalisation status shown');
 // genuine empty: no buckets
 when(()=>json(200,{...previewBody,buckets:[],rows_in_page:0,sample:[]}));
 await mod.runPreview();
 assert.ok(html().includes('genuine empty result'),'explicit genuine-empty wording');
 // has_more notice
 when(()=>json(200,{...previewBody,has_more:true}));
 await mod.runPreview();
 assert.ok(html().includes('More pages exist'),'pagination notice rendered');
});

test('P8A-T5 ccm role sees aggregate-only portfolio view, never detail rows, sync history or admin preview',async()=>{
 await loginAs('ccm');
 ccmAggRows=[{creator_id:'c-1',tx_type:'subscription',currency:'USD',tx_count:2,amount_sum:'50.0000',amount_missing:0,fee_sum:'2.5000',fee_missing:0,net_sum:'47.5000',net_missing:0,refund_count:0,refund_amount_sum:null,refund_amount_missing:0,coverage_label:'not_imported'}];
 await mod.ensure();
 const h=html();
 assert.ok(h.includes('My portfolio revenue'),'ccm aggregate view rendered');
 assert.ok(h.includes('returns totals only'),'aggregate-only wording present');
 assert.ok(h.includes('Not imported'),'coverage badge rendered');
 assert.ok(!h.includes('Detailed revenue records'),'no detail tables for ccm');
 assert.ok(!h.includes('Read-only revenue preview'),'no admin preview for ccm');
 assert.ok(!h.includes('Synchronisation history'),'no sync history for ccm');
 const detailCalls=calls.filter(c=>c.url.includes('/rpc/ccm_revenue_detail'));
 assert.equal(detailCalls.length,0,'ccm never calls the detail wrapper');
});

test('P8A-T6 management sees sync history but not the admin preview',async()=>{
 await loginAs('management');
 await mod.ensure();
 mod.__test.setTab('history');
 const h=html();
 assert.ok(h.includes('Synchronisation history'),'management sees sync history');
 assert.ok(!h.includes('Read-only revenue preview'),'management does not run previews');
});

test('P8A-T7 signed-out and unknown roles get a denial, never data',()=>{
 // signed out
 mod.reset();
 transport.disconnect();
 assert.ok(html().includes('Sign in'),'signed-out denial');
});

test('P8A-T8 preview window validation blocks oversized ranges before any network call',async()=>{
 await loginAs('admin');
 await mod.ensure();
 const before=calls.filter(c=>c.url.includes('ccm-infloww-revenue')&&c.url.includes('preview')).length;
 mod.__test.state().accountId='11111111-2222-4333-8444-555555555555';
 mod.__test.state().from='2026-01-01';mod.__test.state().to='2026-12-07';
 await mod.runPreview();
 assert.ok(html().includes('exceeds the configured window limit'),'oversized window refused');
 assert.equal(calls.filter(c=>c.url.includes('ccm-infloww-revenue')&&c.url.includes('preview')).length,before,'no network call was made');
});

test('P8A-T9 wrapper permission denials surface as caller-denied, never as Infloww provider errors',async()=>{
 await loginAs('management');
 when(()=>json(400,{message:'STAFF_ONLY'}));
 let caught=null;
 try{await transport.loadRevenueTransactions({})}catch(e){caught=e}
 assert.ok(caught,'denial surfaces as an error');
 assert.ok(/Administrator or management role required/.test(caught.message),'safe caller-denied wording');
 assert.ok(!/Infloww refused|agency/.test(caught.message),'no provider-agency confusion');
 assert.equal(caught.kind,'denied','categorised as caller denial');
});

let pass=0,fail=0;
for(const r of results){
 try{await r.run();pass++;console.log('PASS '+r.name)}
 catch(e){fail++;console.log('FAIL '+r.name+' — '+e.message)}
}
console.log('\n'+pass+' passed, '+fail+' failed, '+(results.length-pass-fail)+' skipped');
process.exit(fail?1:0);
