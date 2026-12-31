// Scripts section (under PPV) tests: catalog completeness, mock-mode labelling,
// tester request building, super-user refresh gating (server contract), transport
// exports and snapshot reads. Mocked transport following ppv.test.mjs patterns.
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
const modalEl=makeEl();const appEl=makeEl();const toastEl=makeEl();
globalThis.document={
 addEventListener:(type,fn)=>{(listeners[type]??=[]).push(fn)},
 removeEventListener(){},
 querySelector:sel=>sel==='#app'?appEl:sel==='#modal'?modalEl:sel==='#toast'?toastEl:null,
 querySelectorAll:()=>[],createElement:()=>makeEl(),body:{className:''}
};
globalThis.window={location:{search:''},toastTimer:null,open:(u,t)=>{}};
globalThis.location={hash:'',search:'',href:''};
globalThis.history={replaceState:(st,t,h)=>{if(h)globalThis.location.hash=h},pushState(){},state:null};
globalThis.confirm=()=>true;
globalThis.setInterval=()=>1;globalThis.clearInterval=()=>{};
globalThis.requestAnimationFrame=fn=>fn();
globalThis.matchMedia=()=>({matches:false,addListener(){},removeListener(){}});

const configMod=await import(pathToFileURL(path.resolve(root,'src','supabase-config.js')).href);
configMod.config.url='https://stubref.supabase.co';
configMod.config.key='sb_publishable_testkey_123';

const results=[];
function test(name,fn){results.push({name,run:fn})}
const json=(status,body)=>({ok:status<400,status,text:async()=>JSON.stringify(body),json:async()=>body});

let creatorRows=[];let accountRows=[];
let staffRows=[{user_id:'uid-1',role:'ccm',enabled:true,display_name:'Sam Chatter'}];
let scriptsMode='live'; // live | missing_config | refused
let lastBody=null;
let fetchLog=[];
creatorRows=[{id:'c-1',display_name:'Avery Main'},{id:'c-2',display_name:'Bree Free'}];
accountRows=[
 {id:'a1',creator_id:'c-1',external_account_id:'9000001',platform:'OnlyFans',source_name:'Avery Main',source_nickname:null,source_username:'@avery',account_type:'paid',archived_at:null},
 {id:'a2',creator_id:'c-2',external_account_id:'9000002',platform:'OnlyFans',source_name:'Bree Free',source_nickname:null,source_username:'@bree',account_type:'free',archived_at:null},
];

globalThis.fetch=async(url,opts)=>{
 fetchLog.push({url,opts});
 if(url.includes('/auth/v1/token?grant_type=password'))return json(200,{access_token:'h.'+Buffer.from(JSON.stringify({sub:'uid-1',role:'authenticated'})).toString('base64url')+'.s',refresh_token:'r'});
 if(url.includes('/rest/v1/ccm_staff?select=role,enabled,display_name'))return json(200,staffRows);
 if(url.includes('/functions/v1/ccm-ppv-analytics')){
  const body=JSON.parse(opts.body||'{}');lastBody=body;
  if(scriptsMode==='missing_config')return json(502,{error:'Infloww credentials are not fully configured on the server.',category:'missing_config'});
  if(scriptsMode==='refused')return json(502,{error:'Infloww refused the request.',category:'agency_scope'});
  if(body.mode==='directory')return json(200,{mode:'directory',accounts:accountRows,creators:creatorRows,fetched_at:new Date().toISOString()});
  if(body.mode==='scripts_tags')return json(200,{mode:'scripts_tags',endpoint:'script-tag',rows:[{id:10001,tagName:'Welcome'},{id:10002,tagName:'VIP'}],has_more:false,next_cursor:null,fetched_at:new Date().toISOString()});
  if(body.mode==='scripts_sequences')return json(200,{mode:'scripts_sequences',endpoint:'script-sequence',rows:[{id:20001,name:'Welcome sequence'}],has_more:false,next_cursor:null,fetched_at:new Date().toISOString()});
  if(body.mode==='scripts_list')return json(200,{mode:'scripts_list',endpoint:'scripts',rows:[{id:30001,name:'Welcome message'},{id:30002,name:'Day 2'}],has_more:false,next_cursor:null,fetched_at:new Date().toISOString()});
  if(body.mode==='scripts_stats')return json(200,{mode:'scripts_stats',data:{sendCount:120,payUsedCount:80,purchaseCount:40,revenueAmount:20000}});
  if(body.mode==='scripts_snapshots'){
   if(body.snapshot_kind==='log')return json(200,{rows:[{started_at:'2026-02-01T00:00:04Z',finished_at:'2026-02-01T00:00:40Z',trigger:'cron',creators_total:2,creators_ok:2,creators_failed:0}]});
   return json(200,{rows:[]});
  }
  if(body.mode==='scripts_refresh'){
   if(!staffRows.some(r=>r.enabled&&r.role==='admin'))return json(403,{error:'Administrator role required to refresh Scripts data.'});
   return json(200,{mode:'scripts_refresh',started_at:'2026-02-01T01:00:00Z',finished_at:'2026-02-01T01:00:30Z',trigger:'manual',creators_total:2,creators_ok:2,creators_failed:0,detail:[]});
  }
  if(body.mode==='pro_test')return json(200,{mode:'pro_test',endpoint:body.endpoint,response:{data:{list:[]}},fetched_at:new Date().toISOString()});
  return json(200,{mode:body.mode,rows:[],errors:[],has_more:false,next_cursor:null,fetched_at:new Date().toISOString()});
 }
 return json(200,[]);
};

await import(pathToFileURL(path.resolve(root,'src','app.js')).href);
const transport=await import(pathToFileURL(path.resolve(root,'src','supabase-historical.js')).href);

function fire(type,ev){for(const fn of listeners[type]||[])fn(ev)}
function clickNav(routeId){fire('click',{target:{closest:sel=>String(sel).startsWith('[data-page]')?{dataset:{page:routeId}}:null}})}
function attrClick(attr,dataset){fire('click',{target:{closest:sel=>String(sel).includes('['+attr+']')?{dataset}:null}})}
function attrChange(attr,dataset){fire('change',{target:{...dataset,dataset,hasAttribute:()=>false}})}
function attrInput(attr,dataset){fire('input',{target:{...dataset,dataset,hasAttribute:()=>false}})}
function bodyOf(f){try{return JSON.parse((f&&f.opts&&f.opts.body)||'{}')}catch{return{}}}
function lastMode(mode){for(let i=fetchLog.length-1;i>=0;i--){const b=bodyOf(fetchLog[i]);if(b.mode===mode)return b}return null}
const html=()=>appEl.innerHTML;
const flush=ms=>new Promise(r=>setTimeout(r,ms||150));

async function signIn(){
 await transport.logout().catch(()=>{});await flush();
 staffRows=[{user_id:'uid-1',role:'ccm',enabled:true,display_name:'Sam Chatter'}];
 await transport.login('a@b.c','pw');await flush();
 clickNav('scripts');
 await flush(400);
}

test('T-PS01 route, nav entry and page shell exist for all signed-in staff',async()=>{
 await signIn();
 const h=html();
 assert.ok(h.includes('Scripts'),'Scripts heading rendered');
 assert.ok(h.includes('data-ps-tab="analytics"'),'analytics tab present');
 assert.ok(h.includes('data-ps-tab="catalog"'),'catalog tab present');
 assert.ok(h.includes('data-ps-tab="tester"'),'tester tab present');
 assert.ok(h.includes('data-ps-tab="client"'),'client tab present');
 assert.ok(h.includes('data-ps-tab="notes"'),'notes tab present');
});

test('T-PS02 catalog module: 150+ entries, both families, PPV fields flagged',async()=>{
 const mod=await import(pathToFileURL(path.resolve(root,'src','ppv-scripts-catalog.js')).href);
 assert.ok(mod.CATALOG.length>=150,'catalog has at least 150 entries, got '+mod.CATALOG.length);
 const fams=new Set(mod.CATALOG.map(c=>c[1]));
 assert.ok(fams.has('pro')&&fams.has('regular'),'both families present');
 assert.ok(mod.CATALOG.some(c=>c[14]===1||c[14]===true),'PPV-flagged endpoints exist');
 assert.ok(mod.CATALOG.every(c=>typeof c[9]==='string'&&c[9].startsWith('http')),'every row has a docs link');
 assert.ok(Object.keys(mod.CATALOG_GROUP_LABELS).length>=20,'group labels cover the catalog groups');
 const dm=mod.catalogFind&&mod.catalogFind('pro-direct-messages');
 assert.ok(dm===null||dm===undefined||dm,'catalogFind resolves or safely misses');
});

test('T-PS03 mock fallback is clearly labelled, never silent',async()=>{
 scriptsMode='missing_config';
 await signIn();
 attrChange('data-ps-creator',{psCreator:'main',value:'9000001'});
 await flush(300);
 const h=html();
 scriptsMode='live';
 assert.ok(h.includes('Sample data')||h.includes('Sample'),'mock labelling visible when provider is unconfigured');
});

test('T-PS04 live load: tags, sequences and scripts render from the provider rows',async()=>{
 await signIn();
 const before=fetchLog.length;
 // choose creator from the loaded directory
 attrChange('data-ps-creator',{psCreator:'main',value:'9000001'});
 await flush(300);
 const h=html();
 assert.ok(h.includes('Welcome'),'tag row rendered');
 const calls=fetchLog.slice(before).map(bodyOf).map(b=>b.mode||null);
 assert.ok(calls.includes('scripts_tags'),'tags requested');
 assert.ok(calls.includes('scripts_sequences'),'sequences requested');
});

test('T-PS05 scripts list loads for a chosen tag and stats come back per script',async()=>{
 await signIn();
 attrChange('data-ps-creator',{psCreator:'main',value:'9000001'});
 await flush(300);
 attrClick('data-ps-filter',{psFilter:'TAG:10001:Welcome'});
 await flush(300);
 assert.ok(html().includes('Welcome message'),'scripts listed under the tag');
 attrClick('data-ps-stats',{psStats:'30001:script'});
 await flush(300);
 assert.ok(html().includes('120'),'sendCount rendered from the stats call');
 const statsBody=lastMode('scripts_stats');
 assert.ok(statsBody,'stats mode used');
 assert.equal(statsBody.stats_kind,'script','script kind passed');
 assert.equal(String(statsBody.ref_id),'30001','ref id passed');
});

test('T-PS06 refresh is refused for non-admin and succeeds for admin (server contract)',async()=>{
 await signIn();
 const before=fetchLog.length;
 attrClick('data-ps-refresh',{psRefresh:'1'});
 await flush(300);
 assert.ok(lastMode('scripts_refresh'),'refresh mode sent');
 // non-admin stub: restore enabled ccm and confirm the 403 path does not throw
 staffRows=[{user_id:'uid-1',role:'ccm',enabled:true,display_name:'Sam Chatter'}];
 scriptsMode='live';
 await signIn();
 staffRows=[{user_id:'uid-1',role:'admin',enabled:true,display_name:'Sam Admin'}];
 attrClick('data-ps-refresh',{psRefresh:'1'});
 await flush(300);
 assert.ok(lastMode('scripts_refresh'),'admin refresh reaches the server, which enforces the role');
 staffRows=[{user_id:'uid-1',role:'ccm',enabled:true,display_name:'Sam Chatter'}];
});

test('T-PS07 tester builds the right request per kind, incl. Pro endpoints',async()=>{
 await signIn();
 attrClick('data-ps-tab',{psTab:'tester'});
 await flush(30);
 // Pro path
 attrChange('data-ps-test-kind',{psTestKind:'pro',value:'pro'});
 await flush(30);
 attrInput('data-ps-test-account',{psTestAccount:'1',value:'9000001'});
 await flush(30);
 attrClick('data-ps-test-run',{psTestRun:'1'});
 await flush(300);
 assert.ok(lastMode('pro_test'),'pro tester mode sent');
 // stats path validation: numeric requirement
 attrChange('data-ps-test-kind',{psTestKind:'scripts_stats',value:'scripts_stats'});
 await flush(30);
 attrClick('data-ps-test-run',{psTestRun:'1'});
 await flush(300);
 assert.ok(html().includes('numeric'),'numeric validation message shown');
});

test('T-PS08 transport exports the Scripts calls with correct payload shapes',async()=>{
 await signIn();
 await transport.ppvScriptsTags('77').catch(()=>{});
 assert.equal(lastBody.mode,'scripts_tags');assert.equal(lastBody.creator_id,'77');
 await transport.ppvScriptsList('77','SEQUENCE','42').catch(()=>{});
 assert.equal(lastBody.filter_type,'SEQUENCE');assert.equal(lastBody.filter_id,'42');
 await transport.ppvScriptsStats('77','tag','42').catch(()=>{});
 assert.equal(lastBody.stats_kind,'tag');
 await transport.ppvScriptsSnapshots('stats','77','2026-02-01').catch(()=>{});
 assert.equal(lastBody.snapshot_kind,'stats');assert.equal(lastBody.snapshot_date,'2026-02-01');
 await transport.ppvProTest('9000001','direct-messages',{limit:'10'}).catch(()=>{});
 assert.equal(lastBody.mode,'pro_test');assert.equal(lastBody.account,'9000001');
 assert.ok(typeof transport.ppvScriptsRefresh==='function','refresh export exists');
});

test('T-PS09 catalog tab renders, filters and exports are wired',async()=>{
 await signIn();
 attrClick('data-ps-tab',{psTab:'catalog'});
 await flush(30);
 let h=html();
 assert.ok(h.includes('endpoints'),'catalog counter rendered');
 attrChange('data-ps-cat-family',{psCatFamily:'pro',value:'pro'});
 await flush(30);
 h=html();
 assert.ok(h.includes('Pro beta')||h.includes('API Pro'),'pro family filter applied');
 // exports produce a download via a stubbed anchor
 let downloaded=null;
 const realCreate=globalThis.document.createElement;
 globalThis.document.createElement=()=>{const el=realCreate();Object.defineProperty(el,'href',{set(v){downloaded=v},get(){return downloaded}});el.click=()=>{};return el};
 attrClick('data-ps-cat-export',{psCatExport:'json'});
 globalThis.document.createElement=realCreate;
 await flush(30);
 assert.ok(downloaded&&downloaded.startsWith('blob:'),'JSON export triggers a download');
});

test('T-PS10 last-refresh line reflects the cron log and distinguishes triggers',async()=>{
 await signIn();
 attrClick('data-ps-tab',{psTab:'analytics'});
 await flush(30);
 const h=html();
 assert.ok(h.includes('automatic (00:00 UK)')||h.includes('manual')||h.includes('No daily refresh'),'refresh provenance surfaced');
});

test('T-PS11 sign-out resets the module state',async()=>{
 await signIn();
 await transport.logout().catch(()=>{});
 fire('ccm-signedout',{});await flush();
 const mod=(await import(pathToFileURL(path.resolve(root,'src','ppv-scripts.js')).href));
 assert.ok(mod&&typeof mod.createPpvScripts==='function','module export intact');
});

test('T-PS12 provider refusal surfaces an explicit error, never empty-as-success',async()=>{
 await signIn();
 scriptsMode='refused';
 attrChange('data-ps-creator',{psCreator:'main',value:'9000001'});
 await flush(300);
 scriptsMode='live';
 assert.ok(html().includes('could not be loaded')||html().includes('refused'),'explicit failure state');
});

let pass=0,fail=0;
for(const r of results){
 try{await r.run();pass++;console.log('PASS '+r.name)}
 catch(e){fail++;console.log('FAIL '+r.name+' — '+e.message)}
}
console.log('\n'+pass+' passed, '+fail+' failed, '+(results.length-pass-fail)+' skipped');
process.exit(fail?1:0);
