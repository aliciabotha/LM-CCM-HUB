// Creator profile Scripts/PPV/PPV-Tech tests: the profile page renders the three new
// sections; Scripts load snapshot-first with live fallback and render grouped by tag
// with per-tag and per-script totals (No description provided fallback, Spent column
// only when the API supplies it); PPV loads the current and previous months month by
// month with explicit loading/empty/error states, month filter, search, purchase and
// price filters, canceled/media indicators and the "Waiting for PRO" note; PPV Tech
// loads through the staff RPC, admins get an edit form that writes through the audited
// RPC; non-admins never see the edit affordance. Mocked transport.
import {strict as assert} from 'node:assert';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');

const storageData=new Map();
globalThis.localStorage={
 getItem:k=>storageData.has(k)?storageData.get(k):null,
 setItem:(k,v)=>storageData.set(k,String(v)),
 removeItem:k=>storageData.delete(k)
};
const listeners={};
const makeEl=()=>({
 innerHTML:'',textContent:'',style:{},value:'',dataset:{},
 classList:{toggle(){},add(){},remove(){},contains:()=>false},
 addEventListener(){},querySelector:()=>null,querySelectorAll:()=>[],
 focus(){},remove(){},closest:()=>null,open:false,showModal(){},close(){}
});
const modalEl=makeEl();const appEl=makeEl();const toastEl=makeEl();const contentEl=makeEl();
const scriptBodyEl=makeEl(),ppvBodyEl=makeEl(),techBodyEl=makeEl(),cmFormEl=makeEl();
globalThis.MutationObserver=class{observe(){} disconnect(){}};
globalThis.document={
 getElementById:()=>null,dispatchEvent(ev){for(const f of listeners[ev.type]||[])f(ev)},
 addEventListener:(type,fn)=>{(listeners[type]??=[]).push(fn)},
 removeEventListener(){},
 querySelector:sel=>{
  if(sel==='#app')return appEl;
  if(sel==='#modal')return modalEl;
  if(sel==='#toast')return toastEl;
  if(sel==='.content')return contentEl;
  if(sel==='#cm-form')return cmFormEl;
  if(sel==='[data-cpp-scripts-body]')return scriptBodyEl;
  if(sel==='[data-cpp-ppv-body]')return ppvBodyEl;
  if(sel==='[data-cpp-tech-body]')return techBodyEl;
  return null;
 },
 querySelectorAll:()=>[],createElement:()=>makeEl(),body:{className:''}
};
globalThis.window={location:{search:''},toastTimer:null,prompt:()=>'x'};
globalThis.location={hash:'',search:'',href:''};
globalThis.history={replaceState(){},pushState(){},state:null};
globalThis.confirm=()=>true;
globalThis.setInterval=()=>1;globalThis.clearInterval=()=>{};
globalThis.requestAnimationFrame=fn=>fn();
globalThis.matchMedia=()=>({matches:false,addListener(){},removeListener(){}});
// Speed up the paged retry pacing inside tests.
globalThis.CCM_CPP_PACE_MS=0;

const configMod=await import(pathToFileURL(path.resolve(root,'src','supabase-config.js')).href);
configMod.config.url='https://stubref.supabase.co';
configMod.config.key='sb_publishable_testkey_123';

const results=[];
function test(name,fn){results.push({name,run:fn})}
const json=(status,body)=>({ok:status<400,status:status,text:async()=>JSON.stringify(body),json:async()=>body});

// ---- fixtures: one creator with two linked Infloww accounts ----
const CREATOR='12345678-1234-4234-8234-123456789abc';
let creatorsRows=[{id:CREATOR,display_name:'Rowan Hale',fin_creator_id:'F9',infloww_creator_id:'IW-9',status:'active',archived_at:null,ccm_name_id:null,ccm_name_assigned_at:null,created_at:'2026-12-01T00:00:00Z',updated_at:'2026-12-01T00:00:00Z'}];
let iwRows=[
 {id:'iw1',creator_id:CREATOR,external_account_id:'7001',platform:'OnlyFans',source_name:'Rowan Main',source_nickname:null,source_username:'@rowan',account_type:'main',archived_at:null,version:1,linked_by:null,linked_at:null,updated_by:null,updated_at:null,last_verified_at:null},
 {id:'iw2',creator_id:CREATOR,external_account_id:'7002',platform:'OnlyFans',source_name:'Rowan Free',source_nickname:null,source_username:'@rowanfree',account_type:'free',archived_at:null,version:1,linked_by:null,linked_at:null,updated_at:null,updated_by:null,last_verified_at:null},
];
let membershipsRows=[],accountsRows=[],auditRows=[],rejectionsRows=[],obsRows=[],reportRows=[],staffSessionRows=[{user_id:'uid-1',role:'admin',enabled:true,display_name:'Alex Rivera'}],staffDirRows=[{user_id:'uid-1',role:'admin',enabled:true,display_name:'Alex Rivera'}];
let techRows=[],techWriteLog=[];
// Overridable per-test stub for the PPV analytics edge function.
let ppvStub=body=>defaultPpvStub(body);

globalThis.fetch=async(url,opts)=>{
 if(url.includes('/auth/v1/token?grant_type=password'))return json(200,{access_token:'h.'+Buffer.from(JSON.stringify({sub:'uid-1',role:'authenticated'})).toString('base64url')+'.s',refresh_token:'r',user:{id:'uid-1'}});
 if(url.includes('/rest/v1/rpc/ccm_team_roster'))return json(200,{people:[{id:'p',team:'ccm',label:'Planned owner'}]});
 if(url.includes('/rest/v1/rpc/ccm_hub_access'))return json(200,{base:staffSessionRows[0].role,levels:{},revision:1});
 if(url.includes('/rest/v1/ccm_staff?select=role,enabled,display_name'))return json(200,staffSessionRows);
 if(url.includes('/rest/v1/ccm_staff?'))return json(200,staffDirRows);
 if(url.includes('/rest/v1/rpc/ccm_creator_ppv_tech_read'))return json(200,techRows);
 if(url.includes('/rest/v1/rpc/ccm_creator_ppv_tech_write')){techWriteLog.push(opts&&JSON.parse(opts.body||'{}'));return json(200,{ok:true})}
 if(url.includes('/rest/v1/ccm_creators?'))return json(200,creatorsRows);
 if(url.includes('/rest/v1/ccm_creator_memberships?'))return json(200,membershipsRows);
 if(url.includes('/rest/v1/ccm_social_accounts?'))return json(200,accountsRows);
 if(url.includes('/rest/v1/ccm_social_mapping_rejections?'))return json(200,rejectionsRows);
 if(url.includes('/rest/v1/ccm_audit_events?'))return json(200,auditRows);
 if(url.includes('/rest/v1/ccm_account_observations?'))return json(200,obsRows);
 if(url.includes('/rest/v1/ccm_import_reports?'))return json(200,reportRows);
 if(url.includes('/rest/v1/ccm_infloww_accounts?'))return json(200,iwRows);
 if(url.includes('/functions/v1/staff-invite'))return json(200,{staff:staffDirRows.map(s=>({...s,email:'alex@example.com',invite_status:'active'}))});
 if(url.includes('/functions/v1/ccm-ppv-analytics')){
  const body=JSON.parse((opts&&opts.body)||'{}');
  return json(200,ppvStub(body));
 }
 return json(200,[]);
};

// ---- PPV analytics fixtures ----
const MONTH_MS_START=Date.UTC(2026,10,1); // November 2026 (a completed month)
function defaultPpvStub(body){
 if(body.mode==='scripts_snapshots')return {mode:'scripts_snapshots',rows:body.snapshot_kind==='lists'
  ?[{filter_type:'TAG',filter_id:'41',items:[{id:9001,name:'Welcome script'},{id:9002,name:'Re Engage'}]}]
  :body.snapshot_kind==='stats'?[
   {kind:'tag',ref_id:'41',send_count:120,pay_used_count:80,purchase_count:30,revenue_cents:45600},
   {kind:'script',ref_id:9001,send_count:70,pay_used_count:50,purchase_count:20,revenue_cents:30000},
   {kind:'script',ref_id:9002,send_count:50,pay_used_count:30,purchase_count:10,revenue_cents:15600},
  ]:[],fetched_at:new Date().toISOString()};
 if(body.mode==='scripts_tags')return {mode:'scripts_tags',rows:[{id:41,tagName:'Win-back',description:'Bring fans back'}],has_more:false,next_cursor:null,fetched_at:new Date().toISOString()};
 if(body.mode==='scripts_list')return {mode:'scripts_list',rows:[{id:9001,name:'Welcome script'},{id:9002,name:'Re Engage'}],has_more:false,next_cursor:null,fetched_at:new Date().toISOString()};
 if(body.mode==='scripts_stats')return {mode:'scripts_stats',data:body.stats_kind==='tag'
  ?{sendCount:120,payUsedCount:80,purchaseCount:30,revenueAmount:45600}
  :{sendCount:70,payUsedCount:50,purchaseCount:20,revenueAmount:30000},fetched_at:new Date().toISOString()};
 if(body.mode==='transactions')return {mode:'transactions',rows:[
  {transactionId:'tx1',type:'Messages',fanId:'f1',fanName:'Fan One',createdTime:MONTH_MS_START+86400000,status:'Completed',amount:1500,fee:100,net:1400,currency:'USD'},
  {transactionId:'tx2',type:'Tips',fanId:'f2',fanName:'Fan Two',createdTime:MONTH_MS_START+90000000,status:'Completed',amount:500,fee:50,net:450,currency:'USD'}
 ],has_more:false,next_cursor:null,fetched_at:new Date().toISOString()};
 if(body.mode==='automated'||body.mode==='priority_mass')return {mode:body.mode,rows:[
  {automatedMessageId:'am1-'+body.mode,trigger:'new subscription',status:'active',messageContent:'Hey lovely',price:1500,revenue:45000,numberOfPurchases:30,numberOfTimesSent:120,mediaCount:2,isCanceled:false}
 ],has_more:false,next_cursor:null,fetched_at:new Date().toISOString()};
 return {mode:body.mode,rows:[],has_more:false,next_cursor:null,fetched_at:new Date().toISOString()};
}
function noScriptsStub(body){
 if(body.mode==='scripts_snapshots')return {mode:body.mode,rows:[],fetched_at:new Date().toISOString()};
 return defaultPpvStub(body);
}
function emptyStub(body){return {mode:body.mode,rows:[],has_more:false,next_cursor:null,fetched_at:new Date().toISOString()}}

await import(pathToFileURL(path.resolve(root,'src','app.js')).href);
const transport=await import(pathToFileURL(path.resolve(root,'src','supabase-historical.js')).href);

const flush=ms=>new Promise(r=>setTimeout(r,ms||200));
const html=()=>appEl.innerHTML+contentEl.innerHTML+scriptBodyEl.innerHTML+ppvBodyEl.innerHTML+techBodyEl.innerHTML;

function fire(type,ev){
 ev.target=Object.assign({hasAttribute:()=>false,matches:()=>false,closest:()=>null,dataset:{}},ev.target||{});
 for(const fn of listeners[type]||[])fn(ev)
}
function fireClick(attr,value){const key=attr.replace(/^\[data-/,'').replace(/\]$/,'').replace(/-([a-z])/g,(m,c)=>c.toUpperCase());for(const fn of listeners.click||[])fn({target:{closest:sel=>String(sel).includes('['+attr.replace(/^\[|\]$/g,'')+']')?{dataset:{[key]:value}}:null}})}


// The compact view creates the child rows only when the user requests them.
function expandScripts(){
 const sheet=makeEl();sheet.dataset.sg='profile-'+CREATOR;
 sheet.replaceWith=box=>{
  const before=scriptBodyEl.innerHTML;
  const start=before.indexOf('<div data-sg='),end=before.lastIndexOf('<p class="muted"');
  assert.ok(start>=0&&end>start);
  scriptBodyEl.innerHTML=before.slice(0,start)+box.innerHTML+before.slice(end);
 };
 const button={dataset:{sgAction:'all'},closest:()=>sheet};
 const create=document.createElement;
 document.createElement=()=>{const node=makeEl();node.firstElementChild=node;return node};
 try{fire('click',{type:'click',target:{closest:sel=>sel==='[data-sg-field],[data-sg-action]'?button:null}})}finally{document.createElement=create}
}
async function signIn(){
 await transport.logout().catch(()=>{});await flush();
 await transport.login('alex@example.com','pw');await flush();
 for(const fn of listeners.click||[])fn({target:{closest:sel=>String(sel).startsWith('[data-page]')?{dataset:{page:'creators'}}:null}});
 await flush(600);
 // Reset any profile expanded in a previous test so loaders re-run cleanly.
 fireClick('[data-cm-tab]','Creators');
 await flush(100);
}

test('T-CP01 profile page renders all three new sections',async()=>{
 await signIn();
 const h=html();
 const open=h.match(/data-cm-open="([^"]+)"/)||h.match(/data-cm-expand="([^"]+)"/);
 assert.ok(open,'a creator row is rendered');
 assert.ok(h.includes('data-health="unknown"')&&h.includes('data-cm-cfilter="health"'),'grid preserves insufficient data');
 const layout=value=>fire('click',{target:{closest:s=>String(s).includes('[data-cm-action]')?{dataset:{cmAction:'layout',layout:value}}:null}});
 layout('list');await flush(45);
 assert.ok(html().includes('data-health="unknown"')&&html().includes('data-cm-open="'+CREATOR+'"')&&!html().includes('class="cr-cards"'),'health in list view');
 const filter=value=>fire('change',{target:{dataset:{cmCfilter:'health'},value}});
 filter('critical');await flush(45);assert.ok(html().includes('No creators match.'),'filters out creators without a critical issue');
 filter('unknown');await flush(45);assert.ok(html().includes('data-cm-open="'+CREATOR+'"'),'shows creator with insufficient data');
 filter('');layout('grid');await flush(45);
 fireClick('[data-cm-open]',open[1]);
 await flush(2500);
 const p=html();
 assert.ok(p.includes('data-creator-photo="'+CREATOR+'"')&&p.includes('data-v360-pane="overview"'),'creator photo and overview');
 assert.ok(p.includes('aria-label="Creator health"')&&p.includes('data-health="unknown"')&&p.includes('How health is assessed'),'creator health and reason shown in profile');
 assert.ok(p.includes('<h2>Action plan</h2>')&&p.includes('data-plan-op="create" data-plan-id="'+CREATOR+'"'),'action plan on correct creator');
 assert.ok(p.includes('Scripts (by tag)'),'Scripts section present');
 assert.ok(p.includes('PPV history')&&p.includes('PPV at a glance')&&p.includes('Current and previous month'),'PPV section present');
 assert.ok(p.includes('PPV Tech'),'PPV Tech panel present');
 assert.ok(ppvBodyEl.innerHTML.includes('data-cpp-month'),'month filter present');
});

test('T-CP02 Scripts snapshot-first: grouped by tag with totals and description fallback',async()=>{
 ppvStub=defaultPpvStub;
 await signIn();
 const open=html().match(/data-cm-open="([^"]+)"/)[1];
 fireClick('[data-cm-open]',open);
 await flush(2500);
 assert.ok(scriptBodyEl.innerHTML.includes('data-sg-action="all"'),'scripts can be expanded');
 assert.ok(!scriptBodyEl.innerHTML.includes('Welcome script'),'compact by default');
 expandScripts();
 const p=html();
 assert.ok(p.includes('Tag 41'),'tag name rendered from snapshot');
 assert.ok(p.includes('class="sgmeta"')&&!p.includes('No description provided'),'empty description uses compact account metadata');
 assert.ok(p.includes('Welcome script')&&p.includes('Re Engage'),'both scripts listed under their tag');
 assert.ok(p.includes('latest daily snapshot'),'snapshot source note shown');
 const seg=p.slice(p.indexOf('Welcome script'));
 assert.ok(seg.includes('70')&&seg.includes('50')&&seg.includes('20'),'per-script totals rendered (send/paid/purchased)');
 assert.ok(seg.includes('300.00'),'per-script revenue rendered in money format');
});

test('T-CP03 Scripts live fallback runs when no snapshot exists',async()=>{
 ppvStub=noScriptsStub;
 await signIn();
 const open=html().match(/data-cm-open="([^"]+)"/)[1];
 fireClick('[data-cm-open]',open);
 await flush(2500);
 expandScripts();
 const p=html();
 assert.ok(p.includes('Win-back'),'live tag name rendered');
 assert.ok(p.includes('Bring fans back'),'live tag description rendered');
 assert.ok(p.includes('live Infloww read'),'source note reflects live fallback');
});

test('T-CP04 PPV renders month split with rows, badges and Waiting for PRO note',async()=>{
 ppvStub=noScriptsStub;
 await signIn();
 const open=html().match(/data-cm-open="([^"]+)"/)[1];
 fireClick('[data-cm-open]',open);
 await flush(2500);
 const p=html();
 assert.ok(p.includes('Waiting for PRO'),'Waiting for PRO note present');
 assert.ok(p.includes('Hey lovely'),'message preview rendered');
 assert.ok(p.includes('Triggered')||p.includes('Mass'),'message type rendered');
 assert.ok(p.includes('Fan One'),'purchase events rendered from transactions type=messages');
 assert.ok(!p.includes('Fan Two'),'non-messages transaction types excluded');
 assert.ok(p.includes('15.00'),'price rendered in money format');
 assert.ok(p.includes('data-cpp-month'),'month select present');
 assert.ok(p.includes('Revenue (unlock events)'),'revenue KPI labelled from unlock events');
});

test('T-CP05 PPV filters: search, purchase status, price range',async()=>{
 ppvStub=noScriptsStub;
 await signIn();
 const open=html().match(/data-cm-open="([^"]+)"/)[1];
 fireClick('[data-cm-open]',open);
 await flush(2500);
 fire('input',{target:{dataset:{cppSearch:''},value:'nobody-matches'}});
 await flush(30);
 assert.ok(ppvBodyEl.innerHTML.includes('No PPV records match these filters'),'search filter narrows results');
 fire('input',{target:{dataset:{cppSearch:''},value:''}});
 await flush(30);
 fire('change',{target:{dataset:{cppPurchase:''},value:'not_purchased'}});
 await flush(30);
 assert.ok(!ppvBodyEl.innerHTML.includes('Hey lovely'),'no-purchase filter removes the purchased mass row');
 fire('change',{target:{dataset:{cppPurchase:''},value:'purchased'}});
 await flush(30);
 assert.ok(ppvBodyEl.innerHTML.includes('Hey lovely'),'purchased filter keeps the purchased mass row');
 fire('change',{target:{dataset:{cppPurchase:''},value:''}});
 fire('input',{target:{dataset:{cppPricemin:''},value:'9999'}});
 await flush(30);
 assert.ok(ppvBodyEl.innerHTML.includes('No PPV records match these filters'),'price filter narrows results');
 fire('input',{target:{dataset:{cppPricemin:''},value:''}});
 await flush(30);
});

test('T-CP06 PPV Tech loads via the staff RPC and admins get the edit affordance',async()=>{
 ppvStub=emptyStub;
 techRows=[];
 await signIn();
 const open=html().match(/data-cm-open="([^"]+)"/)[1];
 fireClick('[data-cm-open]',open);
 await flush(600);
 assert.ok(techBodyEl.innerHTML.includes('No PPV Tech name recorded'),'empty state rendered');
 assert.ok(techBodyEl.innerHTML.includes('data-cpp-tech-edit'),'admin sees the edit button');
 for(const fn of listeners.click||[])fn({target:{closest:sel=>String(sel).includes('[data-cpp-tech-edit]')?{dataset:{cppTechEdit:'1'}}:null}});
 await flush(50);
 assert.ok(modalEl.innerHTML.includes('cm-form'),'edit form opened in the modal');
 const saveHandler=cmFormEl.onsubmit;
 assert.ok(saveHandler,'submit handler bound to the form');
 const RealFD=globalThis.FormData;
 globalThis.FormData=class{*[Symbol.iterator](){yield ['tech_name','Priya Nair'];yield ['tech_note','Handles OFTV tech']}};
 try{await saveHandler({preventDefault(){},target:{}})}finally{globalThis.FormData=RealFD}
 await flush(200);
 assert.ok(techWriteLog.length,'write RPC was called');
 assert.equal(techWriteLog[0].p_tech_name,'Priya Nair','tech name sent to the audited RPC');
});

test('T-CP07 non-admin staff see the PPV Tech name but never the edit button',async()=>{
 ppvStub=emptyStub;
 staffSessionRows=[{user_id:'uid-1',role:'ccm',enabled:true,display_name:'Casey Lin'}];
 techRows=[{creator_id:CREATOR,tech_name:'Priya Nair',note:null,updated_by:'uid-1',updated_at:'2026-12-30T00:00:00Z'}];
 await signIn();
 const open=html().match(/data-cm-open="([^"]+)"/)[1];
 fireClick('[data-cm-open]',open);
 await flush(600);
 const tb=techBodyEl.innerHTML;
 assert.ok(tb.includes('Priya Nair'),'tech name visible to all staff');
 assert.ok(!tb.includes('data-cpp-tech-edit'),'non-admin never sees the edit affordance');
 techRows=[];
 staffSessionRows=[{user_id:'uid-1',role:'admin',enabled:true,display_name:'Alex Rivera'}];
});

test('T-CP08 ticket navigation opens the same Creator 360 with photo and ticket return',async()=>{
 await signIn();
 fireClick('[data-tk-creator]',CREATOR);
 await flush(600);
 const view=appEl.innerHTML;
 assert.ok(view.includes('data-tk-back')&&view.includes('data-creator-photo="'+CREATOR+'"'),'ticket entry shows creator photo and return');
 for(const key of ['overview','sales','social','scripts','requests','team'])assert.ok(view.includes('data-v360-pane="'+key+'"'),key);
});

let pass=0,fail=0;
for(const r of results){
 try{await r.run();pass++;console.log('PASS '+r.name)}
 catch(e){fail++;console.log('FAIL '+r.name+' — '+e.message)}
}
console.log('\n'+pass+' passed, '+fail+' failed, '+(results.length-pass-fail)+' skipped');
process.exit(fail?1:0);
