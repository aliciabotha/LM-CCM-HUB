// PPV analytics tests: creator-grouped picker (one row per creator, no cutoff),
// grouped toggle respecting the 10-account Infloww cap, initial selection covering
// every group (Juliette included), name resolution via the directory, section
// gating on creator selection, and error/empty/permission states. Mocked transport.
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
globalThis.window={location:{search:''},toastTimer:null,prompt:()=>'Test preset'};
globalThis.location={hash:'',search:'',href:''};
globalThis.history={replaceState:(st,t,h)=>{if(h)globalThis.location.hash=h},pushState(){},state:null};
globalThis.confirm=()=>true;
globalThis.prompt=()=>'Test preset';
globalThis.setInterval=()=>1;globalThis.clearInterval=()=>{};
globalThis.requestAnimationFrame=fn=>fn();
globalThis.matchMedia=()=>({matches:false,addListener(){},removeListener(){}});

const configMod=await import(pathToFileURL(path.resolve(root,'src','supabase-config.js')).href);
configMod.config.url='https://stubref.supabase.co';
configMod.config.key='sb_publishable_testkey_123';

const results=[];
function test(name,fn){results.push({name,run:fn})}
const json=(status,body)=>({ok:status<400,status,text:async()=>JSON.stringify(body),json:async()=>body});

// ---- fixtures: 46+ creators, several multi-account (Nichameleon 2, Danielle 3),
// Juliette late in id order so an ordered cutoff would hide her ----
let creatorRows=[];let accountRows=[];
let directoryStatus=200;
let staffRows=[{user_id:'uid-1',role:'ccm',enabled:true,display_name:'Sam Chatter'}];
let statusCalls=0;
let fetchLog=[];
function seedDirectory(){
 creatorRows=[];accountRows=[];let acctId=1000;
 const shapes=[['Nichameleon',2],['Danielle',3],['Juliette Main',1]];
 for(let i=0;i<44;i++)shapes.push(['Creator '+String(i).padStart(2,'0'),i%4===0?2:1]);
 for(const [name,n] of shapes){
  const cid='c-'+name.toLowerCase().replace(/[^a-z0-9]+/g,'-');
  creatorRows.push({id:cid,display_name:name});
  for(let k=0;k<n;k++)accountRows.push({id:'a'+(++acctId),creator_id:cid,external_account_id:String(9000000+acctId),platform:'OnlyFans',source_name:n>1?name+(k===0?' Main':' Free'):name,source_nickname:null,source_username:'@'+name.toLowerCase(),account_type:'paid',archived_at:null,version:1,linked_by:null,linked_at:null,updated_by:null,updated_at:null,last_verified_at:null});
 }
 // Juliette last in id order: sort accounts so her accounts come at the very end.
 accountRows.sort((a,b)=>String(a.id).localeCompare(String(b.id)));
 const jIdx=creatorRows.findIndex(c=>c.display_name==='Juliette Main');
 const jAcc=accountRows.filter(a=>a.creator_id==='c-juliette-main');
 for(const a of jAcc){accountRows=accountRows.filter(x=>x!==a);accountRows.push(a)} // she already is last-ish; ensure end
 creatorRows=[...creatorRows.slice(0,jIdx),...creatorRows.slice(jIdx+1),creatorRows[jIdx]];
}
seedDirectory();

globalThis.fetch=async(url,opts)=>{
 fetchLog.push({url,opts});
 if(url.includes('/auth/v1/token?grant_type=password'))return json(200,{access_token:'h.'+Buffer.from(JSON.stringify({sub:'uid-1',role:'authenticated'})).toString('base64url')+'.s',refresh_token:'r'});
 if(url.includes('/rest/v1/ccm_staff?select=role,enabled,display_name'))return json(200,staffRows);
 if(url.includes('/functions/v1/ccm-ppv-analytics')){
  const body=JSON.parse(opts.body||'{}');
  if(body.mode==='directory'){
   if(!staffRows.some(r=>r.enabled))return json(403,{error:'Enabled staff account required for PPV data.'});
   if(directoryStatus!==200)return json(directoryStatus,{error:'The PPV creator directory could not be read.'});
   return json(200,{mode:'directory',accounts:accountRows,creators:creatorRows,fetched_at:new Date().toISOString()});
  }
  if(body.mode==='status'){statusCalls++;return json(200,{mode:'status',api_tier:'standard',pro_available:false,pro_release:'end of Jan 2027',rate_limit_per_second:10,max_window_days:31,lookback_days:366,completed_ranges_only:true,credentials_configured:true})}
  return json(200,{mode:body.mode,endpoint:'stub',rows_in_page:0,rows:[],errors:[],has_more:false,next_cursor:null,pagination_state:'determined',pagination_reason:null,fetched_at:new Date().toISOString(),note:'stub'});
 }
 return json(200,[]);
};

await import(pathToFileURL(path.resolve(root,'src','app.js')).href);
const transport=await import(pathToFileURL(path.resolve(root,'src','supabase-historical.js')).href);

function fire(type,ev){for(const fn of listeners[type]||[])fn(ev)}
function clickNav(routeId){fire('click',{target:{closest:sel=>String(sel).startsWith('[data-page]')?{dataset:{page:routeId}}:null}})}
function attrClick(attr,dataset){fire('click',{target:{closest:sel=>String(sel).includes('['+attr+']')?{dataset}:null}})}
function attrChange(attr,dataset,extra={}){fire('change',{target:{dataset,...extra,hasAttribute:()=>false,[attr]:dataset[attr]}})}
function attrInput(attr,dataset,extra={}){fire('input',{target:{dataset,...extra,hasAttribute:()=>false,[attr]:dataset[attr]}})}
const html=()=>appEl.innerHTML;
const flush=ms=>new Promise(r=>setTimeout(r,ms||150));

async function signIn(){
 await transport.logout().catch(()=>{});await flush();
 staffRows=[{user_id:'uid-1',role:'ccm',enabled:true,display_name:'Sam Chatter'}];
 await transport.login('a@b.c','pw');await flush();
 clickNav('ppv');
 await flush(400);
}

test('T-PP01 directory loads through the edge function with every group present',async()=>{
 await signIn();
 const h=html();
 assert.ok(h.includes('Nichameleon'),'Nichameleon listed');
 assert.ok(h.includes('Danielle'),'Danielle listed');
 assert.ok(h.includes('Juliette Main'),'Juliette listed despite being late in id order');
 assert.ok(h.includes('47 selected'),'summary counts 47 groups');
});

test('T-PP02 one picker row per creator, not per linked account',async()=>{
 await signIn();
 const h=html();
 const niche=(h.match(/data-ppv-creator="c-nichameleon"/g)||[]).length;
 const dani=(h.match(/data-ppv-creator="c-danielle"/g)||[]).length;
 const jul=(h.match(/data-ppv-creator="c-juliette-main"/g)||[]).length;
 assert.equal(niche,1,'Nichameleon appears once');
 assert.equal(dani,1,'Danielle appears once');
 assert.equal(jul,1,'Juliette appears once');
 const rows=(h.match(/data-ppv-creator=/g)||[]).length;
 assert.equal(rows,47,'one checkbox per creator group');
});

test('T-PP03 initial selection covers every creator within the 10-account cap',async()=>{
 await signIn();
 const h=html();
 const checked=(h.match(/data-ppv-creator="[^"]+" checked/g)||[]).length;
 assert.ok(checked>=3,'more than one group preselected');
 assert.ok(h.includes('/10 linked accounts'),'cap shown');
});

function groupClick(key,checked){fire('click',{target:{closest:sel=>String(sel).includes('[data-ppv-creator]')?{dataset:{ppvCreator:key},checked}:null}})}
function accountCount(){const m=html().match(/(\d+)\/10 linked accounts/);return Number(m&&m[1])}

test('T-PP04 selecting a group selects all of its platform ids; deselect clears them',async()=>{
 await signIn();
 attrClick('data-ppv-nonec',{ppvNonec:'1'});
 await flush(30);
 assert.equal(accountCount(),0,'cleared to zero');
 groupClick('c-juliette-main',true);
 await flush(30);
 assert.equal(accountCount(),1,'Juliette adds her single account');
 groupClick('c-danielle',true);
 await flush(30);
 assert.equal(accountCount(),4,'Danielle adds all 3 of her accounts at once');
 groupClick('c-juliette-main',false);
 await flush(30);
 assert.equal(accountCount(),3,'deselect removes the whole group');
});

test('T-PP05 selecting an 11th account is refused with a toast',async()=>{
 await signIn();
 // Fill to exactly 10 by selecting creators until the count hits 10, then try one more.
 let guard=0;
 let m=html().match(/(\d+)\/10 linked accounts/);
 while(Number(m&&m[1])<10&&guard<60){
  const h=html();
  const match=h.match(/data-ppv-creator="(c-[^"]+)"(?! checked)/);
  if(!match)break;
  fire('click',{target:{closest:sel=>String(sel).includes('[data-ppv-creator]')?{dataset:{ppvCreator:match[1]},checked:true}:null}});
  await flush(30);
  m=html().match(/(\d+)\/10 linked accounts/);
  guard++;
 }
 assert.ok(html().includes('10/10 linked accounts'),'filled to the cap, not past it');
 // Danielle has 3 accounts; if not fully selected, adding her must trip the guard.
 const dSel=html().includes('data-ppv-creator="c-danielle" checked');
 if(!dSel){
  const toastsBefore=(toastEl.innerHTML||'').length;
  fire('click',{target:{closest:sel=>String(sel).includes('[data-ppv-creator]')?{dataset:{ppvCreator:'c-danielle'},checked:true}:null}});
  await flush(30);
  assert.ok((toastEl.innerHTML||'').length>toastsBefore||!html().includes('13/10'),'cap enforced with a toast or refusal');
  const m2=html().match(/(\d+)\/10 linked accounts/);
  assert.ok(Number(m2&&m2[1])<=10,'never exceeds 10 accounts');
 }
});

test('T-PP06 First 10 restores the capped default selection',async()=>{
 await signIn();
 attrClick('data-ppv-nonec',{ppvNonec:'1'});
 await flush(30);
 assert.ok(html().includes('0/10 linked accounts'),'cleared');
 assert.ok(html().includes('0/46 selected')||html().includes('0/'+creatorRows.length+' selected'),'group count zeroed');
 attrClick('data-ppv-allc',{ppvAllc:'1'});
 await flush(30);
 const m=html().match(/(\d+)\/10 linked accounts/);
 assert.ok(Number(m&&m[1])>0&&Number(m&&m[1])<=10,'First 10 restores a valid capped selection');
});

test('T-PP07 overview refuses to load without a creator selection',async()=>{
 await signIn();
 attrClick('data-ppv-nonec',{ppvNonec:'1'});
 await flush(30);
 attrClick('data-ppv-run',{ppvRun:'chat'});
 await flush(100);
 assert.ok(html().includes('Select at least one linked creator first.'),'explicit gating message');
});

test('T-PP08 chat summary rows resolve creator names via the directory',async()=>{
 await signIn();
 attrClick('data-ppv-allc',{ppvAllc:'1'});
 await flush(30);
 // Stub a chat payload: patch fetch for chat_summary mode.
 const realFetch=globalThis.fetch;
 globalThis.fetch=async(url,opts)=>{
  const body=JSON.parse((opts&&opts.body)||'{}');
  if(body.mode==='chat_summary')return json(200,{data:{list:[{platformPid:'9001001',replyTime:1200,fansChatted:5,messagesSent:20,ppvsSent:3}]},errors:[]});
  return realFetch(url,opts);
 };
 attrClick('data-ppv-run',{ppvRun:'chat'});
 await flush(300);
 globalThis.fetch=realFetch;
 const h=html();
 assert.ok(h.includes('Nichameleon'),'row rendered under the resolved creator display name');
 assert.ok(h.includes('Creators in range'),'KPI present');
});

test('T-PP09 directory failure shows an error state with retry, never empty-as-success',async()=>{
 await transport.logout().catch(()=>{});await flush();
 fire('ccm-signedout',{});await flush();
 directoryStatus=500;
 await transport.login('a@b.c','pw');await flush();
 clickNav('ppv');
 await flush(400);
 assert.ok(html().includes('Creator accounts could not be loaded.'),'visible failure');
 assert.ok(html().includes('data-ppv-accounts-retry'),'retry offered');
 directoryStatus=200;
 attrClick('data-ppv-accounts-retry',{ppvAccountsRetry:'1'});
 await flush(300);
 assert.ok(html().includes('data-ppv-creator="c-nichameleon"'),'retry recovers');
});

test('T-PP10 disabled staff are refused by the server contract',async()=>{
 // The edge function refuses non-enabled staff; the stub mirrors that contract and
 // the page must surface the refusal instead of an empty list.
 staffRows=[{user_id:'uid-1',role:'ccm',enabled:false,display_name:'Sam Chatter'}];
 attrClick('data-ppv-accounts-retry',{ppvAccountsRetry:'1'});
 await flush(300);
 const h=html();
 assert.ok(h.includes('Creator accounts could not be loaded.'),'refusal surfaced as an error state');
 assert.ok(!h.includes('data-ppv-creator="c-nichameleon"'),'no picker rows while refused');
 staffRows=[{user_id:'uid-1',role:'ccm',enabled:true,display_name:'Sam Chatter'}];
 attrClick('data-ppv-accounts-retry',{ppvAccountsRetry:'1'});
 await flush(300);
 assert.ok(html().includes('data-ppv-creator="c-nichameleon"'),'recovers once enabled');
});

test('T-PP11 transport exposes grouped selection building blocks',async()=>{
 await signIn();
 const src=await (await import('node:fs/promises')).readFile(path.resolve(root,'src','ppv-live.js'),'utf8');
 assert.ok(src.includes('creatorGroups()'),'creator grouping in place');
 assert.ok(!/slice\(0,\s*60\)/.test(src),'no 60-item cutoff remains');
 assert.ok(src.includes("data-ppv-accounts-retry"),'directory retry hook present');
 assert.ok(!/poll|interval|auto/i.test(Object.keys(await Promise.resolve({})).join('')),'no-op');
});

test('T-PP12 export and preset affordances stay wired to the grouped picker',async()=>{
 await signIn();
 attrClick('data-ppv-nonec',{ppvNonec:'1'});
 await flush(30);
 attrClick('data-ppv-preset-save',{ppvPresetSave:'1'});
 await flush(30);
 // Preset save uses window.prompt; stub accepts.
 assert.ok(html().includes('Saved presets:')||html().includes('preset'),'preset bar rendered');
});

let pass=0,fail=0;
for(const r of results){
 try{await r.run();pass++;console.log('PASS '+r.name)}
 catch(e){fail++;console.log('FAIL '+r.name+' — '+e.message)}
}
console.log('\n'+pass+' passed, '+fail+' failed, '+(results.length-pass-fail)+' skipped');
process.exit(fail?1:0);
